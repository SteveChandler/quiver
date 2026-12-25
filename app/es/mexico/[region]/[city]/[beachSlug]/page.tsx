import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { BreadcrumbStructuredData } from "@/components/seo/breadcrumb-schema";
import { WebPageSchema } from "@/components/seo/web-page-schema";
import { getSurfCallVerdictCall, SCORE_LABEL_INK } from "@/components/forecast/score-band-call";
import { ZineSurface } from "@/components/zine/zine-surface";
import { SITE_URL } from "@/lib/constants/seo";
import { pickDominantSwell, rowSwellPartitions } from "@/lib/domains/conditions/dominant-swell";
import {
  formatBreakEs,
  formatDayEs,
  formatDayTimeEs,
  formatHeightEs,
  formatNextTideEs,
  formatSkillEs,
  formatSwellEs,
  formatTideHeightEs,
  formatTidePhaseEs,
  formatTimeEs,
  formatWaterTempEs,
  formatWindEs,
  SCORE_CALL_ES,
} from "@/lib/i18n/spanish-surf-format";
import {
  evaluateBeachPageIndexability,
  forecastCoverageFor,
} from "@/lib/seo/forecast-indexability";
import { getCachedForecastIndexabilitySnapshots } from "@/lib/seo/forecast-indexability-cache";
import { applyIndexabilityToMetadata } from "@/lib/seo/indexability";
import { buildPageMetadata } from "@/lib/seo/meta";
import {
  getSpanishBeachPage,
  SPANISH_BEACH_PAGES,
  SPANISH_MEXICO_HUB_PATH,
  spanishBeachPath,
  withSpanishAlternates,
} from "@/lib/seo/spanish-beach-pages";
import { getWaterTempMetaData } from "@/lib/seo/water-temp-meta-data";
import {
  getSpotSurfReportPublic,
  type PublicForecastHour,
} from "@/lib/services/spot-surf-report-service";
import { getBeachBySlugOrId } from "@/lib/utils/beach-lookup-utils";
import { buildBeachUrl } from "@/lib/utils/beach-url-utils";
import { isDataStale } from "@/lib/utils/forecast-client-utils";
import {
  selectPublicDecisionWindow,
  selectPublicGeneralCall,
  selectPublicHeadlineWaveHeight,
} from "@/lib/utils/public-forecast-facts";
import { getTimezoneFromCoords } from "@/lib/utils/timezone-utils.server";

// Same contract as the English Mexico beach page: rendered per request, then
// shared at the CDN for at most 15 minutes, so it must not read the request.
export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ region: string; city: string; beachSlug: string }>;
}

/** The hand-written page and its beach, or null when either is missing. */
async function loadSpanishBeach({ params }: PageProps) {
  const { region, city, beachSlug } = await params;
  const page = getSpanishBeachPage(`/mexico/${region}/${city}/${beachSlug}`);
  if (!page) return null;
  const beach = await getBeachBySlugOrId(beachSlug);
  return beach && buildBeachUrl(beach) === page.path ? { page, beach } : null;
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const loaded = await loadSpanishBeach(props);
  if (!loaded) return { title: "Página no encontrada", robots: { index: false, follow: false } };

  const { page, beach } = loaded;
  const metadata = buildPageMetadata({
    title: `${page.name}: pronóstico de surf y olas hoy`,
    description: `Reporte de surf en ${page.name}, ${page.place}. Altura de las olas, swell, marea y mejor horario para hoy.`,
    path: spanishBeachPath(page.path),
    image: `/api/og/beach?slug=${beach.slug}`,
    keywords: [
      `olas ${page.name}`,
      `oleaje ${page.name}`,
      `pronóstico surf ${page.name}`,
      `reporte de surf ${page.name}`,
    ],
  });
  const snapshots = await getCachedForecastIndexabilitySnapshots([
    { id: beach.id, timezone: beach.timezone ?? null },
  ]);
  // The English page's own gate, so the pair is indexed or dropped together.
  return withSpanishAlternates(
    applyIndexabilityToMetadata(
      { ...metadata, openGraph: { ...metadata.openGraph, locale: "es_MX" } },
      evaluateBeachPageIndexability(forecastCoverageFor(snapshots, beach.id), true),
    ),
    page.path,
  );
}

const LABEL = "font-mono text-xs font-bold uppercase tracking-[0.14em] text-[#8A5E00]";
const HEADING =
  "font-[family-name:var(--font-zine-display)] text-2xl uppercase leading-[1.05] text-[#11100D] sm:text-3xl";
const LINK =
  "font-bold underline decoration-2 underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className={LABEL}>{label}</dt>
      <dd className="mt-1 text-lg font-bold text-[#11100D]">{children}</dd>
    </div>
  );
}

/** The swell the score reads, as the English hourly table picks it. */
function hourSwell(hour: PublicForecastHour): string | null {
  const lead = pickDominantSwell(rowSwellPartitions(hour))?.source ?? "swell_1";
  return formatSwellEs(hour[`${lead}_height`], hour[`${lead}_period`], hour[`${lead}_direction`]);
}

function HourlyTable({ hours, timezone }: { hours: PublicForecastHour[]; timezone: string }) {
  // Columns with no reading at any hour are dropped; the page says so for wind.
  const columns = [
    { label: "Olas", read: (hour: PublicForecastHour) => formatHeightEs(hour.wave_height) },
    { label: "Swell", read: hourSwell },
    { label: "Viento", read: (hour: PublicForecastHour) => formatWindEs(hour.wind_speed, hour.wind_direction) },
    {
      label: "Marea",
      read: (hour: PublicForecastHour) =>
        [formatTideHeightEs(hour.tide_height), formatTidePhaseEs(hour.tide_status)?.toLowerCase()]
          .filter(Boolean)
          .join(" · ") || null,
    },
  ].filter(({ read }) => hours.some((hour) => read(hour)));

  return (
    <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Oleaje durante el día">
      <table className="w-full min-w-[560px] border-collapse text-left font-mono text-sm text-[#11100D]">
        <thead>
          <tr className="border-b-2 border-[#11100D]">
            {["Hora", ...columns.map(({ label }) => label)].map((label) => (
              <th key={label} scope="col" className={`px-3 pb-2 ${LABEL}`}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {hours.map((hour) => (
            <tr key={hour.forecast_at} className="border-b border-dashed border-[#11100D]/25 last:border-0">
              <th scope="row" className="whitespace-nowrap px-3 py-2.5 font-bold">
                {formatTimeEs(hour.forecast_at, timezone)}
              </th>
              {columns.map(({ label, read }) => (
                <td key={label} className="px-3 py-2.5">
                  {read(hour) ?? "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Spanish surf report for the beaches listed in lib/seo/spanish-beach-pages.ts. */
export default async function SpanishMexicoBeachPage(props: PageProps) {
  const loaded = await loadSpanishBeach(props);
  if (!loaded) notFound();
  const { page, beach } = loaded;

  const [surfReport, waterTemp] = await Promise.all([
    getSpotSurfReportPublic(beach),
    getWaterTempMetaData(beach.id),
  ]);
  const report = surfReport?.report ?? null;
  const context = surfReport?.forecastContext ?? null;
  const isTomorrow = surfReport?.isTomorrow ?? false;
  const timezone =
    beach.timezone ??
    (beach.lat != null && beach.lon != null
      ? getTimezoneFromCoords(beach.lat, beach.lon)
      : "America/Mexico_City");

  // A safety hold or an unreadable hold state withdraws the call; never print
  // the leftover verdict as advice.
  const isHeld = report?.recommendationAvailability.state === "none";
  const window = selectPublicDecisionWindow(context, report);
  const windowStart = formatTimeEs(window.start, timezone);
  const windowEnd = formatTimeEs(window.end, timezone);
  const generalCall = isHeld ? null : selectPublicGeneralCall(report);
  const waveHeight = formatHeightEs(selectPublicHeadlineWaveHeight(context, report));
  const call =
    generalCall && waveHeight
      ? getSurfCallVerdictCall(generalCall.verdict, generalCall.score, isTomorrow ? "upcoming" : "now")
      : null;

  // One source for speed and direction, as on the English page.
  const hasRowWind = Boolean(context?.windSpeed || context?.windDirection);
  const wind = hasRowWind
    ? formatWindEs(context?.windSpeed, context?.windDirection)
    : formatWindEs(report?.windSpeed, report?.windCompass);
  const swell = formatSwellEs(context?.primarySwellHeight, context?.swellPeriod, context?.swellDirection);
  const secondarySwell = formatSwellEs(
    context?.secondarySwellHeight,
    context?.secondarySwellPeriod,
    context?.secondarySwellDirection,
  );
  const tide = [
    formatTidePhaseEs(report?.tidePhase),
    formatTideHeightEs(report?.tideHeight),
    formatNextTideEs(report?.nextTideType),
  ]
    .filter(Boolean)
    .join(" · ");
  const water = formatWaterTempEs(waterTemp.tempF);
  const hours = surfReport?.hourlyForecasts ?? [];
  const hoursDay = formatDayEs(hours[0]?.forecast_at, timezone);
  const day = formatDayEs(context?.selectedRowTime, timezone);
  const updatedAt = context?.sourceDataUpdatedAt ?? null;
  const isStale = updatedAt ? isDataStale(updatedAt, context?.primaryDataSource) : false;
  const skill = formatSkillEs(beach.skill_level);
  const breakType = formatBreakEs(beach.break_type);
  const spanishPath = spanishBeachPath(page.path);
  const otherPages = SPANISH_BEACH_PAGES.filter(({ path }) => path !== page.path);

  return (
    // The root layout sets lang="en" for the whole site; this names the page's own language.
    <div lang="es-MX">
      <BreadcrumbStructuredData
        items={[
          { name: "México", url: `${SITE_URL}${SPANISH_MEXICO_HUB_PATH}` },
          { name: page.name, url: `${SITE_URL}${spanishPath}` },
        ]}
      />
      <WebPageSchema
        name={`${page.name}: pronóstico de surf y olas hoy`}
        url={`${SITE_URL}${spanishPath}`}
        additionalData={{ inLanguage: "es-MX" }}
      />
      <ZineSurface sectionLabel="México" data-testid="spanish-beach-page">
        <nav aria-label="Ruta de navegación" className="flex flex-wrap items-center gap-2 font-mono text-sm">
          <Link href={SPANISH_MEXICO_HUB_PATH} className={LINK}>
            Surf en México
          </Link>
          <span aria-hidden>/</span>
          <span aria-current="page">{page.name}</span>
        </nav>

        <header className="mt-6">
          <h1 className="zine-display text-4xl font-black uppercase leading-[0.95] text-[#11100D] sm:text-5xl">
            Reporte de surf en {page.name}
          </h1>
          <p className="mt-3 text-lg text-[#11100D]/75">{page.place}</p>
          <p className="mt-2">
            <Link href={page.path} hrefLang="en" className={LINK}>
              <span lang="en">View in English</span>
            </Link>
          </p>
        </header>

        <section
          aria-labelledby="pronostico"
          className="mt-8 border-t-2 border-dashed border-[#11100D]/35 pt-5"
        >
          <h2 id="pronostico" className={HEADING}>
            {isTomorrow ? "Olas mañana" : "Olas hoy"}
            {day ? `, ${day}` : ""}
          </h2>
          {isStale ? (
            <p role="status" className="mt-3 border-l-4 border-[#B47A0F] bg-[#F7E7BE] p-3">
              Estos datos no son recientes; las condiciones pueden haber cambiado.
            </p>
          ) : null}
          {isHeld ? (
            <p role="status" className="mt-3 border-l-4 border-[#B47A0F] bg-[#F7E7BE] p-3">
              Por ahora no damos una recomendación para esta playa. Revisa los avisos locales antes de
              entrar al agua.
            </p>
          ) : null}
          {waveHeight ? (
            <>
              <dl className="mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
                <Fact label="Altura de las olas">{waveHeight}</Fact>
                {call ? (
                  <Fact label="Pronóstico general">
                    <span style={{ color: SCORE_LABEL_INK[call.label] }}>
                      {SCORE_CALL_ES[call.label].label}
                    </span>
                    <span className="block text-base">{SCORE_CALL_ES[call.label].action}</span>
                  </Fact>
                ) : null}
                {!isHeld && windowStart && windowEnd ? (
                  <Fact label="Mejor horario">
                    {windowStart} a {windowEnd}
                  </Fact>
                ) : null}
                {swell ? <Fact label="Swell principal">{swell}</Fact> : null}
                {secondarySwell ? <Fact label="Swell secundario">{secondarySwell}</Fact> : null}
                {wind ? <Fact label="Viento">{wind}</Fact> : null}
                {tide ? <Fact label="Marea">{tide}</Fact> : null}
                {water ? <Fact label="Temperatura del agua">{water}</Fact> : null}
              </dl>
              {wind ? null : (
                <p className="mt-5 max-w-2xl text-base">
                  No tenemos datos de viento para este horario, así que el pronóstico general no lo toma en
                  cuenta. Revísalo antes de salir.
                </p>
              )}
              {call ? (
                <p className="mt-3 max-w-2xl text-sm text-[#4A463C]">
                  El pronóstico general es igual para todos. No está ajustado a tu nivel ni a tus tablas.
                </p>
              ) : null}
            </>
          ) : (
            <p className="mt-4 text-lg">
              No tenemos pronóstico de olas para esta playa en este momento. Vuelve a intentarlo más tarde.
            </p>
          )}
          {updatedAt ? (
            <p className="mt-3 font-mono text-xs text-[#11100D]/70">
              Datos actualizados: {formatDayTimeEs(updatedAt, timezone)}, hora local de la playa.
            </p>
          ) : null}
        </section>

        {hours.length > 0 ? (
          <section
            aria-labelledby="durante-el-dia"
            className="mt-10 border-t-2 border-dashed border-[#11100D]/35 pt-5"
          >
            <h2 id="durante-el-dia" className={HEADING}>
              Oleaje durante el día{hoursDay ? `, ${hoursDay}` : ""}
            </h2>
            <HourlyTable hours={hours} timezone={timezone} />
          </section>
        ) : null}

        <section
          aria-labelledby="la-ola"
          className="mt-10 max-w-3xl border-t-2 border-dashed border-[#11100D]/35 pt-5"
        >
          <h2 id="la-ola" className={HEADING}>
            Cómo es la ola en {page.name}
          </h2>
          <p className="mt-4 text-lg leading-relaxed">{page.description}</p>
          {skill || breakType ? (
            <dl className="mt-5 flex flex-wrap gap-x-10 gap-y-4">
              {skill ? <Fact label="Nivel">{skill}</Fact> : null}
              {breakType ? <Fact label="Tipo de ola">{breakType}</Fact> : null}
            </dl>
          ) : null}
          {page.bestConditions ? (
            <>
              <h3 className="mt-6 text-xl font-bold">Cuándo funciona mejor</h3>
              <p className="mt-2 text-lg leading-relaxed">{page.bestConditions}</p>
            </>
          ) : null}
          {page.access ? (
            <>
              <h3 className="mt-6 text-xl font-bold">Cómo llegar</h3>
              <p className="mt-2 text-lg leading-relaxed">{page.access}</p>
            </>
          ) : null}
        </section>

        <section
          aria-labelledby="otras-playas"
          className="mt-10 border-t-2 border-dashed border-[#11100D]/35 pt-5"
        >
          <h2 id="otras-playas" className={HEADING}>
            Otras playas en español
          </h2>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {otherPages.map(({ path, name, place }) => (
              <li key={path}>
                <Link href={spanishBeachPath(path)} className={LINK}>
                  {name}
                </Link>
                <span className="block text-sm text-[#11100D]/70">{place}</span>
              </li>
            ))}
          </ul>
        </section>
      </ZineSurface>
    </div>
  );
}

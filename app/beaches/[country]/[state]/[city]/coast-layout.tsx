import Image from "next/image";
import Link from "next/link";
import type { TopCityInState } from "@/actions/beach/beach-location-actions";
import type { CitySurfReportSummary } from "@/actions/city/city-conditions-actions";
import { CoastDayChart } from "@/components/city/coast/coast-day-chart";
import { coastForecastHours, coastHeightFeet, describeCoastDay, selectCoastHighTide } from "@/components/city/coast/coast-forecast";
import { coastFrame, coastLabelPosition } from "@/components/city/coast/coast-geometry";
import { CoastGraphic } from "@/components/city/coast/coast-graphic";
import { CoastMotion, CoastMotionButton } from "@/components/city/coast/coast-motion";
import styles from "@/components/city/coast/city-coast.module.css";
import { SCORE_LABEL_INK } from "@/components/forecast/score-band-call";
import { AlertCaptureCta } from "@/components/seo/alert-capture-cta";
import { BreadcrumbStructuredData } from "@/components/seo/breadcrumb-schema";
import { JsonLd } from "@/components/seo/funnel/JsonLd";
import { ItemListSchema } from "@/components/seo/item-list-schema";
import { WebPageSchema } from "@/components/seo/web-page-schema";
import { Button } from "@/components/ui/button";
import { buildCityHubUrl } from "@/lib/constants/intent-definitions";
import type { CityCoastConfig, CoastPhoto } from "@/lib/data/city-coast-pages";
import { generateCityRichContent } from "@/lib/seo/city-content-generator";
import { RichContentRenderer } from "@/lib/seo/rich-content";
import { formatStationTime } from "@/lib/tide-stations/format";
import { getBeachHrefSafe, getCountryDisplayNameFromSlug, getUsStateDisplayNameFromSlug } from "@/lib/utils/beach-url-utils";
import type { CityEditorialContent } from "@/types/editorial-content";
import type { BeachWithMetrics, LocationStats, LocationIdentifier } from "@/types/location";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";
import { SITE_ORIGIN, buildCanonicalCityPath, type LocationPageParams } from "./city-page-utils";
import type { getCoastDetails } from "./coast-details";

interface Props {
  config: CityCoastConfig;
  params: LocationPageParams;
  location: LocationIdentifier;
  stats: LocationStats;
  displayCityName: string;
  intentCitySlug: string | null;
  beaches: BeachWithMetrics[];
  editorial: CityEditorialContent | null;
  jsonLd: object;
  itemListItems: { name: string; url: string; position: number }[];
  bestTimeToSurfUrl?: string;
  siblingCities: TopCityInState[];
  surfReport: CitySurfReportSummary | null;
  details: Awaited<ReturnType<typeof getCoastDetails>>;
}

/** Style guide, Surf calls: rating colors over a dark band. */
const RATING_ON_DARK: Record<ScoreLabel, string> = {
  EPIC: "#00D4AA", GOOD: "#00D4AA", FAIR: "#FDB84B", RIDEABLE: "#FDB84B", MEH: "#F4EBD8",
};

interface CoastBreak {
  name: string;
  index: number;
  isClosed: boolean;
  href: string;
  height: string | null;
  rating: ScoreLabel | null;
}

function PhotoCredit({ photo }: { photo: CoastPhoto }): React.JSX.Element {
  return <a href={photo.source}>“{photo.title}” by {photo.author}, {photo.license}</a>;
}

function CoastLabels({ breaks, phone, pier }: {
  breaks: CoastBreak[];
  phone: boolean;
  pier: number;
}): React.JSX.Element {
  const { top, width, height } = coastFrame(phone);
  return (
    <svg className={phone ? styles.overhead : styles.fromWater} viewBox={`0 ${top} ${width} ${height}`}
      role="group" aria-label={phone ? "Coast from above, north at the top" : "Coast from the water, north on the left"}>
      {breaks.map(({ name, href, index, height, rating, isClosed }) => {
        const [x, y] = coastLabelPosition(index, phone, pier);
        return (
          <a key={href} href={href} aria-label={[name, isClosed ? "closed" : height ?? "no data", height ? rating : null].filter(Boolean).join(", ")}>
            <rect x={phone ? 0 : x - 76} y={y - 24} width={phone ? 170 : 152} height={phone ? 54 : 86} fill="transparent" />
            <text x={x} y={y} textAnchor={phone ? "start" : "middle"} className={styles.breakName}>{name}</text>
            <text x={x} y={y + (phone ? 21 : 31)} textAnchor={phone ? "start" : "middle"} className={styles.breakHeight}>
              {isClosed ? "closed" : height ?? "no data"}
              {phone && height && rating && <tspan dx={8} className={styles.breakRating} fill={RATING_ON_DARK[rating]}>{rating}</tspan>}
            </text>
            {!phone && height && rating && (
              <text x={x} y={y + 54} textAnchor="middle" className={styles.breakRating} fill={RATING_ON_DARK[rating]}>{rating}</text>
            )}
          </a>
        );
      })}
    </svg>
  );
}

export function CoastLayout({
  config, params, location, stats, displayCityName, intentCitySlug, beaches, editorial, jsonLd, itemListItems,
  bestTimeToSurfUrl, siblingCities, surfReport, details,
}: Props): React.JSX.Element {
  const { faqs } = generateCityRichContent({
    cityName: displayCityName, stateName: location.state, stateSlug: params.state, stats,
    beaches: beaches.map((beach) => ({ ...beach, average_rating: null })),
  });
  const country = getCountryDisplayNameFromSlug(params.country);
  const state = getUsStateDisplayNameFromSlug(params.state);
  const countryHref = `/beaches/${params.country}`;
  const stateHref = `${countryHref}/${params.state}`;
  const canonical = `${SITE_ORIGIN}${buildCanonicalCityPath(params)}`;
  const best = surfReport?.bestBeach;
  const forecast = surfReport?.bestForecast;
  const byId = new Map(surfReport?.beaches.map((beach) => [beach.beachId, beach]));
  const bySlug = new Map(beaches.map((beach) => [beach.slug, beach]));
  const ordered = config.breaks.map(({ slug, name }, index): CoastBreak | null => {
    const beach = bySlug.get(slug);
    const href = beach && getBeachHrefSafe(beach);
    if (!beach || !href) return null;
    const condition = byId.get(beach.id);
    return { name, index, href, isClosed: condition?.isClosed ?? false, height: condition?.waveHeight ?? null, rating: condition?.callLabel ?? null };
  });
  const extras = beaches.filter(({ slug }) => !config.breaks.some((entry) => entry.slug === slug))
    .sort((a, b) => Number(byId.get(a.id)?.isClosed ?? false) - Number(byId.get(b.id)?.isClosed ?? false));
  const coastBreaks = ordered.filter((entry) => entry !== null)
    .sort((a, b) => Number(a.isClosed) - Number(b.isClosed));
  const bestSpot = best && beaches.find(({ id }) => id === best.beachId);
  const bestHref = bestSpot && getBeachHrefSafe(bestSpot);
  const bestName = config.breaks.find(({ slug }) => slug === best?.beachSlug)?.name ?? best?.beachName;
  const hasBest = Boolean(best && bestName && bestHref);
  const bestDay = best?.isTomorrow ? "tomorrow" : "today";
  const chartDay = forecast?.hourlyForecastDay ?? bestDay;
  const hours = forecast ? coastForecastHours(forecast) : [];
  const window = forecast?.window;
  const windowTime = forecast && window?.start && window?.end
    ? `from ${formatStationTime(window.start, forecast.timezone)} to ${formatStationTime(window.end, forecast.timezone)}`
    : null;
  const rowTime = forecast?.selectedRowTime ? formatStationTime(forecast.selectedRowTime, forecast.timezone) : null;
  const when = best?.isNow ? "now" : [best?.isTomorrow ? "tomorrow" : null, windowTime ?? (rowTime ? `at ${rowTime}` : null)]
    .filter(Boolean).join(" ");
  const sentence = chartDay === bestDay ? describeCoastDay(hours, best?.isTomorrow, Date.now()) : null;
  const highTide = selectCoastHighTide(details.tide);
  const temperature = details.water?.currentTemp;
  const waterDisplay = temperature == null || !Number.isFinite(temperature)
    ? null : `${details.water?.source === "latitude" ? "~" : ""}${Math.round(temperature)}°F`;

  const coast = (
    <section className={styles.shore} aria-labelledby="coast-heading">
      <div className={`${styles.wrap} ${styles.shoreHeader}`}>
        <h2 id="coast-heading">Down the beach, north to south</h2>
        <CoastMotionButton />
      </div>
      <div className={styles.scene}>
        <CoastGraphic landmarks={config.landmarks} heights={ordered.map((entry) => coastHeightFeet(entry?.isClosed ? null : entry?.height ?? null))} />
        <CoastLabels breaks={coastBreaks} phone={false} pier={config.landmarks.pier} />
        <CoastLabels breaks={coastBreaks} phone pier={config.landmarks.pier} />
      </div>
      {extras.length > 0 && (
        <ul className={`${styles.wrap} ${styles.extraBreaks}`}>
          {extras.map((beach) => {
            const href = getBeachHrefSafe(beach);
            return href && <li key={beach.id}><Link href={href}>{beach.name}</Link>{byId.get(beach.id)?.isClosed && " · closed"}</li>;
          })}
        </ul>
      )}
    </section>
  );
  const moreCities = siblingCities.filter(({ name }) => name !== displayCityName).slice(0, 8)
    .filter(({ slug }) => !config.nearbyCities.some((city) => city.slug === slug));
  const height = best?.waveHeight?.match(/^(.+?)(\s*ft)$/i);

  return (
    <>
      <JsonLd data={jsonLd} />
      <ItemListSchema items={itemListItems} name={`Surf Spots in ${displayCityName}`} />
      <WebPageSchema name={`Best Surf Beaches in ${displayCityName}`} url={canonical} />
      <BreadcrumbStructuredData items={[
        { name: "Quiver", url: `${SITE_ORIGIN}/` },
        { name: country, url: `${SITE_ORIGIN}${countryHref}` },
        { name: state, url: `${SITE_ORIGIN}${stateHref}` },
        { name: displayCityName, url: canonical },
      ]} />
      {faqs.length > 0 && <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faqs.map(({ question, answer }) => ({
          "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: answer },
        })),
      }} />}
      <div className={styles.page}>
        <CoastMotion>
          <header className={config.hero ? styles.hero : styles.textHero}>
            {config.hero && <>
              <Image src={config.hero.src} alt={config.hero.alt} fill priority sizes="100vw" />
              <small className={styles.heroCredit}><PhotoCredit photo={config.hero} /></small>
            </>}
            <div className={styles.wrap}>
              <nav className={styles.breadcrumb} aria-label="Breadcrumb">
                <Link href="/">Home</Link><span aria-hidden="true">›</span>
                <Link href={countryHref}>{country}</Link><span aria-hidden="true">›</span>
                <Link href={stateHref}>{state}</Link><span aria-hidden="true">›</span>
                <span aria-current="page">{displayCityName}</span>
              </nav>
              <h1>{displayCityName} surf {bestDay}</h1>
            </div>
          </header>
          {!config.hero && coast}
          {hasBest && best && bestHref ? (
            <section className={`${styles.wrap} ${styles.best}`} aria-labelledby="coast-best">
              <div>
                <h2 id="coast-best">{bestName}</h2>
                {best.waveHeight && <div className={styles.height}>
                  {height ? <>{height[1]}<span>{height[2]}</span></> : best.waveHeight}
                </div>}
                {(best.callLabel || when) && (
                  <p className={styles.when}>
                    {best.callLabel && <span style={{ color: SCORE_LABEL_INK[best.callLabel] }}>{best.callLabel}</span>}
                    {best.callLabel && when ? " " : ""}{when}
                  </p>
                )}
                {sentence && <p className={styles.sentence}>{sentence}</p>}
                <div className={styles.bestActions}>
                  <Button asChild variant="ghost" className={styles.primary}><Link href={bestHref}>See {bestName}</Link></Button>
                  {details.cam && <Link href={details.cam.href}>{details.cam.label}</Link>}
                </div>
              </div>
              <CoastDayChart name={bestName ?? best.beachName} day={chartDay === "today" ? "Today" : "Tomorrow"}
                showDay={chartDay !== bestDay} rows={hours} tide={details.tide?.curve ?? []} highTide={highTide?.time ?? null}
                window={chartDay === bestDay && window ? window : { start: null, end: null }} rating={best.callLabel} />
            </section>
          ) : (
            <p className={`${styles.wrap} ${styles.empty}`}>
              {surfReport && beaches.every(({ id }) => byId.get(id)?.isClosed)
                ? "Every break here is closed for water quality."
                : <>Today&apos;s surf isn&apos;t in yet.</>}
            </p>
          )}
          {config.hero && coast}
        </CoastMotion>
        {(config.waterPhoto || (intentCitySlug && (waterDisplay || highTide)) || bestTimeToSurfUrl) && (
          <section className={`${styles.wrap} ${styles.town}`}>
            {config.waterPhoto && (
              <figure>
                <Image src={config.waterPhoto.src} alt={config.waterPhoto.alt} width={1280} height={853}
                  sizes="(max-width: 820px) 100vw, 650px" />
                <figcaption><PhotoCredit photo={config.waterPhoto} /></figcaption>
              </figure>
            )}
            {(intentCitySlug && (waterDisplay || highTide) || bestTimeToSurfUrl) && <div>
              <h2>Water and tide</h2>
              <ul className={styles.facts}>
                {intentCitySlug && waterDisplay && <li><Link href={`/water-temp/${intentCitySlug}`}>Water <b>{waterDisplay}</b></Link></li>}
                {intentCitySlug && highTide && <li><Link href={`/tide/${intentCitySlug}`}>High tide <b>{highTide.value}</b></Link></li>}
                {bestTimeToSurfUrl && <li><Link href={bestTimeToSurfUrl}>Best months to surf here <b aria-hidden="true">→</b></Link></li>}
              </ul>
            </div>}
          </section>
        )}
        {hasBest && best && bestName && (
          <div className={styles.wrap}>
            <AlertCaptureCta variant="plain" className={styles.alert} pageContext="city-surf-report"
              beachId={best.beachId} beachName={bestName} source={`city-hub-${params.city}-${params.state}`} />
          </div>
        )}
        <div className={`${styles.wrap} ${styles.end}`}>
          {editorial && (
            <section className={styles.editorial} aria-label={`About surfing in ${displayCityName}`}>
              {[editorial.seo_intro, ...(editorial.description ?? []), ...(editorial.session_timing ?? []).map(({ summary }) => summary),
                editorial.seo_local_guidance, ...(editorial.planning_checklist ?? [])].filter(Boolean).map((copy, i) => <p key={i}>{copy}</p>)}
            </section>
          )}
          {faqs.length > 0 && <section>
            <h2>Questions about surfing here</h2>
            {faqs.map(({ question, answer, richAnswer }) => (
              <details key={question}>
                <summary>{question}</summary>
                {richAnswer ? <RichContentRenderer content={richAnswer} /> : <p>{answer}</p>}
              </details>
            ))}
          </section>}
          <section className={styles.nearby}>
            <h2>Nearby</h2>
            <ul>
              {config.nearbyCities.map(({ name, slug }) => (
                <li key={slug}><Link href={buildCityHubUrl(params.state, slug)}>{name}</Link></li>
              ))}
              <li><Link href={stateHref}>All {state}</Link></li>
            </ul>
            {moreCities.length > 0 && <details>
              <summary>More {state} surf cities</summary>
              <ul>
                {moreCities.map(({ name, slug }) => (
                  <li key={slug}><Link href={buildCityHubUrl(params.state, slug)}>{name}</Link></li>
                ))}
              </ul>
            </details>}
          </section>
        </div>
      </div>
    </>
  );
}

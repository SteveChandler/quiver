import { PhotoCredit } from "@/components/photos/photo-credit";
import Image from "next/image";
import Link from "next/link";
import type { TopCityInState } from "@/actions/beach/beach-location-actions";
import type { CityBeachCondition, CitySurfReportSummary } from "@/actions/city/city-conditions-actions";
import { SanDiegoStaysLink } from "@/components/affiliates/stay22-lodging";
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
import type { CityCoastConfig } from "@/lib/data/city-coast-pages";
import { generateCityRichContent } from "@/lib/seo/city-content-generator";
import { RichContentRenderer } from "@/lib/seo/rich-content";
import { waterSentence } from "@/lib/services/discovery/week-scout-glance-water";
import { formatStationTime } from "@/lib/tide-stations/format";
import { getBeachHrefSafe, getCountryDisplayNameFromSlug, getUsStateDisplayNameFromSlug } from "@/lib/utils/beach-url-utils";
import { getLocalDateString, resolveBeachTimezone } from "@/lib/utils/timezone-utils";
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
  isClosed: boolean;
  href: string;
  height: string | null;
  /** The height's day, when the page heading does not already say it. */
  day: "today" | "tomorrow" | null;
  rating: ScoreLabel | null;
}

interface CoastLabel extends CoastBreak {
  index: number;
  /** The break an area's height belongs to, when the area has another name. */
  pickName?: string;
}

interface CoastDirectoryGroup {
  id: string;
  name: string;
  breaks: CoastBreak[];
}

function coastBreak(name: string, href: string, condition?: CityBeachCondition, isTomorrowPage = false): CoastBreak {
  const isClosed = condition?.isClosed ?? false;
  const height = isClosed ? null : condition?.waveHeight ?? null;
  const day = condition?.isTomorrow ? "tomorrow" : isTomorrowPage ? "today" : null;
  return {
    name, href, isClosed, height,
    day: height ? day : null,
    rating: isClosed ? null : condition?.callLabel ?? null,
  };
}

function closedLast(a: CoastBreak, b: CoastBreak): number {
  return Number(a.isClosed) - Number(b.isClosed);
}

function CoastDirectory({ groups, closure }: {
  groups: CoastDirectoryGroup[];
  closure: string | null;
}): React.JSX.Element {
  const count = groups.reduce((total, group) => total + group.breaks.length, 0);
  return (
    <section className={`${styles.wrap} ${styles.directory}`} aria-labelledby="coast-directory">
      <h2 id="coast-directory">All {count} {count === 1 ? "break" : "breaks"}</h2>
      {closure && <p className={styles.closure}>{closure}</p>}
      <div className={styles.groups}>
        {groups.map(({ id, name, breaks }) => (
          <div key={id} id={id} className={styles.group}>
            <h3>{name}</h3>
            <ul>
              {breaks.map(({ name, href, isClosed, height, day, rating }) => (
                <li key={href}>
                  <Link href={href}>
                    <span className={styles.directoryName}>{name}</span>
                    <b>{isClosed ? "closed" : height ?? "—"}{day && <span className={styles.directoryDay}> {day}</span>}</b>
                    {rating && <span className={styles.directoryRating} style={{ color: SCORE_LABEL_INK[rating] }}>{rating}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function CoastLabels({ breaks, phone, pier }: {
  breaks: CoastLabel[];
  phone: boolean;
  pier?: number;
}): React.JSX.Element {
  const { top, width, height } = coastFrame(phone);
  return (
    <svg className={phone ? styles.overhead : styles.fromWater} viewBox={`0 ${top} ${width} ${height}`}
      role="group" aria-label={phone ? "Coast from above, north at the top" : "Coast from the water, north on the left"}>
      {breaks.map(({ name, href, index, height, day, rating, isClosed, pickName }) => {
        const [x, y] = coastLabelPosition(index, phone, pier);
        // The break name takes its own line above the height, which stays clear of the piers.
        const areaY = pickName ? y - 20 : y;
        return (
          <a key={href} href={href} aria-label={[name, pickName, isClosed ? "closed" : height ?? "no data", day, height ? rating : null].filter(Boolean).join(", ")}>
            <rect x={phone ? 0 : x - 76} y={areaY - 24} width={phone ? 170 : 152} height={(phone ? 54 : 86) + (pickName ? 20 : 0)} fill="transparent" />
            <text x={x} y={areaY} textAnchor={phone ? "start" : "middle"} className={styles.breakName}>{name}</text>
            {pickName && <text x={x} y={areaY + 19} textAnchor={phone ? "start" : "middle"} className={styles.pickName}>{pickName}</text>}
            <text x={x} y={y + (phone ? 21 : 31)} textAnchor={phone ? "start" : "middle"} className={styles.breakHeight}>
              {isClosed ? "closed" : height ?? "no data"}
              {phone && height && rating && <tspan dx={8} className={styles.breakRating} fill={RATING_ON_DARK[rating]}>{rating}</tspan>}
              {phone && day && <tspan dx={8} className={styles.breakDay}>{day}</tspan>}
            </text>
            {!phone && height && (rating || day) && (
              <text x={x} y={y + 54} textAnchor="middle" className={styles.breakRating}>
                {rating && <tspan fill={RATING_ON_DARK[rating]}>{rating}</tspan>}
                {day && <tspan dx={rating ? 8 : 0} className={styles.breakDay}>{day}</tspan>}
              </text>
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
    closedBeachIds: new Set(surfReport?.beaches.filter(({ isClosed }) => isClosed).map(({ beachId }) => beachId)),
    beaches: config.areas ? beaches : beaches.map((beach) => ({ ...beach, average_rating: null })),
  });
  const country = getCountryDisplayNameFromSlug(params.country);
  const state = getUsStateDisplayNameFromSlug(params.state);
  const countryHref = `/beaches/${params.country}`;
  const stateHref = `${countryHref}/${params.state}`;
  const canonical = `${SITE_ORIGIN}${buildCanonicalCityPath(params)}`;
  const best = surfReport?.bestBeach;
  const forecast = surfReport?.bestForecast;
  const conditions = surfReport?.beaches ?? [];
  const byId = new Map(conditions.map((beach) => [beach.beachId, beach]));
  const bySlug = new Map(beaches.map((beach) => [beach.slug, beach]));
  const configuredBreaks = config.breaks ?? config.areas.flatMap((area) => area.breaks);
  const configuredSlugs = new Set(configuredBreaks.map(({ slug }) => slug));

  function entry(beach: BeachWithMetrics, name: string): CoastBreak | null {
    const href = getBeachHrefSafe(beach);
    return href ? coastBreak(name, href, byId.get(beach.id), best?.isTomorrow) : null;
  }

  const extras = beaches.filter(({ slug }) => !configuredSlugs.has(slug ?? ""))
    .map((beach) => entry(beach, beach.name)).filter((item) => item !== null).sort(closedLast);
  const areaGroups = config.areas?.map((area, index) => {
    const members = area.breaks.flatMap(({ slug, name }) => {
      const beach = bySlug.get(slug);
      const row = beach && entry(beach, name);
      return beach && row ? [{ id: beach.id, name, row }] : [];
    });
    const memberIds = new Set(members.map(({ id }) => id));
    const pick = conditions.find(({ beachId, isClosed }) => memberIds.has(beachId) && !isClosed);
    const pickName = members.find(({ id }) => id === pick?.beachId)?.name;
    const isClosed = members.length > 0 && members.every(({ row }) => row.isClosed);
    const id = `coast-area-${area.id}`;
    const label: CoastLabel = {
      ...coastBreak(area.name, `#${id}`, pick, best?.isTomorrow),
      index, isClosed, pickName: pickName === area.name ? undefined : pickName,
    };
    return { id, name: area.name, breaks: members.map(({ row }) => row).sort(closedLast), label, pick };
  });
  const ordered = areaGroups?.map(({ label }) => label) ?? config.breaks?.map(({ slug, name }, index) => {
    const beach = bySlug.get(slug);
    const row = beach && entry(beach, name);
    return row ? { ...row, index } : null;
  }) ?? [];
  const coastBreaks = ordered.filter((item) => item !== null);
  if (!areaGroups) coastBreaks.sort(closedLast);
  const showTodayLine = !best?.isTomorrow && areaGroups?.some(({ pick }) => Boolean(pick)) &&
    areaGroups.every(({ pick, label }) => label.isClosed || pick?.isTomorrow === false);
  const directoryGroups = areaGroups && (extras.length > 0
    ? [...areaGroups, { id: "coast-area-more-breaks", name: "More breaks", breaks: extras }]
    : areaGroups);
  const closedBeaches = conditions.filter(({ isClosed }) => isClosed).map(({ beachName }) => beachName);
  const timezone = resolveBeachTimezone(forecast?.timezone ?? beaches[0]?.timezone);
  const closure = directoryGroups && closedBeaches.length > 0
    ? waterSentence({ rain: null, closedBeaches }, getLocalDateString(new Date(), timezone), timezone)
    : null;
  const bestSpot = best && beaches.find(({ id }) => id === best.beachId);
  const bestHref = bestSpot && getBeachHrefSafe(bestSpot);
  const bestName = configuredBreaks.find(({ slug }) => slug === best?.beachSlug)?.name ?? best?.beachName;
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
      {config.areas ? (
        <div className={`${styles.wrap} ${styles.areaShoreHeader}`}>
          <h2 id="coast-heading">{config.heading}</h2>
          <div>
            {showTodayLine && <p>{config.todayLine}</p>}
            <CoastMotionButton />
          </div>
        </div>
      ) : (
        <div className={`${styles.wrap} ${styles.shoreHeader}`}>
          <h2 id="coast-heading">Down the beach, north to south</h2>
          <CoastMotionButton />
        </div>
      )}
      <div className={styles.scene}>
        <CoastGraphic landmarks={config.landmarks} heights={ordered.map((entry) => coastHeightFeet(entry?.height ?? null))} />
        <CoastLabels breaks={coastBreaks} phone={false} pier={config.breaks ? config.landmarks.pier : undefined} />
        <CoastLabels breaks={coastBreaks} phone pier={config.breaks ? config.landmarks.pier : undefined} />
      </div>
      {!directoryGroups && extras.length > 0 && (
        <ul className={`${styles.wrap} ${styles.extraBreaks}`}>
          {extras.map(({ name, href, isClosed }) => (
            <li key={href}><Link href={href}>{name}</Link>{isClosed && " · closed"}</li>
          ))}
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
      <div className={config.areas ? `${styles.page} ${styles.areaPage}` : styles.page}>
        <CoastMotion>
          <header className={config.hero ? styles.hero : styles.textHero}>
            {config.hero && <>
              <Image src={config.hero.src} alt={config.hero.alt} fill priority sizes="100vw"
                className={config.colorHero ? styles.colorHero : undefined} />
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
        {directoryGroups && <CoastDirectory groups={directoryGroups} closure={closure} />}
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
          <SanDiegoStaysLink params={params} />
          {editorial && !config.areas && (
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

import { compassPointToWord, type CompassPoint } from "@/lib/utils/distance-utils";
import { formatWaterTemp } from "@/lib/utils/wetsuit-utils";
import type { WaterTempSource, WaterTempStationFields } from "@/types/forecast";

export const WATER_TEMP_STATION_SELECT = `water_temp_station_id:raw_forecast->>water_temp_station_id,
  water_temp_station_name:raw_forecast->>water_temp_station_name,
  water_temp_station_km:raw_forecast->>water_temp_station_km,
  water_temp_station_bearing:raw_forecast->>water_temp_station_bearing,
  water_temp_observed_at:raw_forecast->>water_temp_observed_at`;

export type WaterTempStationRow = {
  [Key in keyof WaterTempStationFields]?: WaterTempStationFields[Key] | string | null;
};

export function pickWaterTempStationFields({
  water_temp_station_id,
  water_temp_station_name,
  water_temp_station_km,
  water_temp_station_bearing,
  water_temp_observed_at,
}: WaterTempStationRow): WaterTempStationRow | undefined {
  const fields = {
    water_temp_station_id,
    water_temp_station_name,
    water_temp_station_km,
    water_temp_station_bearing,
    water_temp_observed_at,
  };
  return Object.values(fields).some((value) => value != null) ? fields : undefined;
}

type StationSource = "ioos" | "coops" | "ndbc";

interface WaterTempStation {
  source: StationSource;
  id: string | undefined;
  name: string | undefined;
  km: number | undefined;
  bearing: CompassPoint | undefined;
  observedAt: string;
  observedMs: number;
}

const FIVE_MINUTES_MS = 5 * 60_000;
const HOUR_MS = 3_600_000;
const COMPASS_POINTS: ReadonlySet<string> = new Set<CompassPoint>(["N", "NE", "E", "SE", "S", "SW", "W", "NW"]);
const STATE_SUFFIX = /,\s*(?:AK|AL|AR|AS|AZ|CA|CO|CT|DC|DE|FL|GA|GU|HI|IA|ID|IL|IN|KS|KY|LA|MA|MD|ME|MI|MN|MO|MP|MS|MT|NC|ND|NE|NH|NJ|NM|NV|NY|OH|OK|OR|PA|PR|RI|SC|SD|TN|TX|UM|UT|VA|VI|VT|WA|WI|WV|WY)\s*$/i;

export function parseWaterTempStation(
  row: WaterTempStationRow & { water_temp_source?: string | null },
  now: Date,
): WaterTempStation | null {
  if (row.water_temp_source !== "ioos" && row.water_temp_source !== "coops" && row.water_temp_source !== "ndbc") return null;
  const id = row.water_temp_station_id?.trim() || undefined;
  const name = row.water_temp_station_name?.trim() || undefined;
  const observedAt = row.water_temp_observed_at;
  if ((!id && !name) || !observedAt) return null;
  const observedMs = Date.parse(observedAt);
  if (!Number.isFinite(observedMs) || observedMs - now.getTime() > FIVE_MINUTES_MS) return null;

  const rawKm = row.water_temp_station_km;
  const km = rawKm == null || (typeof rawKm === "string" && !rawKm.trim())
    ? NaN : Number(rawKm);
  const bearing = row.water_temp_station_bearing;
  return {
    source: row.water_temp_source,
    id,
    name,
    km: Number.isFinite(km) && km >= 0 ? km : undefined,
    bearing: bearing && COMPASS_POINTS.has(bearing) ? bearing as CompassPoint : undefined,
    observedAt,
    observedMs,
  };
}

const MACHINE_SLUG = /^[a-z0-9]+(?:[_-][a-z0-9]+)+$/;

/** IOOS stores the dataset id as the station name (`edu_ucsd_cdip_201`, `wmo_46054`). */
function nameFromIoosSlug(slug: string): string {
  const cdip = /^edu_ucsd_cdip_(\d+)$/.exec(slug);
  if (cdip) return `CDIP buoy ${cdip[1]}`;
  const ndbc = /^wmo_([a-z0-9]+)$/.exec(slug);
  if (ndbc) return /^\d+$/.test(ndbc[1]) ? `NDBC buoy ${ndbc[1]}` : `NDBC station ${ndbc[1].toUpperCase()}`;
  return `Station ${slug}`;
}

function stationIdLabel(stationId: string, source: StationSource): string {
  return source === "ndbc" ? `NDBC buoy ${stationId}` : `Station ${stationId}`;
}

export function formatWaterTempStationName(
  raw?: string | null,
  stationId?: string,
  source: StationSource = "coops",
): { full: string; short: string } {
  const name = raw?.trim();
  if (source === "ioos" && (name ? name === stationId || MACHINE_SLUG.test(name) : MACHINE_SLUG.test(stationId ?? ""))) {
    const label = nameFromIoosSlug(name || stationId!);
    return { full: label, short: label };
  }
  if (!name) {
    const label = stationId ? stationIdLabel(stationId, source) : "";
    return { full: label, short: label };
  }
  const withoutState = name.replace(STATE_SUFFIX, "");
  // Only the NOAA catalog is known to hold no acronyms; an IOOS name can (SCCOOS, NDBC).
  const full = source === "coops"
    ? withoutState.replace(/\p{L}+/gu, (word) =>
        word.length > 1 && word === word.toUpperCase()
          ? word[0] + word.slice(1).toLowerCase()
          : word,
      )
    : withoutState;
  const short = full.split(/ \(|,/, 1)[0].trim();
  return { full, short };
}

export function parseWaterTempSource(value: unknown): WaterTempSource | null {
  return value === "ioos" || value === "coops" || value === "ndbc" || value === "latitude"
    ? value
    : null;
}

interface WaterTempSourceContext {
  source?: WaterTempSource | null;
  beachName: string;
  cityName: string;
}

function sensorLocation({ source, beachName, cityName }: WaterTempSourceContext): string | null {
  if (source === "ioos") return `a water sensor near ${beachName}`;
  if (source === "coops") return `a NOAA station near ${cityName}`;
  if (source === "ndbc") return `a NOAA buoy near ${cityName}`;
  return null;
}

export function getWaterTempSourceLabel(context: WaterTempSourceContext): { eyebrow: string; line: string } {
  const sensor = sensorLocation(context);
  if (sensor) {
    return {
      eyebrow: context.source === "ioos" ? "Measured" : "Nearby station",
      line: `From ${sensor}`,
    };
  }
  if (context.source === "latitude") {
    return { eyebrow: "Estimate", line: "Seasonal estimate, no sensor nearby" };
  }
  return { eyebrow: "Source unknown", line: "Source not on record" };
}

export function formatWaterTempWetsuitAdvice(
  tempF: number,
  context: WaterTempSourceContext,
  description: string,
): string {
  const temp = formatWaterTemp(tempF);
  if (context.source === "latitude") {
    return `About ${temp} is a seasonal estimate here; no sensor nearby to confirm. ${description}.`;
  }
  const sensor = sensorLocation(context);
  return sensor ? `${temp} from ${sensor}. ${description}.` : description;
}

interface ReadingTime {
  dateTime: string;
  label: string;
}

export interface WaterTempDisplay {
  eyebrow: string;
  eyebrowTone: "ink" | "orange" | "red";
  valueLine: string;
  metaParts: Array<string | ReadingTime>;
  wetsuitSentence: string | null;
  beachQualifier: string;
  dimNumber: boolean;
  approximate: boolean;
}

interface WaterTempDisplayInput extends WaterTempSourceContext {
  tempF: number;
  description: string;
  station?: WaterTempStationRow;
  surface: "beach" | "city";
  sharedStationId?: string;
}

function formatReadingTime(station: WaterTempStation, timeZone: string): ReadingTime {
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "numeric", minute: "2-digit",
  }).format(station.observedMs).replace(",", "").replace(/\s+/g, " ");
  return { dateTime: station.observedAt, label };
}

export function getWaterTempDisplay(
  input: WaterTempDisplayInput,
  now: Date,
  timeZone: string,
): WaterTempDisplay {
  const { source, tempF, surface, description, beachName, cityName } = input;
  const station = parseWaterTempStation({ ...input.station, water_temp_source: source }, now);
  if (!station) {
    const { eyebrow, line } = getWaterTempSourceLabel(input);
    const estimate = source === "latitude";
    return {
      eyebrow,
      eyebrowTone: estimate ? "red" : "ink",
      valueLine: line,
      metaParts: [],
      wetsuitSentence: source || surface === "city"
        ? formatWaterTempWetsuitAdvice(tempF, input, description)
        : null,
      beachQualifier: `for ${tempF}°F${estimate ? " on a seasonal estimate" : ""}`,
      dimNumber: estimate,
      approximate: estimate,
    };
  }

  const ageMs = Math.max(0, now.getTime() - station.observedMs);
  const old = ageMs > 6 * HOUR_MS;
  const hours = Math.floor(ageMs / HOUR_MS);
  const miles = station.km == null ? null : station.km * 0.621371;
  const distance = miles == null ? null : `${miles.toFixed(miles < 9.95 ? 1 : 0)} mi`;
  const measured = !old && miles != null && miles <= 2;
  const eyebrow = old
    ? `Old reading · ${hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`}`
    : measured ? "Measured" : "Nearby station";
  const { full, short } = formatWaterTempStationName(station.name, station.id, station.source);
  const direction = station.bearing ? ` ${compassPointToWord(station.bearing)}` : "";
  const time = formatReadingTime(station, timeZone);
  const metaParts: WaterTempDisplay["metaParts"] = [];
  // An IOOS id is a dataset slug; the readable name already carries its number.
  if (source === "coops" && station.id && full !== `Station ${station.id}`) {
    metaParts.push(`NOAA ${station.id}`);
  }
  if (source === "ndbc" && station.id && full !== stationIdLabel(station.id, "ndbc")) {
    metaParts.push(stationIdLabel(station.id, "ndbc"));
  }
  if (measured && distance) metaParts.push(`${distance} from ${beachName}`);
  metaParts.push({ ...time, label: `${old ? "last read" : "read"} ${time.label}` });
  if (surface === "beach" && !old && !measured) metaParts.push(`not a reading at ${beachName}`);
  if (surface === "city" && station.id && station.id === input.sharedStationId) {
    metaParts.push(`one station for all ${cityName} breaks`);
  }

  const temp = formatWaterTemp(tempF);
  const weekday = old
    ? new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(station.observedMs)
    : null;
  return {
    eyebrow,
    eyebrowTone: old ? "red" : measured ? "ink" : "orange",
    valueLine: surface === "beach" && !measured && distance
      ? `${full} · ${distance}${direction}`
      : full,
    metaParts,
    wetsuitSentence: weekday
      ? `${weekday}'s reading was ${temp} at ${short}. ${description}. Water can drop overnight, so check before you paddle out.`
      : `${temp} at ${short}. ${description}.`,
    beachQualifier: weekday ? `for ${weekday}'s ${temp}` : `for ${temp} at ${short}`,
    dimNumber: old,
    approximate: false,
  };
}

interface ComparisonReading {
  source?: WaterTempSource | null;
  tempF: number;
  station?: WaterTempStationRow;
}

export interface WaterTempComparisonDisplay {
  intro: string | { prefix: string; time: ReadingTime; suffix: string };
  sharedStationId?: string;
  stationTags: Array<string | null>;
}

const GRID_CAVEAT = "Water at each break can run a degree or two off.";

function getPhaseOneGridIntro(readings: ComparisonReading[]): string {
  if (readings.every(({ source }) => source === "latitude")) {
    return "These are seasonal estimates, not readings. No water sensor is near these breaks.";
  }
  const first = readings[0];
  const shownTemp = Math.round(first.tempF);
  if (readings.length > 1 && first.source && first.source !== "latitude" &&
      readings.every(({ source, tempF }) => source === first.source && Math.round(tempF) === shownTemp)) {
    return `All ${readings.length} breaks show the same reading. ${GRID_CAVEAT}`;
  }
  return `Each value comes from the nearest station or sensor on record, or a seasonal estimate where none is in range. ${GRID_CAVEAT}`;
}

export function getWaterTempComparisonDisplay(
  readings: ComparisonReading[],
  now: Date,
  timeZone: string,
): WaterTempComparisonDisplay {
  const stations = readings.map(({ source, station }) =>
    parseWaterTempStation({ ...station, water_temp_source: source }, now),
  );
  // A bare place name on a card reads as the break's own location.
  const stationTags = stations.map((station) => {
    if (!station) return null;
    const { short } = formatWaterTempStationName(station.name, station.id, station.source);
    const noun = station.source === "ndbc" ? "buoy" : "station";
    return (/\b(?:station|buoy)\b/i.test(short) ? short : `${short} ${noun}`).toUpperCase();
  });
  const first = stations[0];
  // The cron builds a city's beaches in different shards, so one station gives them different reading times.
  const shared = stations.length > 1 && first?.id != null && stations.every((station) => station?.id === first.id);
  if (!shared) {
    return { intro: getPhaseOneGridIntro(readings), stationTags };
  }
  const newest = stations.reduce<WaterTempStation>(
    (latest, station) => station && station.observedMs > latest.observedMs ? station : latest,
    first,
  );
  return {
    intro: {
      prefix: `All ${readings.length} breaks use one station: ${formatWaterTempStationName(first.name, first.id, first.source).full}, last read `,
      time: formatReadingTime(newest, timeZone),
      suffix: `. ${GRID_CAVEAT}`,
    },
    sharedStationId: first.id,
    stationTags,
  };
}

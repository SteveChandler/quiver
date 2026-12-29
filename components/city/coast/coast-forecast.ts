import type { CityBestForecast } from "@/actions/city/city-conditions-actions";
import { resolveWindDirection } from "@/lib/alerts/degree-utils";
import { cardinalToDegrees } from "@/lib/services/forecast/forecast-transformer";
import { metresToFeet } from "@/lib/tide-stations/series";
import { parseWaveHeight, parseWindSpeed } from "@/lib/utils/forecast-parsing";
import { formatFeet, formatStationTime } from "@/lib/tide-stations/format";
import type { CityTideView } from "@/lib/tides/city-tide-view";

const MPH_TO_METRES_PER_SECOND = 0.44704;
const HOUR = 3600_000;

interface CoastWind {
  mph: number;
  degrees: number | null;
  side: ReturnType<typeof resolveWindDirection>;
}

export interface CoastHour {
  time: number;
  localHour: number;
  label: string;
  height: string | null;
  feet: number | null;
  wind: CoastWind | null;
}

export function coastHeightFeet(value: string | null): number | null {
  if (!value) return null;
  if (value.toLowerCase() === "flat") return 0;
  const meters = parseWaveHeight(value);
  return meters === null ? null : metresToFeet(meters);
}

export function coastForecastHours(forecast: CityBestForecast): CoastHour[] {
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: forecast.timezone, hourCycle: "h23", hour: "numeric", minute: "numeric" });
  return forecast.hourlyForecasts.flatMap((row) => {
    const time = Date.parse(row.forecast_at);
    if (!Number.isFinite(time)) return [];
    const parts = clock.formatToParts(time);
    const hours = Number(parts.find(({ type }) => type === "hour")?.value);
    const minutes = Number(parts.find(({ type }) => type === "minute")?.value);
    const speed = parseWindSpeed(row.wind_speed);
    const degrees = cardinalToDegrees(row.wind_direction);
    const orientation = forecast.orientation;
    const side = degrees === null ? null : resolveWindDirection(degrees,
      orientation.wind_offshore_deg, orientation.wind_offshore_tol_deg, orientation.aspect_deg);
    return [{
      time, localHour: hours + minutes / 60,
      label: formatStationTime(time, forecast.timezone).replace(":00 ", " "),
      height: row.wave_height,
      feet: coastHeightFeet(row.wave_height),
      wind: speed === null ? null : { mph: Math.round(speed / MPH_TO_METRES_PER_SECOND), degrees, side },
    }];
  }).sort((a, b) => a.time - b.time);
}

const COMPASS = ["north", "north-northeast", "northeast", "east-northeast", "east", "east-southeast",
  "southeast", "south-southeast", "south", "south-southwest", "southwest", "west-southwest",
  "west", "west-northwest", "northwest", "north-northwest"];

function continuous(rows: CoastHour[]): boolean {
  return rows.length >= 2 && rows.every(({ time }, i) => i === 0 || time - rows[i - 1].time <= 3 * HOUR);
}

export function describeCoastDay(rows: CoastHour[], tomorrow = false, now: number | null = null): string | null {
  const morning = rows.filter(({ localHour }) => localHour >= 7 && localHour <= 12);
  const afternoon = rows.filter(({ localHour }) => localHour >= 13 && localHour <= 18);
  if (!continuous(morning) || !continuous(afternoon)) return null;
  if (morning[0].localHour > 9 || morning.at(-1)!.localHour < 10) return null;
  if (now !== null && now > afternoon.at(-1)!.time) return null;
  if (!morning.every(({ wind, feet }) => feet !== null && wind && wind.mph <= 5)) return null;

  const morningHigh = Math.max(...morning.map(({ feet }) => feet!));
  if (!afternoon.every(({ feet }) => feet !== null && feet >= morningHigh + 0.25)) return null;
  const last = afternoon.at(-1)!;
  if (!last.wind || last.wind.degrees === null || last.wind.mph === 0) return null;
  const direction = COMPASS[Math.round(last.wind.degrees / 22.5) % COMPASS.length];
  const suffix = last.wind.side === "onshore" ? " on it" : "";
  const timing = afternoon.every(({ wind }) => wind?.degrees === last.wind?.degrees && wind?.mph === last.wind?.mph)
    ? suffix : ` at ${last.label}`;
  const offshore = morning.every(({ wind }) => wind?.side === "offshore" && wind.mph > 0) ? " offshore" : "";
  const morningTime = morning.at(-1)!.localHour === 12 ? "until lunch" : tomorrow ? "tomorrow morning" : "this morning";
  return `Light${offshore} wind ${morningTime}. Bigger ${tomorrow ? "tomorrow" : "this"} afternoon, with a ${last.wind.mph} mph ${direction} wind${timing}.`;
}

export function selectCoastHighTide(view: CityTideView | null): { time: number; value: string } | null {
  const high = view?.extremes.find(({ type, ts }) => type === "high" && Date.parse(ts) >= view.renderedAtMs);
  if (!view || !high) return null;
  const time = Date.parse(high.ts);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: view.timeZone, weekday: "short", day: "numeric" });
  // The next high is at most about a day away, so a different local day is tomorrow.
  const isToday = day.format(time) === day.format(view.renderedAtMs);
  return { time, value: `${formatFeet(high.heightM)} at ${formatStationTime(time, view.timeZone)}${isToday ? "" : " tomorrow"}` };
}

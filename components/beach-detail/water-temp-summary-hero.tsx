import Link from "next/link";
import { ArrowUpRight, Thermometer } from "lucide-react";

import { WaterTempEmptyState, WaterTempSourceBlock } from "@/components/shared/water-temp-source";
import { getWaterTempDisplay } from "@/lib/utils/water-temp-source";
import { describeWaterFeel, getWetsuitRecommendation } from "@/lib/utils/wetsuit-utils";
import type { WaterTempMetaData } from "@/lib/seo/water-temp-meta-data";

interface WaterTempSummaryHeroProps {
  beachName: string;
  /** Omitted where no city water-temp guide exists (outside US states). */
  seasonalTrendsHref?: string;
  seasonalTrendsLocation: string;
  waterTempData: WaterTempMetaData;
  now: Date;
  timeZone: string;
}

function toCelsius(tempF: number): number {
  return Math.round(((tempF - 32) * 5) / 9);
}

export function WaterTempSummaryHero({
  beachName,
  seasonalTrendsHref,
  seasonalTrendsLocation,
  waterTempData,
  now,
  timeZone,
}: WaterTempSummaryHeroProps): React.JSX.Element {
  const { tempF, wetsuitRec, source, station } = waterTempData;

  if (tempF === null) {
    return (
      <div className="border-y-2 border-ink py-4">
        <WaterTempEmptyState />
      </div>
    );
  }

  const tempC = toCelsius(tempF);
  const feel = describeWaterFeel(tempF);
  const profile = feel.charAt(0).toUpperCase() + feel.slice(1);
  const display = getWaterTempDisplay({
    source, station, beachName, cityName: seasonalTrendsLocation, tempF,
    description: getWetsuitRecommendation(tempF).description, surface: "beach",
  }, now, timeZone);
  const numberTone = display.dimNumber ? "text-[#6B6252]" : "";

  return (
    <div
      aria-label={`Current water temperature at ${beachName}`}
      className="flex flex-col gap-4 border-y-2 border-[#11100D] py-4 sm:flex-row sm:items-center sm:gap-6"
      role="group"
    >
      {/* Self-contained stamp: the zine `.stamp-circle` class is namespaced under
          `.zine-tab` and depends on the `#zine-rough-edge` SVG filter, neither of
          which exists outside the zine stage — using it here rendered an
          unstyled, invisible text run. */}
      <div
        aria-hidden="true"
        className={`flex size-[120px] shrink-0 flex-col items-center justify-center rounded-full border-4 border-[#11100D] bg-[#F4EBD8]/60 text-center font-heading font-black uppercase leading-[0.95] tracking-[0.06em] text-[#8A5E00]${display.dimNumber ? " border-dashed" : ""}`}
      >
        <span className="text-[15px]">Water</span>
        <span className={`mt-0.5 text-[28px] leading-none ${numberTone}`}>{display.approximate && "~"}{tempF}°F</span>
        <span className={`text-[15px] ${numberTone}`}>{display.approximate && "~"}{tempC}°C</span>
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full inline-flex items-center gap-1.5 border-2 border-[#11100D] bg-[#F78E42] px-2.5 py-1 font-[family-name:var(--font-mono)] text-[11px] font-black uppercase tracking-[0.14em] text-[#11100D] shadow-[2px_2px_0_#8A5E00]">
            <Thermometer className="h-3.5 w-3.5" aria-hidden="true" />
            {profile}
          </span>
          <span className="font-[family-name:var(--font-mono)] text-xs font-bold uppercase tracking-[0.12em] text-[#5F5646]">
            {tempF}°F / {tempC}°C
          </span>
        </div>

        <div className="mt-3">
          <WaterTempSourceBlock display={display} />
        </div>

        {wetsuitRec ? (
          <div className="mt-3 text-ink">
            <span className="block font-[family-name:var(--font-mono)] text-[10px] font-black uppercase tracking-[0.16em] text-[#5F5646]">
              Recommended wetsuit
            </span>
            <strong className="mt-0.5 block font-[family-name:var(--font-zine-display)] text-xl font-black uppercase leading-tight sm:text-2xl">
              {wetsuitRec}
            </strong>
            <p className="mt-1 font-mono text-xs">
              {display.beachQualifier}
            </p>
            {display.wetsuitSentence && (
              <p className="mt-2 text-sm">
                {display.wetsuitSentence}
              </p>
            )}
          </div>
        ) : null}

        {seasonalTrendsHref ? (
          <Link
            href={seasonalTrendsHref}
            className="mt-3 inline-flex min-h-11 items-center gap-1.5 font-[family-name:var(--font-mono)] text-xs font-black uppercase tracking-[0.09em] text-[#AA4918] underline decoration-2 underline-offset-4 transition-colors hover:text-[#11100D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#11100D] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F4EBD8]"
          >
            Seasonal water trends for {seasonalTrendsLocation}
            <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    </div>
  );
}

import { Fragment } from "react";
import type { WaterTempDisplay } from "@/lib/utils/water-temp-source";

const EYEBROW_TONES = {
  ink: "text-ink",
  orange: "text-[#AA4918]",
  red: "text-[#B91C1C]",
};

export function WaterTempSourceBlock({
  display: { eyebrow, eyebrowTone, valueLine, metaParts },
}: { display: WaterTempDisplay }): React.JSX.Element {
  return (
    <div className="space-y-1">
      <p className={`font-mono text-[11px] font-bold uppercase tracking-[0.16em] ${EYEBROW_TONES[eyebrowTone]}`}>{eyebrow}</p>
      <p className={`text-sm text-ink${metaParts.length ? " font-bold" : ""}`}>{valueLine}</p>
      {metaParts.length > 0 && (
        <p className="font-mono text-xs text-ink">
          {metaParts.map((part, index) => (
            <Fragment key={typeof part === "string" ? part : part.dateTime}>
              {index > 0 && " · "}
              {typeof part === "string" ? part : <time dateTime={part.dateTime}>{part.label}</time>}
            </Fragment>
          ))}
        </p>
      )}
    </div>
  );
}

export function WaterTempEmptyState({ cityName }: { cityName?: string }): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-4 text-ink">
      <div className="flex size-[120px] shrink-0 flex-col items-center justify-center rounded-full border-4 border-dashed border-ink bg-paper text-center">
        <span aria-hidden="true" className="font-heading text-3xl font-bold">—</span>
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em]">no data</span>
      </div>
      <p className="text-sm">
        {cityName
          ? `No water reading near ${cityName} right now. Check back for the next update.`
          : "No water reading near this break right now."}
      </p>
    </div>
  );
}

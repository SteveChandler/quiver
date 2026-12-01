import { getWaterTempSourceLabel, type WaterTempSourceContext } from "@/lib/utils/water-temp-source";

interface WaterTempSourceBlockProps extends WaterTempSourceContext {
  stationName?: string;
  stationId?: string;
  distance?: string;
  direction?: string;
  observedAt?: { dateTime: string; label: string };
}

export function WaterTempSourceBlock({
  stationName,
  stationId,
  distance,
  direction,
  observedAt,
  ...context
}: WaterTempSourceBlockProps): React.JSX.Element {
  const { eyebrow, line } = getWaterTempSourceLabel(context);
  const location = [distance, direction].filter(Boolean).join(" ");
  const stationDetails = [stationId, location].filter(Boolean).join(" · ");

  return (
    <div className="space-y-1">
      <p className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-ink">{eyebrow}</p>
      <p className="text-sm text-ink">{stationName ? `From ${stationName}` : line}</p>
      {(stationDetails || observedAt) && (
        <p className="font-mono text-xs text-ink">
          {stationDetails}
          {stationDetails && observedAt && " · "}
          {observedAt && <time dateTime={observedAt.dateTime}>{observedAt.label}</time>}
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

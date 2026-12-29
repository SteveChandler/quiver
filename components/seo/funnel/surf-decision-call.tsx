"use client";

import type { ReactElement } from "react";
import { SCORE_LABEL_INK, SCORE_LABEL_PAPER_WASH } from "@/components/forecast/score-band-call";
import { useMinuteClock } from "@/hooks/use-minute-clock";
import { GuestWindowRenewal, useGuestWindow } from "@/components/beach-detail/forecast-window-renewal";
import { timedWindowText } from "@/components/beach-detail/today-call";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";
import { isDataStale } from "@/lib/utils/forecast-client-utils";
import { buildTodayWindowLine, reasonForLine, type TodayWindowInput, type TodayWindowLine } from "@/lib/utils/today-window-line";

export interface SurfDecisionCallFacts extends Omit<TodayWindowInput, "nowMs" | "isSourceStale"> {
  sourceDataUpdatedAt?: string | null;
  primaryDataSource?: string | null;
  /** When the server computed the call; the first render reads the clock from it. */
  updatedAt: string | null;
}

function guideWindowLine(facts: SurfDecisionCallFacts, nowMs: number): TodayWindowLine | null {
  return buildTodayWindowLine({
    ...facts,
    nowMs,
    isSourceStale: isDataStale(facts.sourceDataUpdatedAt, facts.primaryDataSource, nowMs),
  });
}

/** The rating and the window line. The guide page is cached, so the clock runs here. */
export function SurfDecisionCallStamp({ label, facts }: { label: ScoreLabel; facts: SurfDecisionCallFacts }): ReactElement {
  const nowMs = useMinuteClock(facts.updatedAt, facts.currentConditionsEnd);
  const { timing, ended } = useGuestWindow(facts.isTomorrow ? null : "today", nowMs, facts);
  const line = guideWindowLine(facts, nowMs);
  return (
    <div
      className="w-fit min-w-[11rem] border-[2.5px] border-[#11100D] px-4 pb-2.5 pt-2 shadow-[5px_5px_0_#11100D]"
      style={{ background: ended ? undefined : SCORE_LABEL_PAPER_WASH[label], borderRadius: "12px 4px 14px 6px" }}
      data-testid="surf-decision-call"
    >
      {!facts.isTomorrow && <GuestWindowRenewal timing={timing} updatedAt={facts.updatedAt} />}
      {ended ? <p role="status" className="text-base font-bold text-[#11100D]">{ended}</p> : (
        <>
          <p className="font-heading text-3xl font-bold uppercase leading-none" style={{ color: SCORE_LABEL_INK[label] }}>{label}</p>
          {line && <p className="mt-1 text-base font-bold text-[#11100D]">{timedWindowText(line, facts.displayEndReason, null)}</p>}
        </>
      )}
    </div>
  );
}

/** The server's reason, under the same rule as the line it explains. */
export function SurfDecisionReason({
  facts,
  whySentence,
}: {
  facts: SurfDecisionCallFacts;
  whySentence: string | null;
}): ReactElement | null {
  const nowMs = useMinuteClock(facts.updatedAt, facts.currentConditionsEnd);
  const { ended } = useGuestWindow(facts.isTomorrow ? null : "today", nowMs, facts);
  if (ended) return null;
  const line = guideWindowLine(facts, nowMs);
  const reason = reasonForLine(line, whySentence, Boolean(facts.isSkip && facts.isWindowSkip));
  return reason ? <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-700">{reason}</p> : null;
}

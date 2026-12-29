"use client";

import { useCallback, useEffect, useId, useRef, type RefObject } from "react";
import { SCORE_LABEL_INK } from "@/components/forecast/score-band-call";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";
import type { TidePanelPoint } from "@/lib/tides/tide-panel";
import { tideHeightOnCurve } from "@/lib/tides/tide-panel";
import type { CoastHour } from "./coast-forecast";
import { coastNoise } from "./coast-geometry";
import { useCoastFrames, useCoastPlaying } from "./coast-motion";
import styles from "./city-coast.module.css";

interface Props {
  name: string;
  day: "Today" | "Tomorrow";
  showDay: boolean;
  rows: CoastHour[];
  tide: TidePanelPoint[];
  highTide: number | null;
  window: { start: string | null; end: string | null };
  rating: ScoreLabel | null;
}

interface ChartPoint { x: number; y: number }

const LEFT = 26, RIGHT = 674, WAVE_BOTTOM = 258;
const WIND_LINES = 34;
const windInk = (side: NonNullable<CoastHour["wind"]>["side"]): string =>
  side === "offshore" ? SCORE_LABEL_INK.GOOD : side === "onshore" ? "#AA4918" : "#4A463C";

function line(points: ChartPoint[]): string {
  return points.map(({ x, y }, i) => {
    if (!i) return `M${x} ${y}`;
    const previous = points[i - 1];
    const mid = (x + previous.x) / 2;
    return `C${mid} ${previous.y} ${mid} ${y} ${x} ${y}`;
  }).join("");
}

function selectSamples(rows: CoastHour[]): CoastHour[] {
  const size = Math.min(rows.length, 5);
  return Array.from({ length: size }, (_, i) => rows[Math.round(i * (rows.length - 1) / (size - 1 || 1))]);
}

function windVector(wind: CoastHour["wind"]): [number, number] {
  if (!wind?.degrees && wind?.degrees !== 0) return [0, 0];
  const angle = wind.degrees * Math.PI / 180;
  return [-Math.sin(angle) * wind.mph, Math.cos(angle) * wind.mph];
}

function WindStreaks({ rows, y, start, end, reveal, band, chart }: {
  rows: CoastHour[];
  y: (feet: number) => number;
  start: number;
  end: number;
  reveal: RefObject<SVGRectElement | null>;
  band: RefObject<SVGRectElement | null>;
  chart: RefObject<SVGSVGElement | null>;
}): React.JSX.Element {
  const group = useRef<SVGGElement>(null);
  const drawn = useRef(false);
  const playing = useCoastPlaying();
  const started = useRef(false);
  useEffect(() => {
    if (playing) {
      started.current = true;
    } else if (started.current) {
      // A pause during the draw-in must not leave part of the day hidden.
      drawn.current = true;
      reveal.current?.setAttribute("width", "700");
      band.current?.setAttribute("opacity", "0.16");
    }
  }, [playing, reveal, band]);
  const frame = useCallback((seconds: number): void => {
    if (!group.current) return;
    const progress = drawn.current ? 1 : Math.min(1, seconds / 1.8);
    if (progress === 1) drawn.current = true;
    const eased = progress * progress * (3 - 2 * progress);
    reveal.current?.setAttribute("width", String(20 + 680 * eased));
    band.current?.setAttribute("opacity", String(0.16 * Math.max(0, (eased - 0.55) / 0.45)));
    Array.from(group.current.children).forEach((stroke, i) => {
      const progress = seconds / 4.2 + coastNoise(i, 21);
      const cycle = Math.floor(progress);
      const phase = progress - cycle;
      const pos = (i + coastNoise(i, cycle % 97)) / WIND_LINES;
      const time = start + pos * (end - start);
      const nextIndex = rows.findIndex(({ time: rowTime }) => rowTime >= time);
      const before = rows[Math.max(0, nextIndex - 1)], after = rows[nextIndex];
      if (!before?.wind || !after?.wind || before.wind.degrees === null || after.wind.degrees === null
        || before.feet === null || after.feet === null) {
        stroke.setAttribute("opacity", "0");
        return;
      }
      const weight = before === after ? 0 : (time - before.time) / (after.time - before.time);
      const [ax, ay] = windVector(before.wind), [bx, by] = windVector(after.wind);
      const vx = ax + (bx - ax) * weight, vy = (ay + (by - ay) * weight) * 0.45;
      const speed = Math.hypot(vx, vy);
      const waveTop = y(before.feet + (after.feet - before.feet) * weight);
      const x = LEFT + pos * (RIGHT - LEFT) + vx * (phase - 0.5) * 9;
      const py = 74 + coastNoise(i, (cycle + 31) % 89) * Math.max(0, waveTop - 90) + vy * (phase - 0.5) * 9;
      const length = (7 + speed * 1.7) / (2 * (speed || 1));
      stroke.setAttribute("x1", String(x - vx * length));
      stroke.setAttribute("x2", String(x + vx * length));
      stroke.setAttribute("y1", String(py - vy * length));
      stroke.setAttribute("y2", String(py + vy * length));
      stroke.setAttribute("stroke", windInk(weight < 0.5 ? before.wind.side : after.wind.side));
      stroke.setAttribute("opacity", speed > 0.5 && py > 70 && py < waveTop - 8 ? String(Math.sin(phase * Math.PI) * 0.75) : "0");
    });
  }, [rows, start, end, y, reveal, band]);
  useCoastFrames(chart, frame);
  return (
    <g ref={group} aria-hidden="true">
      {Array.from({ length: WIND_LINES }, (_, i) => <line key={i} strokeWidth={2.6} strokeLinecap="round" opacity={0} />)}
    </g>
  );
}

export function CoastDayChart({ name, day, showDay, rows, tide, highTide, window, rating }: Props): React.JSX.Element | null {
  const clipId = useId();
  const chart = useRef<SVGSVGElement>(null);
  const reveal = useRef<SVGRectElement>(null);
  const band = useRef<SVGRectElement>(null);
  const daylight = rows.filter(({ localHour }) => localHour >= 7 && localHour <= 19);
  const windowStart = Date.parse(window.start ?? ""), windowEnd = Date.parse(window.end ?? "");
  const showDaylight = daylight.filter(({ feet }) => feet !== null).length >= 2;
  const series = showDaylight ? daylight : rows;
  const waves = series.filter((row): row is CoastHour & { feet: number } => row.feet !== null);
  if (waves.length < 2) return null;
  const start = series[0].time, end = series.at(-1)!.time;
  if (start === end) return null;
  const x = (time: number): number => LEFT + (time - start) / (end - start) * (RIGHT - LEFT);
  const maxHeight = Math.max(5.5, ...waves.map(({ feet }) => feet));
  const y = (feet: number): number => WAVE_BOTTOM - 24 - 145 * feet / maxHeight;
  const wavePath = line(waves.map(({ time, feet }) => ({ x: x(time), y: y(feet) })));
  const tidePoints = tide.filter(({ timestamp }) => timestamp > start && timestamp < end);
  const tideStart = tideHeightOnCurve(tide, start), tideEnd = tideHeightOnCurve(tide, end);
  if (tideStart !== null) tidePoints.unshift({ timestamp: start, heightFt: tideStart });
  if (tideEnd !== null) tidePoints.push({ timestamp: end, heightFt: tideEnd });
  const minTide = Math.min(0, ...tidePoints.map(({ heightFt }) => heightFt));
  const tideSpan = Math.max(6, ...tidePoints.map(({ heightFt }) => heightFt)) - minTide;
  const tideY = (feet: number): number => 358 - 67 * (feet - minTide) / tideSpan;
  const highHeight = highTide === null || highTide < start || highTide > end ? null : tideHeightOnCurve(tide, highTide);
  const bandStart = Math.max(start, windowStart), bandEnd = Math.min(end, windowEnd);
  const bandInk = rating ? SCORE_LABEL_INK[rating] : "#4A463C";
  const marked = bandEnd > bandStart;
  const samples = selectSamples(series);
  return (
    <div className={styles.chart}>
      {showDay && <p>{day}&apos;s forecast</p>}
      <svg ref={chart} viewBox="0 0 700 390" role="img" aria-label={`${day} at ${name}. Wave height, wind and tide in local time.`}>
        <desc>{samples.map(({ label, height, wind }) =>
          [label, height, wind ? `${wind.mph} mph${wind.side ? ` ${wind.side}` : ""}` : null].filter(Boolean).join(", ")).join(". ")}</desc>
        <defs><clipPath id={clipId}><rect ref={reveal} width={700} height={390} /></clipPath></defs>
        {marked && <rect ref={band} x={x(bandStart)} y={0} width={x(bandEnd) - x(bandStart)} height={WAVE_BOTTOM} fill={bandInk} opacity={0.16} />}
        <WindStreaks rows={series} y={y} start={start} end={end} reveal={reveal} band={band} chart={chart} />
        <path d={`${wavePath}L${x(waves.at(-1)!.time)} ${WAVE_BOTTOM}L${x(waves[0].time)} ${WAVE_BOTTOM}Z`} className={styles.wave} clipPath={`url(#${clipId})`} />
        {samples.map(({ time, feet, height, wind, label }, index) => {
          const position = x(time);
          const anchor = index === 0 ? "start" : index === samples.length - 1 ? "end" : "middle";
          const arrow = Math.max(45, Math.min(655, position));
          return (
            <g key={time}>
              {wind && <>
                {wind.degrees !== null && wind.mph > 0 && (
                  <path d="M0 13V-11M-7 -3L0 -12L7 -3" transform={`translate(${arrow} 24) rotate(${wind.degrees + 180})`}
                    fill="none" stroke={windInk(wind.side)} strokeWidth={3.5} />
                )}
                <text x={arrow} y={58} textAnchor="middle">{wind.mph} mph</text>
              </>}
              {feet !== null && <text x={position + (anchor === "start" ? 10 : anchor === "end" ? -10 : 0)}
                y={y(feet) + 20} textAnchor={anchor} className={styles.waveLabel} clipPath={`url(#${clipId})`}>{height}</text>}
              <text x={position} y={382} textAnchor={anchor}>{label}</text>
            </g>
          );
        })}
        {marked && x(bandEnd) - x(bandStart) > 32 && (
          <text x={(x(bandStart) + x(bandEnd)) / 2} y={249} textAnchor="middle" className={styles.waveLabel} style={{ transform: "none" }} clipPath={`url(#${clipId})`}>Best</text>
        )}
        {tidePoints.length >= 2 && (
          <path d={line(tidePoints.map(({ timestamp, heightFt }) => ({ x: x(timestamp), y: tideY(heightFt) })))}
            className={styles.tideLine} fill="none" strokeWidth={4} />
        )}
        {highTide !== null && highHeight !== null && (
          <text x={Math.max(70, Math.min(630, x(highTide)))} y={tideY(highHeight) - 9} textAnchor="middle">High tide</text>
        )}
      </svg>
    </div>
  );
}

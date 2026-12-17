/**
 * @jest-environment node
 */
import {
  breakAngleDeg,
  breakShapeForForecast,
  breakShapeLabel,
  OFFSHORE_ANGLE_FALLBACK_ENABLED,
  resolveBreakShape,
  type BreakShapeInput,
} from "@/lib/domains/scoring/break-shape";
import { closeoutSizeEffect } from "@/lib/domains/scoring/closeout-size";
import { SAND_BEACH_SIZE_CAPS_FT } from "@/lib/data/sand-beach-size-caps";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

const base: BreakShapeInput = {
  breakType: "beach",
  faceHeightFt: 4,
  closeoutSize: false,
  lowTideHeavy: false,
  mopAngle: null,
  offshoreAngle: null,
};

const mop = (directionDeg: number, shoreNormalDeg = 270, periodS = 12) => ({
  directionDeg,
  shoreNormalDeg,
  periodS,
  referenceDepthM: 10,
});

describe("breakAngleDeg", () => {
  it("is zero for a swell square to the beach", () => {
    expect(breakAngleDeg(mop(270), 4)).toBeCloseTo(0, 5);
  });

  it("refracts toward the normal between 10 m and the break", () => {
    const atBreak = breakAngleDeg(mop(290), 4) as number;
    expect(atBreak).toBeGreaterThan(0);
    expect(atBreak).toBeLessThan(20);
  });

  it("refracts much more from deep water than from 10 m", () => {
    const fromMop = breakAngleDeg(mop(300), 4) as number;
    const fromDeep = breakAngleDeg({ ...mop(300), referenceDepthM: null }, 4) as number;
    expect(fromDeep).toBeLessThan(fromMop);
  });

  it("is null when the swell runs along or away from the shore", () => {
    expect(breakAngleDeg(mop(0), 4)).toBeNull();
    expect(breakAngleDeg(mop(90), 4)).toBeNull();
  });
});

describe("resolveBreakShape", () => {
  it("is null with no surf", () => {
    expect(resolveBreakShape({ ...base, faceHeightFt: 0.5, mopAngle: mop(300) })).toBeNull();
    expect(resolveBreakShape({ ...base, faceHeightFt: null, mopAngle: mop(300) })).toBeNull();
  });

  it("follows the size closeout rule, even on an angled swell", () => {
    expect(resolveBreakShape({ ...base, closeoutSize: true, mopAngle: mop(300) })).toMatchObject({
      label: "closing_out",
      basis: "closeout_size",
    });
  });

  it("follows the low-tide heavy rule", () => {
    expect(resolveBreakShape({ ...base, lowTideHeavy: true, mopAngle: mop(300) })).toMatchObject({
      label: "closing_out",
      basis: "low_tide_heavy",
    });
  });

  it("lets a point or reef bottom decide over the angle", () => {
    expect(resolveBreakShape({ ...base, breakType: "point", mopAngle: mop(270) })).toMatchObject({
      label: "peeling",
      basis: "break_type",
    });
    expect(resolveBreakShape({ ...base, breakType: "reef", mopAngle: mop(270) })).toMatchObject({
      label: "peeling",
      basis: "break_type",
    });
    expect(resolveBreakShape({ ...base, breakType: "beach/reef break", mopAngle: mop(270) })?.basis).toBe("break_type");
  });

  it("closes out a beach break on a square swell and peels it on an angled one", () => {
    expect(resolveBreakShape({ ...base, mopAngle: mop(271) })?.label).toBe("closing_out");
    expect(resolveBreakShape({ ...base, mopAngle: mop(305) })?.label).toBe("peeling");
  });

  it("treats jetty and pier breaks as sand (angle decides)", () => {
    expect(resolveBreakShape({ ...base, breakType: "jetty", mopAngle: mop(271) })?.basis).toBe("mop_angle");
    expect(resolveBreakShape({ ...base, breakType: "pier", mopAngle: mop(271) })?.basis).toBe("mop_angle");
  });

  it("prefers the MOP angle and falls back to the offshore angle", () => {
    const offshoreAngle = { ...mop(300), referenceDepthM: null };
    expect(resolveBreakShape({ ...base, mopAngle: mop(271), offshoreAngle })?.basis).toBe("mop_angle");
    expect(resolveBreakShape({ ...base, offshoreAngle })?.basis).toBe("offshore_angle");
    expect(resolveBreakShape({ ...base, mopAngle: mop(90), offshoreAngle })?.basis).toBe("offshore_angle");
  });

  it("is null for a beach break with no angle", () => {
    expect(resolveBreakShape(base)).toBeNull();
  });

  it("keeps peel in 0..1 and the label in step with it", () => {
    for (let direction = 186; direction <= 354; direction += 4) {
      const result = resolveBreakShape({ ...base, mopAngle: mop(direction) });
      if (!result) continue;
      expect(result.peel).toBeGreaterThanOrEqual(0);
      expect(result.peel).toBeLessThanOrEqual(1);
      expect(result.label).toBe(breakShapeLabel(result.peel));
    }
  });
});

describe("breakShapeForForecast", () => {
  const cappedId = Object.keys(SAND_BEACH_SIZE_CAPS_FT)[0];
  const cap = SAND_BEACH_SIZE_CAPS_FT[cappedId];
  const beach = {
    id: cappedId,
    break_type: "beach",
    aspect_deg: 270,
    mop_point_id: "D0505",
    mop_shore_normal_deg: 270,
    preferred_tide_ft_min: null,
    preferred_tide_ft_max: null,
  } as unknown as Beach;
  const forecast = (waveHeightFt: number): EnhancedForecastEntity =>
    ({
      beach_id: cappedId,
      forecast_at: "2026-11-30T15:00:00Z",
      wave_height: `${waveHeightFt} ft`,
      wave_period: "12s",
      swell_1_height: "3 ft",
      swell_1_period: "12s",
      swell_1_direction: "W",
      tide_height: "3",
      tide_status: "Rising",
    }) as unknown as EnhancedForecastEntity;
  const angledMop = [{ at: "2026-11-30T15:00:00Z", tpS: 12, dpDeg: 305 }];

  it("calls closing_out exactly when the size cap fires (one truth with the score)", () => {
    for (const height of [cap - 1, cap + 1]) {
      const shape = breakShapeForForecast(forecast(height), beach, angledMop);
      const capped = closeoutSizeEffect(cappedId, height) !== null;
      expect(shape?.basis === "closeout_size").toBe(capped);
    }
  });

  it("uses the MOP step for the hour and ignores one more than 90 min away", () => {
    expect(breakShapeForForecast(forecast(3), beach, angledMop)?.basis).toBe("mop_angle");
    const farStep = [{ at: "2026-11-30T18:00:00Z", tpS: 12, dpDeg: 305 }];
    expect(breakShapeForForecast(forecast(3), beach, farStep)).toBeNull();
  });

  it("gives a beach break with no MOP hour no shape while the offshore fallback is off", () => {
    expect(OFFSHORE_ANGLE_FALLBACK_ENABLED).toBe(false);
    expect(breakShapeForForecast(forecast(3), beach, null)).toBeNull();
    // Offshore W (270) against aspect 270 is square: the fallback, when on, closes out.
    expect(breakShapeForForecast(forecast(3), beach, null, { offshoreFallback: true })).toMatchObject({
      basis: "offshore_angle",
      label: "closing_out",
    });
  });

  it("still calls a point break from its bottom with no MOP hour", () => {
    expect(breakShapeForForecast(forecast(3), { ...beach, id: "no-cap", break_type: "point" } as Beach, null)?.basis).toBe("break_type");
  });
});

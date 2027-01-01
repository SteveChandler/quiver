import {
  modelSwellCalibrationFactor,
  modelSwellWestWeight,
  transformToFaceHeightDecomposed,
  type BeachTerrainConfig,
} from "@/lib/utils/wave-height-transformer";
import {
  MODEL_SWELL_CALIBRATION_FACTORS,
  MODEL_SWELL_FACTOR_MAX,
  MODEL_SWELL_FACTOR_MIN,
  MODEL_SWELL_FACTOR_MIN_EFFECT,
  MODEL_SWELL_WEST_FACTORS,
} from "@/lib/utils/model-swell-calibration-factors";

const [calibratedId, calibratedK] = Object.entries(
  MODEL_SWELL_CALIBRATION_FACTORS,
).find(([, k]) => k > 1.2)!;

const input = (
  beach: BeachTerrainConfig,
  source: "model_swell" | "model_hs" | "cdip_sig",
) => ({
  components: [
    {
      heightFt: 3,
      periodS: 14,
      directionDeg: 220,
      partition: "swell" as const,
    },
  ],
  beach,
  source,
  rawHeightFt: 3,
  periodS: 14,
  swellDirectionDeg: 220,
});

describe("per-beach model_swell calibration", () => {
  it("keeps every shipped factor inside the clamp and above the minimum effect", () => {
    for (const k of Object.values(MODEL_SWELL_CALIBRATION_FACTORS)) {
      expect(k).toBeGreaterThanOrEqual(MODEL_SWELL_FACTOR_MIN);
      expect(k).toBeLessThanOrEqual(MODEL_SWELL_FACTOR_MAX);
      expect(Math.abs(k - 1)).toBeGreaterThanOrEqual(
        MODEL_SWELL_FACTOR_MIN_EFFECT - 1e-9,
      );
    }
  });

  it("scales model_swell face height by the beach factor and reports it", () => {
    const plain = transformToFaceHeightDecomposed(input({}, "model_swell"));
    const calibrated = transformToFaceHeightDecomposed(
      input({ id: calibratedId }, "model_swell"),
    );
    expect(calibrated.faceHeightFt).toBeCloseTo(
      plain.faceHeightFt * calibratedK,
      1,
    );
    expect(calibrated.modelCalibrationFactor).toBe(calibratedK);
    expect(plain.modelCalibrationFactor).toBeUndefined();
  });

  it("applies on the legacy fallback path too", () => {
    const legacy = {
      ...input({ id: calibratedId }, "model_swell"),
      components: [null],
    };
    const result = transformToFaceHeightDecomposed(legacy);
    expect(result.path).toBe("legacy");
    expect(result.modelCalibrationFactor).toBe(calibratedK);
  });

  it.each(["model_hs", "cdip_sig"] as const)(
    "leaves %s untouched",
    (source) => {
      expect(modelSwellCalibrationFactor(source, { id: calibratedId })).toBe(1);
      const result = transformToFaceHeightDecomposed(
        input({ id: calibratedId }, source),
      );
      expect(result.modelCalibrationFactor).toBeUndefined();
    },
  );

  it("returns 1 for beaches without an entry", () => {
    expect(
      modelSwellCalibrationFactor("model_swell", { id: "not-a-beach" }),
    ).toBe(1);
    expect(modelSwellCalibrationFactor("model_swell", {})).toBe(1);
  });
});

describe("west-swell model_swell factor", () => {
  // The Wedge: main factor 1.60 (station 215 cap), west factor 0.94.
  const WEDGE = "c2c7cc01-4920-4fd9-941c-68df6b46ced0";
  const main = MODEL_SWELL_CALIBRATION_FACTORS[WEDGE];
  const west = MODEL_SWELL_WEST_FACTORS[WEDGE];

  it("keeps every west factor inside the clamp", () => {
    for (const k of Object.values(MODEL_SWELL_WEST_FACTORS)) {
      expect(k).toBeGreaterThanOrEqual(MODEL_SWELL_FACTOR_MIN);
      expect(k).toBeLessThanOrEqual(MODEL_SWELL_FACTOR_MAX);
    }
    expect(main).toBe(1.6);
    expect(west).toBe(0.94);
  });

  it("has no step across north and leaves northwest swell on the main factor", () => {
    expect(modelSwellWestWeight(359)).toBe(0);
    expect(modelSwellWestWeight(1)).toBe(0);
    expect(modelSwellWestWeight(-90)).toBe(1); // same bearing as 270
    expect(modelSwellWestWeight(300)).toBe(1);
    expect(modelSwellWestWeight(310)).toBeCloseTo(0.5, 10);
    expect(modelSwellWestWeight(320)).toBe(0);
    expect(modelSwellWestWeight(630)).toBe(1);
  });

  it("blends linearly from 240 to 260 degrees", () => {
    expect(modelSwellWestWeight(null)).toBe(0);
    expect(modelSwellWestWeight(undefined)).toBe(0);
    expect(modelSwellWestWeight(Number.NaN)).toBe(0);
    expect(modelSwellWestWeight(220)).toBe(0);
    expect(modelSwellWestWeight(240)).toBe(0);
    expect(modelSwellWestWeight(250)).toBeCloseTo(0.5, 10);
    expect(modelSwellWestWeight(260)).toBe(1);
    expect(modelSwellWestWeight(290)).toBe(1);
  });

  it("uses the main factor on south swell and the west factor on west swell", () => {
    const beach = { id: WEDGE };
    expect(modelSwellCalibrationFactor("model_swell", beach, 200)).toBe(main);
    expect(modelSwellCalibrationFactor("model_swell", beach, null)).toBe(main);
    expect(modelSwellCalibrationFactor("model_swell", beach, 280)).toBe(west);
    expect(modelSwellCalibrationFactor("model_swell", beach, 250)).toBeCloseTo((main + west) / 2, 10);
    expect(modelSwellCalibrationFactor("model_hs", beach, 280)).toBe(1);
  });

  it("applies the west factor in the transform by the primary swell direction", () => {
    const at = (dir: number) =>
      transformToFaceHeightDecomposed({
        ...input({ id: WEDGE }, "model_swell"),
        components: [{ heightFt: 3, periodS: 14, directionDeg: dir, partition: "swell" as const }],
        swellDirectionDeg: dir,
      });
    expect(at(280).modelCalibrationFactor).toBe(west);
    expect(at(200).modelCalibrationFactor).toBe(main);
  });

  it("does not change a beach without a west factor", () => {
    const beach = { id: calibratedId };
    expect(MODEL_SWELL_WEST_FACTORS[calibratedId]).toBeUndefined();
    expect(modelSwellCalibrationFactor("model_swell", beach, 280)).toBe(calibratedK);
  });
});

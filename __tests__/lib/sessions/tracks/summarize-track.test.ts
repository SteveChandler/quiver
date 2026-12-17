/** @jest-environment node */

import { createHash } from "node:crypto";
import obFixture from "@/__tests__/fixtures/session-tracks/ob-2026-10-17.json";
import cardiffFixture from "@/__tests__/fixtures/session-tracks/cardiff-2026-10-03.json";
import { summarizeTrack } from "@/lib/sessions/tracks/summarize-track";
import { angleDiffDeg, bearingDeg, haversineM } from "@/lib/sessions/tracks/track-geometry";
import { haversineDistance } from "@/lib/utils/geo-utils";
import type { NormalizedTrack, TrackSample } from "@/lib/sessions/tracks/types";
import { TrackFileError } from "@/lib/sessions/tracks/types";

const START = Date.parse("2026-10-17T12:00:00.000Z");

function sample(second: number, lat: number | null, lon: number | null,
  speedMps: number | null = null, tempC: number | null = null): TrackSample {
  return { t: new Date(START + second * 1000).toISOString(), lat, lon, speedMps,
    tempC, hr: null, cadence: null };
}

function track(samples: TrackSample[]): NormalizedTrack {
  return { meta: { format: "fit", sport: "surfing", subSport: "generic", recordedBy: null,
    startedAt: samples[0].t, endedAt: samples.at(-1)!.t }, samples };
}

describe("track geometry", () => {
  it("measures distance, north bearing, and the shortest angular difference", () => {
    expect(haversineM({ lat: 0, lon: 0 }, { lat: 0, lon: 0.001 })).toBeCloseTo(111.2, 0);
    expect(haversineM({ lat: 32.75, lon: -117.25 }, { lat: 32.80, lon: -117.24 }))
      .toBeCloseTo(haversineDistance(32.75, -117.25, 32.80, -117.24) * 1000, 9);
    expect(bearingDeg({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(0);
    expect(angleDiffDeg(350, 10)).toBe(20);
    expect(angleDiffDeg(10, 190)).toBe(180);
  });

  it("returns a finite distance for antipodal GPS coordinates", () => {
    expect(haversineM({ lat: 8, lon: 0 }, { lat: -8, lon: 180 }))
      .toBeCloseTo(Math.PI * 6_371_000);
  });
});

describe("summarizeTrack", () => {
  it("takes water temperature medians from the first and last ten in-water minutes", () => {
    const samples = Array.from({ length: 1201 }, (_, second) =>
      sample(second, 37, -122, null, second <= 600 ? 20 : 18));
    const summary = summarizeTrack(track(samples));
    expect(summary).toMatchObject({ waterTempStartC: 20, waterTempEndC: 18 });
    const withoutFixes = track(samples.map(point => ({ ...point, lat: null, lon: null })));
    withoutFixes.meta.format = "quiver_watch";
    expect(summarizeTrack(withoutFixes)).toMatchObject({ waterTempStartC: 20, waterTempEndC: 18 });
  });

  it("withholds endpoint temperatures for a short span or fewer than 60 readings", () => {
    const samples = Array.from({ length: 1201 }, (_, second) =>
      sample(second, 37, -122, null, second < 59 ? 20 : null));
    expect(summarizeTrack(track(samples))).toMatchObject({ waterTempStartC: null, waterTempEndC: null });
    const fullReadings = samples.map(point => ({ ...point, tempC: 20 }));
    expect(summarizeTrack(track(fullReadings.slice(0, 1200))))
      .toMatchObject({ waterTempStartC: null, waterTempEndC: null });
  });

  it("summarizes the OB fixture's GPS coverage, gaps, speed trust, and water temperature", () => {
    const summary = summarizeTrack(obFixture.track as NormalizedTrack);
    expect(summary.gpsCoverage).toBeGreaterThan(0.40);
    expect(summary.gpsCoverage).toBeLessThan(0.55);
    expect(summary.maxGapS).toBeGreaterThanOrEqual(100);
    expect(summary.speedReliable).toBe(true);
    expect(summary.waterTempC).toBe(22);
    expect(summary.sampleCount).toBe(obFixture.track.samples.length);
    expect(summary.trackGeojson.type).toBe("LineString");
    expect(summary.trackGeojson.coordinates[0]).toHaveLength(2);
  });

  it("marks Cardiff open-water swimming speed as unreliable", () => {
    expect(summarizeTrack(cardiffFixture.track as NormalizedTrack).speedReliable).toBe(false);
  });

  it("rounds a sub-second GPX gap up to whole seconds for storage", () => {
    const input = track([sample(0, 37, -122), sample(0.25, 37.001, -122),
      sample(59.45, 37.0011, -122), sample(60, 37, -122)]);
    input.meta.format = "gpx";
    expect(summarizeTrack(input).maxGapS).toBe(60);
  });

  it.each(["fit", "gpx"] as const)("throws no_gps for zero-fix %s tracks", format => {
    const input = track([sample(0, null, null), sample(1, null, null)]);
    input.meta.format = format;
    expect(() => summarizeTrack(input)).toThrow(TrackFileError);
    expect(() => summarizeTrack(input)).toThrow(expect.objectContaining({
      code: "no_gps", message: "This file has no GPS track",
    }));
  });

  it("summarizes a zero-fix watch surf from sample times and second-half temperatures", () => {
    const input = track([sample(0, null, null, null, 18), sample(300, null, null, 4, 20),
      sample(600, null, null, 5, 22)]);
    input.meta.format = "quiver_watch";
    const summary = summarizeTrack(input);
    expect(summary).toMatchObject({ inWaterStart: input.samples[0].t, inWaterEnd: input.samples[2].t,
      centroid: null, gpsCoverage: 0, speedReliable: false, waterTempC: 21,
      trackGeojson: { type: "LineString", coordinates: [] }, speedSeries: [] });
  });

  it("trims the first and last 180 seconds of a long span before taking the centroid", () => {
    const input = track([sample(0, 37, -122), sample(10, 37.001, -122.001),
      sample(20, 37.001, -122.001), sample(30, 37.001, -122.001),
      sample(200, 37.003, -122.003), sample(400, 37.005, -122.005),
      sample(600, 37.001, -122.001), sample(610, 37.001, -122.001),
      sample(620, 37, -122)]);
    const summary = summarizeTrack(input);
    expect(summary.inWaterStart).toBe(input.samples[1].t);
    expect(summary.inWaterEnd).toBe(input.samples[7].t);
    expect(summary.centroid?.lat).toBeCloseTo(37.004, 6);
    expect(summary.centroid?.lon).toBeCloseTo(-122.004, 6);
  });

  it("starts after the sand point when both ends are on the same sand point", () => {
    const samples = [sample(0, 37, -122), sample(1, null, null),
      sample(10, 37.001, -122), sample(20, 37.0011, -122), sample(30, 37, -122)];
    const summary = summarizeTrack(track(samples));
    expect(summary.inWaterStart).toBe(samples[2].t);
    expect(summary.inWaterEnd).toBe(samples[3].t);
    expect(summary.centroid).toEqual({ lat: 37.00105, lon: -122 });
    expect(summary.gpsCoverage).toBeCloseTo(2 / 11);
    expect(summary.trackGeojson.coordinates).toEqual([[-122, 37.001], [-122, 37.0011]]);
  });

  it("keeps wave-window fixes without changing any other summary field", () => {
    const samples = [sample(0, 37, -122), sample(1, 37.001, -122),
      sample(2, 37.0011, -122), sample(3, 37.0012, -122), sample(4, 37.0013, -122),
      sample(5, 37.0014, -122), sample(6, 37, -122)];
    const input = track(samples);
    const baseline = summarizeTrack(input);
    const kept = summarizeTrack(input, [{ start: samples[2].t, end: samples[4].t }]);
    expect(kept.trackGeojson.coordinates).toEqual([
      [-122, 37.001], [-122, 37.0011], [-122, 37.0012], [-122, 37.0013],
      [-122, 37.0014],
    ]);
    expect({ ...kept, trackGeojson: baseline.trackGeojson }).toEqual(baseline);
  });

  it("buckets recorded speeds and derives speed where only positions exist", () => {
    const samples = [sample(0, 37, -122), sample(1, 37.001, -122, 1),
      sample(2, 37.00101, -122, 3), sample(6, 37.00102, -122),
      sample(7, 37.00103, -122), sample(10, 37, -122)];
    const summary = summarizeTrack(track(samples));
    expect(summary.speedSeries[0]).toEqual({ t: new Date(START).toISOString(), mps: 2 });
    expect(summary.speedSeries[1].t).toBe(new Date(START + 5000).toISOString());
    expect(summary.speedSeries[1].mps).toBeGreaterThan(0);
  });
});

describe("summarizeTrack for watch and FIT recordings", () => {
  // Synthetic surf at a made-up point; one metre east is about 1.12e-5 degrees at 37 N.
  // Recorded from summarizeTrack before the watch span rules existed; a normal surf must not move.
  const EXPECTED_NORMAL_WATCH = {
    inWaterStart: "2026-10-17T12:00:28.000Z", inWaterEnd: "2026-10-17T12:29:45.000Z",
    // Both ends are on the sand, so the session span is the wave span.
    sessionStart: "2026-10-17T12:00:28.000Z", sessionEnd: "2026-10-17T12:29:45.000Z",
    centroid: { lat: 37, lon: -121.99797994748914 }, gpsCoverage: 1, maxGapS: 1, sampleCount: 1800,
    waterTempC: 17, waterTempStartC: 18, waterTempEndC: 17, speedReliable: true,
  };
  const EXPECTED_NORMAL_WATCH_GEOMETRY_SHA256 = "e55a612a670d7abd25fc8edf896c8367bf1923bc7808c962f377991d5b041308";
  const LAT = 37;
  const LON = -122;
  const east = (metres: number): number => LON + metres * 1.12e-5;

  function watchTrack(samples: TrackSample[]): NormalizedTrack {
    const input = track(samples);
    input.meta.format = "quiver_watch";
    input.meta.subSport = null;
    return input;
  }

  function spanS(summary: { inWaterStart: string; inWaterEnd: string }): number {
    return (Date.parse(summary.inWaterEnd) - Date.parse(summary.inWaterStart)) / 1000;
  }

  // 65 min 38 s at 1 Hz; GPS locks only for the last 128 fixes, all within about 13 m.
  function sparseGpsSamples(): TrackSample[] {
    return Array.from({ length: 3939 }, (_, second) => {
      const fix = second >= 3803 && second <= 3930;
      const jitter = (second % 9) - 4;
      return sample(second, fix ? LAT + jitter * 1e-5 : null, fix ? east(jitter) : null,
        null, fix ? null : 19);
    });
  }

  it("spans the whole recording when GPS was silent for the first hour", () => {
    const samples = sparseGpsSamples();
    const summary = summarizeTrack(watchTrack(samples));
    expect(summary.inWaterStart).toBe(samples[0].t);
    // The last fix is 8 s before the last sample, under the silence threshold, so the end stays on it.
    expect(summary.inWaterEnd).toBe(samples[3930].t);
    expect(spanS(summary)).toBe(3930);
    expect(summary.centroid?.lat).toBeCloseTo(LAT, 4);
    expect(summary.centroid?.lon).toBeCloseTo(LON, 4);
    expect(summary.gpsCoverage).toBeCloseTo(128 / 3931, 6);
    expect(summary.maxGapS).toBe(3803);
    expect(summary.trackGeojson.coordinates.length).toBeGreaterThan(0);
    expect(summary.waterTempC).toBe(19);
  });

  it("keeps the fix-only span for a GPX track of the same shape", () => {
    const samples = sparseGpsSamples();
    const input = track(samples);
    input.meta.format = "gpx";
    const summary = summarizeTrack(input);
    expect(summary.inWaterStart).toBe(samples[3803].t);
    expect(summary.inWaterEnd).toBe(samples[3930].t);
    expect(summary.gpsCoverage).toBe(1);
    expect(summary.waterTempC).toBeNull();
  });

  it("starts a FIT surf at the first record when GPS was silent for the first hour", () => {
    const samples = sparseGpsSamples();
    const summary = summarizeTrack(track(samples));
    expect(summary.inWaterStart).toBe(samples[0].t);
    expect(summary.inWaterEnd).toBe(samples[3930].t);
    expect(summary.gpsCoverage).toBeCloseTo(128 / 3931, 6);
    expect(summary.maxGapS).toBe(3803);
    expect(summary.centroid?.lat).toBeCloseTo(LAT, 4);
    expect(summary.waterTempC).toBe(19);
  });

  it("ends a FIT surf at the last record when GPS went silent for the last 20 minutes", () => {
    const samples = Array.from({ length: 3600 }, (_, second) => {
      const fix = second <= 2400;
      const metres = Math.min(second, 60) * 3.5 + (second > 60 ? 30 * Math.sin(second / 60) : 0);
      return sample(second, fix ? LAT : null, fix ? east(metres) : null);
    });
    const summary = summarizeTrack(track(samples));
    expect(summary.inWaterEnd).toBe(samples[3599].t);
    // The start keeps the 40 m shore trim because GPS locked at once.
    expect(Date.parse(summary.inWaterStart)).toBeGreaterThan(Date.parse(samples[0].t));
  });

  it.each(["fit", "gpx"] as const)("keeps the 40 m shore trim for a %s surf that starts and ends on the sand", format => {
    const samples = Array.from({ length: 1800 }, (_, second) => {
      const out = Math.min(second, 120) * 1.5;
      const back = Math.max(0, second - 1680) * 1.5;
      const metres = Math.max(0, out - back) + (second > 120 && second < 1680 ? 20 * Math.sin(second / 45) : 0);
      return sample(second, LAT, east(metres));
    });
    const input = track(samples);
    input.meta.format = format;
    const summary = summarizeTrack(input);
    expect(Date.parse(summary.inWaterStart) - START).toBeGreaterThan(20_000);
    expect(START + 1799_000 - Date.parse(summary.inWaterEnd)).toBeGreaterThan(20_000);
    expect(summary.gpsCoverage).toBe(1);
  });

  it("does not stretch a short FIT span to the recording, because file imports have no minimum", () => {
    const samples = Array.from({ length: 1200 }, (_, second) => {
      const moved = Math.max(0, Math.min(100, (second - 900) * 5));
      return sample(second, LAT + ((second % 7) - 3) * 1e-5, east(moved + (second % 5)));
    });
    expect(spanS(summarizeTrack(track(samples)))).toBeLessThan(30);
  });

  it("ends at the last sample when GPS went silent for the last 20 minutes", () => {
    const samples = Array.from({ length: 3600 }, (_, second) => {
      const fix = second <= 2400;
      const metres = Math.min(second, 60) * 3.5 + (second > 60 ? 30 * Math.sin(second / 60) : 0);
      return sample(second, fix ? LAT : null, fix ? east(metres) : null);
    });
    const fixes = samples.filter(point => point.lat !== null);
    const first = fixes[0] as { lat: number; lon: number };
    const last = fixes.at(-1) as { lat: number; lon: number };
    const firstWater = fixes.find(point =>
      haversineM(point as typeof first, first) > 40 && haversineM(point as typeof first, last) > 40);
    const summary = summarizeTrack(watchTrack(samples));
    expect(summary.inWaterStart).toBe(firstWater?.t);
    expect(summary.inWaterEnd).toBe(samples[3599].t);
    expect(summary.gpsCoverage).toBeLessThan(0.7);
  });

  it("spans the whole recording when the 40 m trim leaves only the transit between two spots", () => {
    const samples = Array.from({ length: 1200 }, (_, second) => {
      const moved = Math.max(0, Math.min(100, (second - 900) * 5));
      return sample(second, LAT + ((second % 7) - 3) * 1e-5, east(moved + (second % 5)));
    });
    const asFile = summarizeTrack(track(samples));
    expect(spanS(asFile)).toBeLessThan(30);
    const summary = summarizeTrack(watchTrack(samples));
    expect(summary.inWaterStart).toBe(samples[0].t);
    expect(summary.inWaterEnd).toBe(samples[1199].t);
    expect(summary.gpsCoverage).toBe(1);
    expect(summary.centroid?.lon).toBeCloseTo(east(0), 4);
  });

  it("leaves a normal watch surf unchanged", () => {
    const samples = Array.from({ length: 1800 }, (_, second) => {
      if (second < 14) return sample(second, null, null, null, 18);
      const out = Math.min(second - 14, 60) * 3;
      const back = Math.max(0, second - 1739) * 3;
      const metres = Math.max(0, out - back) + (second > 74 && second < 1740 ? 20 * Math.sin(second / 45) : 0);
      return sample(second, LAT + ((second % 9) - 4) * 1e-5, east(metres), second % 3 === 0 ? 1.5 : null,
        second < 900 ? 18 : 17);
    });
    const summary = summarizeTrack(watchTrack(samples));
    const { trackGeojson, speedSeries, ...scalars } = summary;
    expect(scalars).toEqual(EXPECTED_NORMAL_WATCH);
    expect(createHash("sha256").update(JSON.stringify({ trackGeojson, speedSeries })).digest("hex"))
      .toBe(EXPECTED_NORMAL_WATCH_GEOMETRY_SHA256);
  });

  // Started in the lineup: 5 min sitting at 0 m, the surf drifts around 70 m, then a walk to the sand at -250 m.
  function lineupThenSandMetres(second: number): number {
    if (second < 300) return (second % 7) - 3;
    if (second < 330) return (second - 300) * (70 / 30);
    if (second < 1500) return 70 + 20 * Math.sin((second - 330) / 45);
    if (second < 1700) return 70 - (second - 1500) * 1.6;
    return -250 + (second % 5) - 2;
  }

  function metresTrack(metres: (second: number) => number, lockAfterS: number = 0): TrackSample[] {
    return Array.from({ length: 1800 }, (_, second) => second < lockAfterS
      ? sample(second, null, null)
      : sample(second, LAT, east(metres(second))));
  }

  function asGpx(samples: TrackSample[]): NormalizedTrack {
    const input = track(samples);
    input.meta.format = "gpx";
    return input;
  }

  it("counts a lineup start toward the session but not the wave span", () => {
    const samples = metresTrack(lineupThenSandMetres);
    const summary = summarizeTrack(watchTrack(samples));
    expect(summary.sessionStart).toBe(samples[0].t);
    expect(Date.parse(summary.inWaterStart)).toBeGreaterThan(Date.parse(samples[300].t));
    // The walk to the sand is more than 120 m from the surf, so the end stays trimmed.
    expect(summary.sessionEnd).toBe(summary.inWaterEnd);
    expect(Date.parse(summary.sessionEnd)).toBeLessThan(Date.parse(samples[1700].t));
  });

  it("counts a lineup end toward the session but not the wave span", () => {
    const samples = metresTrack(second => lineupThenSandMetres(1799 - second));
    const summary = summarizeTrack(watchTrack(samples));
    expect(summary.sessionEnd).toBe(samples[1799].t);
    expect(Date.parse(summary.inWaterEnd)).toBeLessThan(Date.parse(samples[1499].t));
    expect(summary.sessionStart).toBe(summary.inWaterStart);
    expect(Date.parse(summary.sessionStart)).toBeGreaterThan(Date.parse(samples[100].t));
  });

  it("starts a lineup session at the first sample when GPS locks a few minutes in", () => {
    const samples = metresTrack(lineupThenSandMetres, 140);
    const summary = summarizeTrack(watchTrack(samples));
    expect(summary.sessionStart).toBe(samples[0].t);
    expect(Date.parse(summary.inWaterStart)).toBeGreaterThan(Date.parse(samples[300].t));
  });

  it("keeps every wave-span field of a lineup start equal to the 40 m trim", () => {
    for (const samples of [metresTrack(lineupThenSandMetres),
      metresTrack(second => lineupThenSandMetres(1799 - second))]) {
      const { sessionStart: _watchStart, sessionEnd: _watchEnd, ...watchWaveSpan } = summarizeTrack(watchTrack(samples));
      const { sessionStart: _fileStart, sessionEnd: _fileEnd, ...fileWaveSpan } = summarizeTrack(asGpx(samples));
      expect(watchWaveSpan).toEqual(fileWaveSpan);
    }
  });

  it.each(["fit", "gpx"] as const)("gives a %s surf no session span beyond its wave span", format => {
    for (const samples of [metresTrack(lineupThenSandMetres),
      metresTrack(second => lineupThenSandMetres(1799 - second))]) {
      const input = track(samples);
      input.meta.format = format;
      const summary = summarizeTrack(input);
      expect([summary.sessionStart, summary.sessionEnd]).toEqual([summary.inWaterStart, summary.inWaterEnd]);
      expect(summary.sessionStart).not.toBe(samples[0].t);
      expect(summary.sessionEnd).not.toBe(samples[1799].t);
    }
  });
});

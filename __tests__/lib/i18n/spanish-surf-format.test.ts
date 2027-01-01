import {
  formatDayEs,
  formatDirectionEs,
  formatHeightEs,
  formatNextTideEs,
  formatSwellEs,
  formatTideHeightEs,
  formatTidePhaseEs,
  formatTimeEs,
  formatWaterTempEs,
  formatWindEs,
} from "@/lib/i18n/spanish-surf-format";

describe("spanish surf format", () => {
  it.each([
    ["3-4 ft", "3–4 pies (0.9–1.2 m)"],
    ["4.3 ft", "4.3 pies (1.3 m)"],
    ["1 ft", "1 pie (0.3 m)"],
    ["Flat", "Plano"],
    [null, null],
    ["", null],
  ])("formats height %p as %p", (value, expected) => {
    expect(formatHeightEs(value)).toBe(expected);
  });

  it("keeps the sign on a tide below zero", () => {
    expect(formatTideHeightEs("-1.2 ft")).toBe("-0.4 m");
    expect(formatTideHeightEs("-0.1ft")).toBe("0.0 m");
    expect(formatTideHeightEs(null)).toBeNull();
  });

  it("writes west as O and leaves east alone", () => {
    expect(formatDirectionEs("WNW")).toBe("ONO");
    expect(formatDirectionEs("ESE")).toBe("ESE");
    expect(formatDirectionEs("unknown")).toBeNull();
  });

  it("never invents wind when the forecast has none", () => {
    expect(formatWindEs(null, null)).toBeNull();
    expect(formatWindEs(null, "SW")).toBeNull();
    expect(formatWindEs("0 mph", "SW")).toBe("Calma");
    expect(formatWindEs("5 to 10 mph", "SW")).toBe("8–16 km/h SO");
  });

  it("translates swell, tide, water and time", () => {
    expect(formatSwellEs("2.3 ft", "11s", "SSW")).toBe("2.3 pies (0.7 m) · 11 s · SSO");
    expect(formatSwellEs(null, null, null)).toBeNull();
    expect(formatTidePhaseEs("falling")).toBe("Bajando");
    expect(formatNextTideEs("Low")).toBe("sigue la bajamar");
    expect(formatDayEs("2026-12-24T21:00:00Z", "America/Mexico_City")).toBe("jueves 24 de diciembre");
    expect(formatWaterTempEs(68)).toBe("20 °C");
    expect(formatTimeEs("2026-12-24T21:00:00Z", "America/Mexico_City")).toMatch(/^3:00\sp\.\sm\.$|^3:00\sp\.m\.$/);
  });
});

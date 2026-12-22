import { evaluateOfficialRipCurrentHoldDiagnostics } from "@/lib/recommendations/major-event-hold/automatic-evaluator";

describe("evaluateOfficialRipCurrentHoldDiagnostics", () => {
  it("counts a high-risk row with no beach_timezone key as invalid metadata", () => {
    const now = new Date("2026-12-21T18:00:00.000Z");
    const row = {
      id: "11111111-1111-4111-8111-111111111111",
      beach_id: "22222222-2222-4222-8222-222222222222",
      valid_date: "2026-12-21",
      risk_level: "high",
      source: "srf",
      fetched_at: now.toISOString(),
    };

    expect(evaluateOfficialRipCurrentHoldDiagnostics({ rows: [row], now })).toEqual({
      proposals: [],
      invalidMetadataCount: 1,
    });
  });
});

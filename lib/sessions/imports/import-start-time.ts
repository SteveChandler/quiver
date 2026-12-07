export function importStartedAt(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  // Summaries stored before the session span existed only carry the wave span.
  const start = data.sessionStart ?? data.inWaterStart ?? data.startedAt;
  return typeof start === "string" ? start : null;
}

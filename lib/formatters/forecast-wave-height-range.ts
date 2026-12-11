// Pure helpers, so client components can bracket a height without the
// recommendation service's server imports.

export function parseNumbers(value: unknown): number[] {
  if (typeof value === "number" && Number.isFinite(value)) return [value];
  if (typeof value !== "string") return [];
  const normalized = value.replace(/(\d)\s*-\s*(\d)/g, "$1 $2");
  const match = normalized.match(/-?\d+(?:\.\d+)?/g);
  if (!match) return [];
  const values = match.map(Number).filter(Number.isFinite);
  return values;
}

export function parseAverageNumber(value: unknown): number | null {
  const values = parseNumbers(value);
  if (values.length === 0) return null;
  if (values.length === 1) return values[0];
  return values.reduce((sum, n) => sum + n, 0) / values.length;
}

export function formatForecastDisplayWaveHeightRange(value: number | null): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  const low = Math.floor(value);
  const high = Math.ceil(value);
  if (low === high) {
    return low === 0 ? "0-1 ft" : `${low - 1}-${low} ft`;
  }
  return `${low}-${high} ft`;
}

/**
 * One raw height as the forecast context brackets it ("5.1 ft" → "5-6 ft").
 * Null for a range that is already printed ("1-2ft") or a value with no number.
 */
export function forecastWaveHeightRangeLabel(value: unknown): string | null {
  const values = parseNumbers(value);
  if (values.length !== 1) return null;
  return formatForecastDisplayWaveHeightRange(values[0]);
}

/** True for a non-null, non-array object, e.g. a parsed JSON object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** True for a finite number: not NaN, not ±Infinity, not a numeric string. */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * The value when it is a finite number, else null. Strings are not parsed, so
 * this does not replace the helpers that call Number() or parseFloat().
 */
export function finiteNumberOrNull(value: unknown): number | null {
  return isFiniteNumber(value) ? value : null;
}

export const WINDOW_RETRY_MS = 60_000;

// Stop the countdown at the reported end. Allow a little clock skew before the next read.
export function scheduleWindowRenewal(endMs: number, renew: () => void): number | undefined {
  const remaining = endMs - Date.now();
  if (!Number.isFinite(remaining) || remaining > 24 * 60 * 60_000) return;
  return window.setTimeout(renew, Math.max(0, remaining + 5_000));
}

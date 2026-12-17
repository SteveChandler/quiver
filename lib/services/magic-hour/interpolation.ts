/**
 * Interpolation Logic for Magic Hour Finder
 *
 * Provides linear and circular interpolation between 3-hour forecast blocks
 * to find exact optimal surf window times.
 *
 * CRITICAL: Guards against division by zero during slack tide periods.
 *
 * @module magic-hour/interpolation
 */

/**
 * Formats time as "8:30 AM" or "9:00 AM". Without a zone it uses the process
 * zone, which is UTC on the server; pass the beach zone for server labels.
 */
export function formatTime(date: Date, timeZone?: string): string {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    ...(timeZone ? { timeZone } : {}),
  });
}

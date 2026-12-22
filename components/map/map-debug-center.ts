export function clearMapDebugCenter(): void {
  if (
    typeof window !== "undefined" &&
    (process.env.NODE_ENV !== "production" ||
      process.env.NEXT_PUBLIC_PLAYWRIGHT_TEST === "true")
  ) {
    (
      window as Window & {
        __quiverMapDebugCenter?: { lat: number; lon: number };
      }
    ).__quiverMapDebugCenter = undefined;
  }
}

import "server-only";

import { resolveBeachTimezone } from "@/lib/utils/timezone-utils";
import type { Beach } from "@/types/database";

interface ZineFooterProps {
  beach: Pick<Beach, "city" | "state" | "timezone">;
}

export function ZineFooter({ beach }: ZineFooterProps) {
  const location = [beach.city, beach.state].filter(Boolean).join(", ");
  const today = new Date().toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: resolveBeachTimezone(beach.timezone),
  }).toUpperCase();
  return (
    <footer className="zine-footer">
      <span>Quiver · Field Guide{location ? ` · ${location}` : ""}</span>
      <span>Updated {today}</span>
      <span style={{ fontFamily: "var(--font-zine-display), 'Space Grotesk', sans-serif", fontWeight: 900, fontSize: 13, letterSpacing: "0.06em" }}>QUIVER //</span>
    </footer>
  );
}

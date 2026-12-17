import type { ReactElement } from "react";

import { PUBLIC_BREAK_COUNT_LABEL } from "@/lib/constants/coverage-areas";

export function LandingProof(): ReactElement {
  return (
    <section className="px-5 py-[54px] text-center" data-testid="landing-v2-proof">
      <p className="mx-auto max-w-[24ch] font-heading text-[clamp(24px,3.8vw,40px)] font-bold leading-[1.12] tracking-[-0.02em] text-[#11100D]">
        <span className="text-[#AA4918]">{PUBLIC_BREAK_COUNT_LABEL} breaks.</span> 14-day forecast.
        Updated every 3 hours.
      </p>
      <p className="mt-3.5 text-sm text-[#11100D]/72">
        From NOAA buoys, tide stations and wave models. Free to start.
      </p>
    </section>
  );
}

import type { ReactElement } from "react";

import type { FirstTouchPlatform } from "@/lib/analytics/web-context";
import { LandingFilmBand } from "./landing-film-band";
import { LandingFinalCta } from "./landing-final-cta";
import { LandingHero } from "./landing-hero";
import { LandingProof } from "./landing-proof";
import { LandingQuotesCarousel } from "./landing-quotes-carousel";
import { LandingTomorrowCards } from "./landing-tomorrow-cards";
import { LandingTour } from "./landing-tour";

/**
 * Guest home page, clean photo-led look (landing_refresh_v2). Renders inside
 * the providers' <main id="main-content">, so it adds no second <main>.
 */
export function LandingV2({ platform }: { platform: FirstTouchPlatform }): ReactElement {
  return (
    <div className="bg-[#FFFFFF] font-sans text-[#11100D]" data-testid="landing-v2">
      <LandingHero platform={platform} />
      <LandingTomorrowCards />
      <LandingTour platform={platform} />
      <LandingFilmBand />
      <LandingProof />
      <LandingQuotesCarousel />
      <LandingFinalCta platform={platform} />
    </div>
  );
}

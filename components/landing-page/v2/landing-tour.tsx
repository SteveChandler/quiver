"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import Image from "next/image";

import type { FirstTouchPlatform } from "@/lib/analytics/web-context";
import { LandingStoreButtons, LandingStoreTextButtons } from "./store-badge";

/*
 * Captures from the app, cropped below the status bar. Week Scout and Your
 * forecast: live Android app (Pixel 8 Pro, 2026-12-04). When to go: iOS
 * Simulator on the local stack with staged forecast inputs (2026-12-31), so it
 * shows a GOOD window with no advisory. Layout does not depend on pixel size.
 */
const LANDING_TOUR_SCREENS = {
  whenToGo: "/images/landing-v2/when-to-go.webp",
  weekScout: "/images/landing-v2/week-scout.webp",
  yourForecast: "/images/landing-v2/your-forecast.webp",
} as const;

const LANDING_TOUR_SLIDES = [
  {
    tab: "When to go",
    title: "Know when to go.",
    body: "The best window for the boards you ride. Rate five sessions, and Quiver learns the size, wind and tide you like.",
    screen: LANDING_TOUR_SCREENS.whenToGo,
    alt: "App screen: the best session in the next three days",
  },
  {
    tab: "Week Scout",
    title: "Your week, scouted.",
    body: "One pick for each day of the week ahead: the break, the window and the wave height.",
    screen: LANDING_TOUR_SCREENS.weekScout,
    alt: "App screen: Week Scout, the best window of each day",
  },
  {
    tab: "Your forecast",
    title: "Your forecast, not everyone's.",
    body: "The same swell is a different day on a longboard and on a shortboard. Quiver rates each break for the board you ride.",
    screen: LANDING_TOUR_SCREENS.yourForecast,
    alt: "App screen: the rating and best window at one break, for the board the surfer rides",
  },
] as const;

const LANDING_TOUR_FREE_LINE = "Free to start. Pro has a 14-day free trial.";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Manual carousel: CSS scroll-snap does the work, so swipe works without
 * JavaScript. Tabs, arrows and arrow keys scroll the track; the index is read
 * back from the scroll position. It never moves by itself.
 */
export function LandingTour({ platform }: { platform: FirstTouchPlatform }): ReactElement {
  const trackRef = useRef<HTMLDivElement>(null);
  const atRef = useRef(0);
  const [at, setAt] = useState(0);
  const count = LANDING_TOUR_SLIDES.length;

  const go = useCallback(
    (index: number) => {
      const track = trackRef.current;
      if (!track) return;
      const target = Math.max(0, Math.min(count - 1, index));
      track.scrollTo({
        left: target * track.clientWidth,
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    },
    [count],
  );

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    let frame = 0;
    const sync = (): void => {
      const next = Math.max(
        0,
        Math.min(count - 1, Math.round(track.scrollLeft / Math.max(1, track.clientWidth))),
      );
      atRef.current = next;
      setAt(next);
    };
    const onScroll = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sync);
    };
    const onResize = (): void => {
      track.scrollLeft = atRef.current * track.clientWidth;
    };
    track.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      track.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
  }, [count]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      go(atRef.current + 1);
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(atRef.current - 1);
    }
  }

  return (
    <section className="bg-[#F6F1E6] pb-10 pt-9 md:pb-14 md:pt-[52px]" data-testid="landing-v2-tour">
      <div className="flex gap-6 overflow-x-auto px-5 [scrollbar-width:none] md:px-[72px] [&::-webkit-scrollbar]:hidden">
        {LANDING_TOUR_SLIDES.map((slide, index) => (
          <button
            key={slide.tab}
            type="button"
            aria-current={index === at ? "true" : undefined}
            onClick={() => go(index)}
            className="min-h-11 cursor-pointer whitespace-nowrap border-0 border-b-[3px] border-solid border-transparent bg-transparent py-2.5 text-[15px] font-bold text-[#11100D]/55 aria-[current=true]:border-[#F78E42] aria-[current=true]:text-[#11100D] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#F78E42]"
          >
            {slide.tab}
          </button>
        ))}
      </div>

      <div
        ref={trackRef}
        tabIndex={0}
        role="group"
        aria-label={`What Quiver does, ${count} slides`}
        onKeyDown={onKeyDown}
        className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#F78E42] [&::-webkit-scrollbar]:hidden"
        data-testid="landing-v2-tour-track"
      >
        {LANDING_TOUR_SLIDES.map((slide, index) => (
          <div
            key={slide.tab}
            role="group"
            aria-label={`${index + 1} of ${count}`}
            className="grid min-w-0 flex-[0_0_100%] snap-start items-center gap-[30px] px-5 pb-11 pt-[26px] md:grid-cols-2 md:gap-10 md:px-[72px] md:pb-12 md:pt-[34px]"
          >
            <div>
              {/* 14ch holds "Know when to go." on one line. From md the width is fixed: on a
                  tablet the title is wider than its column, and the gap has room for it. */}
              <h2 className="max-w-[14ch] font-heading text-[32px] leading-[1.02] text-[#11100D] md:w-[14ch] md:text-[clamp(30px,5vw,52px)]">
                {slide.title}
              </h2>
              <p className="mt-3.5 max-w-[34ch] text-[17px] text-[#11100D]/72">{slide.body}</p>
            </div>
            <div className="mx-auto aspect-[204/358] w-full max-w-[200px] overflow-hidden rounded-[34px] border-8 border-solid border-[#101114] bg-[#252D6B] shadow-[0_12px_26px_rgba(13,16,32,.18)] md:max-w-[250px]">
              <Image
                src={slide.screen}
                alt={slide.alt}
                width={204}
                height={358}
                sizes="250px"
                className="h-full w-full object-cover object-top"
              />
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-[18px] px-5 md:px-[72px]">
        <div className="flex items-center gap-2.5">
          {[-1, 1].map((step) => (
            <button
              key={step}
              type="button"
              aria-label={step < 0 ? "Previous" : "Next"}
              disabled={at + step < 0 || at + step > count - 1}
              onClick={() => go(atRef.current + step)}
              className="h-[46px] w-[46px] cursor-pointer rounded-full border-[1.5px] border-solid border-[#11100D] bg-[#FFFFFF] text-xl leading-none text-[#11100D] disabled:cursor-default disabled:opacity-[.28] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#F78E42]"
            >
              {step < 0 ? "←" : "→"}
            </button>
          ))}
          <span
            className="ml-1.5 text-[13.5px] tabular-nums text-[#11100D]/72"
            aria-live="polite"
            data-testid="landing-v2-tour-count"
          >
            {at + 1} / {count}
          </span>
        </div>
        {/* The desktop hero shows chips, so the tour holds desktop's one badge pair and the QR. */}
        {platform === "desktop" ? (
          <LandingStoreButtons
            platform={platform}
            source="landing_tour"
            surface="landing"
            placement="tour"
          />
        ) : (
          <LandingStoreTextButtons
            platform={platform}
            source="landing_tour"
            surface="landing"
            placement="tour"
          />
        )}
        {/* Full width, so it takes its own row under the install controls. */}
        <p className="w-full text-sm text-[#11100D]/70 md:text-right">{LANDING_TOUR_FREE_LINE}</p>
      </div>
    </section>
  );
}

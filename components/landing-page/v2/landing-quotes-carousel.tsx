"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";

import { LANDING_CAROUSEL_QUOTES } from "./landing-quotes";

const LANDING_QUOTE_INTERVAL_MS = 6000;

/**
 * Changes every 6 s. Waits while the pointer or focus is on it. Stops for good
 * after a tap, a dot click or an arrow key. Runs only while 60% visible and the
 * tab is shown. With reduced motion it never changes by itself.
 */
export function LandingQuotesCarousel(): ReactElement {
  const boxRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const atRef = useRef(0);
  const stoppedRef = useRef(false);
  const holdRef = useRef(false);
  const visibleRef = useRef(false);
  const reduceRef = useRef(false);
  const [at, setAt] = useState(0);
  const count = LANDING_CAROUSEL_QUOTES.length;

  function go(index: number): void {
    const track = trackRef.current;
    const next = (index + count) % count;
    atRef.current = next;
    setAt(next);
    if (!track) return;
    track.scrollTo({
      left: next * track.clientWidth,
      behavior: reduceRef.current ? "auto" : "smooth",
    });
  }

  function stopAndGo(index: number): void {
    stoppedRef.current = true;
    go(index);
  }

  useEffect(() => {
    const box = boxRef.current;
    const track = trackRef.current;
    if (!box || !track) return;

    reduceRef.current =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    stoppedRef.current = stoppedRef.current || reduceRef.current;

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

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver === "undefined") {
      visibleRef.current = true;
    } else {
      observer = new IntersectionObserver(
        (entries) => {
          visibleRef.current = entries[0]?.isIntersecting ?? false;
        },
        { threshold: 0.6 },
      );
      observer.observe(box);
    }

    const timer = window.setInterval(() => {
      if (stoppedRef.current || holdRef.current || !visibleRef.current || document.hidden) return;
      go(atRef.current + 1);
    }, LANDING_QUOTE_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
      observer?.disconnect();
      cancelAnimationFrame(frame);
      track.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
    // go() reads only refs; the effect runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      stopAndGo(atRef.current + 1);
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      stopAndGo(atRef.current - 1);
    }
  }

  return (
    <section
      ref={boxRef}
      className="px-5 pb-[54px] pt-2.5 text-center"
      data-testid="landing-v2-quotes"
      onMouseEnter={() => {
        holdRef.current = true;
      }}
      onMouseLeave={() => {
        holdRef.current = false;
      }}
      onFocus={() => {
        holdRef.current = true;
      }}
      onBlur={() => {
        holdRef.current = false;
      }}
    >
      <div
        ref={trackRef}
        tabIndex={0}
        role="group"
        aria-label={`What surfers say, ${count} quotes`}
        onKeyDown={onKeyDown}
        onPointerDown={() => {
          stoppedRef.current = true;
        }}
        className="flex snap-x snap-mandatory items-center overflow-x-auto overscroll-x-contain [scrollbar-width:none] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#F78E42] [&::-webkit-scrollbar]:hidden"
        data-testid="landing-v2-quotes-track"
      >
        {LANDING_CAROUSEL_QUOTES.map((item, index) => (
          <figure
            key={item.label}
            role="group"
            aria-label={`${index + 1} of ${count}`}
            className="m-0 min-w-0 flex-[0_0_100%] snap-center px-1.5 py-1"
          >
            <blockquote className="mx-auto max-w-[32ch] font-heading text-[clamp(19px,2.6vw,26px)] font-medium leading-[1.25] text-[#11100D]">
              {`“${item.quote}”`}
            </blockquote>
            <figcaption className="mt-2.5 text-[13.5px] text-[#11100D]/72">{item.label}</figcaption>
          </figure>
        ))}
      </div>
      <div className="mt-4 flex items-center justify-center gap-0.5">
        {LANDING_CAROUSEL_QUOTES.map((item, index) => (
          <button
            key={item.label}
            type="button"
            aria-label={`Quote ${index + 1}`}
            aria-current={index === at ? "true" : undefined}
            onClick={() => stopAndGo(index)}
            className="group grid h-7 w-7 cursor-pointer place-items-center border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#F78E42]"
          >
            <span className="h-2 w-2 rounded-full bg-[#11100D]/25 transition-[width,background-color] duration-[250ms] group-aria-[current=true]:w-[22px] group-aria-[current=true]:bg-[#11100D]" />
          </button>
        ))}
      </div>
    </section>
  );
}

"use client";

import { useEffect, useRef, useState, type ReactElement } from "react";
import Image from "next/image";

import { track } from "@/lib/analytics";
import { LANDING_FILM, type LandingFilm } from "./landing-film";

/** Click to play. The video file is not requested before the click. */
export function LandingFilmBand({
  film = LANDING_FILM,
}: {
  film?: LandingFilm | null;
}): ReactElement | null {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [requested, setRequested] = useState(false);

  useEffect(() => {
    if (requested) void videoRef.current?.play().catch(() => {});
  }, [requested]);

  function handlePlay(): void {
    setRequested(true);
    try {
      // PostHog only: listed in EXTERNAL_ANALYTICS_ONLY_EVENTS, never user_events.
      track("landing_film_play");
    } catch {
      // A tracking failure must not stop the film.
    }
  }

  if (!film) return null;

  return (
    <section
      className="bg-[#0D1020] px-5 py-12 text-center text-white"
      data-testid="landing-v2-film"
    >
      <h2 className="font-heading text-[clamp(26px,4vw,40px)] text-white">
        See Quiver in 30 seconds.
      </h2>
      <div className="relative mx-auto mt-[22px] aspect-video w-full max-w-[760px] overflow-hidden rounded-2xl bg-[#252D6B]">
        <video
          ref={videoRef}
          className="h-full w-full object-cover"
          preload="none"
          playsInline
          controls={requested}
          poster={film.poster}
          src={requested ? film.src : undefined}
        />
        {!requested ? (
          <button
            type="button"
            onClick={handlePlay}
            className="absolute inset-0 flex items-center justify-center"
            aria-label="Play the 30-second film"
          >
            <Image src={film.poster} alt="" fill sizes="(min-width: 800px) 760px, 100vw" className="object-cover" />
            <span className="relative grid h-16 w-16 place-items-center rounded-full bg-[#FFFFFF]">
              <span className="ml-1 h-0 w-0 border-y-[11px] border-l-[18px] border-y-transparent border-l-[#11100D]" />
            </span>
          </button>
        ) : null}
      </div>
      {/* The film shows map frames, and their licence asks for this credit near the video. */}
      <p className="mt-3 text-xs text-white/60">© Mapbox © OpenStreetMap</p>
    </section>
  );
}

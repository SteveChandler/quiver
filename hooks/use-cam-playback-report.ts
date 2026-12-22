"use client";

import { useEffect, type RefObject } from "react";
import { createCamPlaybackTracker } from "@/lib/analytics/cam-playback";
import { playbackDeltaSeconds, reportCamPlayback } from "@/lib/app-store/cam-install-sheet";
import {
  captureClientPostHogEvent,
  isClientPostHogTrackingAllowed,
  onPostHogTrackingReset,
} from "@/lib/posthog-client";

export function useCamPlaybackReport(
  videoRef: RefObject<HTMLVideoElement | null>,
  key?: unknown,
  beachId?: string,
  surface: "home" | "beach_detail" = "beach_detail",
): void {
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const tracker = createCamPlaybackTracker(() => crypto.randomUUID(), (event) => {
      if (isClientPostHogTrackingAllowed()) {
        captureClientPostHogEvent("cam_playback", { ...event, beach_id: beachId, surface });
      }
    });
    let previousTime: number | null = null;
    let inView = false;
    let visibleTime: number | null = null;
    // Consent and identity can change twice between consecutive media events.
    const unsubscribe = onPostHogTrackingReset(() => {
      visibleTime = null;
      tracker.discard();
    });
    const stop = (): void => {
      visibleTime = null;
      tracker.stop();
    };
    const onBreak = (): void => {
      previousTime = null;
      stop();
    };
    // A live player stalls and re-syncs while the viewer keeps watching. Skip the jump in the
    // clock without ending the viewing. The tracker ends it if no progress follows in 45 seconds.
    const onStall = (): void => {
      previousTime = null;
      visibleTime = null;
    };
    const onTimeUpdate = (): void => {
      const current = video.currentTime;
      const playing = !video.paused && !video.seeking && !video.ended;
      // Keep the install prompt's playback clock independent of analytics consent.
      reportCamPlayback(playbackDeltaSeconds(previousTime, current, playing));
      previousTime = playing ? current : null;

      if (!playing || !beachId || !inView || document.hidden ||
          !globalThis.crypto?.randomUUID || !isClientPostHogTrackingAllowed()) {
        stop();
        return;
      }
      if (visibleTime !== null) tracker.progress(current - visibleTime);
      visibleTime = current;
    };

    const observer = beachId && typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(([entry]) => {
          inView = entry.isIntersecting && entry.intersectionRatio >= 0.01;
          if (!inView) stop();
        }, { threshold: 0.01 })
      : null;
    observer?.observe(video);
    const breaks = ["pause", "ended", "error", "emptied"];
    const stalls = ["seeking", "waiting"];
    breaks.forEach((event) => video.addEventListener(event, onBreak));
    stalls.forEach((event) => video.addEventListener(event, onStall));
    video.addEventListener("timeupdate", onTimeUpdate);
    document.addEventListener("visibilitychange", stop);
    window.addEventListener("pagehide", stop);

    return () => {
      unsubscribe();
      observer?.disconnect();
      breaks.forEach((event) => video.removeEventListener(event, onBreak));
      stalls.forEach((event) => video.removeEventListener(event, onStall));
      video.removeEventListener("timeupdate", onTimeUpdate);
      document.removeEventListener("visibilitychange", stop);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [videoRef, key, beachId, surface]);
}

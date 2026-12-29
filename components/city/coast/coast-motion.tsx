"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import styles from "./city-coast.module.css";

const Motion = createContext({ playing: false, toggle: (): void => undefined });

export function CoastMotion({ children }: { children: ReactNode }): React.JSX.Element {
  const [reduced, setReduced] = useState<boolean | null>(null);
  const [override, setOverride] = useState<boolean | null>(null);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = (): void => {
      setReduced(media.matches);
      setOverride(null);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const playing = override ?? reduced === false;
  return (
    <Motion.Provider value={{ playing, toggle: () => setOverride(!playing) }}>
      {children}
    </Motion.Provider>
  );
}

export function useCoastPlaying(): boolean {
  return useContext(Motion).playing;
}

export function CoastMotionButton(): React.JSX.Element {
  const { playing, toggle } = useContext(Motion);
  return <button className={styles.motion} type="button" onClick={toggle}>{playing ? "Pause motion" : "Play motion"}</button>;
}

export function useCoastFrames<T extends Element>(ref: RefObject<T | null>, draw: (seconds: number) => void): void {
  const { playing } = useContext(Motion);
  const elapsed = useRef(0);
  useEffect(() => {
    if (!playing || !ref.current || typeof IntersectionObserver === "undefined") return;
    let visible = false;
    let frame: number | null = null;
    let previous: number | null = null;

    const tick = (now: number): void => {
      if (previous === null || now - previous >= 1000 / 30) {
        if (previous !== null) elapsed.current += Math.min(0.1, (now - previous) / 1000);
        previous = now;
        draw(elapsed.current);
      }
      frame = requestAnimationFrame(tick);
    };

    const sync = (): void => {
      if (visible && !document.hidden) {
        if (frame === null) frame = requestAnimationFrame(tick);
      } else if (frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
        previous = null;
      }
    };

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(ref.current);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [draw, playing, ref]);
}

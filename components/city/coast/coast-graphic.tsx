"use client";

import { useEffect, useRef, useState, type ComponentType } from "react";
import type { CoastLandmarks } from "@/lib/data/city-coast-pages";
import type { CoastCanvasProps } from "./coast-canvas";
import styles from "./city-coast.module.css";

export function CoastGraphic({ heights, landmarks }: {
  heights: (number | null)[];
  landmarks: CoastLandmarks;
}): React.JSX.Element {
  const area = useRef<HTMLDivElement>(null);
  const [Renderer, setRenderer] = useState<ComponentType<CoastCanvasProps> | null>(null);

  useEffect(() => {
    if (!area.current || typeof IntersectionObserver === "undefined") return;
    let cancelled = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void import("./coast-canvas").then(({ CoastCanvas }) => {
        if (!cancelled) setRenderer(() => CoastCanvas);
      }).catch((error: unknown) => {
        console.warn("Unable to load the coast drawing", error);
      });
    }, { rootMargin: "320px 0px" });
    observer.observe(area.current);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, []);

  return (
    <div className={styles.graphic} ref={area} aria-hidden="true">
      {Renderer && <Renderer heights={heights} landmarks={landmarks} />}
    </div>
  );
}

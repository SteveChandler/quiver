"use client";

import { useCallback, useEffect, useRef } from "react";
import type { CoastLandmarks } from "@/lib/data/city-coast-pages";
import { buildCoastLand, buildCoastSea, coastFrame, COAST_LOOP_SECONDS, type Face } from "./coast-geometry";
import { useCoastFrames } from "./coast-motion";

export interface CoastCanvasProps {
  heights: (number | null)[];
  landmarks: CoastLandmarks;
}

function paint(context: CanvasRenderingContext2D, faces: Face[]): void {
  context.lineWidth = 0.8;
  for (const { points: [first, ...rest], color } of faces) {
    context.fillStyle = color;
    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(...first);
    for (const point of rest) context.lineTo(...point);
    context.closePath();
    context.fill();
    context.stroke();
  }
}

export function CoastCanvas({ heights, landmarks }: CoastCanvasProps): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const paintFrame = useRef<((seconds: number) => void) | null>(null);
  const time = useRef(8);
  const draw = useCallback((seconds: number): void => {
    time.current = 8 + seconds;
    paintFrame.current?.(time.current);
  }, []);

  useEffect(() => {
    const view = canvas.current;
    const context = view?.getContext("2d");
    if (!view || !context) return;
    const land = document.createElement("canvas");
    const pier = document.createElement("canvas");
    const landContext = land.getContext("2d");
    const pierContext = pier.getContext("2d");
    if (!landContext || !pierContext) return;
    const mobile = window.matchMedia("(max-width: 820px)");
    let terrain: ReturnType<typeof buildCoastLand> | undefined;
    let sea: ReturnType<typeof buildCoastSea> | undefined;
    let phone: boolean | undefined;

    const resize = (): void => {
      const { width, height, top } = coastFrame(mobile.matches);
      const pixels = Math.round(view.clientWidth * Math.min(2, window.devicePixelRatio || 1));
      if (!pixels || (phone === mobile.matches && view.width === pixels)) return;
      if (phone !== mobile.matches) {
        phone = mobile.matches;
        terrain = buildCoastLand(phone, landmarks);
        sea = buildCoastSea(phone, heights);
      }
      if (!terrain || !sea) return;
      const drawSea = sea;
      const scale = pixels / width;
      view.width = land.width = pier.width = pixels;
      view.height = land.height = pier.height = Math.round(height * scale);

      const setProjection = (ctx: CanvasRenderingContext2D): void => ctx.setTransform(scale, 0, 0, scale, 0, -top * scale);
      setProjection(landContext);
      setProjection(pierContext);
      paint(landContext, terrain.land);
      paint(pierContext, terrain.pier);

      paintFrame.current = (seconds): void => {
        context.resetTransform();
        context.clearRect(0, 0, view.width, view.height);
        context.drawImage(land, 0, 0);
        setProjection(context);
        paint(context, drawSea(seconds % COAST_LOOP_SECONDS));
        context.resetTransform();
        context.drawImage(pier, 0, 0);
      };
      paintFrame.current(time.current);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(view);
    mobile.addEventListener("change", resize);
    resize();
    return () => {
      observer.disconnect();
      mobile.removeEventListener("change", resize);
      paintFrame.current = null;
    };
  }, [heights, landmarks]);

  useCoastFrames(canvas, draw);
  return <canvas ref={canvas} />;
}

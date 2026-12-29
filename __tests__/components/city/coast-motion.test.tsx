import { useRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { CoastDayChart } from "@/components/city/coast/coast-day-chart";
import { CoastMotion, CoastMotionButton, useCoastFrames } from "@/components/city/coast/coast-motion";

function AnimatedSurface({ draw }: { draw: (seconds: number) => void }): React.JSX.Element {
  const frame = useRef<HTMLDivElement>(null);
  useCoastFrames(frame, draw);
  return <div ref={frame} />;
}

it("keeps both drawings still for reduced motion and stops their frames when hidden or paused", () => {
  const drawSea = jest.fn();
  const drawChart = jest.fn();
  const observe = jest.fn();
  const disconnect = jest.fn();
  const intersections: IntersectionObserverCallback[] = [];
  jest.spyOn(window, "matchMedia").mockReturnValue({
    matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn(),
  } as unknown as MediaQueryList);
  jest.spyOn(window, "IntersectionObserver").mockImplementation((callback) => {
    intersections.push(callback);
    return { observe, disconnect, unobserve: jest.fn() } as unknown as IntersectionObserver;
  });
  let next = 0;
  const frames = new Map<number, FrameRequestCallback>();
  jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frames.set(++next, callback);
    return next;
  });
  jest.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => { frames.delete(id); });
  const hidden = jest.spyOn(document, "hidden", "get").mockReturnValue(false);
  try {
    const { unmount } = render(<CoastMotion>
      <CoastMotionButton />
      <AnimatedSurface draw={drawSea} />
      <AnimatedSurface draw={drawChart} />
    </CoastMotion>);
    expect(observe).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Play motion" }));
    expect(observe).toHaveBeenCalledTimes(2);
    const visibility = (isIntersecting: boolean, index: number): void => {
      intersections[index]([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
    };
    act(() => { visibility(true, 0); visibility(true, 1); });
    const renderFrames = (time: number): void => {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((frame) => frame(time));
    };
    renderFrames(100);
    renderFrames(117);
    expect(drawSea).toHaveBeenCalledTimes(1);
    expect(drawChart).toHaveBeenCalledTimes(1);

    act(() => visibility(false, 0));
    renderFrames(150);
    expect(drawSea).toHaveBeenCalledTimes(1);
    expect(drawChart).toHaveBeenCalledTimes(2);
    act(() => {
      hidden.mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(frames.size).toBe(0);
    act(() => {
      hidden.mockReturnValue(false);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(frames.size).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Pause motion" }));
    expect(frames.size).toBe(0);
    expect(disconnect).toHaveBeenCalledTimes(2);
    unmount();
  } finally {
    jest.restoreAllMocks();
  }
});

it("shows the whole day when motion is paused during the draw-in", () => {
  let intersect: IntersectionObserverCallback = () => undefined;
  const frames: FrameRequestCallback[] = [];
  const runFrame = (time: number): void => frames.splice(0).forEach((frame) => frame(time));
  jest.spyOn(window, "matchMedia").mockReturnValue({
    matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn(),
  } as unknown as MediaQueryList);
  jest.spyOn(window, "IntersectionObserver").mockImplementation((callback) => {
    intersect = callback;
    return { observe: jest.fn(), disconnect: jest.fn(), unobserve: jest.fn() } as unknown as IntersectionObserver;
  });
  jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
  jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => { frames.length = 0; });
  try {
    const rows = [7, 10, 13].map((hour) => ({
      time: Date.UTC(2026, 11, 29, hour + 8), localHour: hour, label: `${hour}`, height: "4 ft", feet: 4,
      wind: { mph: 5, degrees: 45, side: "offshore" as const },
    }));
    const { container } = render(<CoastMotion>
      <CoastMotionButton />
      <CoastDayChart name="HB Cliffs" day="Today" showDay={false} rows={rows} tide={[]} highTide={null}
        window={{ start: null, end: null }} rating="FAIR" />
    </CoastMotion>);
    const width = (): number => Number(container.querySelector("clipPath rect")?.getAttribute("width"));
    act(() => intersect([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    [0, 100, 200].forEach(runFrame);
    expect(width()).toBeLessThan(700);
    fireEvent.click(screen.getByRole("button", { name: "Pause motion" }));
    expect(width()).toBe(700);
    fireEvent.click(screen.getByRole("button", { name: "Play motion" }));
    act(() => intersect([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    runFrame(300);
    expect(width()).toBe(700);
  } finally {
    jest.restoreAllMocks();
  }
});

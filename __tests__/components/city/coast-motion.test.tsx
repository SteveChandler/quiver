import { useRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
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

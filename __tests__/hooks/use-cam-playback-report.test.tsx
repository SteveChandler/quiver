import { render } from "@testing-library/react";
import { useRef } from "react";

import { useCamPlaybackReport } from "@/hooks/use-cam-playback-report";
import { subscribeCamPlayback } from "@/lib/app-store/cam-install-sheet";
import {
  captureClientPostHogEvent,
  identifyPostHogUser,
  isClientPostHogTrackingAllowed,
  resetPostHog,
  setClientPostHogTrackingAllowed,
} from "@/lib/posthog-client";

jest.mock("posthog-js", () => ({
  init: jest.fn(), reset: jest.fn(), identify: jest.fn(),
  get_distinct_id: () => "previous-viewer",
  opt_in_capturing: jest.fn(), opt_out_capturing: jest.fn(),
}));
jest.mock("@/lib/posthog-client", () => ({
  ...jest.requireActual("@/lib/posthog-client"),
  captureClientPostHogEvent: jest.fn(),
  isClientPostHogTrackingAllowed: jest.fn(),
}));

function Player({ beachId }: { beachId?: string }): React.ReactElement {
  const ref = useRef<HTMLVideoElement>(null);
  useCamPlaybackReport(ref, "private-source?sig=secret", beachId, "home");
  return <video ref={ref} data-testid="cam" />;
}

function setVideoState(video: HTMLVideoElement, state: { currentTime: number; paused: boolean }): void {
  Object.defineProperty(video, "currentTime", { configurable: true, value: state.currentTime });
  Object.defineProperty(video, "paused", { configurable: true, value: state.paused });
  Object.defineProperty(video, "seeking", { configurable: true, value: false });
  Object.defineProperty(video, "ended", { configurable: true, value: false });
}

function tick(video: HTMLVideoElement, currentTime: number, paused = false): void {
  setVideoState(video, { currentTime, paused });
  video.dispatchEvent(new Event("timeupdate"));
}

describe("useCamPlaybackReport", () => {
  it("adds up actual playback from timeupdate, not wall time", () => {
    const deltas: number[] = [];
    const unsubscribe = subscribeCamPlayback((delta) => deltas.push(delta));
    const { getByTestId } = render(<Player />);
    const video = getByTestId("cam") as HTMLVideoElement;

    tick(video, 100);
    tick(video, 100.25);
    tick(video, 100.5);
    // Paused: the clock does not move and nothing counts.
    tick(video, 100.5, true);
    video.dispatchEvent(new Event("pause"));
    // A resume after pause starts a fresh baseline.
    tick(video, 130);
    tick(video, 130.25);
    // A live-edge jump is not watching.
    tick(video, 160);

    unsubscribe();
    expect(deltas.reduce((sum, delta) => sum + delta, 0)).toBeCloseTo(0.75);
  });

  it("reports nothing for a cam that errors or never plays", () => {
    const listener = jest.fn();
    const unsubscribe = subscribeCamPlayback(listener);
    const { getByTestId } = render(<Player />);
    const video = getByTestId("cam") as HTMLVideoElement;

    video.dispatchEvent(new Event("error"));
    tick(video, 0, true);

    unsubscribe();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("visible camera analytics", () => {
  const capture = jest.mocked(captureClientPostHogEvent);
  const consent = jest.mocked(isClientPostHogTrackingAllowed);
  let visible: (value: boolean) => void;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    consent.mockReturnValue(true);
    (IntersectionObserver as jest.Mock).mockImplementationOnce((callback) => {
      visible = (value) => callback([{ isIntersecting: value, intersectionRatio: Number(value) }]);
      return { observe: jest.fn(), disconnect: jest.fn() };
    });
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each(["denial", "unresolved consent", "reset", "new viewer"])(
    "discards the old id and progress on %s between video events",
    (change) => {
      jest.replaceProperty(process, "env", { ...process.env, NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: "phc_test" });
      setClientPostHogTrackingAllowed(true);
      const { getByTestId } = render(<Player beachId="beach-1" />);
      const video = getByTestId("cam") as HTMLVideoElement;
      visible(true);
      tick(video, 1);
      tick(video, 2);
      const first = capture.mock.calls[0][1]?.playback_id;
      expect(first).toEqual(expect.any(String));

      if (change === "reset") resetPostHog();
      else if (change === "new viewer") identifyPostHogUser("next-viewer");
      else {
        setClientPostHogTrackingAllowed(change === "denial" ? false : null);
        setClientPostHogTrackingAllowed(true);
      }

      jest.advanceTimersByTime(15_001);
      tick(video, 3);
      expect(capture).toHaveBeenCalledTimes(1);
      tick(video, 4);
      expect(capture).toHaveBeenCalledTimes(2);
      expect(capture.mock.calls[1][1]).toMatchObject({
        playback_id: expect.any(String), phase: "start", sequence: 0, played_seconds: 1,
      });
      expect(capture.mock.calls[1][1]?.playback_id).not.toBe(first);
    },
  );

  it.each(["waiting", "seeking"])("keeps one viewing through a brief %s and skips the clock jump", (stall) => {
    const { getByTestId } = render(<Player beachId="beach-1" />);
    const video = getByTestId("cam") as HTMLVideoElement;
    visible(true);
    tick(video, 1);
    tick(video, 2);
    video.dispatchEvent(new Event(stall));
    // The live re-sync moves the clock. That jump is not viewing time.
    tick(video, 10);
    jest.advanceTimersByTime(15_001);
    tick(video, 11);
    const id = capture.mock.calls[0][1]?.playback_id;
    expect(capture.mock.calls.map(([, event]) => event)).toEqual([
      expect.objectContaining({ playback_id: id, phase: "start", sequence: 0, played_seconds: 1 }),
      expect.objectContaining({ playback_id: id, phase: "heartbeat", sequence: 1, played_seconds: 2 }),
    ]);
  });

  it("counts clock progress after consent and stops on pause, loss of visibility or unmount", () => {
    const { getByTestId, unmount } = render(<Player beachId="beach-1" />);
    const video = getByTestId("cam") as HTMLVideoElement;
    tick(video, 1);
    tick(video, 2);
    visible(true);
    consent.mockReturnValue(false);
    tick(video, 3);
    tick(video, 4);
    consent.mockReturnValue(true);
    tick(video, 5);
    tick(video, 45);
    expect(capture).not.toHaveBeenCalled();

    tick(video, 46);
    jest.advanceTimersByTime(15_001);
    expect(capture).toHaveBeenCalledTimes(1);
    tick(video, 47);
    video.dispatchEvent(new Event("pause"));
    video.dispatchEvent(new Event("ended"));
    expect(capture).toHaveBeenCalledTimes(3);
    const id = capture.mock.calls[0][1]?.playback_id;
    const common = { beach_id: "beach-1", surface: "home", playback_id: id };
    expect(id).toEqual(expect.any(String));
    expect(capture.mock.calls).toEqual([
      ["cam_playback", { ...common, phase: "start", sequence: 0, played_seconds: 1 }],
      ["cam_playback", { ...common, phase: "heartbeat", sequence: 1, played_seconds: 2 }],
      ["cam_playback", { ...common, phase: "stop", sequence: 2, played_seconds: 2 }],
    ]);
    tick(video, 48);
    tick(video, 49);
    visible(false);
    tick(video, 50);
    tick(video, 51);
    expect(capture).toHaveBeenCalledTimes(5);
    expect(capture.mock.calls[3][1]?.playback_id).not.toBe(id);
    expect(capture.mock.calls[4][1]?.phase).toBe("stop");
    visible(true);
    tick(video, 52);
    tick(video, 53);
    unmount();
    expect(capture.mock.calls[6][1]?.phase).toBe("stop");
    expect(JSON.stringify(capture.mock.calls)).not.toContain("secret");
  });

  it("drops events after consent is revoked and starts fresh if it returns", () => {
    const { getByTestId } = render(<Player beachId="beach-1" />);
    const video = getByTestId("cam") as HTMLVideoElement;
    visible(true);
    tick(video, 1);
    tick(video, 2);
    expect(capture).toHaveBeenCalledTimes(1);
    const firstId = capture.mock.calls[0][1]?.playback_id;

    consent.mockReturnValue(false);
    jest.advanceTimersByTime(15_001);
    tick(video, 3);
    tick(video, 4);
    video.dispatchEvent(new Event("pause"));
    expect(capture).toHaveBeenCalledTimes(1);

    consent.mockReturnValue(true);
    tick(video, 5);
    expect(capture).toHaveBeenCalledTimes(1);
    tick(video, 6);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(capture.mock.calls[1][1]).toMatchObject({ phase: "start", sequence: 0, played_seconds: 1 });
    expect(capture.mock.calls[1][1]?.playback_id).not.toBe(firstId);
  });

  it("starts a new session after a gap and closes the right one on a beach change", () => {
    const { getByTestId, rerender } = render(<Player beachId="first" />);
    const video = getByTestId("cam") as HTMLVideoElement;
    visible(true);
    tick(video, 1);
    tick(video, 2);
    jest.advanceTimersByTime(45_001);
    tick(video, 3);
    rerender(<Player beachId="second" />);
    expect(capture.mock.calls.map(([, event]) => event?.phase)).toEqual(["start", "stop", "start", "stop"]);
    expect(capture.mock.calls[0][1]?.playback_id).not.toBe(capture.mock.calls[2][1]?.playback_id);
    expect(capture.mock.calls[3][1]?.beach_id).toBe("first");
  });
});

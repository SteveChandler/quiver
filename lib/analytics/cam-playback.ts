// Keep the cam_playback contract in sync across Quiver web and native.
type PlaybackEvent = {
  playback_id: string;
  phase: "start" | "heartbeat" | "stop";
  sequence: number;
  played_seconds: number;
};

export function createCamPlaybackTracker(
  makeId: () => string,
  report: (event: PlaybackEvent) => void,
): { progress: (seconds: number) => void; stop: () => void; discard: () => void } {
  let id: string | null = null;
  let sequence = 0;
  let played = 0;
  let lastReport = 0;
  let lastProgress = 0;

  function emit(phase: PlaybackEvent["phase"]): void {
    if (!id) return;
    report({ playback_id: id, phase, sequence: sequence++, played_seconds: Math.round(played) });
    lastReport = Date.now();
  }

  function discard(): void {
    id = null;
    played = 0;
    sequence = 0;
    lastProgress = 0;
    lastReport = 0;
  }

  function stop(): void {
    emit("stop");
    discard();
  }

  function progress(seconds: number): void {
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 2.5) return;
    const now = Date.now();
    if (id && now - lastProgress > 45_000) stop();
    lastProgress = now;
    played += seconds;
    if (!id) {
      id = makeId();
      emit("start");
    } else if (now - lastReport >= 15_000) {
      emit("heartbeat");
    }
  }

  return { progress, stop, discard };
}

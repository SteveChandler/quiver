export const SWELL_STORM_SNAPSHOTS_FLAG = "SWELL_STORM_SNAPSHOTS_ENABLED";

/** On unless set to "false": the daily swell snapshot also stores the storm-class events Home shows. */
export function isSwellStormSnapshotsEnabled(): boolean {
  return process.env[SWELL_STORM_SNAPSHOTS_FLAG] !== "false";
}

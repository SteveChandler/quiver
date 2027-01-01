import { BOARD_CLASSES, type BoardClass } from './board-class';
import { getRideabilityBand, type RideabilityBand } from './rideability';
import type { SkillLevel } from '../user-preferences/skill-level';

/** A surfer whose own sessions show they enjoy small days. */
export const SMALL_DAYS = 'small-days';

/**
 * What decides which wave sizes suit a surfer: each saved board's class, plus SMALL_DAYS when
 * their sessions earned it. It travels in one list so every rating that knows a surfer's boards
 * also knows this, and no screen can apply one without the other.
 */
export type SizeClass = BoardClass | typeof SMALL_DAYS;

/** Full size points from just over 1 ft to 2.2 ft, gone by 3 ft, where the usual range takes over. */
export const SMALL_DAYS_BAND: RideabilityBand = {
  ideal: { min: 0.7, max: 2.2 },
  acceptable: { min: 0.3, max: 3 },
  prefersClean: false,
  powerBias: 0,
};

/** The real boards in the list, for copy, board picks and anything that reasons about a board. */
export function boardClassesOf(sizeClasses: readonly SizeClass[]): BoardClass[] {
  return sizeClasses.filter((sizeClass): sizeClass is BoardClass => sizeClass !== SMALL_DAYS);
}

export function likesSmallDays(sizeClasses: readonly SizeClass[]): boolean {
  return sizeClasses.includes(SMALL_DAYS);
}

/**
 * The size bands that suit this surfer. SMALL_DAYS only ever adds small surf: with no boards
 * saved the level's own band stays, and no band's upper limit moves.
 */
export function sizeBandsFor(
  skill: SkillLevel,
  sizeClasses: readonly SizeClass[],
): Array<{ board: BoardClass | null; band: RideabilityBand }> {
  const boards = [...new Set(boardClassesOf(sizeClasses))];
  const bands: Array<{ board: BoardClass | null; band: RideabilityBand }> = boards.length === 0
    ? [{ board: null, band: getRideabilityBand(skill, null) }]
    : boards.map((board) => ({ board, band: getRideabilityBand(skill, board) }));
  return likesSmallDays(sizeClasses) ? [...bands, { board: null, band: SMALL_DAYS_BAND }] : bands;
}

/** One fixed order, SMALL_DAYS last. */
export function orderSizeClasses(sizeClasses: readonly SizeClass[]): SizeClass[] {
  const present = new Set(sizeClasses);
  return [...BOARD_CLASSES.filter((board) => present.has(board)), ...(present.has(SMALL_DAYS) ? [SMALL_DAYS] as const : [])];
}

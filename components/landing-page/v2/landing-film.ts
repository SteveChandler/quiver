/*
 * The 30-second launch film. Null until the file exists: the band renders
 * nothing (no placeholder box). Set src and poster here to show it.
 */
export interface LandingFilm {
  src: string;
  poster: string;
}

export const LANDING_FILM: LandingFilm | null = null;

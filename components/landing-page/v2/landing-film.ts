/*
 * The 42-second launch film. With null the band renders nothing (no
 * placeholder box). The band text names the length, so change it with the file.
 */
export interface LandingFilm {
  src: string;
  poster: string;
}

export const LANDING_FILM: LandingFilm | null = {
  src: "/videos/quiver-launch-film-720.mp4",
  poster: "/images/landing-v2/launch-film-poster.jpg",
};

/*
 * Five quotes from user emails, word for word, with the label approved on
 * 2026-12-03. Do not edit a word, add a name, a photo or a new label.
 *
 * PERMISSION: each person must agree to the quote and to the label before it
 * shows on the page.
 */
interface LandingQuote {
  quote: string;
  label: string;
}

export const LANDING_QUOTES: readonly LandingQuote[] = [
  {
    quote: "Your model has proven to give me accurate data on Topanga. Which is my daily spot.",
    label: "FJ, surfs Topanga each day",
  },
  {
    quote: "…it gets right down to what I want to know, which of my spots is the best call.",
    label: "Kahner, tracks custom spots",
  },
  {
    quote: "Quiver's forecast was perfect…",
    label: "Jessica, weekend sessions",
  },
  {
    quote: "I liked how easy it was to find exactly what I was looking for.",
    label: "Max, Clam Beach regular",
  },
  {
    quote: "…the experience of using quiver most definitely helped call whether I wanted to go surf or not.",
    label: "Andrew, Santa Cruz surfer",
  },
];

/** Shows in the film band, so the carousel leaves it out: no quote shows twice. */
export const LANDING_FILM_QUOTE: LandingQuote | undefined = LANDING_QUOTES.find(
  (item) => item.label === "Kahner, tracks custom spots",
);

export const LANDING_CAROUSEL_QUOTES: readonly LandingQuote[] = LANDING_QUOTES.filter(
  (item) => item !== LANDING_FILM_QUOTE,
);

/**
 * Paper-look class strings shared by the auth card views. Ink on cream paper,
 * per docs/STYLE_GUIDE.md section 10; colours come from the zine tokens in
 * tailwind.config.ts (backed by app/styles/zine.css).
 */

/** Full-width pill with a 2px ink outline (STYLE_GUIDE: buttons on paper). */
export const paperPill =
  "h-auto min-h-12 w-full rounded-full border-2 border-ink px-6 py-2 font-heading text-base font-bold shadow-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:opacity-100";

/** Charming Orange fill with ink type: the primary action. */
export const paperPillOrange = "bg-q-orange text-ink hover:bg-q-orange/90";

/** Solid ink plate with cream type. */
export const paperPillInk = "bg-ink text-paper hover:bg-ink/90";

/** Transparent paper button with ink type: the secondary action. */
export const paperPillPlain = "bg-transparent text-ink hover:bg-paper-shadow hover:text-ink";

/** A provider that is opening: paper-shadow fill, dashed outline. */
export const paperPillPending =
  "cursor-default border-dashed bg-paper-shadow text-ink hover:bg-paper-shadow";

/** Orange ink link on paper (4.8:1). STYLE_GUIDE section 10, ink accents. */
export const paperLink =
  "font-medium text-[#AA4918] underline underline-offset-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink";

/** Form label on paper. */
export const paperLabel = "font-bold text-ink";

/**
 * Cream input with ink border. Pair with `data-zine-input="true"`: the body's
 * `.theme-retro-dark input` rule is !important and paints inputs navy.
 */
export const paperInput =
  "h-12 rounded-none border-2 border-ink bg-paper text-base text-ink placeholder:text-ink/45 focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

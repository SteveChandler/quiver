import { createHash } from "node:crypto";

import titlePool from "./surf-titles.v1.json";
import { pushTitle } from "./push-title";

export type Pool = "daily" | "swell" | "daily_fair";

export interface TitleVars {
  [key: string]: string;
}

export interface SelectTitleArgs {
  pool: Pool;
  tags: string[];
  userId: string;
  eventKey: string;
  recentTitleIds: string[];
  recentFilmCount: number;
  vars: TitleVars;
}

/**
 * The fair-day pool's tags, most specific first. A fit tag goes out only when its fact holds (the runner
 * passes it); "generic" is always passed.
 */
export const DAILY_FAIR_TAG_PRIORITY = [
  "mid-tide",
  "early-wind",
  "fun-size",
  "quick",
  "home-beach",
  "weekday",
  "generic",
] as const;

export interface SelectedTitle {
  id: string;
  title: string;
  body: string;
  fallback: boolean;
}

interface TitleEntry {
  id: string;
  title: string;
  body: string;
  tags: string[];
  film: boolean;
}

export const TITLE_MAX_CHARS = 40;

export const SWELL_TAG_PRIORITY = [
  "serious",
  "hawaii",
  "biggest-in-weeks",
  "first-after-flat",
  "weekend",
  "weekday",
  "long-period",
  "south",
  "northwest",
  "manageable",
  "generic",
] as const;

const DAILY_TAG_PRIORITY = [
  "tide-driven",
  "wind-driven",
  "early",
  "afternoon",
  "home-beach",
  "not-home",
  "live",
  "generic",
] as const;

export function renderTemplate(template: string, vars: TitleVars): string {
  return template.replace(/\{([^{}]+)\}/g, (_match, key: string) => {
    if (!(key in vars)) {
      throw new Error(`Missing template variable: ${key}`);
    }

    return vars[key];
  });
}

function titleLength(title: string): number {
  return [...title].length;
}

function truncateTitle(title: string): string {
  return `${[...title].slice(0, TITLE_MAX_CHARS - 1).join("")}…`;
}

function hashIndex(value: string, length: number): number {
  return createHash("sha256").update(value).digest().readUInt32BE(0) % length;
}

function fallbackTitle(pool: Pool, vars: TitleVars): string {
  const rendered = pushTitle(renderTemplate(
    pool === "swell" ? "Swell peaks {peak_day}" : "{beach} {window}",
    vars,
  ));
  if (titleLength(rendered) <= TITLE_MAX_CHARS) return rendered;
  if (pool === "swell") return truncateTitle(rendered);

  const beach = pushTitle(vars.beach).replace(/\s+\([^()]*\)\s*$/, "");
  const window = pushTitle(vars.window);
  const withoutParenthetical = `${beach} ${window}`;
  if (titleLength(withoutParenthetical) <= TITLE_MAX_CHARS) {
    return withoutParenthetical;
  }

  const beachChars = Math.max(0, TITLE_MAX_CHARS - titleLength(window) - 2);
  const words = beach.split(/\s+/);
  while (titleLength(words.join(" ")) > beachChars) words.pop();
  const withWindow = `${words.join(" ")}… ${window}`;
  if (titleLength(withWindow) <= TITLE_MAX_CHARS) return withWindow;

  return titleLength(window) <= TITLE_MAX_CHARS ? window : truncateTitle(window);
}

/** The Daily Call's short "{beach} {window}" title, shortened to TITLE_MAX_CHARS as the fallback title is. */
export function shortWindowTitle(vars: { beach: string; window: string }): string {
  return fallbackTitle("daily", vars);
}

/** How far back the title was last sent: its first index in a most-recent-first list; never sent sorts last. */
function lastUse(recentTitleIds: readonly string[], id: string): number {
  const index = recentTitleIds.indexOf(id);
  return index === -1 ? Number.POSITIVE_INFINITY : index;
}

export function selectTitle(args: SelectTitleArgs): SelectedTitle {
  const entries: readonly TitleEntry[] = titlePool[args.pool];
  const recentIds = new Set(args.recentTitleIds);
  let tagMatches = entries.filter((entry) => entry.tags.every((tag) => args.tags.includes(tag)));
  if (args.tags.includes("serious")) {
    tagMatches = tagMatches.filter((entry) => entry.tags.includes("serious"));
  }
  let candidates = tagMatches.filter((entry) => !recentIds.has(entry.id));

  if (args.pool === "swell" && args.recentFilmCount >= 1) {
    candidates = candidates.filter((entry) => !entry.film);
  }

  const priority: readonly string[] = args.pool === "swell" ? SWELL_TAG_PRIORITY
    : args.pool === "daily_fair" ? DAILY_FAIR_TAG_PRIORITY : DAILY_TAG_PRIORITY;
  const rankOf = (entry: TitleEntry): number => {
    const rank = priority.findIndex((tag) => entry.tags.includes(tag));
    return rank === -1 ? priority.length : rank;
  };
  const topRankedOf = (pool: readonly TitleEntry[]): TitleEntry[] => {
    const bestRank = Math.min(...pool.map(rankOf));
    return pool.filter((entry) => rankOf(entry) === bestRank);
  };
  const topRanked = topRankedOf(candidates);
  const selected = topRanked.length > 0
    ? topRanked[hashIndex(`${args.userId}${args.eventKey}`, topRanked.length)]
    : undefined;

  // Fair days come often, so a fair pool with no fitting unspent title reuses the least recently sent
  // tag match that renders within the limit, rather than the bare "{beach} {window}".
  // recentTitleIds is most recent first for this pool.
  const fairReuse = (): SelectedTitle | null => {
    if (args.pool !== "daily_fair") return null;
    const reuse = [...tagMatches]
      .sort((left, right) => lastUse(args.recentTitleIds, right.id) - lastUse(args.recentTitleIds, left.id))
      .map((entry) => ({ entry, title: pushTitle(renderTemplate(entry.title, args.vars)) }))
      .find(({ title }) => titleLength(title) <= TITLE_MAX_CHARS);
    return reuse
      ? { id: reuse.entry.id, title: reuse.title, body: renderTemplate(reuse.entry.body, args.vars), fallback: false }
      : null;
  };
  if (!selected) {
    const reused = fairReuse();
    if (reused) return reused;
  }

  if (!selected) {
    // Rotation spent every title, but the body text is the same for each title
    // of a kind, so the body of the best-ranked tag match still states the facts.
    // Film entries carry the only Hawaii body ("North Shore: …"), which is not true of every HI beach.
    const bodySource = topRankedOf(tagMatches.filter((entry) => !entry.film))[0];
    return {
      id: "fallback",
      title: fallbackTitle(args.pool, args.vars),
      body: bodySource ? renderTemplate(bodySource.body, args.vars) : "",
      fallback: true,
    };
  }

  const renderedTitle = pushTitle(renderTemplate(selected.title, args.vars));
  if (titleLength(renderedTitle) <= TITLE_MAX_CHARS) {
    return {
      id: selected.id,
      title: renderedTitle,
      body: renderTemplate(selected.body, args.vars),
      fallback: false,
    };
  }

  const shortest = candidates
    .map((entry) => ({
      entry,
      title: pushTitle(renderTemplate(entry.title, args.vars)),
    }))
    .filter(({ title }) => titleLength(title) <= TITLE_MAX_CHARS)
    .sort((left, right) => titleLength(left.title) - titleLength(right.title))[0];

  if (shortest) {
    return {
      id: shortest.entry.id,
      title: shortest.title,
      body: renderTemplate(shortest.entry.body, args.vars),
      fallback: false,
    };
  }
  const reused = fairReuse();
  if (reused) return reused;

  return {
    id: "fallback",
    title: fallbackTitle(args.pool, args.vars),
    body: renderTemplate(selected.body, args.vars),
    fallback: true,
  };
}

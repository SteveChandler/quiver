import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import {
  PUBLIC_BREAK_COUNT,
  PUBLIC_BREAK_COUNT_LABEL,
} from "@/lib/constants/coverage-areas";

/**
 * Static guard: public pages must state one break count. Old counts (279,
 * 280+, 185+, "Over 5,000") drifted across pages until Dec 2026.
 */

const ROOT = join(__dirname, "..", "..");
const SCAN_DIRS = ["app", "components"] as const;
const SCAN_FILES = [
  "lib/data/learn-articles.ts",
  "public/llms.txt",
  "public/llms-full.txt",
] as const;

const OLD_COUNTS: readonly RegExp[] = [
  /\b279\+?\s+(beaches|breaks|surf spots|US beaches)/,
  /\b280\+/,
  /\b185\+\s+beaches/,
  /Over 5,000 beaches/,
];

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

function scannedFiles(): string[] {
  const constants = readdirSync(join(ROOT, "lib/constants"))
    .filter((name) => /\.ts$/.test(name))
    .map((name) => join(ROOT, "lib/constants", name));
  return [
    ...SCAN_DIRS.flatMap((dir) => listSourceFiles(join(ROOT, dir))),
    ...constants,
    ...SCAN_FILES.map((file) => join(ROOT, file)),
  ].filter((file) => !/__tests__|\.test\.tsx?$/.test(file));
}

describe("public break count", () => {
  it("exports one 570+ label", () => {
    expect(PUBLIC_BREAK_COUNT).toBe(570);
    expect(PUBLIC_BREAK_COUNT_LABEL).toBe("570+");
  });

  it("states no old break count on a public surface", () => {
    const hits = scannedFiles().flatMap((file) => {
      const source = readFileSync(file, "utf8");
      return OLD_COUNTS.filter((pattern) => pattern.test(source)).map(
        (pattern) => `${relative(ROOT, file)} ${pattern.source}`,
      );
    });
    expect(hits).toEqual([]);
  });
});

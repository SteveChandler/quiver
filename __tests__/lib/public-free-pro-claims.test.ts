import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Quiver has a free tier and an optional Pro tier. Public copy must not say
 * every feature is free or that no paid tier exists.
 */

const ROOT = join(__dirname, "..", "..");
const SCAN_DIRS = ["app", "components", "lib/constants"] as const;
const SCAN_FILES = [
  "lib/data/learn-articles.ts",
  "public/llms.txt",
  "public/llms-full.txt",
] as const;

const FALSE_CLAIMS: readonly RegExp[] = [
  /no paywalled tiers/i,
  /all features free/i,
  /no premium tier/i,
  /no paywall on any feature/i,
  /all features — including/i,
];

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

function publicFiles(): string[] {
  return [
    ...SCAN_DIRS.flatMap((dir) => listSourceFiles(join(ROOT, dir))),
    ...SCAN_FILES.map((file) => join(ROOT, file)),
  ];
}

describe("public free-versus-Pro claims", () => {
  it("never says every feature is free or that there is no paid tier", () => {
    const hits = publicFiles().flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return FALSE_CLAIMS.filter((pattern) => pattern.test(text)).map(
        (pattern) => `${relative(ROOT, file)}: ${pattern.source}`,
      );
    });

    expect(hits).toEqual([]);
  });
});

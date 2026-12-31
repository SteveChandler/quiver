import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { XMLParser } from "fast-xml-parser";

export const origin = "https://www.quiversurf.app";

export function sitemapPaths(xml: string): string[] {
  const entries = new XMLParser({ processEntities: false }).parse(xml).urlset?.url;
  if (!entries) throw new Error("No URLs in sitemap");
  const paths = new Set<string>();
  for (const entry of [entries].flat()) {
    const url = new URL(entry.loc);
    if (url.origin !== origin || url.search || url.hash || url.pathname.startsWith("//") || url.username || url.password) {
      throw new Error(`Unexpected sitemap entry: ${url.href}`);
    }
    paths.add(url.pathname);
  }
  if (!paths.has("/")) throw new Error("Missing home page in sitemap");
  return [...paths];
}

function checkSchema(value: unknown, issues: Set<string>): void {
  if (!value || typeof value !== "object") return;
  const data = value as Record<string, unknown>;
  if ([data["@type"]].flat().includes("Dataset")) {
    for (const key of ["name", "description"]) {
      const field = data[key];
      if (typeof field !== "string" || !field.trim()) issues.add(`Dataset missing ${key}`);
    }
  }
  Object.values(data).forEach(child => checkSchema(child, issues));
}

export function inspectHtml(html: string, path: string): { links: string[]; issues: string[] } {
  const links = new Set<string>();
  const issues = new Set<string>();
  let description = "";
  let title = "";
  let follow = true;

  function visit(node: DefaultTreeAdapterTypes.Node): void {
    if ("tagName" in node) {
      const attr = (name: string): string => node.attrs.find(a => a.name === name)?.value ?? "";
      const text = (): string => node.childNodes.map(n => "value" in n ? n.value : "").join("").trim();
      if (node.tagName === "title" && node.namespaceURI.endsWith("xhtml")) title = text();
      if (node.tagName === "meta") {
        const name = attr("name").toLowerCase();
        if (name === "description") description = attr("content").trim();
        if (name === "robots") {
          if (/\b(noindex|none)\b/i.test(attr("content"))) issues.add("noindex in sitemap");
          if (/\b(nofollow|none)\b/i.test(attr("content"))) follow = false;
        }
      }
      if (node.tagName === "script" && attr("type") === "application/ld+json") {
        try {
          checkSchema(JSON.parse(text()), issues);
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          issues.add("Invalid JSON-LD");
        }
      }
      if (node.tagName === "a" && attr("href") && !/\b(nofollow|sponsored|ugc)\b/i.test(attr("rel"))) {
        const target = URL.parse(attr("href"), origin + path);
        if (!target) issues.add("Invalid href");
        else if (target.origin === origin && target.pathname !== path && !target.search) {
          links.add(target.pathname);
        }
      }
    }
    if ("childNodes" in node) node.childNodes.forEach(visit);
  }
  visit(parse(html));
  if (!description) issues.add("Missing description");
  if (description.length > 160) issues.add("Long description");
  if (!title) issues.add("Missing title");
  return { links: follow ? [...links] : [], issues: [...issues] };
}

export interface PageResult {
  path: string;
  status: number;
  ms: number;
  links: string[];
  issues: string[];
  redirect?: string;
}

export function summarize(paths: string[], pages: PageResult[]) {
  const byPath = new Map(pages.map(page => [page.path, page]));
  const incoming = new Map<string, string[]>();
  for (const page of pages) {
    if (page.status !== 200) continue;
    for (const link of page.links) {
      const sources = incoming.get(link) ?? [];
      sources.push(page.path);
      incoming.set(link, sources);
    }
  }
  const reached = new Set(["/"]);
  for (const path of reached) {
    for (const target of byPath.get(path)?.links ?? []) reached.add(target);
  }
  const scanned = paths.filter(path => byPath.get(path)?.status === 200);
  const complete = scanned.length === paths.length &&
    pages.every(p => p.status > 0 && p.status !== 429 && p.status < 500);
  return {
    sitemap: paths.length,
    scanned: scanned.length,
    complete,
    orphanCandidates: complete ? paths.filter(p => p !== "/" && !incoming.has(p)) : null,
    unreachable: complete ? paths.filter(p => !reached.has(p)) : null,
    singleSource: complete ? paths.filter(p => incoming.get(p)?.length === 1) : null,
    findings: pages.filter(p => p.status !== 200 || p.issues.length).map(p => ({
      path: p.path, status: p.status, redirect: p.redirect, issues: p.issues,
      sources: incoming.get(p.path) ?? [],
    })),
    slow: pages.filter(p => p.ms >= 1000).map(({ path, ms }) => ({ path, ms })),
    uncheckedTargets: [...incoming.keys()].filter(p => !byPath.has(p)),
  };
}

import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { inspectHtml, origin, sitemapPaths, summarize, type PageResult } from "./crawl-report";
import { fetchWithRetry } from "./resilient-fetch";

const output = join(homedir(), "Library", "Logs", "QuiverSEO");
const options = { redirect: "manual", headers: { "User-Agent": "QuiverWeeklyAudit/1.0" } } as const;

async function readPage(path: string): Promise<PageResult> {
  const start = Date.now();
  const result: PageResult = { path, status: 0, ms: 0, links: [], issues: [] };
  try {
    const response = await fetchWithRetry(origin + path, options, { retries: 1 });
    result.status = response.status;
    if (response.status !== 200) {
      result.redirect = response.headers.get("location") ?? undefined;
      await response.body?.cancel();
    } else if (response.headers.get("content-type")?.includes("text/html")) {
      const html = await response.text();
      result.ms = Date.now() - start;
      Object.assign(result, inspectHtml(html, path));
    } else {
      await response.body?.cancel();
      result.issues.push("Expected HTML");
      result.status = 0;
    }
  } catch (error) {
    result.status = 0;
    result.issues.push(String(error));
  }
  return result;
}

async function main(): Promise<void> {
  const sample = process.argv.includes("--sample");
  const response = await fetchWithRetry(origin + "/sitemap.xml", options);
  if (!response.ok) throw new Error(`Sitemap HTTP ${response.status}`);
  const paths = sitemapPaths(await response.text());
  const queue = sample ? paths.slice(0, 10) : paths;
  const pages: PageResult[] = [];
  let failures = 0;
  async function scan(batch: string[]): Promise<void> {
    for (const path of batch) {
      const page = await readPage(path);
      pages.push(page);
      failures = page.status === 0 || page.status >= 500 ? failures + 1 : 0;
      if (page.status === 429 || failures >= 3) return;
      await sleep(500);
    }
  }

  await scan(queue);
  if (!sample && pages.length === paths.length && pages.at(-1)?.status !== 429 && failures < 3) {
    // Only probe public page paths. Keep account actions and APIs out of the queue.
    const extras = summarize(paths, pages).uncheckedTargets.filter(p =>
      /^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/?$/i.test(p) &&
      !/^\/(api|auth|admin|account|logout|signout|unsubscribe|delete)(\/|$)/i.test(p)
    );
    await scan(extras.slice(0, 1000));
  }

  const report = summarize(paths, pages);
  mkdirSync(output, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(":", "-");
  const file = join(output, `${sample ? "sample" : "weekly"}-${stamp}.json`);
  writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
  console.log({ file, scanned: report.scanned, sitemap: paths.length, findings: report.findings.length,
    unreachable: report.unreachable?.length, uncheckedTargets: report.uncheckedTargets.length });
  if (report.findings.length || report.unreachable?.length || (!sample && !report.complete)) process.exitCode = 1;
}

void main().catch(error => {
  console.error(new Date().toISOString(), error);
  process.exitCode = 1;
});

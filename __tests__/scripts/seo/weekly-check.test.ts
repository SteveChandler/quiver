/** @jest-environment node */
import { inspectHtml, origin, sitemapPaths, summarize, type PageResult } from "@/scripts/seo/crawl-report";

function page(path: string, links: string[] = []): PageResult {
  return { path, links, issues: [], status: 200, ms: 50 };
}

describe("weekly SEO check", () => {
  it("deduplicates the Quiver sitemap and rejects foreign sources", () => {
    const xml = `<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/</loc></url></urlset>`;
    expect(sitemapPaths(xml)).toEqual(["/"]);
    expect(() => sitemapPaths(xml.replace(origin, "https://example.org"))).toThrow(/Unexpected/);
  });

  it("counts real followed links once and checks nested datasets", () => {
    const html = `<title>Mexico</title><meta name="description" content="${"a".repeat(161)}">
      <a href="/a">Self</a><a href="/b#surf">Surf</a><a href="${origin}/b">B</a>
      <a href="/c" rel="NOFOLLOW">C</a><a href="//example.org/d">D</a>
      <script>const html = '<a href="/e">E</a>'</script>
      <script type="application/ld+json">{"@graph":[{"isBasedOn":{"@type":"Dataset","name":"FES"}}]}</script>`;
    const result = inspectHtml(html, "/a");
    expect(result.links).toEqual(["/b"]);
    expect(result.issues.sort()).toEqual(["Dataset missing description", "Long description"]);
    expect(inspectHtml(html + '<meta name="robots" content="nofollow">', "/a").links).toEqual([]);
  });

  it("separates disconnected cycles, single links and orphans", () => {
    const pages = [page("/", ["/a"]), page("/a"), page("/b", ["/c"]), page("/c", ["/b"]), page("/d")];
    const report = summarize(pages.map(p => p.path), pages);
    expect(report.orphanCandidates).toEqual(["/d"]);
    expect(report.unreachable).toEqual(["/b", "/c", "/d"]);
    expect(report.singleSource).toEqual(["/a", "/b", "/c"]);
  });

  it("reports redirect sources without claiming orphan status on a partial crawl", () => {
    const result = summarize(["/", "/a", "/b"], [
      page("/", ["/a"]), { ...page("/a"), status: 308, redirect: "/b" },
    ]);
    expect(result.complete).toBe(false);
    expect(result.orphanCandidates).toBeNull();
    expect(result.findings).toEqual([{ path: "/a", status: 308, redirect: "/b", sources: ["/"], issues: [] }]);
  });
});

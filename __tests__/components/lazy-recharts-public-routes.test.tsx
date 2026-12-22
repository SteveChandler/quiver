import { readFileSync } from "fs";
import path from "path";

// Any eager import of Recharts from these modules fails the module load below.
jest.mock("recharts", () => {
  throw new Error("recharts was imported eagerly");
});
jest.mock("next/navigation", () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock("@/actions/tools/wind-checker-actions", () => ({ getWindCheckerData: jest.fn() }));
jest.mock("@/components/beach/beach-search-autocomplete", () => ({ BeachSearchAutocomplete: () => null }));

const EAGER_FREE_MODULES: string[] = [
  "@/components/intent/water-temp-overview-section",
  "@/components/intent/water-temp-hero-section",
  "@/components/intent/water-temp-page-content",
  "@/components/intent/water-temp-trend-charts",
  "@/components/intent/monthly-averages-chart",
  "@/components/best-time-to-surf/monthly-chart-lazy",
  "@/components/tools/wind-checker-client",
];

describe("public routes load Recharts lazily", () => {
  it.each(EAGER_FREE_MODULES)("%s does not import recharts at module load", (modulePath) => {
    expect(() => {
      jest.isolateModules(() => {
        require(modulePath);
      });
    }).not.toThrow();
  });

  it("best-time city page renders the lazy monthly chart, not the Recharts module", () => {
    const source = readFileSync(
      path.join(process.cwd(), "app/best-time-to-surf/[city]/page.tsx"),
      "utf8",
    );
    expect(source).not.toContain('from "@/components/best-time-to-surf/monthly-chart"');
    expect(source).toContain('from "@/components/best-time-to-surf/monthly-chart-lazy"');
  });
});

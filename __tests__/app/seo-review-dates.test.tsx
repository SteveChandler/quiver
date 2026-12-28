import { render } from "@testing-library/react";
import Surfline from "@/app/vs/surfline/page";
import Accuracy from "@/app/forecast-accuracy/page";
import Comparison from "@/app/best-surf-forecast-app/page";
import { COMPARISON_SOURCE_REVIEW } from "@/app/best-surf-forecast-app/comparison-sources";

jest.mock("@/components/zine/quiver-sticker", () => ({ QuiverSticker: () => null }));

describe("public review dates", () => {
  it.each([
    [Surfline, "2026-12-03"],
    [Accuracy, "2026-08-05"],
    [Comparison, COMPARISON_SOURCE_REVIEW.lastVerified],
  ] as const)("uses a content date for %p", (Page, date) => {
    const { container } = render(<Page />);
    const data = Array.from(container.querySelectorAll('script[type="application/ld+json"]'),
      script => JSON.parse(script.textContent ?? ""));
    expect(data).toContainEqual(expect.objectContaining({ "@type": "WebPage", dateModified: date }));
    expect(container.querySelector("time")?.dateTime).toBe(Page === Accuracy ? undefined : date);
  });
});

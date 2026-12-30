import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

import ToolsIndexPage from "@/app/tools/page";
import { TOOL_IMAGES } from "@/lib/constants/tool-images";

jest.mock("next/image", () => ({
  __esModule: true,
  default: ({
    alt = "",
    fill: _fill,
    preload: _preload,
    sizes: _sizes,
    ...props
  }: Record<string, unknown>) => <img alt={String(alt)} {...props} />,
}));

jest.mock("@/components/ui/scroll-reveal", () => ({
  ScrollReveal: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

describe("tools page zine layout", () => {
  it("links the tools hero photo to its creator and licence", () => {
    const { container } = render(<ToolsIndexPage />);
    const hero = container.querySelector("main header");
    expect(hero?.querySelector("img")).toBeInTheDocument();
    expect(hero?.querySelector("[data-photo-credit]")).toHaveTextContent("CC0 1.0");
    expect(hero?.querySelector('[data-photo-credit] a[href^="https://commons.wikimedia.org/"]')).toHaveTextContent("Jeremy Gallman");
  });

  it("renders every tool card without a rotation helper", () => {
    render(<ToolsIndexPage />);

    const toolCards = [
      "Tide Clock",
      "Wave Height Converter",
      "Offshore Wind Checker",
      "Dawn Patrol Calculator",
      "Surfboard Volume Calculator",
      "Swell Quality Analyzer",
      "Water Quality Check",
      "Best Month to Surf",
    ].map((name) => screen.getByRole("link", { name: new RegExp(name, "i") }));

    expect(toolCards).toHaveLength(8);
    const sources = toolCards.map((card) => {
      expect(card.className).not.toMatch(/(?:^|\s)rot-(?:1|2|3|4|neg)(?:\s|$)/);
      const slug = card.getAttribute("href")?.split("/").at(-1) as keyof typeof TOOL_IMAGES;
      expect(card.querySelector("img")).toHaveAttribute("src", TOOL_IMAGES[slug]);
      expect(card.querySelector("[data-photo-credit]")).toBeNull();
      return card.querySelector("img")?.getAttribute("src");
    });
    expect(new Set(sources).size).toBe(toolCards.length);

    const quickCheckPanel = screen
      .getByRole("heading", { name: /surf tools that connect/i })
      .closest("section");
    expect(quickCheckPanel).toHaveClass("torn", "torn-tb", "rot-neg");
  });
});

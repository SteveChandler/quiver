import { readFileSync } from "node:fs";
import { statSync } from "node:fs";
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";

import { PhotoCredit } from "@/components/photos/photo-credit";
import { SeoHero } from "@/components/seo/funnel/SeoHero";
import { ToolHero } from "@/components/tools/tool-hero";
import { TOOL_IMAGES } from "@/lib/constants/tool-images";
import { getAllBlogPosts } from "@/lib/data/blog-posts";
import { learnArticles } from "@/lib/data/learn-articles";
import { editorialPhoto } from "@/lib/photos/editorial-photos";
import { SEO_FUNNEL_PAGES } from "@/lib/seo/funnel-pages";
import { locationHeroPhoto } from "@/lib/seo/location-hero-photos";
import ledger from "@/lib/photos/learn-approved-photos.json";

jest.mock("next/image", () => ({
  __esModule: true,
  default: ({ alt, src }: { alt: string; src: string }) => <img alt={alt} src={src} />,
}));

const photos = [
  ...Object.values(TOOL_IMAGES),
  ...getAllBlogPosts().map(({ heroImage }) => heroImage),
  ...learnArticles.flatMap(({ heroImage, thumbnailImage, sections }) => [
    heroImage,
    thumbnailImage,
    ...sections.flatMap(({ image }) => (image ? [image.src] : [])),
  ]),
  ...ledger.filter(({ runtimeAssetPath }) => runtimeAssetPath.startsWith("public/images/editorial/"))
    .map(({ runtimeAssetPath }) => runtimeAssetPath.slice("public".length)),
];

describe("editorial photo credits", () => {
  it.each([...new Set(photos)])("requires a creator, source, licence and file for %s", (src) => {
    const photo = editorialPhoto(src);
    expect(photo.author.trim()).not.toBe("");
    expect(photo.source).toMatch(/^https:\/\//);
    expect(photo.license).toMatch(/^(CC (BY|BY-SA) |CC0 |Public [Dd]omain)/);
    expect(photo.licenseUrl).toMatch(/^https:\/\//);
    expect(src).not.toMatch(/diorama/i);
    const file = statSync(join(process.cwd(), "public", src));
    expect(file.isFile()).toBe(true);
  });

  it.each(photos.filter((src) => src.startsWith("/images/editorial/")))(
    "ships %s within the 300 KB photo limit",
    (src) => {
      expect(statSync(join(process.cwd(), "public", src)).size).toBeLessThanOrEqual(300_000);
    },
  );

  it.each(Object.entries(TOOL_IMAGES).filter(([name]) => name !== "tools-index"))(
    "renders the licensed hero and source link for %s",
    (_name, src) => {
      const photo = editorialPhoto(src);
      const { container } = render(<ToolHero photo={photo} title="Surf tool" />);
      expect(screen.getByRole("img", { name: photo.alt })).toHaveAttribute(
        "src", expect.stringContaining(photo.src),
      );
      const credit = container.querySelector<HTMLElement>("[data-photo-credit]");
      expect(credit).toHaveTextContent(photo.author);
      expect(within(credit!).getByRole("link", { name: photo.license })).toHaveAttribute(
        "href", photo.licenseUrl,
      );
      expect(within(credit!).getAllByRole("link")[0]).toHaveAttribute("href", photo.source);
    },
  );

  it.each(SEO_FUNNEL_PAGES.filter(({ type }) => type !== "surf-cams").map(({ path }) => [path] as const))(
    "renders a credited photo for %s",
    (path) => {
      const image = locationHeroPhoto(path);
      expect(image).toEqual(expect.objectContaining({ src: expect.stringMatching(/^\/images\/editorial\//) }));
      const { container } = render(
        <SeoHero eyebrow="Surf report" title="Surf" description="Conditions" primaryCta={{ label: "Forecast", href: "/forecast" }} image={image} />,
      );
      const hero = container.querySelector("header");
      expect(hero?.querySelector("img")).toHaveAttribute("src", expect.stringContaining(image!.src));
      expect(hero?.querySelector("[data-photo-credit]")).toHaveTextContent(image!.license);
      expect(hero?.querySelector("[data-photo-credit] a")).toHaveAttribute("href", image!.source);
      expect(hero?.innerHTML).not.toMatch(/diorama/i);
    },
  );

  it("keeps the coast credit linked when the licence appears in the source link", () => {
    const photo = { source: "https://example.com/photo", title: "Sea", author: "Photographer", license: "CC BY 2.0" };
    render(<PhotoCredit photo={photo} />);
    expect(screen.getByRole("link", { name: /Photographer, CC BY 2.0/ })).toHaveAttribute("href", photo.source);
  });

  it("shows a material change in the credit and omits conversion notes", () => {
    const photo = editorialPhoto("/images/editorial/shores-north.webp");
    const { container, rerender } = render(<PhotoCredit photo={photo} />);
    expect(container.querySelector("[data-photo-credit]")).toHaveTextContent(/cropped$/);

    rerender(<PhotoCredit photo={{ ...photo, modified: "WebP conversion" }} />);
    expect(container.querySelector("[data-photo-credit]")).not.toHaveTextContent(/WebP|cropped/);
  });
});

it("keeps the photo ledger out of scripts/, which .vercelignore drops from the deploy", () => {
  const source = readFileSync(join(process.cwd(), "lib/photos/editorial-photos.ts"), "utf8");
  expect(source).toContain('from "./learn-approved-photos.json"');
  expect(source).not.toContain("scripts/");
});

import { render, within } from "@testing-library/react";

import RoadmapPage from "@/app/roadmap/page";

jest.mock("next/image", () => ({
  __esModule: true,
  default: ({ alt, src }: { alt: string; src: string }) => <img alt={alt} src={src} />,
}));

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
  }),
  createSupabaseServiceRoleClient: () => ({
    from: () => ({
      select: () => ({
        order: () => ({ order: () => ({ order: async () => ({ data: [] }) }) }),
      }),
    }),
  }),
}));

jest.mock("@/components/roadmap/RoadmapClientControls", () => ({
  RoadmapClientControls: () => null,
}));

it("shows a credited surf photo in the roadmap hero without a diorama or video", async () => {
  const { container } = render(await RoadmapPage());
  const header = container.querySelector("header");
  expect(header).toBeInTheDocument();
  const hero = within(header!);
  expect(hero.getByRole("img", { name: /Rockaway Beach in Pacifica/i })).toHaveAttribute(
    "src", "/images/editorial/rockaway-surfer.webp",
  );
  expect(hero.getByRole("link", { name: /Ilpo's Sojourn/i })).toHaveAttribute(
    "href", expect.stringContaining("RockawayBeachSurferPacifica.jpg"),
  );
  expect(hero.getByRole("link", { name: "CC BY 2.0" })).toBeInTheDocument();
  expect(header?.querySelector("video")).toBeNull();
  expect(header?.innerHTML).not.toMatch(/diorama/i);
});

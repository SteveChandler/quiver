import React from "react";
import { render, screen } from "@testing-library/react";
import { createMockBeach } from "@/__tests__/setup/typed-mocks";
import { ZineHero } from "@/components/beach-detail/zine/zine-hero";
import type { ZineBeachPhoto } from "@/components/beach-detail/zine/types";

const beach = createMockBeach({ name: "Salt Creek", city: "Dana Point", state: "CA" });
const camera_url = "https://www.thesurfersview.com/live-cams/california/salt-creek/";
const beachPhoto: ZineBeachPhoto = {
  image_url: "/photo.jpg",
  thumb_url: null,
  source: "community",
  creator_name: null,
  license_code: null,
  attribution_html: null,
};
const photoAlt = "Salt Creek, Dana Point, CA";
const button = /open camera on The Surfers View/;

describe("ZineHero with a camera that opens on another site", () => {
  it("shows the beach photo behind the camera button", () => {
    render(<ZineHero beach={beach} beachPhoto={beachPhoto} sources={{ camera_url }} />);

    expect(screen.getByAltText(photoAlt)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: button })).toHaveAttribute("href", camera_url);
  });

  it("shows a stored camera still instead of the photo", () => {
    render(
      <ZineHero
        beach={beach}
        beachPhoto={beachPhoto}
        sources={{ camera_url, cam_thumbnail_url: "/still.jpg" }}
      />,
    );

    expect(screen.queryByAltText(photoAlt)).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: button })).toHaveLength(1);
  });
});

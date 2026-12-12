import { render, screen } from "@testing-library/react";
import { AmenitiesBadges } from "@/components/beach-detail/amenities-badges";

describe("AmenitiesBadges title", () => {
  it("sets the title in ink, with no dark-mode color that fades on the paper card", () => {
    render(<AmenitiesBadges amenities={{ has_parking: true, has_restrooms: true }} />);

    const title = screen.getByText("Amenities");
    expect(title).toHaveClass("text-ink");
    expect(title.className).not.toMatch(/dark:text-|text-gray-/);
  });

  it("renders nothing when no amenity is set", () => {
    const { container } = render(<AmenitiesBadges amenities={{ has_parking: false }} />);

    expect(container).toBeEmptyDOMElement();
  });
});

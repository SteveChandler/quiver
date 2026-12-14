import { render, screen } from "@testing-library/react";
import { ZineMainGrid } from "@/components/beach-detail/zine/zine-main-grid";
import { createMockBeach } from "@/__tests__/setup/typed-mocks";

describe("ZineMainGrid About this spot", () => {
  it("captions a beach photo with no made-up reef or tide label", () => {
    render(
      <ZineMainGrid
        beach={createMockBeach({ name: "Swamis", break_type: "point" })}
        beachPhoto={{ image_url: "https://example.com/swamis.jpg" } as never}
      />,
    );

    expect(screen.queryByText(/REEF · LOW TIDE/)).toBeNull();
    expect(screen.queryByAltText("Swamis reef")).toBeNull();
  });

  it("leaves out the tide clause when the tide direction is unknown, not \"select\"", () => {
    const { container } = render(
      <ZineMainGrid
        beach={createMockBeach({
          name: "Swamis",
          best_conditions_prose: null,
          break_type: "point",
          preferred_tide_direction: null,
          preferred_tide_ft_min: 1,
          preferred_tide_ft_max: 3,
        })}
      />,
    );

    expect(container).not.toHaveTextContent(/select tide/);
    expect(container).toHaveTextContent("Swamis is a point.");
  });

  it("keeps the tide clause when the direction is known", () => {
    const { container } = render(
      <ZineMainGrid
        beach={createMockBeach({
          name: "Swamis",
          best_conditions_prose: null,
          break_type: "point",
          preferred_tide_direction: "rising",
          preferred_tide_ft_min: 1,
          preferred_tide_ft_max: 3,
        })}
      />,
    );

    expect(container).toHaveTextContent("works best on rising tide at 1–3 ft");
  });
});

describe("ZineMainGrid tracks", () => {
  const section = (container: HTMLElement) => container.querySelector("section") as HTMLElement;

  it.each([
    ["an empty list", []],
    ["null", null],
  ])("uses two tracks when hazards is %s", (_name, hazards) => {
    const { container } = render(<ZineMainGrid beach={createMockBeach({ hazards: hazards as never })} />);

    expect(section(container)).toHaveClass("md:grid-cols-[1fr_1.05fr]");
    expect(section(container)).not.toHaveClass("md:grid-cols-[1fr_1.05fr_0.85fr]");
  });

  it("uses three tracks when the beach lists hazards", () => {
    const { container } = render(<ZineMainGrid beach={createMockBeach({ hazards: ["Rip currents"] })} />);

    expect(section(container)).toHaveClass("md:grid-cols-[1fr_1.05fr_0.85fr]");
    expect(screen.getByText("Rip currents")).toBeInTheDocument();
  });

  it("prints the wave note once, in Local knowledge only", () => {
    render(<ZineMainGrid beach={createMockBeach({ wave_tips: "Best on a mid tide push" })} />);

    expect(screen.getAllByText("Best on a mid tide push")).toHaveLength(1);
  });
});

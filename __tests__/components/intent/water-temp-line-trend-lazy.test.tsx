import { render, screen } from "@testing-library/react";
import { WaterTempLineTrend } from "@/components/intent/water-temp-line-trend-lazy";

jest.mock("@/components/intent/water-temp-trend-charts", () => ({
  WaterTempLineTrend: () => <div data-testid="line-trend-chart" />,
}));

const point = (date: string, tempF: number) => ({ date, tempF });

describe("lazy water temp line trend", () => {
  it("renders nothing, not a placeholder, when the chart would render nothing", () => {
    const { container } = render(<WaterTempLineTrend points={[point("2026-12-20", 60)]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("holds the chart's heading and fixed height, then swaps in the chart", async () => {
    const { container } = render(
      <WaterTempLineTrend points={[point("2026-12-20", 60), point("2026-12-21", 61)]} />,
    );
    expect(screen.getByText("7-Day Trend")).toBeInTheDocument();
    expect(container.querySelector(".h-36.w-full")).not.toBeNull();

    expect(await screen.findByTestId("line-trend-chart")).toBeInTheDocument();
  });
});

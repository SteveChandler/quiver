import { render, screen } from "@testing-library/react";
import { MonthlyAveragesChart } from "@/components/intent/monthly-averages-chart";
import { WaterTempHeroSection } from "@/components/intent/water-temp-hero-section";
import { WaterTempAreaTrend, WaterTempLineTrend } from "@/components/intent/water-temp-trend-charts";
import { getWetsuitRecommendation } from "@/lib/utils/wetsuit-utils";

const mockAreaBody = jest.fn((_props: { points: Array<{ date: string; tempF: number }> }) => (
  <div data-testid="area-chart-body" />
));
const mockLineBody = jest.fn((_props: { points: Array<{ date: string; tempF: number }> }) => (
  <div data-testid="line-chart-body" />
));
const mockMonthlyBars = jest.fn((_props: { data: unknown[]; currentMonth: number }) => (
  <div data-testid="monthly-bars" />
));

jest.mock("@/components/intent/water-temp-trend-recharts", () => ({
  WaterTempAreaChartBody: (props: { points: Array<{ date: string; tempF: number }> }) => mockAreaBody(props),
  WaterTempLineChartBody: (props: { points: Array<{ date: string; tempF: number }> }) => mockLineBody(props),
}));
jest.mock("@/components/intent/monthly-averages-recharts", () => ({
  MonthlyAveragesBars: (props: { data: unknown[]; currentMonth: number }) => mockMonthlyBars(props),
}));

const trendPoints = [{ date: "2026-11-30", tempF: 60 }, { date: "2026-12-01", tempF: 63 }];
const onePoint = [{ date: "2026-12-01", tempF: 63 }];
const months = [
  { month: 10, monthLabel: "Oct", avgTempF: 66, minTempF: 63, maxTempF: 69 },
  { month: 11, monthLabel: "Nov", avgTempF: 62, minTempF: 59, maxTempF: 65 },
  { month: 12, monthLabel: "Dec", avgTempF: 58, minTempF: 55, maxTempF: 61 },
];

describe("water temp charts load Recharts lazily without a layout shift", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("area trend renders nothing for one point, else its heading and h-64 box, then the chart", async () => {
    const empty = render(<WaterTempAreaTrend points={onePoint} />);
    expect(empty.container).toBeEmptyDOMElement();
    empty.unmount();

    const { container } = render(<WaterTempAreaTrend points={trendPoints} />);
    expect(screen.getByText("7-Day Temperature Trend")).toBeInTheDocument();
    expect(container.querySelector(".h-64.w-full")).not.toBeNull();
    expect(await screen.findByTestId("area-chart-body")).toBeInTheDocument();
  });

  it("line trend renders nothing for one point, else its heading and h-36 box, then the chart", async () => {
    const empty = render(<WaterTempLineTrend points={onePoint} />);
    expect(empty.container).toBeEmptyDOMElement();
    empty.unmount();

    const { container } = render(<WaterTempLineTrend points={trendPoints} />);
    expect(screen.getByText("7-Day Trend")).toBeInTheDocument();
    expect(container.querySelector(".h-36.w-full")).not.toBeNull();
    expect(await screen.findByTestId("line-chart-body")).toBeInTheDocument();
    expect(mockLineBody.mock.calls.at(-1)?.[0].points).toEqual(trendPoints);
  });

  it("hero passes its daily points to the lazy chart, so the reference line stays at 63", async () => {
    render(<WaterTempHeroSection cityName="Corolla" now={new Date("2026-12-01T07:20:00.000Z")} data={{
      beachName: "Corolla",
      currentTemp: 62,
      source: "ioos",
      points: trendPoints,
      wetsuitRecommendation: getWetsuitRecommendation(62),
      beachTemps: [],
      monthlyAverages: null,
    }} />);

    await screen.findByTestId("area-chart-body");
    const passed = mockAreaBody.mock.calls.at(-1)?.[0].points;
    expect(passed).toEqual(trendPoints);
    expect(passed?.at(-1)?.tempF).toBe(63);
  });

  it("monthly averages keep the card and h-56 box, then load the bars with the same data", async () => {
    const empty = render(<MonthlyAveragesChart data={months.slice(0, 2)} />);
    expect(empty.container).toBeEmptyDOMElement();
    empty.unmount();

    const { container } = render(<MonthlyAveragesChart data={months} />);
    expect(screen.getByText("Monthly Water Temperature")).toBeInTheDocument();
    expect(container.querySelector(".h-56.w-full")).not.toBeNull();
    expect(await screen.findByTestId("monthly-bars")).toBeInTheDocument();
    expect(mockMonthlyBars.mock.calls.at(-1)?.[0]).toEqual({
      data: months,
      currentMonth: new Date().getMonth() + 1,
    });
  });
});

import { render, screen } from "@testing-library/react";
import { ZineFooter } from "@/components/beach-detail/zine/zine-footer";

afterEach(() => {
  jest.useRealTimers();
});

it.each([
  ["America/Los_Angeles", "DEC 31, 2026"],
  ["America/New_York", "JAN 1, 2027"],
])("uses the beach date for timezone %s", (timezone, date) => {
  jest.useFakeTimers({ now: new Date("2027-01-01T06:07:00Z") });

  render(<ZineFooter beach={{ city: null, state: null, timezone }} />);

  expect(screen.getByText(`Updated ${date}`)).toBeInTheDocument();
});

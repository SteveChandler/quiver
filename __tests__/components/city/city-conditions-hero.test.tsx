import type { ComponentProps, ReactElement } from 'react';
import { render, screen, cleanup, within } from '@testing-library/react';
import { CityConditionsHero } from '@/components/city/city-conditions-hero';
import { ContentPageAppHandoffCta } from '@/components/app-store/content-page-app-handoff-cta';
import type { CitySurfReportSummary } from '@/actions/city/city-conditions-actions';

jest.mock('@/components/seo/alert-capture-cta', () => ({ AlertCaptureCta: () => <button>Get an alert</button> }));
jest.mock('@/components/app-store/content-page-app-handoff-cta', () => ({ ContentPageAppHandoffCta: jest.fn(() => null) }));
const report: CitySurfReportSummary = {
  bestBeach: null, updatedAt: '2026-09-15T12:00:00.000Z',
  beaches: [{beachId: 'a', beachName: 'A', beachSlug: 'a', citySlug: 'san-diego', stateSlug: 'ca', isClosed: false, waveHeight: '3 ft', forecastTimeLabel: null, isNow: false, isTomorrow: false, windDescription: 'Light', callLabel: 'FAIR', whySentence: null}],
};
const view = (data: CitySurfReportSummary) => <CityConditionsHero cityName="San Diego" stateSlug="ca" citySlug="san-diego" report={data} />;
it('renders a stable, explicitly zoned source time across regeneration', () => {
  jest.useFakeTimers();
  try {
    jest.setSystemTime(new Date('2026-09-15T13:00:00Z'));
    const first = render(view(report));
    const html = first.container.innerHTML;
    expect(screen.getByText('Updated Sep 15, 12:00 PM UTC')).toHaveAttribute('dateTime', '2026-09-15T12:00:00.000Z');
    cleanup();
    jest.setSystemTime(new Date('2026-09-15T13:20:00Z'));
    expect(render(view(report)).container.innerHTML).toBe(html);
  } finally { jest.useRealTimers(); }
});
it('does not claim an update time when source freshness is unknown', () => {
  render(view({...report, updatedAt: null}));
  expect(screen.queryByText(/Updated/)).not.toBeInTheDocument();
});

describe('best pick label follows the selected row', () => {
  const laterWindow = {
    ...report.beaches[0], waveHeight: '5-6 ft', forecastTimeLabel: '1:00 PM–3:30 PM',
  };
  it.each([
    [{ isNow: false, isTomorrow: false }, 'Best Today', 0],
    [{ isNow: false, isTomorrow: true }, 'Best Tomorrow', 0],
    [{ isNow: true, isTomorrow: false }, 'Best Right Now', 1],
  ])('labels %o as %s', (flags, label, rightNowCount) => {
    const best = { ...laterWindow, ...flags };
    render(view({ ...report, bestBeach: best, beaches: [best] }));
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryAllByText('Best Right Now')).toHaveLength(rightNowCount);
  });

  it('shows each height with the time the beach page gives it', () => {
    render(view({ ...report, bestBeach: laterWindow, beaches: [laterWindow] }));
    expect(screen.getAllByText('5-6 ft')).toHaveLength(2);
    expect(screen.getAllByText('1:00 PM–3:30 PM')).toHaveLength(2);
  });
});

describe('call words come from each beach page call', () => {
  const good = { ...report.beaches[0], beachId: 'g', beachName: 'G', callLabel: 'GOOD' as const };
  const fair = { ...report.beaches[0], beachId: 'f', beachName: 'F', callLabel: 'FAIR' as const };
  const none = { ...report.beaches[0], beachId: 'n', beachName: 'N', callLabel: null };

  it("prints each row's page word in the page's ink, and no word without a call", () => {
    render(view({ ...report, bestBeach: good, beaches: [good, fair, none] }));
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((row) => row.lastElementChild?.textContent)).toEqual(['GOOD', 'FAIR', '']);
    expect(within(rows[0]).getByText('GOOD')).toHaveStyle({ color: '#06765F' });
    expect(within(rows[1]).getByText('FAIR')).toHaveStyle({ color: '#8A5E00' });
  });

  it("badges the city with the best beach's page word", () => {
    render(view({ ...report, bestBeach: fair, beaches: [fair, none] }));
    expect(screen.getByTestId('city-hub-best-call')).toHaveTextContent(/^FAIR$/);
    expect(screen.queryByText(/Conditions/)).not.toBeInTheDocument();
  });

  it("washes the city call chip in the best call's paper wash", () => {
    render(view({ ...report, bestBeach: fair, beaches: [fair, none] }));
    expect(screen.getByTestId('city-hub-best-call')).toHaveStyle({ backgroundColor: '#F6E9CE', color: '#8A5E00' });
  });

  it("shows the best beach's call in a Condition tile", () => {
    render(view({ ...report, bestBeach: good, beaches: [good] }));
    const tile = screen.getByText('Condition').parentElement as HTMLElement;
    expect(within(tile).getByText('GOOD')).toBeInTheDocument();
  });

  it("prints the Condition tile word in the page's ink", () => {
    render(view({ ...report, bestBeach: good, beaches: [good] }));
    const tile = screen.getByText('Condition').parentElement as HTMLElement;
    expect(within(tile).getByText('GOOD')).toHaveStyle({ color: '#06765F' });
  });

  it('shows no city word when the best beach has no page call', () => {
    render(view({ ...report, bestBeach: none, beaches: [none] }));
    expect(screen.queryByTestId('city-hub-best-call')).not.toBeInTheDocument();
    expect(screen.queryByText('Condition')).not.toBeInTheDocument();
  });

  it('shows no surf score: the beach page shows none to a signed-out visitor', () => {
    render(view({ ...report, bestBeach: good, beaches: [good, fair] }));
    expect(screen.queryByText(/\/100/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Surf score/i)).not.toBeInTheDocument();
  });
});

it('counts one spot in the singular', () => {
  const only = report.beaches[0];
  render(view({ ...report, bestBeach: only, beaches: [only] }));
  expect(screen.getByText('Best of 1 San Diego spot')).toBeInTheDocument();
  cleanup();
  render(view({ ...report, bestBeach: only, beaches: [only, { ...only, beachId: 'b' }] }));
  expect(screen.getByText('Best of 2 San Diego spots')).toBeInTheDocument();
});

describe('app handoff on the best beach card', () => {
  const handoff = jest.mocked(ContentPageAppHandoffCta);
  const best = { ...report.beaches[0], callLabel: 'GOOD' as const };

  beforeEach(() => {
    handoff.mockImplementation(({ eyebrow, description }: ComponentProps<typeof ContentPageAppHandoffCta>): ReactElement => (
      <div data-testid="handoff"><p>{eyebrow}</p><p>{description}</p></div>
    ));
  });
  afterEach(() => {
    handoff.mockImplementation(() => null);
  });

  it.each([
    [{ isNow: false, isTomorrow: true }, 'Best Tomorrow · A'],
    [{ isNow: true, isTomorrow: false }, 'Best Right Now · A'],
  ])('names the window %o in the eyebrow as %s', (flags, eyebrow) => {
    const pick = { ...best, ...flags };
    render(view({ ...report, bestBeach: pick, beaches: [pick] }));
    expect(within(screen.getByTestId('handoff')).getByText(eyebrow)).toBeInTheDocument();
  });

  it('asks the visitor to keep checking the wave and wind, and names no score', () => {
    render(view({ ...report, bestBeach: best, beaches: [best] }));
    const cta = screen.getByTestId('handoff');
    expect(cta).toHaveTextContent('keep checking the wave and wind after you leave the page.');
    expect(cta).not.toHaveTextContent(/score/i);
  });
});

it('keeps the closed break link and replaces its values with the closure', () => {
  const closed = { ...report.beaches[0], isClosed: true };
  render(view({ ...report, beaches: [closed] }));
  const row = screen.getByRole('link', { name: 'A' }).closest('tr')!;
  expect(within(row).getByText('closed')).toBeInTheDocument();
  expect(within(row).queryByText('FAIR')).not.toBeInTheDocument();
  expect(within(row).queryByText('3 ft')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Get an alert' })).not.toBeInTheDocument();
  expect(screen.queryByText(/Best of/)).not.toBeInTheDocument();
});

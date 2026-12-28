import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BeachSelector } from "@/components/BeachSelector";
import { makeBeach } from "@/__tests__/fixtures/beach-search-fixtures";

const trackMock = jest.fn();
jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: trackMock }),
}));

const samoa = makeBeach({ id: "dunes", name: "North Jetty (Samoa Dunes Surf Area)", city: "Samoa" });
const coronado = makeBeach({ id: "coronado", name: "Coronado North Jetty", city: "San Diego" });

describe("BeachSelector", () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });

  it("commits the clicked ID once and leaves it selected on blur", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [coronado, samoa] }) });
    const onBeachSelected = jest.fn();
    const user = userEvent.setup();
    render(<BeachSelector onBeachSelected={onBeachSelected} />);
    const input = screen.getByRole("textbox", { name: "Search beaches" });
    fireEvent.change(input, { target: { value: "North Jetty" } });
    const match = await screen.findByRole("button", { name: /North Jetty .*Samoa, CA/ });
    expect(global.fetch).toHaveBeenCalledWith("/api/beaches/search?query=North%20Jetty");
    onBeachSelected.mockClear();
    await user.click(match);
    await user.tab();
    expect(onBeachSelected).toHaveBeenCalledTimes(1);
    expect(onBeachSelected).toHaveBeenCalledWith(expect.objectContaining({ id: samoa.id, name: samoa.name }));
    expect(input).toHaveValue(samoa.name);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    // One settled search event, marked picked, with no query text (#889).
    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith("beach_search", {
      debounceMs: 0,
      metadata: {
        source: "beach_selector",
        search_settled: true,
        picked: true,
        result_state: "results",
        result_count: 2,
        query_length: 11,
        used_suggestion: false,
        zero_results: false,
      },
    });
  });

  describe("with a Mapbox token", () => {
    const mapboxCalls = (): unknown[] =>
      (global.fetch as jest.Mock).mock.calls.filter(([url]) => String(url).includes("api.mapbox.com"));
    beforeEach(() => { process.env.NEXT_PUBLIC_MAPBOX_TOKEN = "pk.test"; });
    afterEach(() => { delete process.env.NEXT_PUBLIC_MAPBOX_TOKEN; });

    it("asks the map for no place while the break search has not started", async () => {
      global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [coronado, samoa] }) });
      render(<BeachSelector onBeachSelected={jest.fn()} />);
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "North Jetty" } });
      expect(await screen.findByRole("button", { name: /North Jetty .*Samoa, CA/ })).toBeInTheDocument();
      expect(mapboxCalls()).toHaveLength(0);
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it("still asks the map once when the break search finds nothing", async () => {
      global.fetch = jest.fn((url: string) =>
        Promise.resolve(
          url.includes("api.mapbox.com")
            ? { ok: true, json: async () => ({ features: [] }) }
            : { ok: true, json: async () => ({ data: [] }) },
        ),
      ) as unknown as typeof fetch;
      render(<BeachSelector onBeachSelected={jest.fn()} />);
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "qzvx" } });
      expect(
        await screen.findByText('No breaks or towns match "qzvx". Check the spelling or try a town.'),
      ).toBeInTheDocument();
      expect(mapboxCalls()).toHaveLength(1);
    });
  });

  it("shows a failed search as an error with Try again, never as no match", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500 });
    render(<BeachSelector onBeachSelected={jest.fn()} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "San Diego" } });
    expect(await screen.findByText("Couldn't search right now.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try the search again" })).toBeInTheDocument();
    expect(screen.queryByText(/No breaks or towns match/)).toBeNull();
    expect(screen.queryByText("No beaches found")).toBeNull();
  });

  it("shows the no-match words for a real empty result", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [] }) });
    render(<BeachSelector onBeachSelected={jest.fn()} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "qzvx" } });
    expect(
      await screen.findByText('No breaks or towns match "qzvx". Check the spelling or try a town.'),
    ).toBeInTheDocument();
    expect(screen.queryByText("Couldn't search right now.")).toBeNull();
  });

  it("heads a town's breaks with Pick a break in, and picks nothing by itself", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [coronado],
        place: { label: "Leucadia, Encinitas, CA", kind: "alias", count: 2 },
        suggestion: null,
      }),
    });
    const onBeachSelected = jest.fn();
    render(<BeachSelector onBeachSelected={onBeachSelected} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Leucadia" } });
    expect(await screen.findByText("Pick a break in Leucadia, Encinitas, CA · 2")).toBeInTheDocument();
    expect(onBeachSelected).not.toHaveBeenCalledWith(expect.objectContaining({ id: coronado.id }));
  });

  it("lets the surfer replace a saved break without restoring the old value", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [samoa] }) });
    const onBeachSelected = jest.fn();
    const user = userEvent.setup();
    render(<BeachSelector initialValue="Caspar Beach" onBeachSelected={onBeachSelected} />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "North Jetty Samoa" } });
    expect(input).toHaveValue("North Jetty Samoa");
    await user.click(await screen.findByRole("button", { name: /Samoa, CA/ }));
    expect(onBeachSelected).toHaveBeenLastCalledWith(expect.objectContaining({ id: samoa.id }));
  });

  it("does not choose a regional match on blur for an ambiguous query", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [coronado, samoa] }) });
    const onBeachSelected = jest.fn();
    render(<BeachSelector onBeachSelected={onBeachSelected} />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "North Jetty" } });
    await screen.findByRole("button", { name: /Coronado North Jetty/ });
    fireEvent.blur(input);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Coronado North Jetty/ })).toBeNull());
    expect(onBeachSelected).toHaveBeenLastCalledWith(expect.objectContaining({ id: "", name: "North Jetty" }));
  });

  describe("a one-letter query", () => {
    const dropdown = (container: HTMLElement): Element | null => container.querySelector(".top-full");

    it("opens no empty box while the search runs", () => {
      global.fetch = jest.fn().mockReturnValue(new Promise(() => {}));
      const { container } = render(<BeachSelector onBeachSelected={jest.fn()} />);
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "x" } });
      expect(dropdown(container)).toBeNull();
    });

    it.each([
      ["fails", { ok: false, status: 500 }],
      ["finds nothing", { ok: true, json: async () => ({ data: [] }) }],
    ])("opens no empty box when the search %s", async (_label, response) => {
      global.fetch = jest.fn().mockResolvedValue(response);
      const { container } = render(<BeachSelector onBeachSelected={jest.fn()} />);
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "x" } });
      await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(dropdown(container)).toBeNull();
    });

    it("still lists the breaks it finds", async () => {
      global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [coronado] }) });
      const { container } = render(<BeachSelector onBeachSelected={jest.fn()} />);
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "c" } });
      expect(await screen.findByRole("button", { name: /Coronado North Jetty/ })).toBeInTheDocument();
      expect(dropdown(container)).not.toBeNull();
    });
  });
});

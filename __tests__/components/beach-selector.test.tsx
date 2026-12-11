import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BeachSelector } from "@/components/BeachSelector";
import { makeBeach } from "@/__tests__/fixtures/beach-search-fixtures";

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
});

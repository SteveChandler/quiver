import { render, screen } from "@testing-library/react";
import { usePathname } from "next/navigation";

import { GuestHomeFooterGate } from "@/components/landing-page/v2/guest-home-footer-gate";

jest.mock("next/navigation", () => ({ usePathname: jest.fn() }));

const FLAG = "NEXT_PUBLIC_LANDING_REFRESH_V2_ENABLED";

function renderGate(): void {
  render(
    <GuestHomeFooterGate>
      <footer data-testid="site-footer" />
    </GuestHomeFooterGate>,
  );
}

describe("GuestHomeFooterGate", () => {
  const original = process.env[FLAG];
  afterEach(() => {
    if (original === undefined) delete process.env[FLAG];
    else process.env[FLAG] = original;
  });

  it("hides the footer on / when the flag is off, as today", () => {
    delete process.env[FLAG];
    (usePathname as jest.Mock).mockReturnValue("/");
    renderGate();
    expect(screen.queryByTestId("site-footer")).toBeNull();
  });

  it("hides the footer on the ISR '/index' path when the flag is off", () => {
    delete process.env[FLAG];
    (usePathname as jest.Mock).mockReturnValue("/index");
    renderGate();
    expect(screen.queryByTestId("site-footer")).toBeNull();
  });

  it("shows the footer on / in the guest-only wrapper when the flag is on", () => {
    process.env[FLAG] = "true";
    (usePathname as jest.Mock).mockReturnValue("/");
    renderGate();
    expect(screen.getByTestId("site-footer").parentElement).toHaveClass("guest-home-footer");
  });

  it.each([undefined, "true"])("leaves other pages unchanged (flag %s)", (value) => {
    if (value === undefined) delete process.env[FLAG];
    else process.env[FLAG] = value;
    (usePathname as jest.Mock).mockReturnValue("/forecast");
    const { container } = render(
      <GuestHomeFooterGate>
        <footer data-testid="site-footer" />
      </GuestHomeFooterGate>,
    );
    expect(container.firstElementChild).toBe(screen.getByTestId("site-footer"));
  });
});

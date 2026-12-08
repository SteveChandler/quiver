import { render, screen } from "@testing-library/react";
import { usePathname } from "next/navigation";

import { GuestHomeFooterGate } from "@/components/landing-page/v2/guest-home-footer-gate";

jest.mock("next/navigation", () => ({ usePathname: jest.fn() }));

function renderGate(): void {
  render(
    <GuestHomeFooterGate>
      <footer data-testid="site-footer" />
    </GuestHomeFooterGate>,
  );
}

describe("GuestHomeFooterGate", () => {
  it.each(["/", "/index"])("shows the footer on %s in the guest-only wrapper", (pathname) => {
    (usePathname as jest.Mock).mockReturnValue(pathname);
    renderGate();
    expect(screen.getByTestId("site-footer").parentElement).toHaveClass("guest-home-footer");
  });

  it("leaves other pages unchanged", () => {
    (usePathname as jest.Mock).mockReturnValue("/forecast");
    const { container } = render(
      <GuestHomeFooterGate>
        <footer data-testid="site-footer" />
      </GuestHomeFooterGate>,
    );
    expect(container.firstElementChild).toBe(screen.getByTestId("site-footer"));
  });
});

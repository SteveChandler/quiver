import { render, screen } from "@testing-library/react";
import Link from "next/link";

import { FoundingOfferSurface } from "@/components/pricing/founding-offer-surface";

jest.mock("@/components/pricing/founding-access-cta", () => ({
  FoundingAccessCta: () => (
    <div data-testid="founding-access-cta">Get the Android beta</div>
  ),
}));

jest.mock("@/components/pricing/android-waitlist-cta", () => ({
  AndroidWaitlistCta: ({
    source,
    surface,
    placement,
    publicPlayHandoff,
  }: {
    source: string;
    surface: string;
    placement: string;
    publicPlayHandoff?: boolean;
  }) => (
    <Link
      href="/app/handoff"
      data-testid="android-cta"
      data-source={source}
      data-surface={surface}
      data-placement={placement}
      data-public-play={String(Boolean(publicPlayHandoff))}
    >
      Android store button
    </Link>
  ),
}));

jest.mock("@/components/pricing/revenuecat-web-checkout-cta", () => ({
  RevenueCatWebCheckoutCta: () => null,
}));

const BLOCKED_PUBLIC_COPY = [
  /monthly/i,
  /annual/i,
  /checkout/i,
  /buy now/i,
  /pricing/i,
  /plan details/i,
  /web plan/i,
  /\$\d+/,
] as const;

describe("FoundingOfferSurface", () => {
  it("renders the App Store trial page", () => {
    const { container } = render(<FoundingOfferSurface />);

    expect(
      screen.getByRole("heading", {
        name: /get quiver/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/14 days free/i).length).toBeGreaterThan(0);
    expect(
      screen.getByText(/app store or google play shows the current plan/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/start with 14 days free, on iphone and android/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/beta open|closed testing/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/android is coming soon|coming soon/i),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/get the android beta/i)).toBeInTheDocument();
    expect(screen.queryByText(/android waitlist/i)).not.toBeInTheDocument();
    const appStoreLinks = screen.getAllByRole("link", { name: /open app store/i });
    expect(appStoreLinks).toHaveLength(2);
    appStoreLinks.forEach((link) => {
      expect(link).toHaveAttribute(
        "href",
        expect.stringContaining("https://go.quiversurf.app/app/handoff"),
      );
      expect(link).toHaveClass("focus-visible:ring-2");
    });
    expect(screen.getByText("iPhone")).toBeInTheDocument();
    expect(screen.getAllByText("Available")).toHaveLength(2);
    expect(screen.queryByText(/app store live/i)).not.toBeInTheDocument();
    const trialCard = screen
      .getByRole("heading", {
        name: /get surf essentials that keep learning from your sessions/i,
      })
      .closest("section");
    if (!trialCard) {
      throw new Error("Expected the plans trial card section");
    }
    expect(trialCard).toHaveClass("torn", "torn-tb");
    expect(trialCard).not.toHaveClass("rot-neg");
    expect(screen.getByTestId("founding-access-cta")).toBeInTheDocument();

    const pageText = container.textContent ?? "";
    expect(pageText).not.toMatch(/release gate/i);
    expect(pageText).not.toMatch(/plans open|plans are not open|lifetime pro/i);
    for (const blockedCopy of BLOCKED_PUBLIC_COPY) {
      expect(pageText).not.toMatch(blockedCopy);
    }
  });

  it("puts a public Android store button in the hero beside the App Store button", () => {
    render(<FoundingOfferSurface />);

    const androidCta = screen.getByTestId("android-cta");
    expect(androidCta).toHaveAttribute("data-source", "plans-android-waitlist");
    expect(androidCta).toHaveAttribute("data-surface", "plans-page");
    expect(androidCta).toHaveAttribute("data-placement", "hero_secondary");
    expect(androidCta).toHaveAttribute("data-public-play", "true");
  });

  it("shows Pro benefits in the AllTrails-style membership layout", () => {
    render(<FoundingOfferSurface />);

    expect(screen.getByText(/pro membership includes/i)).toBeInTheDocument();
    expect(screen.getByText("Personal forecasting")).toBeInTheDocument();
    expect(screen.getByText("Best spot + paddle window")).toBeInTheDocument();
    expect(screen.getByText("Board-aware picks")).toBeInTheDocument();
    expect(screen.getByText("Similarity alerts")).toBeInTheDocument();
    expect(screen.getByText("Unlimited favorites")).toBeInTheDocument();
    expect(screen.getByText("Offline session saving")).toBeInTheDocument();
    expect(screen.getAllByTestId("plans-pro-feature")).toHaveLength(6);
    expect(screen.queryByText("Offline maps")).not.toBeInTheDocument();
    expect(screen.getByText(/today:/i)).toBeInTheDocument();
    expect(
      screen.getByText(/start your 14-day free trial in the app store or on google play/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/apple-managed/i)).not.toBeInTheDocument();
    expect(screen.getByText(/day 12:/i)).toBeInTheDocument();
    expect(screen.getByText(/day 14:/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/forecast, check, log, adjust/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/the model uses that feedback to make the next call/i),
    ).not.toBeInTheDocument();
  });

  it("uses a section landmark inside the global main shell", () => {
    const { container } = render(<FoundingOfferSurface />);

    expect(container.querySelector("main")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("founding-offer-zine-surface").querySelector("section"),
    ).toBeInTheDocument();
  });

  it("uses brand stickers and zine scraps with barrel-wave imagery", () => {
    const { container } = render(<FoundingOfferSurface />);

    expect(
      screen.getByTestId("founding-offer-zine-surface"),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId("plans-pro-feature")).toHaveLength(6);
    expect(
      screen.getByRole("img", {
        name: /surfer inside a barrel near Santa Cruz/i,
      }),
    ).toHaveAttribute("src", expect.stringContaining("santa-cruz-barrel"));
    expect(
      screen.getByRole("link", { name: /Brocken Inaglory and Kallerna/i }),
    ).toHaveAttribute("href", expect.stringContaining("California_surfer_inside_wave.jpg"));
    expect(screen.getByRole("link", { name: "CC BY-SA 3.0" })).toHaveAttribute(
      "href", "https://creativecommons.org/licenses/by-sa/3.0/",
    );

    for (const sticker of [
      "halftone-circle",
      "breaking-wave",
      "cream-torn-strip",
      "gold-tape",
      "teal-tape",
      "navy-lightning",
    ]) {
      expect(
        container.querySelector(`[data-zine-sticker="${sticker}"]`),
      ).not.toBeNull();
    }
  });
});

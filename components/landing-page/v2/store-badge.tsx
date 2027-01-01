import type { ReactElement } from "react";
import Image from "next/image";

import { NativeAppFunnelCta } from "@/components/app-store/native-app-funnel-cta";
import { IosAppStoreCta } from "@/components/app-store/ios-app-store-cta";
import { SendToPhoneCta } from "@/components/app-store/send-to-phone-cta";
import { AndroidWaitlistCta } from "@/components/pricing/android-waitlist-cta";
import type { FirstTouchPlatform } from "@/lib/analytics/web-context";
import { cn } from "@/lib/utils";

const LANDING_V2_VARIANT = "landing_v2";

type Store = "app_store" | "google_play";

/*
 * The official artwork, as Apple and Google publish it (downloaded
 * 2026-12-04). Their rules: do not redraw, recolour or crop into the badge.
 * Both render 44 px high; the widths keep each file's own ratio.
 */
const BADGES: Record<Store, { src: string; alt: string; width: number; height: number }> = {
  app_store: {
    src: "/images/store-badges/app-store-badge.svg",
    alt: "Download on the App Store",
    width: 132,
    height: 44,
  },
  google_play: {
    src: "/images/store-badges/google-play-badge.png",
    alt: "Get it on Google Play",
    width: 148,
    height: 44,
  },
};

/** Apple asks for a credit line on a site that shows its badge; Google's line sits with it. */
export const STORE_TRADEMARK_CREDIT =
  "App Store and the Apple logo are trademarks of Apple Inc. Google Play and the Google Play logo are trademarks of Google LLC.";

const STORE_BADGE_CLASS =
  "inline-flex h-11 items-center rounded-[8px] no-underline transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#F78E42]";

/** The badge face. Passed as children into the tracked CTA links. */
function StoreBadge({ store }: { store: Store }): ReactElement {
  const badge = BADGES[store];
  return (
    <Image
      src={badge.src}
      alt={badge.alt}
      width={badge.width}
      height={badge.height}
      // Tiny files, and the optimizer does not take SVG.
      unoptimized
      className="h-11 w-auto"
      data-store-badge={store}
    />
  );
}

// SendToPhoneCta is a zine card; this trims it to the QR square only. The
// "Open App Store anyway" text column is hidden because both badges sit
// beside it.
const QR_ONLY_CLASS =
  "shrink-0 rounded-[10px] border-0 bg-[#FFFFFF] p-1.5 text-[#11100D] shadow-none ring-1 ring-[#11100D]/15 [&>div]:block [&>div>div:first-child]:m-0 [&>div>div:first-child]:rounded-none [&>div>div:first-child]:border-0 [&>div>div:first-child]:bg-[#FFFFFF] [&>div>div:first-child]:p-0 [&>div>div:first-child]:shadow-none [&>div>div:last-child]:hidden [&_svg]:h-[92px] [&_svg]:w-[92px] [&>div>div:first-child>div]:size-[92px]";

const HERO_QR_CLASS = cn(
  QR_ONLY_CLASS,
  "[&_svg]:h-[56px] [&_svg]:w-[56px] [&>div>div:first-child>div]:size-[56px]",
);

/**
 * Desktop hero QR. The static HTML renders as desktop before the platform is
 * known, so the breakpoint keeps it off a phone's first paint.
 */
export function LandingHeroQr({ className }: { className?: string }): ReactElement {
  return (
    <div
      className={cn("hidden items-center gap-3 text-left md:flex", className)}
      data-testid="landing-v2-hero-qr"
    >
      <SendToPhoneCta
        source="landing_hero"
        surface="landing"
        placement="hero"
        variant={LANDING_V2_VARIANT}
        showEmailForm={false}
        className={HERO_QR_CLASS}
      />
      <div className="text-sm leading-[1.4] text-white [text-shadow:0_2px_18px_rgba(13,16,32,.55)]">
        <p className="font-bold">Scan to get the app.</p>
        <p>iPhone and Android.</p>
      </div>
    </div>
  );
}

interface LandingStoreButtonsProps {
  platform: FirstTouchPlatform;
  source: string;
  surface: string;
  placement: string;
  className?: string;
}

/**
 * Phone: one badge for that phone, through the shared device-aware CTA.
 * Desktop: the QR handoff and both badges.
 */
export function LandingStoreButtons({
  platform,
  source,
  surface,
  placement,
  className,
}: LandingStoreButtonsProps): ReactElement {
  if (platform !== "desktop") {
    return (
      <NativeAppFunnelCta
        platform={platform}
        source={source}
        surface={surface}
        placement={placement}
        variant={LANDING_V2_VARIANT}
        className={cn(STORE_BADGE_CLASS, className)}
        iosLabel={<StoreBadge store="app_store" />}
        androidLabel={<StoreBadge store="google_play" />}
      />
    );
  }

  return (
    <div
      className={cn("flex flex-wrap items-center gap-3.5", className)}
      data-testid="landing-v2-store-desktop"
    >
      <SendToPhoneCta
        source={source}
        surface={surface}
        placement={placement}
        variant={LANDING_V2_VARIANT}
        showEmailForm={false}
        className={QR_ONLY_CLASS}
      />
      {/* Both vendors ask for clear space of a quarter of the badge height: 11 px here. */}
      <div className="grid gap-3">
        <IosAppStoreCta
          source={source}
          surface={surface}
          placement={placement}
          className={STORE_BADGE_CLASS}
        >
          <StoreBadge store="app_store" />
        </IosAppStoreCta>
        <AndroidWaitlistCta
          source={source}
          surface={surface}
          placement={placement}
          className={STORE_BADGE_CLASS}
          publicPlayHandoff
        >
          <StoreBadge store="google_play" />
        </AndroidWaitlistCta>
      </div>
    </div>
  );
}

/*
 * Apple allows one App Store badge per layout, so later slots use text. The
 * face is the nav's orange pill (v2 primary), at 44 px for touch, with the
 * badges' orange focus ring.
 */
const STORE_TEXT_BUTTON_CLASS =
  "inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-full bg-[#F78E42] px-[18px] py-2 text-[14.5px] font-bold text-[#11100D] no-underline transition hover:bg-[#FDB84B] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#F78E42]";

/**
 * The same tracked links and analytics values as LandingStoreButtons, with
 * text in place of the badge art. Desktop: two text links, no QR.
 */
export function LandingStoreTextButtons({
  platform,
  source,
  surface,
  placement,
  className,
}: LandingStoreButtonsProps): ReactElement {
  if (platform !== "desktop") {
    return (
      <NativeAppFunnelCta
        platform={platform}
        source={source}
        surface={surface}
        placement={placement}
        variant={LANDING_V2_VARIANT}
        className={cn(STORE_TEXT_BUTTON_CLASS, className)}
        iosLabel="Get the app"
        androidLabel="Get the app"
      />
    );
  }

  return (
    <div
      className={cn("flex flex-wrap items-center gap-3", className)}
      data-testid="landing-v2-store-text-desktop"
    >
      <IosAppStoreCta
        source={source}
        surface={surface}
        placement={placement}
        className={STORE_TEXT_BUTTON_CLASS}
      >
        App Store
      </IosAppStoreCta>
      <AndroidWaitlistCta
        source={source}
        surface={surface}
        placement={placement}
        className={STORE_TEXT_BUTTON_CLASS}
        publicPlayHandoff
      >
        Google Play
      </AndroidWaitlistCta>
    </div>
  );
}

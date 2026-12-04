"use client";

import { useEffect, useRef, useState, type ReactElement } from "react";
import Image from "next/image";
import Link from "next/link";
import { Menu, X } from "lucide-react";

import { UnifiedAuthModal } from "@/components/auth/unified-auth-modal";
import { NavbarNativeCta } from "@/components/landing-page/navbar";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { track } from "@/lib/analytics";
import { trackAuthModalOpened } from "@/lib/analytics/auth-events";
import { trackSigninCtaClick } from "@/lib/analytics/signup-conversion-tracking";
import type { FirstTouchPlatform } from "@/lib/analytics/web-context";

export const LANDING_NAV_LINKS = [
  { key: "forecasts", label: "Forecasts", href: "/forecast" },
  { key: "map", label: "Map", href: "/map" },
  { key: "tides", label: "Tides", href: "/tides" },
  { key: "cams", label: "Cams", href: "/cams" },
] as const;

type NavLinkKey = (typeof LANDING_NAV_LINKS)[number]["key"];

function trackNavClick(link: NavLinkKey, device: FirstTouchPlatform): void {
  // PostHog only: listed in EXTERNAL_ANALYTICS_ONLY_EVENTS, never user_events.
  track("landing_nav_click", { link, device });
}

const PILL_CLASS =
  "inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-full bg-[#F78E42] px-[18px] py-2 text-[14.5px] font-bold text-[#11100D] transition hover:bg-[#FDB84B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#11100D] focus-visible:ring-offset-2";

export function LandingNav({
  platform,
  autoOpenLogin = false,
}: {
  platform: FirstTouchPlatform;
  autoOpenLogin?: boolean;
}): ReactElement {
  const [mounted, setMounted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const hasAutoOpened = useRef(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Same once-per-mount auto-open as the zine Navbar.
  useEffect(() => {
    if (!autoOpenLogin || !mounted || hasAutoOpened.current) return;
    hasAutoOpened.current = true;
    setAuthModalOpen(true);
    trackAuthModalOpened({ mode: "login", source: "returning-user-auto" });
  }, [autoOpenLogin, mounted]);

  function openLogin(source: "landing-navbar" | "landing-navbar-mobile"): void {
    trackSigninCtaClick({ source, cta_type: "nav_button" });
    setMenuOpen(false);
    setAuthModalOpen(true);
  }

  return (
    <nav className="relative z-50 w-full bg-[#FFFFFF] text-[#11100D]" data-testid="landing-v2-nav">
      <div className="mx-auto flex max-w-7xl items-center gap-[22px] px-5 py-3.5 md:px-9 md:py-4">
        <Link
          href="/"
          className="flex items-center gap-[9px] font-heading text-[19px] font-bold tracking-[-0.01em] text-[#11100D]"
        >
          <Image
            src="/quiver-app-icon.png"
            alt=""
            width={30}
            height={30}
            priority
            className="h-[30px] w-[30px] rounded-lg"
          />
          Quiver
        </Link>

        <div className="hidden gap-[22px] text-[14.5px] font-medium md:flex">
          {LANDING_NAV_LINKS.map((link) => (
            <Link
              key={link.key}
              href={link.href}
              className="text-[#11100D] hover:text-[#AA4918]"
              onClick={() => trackNavClick(link.key, platform)}
            >
              {link.label}
            </Link>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-4 text-[14.5px] font-medium">
          <button
            type="button"
            className="hidden text-[#11100D] hover:text-[#AA4918] md:inline focus-ring"
            onClick={() => openLogin("landing-navbar")}
          >
            Log in
          </button>
          <NavbarNativeCta
            platform={platform}
            placement={platform === "desktop" ? "navbar_primary" : "navbar_mobile_primary"}
            className={PILL_CLASS}
          />
          <div className="md:hidden" suppressHydrationWarning>
            {mounted ? (
              <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
                <SheetTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[#11100D] hover:bg-[#11100D]/5"
                    aria-label={menuOpen ? "Close menu" : "Open menu"}
                    data-testid="mobile-menu-button"
                  >
                    {menuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
                  </button>
                </SheetTrigger>
                <SheetContent side="right" className="flex w-72 flex-col bg-[#FFFFFF] p-0 text-[#11100D]">
                  <SheetTitle className="sr-only">Navigation</SheetTitle>
                  <SheetDescription className="sr-only">
                    Forecasts, the map, tides, cams, or log in.
                  </SheetDescription>
                  <div className="mt-12 flex flex-col px-6">
                    {LANDING_NAV_LINKS.map((link) => (
                      <Link
                        key={link.key}
                        href={link.href}
                        className="border-b border-[#11100D]/10 py-3.5 text-lg font-medium text-[#11100D]"
                        onClick={() => {
                          trackNavClick(link.key, platform);
                          setMenuOpen(false);
                        }}
                      >
                        {link.label}
                      </Link>
                    ))}
                    <button
                      type="button"
                      className="py-3.5 text-left text-lg font-medium text-[#11100D]"
                      data-testid="mobile-nav-login"
                      onClick={() => openLogin("landing-navbar-mobile")}
                    >
                      Log in
                    </button>
                  </div>
                </SheetContent>
              </Sheet>
            ) : (
              <button
                type="button"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[#11100D]"
                aria-label="Open menu"
                data-testid="mobile-menu-button"
              >
                <Menu className="h-6 w-6" />
              </button>
            )}
          </div>
        </div>
      </div>

      <UnifiedAuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        mode="login"
        source="landing-navbar"
        returnTo="/"
      />
    </nav>
  );
}

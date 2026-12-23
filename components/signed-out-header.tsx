"use client";

import { useEffect, useState, type CSSProperties, type ReactElement } from "react";
import Image from "next/image";
import Link from "next/link";
import { Loader2, Menu } from "lucide-react";

import { UnifiedAuthModal } from "@/components/auth/unified-auth-modal";
import { NavbarNativeCta } from "@/components/landing-page/navbar";
import { LANDING_NAV_LINKS, trackNavClick, type NavLinkKey } from "@/components/landing-page/v2/landing-nav";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { trackSigninCtaClick, trackSignupCtaClick } from "@/lib/analytics/signup-conversion-tracking";
import { getFirstTouchPlatform, type FirstTouchPlatform } from "@/lib/analytics/web-context";
import { cn } from "@/lib/utils";

interface SignedOutHeaderProps {
  pathname: string;
  /** True until auth resolves: the actions wait, so a signed-in surfer never sees them. */
  authPending: boolean;
  /** Hides "Get the app" where the page owns the next step (/redeem). */
  hideAppCta?: boolean;
}

// Every route a link owns; the cam region pages live under /surf-cams.
const NAV_LINK_PREFIXES: Record<NavLinkKey, string[]> = {
  forecasts: ["/forecast"],
  map: ["/map"],
  tides: ["/tides", "/tide"],
  cams: ["/cams", "/surf-cams"],
};

function isSignedOutNavLinkActive(key: NavLinkKey, pathname: string): boolean {
  return NAV_LINK_PREFIXES[key].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

const APP_PILL_CLASS =
  "inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-full bg-[#F78E42] px-4 font-heading text-[15px] font-bold text-[#11100D] transition-colors hover:bg-[#FDB84B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5EEDC] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D1020] sm:px-5";
const LINK_FOCUS =
  "rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F78E42] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D1020]";

const safeAreaStyles: CSSProperties & { "--app-safe-area-top": string } = {
  "--app-safe-area-top": "env(safe-area-inset-top, 0px)",
};

/** The signed-out header on every page but the guest home: the home v2 nav on Deepest Twilight chrome. */
export function SignedOutHeader({ pathname, authPending, hideAppCta = false }: SignedOutHeaderProps): ReactElement {
  const [platform, setPlatform] = useState<FirstTouchPlatform>("desktop");
  const [menuOpen, setMenuOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup" | null>(null);

  useEffect(() => {
    setPlatform(getFirstTouchPlatform());
  }, []);

  function openLogin(source: "app-header" | "app-header-mobile"): void {
    trackSigninCtaClick({ source });
    setMenuOpen(false);
    setAuthMode("login");
  }

  function openSignup(source: "app-header" | "app-header-mobile"): void {
    trackSignupCtaClick({ source });
    setMenuOpen(false);
    setAuthMode("signup");
  }

  return (
    <header
      className="sticky top-0 z-50 w-full border-b border-[#404C92] bg-[#0D1020] pb-3 pt-[calc(var(--app-safe-area-top)+0.75rem)] text-[#F5EEDC] md:pb-3.5 md:pt-[calc(var(--app-safe-area-top)+0.875rem)]"
      style={safeAreaStyles}
      data-testid="signed-out-header"
    >
      {/* Reserves the 44px of the actions while auth is pending, so the page below does not move when they appear. */}
      <div
        className={cn(
          "flex w-full items-center gap-4 px-4 md:gap-8 md:px-8",
          hideAppCta ? "md:min-h-11" : "min-h-11",
        )}
        data-testid="signed-out-header-row"
      >
        {/* Signed-out links render on every public page; no prefetch, as crawlers fetch most of them. */}
        <Link href="/" prefetch={false} className={cn("flex shrink-0 items-center gap-2.5 text-[#F5EEDC]", LINK_FOCUS)}>
          <Image src="/quiver-app-icon-128.png" alt="" width={32} height={32} className="h-8 w-8 rounded-lg" aria-hidden="true" />
          <span className="font-heading text-xl font-bold">Quiver</span>
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-7 text-[15px] font-medium md:flex">
          {LANDING_NAV_LINKS.map((link) => {
            const active = isSignedOutNavLinkActive(link.key, pathname);
            return (
              <Link
                key={link.key}
                href={link.href}
                prefetch={false}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "transition-colors",
                  LINK_FOCUS,
                  active ? "text-[#F78E42]" : "text-[#F5EEDC] hover:text-[#F78E42]",
                )}
                onClick={() => trackNavClick(link.key, platform, "app_header")}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-3 md:gap-5">
          {authPending ? (
            <Loader2 className="h-5 w-5 animate-spin text-[#F5EEDC]" aria-label="Loading" />
          ) : (
            <>
              <button
                type="button"
                className={cn("text-[15px] font-medium text-[#F5EEDC] transition-colors hover:text-[#F78E42]", LINK_FOCUS)}
                onClick={() => openLogin("app-header")}
              >
                Log in
              </button>
              {/* Phones get Sign up in the menu; the bar has no room for three actions. */}
              <button
                type="button"
                className={cn(
                  LINK_FOCUS,
                  "hidden min-h-11 items-center justify-center whitespace-nowrap rounded-full border-2 border-[#F5EEDC] px-5 font-heading text-[15px] font-bold text-[#F5EEDC] transition-colors hover:border-[#F78E42] hover:text-[#F78E42] md:inline-flex",
                )}
                onClick={() => openSignup("app-header")}
              >
                Sign up
              </button>
              {hideAppCta ? null : (
                <NavbarNativeCta
                  platform={platform}
                  placement={platform === "desktop" ? "navbar_primary" : "navbar_mobile_primary"}
                  className={APP_PILL_CLASS}
                  source="app-header"
                  surface="app-header"
                />
              )}
            </>
          )}

          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger asChild>
              <button
                type="button"
                className={cn("inline-flex h-10 w-10 items-center justify-center text-[#F5EEDC] md:hidden", LINK_FOCUS)}
                aria-label="Open navigation menu"
                aria-expanded={menuOpen}
                data-testid="mobile-menu-button"
              >
                <Menu className="h-6 w-6" />
              </button>
            </SheetTrigger>
            <SheetContent side="right" className="flex w-72 flex-col border-l border-[#404C92] bg-[#0D1020] text-[#F5EEDC]">
              <SheetHeader className="pb-0">
                <SheetTitle className="text-[#F5EEDC]">Menu</SheetTitle>
              </SheetHeader>
              <nav aria-label="Main" className="mt-4 flex flex-col">
                {LANDING_NAV_LINKS.map((link) => {
                  const active = isSignedOutNavLinkActive(link.key, pathname);
                  return (
                    <Link
                      key={link.key}
                      href={link.href}
                      prefetch={false}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "border-b border-[#404C92] py-3.5 text-lg font-medium",
                        active ? "text-[#F78E42]" : "text-[#F5EEDC]",
                      )}
                      onClick={() => {
                        trackNavClick(link.key, platform, "app_header");
                        setMenuOpen(false);
                      }}
                      data-testid={`mobile-nav-${link.key}`}
                    >
                      {link.label}
                    </Link>
                  );
                })}
                <button
                  type="button"
                  className="py-3.5 text-left text-lg font-medium text-[#F5EEDC]"
                  onClick={() => openLogin("app-header-mobile")}
                  data-testid="mobile-nav-login"
                >
                  Log in
                </button>
                <button
                  type="button"
                  className="border-t border-[#404C92] py-3.5 text-left text-lg font-bold text-[#F78E42]"
                  onClick={() => openSignup("app-header-mobile")}
                  data-testid="mobile-nav-signup"
                >
                  Sign up
                </button>
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>

      <UnifiedAuthModal
        isOpen={authMode !== null}
        onClose={() => setAuthMode(null)}
        mode={authMode ?? "login"}
        source="app-header"
        returnTo={pathname}
      />
    </header>
  );
}

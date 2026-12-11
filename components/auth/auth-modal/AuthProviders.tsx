"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  paperLink,
  paperPill,
  paperPillInk,
  paperPillOrange,
  paperPillPending,
  paperPillPlain,
} from "./paper-styles";

/**
 * Provider selection view
 *
 * Uses passive consent for Terms of Service in signup mode — the buttons are
 * always enabled and consent is communicated via text below the buttons,
 * reducing friction at the critical conversion moment.
 */
export type OAuthProvider = "google" | "apple";

interface AuthProvidersProps {
  mode: "login" | "signup" | "auto";
  enableOAuth: boolean;
  enablePassword: boolean;
  enableMagicLink: boolean;
  loading: boolean;
  /** The provider whose sign-in is opening; that button shows "Opening …". */
  pendingProvider?: OAuthProvider | null;
  /** Optional Apple Sign-In handler. When provided, an Apple button is shown after Google. */
  onAppleClick?: () => void;
  onGoogleClick: () => void;
  onEmailPasswordClick: () => void;
  onMagicLinkClick: () => void;
}

function AppleMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
    </svg>
  );
}

export function AuthProviders({
  mode,
  enableOAuth,
  enablePassword,
  enableMagicLink,
  loading,
  pendingProvider = null,
  onAppleClick,
  onGoogleClick,
  onEmailPasswordClick,
  onMagicLinkClick,
}: AuthProvidersProps) {
  const googlePending = loading && pendingProvider === "google";
  const applePending = loading && pendingProvider === "apple";

  return (
    <div className="flex flex-col gap-3">
      {enableOAuth && (
        <Button
          onClick={onGoogleClick}
          className={cn(paperPill, googlePending ? paperPillPending : paperPillOrange)}
          disabled={loading}
          aria-busy={googlePending || undefined}
        >
          {googlePending ? "Opening Google…" : "Continue with Google"}
        </Button>
      )}

      {enableOAuth && onAppleClick && (
        <Button
          onClick={onAppleClick}
          className={cn(paperPill, applePending ? paperPillPending : paperPillInk)}
          disabled={loading}
          aria-busy={applePending || undefined}
        >
          {applePending ? (
            "Opening Apple…"
          ) : (
            <>
              <AppleMark />
              Continue with Apple
            </>
          )}
        </Button>
      )}

      {enablePassword && (
        <Button
          onClick={onEmailPasswordClick}
          className={cn(paperPill, paperPillPlain)}
          disabled={loading}
        >
          Continue with email
        </Button>
      )}

      {enableMagicLink && mode === "login" && (
        <Button
          onClick={onMagicLinkClick}
          className={cn(paperPill, paperPillPlain)}
          disabled={loading}
        >
          Continue with email link
        </Button>
      )}

      {/* Passive consent notice — shown below the buttons in signup mode */}
      {enableOAuth && mode === "signup" && (
        <p className="mt-0.5 text-center text-[13px] text-ink">
          By signing up, you agree to the{" "}
          <a
            href="/terms"
            target="_blank"
            rel="noopener noreferrer"
            className={paperLink}
          >
            Terms
          </a>{" "}
          and{" "}
          <a
            href="/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className={paperLink}
          >
            Privacy Policy
          </a>
          .
        </p>
      )}
    </div>
  );
}

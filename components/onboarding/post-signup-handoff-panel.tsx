"use client";

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type MouseEvent,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";

import { SendToPhoneCta } from "@/components/app-store/send-to-phone-cta";
import { AndroidWaitlistCta } from "@/components/pricing/android-waitlist-cta";
import { createClientAppHandoffLink } from "@/lib/analytics/app-handoff-link";
import { trackAppHandoffView } from "@/lib/analytics/app-handoff-tracking";
import { trackIosAppCtaClick } from "@/lib/analytics/ios-app-cta-tracking";
import {
  closeInstallAskClaim,
  openInstallAskClaim,
} from "@/lib/app-store/install-ask-claim";
import {
  POST_SIGNUP_HANDOFF_BODY,
  POST_SIGNUP_HANDOFF_IOS_CTA,
  POST_SIGNUP_HANDOFF_PLACEMENT,
  POST_SIGNUP_HANDOFF_SOURCE,
  POST_SIGNUP_HANDOFF_SURFACE,
  POST_SIGNUP_HANDOFF_TARGET,
  buildPostSignupHandoffHeadline,
  type PostSignupHandoffPlatform,
} from "@/lib/app-store/post-signup-handoff";
import { buildAppHandoffUrl } from "@/lib/constants/app-handoff";
import { ANDROID_WAITLIST_CTA } from "@/lib/constants/android-waitlist";
import { isAndroidPlayHandoffEnabled } from "@/lib/flags/android-play-handoff";
import { cn } from "@/lib/utils";

export type PostSignupHandoffCloseMethod = "not_now" | "escape" | "cta";

type ShownPlatform = Exclude<PostSignupHandoffPlatform, "none">;

interface PostSignupHandoffPanelProps {
  platform: ShownPlatform;
  beachName: string | null;
  /** Today's labels from the payoff step, already filtered to ones with a number. */
  chips: string[];
  onClose: (method: PostSignupHandoffCloseMethod) => void;
}

const HEADING_ID = "post-signup-handoff-heading";
const ANALYTICS_PLATFORM = { iphone: "ios", android: "android", desktop: "desktop" } as const;
const EYEBROW: Record<ShownPlatform, string> = {
  iphone: "Quiver for iPhone · free",
  android: "Quiver for Android · beta",
  desktop: "Quiver for iPhone and Android · free",
};
const STORE_LINE: Record<ShownPlatform, string | null> = {
  iphone: "Free on the App Store",
  android: "Google Play beta · free",
  desktop: null,
};

const CTA_CLASSES =
  "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full border-2 border-[#11100D] bg-[#F78E42] px-6 py-3 font-sans text-sm font-bold uppercase tracking-[0.12em] text-[#11100D] shadow-[3px_4px_0_#11100D] transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#11100D]";

function PhoneShot({ platform }: { platform: ShownPlatform }): ReactElement {
  const android = platform === "android";
  return (
    <div className="relative flex h-[250px] justify-center overflow-hidden bg-[#252D6B] pt-6 md:h-full md:min-h-[360px] md:pt-10">
      <span
        aria-hidden="true"
        className="absolute left-[calc(50%-110px)] top-5 z-10 h-5 w-[74px] -rotate-[14deg] bg-[#F78E42]/90"
      />
      <div
        className={cn(
          "relative h-fit w-[168px] -rotate-[4deg] overflow-hidden border-4 border-[#11100D] bg-[#262E70] pt-6 shadow-[8px_10px_0_rgba(17,16,13,0.35)] md:w-[178px]",
          android ? "rounded-[16px]" : "rounded-[26px]",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "absolute left-1/2 top-2 -translate-x-1/2 bg-[#11100D]",
            android ? "size-2.5 rounded-full" : "h-3 w-11 rounded-lg",
          )}
        />
        <Image
          src="/images/app-screenshots/native-features/alerts-handoff-420.webp"
          alt="The Alerts screen in the Quiver app"
          width={420}
          height={854}
          sizes="178px"
          className="block h-auto w-full"
        />
      </div>
    </div>
  );
}

/**
 * The last onboarding step: offers the app once the home beach is saved.
 * A modal over the onboarding dialog, portalled to <body> so the dialog's
 * slide transform does not trap its fixed position.
 */
export function PostSignupHandoffPanel({
  platform,
  beachName,
  chips,
  onClose,
}: PostSignupHandoffPanelProps): ReactElement | null {
  const panelRef = useRef<HTMLDivElement>(null);
  const viewTracked = useRef(false);
  const headline = buildPostSignupHandoffHeadline(beachName);

  useEffect(() => {
    openInstallAskClaim();
    if (viewTracked.current) return () => closeInstallAskClaim();
    viewTracked.current = true;
    trackAppHandoffView({
      source: POST_SIGNUP_HANDOFF_SOURCE,
      surface: POST_SIGNUP_HANDOFF_SURFACE,
      placement: POST_SIGNUP_HANDOFF_PLACEMENT,
      platform: ANALYTICS_PLATFORM[platform],
      destination_type:
        platform === "android" && !isAndroidPlayHandoffEnabled()
          ? "android_beta_handoff"
          : "app_handoff",
    });
    return () => closeInstallAskClaim();
    // One view per panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      panelRef.current
        ?.querySelector<HTMLElement>("a[href], button:not([disabled])")
        ?.focus();
    }, 50);
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose("escape");
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const iosHref = useMemo(
    () =>
      buildAppHandoffUrl({
        source: POST_SIGNUP_HANDOFF_SOURCE,
        surface: POST_SIGNUP_HANDOFF_SURFACE,
        placement: POST_SIGNUP_HANDOFF_PLACEMENT,
        target: POST_SIGNUP_HANDOFF_TARGET,
      }),
    [],
  );

  const handleIosClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      const handoff = createClientAppHandoffLink({
        source: POST_SIGNUP_HANDOFF_SOURCE,
        surface: POST_SIGNUP_HANDOFF_SURFACE,
        placement: POST_SIGNUP_HANDOFF_PLACEMENT,
        target: POST_SIGNUP_HANDOFF_TARGET,
      });
      event.currentTarget.href = handoff.url;
      trackIosAppCtaClick({
        source: POST_SIGNUP_HANDOFF_SOURCE,
        surface: POST_SIGNUP_HANDOFF_SURFACE,
        placement: POST_SIGNUP_HANDOFF_PLACEMENT,
        cta_text: POST_SIGNUP_HANDOFF_IOS_CTA,
        destination_url: handoff.url,
        handoff_id: handoff.handoffId,
        link_kind: "handoff",
      });
      onClose("cta");
    },
    [onClose],
  );

  if (typeof document === "undefined") return null;

  const notNow = (
    <button
      type="button"
      onClick={() => onClose("not_now")}
      className={cn(
        "min-h-11 px-2 font-mono text-[11px] uppercase tracking-[0.14em] text-[#11100D]/75 underline decoration-[#F78E42] decoration-2 underline-offset-4 hover:text-[#11100D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#11100D]",
        platform === "desktop" ? "self-start" : "self-center",
      )}
      data-testid="post-signup-handoff-not-now"
    >
      Not now
    </button>
  );

  let action: ReactElement;
  if (platform === "iphone") {
    action = (
      <a
        href={iosHref}
        onClick={handleIosClick}
        target="_blank"
        rel="noopener"
        className={CTA_CLASSES}
        data-testid="post-signup-handoff-cta"
      >
        {POST_SIGNUP_HANDOFF_IOS_CTA}
      </a>
    );
  } else if (platform === "android") {
    action = (
      <AndroidWaitlistCta
        source={POST_SIGNUP_HANDOFF_SOURCE}
        surface={POST_SIGNUP_HANDOFF_SURFACE}
        placement={POST_SIGNUP_HANDOFF_PLACEMENT}
        className={CTA_CLASSES}
        onClickTrack={() => onClose("cta")}
        publicPlayHandoff
      >
        {ANDROID_WAITLIST_CTA}
      </AndroidWaitlistCta>
    );
  } else {
    action = (
      <SendToPhoneCta
        source={POST_SIGNUP_HANDOFF_SOURCE}
        surface={POST_SIGNUP_HANDOFF_SURFACE}
        placement={POST_SIGNUP_HANDOFF_PLACEMENT}
        target={POST_SIGNUP_HANDOFF_TARGET}
        className="border-0 bg-transparent p-0 shadow-none"
      />
    );
  }

  const playHandoff = platform === "android" && isAndroidPlayHandoffEnabled();
  // With the public Play handoff on, the Android copy must not say "beta".
  const eyebrow = playHandoff ? "Quiver for Android · free" : EYEBROW[platform];
  const storeLine = playHandoff ? "Google Play · free" : STORE_LINE[platform];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={HEADING_ID}
      data-testid="post-signup-handoff"
      data-platform={platform}
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-[#0B0D22]/70 px-4 py-6 sm:items-center"
    >
      <div
        ref={panelRef}
        className={cn(
          "relative w-full overflow-hidden rounded-[20px_8px_22px_10px] border-2 border-[#11100D] bg-[#F4EBD8] text-[#11100D] shadow-[6px_8px_0_#11100D]",
          platform === "desktop" ? "max-w-[58rem] md:grid md:grid-cols-[0.75fr_1.25fr]" : "max-w-sm",
        )}
      >
        <PhoneShot platform={platform} />
        <div className="relative flex flex-col gap-3 px-5 pb-5 pt-6 md:px-7 md:pt-7">
          <svg
            aria-hidden="true"
            viewBox="0 0 1000 16"
            preserveAspectRatio="none"
            className={cn("absolute inset-x-0 -top-3 h-4 w-full", platform === "desktop" && "md:hidden")}
          >
            <path
              d="M0,7 C40,3 70,10 110,6 C150,1 190,9 230,5 C270,2 310,9 350,4 C390,2 430,10 470,6 C510,2 550,9 600,5 C650,1 690,9 730,5 C770,2 820,10 860,5 C900,2 940,9 1000,5 L1000,16 L0,16 Z"
              fill="#F4EBD8"
            />
          </svg>
          <div className="flex items-center gap-2.5">
            <Image
              src="/quiver-app-icon-128.png"
              alt=""
              width={40}
              height={40}
              className="size-10 rounded-[10px] border-2 border-[#11100D]"
            />
            <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-[#AA4918]">
              {eyebrow}
            </span>
          </div>
          <h2
            id={HEADING_ID}
            className="text-balance font-[family-name:var(--font-zine-display)] text-[27px] font-bold uppercase leading-[0.98] md:text-[30px]"
          >
            {headline}
          </h2>
          {chips.length > 0 ? (
            <div className="flex items-center gap-2 font-mono text-xs" data-testid="post-signup-handoff-chips">
              {chips.map((chip) => (
                <span key={chip} className="rounded-[3px] bg-[#11100D] px-1.5 py-0.5 text-[#F4EBD8]">
                  {chip}
                </span>
              ))}
              <span>today</span>
            </div>
          ) : null}
          <p className="max-w-[40ch] font-sans text-sm leading-6 text-[#11100D]/75">
            {POST_SIGNUP_HANDOFF_BODY}
          </p>
          {action}
          {storeLine ? (
            <p className="-mt-1 text-center font-mono text-[10.5px] uppercase tracking-[0.12em] text-[#11100D]/70">
              {storeLine}
            </p>
          ) : null}
          {notNow}
        </div>
      </div>
    </div>,
    document.body,
  );
}

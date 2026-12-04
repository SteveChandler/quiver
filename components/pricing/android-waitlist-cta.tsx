"use client";

import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  type ReactElement,
  type ReactNode,
} from "react";

import { useAuth } from "@/context/auth-context";
import {
  trackAndroidWaitlistCtaClick,
  trackAndroidWaitlistCtaView,
} from "@/lib/analytics/android-waitlist-tracking";
import { ANDROID_WAITLIST_CTA } from "@/lib/constants/android-waitlist";
import { buildAppHandoffPath } from "@/lib/constants/app-handoff";
import { ANDROID_APP_CTA } from "@/lib/constants/app-store";
import { isAndroidPlayHandoffEnabled } from "@/lib/flags/android-play-handoff";
import { buildAndroidBetaHandoffPath } from "@/lib/install-attribution";
import { cn } from "@/lib/utils";

interface AndroidWaitlistCtaProps {
  source: string;
  surface: string;
  placement: string;
  className?: string;
  children?: ReactNode;
  onClickTrack?: () => void;
  /**
   * Public journeys only. With NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED on, the
   * link goes through /app, which sends Android visitors in every country to
   * Google Play. Invite, partner and tester CTAs leave this off.
   */
  publicPlayHandoff?: boolean;
}

export function AndroidWaitlistCta({
  source,
  surface,
  placement,
  className,
  children,
  onClickTrack,
  publicPlayHandoff = false,
}: AndroidWaitlistCtaProps): ReactElement {
  const { user, isLoading } = useAuth();
  const linkRef = useRef<HTMLAnchorElement>(null);
  const hasTrackedView = useRef(false);
  const viaAppHandoff = publicPlayHandoff && isAndroidPlayHandoffEnabled();
  const handoffPath = viaAppHandoff
    ? buildAppHandoffPath({ source, surface, placement })
    : buildAndroidBetaHandoffPath({
        source,
        surface,
        placement,
      });
  const handoffMetadata = useMemo(
    () =>
      ({
        destination_type: viaAppHandoff
          ? "app_handoff"
          : "android_beta_handoff",
        // Legacy value from the US-only rollout; kept so existing analytics
        // filters still match. /app now picks Google Play in every country.
        destination_status: viaAppHandoff
          ? "store_or_beta_by_country"
          : "guided_closed_test",
        destination_url: handoffPath,
      }) as const,
    [handoffPath, viaAppHandoff],
  );
  // Public visitors land on the Play listing, so the default label drops "beta".
  const label =
    viaAppHandoff &&
    (children === undefined || children === ANDROID_WAITLIST_CTA)
      ? ANDROID_APP_CTA
      : (children ?? ANDROID_WAITLIST_CTA);

  useEffect(() => {
    const link = linkRef.current;
    if (!link || hasTrackedView.current || isLoading) return;

    const trackView = (): void => {
      if (hasTrackedView.current) return;
      hasTrackedView.current = true;
      const shownText = link.textContent?.trim();
      trackAndroidWaitlistCtaView({
        source,
        surface,
        placement,
        auth_state: user ? "authenticated" : "anonymous",
        ...handoffMetadata,
        // Same words as the click event. Flag off keeps the tracker's default.
        ...(viaAppHandoff && shownText ? { cta_text: shownText } : {}),
      });
    };

    if (typeof IntersectionObserver === "undefined") {
      trackView();
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        trackView();
        observer.disconnect();
      },
      { threshold: 0.35 },
    );

    observer.observe(link);
    return () => observer.disconnect();
  }, [handoffMetadata, isLoading, placement, source, surface, user, viaAppHandoff]);

  function handleClick(): void {
    onClickTrack?.();
    // A label with an icon is not a string; report the words the visitor saw.
    const shownText =
      typeof label === "string"
        ? label
        : linkRef.current?.textContent?.trim() || undefined;
    trackAndroidWaitlistCtaClick({
      source,
      surface,
      placement,
      auth_state: user ? "authenticated" : "anonymous",
      ...handoffMetadata,
      // Flag off keeps the tracker's default cta_text byte-for-byte.
      ...(viaAppHandoff && shownText ? { cta_text: shownText } : {}),
      profile_flag_requested: false,
    });
  }

  if (viaAppHandoff) {
    // A full navigation: /app logs the open on render, and a prefetch or a
    // soft RSC fetch would count or classify that open wrongly.
    return (
      <a
        ref={linkRef}
        href={handoffPath}
        className={cn(className)}
        onClick={handleClick}
        data-testid="android-waitlist-cta"
      >
        {label}
      </a>
    );
  }

  return (
    <Link
      ref={linkRef}
      href={handoffPath}
      className={cn(className)}
      onClick={handleClick}
      data-testid="android-waitlist-cta"
    >
      {label}
    </Link>
  );
}

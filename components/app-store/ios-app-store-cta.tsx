"use client";

import {
  useEffect,
  useRef,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";

import {
  trackIosAppCtaClick,
  trackIosAppCtaView,
} from "@/lib/analytics/ios-app-cta-tracking";
import {
  IOS_APP_STORE_CTA,
} from "@/lib/constants/app-store";
import { createClientAppHandoffLink } from "@/lib/analytics/app-handoff-link";
import {
  buildBeachAppLandingPath,
  createBeachAppLandingLink,
  type BeachAppHandoffTarget,
} from "@/lib/app-store/beach-app-handoff";
import { buildAppHandoffUrl } from "@/lib/constants/app-handoff";

interface IosAppStoreCtaProps {
  source: string;
  surface: string;
  placement: string;
  className?: string;
  children?: ReactNode;
  /**
   * Set only by an ask about one beach. The tap opens that beach's landing,
   * which then offers Open in Quiver or the App Store.
   */
  beachHandoff?: BeachAppHandoffTarget | null;
}

export function IosAppStoreCta({
  source,
  surface,
  placement,
  className,
  children,
  beachHandoff = null,
}: IosAppStoreCtaProps): ReactElement {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const hasTrackedView = useRef(false);
  const beachLandingPath = beachHandoff
    ? buildBeachAppLandingPath(beachHandoff.ref, {
        source,
        surface: beachHandoff.entrySurface,
        placement,
      })
    : null;
  const iosAppHandoffUrl =
    beachLandingPath ??
    buildAppHandoffUrl({
      source,
      surface,
      placement,
    });

  useEffect(() => {
    const link = linkRef.current;
    if (!link || hasTrackedView.current) return;

    const trackView = (): void => {
      if (hasTrackedView.current) return;
      hasTrackedView.current = true;
      trackIosAppCtaView({
        source,
        surface,
        placement,
        destination_url: iosAppHandoffUrl,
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
  }, [iosAppHandoffUrl, placement, source, surface]);

  return (
    <a
      ref={linkRef}
      href={iosAppHandoffUrl}
      className={className}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        const handoff =
          (beachLandingPath && beachHandoff
            ? createBeachAppLandingLink(beachHandoff, { source, placement })
            : null) ??
          createClientAppHandoffLink({
            source,
            surface,
            placement,
          });
        event.currentTarget.href = handoff.url;
        trackIosAppCtaClick({
          source,
          surface,
          placement,
          cta_text: IOS_APP_STORE_CTA,
          destination_url: handoff.url,
          handoff_id: handoff.handoffId,
        });
      }}
    >
      {children ?? IOS_APP_STORE_CTA}
    </a>
  );
}

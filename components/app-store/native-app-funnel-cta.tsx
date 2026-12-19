import type { ReactElement, ReactNode } from "react";

import { IosAppStoreCta } from "@/components/app-store/ios-app-store-cta";
import { SendToPhoneCta } from "@/components/app-store/send-to-phone-cta";
import { AndroidWaitlistCta } from "@/components/pricing/android-waitlist-cta";
import type { FirstTouchPlatform } from "@/lib/analytics/web-context";
import type { BeachAppHandoffTarget } from "@/lib/app-store/beach-app-handoff";
import { IOS_APP_STORE_CTA } from "@/lib/constants/app-store";
import { ANDROID_WAITLIST_CTA } from "@/lib/constants/android-waitlist";

interface NativeAppFunnelCtaProps {
  platform: FirstTouchPlatform;
  source: string;
  surface: string;
  placement: string;
  variant?: string;
  cohort?: string;
  /** Applied to the iOS/Android button surfaces. Desktop module is self-styled. */
  className?: string;
  /** Desktop send-to-phone card className. */
  desktopClassName?: string;
  desktopShowEmailForm?: boolean;
  iosLabel?: ReactNode;
  androidLabel?: ReactNode;
  /** iOS only: hand off to this beach's landing. Android and desktop keep their paths. */
  beachHandoff?: BeachAppHandoffTarget | null;
}

/** Single source of device-aware native routing for navbar, hero, platform
 * strip, and final CTA. Prevents CTA logic from drifting per surface. */
export function NativeAppFunnelCta({
  platform,
  source,
  surface,
  placement,
  variant,
  cohort,
  className,
  desktopClassName,
  desktopShowEmailForm,
  iosLabel = IOS_APP_STORE_CTA,
  androidLabel = ANDROID_WAITLIST_CTA,
  beachHandoff = null,
}: NativeAppFunnelCtaProps): ReactElement {
  if (platform === "android") {
    return (
      <AndroidWaitlistCta
        source={source}
        surface={surface}
        placement={placement}
        className={className}
        publicPlayHandoff
      >
        {androidLabel}
      </AndroidWaitlistCta>
    );
  }

  if (platform === "desktop") {
    return (
      <SendToPhoneCta
        source={source}
        surface={surface}
        placement={placement}
        variant={variant}
        cohort={cohort}
        className={desktopClassName}
        showEmailForm={desktopShowEmailForm}
      />
    );
  }

  return (
    <IosAppStoreCta
      source={source}
      surface={surface}
      placement={placement}
      className={className}
      beachHandoff={beachHandoff}
    >
      {iosLabel}
    </IosAppStoreCta>
  );
}

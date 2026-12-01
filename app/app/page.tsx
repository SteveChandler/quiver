import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getFirstTouchPlatform } from "@/lib/analytics/web-context";
import { logAppHandoffLinkOpenedServer } from "@/lib/analytics/app-handoff-server";
import {
  classifyHandoffRequest,
  type HandoffTrafficSignals,
} from "@/lib/analytics/app-handoff-traffic";
import {
  APP_FIRST_CAMPAIGN,
  buildAppHandoffUrl,
  iosAppStoreUrlWithCampaign,
} from "@/lib/constants/app-handoff";
import {
  ANDROID_PLAY_STORE_LISTING_URL,
  type IosAppStoreCampaign,
  resolveIosAppStoreCampaign,
} from "@/lib/constants/app-store";
import { isAndroidPlayHandoffEligible } from "@/lib/flags/android-play-handoff";
import {
  buildAndroidBetaHandoffPath,
  normalizeInstallAttribution,
} from "@/lib/install-attribution";
import { parseUserAgent } from "@/lib/utils/user-agent-parser";
import { AndroidPlayHandoff } from "./android-play-handoff";
import { DesktopHandoff } from "./desktop-handoff";
import { isUuid } from "@/lib/utils/validation";

export const metadata: Metadata = { robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readFirstParam(
  searchParams: Awaited<SearchParams>,
  key: string,
): string | undefined {
  const value = searchParams[key];
  return Array.isArray(value) ? value[0] : value;
}

function readSource(searchParams: Awaited<SearchParams>): string {
  const value = readFirstParam(searchParams, "source");
  return value ?? "app_handoff_route";
}

function resolveHandoffId(searchParams: Awaited<SearchParams>): {
  handoffId: string;
  fromUrl: boolean;
} {
  const handoffId = readFirstParam(searchParams, "handoff_id");
  if (handoffId && isUuid(handoffId)) return { handoffId, fromUrl: true };
  return { handoffId: crypto.randomUUID(), fromUrl: false };
}

function classifyTraffic(
  requestHeaders: Awaited<ReturnType<typeof headers>>,
  handoffIdInUrl: boolean,
): HandoffTrafficSignals | null {
  try {
    return classifyHandoffRequest({ headers: requestHeaders, handoffIdInUrl });
  } catch {
    // Classification is measurement only; the redirect must never depend on it.
    return null;
  }
}

function buildHandoffMetadata(
  searchParams: Awaited<SearchParams>,
  handoffId: string,
  platform: "ios" | "android" | "desktop",
  host: string,
  userAgent: string,
  destination: {
    type: string;
    url: string;
  },
): Record<string, unknown> {
  const source = readSource(searchParams);
  const metadata: Record<string, unknown> = {
    source,
    handoff_id: handoffId,
    platform,
    host,
    ua_family: parseUserAgent(userAgent).browser,
    destination_type: destination.type,
    destination_url: destination.url,
    handoff_channel:
      readFirstParam(searchParams, "utm_source") === "qr" ? "qr" : "link",
  };

  for (const key of [
    "surface",
    "placement",
    "qr_id",
    "target",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
    "utm_term",
    "web_distinct_id",
  ]) {
    const value = readFirstParam(searchParams, key);
    if (value) metadata[key] = value;
  }

  return metadata;
}

function campaignFromParams(searchParams: Awaited<SearchParams>): string {
  return readFirstParam(searchParams, "utm_campaign") ?? APP_FIRST_CAMPAIGN;
}

function appStoreCampaignFromParams(
  searchParams: Awaited<SearchParams>,
): IosAppStoreCampaign {
  return resolveIosAppStoreCampaign({
    campaign: readFirstParam(searchParams, "utm_campaign"),
    medium: readFirstParam(searchParams, "utm_medium"),
    placement: readFirstParam(searchParams, "placement"),
    source: readFirstParam(searchParams, "utm_source"),
    surface: readFirstParam(searchParams, "surface"),
  });
}

function androidDestination(searchParams: Awaited<SearchParams>): {
  type: string;
  url: string;
} {
  return {
    type: "android_beta",
    url: buildAndroidBetaHandoffPath({
      source: readSource(searchParams),
      surface: readFirstParam(searchParams, "surface"),
      placement: readFirstParam(searchParams, "placement"),
      campaign: campaignFromParams(searchParams),
    }),
  };
}

export default async function AppHandoffPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const requestHeaders = await headers();
  const userAgent = requestHeaders.get("user-agent") ?? "";
  const host = requestHeaders.get("host") ?? "www.quiversurf.app";
  const platform = getFirstTouchPlatform(userAgent);
  const { handoffId, fromUrl } = resolveHandoffId(sp);
  const traffic = classifyTraffic(requestHeaders, fromUrl);

  const logOpen = (destination: { type: string; url: string }): Promise<void> =>
    logAppHandoffLinkOpenedServer({
      sessionId: handoffId,
      metadata: {
        ...buildHandoffMetadata(
          sp,
          handoffId,
          platform,
          host,
          userAgent,
          destination,
        ),
        ...traffic?.metadata,
      },
      botFlagged: traffic?.botFlagged,
    });

  if (platform === "ios") {
    const destinationUrl = iosAppStoreUrlWithCampaign(
      appStoreCampaignFromParams(sp),
      process.env.IOS_APP_STORE_PROVIDER_TOKEN,
    );
    await logOpen({ type: "app_store", url: destinationUrl });
    redirect(destinationUrl);
  }

  if (
    platform === "android" &&
    isAndroidPlayHandoffEligible({
      country: requestHeaders.get("x-vercel-ip-country"),
      target: readFirstParam(sp, "target"),
      surface: readFirstParam(sp, "surface"),
      campaign: campaignFromParams(sp),
    })
  ) {
    // A page, not a redirect: the store link needs the consent-aware click event.
    await logOpen({
      type: "google_play_store_listing",
      url: ANDROID_PLAY_STORE_LISTING_URL,
    });
    return (
      <AndroidPlayHandoff
        attribution={normalizeInstallAttribution({
          source: readSource(sp),
          surface: readFirstParam(sp, "surface"),
          placement: readFirstParam(sp, "placement"),
          campaign: campaignFromParams(sp),
        })}
      />
    );
  }

  if (platform === "android") {
    const destination = androidDestination(sp);
    await logOpen(destination);
    redirect(destination.url);
  }

  await logOpen({ type: "desktop_handoff", url: "/app/handoff" });

  return (
    <>
      <DesktopHandoff
        source={readSource(sp)}
        placement={readFirstParam(sp, "placement") ?? "handoff_page"}
        surface={readFirstParam(sp, "surface") ?? "app_handoff"}
        qrId={readFirstParam(sp, "qr_id")}
        target={readFirstParam(sp, "target")}
        handoffId={handoffId}
      />
      <noscript>
        <p>
          <a
            href={buildAppHandoffUrl({
              source: "app_handoff_route",
              surface: "app_handoff",
              placement: "noscript_ios",
            })}
          >
            Download Quiver on the App Store
          </a>
          {" · "}
          <a
            href={buildAppHandoffUrl({
              source: "app_handoff_route",
              surface: "app_handoff",
              placement: "noscript_android",
              target: "android_beta",
            })}
          >
            Get the Android beta
          </a>
        </p>
      </noscript>
    </>
  );
}

import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactElement } from "react";
import { ExternalLink, Smartphone, Waves } from "lucide-react";

import {
  isCanonicalHandoffId,
  parseHandoffContext,
} from "@/lib/beach-follow/handoff";
import { BFR_PAGE_TYPES } from "@/lib/analytics/event-taxonomy";
import { getFirstTouchPlatform } from "@/lib/analytics/web-context";
import {
  beachAppReopenCopy,
  beachAppStoreCtaLabel,
  parseBeachAppEntry,
  parseHandoffId,
} from "@/lib/app-store/beach-app-handoff";
import { isAndroidPlayHandoffEligible } from "@/lib/flags/android-play-handoff";
import { getBeachBySlugOrId } from "@/lib/utils/beach-lookup-utils";
import {
  buildOpenInQuiverUrl,
  EMAIL_ATTRIBUTION_PARAMS,
  isGoHost,
  loadShareLandingMetadata,
  parseShareId,
} from "@/lib/share/share-landing";
import { ShareLandingOpenAppLink } from "./share-landing-open-app-link";
import { ShareLandingStoreCta } from "./share-landing-store-cta";
import { ShareLinkOpenTracker } from "./share-link-open-tracker";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

interface AppSpotHandoffPageProps {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

const NOINDEX_ROBOTS: Metadata["robots"] = {
  index: false,
  follow: false,
  googleBot: {
    index: false,
    follow: false,
  },
};

const METADATA_BASE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  "https://www.quiversurf.app";

function absoluteUrl(path: string): string {
  try {
    return new URL(path, METADATA_BASE_URL).toString();
  } catch {
    return path;
  }
}

export async function generateMetadata({
  params,
  searchParams,
}: AppSpotHandoffPageProps): Promise<Metadata> {
  const { slug } = await params;
  const resolvedSearchParams = (await searchParams) ?? {};
  const windowId = firstSearchValue(resolvedSearchParams.window);
  const shareMetadata = await loadShareLandingMetadata({
    slug,
    window: windowId,
  });
  const ogImage = absoluteUrl(shareMetadata.ogImagePath);

  return {
    title: shareMetadata.title,
    description: shareMetadata.description,
    robots: NOINDEX_ROBOTS,
    openGraph: {
      title: shareMetadata.title,
      description: shareMetadata.description,
      type: "website",
      siteName: "Quiver",
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: shareMetadata.title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: shareMetadata.title,
      description: shareMetadata.description,
      images: [ogImage],
    },
  };
}

function firstSearchValue(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

function safeDecodeSlug(slug: string): string {
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

/** The beach a page sent the visitor to; unknown or failed lookups stay neutral. */
async function loadWebEntryBeach(slug: string): Promise<{ name: string } | null> {
  try {
    const beach = await getBeachBySlugOrId(safeDecodeSlug(slug));
    const name = beach?.name?.trim();
    return name ? { name } : null;
  } catch {
    return null;
  }
}

function buildBeachFallbackPath(slug: string, windowValue?: string): string {
  const path = `/beach/${encodeURIComponent(safeDecodeSlug(slug))}`;
  if (!windowValue) return path;
  return `${path}?${new URLSearchParams({ window: windowValue }).toString()}`;
}

function buildExactRetryPath(
  slug: string,
  searchParams: Record<string, string | string[] | undefined>,
): string | null {
  const handoffId = firstSearchValue(searchParams.handoff_id)?.toLowerCase();
  const serializedContext = firstSearchValue(searchParams.context);
  const surface = firstSearchValue(searchParams.surface);
  if (
    !isCanonicalHandoffId(handoffId) ||
    firstSearchValue(searchParams.source) !== "exact_call" ||
    firstSearchValue(searchParams.placement) !== "exact_call" ||
    firstSearchValue(searchParams.handoff_context) !== "exact_call" ||
    !serializedContext ||
    !surface || !BFR_PAGE_TYPES.includes(surface as (typeof BFR_PAGE_TYPES)[number])
  ) {
    return null;
  }
  const parsed = parseHandoffContext(serializedContext);
  if (
    !parsed.ok ||
    parsed.context.slug !== safeDecodeSlug(slug) ||
    parsed.context.windowId !== firstSearchValue(searchParams.window)
  ) {
    return null;
  }

  const query = new URLSearchParams({
    window: parsed.context.windowId,
    handoff_id: handoffId,
    source: "exact_call",
    surface,
    placement: "exact_call",
    handoff_context: "exact_call",
    context: serializedContext,
  });
  return `/app/spot/${encodeURIComponent(safeDecodeSlug(slug))}?${query.toString()}`;
}

export default async function AppSpotHandoffPage({
  params,
  searchParams,
}: AppSpotHandoffPageProps): Promise<ReactElement> {
  const { slug } = await params;
  const resolvedSearchParams = (await searchParams) ?? {};
  const windowId = firstSearchValue(resolvedSearchParams.window);
  const shareMetadata = await loadShareLandingMetadata({
    slug,
    window: windowId,
  });
  const webFallbackHref = buildBeachFallbackPath(slug, windowId);
  const exactRetryHref = buildExactRetryPath(slug, resolvedSearchParams);
  const requestHeaders = await headers();
  const shareId = parseShareId(firstSearchValue(resolvedSearchParams.sid));
  const alreadyTriedApp =
    isGoHost(requestHeaders.get("host")) ||
    firstSearchValue(resolvedSearchParams.o) === "1";
  const platform = getFirstTouchPlatform(requestHeaders.get("user-agent") ?? "");
  const canOfferOpenInQuiver =
    !exactRetryHref && !alreadyTriedApp && platform === "ios";
  const webEntry = exactRetryHref
    ? null
    : parseBeachAppEntry({
        source: firstSearchValue(resolvedSearchParams.source),
        surface: firstSearchValue(resolvedSearchParams.surface),
        placement: firstSearchValue(resolvedSearchParams.placement),
      });
  const webEntryBeach = webEntry ? await loadWebEntryBeach(slug) : null;
  // The page tap minted this id; the store button reuses it so the tap still
  // joins its /app/handoff redirect.
  const webEntryHandoffId = webEntry
    ? parseHandoffId(firstSearchValue(resolvedSearchParams.handoff_id))
    : null;
  const storeCtaLabel = beachAppStoreCtaLabel(
    platform,
    // Same inputs /app/handoff reads for this button: surface app_spot and a
    // share or app-first campaign, none of them beta-only.
    isAndroidPlayHandoffEligible({ surface: "app_spot" }),
  );
  const reopenCopy =
    webEntry || platform !== "ios"
      ? beachAppReopenCopy({
          platform,
          beachName: webEntryBeach?.name ?? "this beach",
          alreadyTriedApp,
        })
      : `${alreadyTriedApp ? "Already installed? Open Quiver and search for this beach. " : ""}After it installs, tap the message again to open this beach.`;
  const openInQuiverHref = buildOpenInQuiverUrl({
    slug: safeDecodeSlug(slug),
    windowValue: windowId,
    shareId,
    inviteToken: firstSearchValue(resolvedSearchParams.invite),
    emailAttribution: Object.fromEntries(
      EMAIL_ATTRIBUTION_PARAMS.map((key) => [key, firstSearchValue(resolvedSearchParams[key])]),
    ),
    returnIntent: firstSearchValue(resolvedSearchParams.returnIntent),
    webEntry: webEntry ? { ...webEntry, handoffId: webEntryHandoffId } : null,
  });
  const hasPositiveWindow = !shareMetadata.isFallback;
  const heading = hasPositiveWindow
    ? `${shareMetadata.beachName} is ready in Quiver.`
    : webEntryBeach
      ? `Open ${webEntryBeach.name} in Quiver.`
      : "Check current surf conditions in Quiver.";
  const displayWindowLabel = hasPositiveWindow
    ? shareMetadata.windowLabel
    : null;

  return (
    <main className="min-h-screen bg-[#101436] px-5 py-12 text-white sm:px-8">
      <ShareLinkOpenTracker
        slug={safeDecodeSlug(slug)}
        windowValue={windowId ?? null}
        shareId={shareId}
        host={requestHeaders.get("host")}
        isSecondHop={firstSearchValue(resolvedSearchParams.o) === "1"}
      />
      <section className="mx-auto flex min-h-[calc(100vh-6rem)] max-w-3xl flex-col justify-center">
        <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-md bg-[#F78E42] text-[#11100D] shadow-lg shadow-black/25">
          <Waves className="h-7 w-7" aria-hidden="true" />
        </div>

        <p className="mb-3 text-sm font-black uppercase tracking-[0.16em] text-[#FDB84B]">
          Quiver surf window
        </p>
        <h1 className="font-heading text-4xl font-black leading-tight text-white sm:text-5xl">
          {heading}
        </h1>
        {displayWindowLabel ? (
          <p className="mt-4 text-base font-semibold text-[#B8C7E0]">
            Window: <span className="text-white">{displayWindowLabel}</span>
          </p>
        ) : null}

        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          {exactRetryHref ? (
            <a
              href={exactRetryHref}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#F78E42] px-5 py-3 text-base font-black text-[#11100D] transition hover:bg-[#FDB84B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDB84B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#101436]"
            >
              <Smartphone className="h-5 w-5" aria-hidden="true" />
              Open this window in Quiver
            </a>
          ) : canOfferOpenInQuiver ? (
            <ShareLandingOpenAppLink
              href={openInQuiverHref}
              shareId={shareId}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#F78E42] px-5 py-3 text-base font-black text-[#11100D] transition hover:bg-[#FDB84B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDB84B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#101436]"
            >
              <Smartphone className="h-5 w-5" aria-hidden="true" />
              Open in Quiver
            </ShareLandingOpenAppLink>
          ) : null}
          <ShareLandingStoreCta
            shareId={shareId}
            isShareLink={!exactRetryHref}
            webEntry={
              webEntry
                ? {
                    source: webEntry.source,
                    beachSlug: safeDecodeSlug(slug),
                    handoffId: webEntryHandoffId,
                  }
                : null
            }
            label={storeCtaLabel}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md border border-white/20 bg-white/10 px-5 py-3 text-base font-black text-white transition hover:border-[#7BDCB5]/60 hover:bg-[#7BDCB5]/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7BDCB5] focus-visible:ring-offset-2 focus-visible:ring-offset-[#101436]"
          >
            <Smartphone className="h-5 w-5" aria-hidden="true" />
            {storeCtaLabel}
          </ShareLandingStoreCta>
          <a
            href={webFallbackHref}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md border border-white/20 bg-white/10 px-5 py-3 text-base font-black text-white transition hover:border-[#7BDCB5]/60 hover:bg-[#7BDCB5]/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7BDCB5] focus-visible:ring-offset-2 focus-visible:ring-offset-[#101436]"
          >
            Continue on web
            <ExternalLink className="h-5 w-5" aria-hidden="true" />
          </a>
        </div>

        <p className="mt-6 max-w-xl text-sm font-semibold leading-6 text-[#91A0C8]">
          Open Quiver on your phone, or keep reading this spot forecast on the
          web.
        </p>
        {!exactRetryHref ? (
          <p className="mt-2 max-w-xl text-sm font-semibold leading-6 text-[#91A0C8]">
            {reopenCopy}
          </p>
        ) : null}
      </section>
    </main>
  );
}

"use client";

import { useEffect, useRef, useState, type ReactElement } from "react";

import { QuiverSticker, ZineSurface } from "@/components/zine";
import { trackAndroidInstallCtaClick } from "@/lib/analytics/android-waitlist-tracking";
import {
  ANDROID_PLAY_STORE_CTA,
  ANDROID_PLAY_STORE_LISTING_URL,
} from "@/lib/constants/app-store";
import type { InstallAttribution } from "@/lib/install-attribution";

interface AndroidPlayHandoffProps {
  attribution: InstallAttribution;
}

async function issueAttributedStoreUrl(
  attribution: InstallAttribution,
): Promise<string | null> {
  try {
    const response = await fetch("/api/install-attribution/issue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(attribution),
    });
    const result = (await response.json().catch(() => null)) as {
      success?: boolean;
      storeUrl?: string;
    } | null;
    if (!response.ok || !result?.success || !result.storeUrl) return null;
    return result.storeUrl;
  } catch {
    return null;
  }
}

/** /app on a US Android phone when NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED is on. */
export function AndroidPlayHandoff({
  attribution,
}: AndroidPlayHandoffProps): ReactElement {
  const [storeUrl, setStoreUrl] = useState<string | null>(null);
  const requested = useRef(false);

  useEffect(() => {
    if (requested.current) return;
    requested.current = true;
    void issueAttributedStoreUrl(attribution).then(setStoreUrl);
  }, [attribution]);

  return (
    <ZineSurface sectionLabel="Get the app" editionLabel="Quiver in your pocket">
      <main className="mx-auto max-w-2xl">
        <header className="relative">
          <QuiverSticker
            sticker="orangeTape"
            className="absolute -top-8 right-6 hidden w-32 rotate-6 opacity-85 sm:block"
          />
          <h1 className="zine-h1 font-heading font-black uppercase leading-[0.9] tracking-normal text-[#11100D]">
            Get Quiver on your phone
          </h1>
          <p className="mt-6 max-w-xl font-sans text-lg leading-relaxed text-[#11100D]/75 sm:text-xl">
            Quiver lives on your phone, where you check the forecast before dawn and
            log the session after you paddle in.
          </p>
        </header>
        <div className="mt-9">
          {/* The plain listing is the fallback while the token loads or if issuance fails, so the tap never dead-ends. */}
          <a
            href={storeUrl ?? ANDROID_PLAY_STORE_LISTING_URL}
            onClick={() =>
              trackAndroidInstallCtaClick(attribution, {
                attributed: storeUrl !== null,
              })
            }
            className="inline-flex min-h-12 items-center rounded-full border-2 border-[#11100D] bg-[#F78E42] px-6 py-2 font-semibold text-[#11100D] shadow-[2px_2px_0_rgba(17,16,13,0.35)] transition-transform hover:-translate-y-0.5 focus-ring"
            data-testid="android-play-handoff-cta"
            data-attributed={storeUrl ? "true" : "false"}
          >
            {ANDROID_PLAY_STORE_CTA}
          </a>
        </div>
      </main>
    </ZineSurface>
  );
}

"use client";

import { useState, type ReactElement } from "react";
import Image from "next/image";

import type { FirstTouchPlatform } from "@/lib/analytics/web-context";
import { LandingStoreTextButtons } from "./store-badge";

export function LandingFinalCta({ platform }: { platform: FirstTouchPlatform }): ReactElement {
  const [photoFailed, setPhotoFailed] = useState(false);

  return (
    <section
      className="relative bg-[#0D1020] px-5 py-16 text-center text-white"
      data-testid="landing-v2-final"
    >
      {!photoFailed ? (
        <>
          <Image
            src="/images/blacks.webp"
            alt=""
            fill
            sizes="100vw"
            className="object-cover"
            onError={() => setPhotoFailed(true)}
          />
          <div aria-hidden="true" className="absolute inset-0 bg-[rgba(13,16,32,.55)]" />
        </>
      ) : null}
      <div className="relative z-10 flex flex-col items-center">
        <h2 className="font-heading text-[clamp(30px,5vw,52px)] text-white">
          Get Quiver on your phone.
        </h2>
        <LandingStoreTextButtons
          platform={platform}
          source="landing_final"
          surface="landing"
          placement="final"
          className="mt-[22px] justify-center"
        />
      </div>
    </section>
  );
}

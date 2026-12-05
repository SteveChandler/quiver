import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactElement } from "react";

import { DownloadView } from "@/components/download/download-view";
import { getFirstTouchPlatform } from "@/lib/analytics/web-context";
import { isLandingRefreshV2Enabled } from "@/lib/flags/landing-refresh-v2";

export const revalidate = 600;

export const metadata: Metadata = {
  title: "Download Quiver | Surf Forecast App for iPhone & Android",
  description:
    "Download Quiver for free surf forecasts and session logging on iPhone and Android. Quiver Pro adds board-aware picks.",
  alternates: { canonical: "/download" },
  openGraph: {
    title: "Download Quiver",
    description:
      "Free surf forecasts and session logging on iPhone and Android. Quiver Pro adds board-aware picks.",
    url: "/download",
    siteName: "Quiver",
    type: "website",
    images: [
      {
        url: "/images/hero/quiver-landing-hero-social.jpg",
        width: 1200,
        height: 630,
        alt: "Download the Quiver surf forecast app",
      },
    ],
  },
};

export default async function DownloadPage(): Promise<ReactElement> {
  // The v2 home page is the download page. Temporary (307), not permanent: a
  // browser keeps a 308, and with the flag off again the old home page still
  // sends its "Get the app" button here.
  if (isLandingRefreshV2Enabled()) redirect("/");

  const ua = (await headers()).get("user-agent") ?? "";
  const platform = getFirstTouchPlatform(ua);

  return <DownloadView platform={platform} />;
}

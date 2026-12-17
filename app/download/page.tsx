import type { Metadata } from "next";
import { redirect } from "next/navigation";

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

export default async function DownloadPage(): Promise<never> {
  // The home page is the download page. Temporary (307), not permanent: a
  // browser keeps a 308.
  redirect("/");
}

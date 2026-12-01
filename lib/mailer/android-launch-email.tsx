import * as React from "react";
import { createHash } from "node:crypto";
import { render } from "@react-email/render";
import { ANDROID_PLAY_STORE_LISTING_URL } from "@/lib/constants/app-store";
import { LIFECYCLE_LAYOUT, POSTAL_ADDRESS } from "@/lib/mailer/lifecycle-email";
import { LifecycleEmail } from "@/lib/mailer/templates/LifecycleEmail";

export const ANDROID_LAUNCH_CAMPAIGN = "android-launch-2026-12";
export type AndroidLaunchVariant = "web" | "app";

const COPY: Record<AndroidLaunchVariant, { subject: string; paragraphs: readonly string[]; cta: string }> = {
  web: {
    subject: "Quiver is on Google Play",
    paragraphs: [
      "Quiver has an Android app now. It just went live on Google Play.",
      "If you check the surf on an Android phone, this one is for you.",
      "It has the same forecasts as the site, with your saved spots and surf alerts on your phone.",
      "It’s a first release and it’s just me building this. If something looks off on your phone, hit reply and tell me. It comes straight to me.",
    ],
    cta: "Get it on Google Play",
  },
  app: {
    subject: "Quiver for Android is out of testing",
    paragraphs: [
      "Quiver for Android is out of testing and live on Google Play.",
      "You ran the test version, so thank you. The reports from the test fixed real problems before anyone else saw them.",
      "If the app stops updating or acts strange, hit reply and tell me what phone you have.",
    ],
    cta: "See it on Google Play",
  },
};
const VISUAL = { eyebrow: "A note from Steve", sticker: "breakingWave" as const };

// The approved email_campaigns row pins this; any copy, link, visual or address change needs a new approval.
export const ANDROID_LAUNCH_CONTENT_HASH = createHash("sha256").update(JSON.stringify({
  campaign: ANDROID_LAUNCH_CAMPAIGN, copy: COPY, visual: VISUAL, ctaHref: ANDROID_PLAY_STORE_LISTING_URL,
  postalAddress: POSTAL_ADDRESS, layout: LIFECYCLE_LAYOUT,
})).digest("hex");

export async function renderAndroidLaunchEmail(variant: AndroidLaunchVariant, unsubscribeUrl: string): Promise<{ subject: string; html: string; text: string }> {
  const copy = COPY[variant];
  if (!copy) throw new Error("Unknown android launch variant");
  return {
    subject: copy.subject,
    html: await render(<LifecycleEmail headline={copy.subject} paragraphs={copy.paragraphs} ctaLabel={copy.cta} ctaHref={ANDROID_PLAY_STORE_LISTING_URL} unsubscribeUrl={unsubscribeUrl} postalAddress={POSTAL_ADDRESS} {...VISUAL} checklist={false} />),
    text: [...copy.paragraphs, `${copy.cta}: ${ANDROID_PLAY_STORE_LISTING_URL}`, "Steve, Quiver", POSTAL_ADDRESS, `Unsubscribe: ${unsubscribeUrl}`].join("\n\n"),
  };
}

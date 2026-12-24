import * as React from "react";
import { createHash } from "node:crypto";
import { render } from "@react-email/render";
import { buildAppEmailLink, buildBeachEmailLink, buildSessionEmailLink } from "@/lib/mailer/email-links";
import { LIFECYCLE_CAMPAIGN, LIFECYCLE_V4_ENABLED, LIFECYCLE_V5_ENABLED, type LifecycleDecision, type LifecycleJob } from "@/lib/email/lifecycle";
import type { ActivationCall } from "@/lib/email/activation-call";
import type { WelcomeContext } from "@/lib/email/welcome-context";
import { ACTIVATION_V4_COPY, activationBeachContent, activationNoBeachContent, activationWindowContent, type ActivationContent } from "@/lib/mailer/activation-copy";
import type { QuiverStickerKey } from "@/lib/ui/quiver-sticker-assets";
import { LifecycleEmail } from "@/lib/mailer/templates/LifecycleEmail";

const COPY: Record<Exclude<LifecycleJob, "trial_feedback">, { subject: string; paragraphs: string[]; cta: string }> = {
  offer_ready: { subject: "Some Pro, on me", paragraphs: ["It’s saved on your Quiver account.", "Add it whenever you’re ready."], cta: "Add my Pro" },
  welcome: { subject: "Why I built Quiver", paragraphs: ["I built Quiver because I wanted to know whether a surf was worth the drive before I got in the car.", "Pick your home beach and Quiver will tell you if it’s worth going."], cta: "Check your beach" },
  activation: { subject: "How was your last surf?", paragraphs: ["When you log a session, Quiver keeps that day’s conditions with it.", "Log a few and you can look back at which days were actually good."], cta: "Log a session" },
  progress: { subject: "Your surf log is filling up", paragraphs: ["You’ve logged a few sessions in Quiver.", "Keep rating them. Your ratings teach Quiver what a good day looks like for you."], cta: "Log your next session" },
  friction: { subject: "What got in the way?", paragraphs: ["Haven’t seen you in Quiver for a bit.", "If something was confusing or just wrong, I’d like to hear about it. Reply with whatever comes to mind, even one line."], cta: "Reply to Steve" },
  trial_support: { subject: "A few things to set up first", paragraphs: ["Add the spot you actually surf, even if it isn’t on the map yet.", "Set an alert for the conditions you want there.", "Log your surfs and rate them, so Quiver knows what a good day looks like for you."], cta: "Open Quiver" },
  routine: { subject: "What’s missing?", paragraphs: ["You’ve had Quiver for a few weeks now.", "If there’s something you keep wishing it did, tell me. I’m picking what to build next."], cta: "Reply to Steve" },
};

// v5 welcome. "{beach}" is the home beach, or `unnamedBeach` when it could not be read.
const WELCOME_V5_COPY = {
  subject: "Good for who?",
  opening: "A great day for a shortboarder can be a miserable one on a longboard. Most forecasts give you both the same answer.",
  withBeach: "Tell Quiver your level and your boards, and it’ll make the call on {beach} for you.",
  unnamedBeach: "your home beach",
  noBeach: "Tell Quiver where you surf, your level and your boards, and it’ll make the call for you.",
  cta: "Get my call",
  signoff: "See you out there, Steve",
};

const OFFER_COPY = {
  progress: "Five logged sessions gets you a month of Pro on me. Sessions you’ve already logged count, and nothing renews.",
  readyOne: "You’ve logged five sessions, so your next month of Pro is on me.",
  readyThree: "I’d like to give you three months of Quiver Pro, on me.",
  acceptance: "Tap below to add it. Nothing to pay, and nothing renews.",
};
const FEEDBACK_COPY = { subject: "Why’d you cancel?", paragraphs: ["No hard feelings at all.", "I’m still building Quiver, and I’d like to know what didn’t work for you. It’s two quick questions."], cta: "Tell me how it went" };
const FEEDBACK_VISUAL = { sticker: "singleFin" as const, eyebrow: "A note from Steve" };
export const POSTAL_ADDRESS = "Quiver Surf Technologies · 2261 Market Street STE 10852, San Francisco, CA 94114";
const PERSONAL_COPY = {
  activation: "After you surf, tell Quiver how it went. Your ratings teach it what a good day looks like for you.",
  progress: "Keep rating your surfs. Your ratings teach Quiver what a good day looks like for you.",
};
const VISUALS: Record<Exclude<LifecycleJob, "trial_feedback">, { sticker: QuiverStickerKey; eyebrow: string }> = {
  welcome: { sticker: "breakingWave", eyebrow: "A note from Steve" },
  activation: { sticker: "surfWax", eyebrow: "Your surf log" },
  progress: { sticker: "singleFin", eyebrow: "Your surf log" },
  friction: { sticker: "creamCoastMap", eyebrow: "A note from Steve" },
  trial_support: { sticker: "orangeMap", eyebrow: "Getting set up" },
  routine: { sticker: "singleFin", eyebrow: "A note from Steve" },
  offer_ready: { sticker: "breakingWave", eyebrow: "A note from Steve" },
};
// The shared template version; both the lifecycle and the Android launch hashes include it.
export const LIFECYCLE_LAYOUT = "LifecycleEmail-v5-steve-signoff";
// Variant copy participates in approval just like the base messages.
export const LIFECYCLE_CONTENT_HASH = createHash("sha256").update(JSON.stringify({ copy: COPY, offerCopy: OFFER_COPY, personalCopy: PERSONAL_COPY, visuals: VISUALS, postalAddress: POSTAL_ADDRESS, layout: LIFECYCLE_LAYOUT, links: "app-session-offers-v2", ...(process.env.TRIAL_FEEDBACK_ENABLED === "true" ? { trialFeedback: { copy: FEEDBACK_COPY, visual: FEEDBACK_VISUAL, path: "/trial-feedback", version: 1 } } : {}), ...(LIFECYCLE_V4_ENABLED ? { activationV4: { copy: ACTIVATION_V4_COPY, sticker: VISUALS.activation.sticker, link: "app-spot-week-scout-v2" } } : {}), ...(LIFECYCLE_V5_ENABLED ? { welcomeV5: { copy: WELCOME_V5_COPY, link: "app-spot-add-board-v1" } } : {}) })).digest("hex");

// v4 activation content, or null when the email keeps the approved v1–v3 path.
function activationV4Content(decision: LifecycleDecision, call: ActivationCall | undefined): ActivationContent | null {
  if (!LIFECYCLE_V4_ENABLED || decision.job !== "activation" || !call) return null;
  if (call.kind === "window") return activationWindowContent(call, decision.user_id);
  if (call.kind === "fallback" || call.kind === "public_call") return activationBeachContent(call);
  if (call.kind === "no_beach") return activationNoBeachContent();
  // beach_unreadable: no name to print, so the approved v3 activation copy goes out.
  return null;
}

/** `activationCall` is read by the v4 activation email only, and `welcomeContext` by the v5 welcome only; without its flag each email keeps the approved v3 copy. */
export async function renderLifecycleEmail(decision: LifecycleDecision, attemptId: string, origin: string, replyTo: string, unsubscribeUrl: string, activationCall?: ActivationCall, welcomeContext?: WelcomeContext): Promise<{ subject: string; html: string; text: string }> {
  if (!decision.job || !decision.source) throw new Error("Missing lifecycle content source");
  if (decision.job === "offer_ready" && (!decision.source.offer_id || !decision.source.offer_months || (decision.source.offer_months === 1 && decision.source.sessions < 5))) throw new Error("Missing earned offer evidence");
  const promotional = decision.source.audience === "free";
  if (decision.job === "offer_ready" && !promotional) throw new Error("Offers require a verified free audience");
  const attribution = { origin, emailType: decision.job, messageInstanceId: attemptId, utmCampaign: LIFECYCLE_CAMPAIGN };
  const v4 = activationV4Content(decision, activationCall);
  if (v4) return renderActivationV4(decision, v4, attribution, unsubscribeUrl);
  if (LIFECYCLE_V5_ENABLED && decision.job === "welcome") return renderWelcomeV5(decision, welcomeContext, attribution, unsubscribeUrl);
  const copy = decision.job === "trial_feedback" ? FEEDBACK_COPY : COPY[decision.job];
  const reply = decision.job === "friction" || decision.job === "routine";
  const session = decision.job === "activation" || decision.job === "progress";
  const ctaHref = decision.job === "trial_feedback" ? `${origin}/trial-feedback?message_instance_id=${encodeURIComponent(attemptId)}` : decision.job === "offer_ready" ? `${origin}/offers/claim?message_instance_id=${encodeURIComponent(attemptId)}&utm_campaign=${LIFECYCLE_CAMPAIGN}` : reply ? `mailto:${replyTo}?subject=${encodeURIComponent(copy.subject)}` : session
    ? buildSessionEmailLink(attribution)
    : buildAppEmailLink({ ...attribution, params: decision.job === "welcome" && !decision.source.home_beach_id ? { onboarding: "required" } : undefined });
  const ctaLabel = decision.job === "welcome" && !decision.source.home_beach_id ? "Choose your home beach" : copy.cta;
  let paragraphs = decision.job === "progress" ? [`You’ve logged ${decision.source.sessions} completed session${decision.source.sessions === 1 ? "" : "s"} in Quiver.`, ...copy.paragraphs.slice(1)] : [...copy.paragraphs];
  if ((decision.job === "activation" || decision.job === "progress") && decision.source.audience === "entitled") paragraphs[1] = PERSONAL_COPY[decision.job];
  if (promotional && (decision.job === "progress" || decision.job === "activation") && decision.source.offer_id && decision.source.offer_months === 1) paragraphs.push(OFFER_COPY.progress);
  if (decision.job === "offer_ready") paragraphs = [decision.source.offer_months === 1 ? OFFER_COPY.readyOne : OFFER_COPY.readyThree, OFFER_COPY.acceptance];
  return {
    subject: copy.subject,
    html: await render(<LifecycleEmail headline={copy.subject} paragraphs={paragraphs} ctaLabel={ctaLabel} ctaHref={ctaHref} unsubscribeUrl={unsubscribeUrl} postalAddress={POSTAL_ADDRESS} {...(decision.job === "trial_feedback" ? FEEDBACK_VISUAL : VISUALS[decision.job])} checklist={decision.job === "trial_support"} />),
    text: [...paragraphs, `${ctaLabel}: ${ctaHref}`, "Steve, Quiver", POSTAL_ADDRESS, `Unsubscribe: ${unsubscribeUrl}`].join("\n\n"),
  };
}

type Attribution = { origin: string; emailType: string; messageInstanceId: string; utmCampaign: string };

function offerParagraph(decision: LifecycleDecision): string[] {
  const source = decision.source!;
  return source.audience === "free" && source.offer_id && source.offer_months === 1 ? [OFFER_COPY.progress] : [];
}

async function renderActivationV4(decision: LifecycleDecision, content: ActivationContent, attribution: Attribution, unsubscribeUrl: string): Promise<{ subject: string; html: string; text: string }> {
  const ctaHref = content.beachSlug
    ? buildBeachEmailLink({
      ...attribution,
      beachSlug: content.beachSlug,
      params: content.weekScoutDay ? { view: "week-scout", day: content.weekScoutDay } : undefined,
    })
    : buildAppEmailLink({ ...attribution, params: { onboarding: "required" } });
  // The earned-offer note stays as approved; the paid-user personal line would replace the forecast, so v4 drops it.
  const paragraphs = [...content.paragraphs, ...offerParagraph(decision)];
  return {
    subject: content.subject,
    html: await render(<LifecycleEmail headline={content.subject} paragraphs={paragraphs} ctaLabel={content.cta} ctaHref={ctaHref} unsubscribeUrl={unsubscribeUrl} postalAddress={POSTAL_ADDRESS} sticker={VISUALS.activation.sticker} eyebrow={content.eyebrow} checklist={false} />),
    text: [...paragraphs, `${content.cta}: ${ctaHref}`, "Steve, Quiver", POSTAL_ADDRESS, `Unsubscribe: ${unsubscribeUrl}`].join("\n\n"),
  };
}

// The app opens the add-board form over the beach for `returnIntent=board`, so back lands on the call.
function welcomeV5Href(hasHomeBeach: boolean, context: WelcomeContext | undefined, attribution: Attribution): string {
  if (!hasHomeBeach) return buildAppEmailLink({ ...attribution, params: { onboarding: "required" } });
  if (!context?.beach) return buildAppEmailLink(attribution);
  return buildBeachEmailLink({ ...attribution, beachSlug: context.beach.slug, params: context.hasBoard ? undefined : { returnIntent: "board" } });
}

async function renderWelcomeV5(decision: LifecycleDecision, context: WelcomeContext | undefined, attribution: Attribution, unsubscribeUrl: string): Promise<{ subject: string; html: string; text: string }> {
  const { subject, opening, withBeach, unnamedBeach, noBeach, cta, signoff } = WELCOME_V5_COPY;
  const hasHomeBeach = Boolean(decision.source!.home_beach_id);
  const paragraphs = [opening, hasHomeBeach ? withBeach.replace("{beach}", () => context?.beach?.name ?? unnamedBeach) : noBeach];
  const ctaHref = welcomeV5Href(hasHomeBeach, context, attribution);
  return {
    subject,
    html: await render(<LifecycleEmail headline={subject} paragraphs={paragraphs} ctaLabel={cta} ctaHref={ctaHref} unsubscribeUrl={unsubscribeUrl} postalAddress={POSTAL_ADDRESS} {...VISUALS.welcome} checklist={false} signoff={signoff} />),
    text: [...paragraphs, `${cta}: ${ctaHref}`, signoff, POSTAL_ADDRESS, `Unsubscribe: ${unsubscribeUrl}`].join("\n\n"),
  };
}

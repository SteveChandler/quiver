import { Fragment, type ReactElement, type ReactNode } from "react";
import type { Beach } from "@/types/database";
import type { BeachSources } from "@/hooks/use-beach-detail-data";
import type { ZineBeachPhoto } from "./types";
import { ZineHeroMedia } from "./zine-hero-media";
import { isBlockedCameraUrl } from "@/lib/media/camera-provider-policy";
import { buildCamEmbed } from "@/lib/media/cam-embed";
import { Button } from "@/components/ui/button";
import {
  SaltyEyebrow,
  SkillBars,
  DoodleReef,
  DoodleStar,
  MapDoodle,
} from "./atoms";

export type ZineHeroHeadingLevel = "h1" | "h2";

interface ZineHeroProps {
  beach: Beach;
  beachPhoto?: ZineBeachPhoto | null;
  sources?: BeachSources | null;
  headingLevel?: ZineHeroHeadingLevel;
  headingSuffix?: string;
  /** Route-specific answer, shown below the hero media. */
  summarySlot?: ReactNode;
  /** Show summarySlot directly below the beach location, above the media, so the answer is on a phone's first screen. */
  summaryAboveMedia?: boolean;
  /** Server-rendered forecast answer, shown in the hero's left column. */
  forecastSlot?: ReactNode;
  children?: ReactNode;
}

export function ZineHero({
  beach,
  beachPhoto,
  sources: rawSources,
  headingLevel = "h1",
  headingSuffix,
  summarySlot,
  summaryAboveMedia = false,
  forecastSlot,
  children,
}: ZineHeroProps): ReactElement {
  // Unknown skill or break type stays hidden: a default would read as a rating.
  const skill = beach.skill_level ? beach.skill_level.toUpperCase() : null;
  const breakType = beach.break_type ? beach.break_type.toUpperCase() : null;
  const rating = typeof beach.average_rating === "number" ? beach.average_rating.toFixed(1) : null;
  const reviewCount = beach.review_count ?? 0;
  const filledStars = rating ? Math.round(parseFloat(rating)) : 0;
  const locationName = [beach.city, beach.state].filter(Boolean).join(", ");
  const HeadingTag = headingLevel;
  const metaItems: ReactElement[] = [
    skill ? <MetaItem key="skill" icon={<SkillBars size={28} />} label={skill} /> : null,
    breakType ? <MetaItem key="break" icon={<DoodleReef size={28} />} label={breakType} sub="BREAK" /> : null,
    rating ? <RatingStamp key="rating" rating={rating} filled={filledStars} /> : null,
    reviewCount > 0 ? <ReviewCircle key="reviews" count={reviewCount} /> : null,
  ].filter((item): item is ReactElement => item !== null);
  // The hero panel shows the live cam when there is one, else real imagery,
  // else the spot map. The collapsed map below appears only when the hero
  // shows something other than the map.
  const webCamUnavailable = rawSources?.web_cam_unavailable;
  const sources = webCamUnavailable ? { ...rawSources, camera_url: null } : rawSources;
  const camIntent = buildCamEmbed(sources?.camera_url);
  // A camera that only plays on its provider's site is a button over the usual
  // picture. One with a stored still keeps showing that still.
  const externalCam =
    camIntent.kind === "external" && !sources?.cam_thumbnail_url
      ? { href: camIntent.pageUrl, provider: camIntent.provider }
      : null;
  const hasLiveCam = camIntent.kind !== "none" && !externalCam;
  // The button covers the middle of the map, so the clear map stays below it.
  const heroShowsImagery = hasLiveCam || !!externalCam || !!(
    beachPhoto?.image_url ??
    sources?.diorama_url ??
    (sources?.cam_thumbnail_url && !isBlockedCameraUrl(sources.cam_thumbnail_url) && !isBlockedCameraUrl(sources.camera_url))
  );

  return (
    <section>
      <div className="grid gap-4">
      <div className="min-w-0">
        <SaltyEyebrow text={`FIELD GUIDE · ${(beach.city || "FIELD").toUpperCase()}`} />

        <HeadingTag
          className="zine-h1 mt-3"
          style={{
            fontFamily: "var(--font-zine-display), 'Space Grotesk', sans-serif",
            fontWeight: 400,
            color: "#11100D",
            letterSpacing: "-0.02em",
            lineHeight: 0.95,
            margin: 0,
            textTransform: "uppercase",
          }}
        >
          {beach.name}
          {headingSuffix ? (
            <span className="zine-h1-suffix">{headingSuffix}</span>
          ) : null}
        </HeadingTag>
        {locationName && (
          <p
            className="mt-1"
            style={{
              fontFamily: "var(--font-mono), monospace",
              fontSize: 12,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
              color: "#11100D",
              opacity: 0.7,
              fontWeight: 700,
            }}
          >
            {locationName}
          </p>
        )}

        {summarySlot && summaryAboveMedia ? <div className="mt-5">{summarySlot}</div> : null}

        <ZineHeroMedia
          photoUrl={beachPhoto?.image_url}
          attributionKind={beachPhoto?.attribution?.kind}
          attributionName={beachPhoto?.attribution?.displayName}
          attributionProfileId={beachPhoto?.attribution?.profileId}
          attributionHtml={beachPhoto?.attribution_html}
          sources={sources}
          hasLiveCam={hasLiveCam}
          externalCam={externalCam}
          beachName={beach.name}
          locationName={locationName || beach.name}
          lat={beach.lat}
          lon={beach.lon}
          aspectDeg={beach.aspect_deg}
          breakType={beach.break_type}
          features={beach.features}
        />

        {webCamUnavailable ? (
          <Button asChild variant="link" className="mt-2 px-0 underline">
            <a
              href={forecastSlot ? "#beach-forecast" : "?tab=forecast#operational-forecast"}
              rel={forecastSlot ? undefined : "nofollow"}
            >
              View forecast
            </a>
          </Button>
        ) : null}

        {summarySlot && !summaryAboveMedia ? <div className="mt-5">{summarySlot}</div> : null}

        {forecastSlot ? <div id="beach-forecast" className="mt-5 scroll-mt-20">{forecastSlot}</div> : null}
        {children}
        {metaItems.length > 0 || beach.best_conditions_prose ? (
        <details className="mt-6 border-t border-[#11100D]/30 pt-4">
          <summary className="cursor-pointer text-base font-bold focus-visible:outline focus-visible:outline-2">About this spot · ratings &amp; ideal conditions</summary>
        {metaItems.length > 0 ? (
        <div className="flex flex-wrap items-center gap-4 md:gap-6 mt-5">
          {metaItems.map((item, i) => (
            <Fragment key={item.key}>
              {i > 0 ? <Divider /> : null}
              {item}
            </Fragment>
          ))}
        </div>
        ) : null}

        {/* Hero prose sits in the left column so it fills the space beside the
            taller photo/map stack rather than leaving dead cream paper there. */}
        {beach.best_conditions_prose && (
          <p
            className="mt-6"
            style={{
              fontFamily: "var(--font-sans), sans-serif",
              fontWeight: 400,
              fontSize: 17,
              color: "#11100D",
              lineHeight: 1.5,
              maxWidth: "68ch",
            }}
          >
            {beach.best_conditions_prose}
          </p>
        )}
        </details>
        ) : null}
      </div>

      {heroShowsImagery ? (
      <details className="mt-4"><summary className="cursor-pointer text-base font-bold focus-visible:outline focus-visible:outline-2">Spot map</summary><TapedMap
        beachName={beach.name}
        locationName={locationName || beach.name}
        lat={beach.lat}
        lon={beach.lon}
        aspectDeg={beach.aspect_deg}
        breakType={beach.break_type}
        features={beach.features}
      /></details>
      ) : null}
      </div>
    </section>
  );
}

function Divider() {
  return <span className="hidden md:inline-block" style={{ width: 1, height: 38, background: "rgba(17,16,13,0.25)" }} aria-hidden />;
}

function MetaItem({ icon, label, sub }: { icon: React.ReactNode; label: string; sub?: string }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <div style={{ height: 30, display: "flex", alignItems: "center" }}>{icon}</div>
      <span style={{ fontFamily: "var(--font-mono), monospace", fontSize: 11, letterSpacing: "0.14em", textTransform: "uppercase", color: "#11100D", fontWeight: 700 }}>
        {label}
        {sub && <span style={{ opacity: 0.55 }}> {sub}</span>}
      </span>
    </div>
  );
}

function RatingStamp({ rating, filled }: { rating: string; filled: number }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div
        className="rot-neg"
        style={{
          width: 56,
          height: 56,
          borderRadius: "50%",
          border: "2.5px solid #11100D",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "var(--font-zine-display), 'Space Grotesk', sans-serif",
          fontSize: 22,
          color: "#8A5E00",
          fontWeight: 900,
          position: "relative",
          filter: "url(#zine-rough-edge)",
          background: "rgba(244,235,216,0.6)",
        }}
      >
        {rating}
        <span style={{ position: "absolute", inset: 4, border: "1.5px solid #11100D", borderRadius: "50%", opacity: 0.5 }} aria-hidden />
      </div>
      <div className="flex gap-0.5" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <DoodleStar key={i} size={10} color="#8A5E00" filled={i < filled} />
        ))}
      </div>
      <span style={{ fontFamily: "var(--font-mono), monospace", fontSize: 9, letterSpacing: "0.16em", textTransform: "uppercase", fontWeight: 700 }}>RATING</span>
    </div>
  );
}

function ReviewCircle({ count }: { count: number }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div
        style={{
          width: 50,
          height: 50,
          borderRadius: "50%",
          border: "2.5px solid #11100D",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "var(--font-zine-display), 'Space Grotesk', sans-serif",
          fontSize: count > 99 ? 14 : 18,
          color: "#11100D",
          fontWeight: 900,
          filter: "url(#zine-rough-edge)",
        }}
      >
        {count > 999 ? "999+" : count}
      </div>
      <span style={{ fontFamily: "var(--font-mono), monospace", fontSize: 9, letterSpacing: "0.16em", textTransform: "uppercase", fontWeight: 700 }}>REVIEWS</span>
    </div>
  );
}

function TapedMap({
  beachName,
  locationName,
  lat,
  lon,
  aspectDeg,
  breakType,
  features,
}: {
  beachName: string;
  locationName: string;
  lat?: number | null;
  lon?: number | null;
  aspectDeg?: number | null;
  breakType?: string | null;
  features?: string[] | null;
}) {
  return (
    <div className="relative flex flex-col gap-3 md:gap-3.5">
      {/* Map doodle with location stamp */}
      <div className="relative" style={{ marginTop: 4 }}>
        <span className="tape tl" aria-hidden />
        <span className="tape br" aria-hidden />
        <div className="absolute z-10" style={{ top: 10, left: -10 }} aria-hidden>
          <div
            className="label-black"
            style={{
              background: "#F4EBD8",
              color: "#11100D",
              border: "2.5px solid #11100D",
              boxShadow: "2px 3px 0 rgba(0,0,0,0.25)",
              fontSize: 13,
            }}
          >
            {beachName.toUpperCase()}
            <br />
            <span style={{ fontSize: 11, opacity: 0.8, letterSpacing: "0.1em" }}>{locationName.toUpperCase()}</span>
          </div>
        </div>
        <MapDoodle
          height={380}
          beachName={beachName}
          locationName={locationName}
          lat={lat}
          lon={lon}
          aspectDeg={aspectDeg}
          breakType={breakType}
          features={features}
        />
      </div>
    </div>
  );
}

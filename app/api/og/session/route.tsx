import { jpegResponse } from "@/lib/seo/og-image";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { type NextRequest, type NextResponse } from "next/server";

import { buildSmartQrHandoffUrl } from "@/lib/constants/app-handoff";
import { createQrCodeDataUri } from "@/app/api/og/_components/install-share-card";
import {
  localDayOf,
  parseShareDate,
  shareCardDateStamp,
  shareCardFacts,
  shareCardNote,
  shareCardBeachName,
  breakTtLigature,
  shareCardWaveSize,
} from "@/lib/share/session-share-card-copy";
import {
  checkedSharePhoto,
  sharePhotoCredit,
} from "@/lib/share/session-share-photos";
import {
  loadShareTideDay,
  shareTidePath,
  type ShareTideDay,
} from "@/lib/share/session-share-tide";
import {
  lookupPublicSessionShare,
  lookupShareBeachByName,
  sessionIdFromShareUrl,
  type ShareBeach,
} from "@/lib/share/public-session-share-record";
import { withRateLimit } from "@/lib/middleware/api-wrappers";
import { sessionRatingStars } from "@/lib/share/session-rating";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";
import { createPublicReadClient } from "@/lib/supabase/server";
import { isProgrammingError } from "@/lib/seo/sub-page-data-availability";
import type { TideSeriesClient } from "@/lib/services/tide-series-loader";

export const runtime = "nodejs";

// A card with no session id is built only from its URL, so it can be cached for a day.
const URL_ONLY_CACHE =
  "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800";
// A card tied to a session id shows stored data that can change (rating, is_public, deleted_at).
const SESSION_CACHE =
  "public, max-age=300, s-maxage=300, stale-while-revalidate=60";

const WIDTH = 1080;
const HEIGHT = 1920;

// Zine paper tokens (app/styles/zine.css, docs/STYLE_GUIDE.md).
const PAPER = "#F4EBD8";
const PAPER_LIGHT = "#FBF6EA";
const INK = "#11100D";
const INK_SOFT = "#2B2822";
const INK_MUTED = "#4A463D";
const ORANGE_INK = "#AA4918";

const WORDMARK_FILE = "quiver-wordmark.png";

const FONT_FILES = [
  { name: "SpaceGrotesk", file: "SpaceGrotesk/SpaceGrotesk-Bold.ttf", weight: 700 },
  { name: "SpaceGrotesk", file: "SpaceGrotesk/SpaceGrotesk-Medium.ttf", weight: 500 },
  { name: "DMSans", file: "DMSans/DMSans-Regular.ttf", weight: 400 },
  { name: "SpaceMono", file: "SpaceMono/SpaceMono-Regular.ttf", weight: 400 },
  { name: "SpaceMono", file: "SpaceMono/SpaceMono-Bold.ttf", weight: 700 },
] as const;

type ShareFont = {
  name: string;
  data: ArrayBuffer;
  weight: 400 | 500 | 700;
  style: "normal";
};

/**
 * A read that failed for a reason that can pass (network, timeout, a file missing from the
 * bundle). The card still renders, but it is not cached, so the next request can get it whole.
 */
interface ReadFaults {
  count: number;
}

/**
 * Node fetch reports a failed connection as "fetch failed" and a body cut off mid-read as
 * "terminated"; other TypeErrors are code faults.
 */
function isFetchFailure(error: unknown): boolean {
  return error instanceof TypeError && (error.message === "fetch failed" || error.message === "terminated");
}

/**
 * Files the card reads from the function bundle. Each read keeps a fixed folder in its path, so the
 * build traces only that folder; a path made from "public" and a variable would trace all of public/.
 */
function fontFilePath(file: string): string {
  return path.join(process.cwd(), "public", "fonts", file);
}

function shareCardFilePath(file: string): string {
  return path.join(process.cwd(), "public", "images", "share-cards", path.basename(file));
}

async function readBundledFile(file: string, faults: ReadFaults): Promise<Buffer | null> {
  try {
    return await readFile(file);
  } catch (error) {
    // A file the bundle lacks is left out; a code fault still fails the card.
    if (isProgrammingError(error)) throw error;
    faults.count += 1;
    return null;
  }
}

async function loadFonts(faults: ReadFaults): Promise<ShareFont[]> {
  const loaded = await Promise.all(
    FONT_FILES.map(async (font): Promise<ShareFont | null> => {
      const bytes = await readBundledFile(fontFilePath(font.file), faults);
      if (!bytes) return null;
      const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      return { name: font.name, data, weight: font.weight, style: "normal" };
    }),
  );
  return loaded.filter((font): font is ShareFont => font !== null);
}

const IMAGE_READ_TIMEOUT_MS = 5000;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;

type CoverSize = { width: number; height: number };

/**
 * A picture as a data URI, so a missing or broken file drops to the next picture instead of
 * breaking the image stream. A cover size crops and re-encodes it.
 */
async function imageDataUri(bytes: Buffer, type: string, cover?: CoverSize): Promise<string | null> {
  if (bytes.length === 0 || bytes.length > IMAGE_MAX_BYTES) return null;
  if (!cover) return `data:${type};base64,${bytes.toString("base64")}`;
  try {
    const jpeg = await sharp(bytes, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(cover.width, cover.height, { fit: "cover" })
      .jpeg({ quality: 85 })
      .toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch (error) {
    // A file that cannot be decoded gives no picture; a code fault still fails the card.
    if (isProgrammingError(error)) throw error;
    return null;
  }
}

/** The surfer's own photo, read from storage. A missing file (404, not a picture) is no fault. */
async function readRemoteImage(url: string, faults: ReadFaults, cover?: CoverSize): Promise<string | null> {
  let response: Response;
  let bytes: Buffer;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(IMAGE_READ_TIMEOUT_MS),
      redirect: "error",
    });
    if (response.status >= 500) {
      faults.count += 1;
      return null;
    }
    const type = response.headers.get("content-type") ?? "";
    const length = Number(response.headers.get("content-length") ?? 0);
    if (!response.ok || !type.startsWith("image/") || length > IMAGE_MAX_BYTES) return null;
    bytes = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    // A network failure or timeout gives no picture; a code fault still fails the card.
    if (isProgrammingError(error) && !isFetchFailure(error)) throw error;
    faults.count += 1;
    return null;
  }
  return imageDataUri(bytes, response.headers.get("content-type") ?? "", cover);
}

/** A checked break photo or the wordmark, from public/images/share-cards/. */
async function readShareCardImage(file: string, faults: ReadFaults, cover?: CoverSize): Promise<string | null> {
  const bytes = await readBundledFile(shareCardFilePath(file), faults);
  return bytes ? imageDataUri(bytes, file.endsWith(".png") ? "image/png" : "image/jpeg", cover) : null;
}

const TRUSTED_IMAGE_HOSTS = new Set(["cdn.quiversurf.app"]);
/** The surfer's own session photos. Beach photos in other buckets are not checked for the card. */
const SESSION_MEDIA_PREFIX = "/storage/v1/object/public/session-media/";
/** The app writes session photo links through the custom Supabase domain (EXPO_PUBLIC_SUPABASE_URL). */
const SUPABASE_CUSTOM_HOST = "auth.quiversurf.app";

function configuredSupabaseStorageHost(): string | null {
  const value = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!value) return null;

  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isSessionMediaUrl(url: URL): boolean {
  const hostname = url.hostname.toLowerCase();
  const storageHost = hostname === SUPABASE_CUSTOM_HOST || hostname === configuredSupabaseStorageHost();
  return storageHost && url.pathname.startsWith(SESSION_MEDIA_PREFIX);
}

/** Only the surfer's own session photo; any other URL gives no background. */
function trustedBackgroundUrl(value: string | null): string {
  if (!value) return "";

  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return "";
    if (TRUSTED_IMAGE_HOSTS.has(url.hostname.toLowerCase()) || isSessionMediaUrl(url)) {
      return url.toString();
    }
  } catch {
    return "";
  }

  return "";
}

/** The install card for a fault. Never cached, so the next request can render the session card. */
function renderFallback(): ImageResponse {
  const response = renderFallbackImage();
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function renderFallbackImage(): ImageResponse {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: PAPER,
          color: INK,
          fontFamily: "SpaceGrotesk, system-ui, sans-serif",
        }}
      >
        <div style={{ fontSize: 86, fontWeight: 700, display: "flex" }}>
          Get Quiver
        </div>
        <div
          style={{
            fontSize: 34,
            fontWeight: 700,
            color: INK_MUTED,
            marginTop: 18,
            display: "flex",
          }}
        >
          Free surf forecasts, alerts, and session tracking.
        </div>
      </div>
    ),
    { width: WIDTH, height: HEIGHT },
  );
}

function truncate(value: string, max: number): string {
  if (!value) return "";
  return value.length > max ? `${value.substring(0, Math.max(0, max - 1))}…` : value;
}

type ShareHero =
  | { kind: "photo"; src: string; alt: string; credit: string }
  | { kind: "tide"; tide: ShareTideDay; label: string }
  | null;

interface SessionShareCardProps {
  beach: string;
  /** City and state of the beach row; empty when the card has no beach row. */
  place: string;
  /** The surfer's own 1-5 rating; null hides the stars. */
  stars: number | null;
  size: string;
  board: string;
  date: string;
  dateStamp: string;
  windLabel: string;
  windSpeed: string;
  /** The surfer's own note, whole or cut at a sentence end. */
  tagline: string;
  bg: string;
  hero: ShareHero;
  wordmarkSrc: string;
  qrImageSrc: string;
}

// Drawn as a path: a font glyph star depends on the font.
function ShareStar({ filled }: { filled: boolean }) {
  return (
    <svg width="54" height="54" viewBox="0 0 24 24">
      <path
        d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"
        fill={filled ? ORANGE_INK : "none"}
        stroke={ORANGE_INK}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const HERO_WIDTH = 946;
const HERO_HEIGHT = 660;
const HERO_BORDER = 8;
const HERO_INNER_WIDTH = HERO_WIDTH - HERO_BORDER * 2;
const HERO_INNER_HEIGHT = HERO_HEIGHT - HERO_BORDER * 2;

function hourLabel(hour: number): string {
  if (hour === 0 || hour === 24) return "12A";
  if (hour === 12) return "12P";
  return hour < 12 ? `${hour}A` : `${hour - 12}P`;
}

function TideHero({ tide, label }: { tide: ShareTideDay; label: string }) {
  const left = 44;
  const right = HERO_INNER_WIDTH - 44;
  const top = 128;
  const bottom = HERO_INNER_HEIGHT - 84;
  const heights = tide.points.map((point) => point.heightFt);
  const min = Math.min(...heights);
  const max = Math.max(...heights);
  const pad = Math.max(0.3, (max - min) * 0.12);
  const x = (hour: number): number => left + (hour / tide.hours) * (right - left);
  const y = (heightFt: number): number =>
    bottom - ((heightFt - (min - pad)) / (max + pad - (min - pad))) * (bottom - top);
  const line = shareTidePath(tide.points, { x, y });
  const last = tide.points[tide.points.length - 1];
  const area = `${line} L${x(last.hour).toFixed(1)},${bottom} L${x(tide.points[0].hour).toFixed(1)},${bottom} Z`;

  return (
    <div
      style={{
        position: "relative",
        width: HERO_INNER_WIDTH,
        height: HERO_INNER_HEIGHT,
        display: "flex",
        background: PAPER_LIGHT,
      }}
    >
      <svg
        width={HERO_INNER_WIDTH}
        height={HERO_INNER_HEIGHT}
        viewBox={`0 0 ${HERO_INNER_WIDTH} ${HERO_INNER_HEIGHT}`}
        style={{ position: "absolute", left: 0, top: 0 }}
      >
        <path d={area} fill={INK} fillOpacity="0.07" />
        <line x1={left} y1={bottom} x2={right} y2={bottom} stroke={INK} strokeOpacity="0.3" strokeWidth="2" />
        <path d={line} fill="none" stroke={INK} strokeWidth="6" strokeLinejoin="round" strokeLinecap="round" />
        {tide.turns.map((turn) => (
          <circle key={`${turn.kind}-${turn.hour}`} cx={x(turn.hour)} cy={y(turn.heightFt)} r="10" fill={INK} />
        ))}
      </svg>
      <div
        style={{
          position: "absolute",
          left,
          top: 44,
          display: "flex",
          fontFamily: "SpaceMono",
          fontSize: 27,
          letterSpacing: 2.5,
          color: INK_MUTED,
        }}
      >
        {label}
      </div>
      {tide.turns.map((turn) => (
        <div
          key={`label-${turn.kind}-${turn.hour}`}
          style={{
            position: "absolute",
            left: Math.min(Math.max(x(turn.hour) - 80, left - 20), right - 140),
            top: turn.kind === "high" ? y(turn.heightFt) - 64 : y(turn.heightFt) + 22,
            width: 160,
            display: "flex",
            justifyContent: "center",
            fontFamily: "SpaceMono",
            fontWeight: 700,
            fontSize: 29,
            color: INK,
          }}
        >
          {`${turn.heightFt.toFixed(1)} ft`}
        </div>
      ))}
      {[0, 6, 12, 18, 24].map((hour, index) => (
        <div
          key={`hour-${hour}`}
          style={{
            position: "absolute",
            left: x(tide.clock[index]) - 40,
            top: bottom + 16,
            width: 80,
            display: "flex",
            justifyContent: hour === 0 ? "flex-start" : hour === 24 ? "flex-end" : "center",
            marginLeft: hour === 0 ? 40 : 0,
            marginRight: hour === 24 ? 40 : 0,
            fontFamily: "SpaceMono",
            fontSize: 24,
            color: INK_MUTED,
          }}
        >
          {hourLabel(hour)}
        </div>
      ))}
    </div>
  );
}

function SessionShareCard({
  beach,
  place,
  stars,
  size,
  board,
  dateStamp,
  windLabel,
  windSpeed,
  tagline,
  hero,
  wordmarkSrc,
  qrImageSrc,
}: SessionShareCardProps) {
  const waveSize = shareCardWaveSize(size);
  const facts = shareCardFacts({ windLabel, windSpeed, board });
  const titleSize = hero
    ? beach.length > 34 ? 60 : beach.length > 20 ? 76 : 91
    : beach.length > 20 ? 88 : 120;
  const noteSize = tagline.length > 180 ? 34 : tagline.length > 100 ? 38 : 43;

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        padding: "53px 59px 48px",
        background: PAPER,
        color: INK,
        fontFamily: "DMSans",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          height: 75,
        }}
      >
        {wordmarkSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={wordmarkSrc} alt="Quiver" width={220} height={58} style={{ width: 220, height: 58 }} />
        ) : (
          <div style={{ display: "flex" }} />
        )}
        {dateStamp ? (
          <div style={{ display: "flex", fontFamily: "SpaceMono", fontSize: 29, letterSpacing: 2.7 }}>
            {dateStamp}
          </div>
        ) : null}
      </div>

      {hero ? (
        <div
          style={{
            marginTop: 43,
            width: HERO_WIDTH,
            height: HERO_HEIGHT,
            display: "flex",
            flexShrink: 0,
            border: `${HERO_BORDER}px solid ${INK}`,
            borderRadius: "43px 16px 48px 21px",
            boxShadow: `16px 16px 0 ${INK}`,
            overflow: "hidden",
            background: INK,
          }}
        >
          {hero.kind === "photo" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={hero.src}
              alt={hero.alt}
              width={HERO_INNER_WIDTH}
              height={HERO_INNER_HEIGHT}
              style={{ width: HERO_INNER_WIDTH, height: HERO_INNER_HEIGHT, objectFit: "cover" }}
            />
          ) : (
            <TideHero tide={hero.tide} label={hero.label} />
          )}
        </div>
      ) : null}
      {hero?.kind === "photo" && hero.credit ? (
        <div
          style={{
            marginTop: 27,
            display: "flex",
            justifyContent: "flex-end",
            fontFamily: "SpaceMono",
            fontSize: 24,
            color: INK_MUTED,
          }}
        >
          {hero.credit}
        </div>
      ) : null}

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          flex: 1,
          justifyContent: hero ? "flex-start" : "center",
        }}
      >
        {beach ? (
          <div
            style={{
              marginTop: hero?.kind === "photo" && hero.credit ? 32 : 64,
              display: "flex",
              fontFamily: "SpaceGrotesk",
              fontWeight: 700,
              fontSize: titleSize,
              lineHeight: 1.02,
              letterSpacing: -1.3,
            }}
          >
            {breakTtLigature(beach)}
          </div>
        ) : null}
        {place ? (
          <div style={{ marginTop: 16, display: "flex", fontSize: 35, color: INK_MUTED }}>
            {place}
          </div>
        ) : null}

        {waveSize || stars !== null ? (
          <div
            style={{
              marginTop: 43,
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "space-between",
            }}
          >
            {waveSize ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-end",
                  fontFamily: "SpaceGrotesk",
                  fontWeight: 700,
                  fontSize: 149,
                  lineHeight: 0.9,
                  letterSpacing: -2.7,
                }}
              >
                {waveSize.value}
                <span style={{ fontSize: 59, letterSpacing: 0, marginLeft: 12, marginBottom: 10 }}>
                  {waveSize.unit}
                </span>
              </div>
            ) : (
              <div style={{ display: "flex" }} />
            )}
            {stars !== null ? (
              <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
                {Array.from({ length: 5 }, (_, index) => (
                  <ShareStar key={index} filled={index < stars} />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {facts ? (
          <div style={{ marginTop: 21, display: "flex", fontSize: 35, lineHeight: 1.35, color: INK_SOFT }}>
            {facts}
          </div>
        ) : null}

        {tagline ? (
          <div
            style={{
              marginTop: 37,
              display: "flex",
              fontFamily: "SpaceGrotesk",
              fontWeight: 500,
              fontSize: noteSize,
              lineHeight: 1.35,
            }}
          >
            {`“${breakTtLigature(tagline)}”`}
          </div>
        ) : null}
      </div>

      <div
        style={{
          marginTop: 24,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderTop: `4px solid ${INK}`,
          paddingTop: 24,
        }}
      >
        <div style={{ display: "flex", fontFamily: "SpaceMono", fontSize: 29 }}>quiversurf.app</div>
        <div
          style={{
            width: 128,
            height: 128,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            border: `4px solid ${INK}`,
            borderRadius: 10,
            background: "#FFFFFF",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qrImageSrc} alt="" width={110} height={110} style={{ width: 110, height: 110 }} />
        </div>
      </div>
    </div>
  );
}

function placeLine(beach: ShareBeach | null): string {
  if (!beach) return "";
  return [beach.city, beach.state].filter(Boolean).join(", ");
}

async function resolveHero(params: {
  bg: string;
  shareBeach: ShareBeach | null;
  day: ReturnType<typeof parseShareDate>;
  faults: ReadFaults;
}): Promise<ShareHero> {
  const cover = { width: HERO_INNER_WIDTH, height: HERO_INNER_HEIGHT };
  const ownPhoto = params.bg ? await readRemoteImage(params.bg, params.faults, cover) : null;
  if (ownPhoto) return { kind: "photo", src: ownPhoto, alt: "", credit: "" };

  const photo = checkedSharePhoto(params.shareBeach?.id);
  const checkedPhoto = photo ? await readShareCardImage(photo.src, params.faults, cover) : null;
  if (photo && checkedPhoto) {
    return { kind: "photo", src: checkedPhoto, alt: photo.alt, credit: sharePhotoCredit(photo) };
  }

  const beach = params.shareBeach;
  if (!beach?.timeZone || !params.day) return null;
  try {
    const tide = await loadShareTideDay(
      createPublicReadClient() as unknown as TideSeriesClient,
      beach.id,
      params.day,
      beach.timeZone,
    );
    if (!tide) return null;
    // "THU · DEC 17 · 2026" → "TIDE · DEC 17"
    const monthDay = shareCardDateStamp(params.day).split(" · ")[1];
    return { kind: "tide", tide, label: `TIDE · ${monthDay}` };
  } catch (error) {
    // A failed or slow tide read leaves the card without a picture, never with a stand-in.
    if (isProgrammingError(error)) throw error;
    params.faults.count += 1;
    return null;
  }
}

async function renderSessionShareCard(request: NextRequest): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const useJpeg = searchParams.get("format") === "jpeg";
  try {
    const param = (name: string): string => searchParams.get(name) || "";
    const requestHost = new URL(request.url).host;
    const sessionId = sessionIdFromShareUrl(
      searchParams.get("shareUrl"),
      requestHost,
    );
    const lookup = sessionId ? await lookupPublicSessionShare(sessionId) : null;
    const stored = lookup?.status === "found" ? lookup.record : null;
    // A public session's stored values win over the URL: installed native builds send
    // "Fair"/3 stars for an unrated session. When the read fails, nothing proves the URL's
    // rating is real, so the card shows none.
    const stars = stored
      ? stored.rating
      : lookup?.status === "error"
        ? null
        : sessionRatingStars(searchParams.get("stars"));
    const beach = shareCardBeachName(stored?.beach || param("beach"));
    const size = truncate(stored ? stored.waveHeight : param("size"), 24);
    const board = truncate(
      stored && !stored.hasBoard ? "" : param("board"),
      34,
    );
    const windLabel = truncate(
      stored ? stored.windLabel : param("windLabel"),
      28,
    );
    const windSpeed = truncate(
      stored ? stored.windSpeed : param("windSpeed"),
      18,
    );
    const tagline = shareCardNote(stored?.tagline || param("tagline"));
    const date = truncate(stored?.date || param("date"), 32);
    const bg = trustedBackgroundUrl(searchParams.get("bg"));
    const shareBeach =
      stored?.shareBeach ?? (stored ? null : await lookupShareBeachByName(beach));
    const day = stored?.arrivalIso
      ? localDayOf(stored.arrivalIso, stored.shareBeach?.timeZone)
      : parseShareDate(date);

    const qrValue = buildSmartQrHandoffUrl({
      source: "share_card",
      surface: "og_session_card",
      placement: "session_share_qr",
      qr_id: "session_share_card",
      target: "download",
      utm_content: "session_card",
    });
    const faults: ReadFaults = { count: 0 };
    const [qrImageSrc, hero, fonts, wordmarkSrc] = await Promise.all([
      createQrCodeDataUri(qrValue),
      resolveHero({ bg, shareBeach, day, faults }),
      loadFonts(faults),
      readShareCardImage(WORDMARK_FILE, faults),
    ]);

    const response = new ImageResponse(
      <SessionShareCard
        beach={beach}
        place={placeLine(shareBeach)}
        stars={stars}
        size={size}
        board={board}
        date={date}
        dateStamp={shareCardDateStamp(day)}
        windLabel={windLabel}
        windSpeed={windSpeed}
        tagline={tagline}
        bg={bg}
        hero={hero}
        wordmarkSrc={wordmarkSrc ?? ""}
        qrImageSrc={qrImageSrc}
      />,
      { width: WIDTH, height: HEIGHT, ...(fonts.length > 0 ? { fonts } : {}) },
    );

    response.headers.set(
      "Cache-Control",
      faults.count > 0 || lookup?.status === "error"
        ? "no-store"
        : !lookup
          ? URL_ONLY_CACHE
          : SESSION_CACHE,
    );
    return useJpeg ? await jpegResponse(response) : response;
  } catch {
    const fallback = renderFallback();
    return useJpeg ? jpegResponse(fallback) : fallback;
  }
}

// ImageResponse is a plain Response; the wrapper only reads and sets its headers.
const handleGet = withRateLimit(
  renderSessionShareCard as (request: NextRequest) => Promise<NextResponse>,
  "public-default",
);

export const GET = withErrorNoStore(handleGet, "/api/og/session");

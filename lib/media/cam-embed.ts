import { isBlockedCameraUrl } from "@/lib/media/camera-provider-policy";
import { hlsProxyPath } from "@/lib/media/hls-path";
import { findLicensedCamOverride } from "@/lib/media/licensed-cam-overrides";

export type CamEmbedIntent =
  | { kind: "none" }
  | { kind: "iframe"; src: string; title?: string; allow?: string }
  | { kind: "video"; src: string }
  | { kind: "hls"; src: string }
  | { kind: "hdontap"; pageUrl: string }
  | { kind: "external"; pageUrl: string; provider: string };

export function isWebCamPlaybackUnverified(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    // EarthCam pages can permit framing while the signed-out video stays blank.
    const hostname = new URL(url).hostname.replace(/^www\./, "").replace(/\.$/, "");
    return hostname === "earthcam.com";
  } catch {
    return false;
  }
}

/**
 * Returns a browser-navigable URL for "Open cam" links.
 * Returns null for .m3u8 URLs (not useful in a browser tab) and invalid URLs.
 */
export function getViewableUrl(url: string | null | undefined): string | null {
  if (!url || isBlockedCameraUrl(url)) return null;
  try {
    const u = new URL(url);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) return null;
    if (/\.m3u8$/i.test(u.pathname)) return null;
    return url;
  } catch {
    return null;
  }
}

/** Route CORS-blocked HLS hosts through our proxy */
export function toProxiedHlsUrl(url: string): string | null {
  if (isBlockedCameraUrl(url)) return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "watch.hdrelay.io") {
      return hlsProxyPath(parsed);
    }
    return url;
  } catch {
    return url;
  }
}

export function buildCamEmbed(url: string | null | undefined): CamEmbedIntent {
  if (!url || isBlockedCameraUrl(url)) return { kind: "none" };
  let href = "";
  try {
    const u = new URL(url);
    // Only allow http(s) URLs — reject javascript:, data:, etc.
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return { kind: "none" };
    }
    href = u.href;

    // YouTube
    if (href.includes("youtube.com/watch") || href.includes("youtu.be/")) {
      const id = href.includes("youtu.be/")
        ? u.pathname.slice(1)
        : u.searchParams.get("v");
      if (id) {
        return {
          kind: "iframe",
          src: `https://www.youtube.com/embed/${id}?rel=0&autoplay=1&mute=1`,
          title: "Live Cam",
          allow:
            "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share",
        };
      }
    }

    // Vimeo
    if (href.includes("vimeo.com/")) {
      const id = href.split("/").filter(Boolean).pop();
      if (id) return { kind: "iframe", src: `https://player.vimeo.com/video/${id}`, title: "Live Cam" };
    }

    // Direct media
    if (href.endsWith(".mp4") || href.endsWith(".webm") || href.endsWith(".ogg")) {
      return { kind: "video", src: href };
    }

    // HLS — route CORS-blocked hosts through our proxy
    if (/\.m3u8$/i.test(u.pathname)) {
      if (u.hostname === "hls.cdn-surfline.com" || u.hostname === "watch.hdrelay.io") {
        const src = hlsProxyPath(u);
        return src ? { kind: "hls", src } : { kind: "none" };
      }
      return { kind: "hls", src: toProxiedHlsUrl(href) ?? href };
    }

    if (
      u.hostname === "embed.cdn-surfline.com" &&
      u.pathname.startsWith("/cams/")
    ) {
      return {
        kind: "iframe",
        src: href,
        title: "Live Cam",
        allow: "autoplay; fullscreen; picture-in-picture",
      };
    }

    if (
      (u.hostname === "surfline.com" || u.hostname === "www.surfline.com") &&
      u.pathname.startsWith("/surf-report/")
    ) {
      return { kind: "external", pageUrl: href, provider: "Surfline" };
    }

    // OB Hotel webcam (HDRelay-powered) — resolve to HLS stream server-side.
    // Reuses "hdontap" kind since the cam-resolve pipeline handles both providers.
    if (u.hostname === "www.obhotel.com" || u.hostname === "obhotel.com") {
      return { kind: "hdontap", pageUrl: href };
    }

    // Port of Brookings Harbor (HDRelay-powered) — resolve to HLS stream server-side.
    if (
      u.hostname === "www.portofbrookingsharbor.com" ||
      u.hostname === "portofbrookingsharbor.com"
    ) {
      return { kind: "hdontap", pageUrl: href };
    }

    // The Surfers View pages are link-out only unless an explicit licensed
    // override maps the source page to an allowlisted owner/player page.
    if (
      (u.hostname === "thesurfersview.com" ||
        u.hostname === "www.thesurfersview.com") &&
      u.pathname.startsWith("/live-cams/")
    ) {
      const licensedOverride = findLicensedCamOverride(href);
      if (licensedOverride && !isBlockedCameraUrl(licensedOverride.importCameraUrl)) {
        return { kind: "hdontap", pageUrl: licensedOverride.importCameraUrl };
      }
      return { kind: "external", pageUrl: href, provider: "The Surfers View" };
    }

    if (u.hostname === "marriott.ozolio.com" && u.pathname === "/mauna-kea-beach-hotel/") {
      return { kind: "external", pageUrl: href, provider: "Mauna Kea Beach Hotel" };
    }

    // Provider pages stay external until player embedding permission is confirmed.
    const externalProviders: Record<string, string> = {
      "livebeaches.com": "Live Beaches",
      "oceancity.com": "OceanCity.com",
      "njbeachcams.com": "NJ Beach Cams",
      "flaglersurf.com": "Flagler Surf",
      "corollalightresort.com": "Corolla Light Resort",
      "7thstreetsurfshop.com": "7th Street Surf Shop",
      "hilton.com": "Hilton",
      "ozolio.com": "Ozolio",
      "brenneckes.com": "Brennecke’s",
      "napilisunset.com": "Napili Sunset",
      "sigward.com": "Muir Beach Webcam",
      "video.nest.com": "Nest",
      "vbbound.com": "Virginia Beach Bound",
      // The district approved a plain link to its cam page only (December 2026).
      "lwwd.org": "Leucadia Wastewater District",
    };
    const hostname = u.hostname.replace(/^www\./, "");
    if (Object.hasOwn(externalProviders, hostname)) {
      return { kind: "external", pageUrl: href, provider: externalProviders[hostname] };
    }

    // Default iframe attempt (may be blocked)
    return { kind: "iframe", src: href, title: "Live Cam", allow: "autoplay" };
  } catch {
    // If URL parsing fails, don't render — prevents unvalidated URI injection
    return { kind: "none" };
  }
}

/**
 * What a viewer gets after clicking a cam: a player on the beach page, a
 * link to the provider's own page, or no camera at all. Mirrors the branches
 * in components/beach-detail/cams-section.tsx so the cam directory never
 * promises playback the beach page does not give.
 *
 * `embedAllowed` is the iframe preflight result (see cam-embed-preflight.ts):
 * `false` means the beach page hides the iframe; `null` (preflight could not
 * read headers) means the beach page still tries it, so it counts as inline.
 *
 * YouTube resolves to inline here although the web beach page currently shows
 * a click-out to YouTube; that card state is kept by design (quiver#1477).
 */
export type CamPlaybackState =
  | { kind: "inline"; verifiedLive?: true }
  | { kind: "external"; provider: string; pageUrl: string }
  | { kind: "none"; temporary?: true };

export function getCamPlaybackState(
  intent: CamEmbedIntent,
  embedAllowed: boolean | null,
): CamPlaybackState {
  switch (intent.kind) {
    case "external":
      return { kind: "external", provider: intent.provider, pageUrl: intent.pageUrl };
    case "iframe":
      return embedAllowed === false ? { kind: "none" } : { kind: "inline" };
    case "hls":
    case "video":
    case "hdontap":
      return { kind: "inline" };
    case "none":
      return { kind: "none" };
  }
}

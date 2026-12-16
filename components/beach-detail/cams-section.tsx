"use client";

import { getCameraViewLabel } from "@/lib/media/cam-directory";
import { cameraRetryDelayMs } from "@/lib/media/cam-constants";
import { isBlockedCameraUrl } from "@/lib/media/camera-provider-policy";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import {
  CameraOff,
  ExternalLink,
  Loader2,
  PlayCircle,
  RefreshCw,
} from "lucide-react";
import { buildCamEmbed, getViewableUrl, toProxiedHlsUrl } from "@/lib/media/cam-embed";
import {
  getCamThumbnailUrl,
  getYouTubeWatchUrl,
  isYouTubeCameraUrl,
} from "@/lib/media/cam-thumbnail";
import type { BeachSources } from "@/hooks/use-beach-detail-data";
import { useCamPlaybackReport } from "@/hooks/use-cam-playback-report";

const HLSVideoPlayer = dynamic(() => import("./hls-video-player"), {
  ssr: false,
});

interface CamsSectionProps {
  surface?: "home" | "beach_detail";
  sources?: BeachSources | null;
  variant?: "default" | "hero";
  /** Beach name used for accessible video labels, e.g. "Camera at Malibu Surfrider" */
  beachName?: string;
}

export function CamsSection({
  surface = "beach_detail",
  sources,
  variant = "default",
  beachName,
}: CamsSectionProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const directVideoRef = useRef<HTMLVideoElement>(null);
  const [iframeBlocked, setIframeBlocked] = useState(false);
  const [hlsError, setHlsError] = useState(false);
  const [resolvedHlsUrl, setResolvedHlsUrl] = useState<string | null>(null);
  // Counter to re-mount the player on Refresh
  const [playerKey, setPlayerKey] = useState(0);

  const blockedCamera = isBlockedCameraUrl(sources?.camera_url);
  const cameraUrl = blockedCamera ? undefined : sources?.camera_url ?? undefined;

  useEffect(() => {
    setIframeBlocked(false);
    setHlsError(false);
    setResolvedHlsUrl(null);
  }, [cameraUrl]);

  const intent = cameraUrl ? buildCamEmbed(cameraUrl) : null;
  const beachId = sources?.beach_id;
  const directKey = `${intent?.kind === "video" ? intent.src : ""}:${playerKey}`;
  useCamPlaybackReport(directVideoRef, directKey, beachId, surface);
  const viewableUrl = useMemo(() => getViewableUrl(cameraUrl), [cameraUrl]);
  const youtubeThumbnailUrl = useMemo(() => getCamThumbnailUrl(cameraUrl), [cameraUrl]);
  const youtubeClickoutUrl = useMemo(() => {
    if (!isYouTubeCameraUrl(cameraUrl)) return null;
    return getYouTubeWatchUrl(cameraUrl) ?? viewableUrl;
  }, [cameraUrl, viewableUrl]);
  const externalClickoutIntent = intent?.kind === "external" ? intent : null;
  const storedThumbnailUrl = blockedCamera || isBlockedCameraUrl(sources?.cam_thumbnail_url)
    ? null : sources?.cam_thumbnail_url ?? null;
  const partnerCameraPageUrl = intent?.kind === "hdontap" ? intent.pageUrl
    : sources?.resolve_hls && intent?.kind === "iframe" && sources.embed_allowed !== false
      ? intent.src : null;
  // The provider embed still plays when a resolved Surfline stream fails.
  const allowIframe =
    (!partnerCameraPageUrl || hlsError) &&
    intent &&
    intent.kind === "iframe" &&
    iframeBlocked === false &&
    sources?.embed_allowed !== false;

  // Resolve supported partner pages to HLS server-side
  const openCamUrl = intent?.kind === "hdontap" ? null : viewableUrl;
  useEffect(() => {
    if (!partnerCameraPageUrl) return;
    const endpoint = `/api/cam-resolve?url=${encodeURIComponent(partnerCameraPageUrl)}`;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setResolvedHlsUrl(null);
    setHlsError(false);

    async function resolvePartner(canRetry: boolean): Promise<void> {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal });
        if (signal.aborted) return;
        const delay = canRetry ? cameraRetryDelayMs(response) : null;
        if (delay !== null) {
          timer = setTimeout(() => void resolvePartner(false), delay);
          return;
        }
        if (!response.ok) {
          setHlsError(true);
          return;
        }
        const data: { hlsUrl?: string } = await response.json();
        if (signal.aborted) return;
        const src = data.hlsUrl ? toProxiedHlsUrl(data.hlsUrl) : null;
        if (src) setResolvedHlsUrl(src);
        else setHlsError(true);
      } catch {
        if (!signal.aborted) setHlsError(true);
      }
    }

    void resolvePartner(true);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [cameraUrl, partnerCameraPageUrl, playerKey]);

  const handleRefresh = () => {
    setHlsError(false);
    setResolvedHlsUrl(null);
    setIframeBlocked(false);
    setPlayerKey((k) => k + 1);
  };

  const dioramaUrl = isBlockedCameraUrl(sources?.diorama_url) ? null : sources?.diorama_url;

  const dioramaVisual = dioramaUrl ? (
    <div className="relative aspect-video w-full overflow-hidden bg-[#252D6B]">
      {/* Diorama is a decorative AI-generated loop — no informational content */}
      <video
        src={dioramaUrl}
        autoPlay
        loop
        playsInline
        muted
        role="presentation"
        aria-hidden="true"
        className="h-full w-full object-cover"
      />
    </div>
  ) : null;

  const noCamVisual = (
    <div className="flex h-64 flex-col items-center justify-center gap-3 bg-gradient-to-br from-blue-100/80 via-white to-blue-50 text-center">
      <CameraOff className="h-10 w-10 text-ocean-blue" />
      <div className="max-w-sm text-sm text-muted-foreground">
        Live camera unavailable. Know a good angle? Let the crew know.
      </div>
      <Button
        asChild
        size="sm"
        className="bg-ocean-blue text-white hover:bg-ocean-blue/90"
      >
        <a
          href="mailto:support@quiversurf.app?subject=Cam%20suggestion"
          rel="noopener noreferrer"
        >
          Suggest a cam
        </a>
      </Button>
    </div>
  );

  const streamUnavailableVisual = (
    <div className="flex h-64 flex-col items-center justify-center gap-3 bg-gradient-to-br from-blue-100/70 via-white to-blue-50 text-center">
      <CameraOff className="h-10 w-10 text-muted-foreground" />
      <p className="text-sm text-muted-foreground">Live stream unavailable right now</p>
    </div>
  );

  let visual: React.ReactNode;
  // Shared accessible label used across iframe / hdontap / hls / video branches
  // so screen readers hear the spot name instead of a generic "Live Cam" for
  // every beach.
  const camLabel = beachName ? `Camera at ${beachName}` : "Surf camera";
  const viewLabel = getCameraViewLabel(cameraUrl);
  const storedStillVisual = storedThumbnailUrl ? (
    <StaticCamStill
      thumbnailUrl={storedThumbnailUrl}
      camLabel={camLabel}
      eager={variant === "hero"}
    />
  ) : null;

  if (youtubeClickoutUrl) {
    visual = (
      <YouTubeCamClickout
        href={youtubeClickoutUrl}
        thumbnailUrl={youtubeThumbnailUrl}
        camLabel={camLabel}
      />
    );
  } else if (externalClickoutIntent) {
    visual = (
      <ExternalCamClickout
        href={externalClickoutIntent.pageUrl}
        provider={externalClickoutIntent.provider}
        thumbnailUrl={storedThumbnailUrl}
        camLabel={camLabel}
      />
    );
  } else if (allowIframe && intent) {
    visual = (
      <div key={playerKey} className="relative aspect-video w-full overflow-hidden bg-black">
        <iframe
          ref={iframeRef}
          src={intent.src}
          title={intent.title || camLabel}
          allow={intent.allow}
          className="h-full w-full object-cover"
          loading="lazy"
          onError={() => setIframeBlocked(true)}
        />
      </div>
    );
  } else if (partnerCameraPageUrl) {
    visual = hlsError ? (
      storedStillVisual ?? dioramaVisual ?? streamUnavailableVisual
    ) : resolvedHlsUrl ? (
      <HLSVideoPlayer key={playerKey} src={resolvedHlsUrl} title={camLabel}
        beachId={beachId} surface={surface} onError={() => setHlsError(true)} />
    ) : (
      <div className="flex h-64 flex-col items-center justify-center gap-3 bg-gradient-to-br from-blue-100/70 via-white to-blue-50 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin text-ocean-blue" />
        <span className="text-sm">Connecting to live cam…</span>
      </div>
    );
  } else if (intent?.kind === "hls") {
    visual = hlsError
      ? (storedStillVisual ?? dioramaVisual ?? streamUnavailableVisual)
      : <HLSVideoPlayer key={playerKey} src={intent.src} title={camLabel}
          beachId={beachId} surface={surface} onError={() => setHlsError(true)} />;
  } else if (intent?.kind === "video") {
    visual = (
      <div key={playerKey} className="relative aspect-video w-full overflow-hidden bg-black">
        <video
          ref={directVideoRef}
          src={intent.src}
          controls
          autoPlay
          playsInline
          muted
          aria-label={camLabel}
          className="h-full w-full object-cover"
        />
      </div>
    );
  } else if (storedStillVisual) {
    visual = storedStillVisual;
  } else if (dioramaVisual) {
    // No embeddable camera (either no camera_url, or intent.kind === "none") — fall back to diorama
    visual = dioramaVisual;
  } else if (!cameraUrl) {
    visual = noCamVisual;
  } else {
    // Camera exists but can't be embedded and no diorama fallback — hide section entirely
    return null;
  }

  if (variant === "hero") {
    return (
      <div className="relative aspect-[4/5] w-full overflow-hidden sm:aspect-video [&>div]:h-full [&>div]:!aspect-auto">
        {visual}
        {viewLabel && (
          <span className="pointer-events-none absolute left-2 top-2 bg-black/75 px-2 py-1 text-xs text-white">{viewLabel}</span>
        )}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-3xl border border-blue-100/60 bg-white/95 shadow-lg">
      {visual}
      {viewLabel && <p className="px-4 py-2 text-sm text-muted-foreground">{viewLabel}</p>}
      {!youtubeClickoutUrl && !externalClickoutIntent && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-blue-100/60 bg-blue-50/70 px-4 py-3 text-sm">
          <span className="text-muted-foreground">
            Refresh for the latest frame or open the feed in a new tab.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleRefresh}
              className="text-ocean-blue hover:bg-ocean-blue/10"
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              Refresh
            </Button>
            {openCamUrl ? (
              <Button
                asChild
                size="sm"
                className="bg-ocean-blue text-white hover:bg-ocean-blue/90"
              >
                <a href={openCamUrl} target="_blank" rel="noopener noreferrer">
                  Open cam
                </a>
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function StaticCamStill({
  thumbnailUrl,
  camLabel,
  eager = false,
}: {
  thumbnailUrl: string;
  camLabel: string;
  eager?: boolean;
}) {
  return (
    <div className="relative aspect-video w-full overflow-hidden bg-[#11100D]">
      <Image
        src={thumbnailUrl}
        alt={`${camLabel} still frame`}
        width={640}
        height={360}
        sizes="(min-width: 768px) 40vw, 100vw"
        loading={eager ? "eager" : "lazy"}
        className="h-full w-full object-cover opacity-80 saturate-[0.95]"
      />
      <div className="absolute inset-0 bg-black/35" aria-hidden />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-5 text-center">
        <CameraOff className="h-10 w-10 text-white drop-shadow" aria-hidden />
        <p className="rounded-full bg-black/55 px-4 py-2 text-sm font-medium text-white">
          Live stream unavailable right now
        </p>
      </div>
    </div>
  );
}

function ExternalCamClickout({
  href,
  provider,
  thumbnailUrl,
  camLabel,
}: {
  href: string;
  provider: string;
  thumbnailUrl: string | null;
  camLabel: string;
}) {
  return (
    <div className="relative aspect-video w-full overflow-hidden bg-[#11100D]">
      {thumbnailUrl ? (
        <Image
          src={thumbnailUrl}
          alt=""
          width={640}
          height={360}
          sizes="(min-width: 768px) 40vw, 100vw"
          className="h-full w-full object-cover opacity-75 saturate-[0.95]"
        />
      ) : null}
      <div className="absolute inset-0 bg-black/45" aria-hidden />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center">
        <PlayCircle className="h-12 w-12 text-white drop-shadow" aria-hidden />
        <Button
          asChild
          size="sm"
          className="bg-[#F78E42] text-[#11100D] shadow-[3px_4px_0_rgba(0,0,0,0.35)] hover:bg-[#F78E42]/90"
        >
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${camLabel}: open camera on ${provider}`}
          >
            Open camera on {provider}
            <ExternalLink className="ml-1 h-4 w-4" aria-hidden />
          </a>
        </Button>
      </div>
    </div>
  );
}

function YouTubeCamClickout({
  href,
  thumbnailUrl,
  camLabel,
}: {
  href: string;
  thumbnailUrl: string | null;
  camLabel: string;
}) {
  return (
    <div className="relative aspect-video w-full overflow-hidden bg-[#11100D]">
      {thumbnailUrl ? (
        <Image
          src={thumbnailUrl}
          alt=""
          width={640}
          height={360}
          sizes="(min-width: 768px) 40vw, 100vw"
          className="h-full w-full object-cover opacity-70 saturate-[0.9]"
        />
      ) : null}
      <div className="absolute inset-0 bg-black/45" aria-hidden />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center">
        <PlayCircle className="h-12 w-12 text-white drop-shadow" aria-hidden />
        <Button
          asChild
          size="sm"
          className="bg-[#F78E42] text-[#11100D] shadow-[3px_4px_0_rgba(0,0,0,0.35)] hover:bg-[#F78E42]/90"
        >
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${camLabel}: open camera on YouTube`}
          >
            Open camera on YouTube
            <ExternalLink className="ml-1 h-4 w-4" aria-hidden />
          </a>
        </Button>
      </div>
    </div>
  );
}

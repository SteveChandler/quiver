import { useCallback, useEffect, useRef } from "react";
import { useDataFetcher } from "@/hooks/use-data-fetcher";
import { cameraRetryDelayMs } from "@/lib/media/cam-constants";

export interface BeachSources {
  beach_id?: string;
  camera_url?: string | null;
  resolve_hls?: boolean;
  cam_unavailable?: boolean;
  web_cam_unavailable?: boolean;
  cam_thumbnail_url?: string | null;
  embed_allowed?: boolean | null;
  diorama_url?: string | null;
}

interface SourceRead {
  requestedId: string;
  sources: BeachSources | null;
  retryMs?: number;
}

export function useBeachSources(beachId: string | null): {
  sources: BeachSources | null;
  error: string | null;
} {
  const retried = useRef(false);
  useEffect(() => {
    retried.current = false;
  }, [beachId]);

  const fetchSources = useCallback(async (): Promise<SourceRead | null> => {
    if (!beachId) return null;
    const res = await fetch(`/api/beaches/${beachId}/sources`, { cache: "no-store" });
    const retryMs = retried.current ? null : cameraRetryDelayMs(res);
    if (retryMs !== null) return { requestedId: beachId, sources: null, retryMs };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    return { requestedId: beachId, sources: json?.data?.sources ?? json?.sources ?? null };
  }, [beachId]);

  const { data, loading, error, retry } = useDataFetcher(fetchSources, { skip: !beachId });
  const current = data?.requestedId === beachId ? data : null;
  useEffect(() => {
    if (!current?.retryMs || loading || retried.current) return;
    const timer = setTimeout(() => {
      retried.current = true;
      retry();
    }, current.retryMs);
    return () => clearTimeout(timer);
  }, [current, loading, retry]);

  return { sources: current?.sources ?? null, error: beachId ? error : null };
}

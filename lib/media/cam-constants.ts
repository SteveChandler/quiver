export const HDRELAY_PLAYER_RE = /HDRelay\.create\(\{[^}]*id\s*:\s*['"]([0-9a-fA-F-]+)['"]/;

export const SURFLINE_EMBED_HOST = "embed.cdn-surfline.com";

const MAX_RETRY_SECONDS = 10;

/** Both camera routes signal temporary coordination failures in whole seconds. */
export function cameraRetryDelayMs(response: Response): number | null {
  if (response.status !== 503) return null;
  const header = response.headers.get("Retry-After") ?? "";
  const seconds = /^\d+$/.test(header) ? Number(header) : 0;
  return seconds > 0 && seconds <= MAX_RETRY_SECONDS ? seconds * 1_000 : null;
}

export function surflineEmbedIds(url: URL): { camId: string; configId: string | null } | null {
  if (url.protocol !== "https:" || url.hostname !== SURFLINE_EMBED_HOST ||
      url.username || url.password || url.port) return null;
  const match = url.pathname.match(/^\/cams\/([0-9a-f]{24})(?:\/([0-9a-f]{40}))?\/?$/i);
  return match ? { camId: match[1], configId: match[2] ?? null } : null;
}

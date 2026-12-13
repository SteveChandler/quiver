export const HDRELAY_PLAYER_RE = /HDRelay\.create\(\{[^}]*id\s*:\s*['"]([0-9a-fA-F-]+)['"]/;

export const SURFLINE_EMBED_HOST = "embed.cdn-surfline.com";

export function surflineEmbedIds(url: URL): { camId: string; configId: string | null } | null {
  if (url.protocol !== "https:" || url.hostname !== SURFLINE_EMBED_HOST ||
      url.username || url.password || url.port) return null;
  const match = url.pathname.match(/^\/cams\/([0-9a-f]{24})(?:\/([0-9a-f]{40}))?\/?$/i);
  return match ? { camId: match[1], configId: match[2] ?? null } : null;
}

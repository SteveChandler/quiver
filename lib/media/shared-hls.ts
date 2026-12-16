import { sharedProxyPath } from "@/lib/media/hls-path";

const TARGET_BITRATE = 3_000_000;

/** Absolute upstream deadline. Zero forbids reuse, undefined leaves the relay's own cap in force. */
export function cameraCacheDeadlineMs(response: Response, now: number): number | undefined {
  const { headers, status } = response;
  const policy = headers.get("cache-control") ?? "";
  const variesOnEverything = headers.get("vary")?.split(",").some((field) => field.trim() === "*");
  if (status !== 200 || headers.has("set-cookie") || headers.has("content-range") ||
      /\b(?:private|no-store|no-cache)\b/i.test(policy) || variesOnEverything) return 0;

  const age = headers.get("age") ?? "0";
  const dateHeader = headers.get("date");
  const date = dateHeader === null ? now : Date.parse(dateHeader);
  if (!/^\d+$/.test(age) || !Number.isSafeInteger(Number(age) * 1000) || !Number.isFinite(date)) return 0;
  // Date and Age describe overlapping time. Neither can make the response younger.
  const ageMs = Math.max(Number(age) * 1000, now - date);
  let lifetime: number | undefined;
  for (const directive of policy.split(",")) {
    if (!/^\s*(?:s-maxage|max-age)\b/i.test(directive)) continue;
    const value = directive.match(/^\s*(?:s-maxage|max-age)\s*=\s*(?:"(\d+)"|(\d+))\s*$/i);
    const ms = Number(value?.[1] ?? value?.[2]) * 1000;
    if (!Number.isSafeInteger(ms)) return 0;
    lifetime = Math.min(lifetime ?? ms, ms);
  }
  if (lifetime !== undefined) return now + lifetime - ageMs;
  const expires = headers.get("expires");
  if (expires === null) return undefined;
  const deadline = Date.parse(expires);
  return Number.isFinite(deadline) ? Math.min(deadline, now + (deadline - date) - ageMs) : 0;
}

interface Variant {
  tag: string;
  uri: string;
  bandwidth: number;
}

/** Present the same video rendition to AVPlayer, ExoPlayer and hls.js. */
function selectVideo(lines: string[]): string[] | null {
  const variants: Variant[] = [];
  for (let index = 0; index < lines.length; index++) {
    const tag = lines[index];
    if (!tag.startsWith("#EXT-X-STREAM-INF:")) continue;
    const uri = lines[++index];
    const bandwidth = Number(tag.match(/[:,]BANDWIDTH=(\d+)/)?.[1]);
    if (!uri || uri.startsWith("#") || !bandwidth) return null;
    variants.push({ tag, uri, bandwidth });
  }
  if (!variants.length) return lines;

  // Avoid audio-only variants when a video resolution is advertised.
  const video = variants.filter(({ tag }) => /[:,]RESOLUTION=/.test(tag));
  const sorted = (video.length ? video : variants).sort((a, b) => a.bandwidth - b.bandwidth);
  const chosen = sorted.filter((v) => v.bandwidth <= TARGET_BITRATE).pop() ?? sorted[0];
  const output = lines.filter((line) => /^#(?:EXTM3U$|EXT-X-(?:VERSION:|INDEPENDENT-SEGMENTS$|START:))/.test(line));
  const group = chosen.tag.match(/[:,]AUDIO="([^"]+)"/)?.[1];
  if (group) {
    const audio = lines.filter((line) => line.startsWith("#EXT-X-MEDIA:") &&
      /[:,]TYPE=AUDIO(?:,|$)/.test(line) && line.match(/[:,]GROUP-ID="([^"]+)"/)?.[1] === group);
    const track = audio.find((line) => line.includes("DEFAULT=YES")) ?? audio[0];
    if (!track) return null;
    output.push(track);
  }
  output.push(chosen.tag.replace(/,(?:VIDEO|SUBTITLES|CLOSED-CAPTIONS)=(?:"[^"]*"|NONE)/g, ""), chosen.uri);
  return output;
}

export function sharedPlaylist(text: string, source: string): string | null {
  // Only complete unencrypted media with resolvable, approved destinations.
  const raw = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (text.includes("{$") || raw.some((line) =>
    /^#EXT-X-(?:DEFINE|SESSION-KEY|CONTENT-STEERING|SKIP):/.test(line) ||
    /^#EXT-X-KEY:(?!METHOD=NONE$)/.test(line))) return null;
  if (!URL.canParse(source)) return null;
  const hdRelay = new URL(source).hostname === "watch.hdrelay.io";
  const lines = raw
    .map((line) => hdRelay && line.startsWith("#EXT-X-VERSION:") ? "#EXT-X-VERSION:6" : line)
    .filter((line) => !/^#EXT-X-(?:PART|PRELOAD-HINT|SERVER-CONTROL|RENDITION-REPORT|I-FRAME-STREAM-INF)(?::|-)/.test(line));
  if (lines[0] !== "#EXTM3U") return null;
  const selected = selectVideo(lines);
  if (!selected) return null;

  function rewrite(uri: string): string {
    const path = sharedProxyPath(new URL(uri, source));
    if (!path) throw new Error("Unsupported HLS source");
    return path;
  }

  try {
    return selected.map((line) => {
      if (!line.startsWith("#")) return rewrite(line);
      return line.replace(/(\b(?:[A-Z0-9-]+-)?URI\s*=\s*)(?:"([^"]*)"|([^,\s]+))/gi,
        (_, prefix: string, quoted?: string, unquoted?: string) =>
          `${prefix}"${rewrite(quoted ?? unquoted ?? "")}"`);
    }).join("\n") + "\n";
  } catch {
    return null;
  }
}

export function playlistLifetimeMs(text: string): number {
  if (text.includes("#EXT-X-STREAM-INF:")) return 30_000;
  const target = Number(text.match(/^#EXT-X-TARGETDURATION:(\d+)/m)?.[1] ?? 4);
  return Math.max(1_000, Math.min(3_000, target * 500));
}

/** Range is a viewer preference. Only whole objects enter the shared cache. */
export function byteRange(header: string, size: number): [number, number] | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? [start, end] : null;
}

import { hlsProxyPath } from "@/lib/media/hls-path";

const TARGET_BITRATE = 3_000_000;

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
  if (text.includes("{$") || /^#EXT-X-(?:DEFINE|SESSION-KEY|CONTENT-STEERING|SKIP):/m.test(text) ||
      /^#EXT-X-KEY:(?!METHOD=NONE$)/m.test(text)) return null;
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    .filter((line) => !/^#EXT-X-(?:PART|PRELOAD-HINT|SERVER-CONTROL|RENDITION-REPORT|I-FRAME-STREAM-INF)(?::|-)/.test(line));
  if (lines[0] !== "#EXTM3U") return null;
  const selected = selectVideo(lines);
  if (!selected) return null;

  function rewrite(uri: string): string {
    const path = hlsProxyPath(new URL(uri, source));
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

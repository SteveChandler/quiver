/** @jest-environment node */
import { hlsProxyPath, sharedMediaUrl } from "@/lib/media/hls-path";
import { byteRange, playlistLifetimeMs, sharedPlaylist } from "@/lib/media/shared-hls";

const source = "https://watch.hdrelay.io/live/a/list/index.m3u8";
const prefix = "/api/hls-proxy/watch.hdrelay.io/live/";

describe("shared HLS playback", () => {
  it("keeps a single video and matching default audio, independent of player bandwidth", () => {
    const video = "#EXT-X-STREAM-INF:BANDWIDTH=2300000,RESOLUTION=1280x720,AUDIO=\"en\"";
    const result = sharedPlaylist([
      "#EXTM3U",
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="en",NAME="other",URI="other.m3u8"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="en",DEFAULT=YES,NAME="main",URI="main.m3u8"',
      "#EXT-X-STREAM-INF:BANDWIDTH=4200000,RESOLUTION=1920x1080",
      "huge.m3u8",
      video,
      "../medium.m3u8?sig=x%2Fy",
      "#EXT-X-STREAM-INF:BANDWIDTH=3000000",
      "audio-only.m3u8",
      '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=123,URI="iframe.m3u8"',
    ].join("\n"), source);
    expect(result).toEqual([
      "#EXTM3U",
      `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="en",DEFAULT=YES,NAME="main",URI="${prefix}a/list/main.m3u8"`,
      video,
      prefix + "a/medium.m3u8?sig=x%2Fy",
      "",
    ].join("\n"));
    expect(playlistLifetimeMs(result!)).toBe(30_000);
  });

  it("keeps init maps and complete segments inside the proxy", () => {
    expect(sharedPlaylist([
      "#EXTM3U",
      '#EXT-X-MAP:URI="/live/a/init.mp4?t=1"',
      '#EXT-X-PART:DURATION=0.2,URI="p.m4s"',
      '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="q.m4s"',
      "#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES",
      "#EXTINF:2,",
      "//watch.hdrelay.io/live/a/file.m4s",
    ].join("\n"), source)).toBe(
      `#EXTM3U\n#EXT-X-MAP:URI="${prefix}a/init.mp4?t=1"\n#EXTINF:2,\n${prefix}a/file.m4s\n`
    );
    expect(playlistLifetimeMs("#EXT-X-TARGETDURATION:2")).toBe(1_000);
    expect(playlistLifetimeMs("#EXT-X-TARGETDURATION:30")).toBe(3_000);
  });

  it.each([
    "  #EXT-X-SKIP:SKIPPED-SEGMENTS=2",
    "https://untrusted.invalid/live/a.ts", "http://watch.hdrelay.io/live/a.ts",
    "https://user@watch.hdrelay.io/live/a.ts", "https://watch.hdrelay.io:9443/live/a.ts",
    "../../../admin/part.m4s", "//live.hdontap.com/live/segment.ts",
    '#EXT-X-MAP:URI="https://elsewhere.invalid/init.mp4"',
    '#EXT-X-KEY:METHOD=AES-128,URI="key"', "#EXT-X-STREAM-INF:BANDWIDTH=234",
    '#EXT-X-DEFINE:NAME="host",VALUE="cdn.invalid"', "{$host}/segment.ts",
  ])("rejects unsafe or incomplete manifests (%s)", (entry) => {
    expect(sharedPlaylist("#EXTM3U\n" + entry, source)).toBeNull();
  });

  it("limits resolved HDRelay media to its camera relay directory", () => {
    const host = "https://b16.hdrelay.com";
    expect(hlsProxyPath(new URL(host + "/camera/abc-123/relay/playlist.m3u8")))
      .toBe("/api/hls-proxy/b16.hdrelay.com/camera/abc-123/relay/playlist.m3u8");
    for (const path of ["/manage", "/camera/id/admin", "/camera/a/relay/%2e%2e/admin", "/camera/a/relay/%2Fadmin"]) {
      expect(hlsProxyPath(new URL(host + path))).toBeNull();
    }
  });

  it("accepts every HDRelay media server that discovery accepts, except the config host", () => {
    for (const host of ["b16.hdrelay.com", "relay99.hdrelay.com", "edge-2.us.hdrelay.com"]) {
      const url = new URL(`https://${host}/camera/abc-123/relay/playlist.m3u8`);
      expect(hlsProxyPath(url)).toBe(`/api/hls-proxy/${host}/camera/abc-123/relay/playlist.m3u8`);
      expect(sharedPlaylist("#EXTM3U\n#EXTINF:2,\nseg.ts", url.href))
        .toBe(`#EXTM3U\n#EXTINF:2,\n/api/hls-proxy/${host}/camera/abc-123/relay/seg.ts\n`);
    }
    for (const href of [
      "https://manage.hdrelay.com/camera/abc/relay/playlist.m3u8",
      "https://hdrelay.com/camera/abc/relay/playlist.m3u8",
      "https://evilhdrelay.com/camera/abc/relay/playlist.m3u8",
      "https://b16.hdrelay.com.evil.invalid/camera/abc/relay/playlist.m3u8",
      "https://b16.hdrelay.com:8443/camera/abc/relay/playlist.m3u8",
    ]) {
      expect(hlsProxyPath(new URL(href))).toBeNull();
    }
  });

  it("keys shared media on listed query names only, in a stable order", () => {
    const surfline = "https://hls.cdn-surfline.com/live/a.m3u8";
    expect(sharedMediaUrl(new URL(surfline + "?t=1&sig=a%2Bb&e=2"))?.href).toBe(surfline + "?e=2&sig=a%2Bb&t=1");
    expect(sharedMediaUrl(new URL(surfline + "?e=2&&t=1&sig=a%2Bb&"))?.href).toBe(surfline + "?e=2&sig=a%2Bb&t=1");
    expect(sharedMediaUrl(new URL(surfline + "?"))?.href).toBe(surfline);
    expect(sharedMediaUrl(new URL(source + "?t=1&sig=x"))?.href).toBe(source + "?sig=x&t=1");
    expect(sharedMediaUrl(new URL("https://b16.hdrelay.com/camera/a/relay/p.m3u8"))?.href)
      .toBe("https://b16.hdrelay.com/camera/a/relay/p.m3u8");
    for (const href of [
      surfline + "?cb=1", surfline + "?sig=x&cache=2", source + "?e=1",
      "https://b16.hdrelay.com/camera/a/relay/p.m3u8?sig=x", surfline + "?constructor=1",
      surfline + "?%E0=1", surfline + "?sig=" + "x".repeat(1_021),
    ]) {
      expect(sharedMediaUrl(new URL(href))).toBeNull();
    }
    expect(sharedMediaUrl(new URL(surfline + "?sig=" + "x".repeat(1_020)))).not.toBeNull();
    expect(sharedMediaUrl(new URL("https://constructor/live/a.m3u8?sig=x"))).toBeNull();
  });

  it("rewrites shared playlists to URLs that pass the shared query check", () => {
    const surfline = "https://hls.cdn-surfline.com/live/master.m3u8?sig=a%2Bb";
    const result = sharedPlaylist([
      "#EXTM3U",
      '#EXT-X-MAP:URI="init.mp4?t=1&sig=s"',
      "#EXTINF:2,",
      "seg.ts?t=1&e=2",
      "#EXTINF:2,",
      "plain.ts",
    ].join("\n"), surfline);
    expect(result).toBe([
      "#EXTM3U",
      '#EXT-X-MAP:URI="/api/hls-proxy/hls.cdn-surfline.com/live/init.mp4?sig=s&t=1"',
      "#EXTINF:2,",
      "/api/hls-proxy/hls.cdn-surfline.com/live/seg.ts?e=2&t=1",
      "#EXTINF:2,",
      "/api/hls-proxy/hls.cdn-surfline.com/live/plain.ts",
      "",
    ].join("\n"));
    const uris = [...result!.matchAll(/\/api\/hls-proxy\/([^"\n]+)/g)].map((match) => new URL("https://" + match[1]));
    expect(uris).toHaveLength(3);
    for (const uri of uris) expect(sharedMediaUrl(uri)?.href).toBe(uri.href);
    expect(sharedPlaylist("#EXTM3U\n#EXTINF:2,\nseg.ts?cb=1", surfline)).toBeNull();
  });

  it("slices full segment bytes and rejects impossible or multipart ranges", () => {
    expect(byteRange("bytes=0-0", 8)).toEqual([0, 0]);
    expect(byteRange("bytes=-3", 8)).toEqual([5, 7]);
    expect(byteRange("bytes=3-", 8)).toEqual([3, 7]);
    expect(byteRange("bytes=2-200", 8)).toEqual([2, 7]);
    for (const header of ["bytes=8-", "bytes=4-1", "bytes=0-1,3-4", "bytes=-0", "bytes=-"]) {
      expect(byteRange(header, 8)).toBeNull();
    }
  });
});

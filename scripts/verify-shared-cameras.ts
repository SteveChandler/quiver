/**
 * yarn test:camera-relay [--playback] [--avplayer]
 * Two independent Node processes, the real Next handlers and disposable Supabase.
 * The provider is a counting loopback fixture. All service traffic stays on loopback.
 */
import assert from "node:assert/strict";
import { fork, execFile, execFileSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { NextRequest } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { cameraTestStack } from "./lib/camera-test-stack";

const host = "hls.cdn-surfline.com";
const root = `/api/hls-proxy/${host}/live/`;
const embed = "https://embed.cdn-surfline.com/cams/5834a0733421b20545c4b584";
const master = "master.m3u8?sig=a%2Bb";
const data = Buffer.from([0, 255, 10, 12, 13, 90, 40, 0]);

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

async function worker(provider: string): Promise<void> {
  const { GET: media } = await import("../app/api/hls-proxy/[...path]/route");
  const { GET: resolve } = await import("../app/api/cam-resolve/route");
  const { getCamPreflight } = await import("../lib/media/cam-embed-preflight");
  const localFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === "http://127.0.0.1:57321") return localFetch(input, init);
    assert([host, "embed.cdn-surfline.com"].includes(url.hostname));
    return localFetch(provider + url.pathname + url.search, init);
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, `http://${req.headers.host}`);
      if (url.pathname === "/health") {
        const check = await getCamPreflight(`https://${host}/live/${master}`);
        return void res.writeHead(check.surflineHls === "up" ? 200 : 503).end();
      }
      if (url.pathname === "/player") {
        res.writeHead(200, { "Content-Type": "text/html" });
        return void res.end('<video autoplay muted playsinline></video>');
      }
      const request = new NextRequest(url, { headers: req.headers as Record<string, string> });
      const response = url.pathname === "/api/cam-resolve"
        ? await resolve(request)
        : await media(request, { params: Promise.resolve({ path: url.pathname.split("/").slice(3) }) });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error);
      res.writeHead(500).end();
    }
  });
  process.send!(await listen(server));
}

async function playback(servers: string[], applePlayer?: string): Promise<void> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ channel: "chrome" });
  const playlist = root + "video.m3u8";
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (response) => {
      if (response.status() >= 400) errors.push(response.url());
    });
    await page.goto(servers[0] + "/player");
    await page.addScriptTag({ path: require.resolve("hls.js/dist/hls.min.js") });
    await Promise.all([
      applePlayer && promisify(execFile)(applePlayer, [servers[1] + playlist], { timeout: 30_000 }),
      page.evaluate((url) => {
        const player = new (window as typeof window & { Hls: typeof import("hls.js").default }).Hls();
        player.attachMedia(document.querySelector("video")!);
        player.loadSource(url);
      }, playlist),
      promisify(execFile)("ffmpeg", ["-v", "error", "-xerror", "-i", servers[1] + playlist,
        "-frames:v", "24", "-f", "null", "-"], { timeout: 15_000 }),
    ]);
    await page.waitForFunction(() => {
      const video = document.querySelector("video")!;
      return video.videoWidth === 320 && video.currentTime >= 1;
    }, undefined, { timeout: 15_000 });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

async function verify(): Promise<void> {
  const calls = new Map<string, number>();
  const apple = process.argv.includes("--avplayer");
  const video = (apple || process.argv.includes("--playback")) ? execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24", "-t", "3",
    "-c:v", "libx264", "-g", "24", "-f", "mpegts", "pipe:1",
  ]) : null;
  let generation = 1;
  const provider = createServer(async (req, res) => {
    const path = req.url!;
    const key = req.method === "HEAD" ? "HEAD " + path : path;
    calls.set(key, (calls.get(key) ?? 0) + 1);
    if (req.headers.range) return void res.writeHead(400).end();
    // Make overlapping misses likely even on a fast local machine.
    await delay(80);
    if (path.startsWith("/cam-details/")) {
      res.end(JSON.stringify({ cam: { streamUrl: `https://${host}/live/${master}` } }));
    } else if (path === "/live/" + master) {
      res.end("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000\n4k.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\nmain.m3u8\n");
    } else if (path === "/live/main.m3u8") {
      res.end(`#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:${generation}\n#EXTINF:2,\n/live/${generation}.ts\n`);
    } else if (video && path === "/live/video.m3u8") {
      res.end("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:3\n#EXTINF:3,\nvideo.ts\n#EXT-X-ENDLIST\n");
    } else if (video && path === "/live/video.ts") {
      res.writeHead(200, { "Content-Type": "video/mp2t" }).end(video);
    } else if (path === "/live/down.ts") {
      res.writeHead(502).end();
    } else if (path === "/live/private.ts") {
      res.setHeader("Cache-Control", "private");
      res.end(data);
    } else {
      res.setHeader("Content-Type", "video/mp2t");
      res.end(data);
    }
  });
  const workers: ChildProcess[] = [];
  const stack = cameraTestStack();
  try {
    const env = stack.start();
    Object.assign(process.env, env);
    const base = env.NEXT_PUBLIC_SUPABASE_URL;
    const db = createClient(base, env.SUPABASE_SERVICE_ROLE_KEY);
    const anon = createClient(base, env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
    const probe = createHash("sha256").update("lease-test").digest("hex");
    const owner = randomUUID();
    const claim = { p_key: probe, p_owner: owner };
    const publish = { ...claim, p_payload: { type: "test" }, p_ttl_ms: 1_000 };
    assert((await anon.rpc("claim_camera_resource", claim)).error);
    assert((await anon.rpc("publish_camera_resource", publish)).error);
    assert((await anon.from("camera_relay_cache").select()).error);
    assert.equal((await db.rpc("claim_camera_resource", claim)).data?.state, "claimed");
    assert.equal((await db.rpc("publish_camera_resource", { ...publish, p_owner: randomUUID() })).data, false);
    assert.equal((await db.from("camera_relay_cache").update({ expires_at: new Date(0).toISOString() })
      .eq("resource_key", probe)).error, null);
    assert.equal((await db.rpc("claim_camera_resource", { ...claim, p_owner: null })).data?.state, "expired");
    assert.equal((await db.rpc("claim_camera_resource", { ...claim, p_owner: randomUUID() })).data?.state, "claimed");
    assert.equal((await db.rpc("publish_camera_resource", publish)).data, false);
    console.log("PASS anonymous access denied, observers never take over, stale owners cannot publish");

    const timedClaim = { p_key: createHash("sha256").update("deadline-test").digest("hex"), p_owner: randomUUID() };
    const timedPublish = { ...timedClaim, p_ttl_ms: 120_000 };
    assert.equal((await db.rpc("claim_camera_resource", timedClaim)).data?.state, "claimed");
    assert.equal((await db.rpc("publish_camera_resource", {
      ...timedPublish, p_payload: { expiresAtMs: Date.now() - 60_000 },
    })).data, false);
    assert.equal((await db.rpc("claim_camera_resource", timedClaim)).data?.state, "claimed");
    const deadline = Date.now() + 60_000;
    assert.equal((await db.rpc("publish_camera_resource", {
      ...timedPublish, p_payload: { expiresAtMs: deadline },
    })).data, true);
    const { data: timed } = await db.from("camera_relay_cache").select("expires_at")
      .eq("resource_key", timedClaim.p_key).single();
    assert(timed);
    assert.equal(Date.parse(timed.expires_at), deadline);
    console.log("PASS expired publication refused, next owner can retry, TTL capped at provider deadline");

    const address = await listen(provider);
    const servers = await Promise.all([0, 1].map(async (): Promise<string> => {
      const child = fork(__filename, [address], {
        execArgv: ["--import", "tsx"], stdio: ["ignore", "ignore", "inherit", "ipc"],
        env: process.env,
      });
      workers.push(child);
      const [url] = await once(child, "message", { signal: AbortSignal.timeout(20_000) });
      return url;
    }));
    const deliveries = new Map<string, string>();
    const wave = async (path: string, expected: number, ranges = false): Promise<Buffer[]> => {
      return Promise.all(Array.from({ length: 100 }, async (_, i) => {
        const server = servers[i % 2];
        const range = ranges && i >= 50;
        const response = await fetch(server + path, {
          headers: {
            "x-real-ip": `192.0.2.${i + 1}`,
            "user-agent": i < 50 ? "Quiver-Web-Test" : "Quiver-Native-Test",
            ...(range ? { Range: "bytes=1-4" } : {}),
          },
          signal: AbortSignal.timeout(15_000),
        });
        assert.equal(response.status, range ? 206 : expected, path);
        if (range) assert.equal(response.headers.get("content-range"), "bytes 1-4/8");
        const bytes = Buffer.from(await response.arrayBuffer());
        if (path.startsWith("/api/cam-resolve") && expected === 200) {
          const expectedOrigin = new NextRequest(server).nextUrl.origin;
          assert.equal(JSON.parse(bytes.toString()).hlsUrl, expectedOrigin + root + master);
        } else if (path.includes(".ts") && expected === 200) {
          assert(response.redirected);
          assert(response.url.startsWith(base + "/storage/v1/object/sign/camera-relay/"));
          if (!deliveries.has(path)) deliveries.set(path, response.url);
          assert(response.url === deliveries.get(path), "All viewers must share one signed URL");
          assert.deepEqual(bytes, range ? data.subarray(1, 5) : data);
        }
        return bytes;
      }));
    };

    await wave("/health", 200);
    assert.equal(calls.get("HEAD /live/" + master), 1);
    await wave("/api/cam-resolve?url=" + encodeURIComponent(embed), 200);
    const masters = await wave(root + master, 200);
    for (const bytes of masters) {
      assert.deepEqual(bytes.toString().trim().split("\n").filter((s) => !s.startsWith("#")), [root + "main.m3u8"]);
    }
    for (const bytes of await wave(root + "main.m3u8", 200)) assert(bytes.includes(root + "1.ts"));
    await wave(root + "1.ts", 200, true);
    await wave(root + "1.ts", 200, true);
    const redirect = await fetch(servers[0] + root + "1.ts", { redirect: "manual" });
    assert.equal(redirect.status, 307);
    assert(redirect.headers.get("location") === deliveries.get(root + "1.ts"));
    assert.equal((await redirect.arrayBuffer()).byteLength, 0);
    const invalid = await fetch(servers[1] + root + "1.ts", { headers: { Range: "bytes=20-30" } });
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get("content-range"), "bytes */8");
    const path = new URL(deliveries.get(root + "1.ts")!).pathname.split("/").pop()!;
    assert((await anon.storage.from("camera-relay").download(path)).error);
    assert.equal(calls.size, 5);
    assert.deepEqual([...calls.values()], [1, 1, 1, 1, 1]);
    console.log("PASS 100 viewers across two servers, one health probe, discovery, master, playlist and segment, including a warm replay");

    generation++;
    // Wait for the actual 1s media-playlist expiration, without clearing any keys.
    const manifestKey = createHash("sha256").update(`https://${host}/live/main.m3u8`).digest("hex");
    const { data: row } = await db.from("camera_relay_cache").select("expires_at")
      .eq("resource_key", manifestKey).single();
    assert(row);
    await delay(Math.max(0, Date.parse(row.expires_at) - Date.now() + 10));
    for (const bytes of await wave(root + "main.m3u8", 200)) assert(bytes.includes(root + "2.ts"));
    await wave(root + "2.ts", 200, true);
    await wave(root + "1.ts", 200);
    await wave(root + "1.ts?sig=other", 200);
    await wave(root.replace("live", "other") + "1.ts", 200);
    assert.equal(new Set(deliveries.values()).size, 4);
    assert.equal(calls.get("/live/main.m3u8"), 2);
    for (const path of ["/live/2.ts", "/live/1.ts", "/live/1.ts?sig=other", "/other/1.ts"]) {
      assert.equal(calls.get(path), 1, path);
    }
    console.log("PASS one refresh, one pull per new segment, isolated cameras and signatures");

    await wave(root + "down.ts", 502);
    await wave(root + "down.ts", 502);
    assert.equal(calls.get("/live/down.ts"), 1);
    // Private media plays for its own viewer only. It never reaches Storage or a shared redirect.
    const own = await fetch(servers[0] + root + "private.ts", {
      headers: { "x-real-ip": "192.0.2.201" }, signal: AbortSignal.timeout(15_000),
    });
    assert.equal(own.status, 200);
    assert(!own.redirected);
    assert.equal(own.headers.get("cache-control"), "no-store");
    assert.equal(own.headers.get("x-hls-proxy-cache"), "bypass");
    assert.deepEqual(Buffer.from(await own.arrayBuffer()), data);
    assert.equal(calls.get("/live/private.ts"), 1);
    console.log("PASS concurrent upstream failure, retry suppression, private media served directly without sharing");
    if (video) {
      await playback(servers, apple ? stack.buildApplePlayer() : undefined);
      if (apple) console.log("PASS macOS AVPlayer decoded an actual 320x180 frame after one second");
      assert.equal(calls.get("/live/video.ts"), 1, "one video segment for simultaneous decoders");
      assert.equal(calls.get("/live/video.m3u8"), 1, "one playlist for simultaneous decoders");
      console.log("PASS all decoders shared one playlist and segment fetch, including Chrome with hls.js and FFmpeg");
    }
    const { pruneCameraCache } = await import("../lib/media/shared-camera-cache");
    const storage = db.storage.from("camera-relay");
    const orphan = randomUUID() + ".ts";
    assert.equal((await storage.upload(orphan, data)).error, null);
    const stored = (await storage.list()).data!;
    assert.equal(stored.length, deliveries.size + (video ? 1 : 0) + 1);
    assert.equal((await pruneCameraCache()).objects, 0);
    const now = Date.now;
    try {
      Date.now = () => now() + 480_000;
      const removed = await pruneCameraCache();
      assert.equal(removed.objects, stored.length);
      assert(removed.records >= 5);
    } finally {
      Date.now = now;
    }
    assert.equal((await storage.list()).data?.length, 0);
    console.log("PASS fresh objects retained, expired metadata, objects and orphaned uploads removed");

    stack.outage("storage");
    await wave(root + "storage-down.ts", 503);
    await wave(root + "storage-down.ts", 503);
    assert.equal(calls.get("/live/storage-down.ts"), 1);
    console.log("PASS Storage offline, one cold pull, no delivery fallback or retry storm");
    stack.outage("rest");
    const previous = new Map(calls);
    await wave("/health", 503);
    await wave(root + "outage.ts", 503);
    await wave("/api/cam-resolve?url=" + encodeURIComponent(embed), 503);
    assert.deepEqual(calls, previous);
    console.log("PASS coordination offline, 100 health probes, 100 video and 100 resolver requests, zero provider requests");
    stack.rollback();
    console.log("PASS local database rollback");
  } finally {
    for (const child of workers) child.kill();
    provider.close();
    stack.close();
  }
}

const origin = process.argv[2];
const task = process.send && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin) ? worker(origin) : verify();
task.catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

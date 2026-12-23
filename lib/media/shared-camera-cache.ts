import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const BUCKET = "camera-relay";
const ERROR_MS = 2_000;
// Allow for whole-second signing precision and a delayed player request after the 307.
const REDIRECT_RESERVE_MS = 5_000;
const SIGNING_ALLOWANCE_SECONDS = 1;
// A whole second of usable time must remain beyond the redirect reserve.
const MIN_SEGMENT_LIFETIME_MS = REDIRECT_RESERVE_MS + (SIGNING_ALLOWANCE_SECONDS + 1) * 1_000;
const MAX_TEXT_BYTES = 256 * 1024;
const SEGMENT_TYPES: Record<string, string> = {
  ts: "video/mp2t", m4s: "video/iso.segment", mp4: "video/mp4", aac: "audio/aac",
};
const pending = new Map<string, Promise<CacheResult>>();
let client: SupabaseClient | undefined;

export interface CameraResource {
  status: number;
  type: string;
  body: Buffer;
  ttlMs: number;
  expiresAtMs?: number;
  delivery?: { url: string; size: number; signedUntilMs?: number };
  /** A valid provider answer that is private or too stale to share. Serve it only to its own viewer. */
  unshareable?: true;
  /** Provider range headers of a direct 206. Only whole 200 objects enter Storage, so these are never stored. */
  contentRange?: string;
  acceptRanges?: string;
}

// Older workers read the bypass marker as an ordinary stored 503.
type Stored = Omit<CameraResource, "body" | "unshareable" | "contentRange" | "acceptRanges"> & {
  body: string;
  bypass?: true;
};
type Claim = { state: "claimed" | "busy" | "expired" } | { state: "ready"; resource: Stored };
type Loader = () => Promise<CameraResource>;
/** On bypass, only the viewer whose load produced the response receives it. Others load directly. */
type CacheResult =
  | { resource: CameraResource; cache: "miss" | "hit" | "joined" }
  | { resource: CameraResource | null; cache: "bypass" };

class UnshareableResource extends Error {}

function failedLoad(): Stored {
  return { status: 503, type: "text/plain", body: "Camera temporarily unavailable", ttlMs: ERROR_MS };
}

export function sharedCameraEnabled(): boolean {
  return process.env.CAM_RELAY_ENABLED === "true";
}

// Bound each network operation so a slow upload cannot outlive a normal lease.
function cameraClient(): SupabaseClient {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error("Camera storage is not configured");
  const url = new URL(base);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1")) {
    throw new Error("Invalid camera storage origin");
  }
  return client ??= createClient(base, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch(input, init) {
        const timeout = AbortSignal.timeout(5_000);
        const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        return fetch(input, { ...init, signal, cache: "no-store", redirect: "error" });
      },
    },
  });
}

function remainingLifetime({ ttlMs, expiresAtMs }: Pick<CameraResource, "ttlMs" | "expiresAtMs">): number {
  if (expiresAtMs === undefined) return ttlMs;
  const remaining = expiresAtMs - Date.now();
  if (!Number.isSafeInteger(expiresAtMs) || remaining <= 0) throw new Error("Expired camera resource");
  return Math.min(ttlMs, remaining);
}

function unpack(record: Stored): CameraResource {
  const ttlMs = remainingLifetime(record);
  if (record.delivery) {
    // Older records used the signature expiry itself as the cache deadline.
    const signedUntil = record.delivery.signedUntilMs ?? record.expiresAtMs;
    if (signedUntil === undefined || !Number.isSafeInteger(signedUntil) ||
        signedUntil - Date.now() <= REDIRECT_RESERVE_MS) {
      throw new Error("Insufficient camera redirect lifetime");
    }
    const target = new URL(record.delivery.url);
    if (target.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin ||
        !target.pathname.startsWith(`/storage/v1/object/sign/${BUCKET}/`) ||
        !target.searchParams.has("token") || target.username || target.password) {
      throw new Error("Unexpected camera delivery origin");
    }
  }
  return { ...record, ttlMs, body: Buffer.from(record.body) };
}

async function storeResource(
  db: SupabaseClient, owner: string, id: string, resource: CameraResource,
): Promise<Stored> {
  const { status, body, type, ttlMs, expiresAtMs } = resource;
  if (status !== 200 || !id.startsWith("https://") || type === "application/vnd.apple.mpegurl") {
    if (body.length > MAX_TEXT_BYTES) throw new Error("Oversized camera metadata");
    return { status, type, ttlMs: status === 200 ? ttlMs : ERROR_MS, expiresAtMs, body: body.toString() };
  }

  if (remainingLifetime(resource) < MIN_SEGMENT_LIFETIME_MS) {
    throw new UnshareableResource("Insufficient time to upload and sign camera media");
  }
  // Never overwrite a path. Old signatures cannot read a newer segment.
  const ext = new URL(id).pathname.match(/\.(ts|m4s|mp4|aac)$/i)?.[1]?.toLowerCase() ?? "bin";
  const path = `${owner}.${ext}`;
  const contentType = SEGMENT_TYPES[ext] ?? "application/octet-stream";
  const storage = db.storage.from(BUCKET);
  // Storage max-age starts again at each download. A relative age cannot enforce an absolute cutoff.
  const cacheControl = expiresAtMs === undefined ? "120" : "0";
  const upload = await storage.upload(path, body, { contentType, cacheControl, upsert: false });
  if (upload.error) throw new Error("Camera upload failed");
  const signingStarted = Date.now();
  let seconds = 180;
  if (expiresAtMs !== undefined) {
    const remainingMs = expiresAtMs - signingStarted;
    if (remainingMs < MIN_SEGMENT_LIFETIME_MS) throw new UnshareableResource("Insufficient lifetime after camera upload");
    seconds = Math.min(seconds, Math.floor(remainingMs / 1_000) - SIGNING_ALLOWANCE_SECONDS);
  }
  const { data, error } = await storage.createSignedUrl(path, seconds);
  if (error || !data?.signedUrl) throw new Error("Camera signing failed");
  if (expiresAtMs !== undefined && Date.now() + seconds * 1_000 > expiresAtMs) {
    throw new UnshareableResource("Camera signature exceeds provider lifetime");
  }
  const signedUntilMs = signingStarted + seconds * 1_000;
  return {
    status, type: contentType, ttlMs, body: "",
    expiresAtMs: signedUntilMs - REDIRECT_RESERVE_MS,
    delivery: { url: data.signedUrl, size: body.length, signedUntilMs },
  };
}

async function claim(db: SupabaseClient, key: string, owner: string | null): Promise<Claim> {
  const { data, error } = await db.rpc("claim_camera_resource", { p_key: key, p_owner: owner });
  if (error || !data) throw new Error("Camera coordination unavailable");
  return data;
}

// Waiters otherwise poll an abandoned lease until it expires. The caller keeps its original error.
async function releaseLease(db: SupabaseClient, key: string, owner: string): Promise<void> {
  try {
    const { error } = await db.from("camera_relay_cache").delete()
      .eq("resource_key", key).eq("lease_owner", owner);
    if (error) console.warn("[cam-relay] lease release failed");
  } catch {
    console.warn("[cam-relay] lease release failed");
  }
}

async function loadOnce(key: string, id: string, loader: Loader): Promise<CacheResult> {
  const db = cameraClient();
  const owner = randomUUID();
  const started = Date.now();
  let result = await claim(db, key, owner);
  if (result.state === "claimed") {
    // The longest origin operation takes 20s. The database grants 40s.
    if (Date.now() - started > 5_000) {
      await releaseLease(db, key, owner);
      throw new Error("Insufficient camera lease time");
    }
    console.info("[cam-relay] origin load", { resource: key.slice(-24) });
    let loaded: CameraResource | undefined;
    let record: Stored;
    try {
      loaded = await loader();
      if (loaded.unshareable) throw new UnshareableResource("Unshareable camera resource");
      record = await storeResource(db, owner, id, loaded);
      if (record.expiresAtMs !== undefined && record.expiresAtMs <= Date.now()) {
        throw new UnshareableResource("Camera resource expired before publication");
      }
      record.ttlMs = remainingLifetime(record);
    } catch (error) {
      if (!(error instanceof UnshareableResource)) loaded = undefined;
      // Publish no content. Viewers who find the marker load directly until it expires.
      record = loaded ? { ...failedLoad(), bypass: true } : failedLoad();
    }
    const { data, error } = await db.rpc("publish_camera_resource", {
      p_key: key, p_owner: owner, p_payload: record, p_ttl_ms: record.ttlMs,
    });
    if (error || data !== true) {
      await releaseLease(db, key, owner);
      // The database refuses a deadline that passed in transit. A valid load still serves its own viewer.
      if (!error && loaded?.status === 200) return { resource: loaded, cache: "bypass" };
      throw new Error("Lost camera cache lease");
    }
    if (loaded && record.bypass) return { resource: loaded, cache: "bypass" };
    return { resource: unpack(record), cache: "miss" };
  }

  let wait = 40;
  const joined = result.state === "busy";
  while (result.state === "busy" && Date.now() - started < 30_000) {
    await delay(wait);
    wait = Math.min(250, wait * 2);
    result = await claim(db, key, null);
  }
  if (result.state !== "ready") throw new Error("Camera cache wait expired");
  if (result.resource.bypass) return { resource: null, cache: "bypass" };
  return { resource: unpack(result.resource), cache: joined ? "joined" : "hit" };
}

export async function readSharedCamera(id: string, loader: Loader): Promise<CacheResult> {
  // Include the entire signature in the identity. Never log the URL.
  const key = createHash("sha256").update(id).digest("hex");
  const active = pending.get(key);
  if (active) {
    const shared = await active;
    return shared.cache === "bypass" ? { resource: null, cache: "bypass" } : { resource: shared.resource, cache: "joined" };
  }

  const task = loadOnce(key, id, loader);
  pending.set(key, task);
  try {
    return await task;
  } finally {
    pending.delete(key);
  }
}

// Listing the bucket also recovers objects left by interrupted uploads or lost leases.
export async function pruneCameraCache(): Promise<{ objects: number; records: number }> {
  const cutoff = new Date(Date.now() - 300_000).toISOString();
  const db = cameraClient();
  const storage = db.storage.from(BUCKET);
  let objects = 0;
  for (let batch = 0; batch < 5; batch++) {
    const { data, error } = await storage.list("", {
      limit: 500, sortBy: { column: "created_at", order: "asc" },
    });
    if (error || !data) throw new Error("Camera listing failed");
    const paths = data.filter((file) => file.id && file.created_at && Date.parse(file.created_at) < Date.parse(cutoff))
      .map((file) => file.name);
    if (!paths.length) break;
    const removal = await storage.remove(paths);
    if (removal.error) throw new Error("Camera cleanup failed");
    objects += removal.data.length;
    if (paths.length < 500) break;
  }
  const { error, count } = await db.from("camera_relay_cache")
    .delete({ count: "exact" }).lt("expires_at", cutoff);
  if (error) throw new Error("Camera metadata cleanup failed");
  return { objects, records: count ?? 0 };
}

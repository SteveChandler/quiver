import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import Redis from "ioredis";

// The longest loader makes two serial 10s requests. Never take over a live lease.
const LEASE_MS = 30_000;
const ERROR_MS = 2_000;
const PUBLISH = `
  if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
  redis.call("SET", KEYS[1], ARGV[2], "PX", ARGV[3])
  return 1
`;

export interface CameraResource {
  status: number;
  type: string;
  body: Buffer;
  ttlMs: number;
}

interface CacheResult {
  resource: CameraResource;
  cache: "miss" | "hit" | "joined";
}

type Loader = () => Promise<CameraResource>;
const pending = new Map<string, Promise<CacheResult>>();
let connection: Promise<Redis> | undefined;
let reconnectAfter = 0;

export function sharedCameraEnabled(): boolean {
  return process.env.CAM_RELAY_ENABLED === "true";
}

async function connect(): Promise<Redis> {
  if (Date.now() < reconnectAfter) throw new Error("Camera cache reconnect pending");
  const address = new URL(process.env.CAM_RELAY_REDIS_URL ?? "");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(address.hostname);
  if (address.protocol !== "rediss:" && !(local && address.protocol === "redis:")) {
    throw new Error("A secure camera cache connection is required");
  }

  const client = new Redis(address.href, {
    lazyConnect: true,
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
    connectTimeout: 2_000,
    commandTimeout: 4_000,
  });
  client.on("error", () => {
    reconnectAfter = Date.now() + ERROR_MS;
    console.warn("[cam-relay] Redis connection error");
  });
  client.once("end", () => { connection = undefined; });
  await client.connect();
  return client;
}

function pack(resource: CameraResource): Buffer {
  const { status, type, ttlMs, body } = resource;
  return Buffer.concat([Buffer.from(JSON.stringify({ status, type, ttlMs }) + "\n"), body]);
}

function unpack(value: Buffer): CameraResource {
  const end = value.indexOf(10);
  if (end < 0) throw new Error("Invalid camera cache record");
  return { ...JSON.parse(value.toString("utf8", 0, end)), body: value.subarray(end + 1) };
}

async function loadOnce(key: string, loader: Loader): Promise<CacheResult> {
  const client = await (connection ??= connect().catch((error: unknown) => {
    connection = undefined;
    throw error;
  }));
  const lease = "pending:" + randomUUID();
  const deadline = Date.now() + LEASE_MS;
  // Redis 7 returns the existing binary value on NX conflicts. The lease and
  // payload occupy the same key, so a reader can never miss between the two.
  let value = await client.setBuffer(key, lease, "PX", LEASE_MS, "NX", "GET");
  if (value === null) {
    if (deadline - Date.now() < 21_000) throw new Error("Insufficient camera lease time");
    console.info("[cam-relay] origin load", { resource: key.slice(-24) });
    let resource: CameraResource;
    try {
      resource = await loader();
    } catch {
      resource = { status: 502, type: "text/plain", body: Buffer.alloc(0), ttlMs: ERROR_MS };
    }
    const ttl = resource.status === 200 ? resource.ttlMs : ERROR_MS;
    const published = await client.eval(PUBLISH, 1, key, lease, pack(resource), ttl);
    if (published !== 1) throw new Error("Lost camera cache lease");
    return { resource, cache: "miss" };
  }

  let wait = 20;
  let joined = false;
  while (value.toString("ascii", 0, 8) === "pending:") {
    joined = true;
    if (Date.now() >= deadline) throw new Error("Camera cache wait expired");
    await delay(wait);
    wait = Math.min(200, wait * 2);
    value = await client.getBuffer(key);
    if (!value) throw new Error("Camera cache lease expired");
  }
  return { resource: unpack(value), cache: joined ? "joined" : "hit" };
}

export async function readSharedCamera(id: string, loader: Loader): Promise<CacheResult> {
  // Keep the entire signed URL in the identity, never log the URL or put it in a key.
  const key = "cam:v1:" + createHash("sha256").update(id).digest("hex");
  const active = pending.get(key);
  if (active) return { resource: (await active).resource, cache: "joined" };

  const task = loadOnce(key, loader);
  pending.set(key, task);
  try {
    return await task;
  } finally {
    pending.delete(key);
  }
}

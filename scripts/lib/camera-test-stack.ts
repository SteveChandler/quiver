import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseEnv } from "node:util";

const migration = "20261213224407_shared_camera_cache";
// Production got the first file in its original form. The second carries the publish deadline.
const followUp = "20261222161000_camera_relay_publish_deadline";

// The project is generated from scratch, with no access to the checkout's
// Supabase link, credentials or volumes. Never stop a pre-existing stack.
export function cameraTestStack() {
  const cwd = mkdtempSync(join(tmpdir(), "camtest-"));
  const project = basename(cwd).toLowerCase();
  const config = join(cwd, "supabase/config.toml");
  const cli = (...args: string[]): string => execFileSync("supabase", args, {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 600_000,
  });
  cli("init");
  writeFileSync(config, readFileSync(config, "utf8")
    .replace(/^project_id = .*$/m, `project_id = "${project}"`)
    .replace(/^major_version = \d+$/m, "major_version = 15")
    .replace(/\b5432(\d)\b/g, "5732$1")
    .replace(/(\[db.seed\][^[]*?enabled = )true/, "$1false"));
  const migrations = join(cwd, "supabase/migrations");
  mkdirSync(migrations, { recursive: true });
  for (const name of [migration, followUp]) {
    copyFileSync(`supabase/migrations/${name}.sql`, join(migrations, name + ".sql"));
  }
  const docker = (...args: string[]): string => execFileSync("docker", args, { encoding: "utf8" }).trim();
  return {
    start() {
      cli("start", "-x", "realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor");
      const env = parseEnv(cli("status", "-o", "env"));
      assert.equal(env.API_URL, "http://127.0.0.1:57321");
      assert(env.ANON_KEY && env.SERVICE_ROLE_KEY);
      return {
        NEXT_PUBLIC_SUPABASE_URL: env.API_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: env.ANON_KEY,
        SUPABASE_SERVICE_ROLE_KEY: env.SERVICE_ROLE_KEY,
        CAM_RELAY_ENABLED: "true",
      };
    },
    buildApplePlayer(): string {
      const binary = join(cwd, "camera-avplayer");
      execFileSync("swiftc", ["scripts/lib/camera-avplayer.swift", "-o", binary], { timeout: 90_000 });
      return binary;
    },
    outage(service: "storage" | "rest") {
      docker("stop", "-t", "1", `supabase_${service}_${project}`);
    },
    rollback() {
      const sql = readFileSync(`supabase/rollbacks/${migration}_rollback.sql`, "utf8");
      const psql = (stmt: string): string => docker("exec", "supabase_db_" + project,
        "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-Atc", stmt);
      psql(sql);
      assert.equal(psql("select to_regclass('public.camera_relay_cache') is null"), "t");
    },
    close() {
      cli("stop");
      // Remove only this run's volumes, even on Docker versions without volume pruning.
      const volumes = docker("volume", "ls", "--format", "{{.Name}}").split("\n")
        .filter((name) => name.startsWith("supabase_") && name.endsWith("_" + project));
      if (volumes.length) docker("volume", "rm", ...volumes);
      rmSync(cwd, { recursive: true, force: true });
    },
  };
}

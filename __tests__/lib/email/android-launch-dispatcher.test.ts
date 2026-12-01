/** @jest-environment node */
import { androidLaunchMaxAcceptedPerRun, runAndroidLaunchEmail } from "@/lib/email/android-launch-dispatcher";
import { ANDROID_LAUNCH_CONTENT_HASH } from "@/lib/mailer/android-launch-email";

const mockRpc = jest.fn();
const mockProviderSend = jest.fn();
const mockThrottle = jest.fn();
const mockCapture = jest.fn();
const mockDb = jest.fn();
const mockInsert = jest.fn();
const mockUpdate = jest.fn();
const mockUpdateEq = jest.fn();
jest.mock("@/lib/email/lifecycle", () => ({ ...jest.requireActual("@/lib/email/lifecycle"), lifecycleRpc: (...args: unknown[]) => mockRpc(...args) }));
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServiceRoleClient: () => mockDb() }));
jest.mock("resend", () => ({ Resend: class { emails = { send: (...args: unknown[]) => mockProviderSend(...args) }; } }));
jest.mock("@/lib/utils/email-rate-limiter", () => ({ createResendRateLimiter: () => ({ throttle: () => mockThrottle() }) }));
jest.mock("@/lib/alerts/email-token", () => ({ generateEmailUnsubscribeToken: () => "token" }));
jest.mock("@sentry/nextjs", () => ({ captureMessage: (...args: unknown[]) => mockCapture(...args), captureException: jest.fn() }));
jest.mock("@react-email/render", () => ({ render: async () => "<p>html</p>" }));

const USER = "11111111-1111-4111-8111-111111111111";
const ATTEMPT = "22222222-2222-4222-8222-222222222222";
const originalEnv = { ...process.env };
const grant = (n = 0) => ({ allowed: true, attempt_id: ATTEMPT.replace(/2$/, String(n)), user_id: USER, email: "surfer@example.com", variant: "web" });
const calls = (name: string): unknown[][] => mockRpc.mock.calls.filter(([called]) => called === name);

beforeEach(() => {
  jest.resetAllMocks();
  process.env = { ...originalEnv, EMAIL_LIFECYCLE_ENABLED: "true", ANDROID_LAUNCH_EMAIL_ENABLED: "true", EMAIL_REPLY_MAILBOX: "steve@example.com", RESEND_API_KEY: "test", APP_URL: "https://www.quiversurf.app" };
  delete process.env.EMAIL_LIFECYCLE_MAX_PER_RUN; delete process.env.PLAYWRIGHT_TEST; delete process.env.NEXT_PUBLIC_E2E_DISABLE_EMAIL_SENDS; delete process.env.E2E_ALLOW_EMAIL_SENDS;
  delete process.env.ANDROID_LAUNCH_EMAIL_MAX_PER_RUN;
  mockThrottle.mockResolvedValue(undefined);
  mockInsert.mockReturnValue({ select: () => ({ single: async () => ({ data: { id: "run-1" }, error: null }) }) });
  mockUpdateEq.mockResolvedValue({ error: null });
  mockUpdate.mockReturnValue({ eq: (...args: unknown[]) => mockUpdateEq(...args) });
  mockDb.mockResolvedValue({ from: (table: string) => {
    if (table !== "cron_runs") throw new Error(`unexpected table ${table}`);
    return { insert: (...args: unknown[]) => mockInsert(...args), update: (...args: unknown[]) => mockUpdate(...args) };
  } });
});
afterAll(() => { process.env = originalEnv; });

it.each([
  ["flag off", { ANDROID_LAUNCH_EMAIL_ENABLED: undefined }],
  ["master switch off", { EMAIL_LIFECYCLE_ENABLED: undefined }],
  ["E2E send suppression", { PLAYWRIGHT_TEST: "true" }],
])("%s: live is disabled with no claim and no provider call", async (_label, env) => {
  for (const [key, value] of Object.entries(env)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  expect(await runAndroidLaunchEmail(false)).toEqual({ status: "disabled", accepted: 0 });
  expect(mockRpc).not.toHaveBeenCalled(); expect(mockProviderSend).not.toHaveBeenCalled(); expect(mockDb).not.toHaveBeenCalled();
});

it("dry run pages through one read-only function and never claims or sends, even with the flag off", async () => {
  delete process.env.ANDROID_LAUNCH_EMAIL_ENABLED;
  const page = { gate: "campaign_unapproved", listed: 40, variants: { web: 30, app: 10 }, skipped: { paused: 1 } };
  mockRpc
    .mockResolvedValueOnce({ ...page, reasons: { eligible: 20, suppressed: 5 }, page_size: 25, next_after: "33333333-3333-4333-8333-333333333333" })
    .mockResolvedValueOnce({ ...page, reasons: { eligible: 13, suppressed: 1 }, page_size: 14, next_after: "44444444-4444-4444-8444-444444444444" });
  expect(await runAndroidLaunchEmail(true)).toEqual({
    mode: "dry_run", campaign: "android-launch-2026-12", content_hash: ANDROID_LAUNCH_CONTENT_HASH,
    gate: "campaign_unapproved", listed: 40, variants: { web: 30, app: 10 }, skipped: { paused: 1 }, reasons: { eligible: 33, suppressed: 6 }, complete: true, accepted: 0,
  });
  expect(mockRpc.mock.calls).toEqual([
    ["android_launch_email_preview", { p_content_hash: ANDROID_LAUNCH_CONTENT_HASH, p_after: null, p_limit: 25 }],
    ["android_launch_email_preview", { p_content_hash: ANDROID_LAUNCH_CONTENT_HASH, p_after: "33333333-3333-4333-8333-333333333333", p_limit: 25 }],
  ]);
  expect(mockProviderSend).not.toHaveBeenCalled();
  expect(mockDb).not.toHaveBeenCalled();
});

it("an empty list gives an empty dry run", async () => {
  mockRpc.mockResolvedValueOnce({ gate: "ok", listed: 0, variants: {}, skipped: {}, reasons: {}, page_size: 0, next_after: null });
  expect(await runAndroidLaunchEmail(true)).toEqual(expect.objectContaining({ gate: "ok", listed: 0, reasons: {}, complete: true }));
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

it("live happy path: claim, begin, provider send with unsubscribe headers and idempotency key, finish", async () => {
  mockRpc.mockImplementation(async (name: string) => {
    if (name === "claim_android_launch_email") return calls(name).length === 1 ? grant(2) : { allowed: false, reason: "list_done", final: true };
    if (name === "begin_android_launch_email") return true;
    return null;
  });
  mockProviderSend.mockResolvedValue({ data: { id: "provider-1" }, error: null });
  const result = await runAndroidLaunchEmail(false);
  expect(result).toEqual(expect.objectContaining({ status: "ok", accepted: 1, reasons: { accepted: 1, list_done: 1 }, stopped: "list_done" }));
  expect(mockRpc.mock.calls.map(([name]) => name)).toEqual(["claim_android_launch_email", "begin_android_launch_email", "finish_email_lifecycle", "claim_android_launch_email"]);
  expect(calls("claim_android_launch_email")[0]).toEqual(["claim_android_launch_email", { p_content_hash: ANDROID_LAUNCH_CONTENT_HASH }]);
  const unsubscribe = `https://www.quiversurf.app/api/email/lifecycle/unsubscribe?user_id=${USER}&token=token`;
  const [payload, options] = mockProviderSend.mock.calls[0];
  expect(options).toEqual({ idempotencyKey: ATTEMPT });
  expect(payload).toEqual(expect.objectContaining({
    to: "surfer@example.com", replyTo: "steve@example.com", subject: "Quiver is on Google Play",
    headers: { "List-Unsubscribe": `<${unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    tags: [{ name: "campaign_id", value: "android-launch-2026-12" }, { name: "message_instance_id", value: ATTEMPT }],
  }));
  expect(payload.text).toContain(`Unsubscribe: ${unsubscribe}`);
  expect(calls("begin_android_launch_email")[0][1]).toEqual({ p_attempt_id: ATTEMPT, p_payload: payload });
  expect(calls("finish_email_lifecycle")[0][1]).toEqual({ p_attempt_id: ATTEMPT, p_provider_id: "provider-1" });
  expect(calls("begin_email_lifecycle")).toHaveLength(0);
});

it("counts per-user skips and stops on a run-level reason without sending", async () => {
  const replies = [
    { allowed: false, reason: "suppressed", final: false },
    { allowed: false, reason: "paused", final: false },
    { allowed: false, reason: "campaign_unapproved", final: true },
  ];
  mockRpc.mockImplementation(async () => replies.shift());
  expect(await runAndroidLaunchEmail(false)).toEqual(expect.objectContaining({ status: "ok", accepted: 0, reasons: { suppressed: 1, paused: 1, campaign_unapproved: 1 }, stopped: "campaign_unapproved" }));
  expect(mockRpc).toHaveBeenCalledTimes(3); expect(mockProviderSend).not.toHaveBeenCalled();
});

it("a begin that refuses cancels the send and moves on", async () => {
  mockRpc.mockImplementation(async (name: string) => {
    if (name === "claim_android_launch_email") return calls(name).length === 1 ? grant(2) : { allowed: false, reason: "list_done", final: true };
    if (name === "begin_android_launch_email") return false;
    return null;
  });
  expect(await runAndroidLaunchEmail(false)).toEqual(expect.objectContaining({ accepted: 0, reasons: { cancelled: 1, list_done: 1 } }));
  expect(mockProviderSend).not.toHaveBeenCalled();
});

it("provider failure marks the attempt unknown, stops the run, and never retries", async () => {
  mockRpc.mockImplementation(async (name: string) => name === "claim_android_launch_email" ? grant(calls(name).length) : name === "begin_android_launch_email" ? true : null);
  mockProviderSend.mockResolvedValue({ data: null, error: { name: "application_error", message: "timeout" } });
  const result = await runAndroidLaunchEmail(false);
  expect(result).toEqual(expect.objectContaining({ status: "attention", accepted: 0, reasons: { unknown: 1 } }));
  expect(calls("claim_android_launch_email")).toHaveLength(1);
  expect(mockProviderSend).toHaveBeenCalledTimes(1);
  expect(calls("mark_email_lifecycle_unknown")).toEqual([["mark_email_lifecycle_unknown", { p_attempt_id: "22222222-2222-4222-8222-222222222221" }]]);
  expect(calls("finish_email_lifecycle")).toHaveLength(0);
  expect(mockCapture).toHaveBeenCalledWith("Android launch email handoff unknown", expect.anything());
});

it.each([
  [undefined, 5], ["", 5], ["0", 5], ["201", 5], ["5.5", 5], ["12", 12], ["1", 1], ["200", 200],
])("parses the launch burst guard %s", (value, expected) => {
  if (value === undefined) delete process.env.ANDROID_LAUNCH_EMAIL_MAX_PER_RUN;
  else process.env.ANDROID_LAUNCH_EMAIL_MAX_PER_RUN = value;
  process.env.EMAIL_LIFECYCLE_MAX_PER_RUN = "1";
  expect(androidLaunchMaxAcceptedPerRun()).toBe(expected);
});

it("respects its own per-run cap, not the lifecycle cap", async () => {
  process.env.EMAIL_LIFECYCLE_MAX_PER_RUN = "1";
  process.env.ANDROID_LAUNCH_EMAIL_MAX_PER_RUN = "2";
  mockRpc.mockImplementation(async (name: string) => name === "claim_android_launch_email" ? grant(calls(name).length) : name === "begin_android_launch_email" ? true : null);
  mockProviderSend.mockImplementation(async () => ({ data: { id: `provider-${mockProviderSend.mock.calls.length}` }, error: null }));
  expect(await runAndroidLaunchEmail(false)).toEqual(expect.objectContaining({ status: "ok", accepted: 2 }));
  expect(calls("claim_android_launch_email")).toHaveLength(2);
  expect(mockProviderSend).toHaveBeenCalledTimes(2);
  expect(mockThrottle).toHaveBeenCalledTimes(2);
});

it("a storage error in the claim throws; it is not counted as a skip", async () => {
  mockRpc.mockRejectedValueOnce(new Error("Lifecycle storage failed: claim_android_launch_email: 57014"));
  await expect(runAndroidLaunchEmail(false)).rejects.toThrow("57014");
  expect(mockProviderSend).not.toHaveBeenCalled();
});

it("a malformed reservation throws before any provider call", async () => {
  mockRpc.mockResolvedValueOnce({ allowed: true, attempt_id: ATTEMPT });
  await expect(runAndroidLaunchEmail(false)).rejects.toThrow("Invalid android launch reservation");
  expect(mockProviderSend).not.toHaveBeenCalled();
});

it("an address the provider cannot take is a recorded skip, and the run goes on", async () => {
  mockRpc.mockImplementation(async (name: string) => {
    if (name !== "claim_android_launch_email") return null;
    return calls(name).length === 1 ? { ...grant(2), email: "not an address" } : { allowed: false, reason: "list_done", final: true };
  });
  expect(await runAndroidLaunchEmail(false)).toEqual(expect.objectContaining({ status: "ok", accepted: 0, reasons: { invalid_email: 1, list_done: 1 } }));
  expect(calls("skip_android_launch_email")).toEqual([["skip_android_launch_email", { p_attempt_id: ATTEMPT, p_reason: "invalid_email" }]]);
  expect(calls("begin_android_launch_email")).toHaveLength(0);
  expect(mockProviderSend).not.toHaveBeenCalled();
});

it("any other malformed claim still throws and is not treated as a bad address", async () => {
  mockRpc.mockResolvedValueOnce({ ...grant(2), variant: "ios" });
  await expect(runAndroidLaunchEmail(false)).rejects.toThrow();
  expect(calls("skip_android_launch_email")).toHaveLength(0);
  expect(mockProviderSend).not.toHaveBeenCalled();
});

it("a dry run that runs out of time says it is not complete", async () => {
  const now = jest.spyOn(Date, "now");
  let clock = 0;
  now.mockImplementation(() => (clock += 100_000));
  mockRpc.mockResolvedValue({ gate: "ok", listed: 1000, variants: { web: 1000 }, skipped: {}, reasons: { eligible: 25 }, page_size: 25, next_after: "33333333-3333-4333-8333-333333333333" });
  try {
    expect(await runAndroidLaunchEmail(true)).toEqual(expect.objectContaining({ complete: false, reasons: { eligible: 50 } }));
  } finally { now.mockRestore(); }
});

it("a deferral moves on; only deferred rows left stops the run as ok", async () => {
  const replies = [
    { allowed: false, reason: "recent_contact", final: false },
    { allowed: false, reason: "unresolved_handoff", final: false },
    { allowed: false, reason: "only_deferred_left", final: true },
  ];
  mockRpc.mockImplementation(async () => replies.shift());
  expect(await runAndroidLaunchEmail(false)).toEqual(expect.objectContaining({
    status: "ok", accepted: 0, reasons: { recent_contact: 1, unresolved_handoff: 1, only_deferred_left: 1 }, stopped: "only_deferred_left",
  }));
  expect(mockProviderSend).not.toHaveBeenCalled();
});

it("sending switched off after a claim releases the reservation and reports disabled", async () => {
  mockRpc.mockImplementation(async (name: string) => {
    if (name !== "claim_android_launch_email") return null;
    delete process.env.ANDROID_LAUNCH_EMAIL_ENABLED;
    return grant(2);
  });
  expect(await runAndroidLaunchEmail(false)).toEqual(expect.objectContaining({ status: "disabled", accepted: 0, reasons: { disabled: 1 } }));
  expect(calls("release_android_launch_email")).toEqual([["release_android_launch_email", { p_attempt_id: ATTEMPT }]]);
  expect(calls("begin_android_launch_email")).toHaveLength(0);
  expect(calls("claim_android_launch_email")).toHaveLength(1);
  expect(mockProviderSend).not.toHaveBeenCalled();
});

it("a live run records a cron_runs row from start to finish", async () => {
  mockRpc.mockImplementation(async (name: string) => {
    if (name === "claim_android_launch_email") return calls(name).length === 1 ? grant(2) : { allowed: false, reason: "list_done", final: true };
    if (name === "begin_android_launch_email") return true;
    return null;
  });
  mockProviderSend.mockResolvedValue({ data: { id: "provider-1" }, error: null });
  await runAndroidLaunchEmail(false);
  expect(mockInsert).toHaveBeenCalledWith({ route: "/api/cron/android-launch-email", job: "android-launch-email", status: "started",
    summary: { campaign: "android-launch-2026-12", content_hash: ANDROID_LAUNCH_CONTENT_HASH } });
  expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: "ok", error_message: null, produced: 1,
    finished_at: expect.any(String), summary: { reasons: { accepted: 1, list_done: 1 }, stopped: "list_done" } }));
  expect(mockUpdateEq).toHaveBeenCalledWith("id", "run-1");
});

it("an unknown handoff records the run as an error", async () => {
  mockRpc.mockImplementation(async (name: string) => name === "claim_android_launch_email" ? grant(1) : name === "begin_android_launch_email" ? true : null);
  mockProviderSend.mockResolvedValue({ data: null, error: { name: "application_error", message: "timeout" } });
  await runAndroidLaunchEmail(false);
  expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: "error", produced: 0,
    error_message: "Email provider acceptance unknown; handoff requires reconciliation" }));
});

it("a thrown run error is recorded and still thrown", async () => {
  mockRpc.mockRejectedValueOnce(new Error("Lifecycle storage failed: claim_android_launch_email: 57014"));
  await expect(runAndroidLaunchEmail(false)).rejects.toThrow("57014");
  expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: "error", error_message: "Lifecycle storage failed: claim_android_launch_email: 57014" }));
});

it("a missing run ledger blocks every claim", async () => {
  mockInsert.mockReturnValue({ select: () => ({ single: async () => ({ data: null, error: new Error("ledger down") }) }) });
  await expect(runAndroidLaunchEmail(false)).rejects.toThrow("Cannot persist android launch run");
  expect(mockRpc).not.toHaveBeenCalled(); expect(mockProviderSend).not.toHaveBeenCalled();
});

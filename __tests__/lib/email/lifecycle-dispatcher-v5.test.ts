/** @jest-environment node */
// The v5 constants are read at module load, so the flags are set before the dispatcher is required.
process.env.TRIAL_FEEDBACK_ENABLED = "true";
process.env.LIFECYCLE_V5_ENABLED = "true";
const mockRpc = jest.fn(); const mockDb = jest.fn(); const mockSend = jest.fn(); const mockLoad = jest.fn(); const mockRender = jest.fn();
jest.mock("@/lib/subscription/offer-automation", () => ({ refreshLifecycleEligibility: async () => ({ checked: 0, failed: 0 }), refreshLifecycleCohortEligibility: async () => ({ checked: 0, failed: 0 }), refreshLifecycleUserEligibility: async () => undefined }));
jest.mock("@/lib/email/gmail-replies", () => ({ checkGmailRepliesBeforeSend: async () => ({ checked: 0, recorded: 0 }), gmailFailureCode: () => "x" }));
jest.mock("@/lib/email/lifecycle", () => ({ ...jest.requireActual("@/lib/email/lifecycle"), lifecycleRpc: (...args: unknown[]) => mockRpc(...args) }));
jest.mock("@/lib/email/welcome-context", () => ({ loadWelcomeContext: (...args: unknown[]) => mockLoad(...args) }));
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServiceRoleClient: () => mockDb() }));
jest.mock("@/lib/mailer/client", () => ({ getBaseUrl: () => "https://www.quiversurf.app", sendReservedLifecycleEmail: (...args: unknown[]) => mockSend(...args) }));
jest.mock("@/lib/mailer/lifecycle-email", () => ({ LIFECYCLE_CONTENT_HASH: "v5-hash", renderLifecycleEmail: (...args: unknown[]) => mockRender(...args) }));
jest.mock("@/lib/utils/email-rate-limiter", () => ({ createResendRateLimiter: () => ({ throttle: async () => {} }) }));
jest.mock("@/lib/alerts/email-token", () => ({ generateEmailUnsubscribeToken: () => "token" }));
const { runEmailLifecycle } = require("@/lib/email/lifecycle-dispatcher") as typeof import("@/lib/email/lifecycle-dispatcher");

const USER = "11111111-1111-4111-8111-111111111111";
const HOME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const decision = (job: string) => ({ user_id: USER, campaign_id: "startup-lifecycle-v5", status: "due", reason: "eligible", job,
  source: { audience: "free", email: "surfer@example.com", name: null, home_beach_id: HOME, sessions: 0, last_completion: null, trial_end: null } });
const context = { beach: { name: "Doheny", slug: "doheny-state-beach" }, hasBoard: false };

function setup(job: string, claim: () => Promise<unknown>): string[] {
  const order: string[] = [];
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  process.env.EMAIL_REPLY_MAILBOX = "support@example.com";
  mockRpc.mockImplementation(async (name: string, args: unknown): Promise<unknown> => {
    order.push(name);
    if (name === "email_lifecycle_cohort") return [USER];
    if (name === "reconcile_email_lifecycle") return { unknown_handoffs: 0, expired_reservations: 0 };
    if (name === "evaluate_email_lifecycle") return decision(job);
    if (name === "claim_email_lifecycle") { expect(args).toEqual({ p_user_id: USER, p_version: 5, p_content_hash: "v5-hash" }); return claim(); }
    if (name === "email_automation_health") return { due_unsent: 0, enrollment_pending: 0 };
    return null;
  });
  mockLoad.mockImplementation(async () => { order.push("loadWelcomeContext"); return context; });
  mockRender.mockResolvedValue({ subject: "Good for who?", html: "x", text: "x" });
  mockSend.mockResolvedValue("accepted");
  const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
  return order;
}

beforeEach(() => jest.clearAllMocks());

it("reads the beach and boards for the claimed welcome and passes them to the renderer", async () => {
  const order = setup("welcome", async () => ({ allowed: true, attempt_id: USER, decision: decision("welcome") }));
  await expect(runEmailLifecycle(false)).resolves.toMatchObject({ accepted: 1 });
  expect(mockLoad).toHaveBeenCalledWith({ userId: USER, homeBeachId: HOME });
  expect(order.indexOf("loadWelcomeContext")).toBeGreaterThan(order.indexOf("claim_email_lifecycle"));
  expect(mockRender.mock.calls[0][6]).toBe(context);
  expect(mockSend).toHaveBeenCalledWith(USER, expect.objectContaining({ tags: expect.arrayContaining([{ name: "campaign_id", value: "startup-lifecycle-v5" }]) }));
});

it("reads nothing for other jobs or a held claim", async () => {
  setup("activation", async () => ({ allowed: true, attempt_id: USER, decision: decision("activation") }));
  await runEmailLifecycle(false);
  setup("welcome", async () => ({ allowed: false, reason: "in_flight" }));
  await runEmailLifecycle(false);
  expect(mockLoad).not.toHaveBeenCalled();
  expect(mockRender).toHaveBeenCalledTimes(1);
  expect(mockRender.mock.calls[0][6]).toBeUndefined();
});
export {};

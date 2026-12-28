/** @jest-environment node */
import { lifecycleMaxAcceptedPerRun, runEmailLifecycle } from "@/lib/email/lifecycle-dispatcher";
const mockRefreshUser = jest.fn();
const mockRefreshEligibility = jest.fn();
const mockRefreshCohort = jest.fn();
jest.mock("@/lib/subscription/offer-automation", () => ({ refreshLifecycleEligibility: () => mockRefreshEligibility(), refreshLifecycleCohortEligibility: (...args: unknown[]) => mockRefreshCohort(...args), refreshLifecycleUserEligibility: (...args: unknown[]) => mockRefreshUser(...args) }));
const mockReplyCheck = jest.fn();
jest.mock("@/lib/email/gmail-replies", () => ({ checkGmailRepliesBeforeSend: () => mockReplyCheck(), gmailFailureCode: () => "gmail_transport_error" }));
const mockRpc = jest.fn(); const mockDb = jest.fn(); const mockSend = jest.fn();
jest.mock("@/lib/email/lifecycle", () => ({ ...jest.requireActual("@/lib/email/lifecycle"), lifecycleRpc: (...args: unknown[]) => mockRpc(...args) }));
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServiceRoleClient: () => mockDb() }));
jest.mock("@/lib/mailer/client", () => ({ getBaseUrl: () => "https://www.quiversurf.app", sendReservedLifecycleEmail: (...args: unknown[]) => mockSend(...args) }));
jest.mock("@/lib/mailer/lifecycle-email", () => ({ LIFECYCLE_CONTENT_HASH: "hash", renderLifecycleEmail: async () => ({ subject: "hello", html: "hello", text: "hello" }) }));
jest.mock("@/lib/utils/email-rate-limiter", () => ({ createResendRateLimiter: () => ({ throttle: async () => {} }) }));
jest.mock("@/lib/alerts/email-token", () => ({ generateEmailUnsubscribeToken: () => "token" }));
const originalEnv = { ...process.env };
beforeEach(() => { jest.resetAllMocks(); process.env = { ...originalEnv }; delete process.env.EMAIL_LIFECYCLE_ENABLED; delete process.env.PRO_OFFERS_ENABLED; mockRefreshEligibility.mockResolvedValue({ checked: 0, failed: 0 }); mockRefreshCohort.mockResolvedValue({ checked: 0, failed: 0 }); mockReplyCheck.mockResolvedValue({ checked: 4, recorded: 2 }); });
afterAll(() => { process.env = originalEnv; });
it.each([
  [undefined, 5], ["", 5], ["0", 5], ["201", 5], ["5.5", 5], ["12", 12], ["1", 1], ["200", 200],
])("parses lifecycle burst guard %s", (value, expected) => {
  if (value === undefined) delete process.env.EMAIL_LIFECYCLE_MAX_PER_RUN;
  else process.env.EMAIL_LIFECYCLE_MAX_PER_RUN = value;
  expect(lifecycleMaxAcceptedPerRun()).toBe(expected);
});
it("disabled mode does not read or write production state", async () => {
  expect(await runEmailLifecycle(false)).toEqual({ status: "disabled", accepted: 0 });
  expect(mockRpc).not.toHaveBeenCalled(); expect(mockDb).not.toHaveBeenCalled(); expect(mockSend).not.toHaveBeenCalled();
});
it("dry run counts reasons through read-only functions, without reservations or provider credentials", async () => {
  const userId = "11111111-1111-4111-8111-111111111111";
  mockRpc.mockResolvedValueOnce([userId]).mockResolvedValueOnce({ user_id: userId, campaign_id: null, status: "held", reason: "consent_or_history_unknown" });
  expect(await runEmailLifecycle(true)).toEqual({ mode: "dry_run", candidates: 1, reasons: { consent_or_history_unknown: 1 }, accepted: 0 });
  expect(mockRpc.mock.calls).toEqual([["email_lifecycle_cohort"], ["evaluate_email_lifecycle", { p_user_id: userId }]]);
  expect(mockDb).not.toHaveBeenCalled(); expect(mockSend).not.toHaveBeenCalled();
});
it("a missing run ledger blocks all provider work", async () => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true"; mockRpc.mockResolvedValue([]);
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: null, error: new Error("ledger down") }) }) }) }) });
  await expect(runEmailLifecycle(false)).rejects.toThrow("Cannot persist lifecycle run"); expect(mockSend).not.toHaveBeenCalled();
});

it("reply check failure blocks every handoff and returns attention", async () => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  const userId = "11111111-1111-4111-8111-111111111111";
  mockRpc.mockResolvedValueOnce([userId]).mockResolvedValueOnce({ unknown_handoffs: 0, expired_reservations: 0 }).mockResolvedValueOnce({
    user_id: userId, campaign_id: null, status: "due", reason: "eligible", job: "welcome", source: {
      email: "surfer@example.com", name: null, home_beach_id: null, sessions: 0, last_completion: null, trial_end: null,
    },
  });
  mockReplyCheck.mockRejectedValueOnce(Error("history gap"));
  const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
  await expect(runEmailLifecycle(false)).resolves.toMatchObject({ status: "attention", accepted: 0, reply_check: { status: "failed" } });
  expect(mockSend).not.toHaveBeenCalled(); expect(mockRpc).not.toHaveBeenCalledWith("claim_email_lifecycle", expect.anything());
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "error", error_message: "Email reply check failed: gmail_transport_error", produced: 0, summary: expect.objectContaining({ reply_check: { status: "failed", reason: "gmail_transport_error" } }) }));
});

it("skips the reply check when no candidate is due", async () => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  const userId = "11111111-1111-4111-8111-111111111111";
  mockRpc.mockImplementation(async name => name === "email_lifecycle_cohort" ? [userId] : name === "reconcile_email_lifecycle" ? { unknown_handoffs: 0, expired_reservations: 0 } : name === "evaluate_email_lifecycle" ? { user_id: userId, campaign_id: null, status: "held", reason: "quiet" } : name === "email_automation_health" ? { due_unsent: 0, enrollment_pending: 0, approval_unavailable: 0 } : null);
  const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
  await expect(runEmailLifecycle(false)).resolves.toMatchObject({ status: "ok", reply_check: { status: "skipped" } });
  expect(mockReplyCheck).not.toHaveBeenCalled();
  expect(mockRpc.mock.calls.filter(([name]) => name === "evaluate_email_lifecycle")).toHaveLength(1);
});

it("fails an empty run when approval is unavailable and records health counts", async () => {
 process.env.EMAIL_LIFECYCLE_ENABLED = "true";
 mockRpc.mockImplementation(async name => name === "email_lifecycle_cohort" ? [] : name === "reconcile_email_lifecycle" ? {unknown_handoffs:0,expired_reservations:0} : name === "email_automation_health" ? {due_unsent:0,enrollment_pending:0,approval_unavailable:1} : null);
 const update=jest.fn().mockReturnValue({eq:async () => ({error:null})});
 mockDb.mockResolvedValue({from:() => ({insert:() => ({select:() => ({single:async () => ({data:{id:"run"},error:null})})}),update})});
 const errorMessage = "0 due recipient(s) unsent over 30 min; 0 enrollment pending; 1 approval unavailable";
 expect(await runEmailLifecycle(false)).toMatchObject({status:"attention",error_message:errorMessage,accepted:0});
 expect(update).toHaveBeenCalledWith(expect.objectContaining({status:"error",error_message:errorMessage,produced:0,summary:expect.objectContaining({health:{due_unsent:0,enrollment_pending:0,approval_unavailable:1}})}));
 expect(mockSend).not.toHaveBeenCalled();
});

it.each([
  { health: { due_unsent: 0, enrollment_pending: 0, approval_unavailable: 0 }, errorMessage: null },
  { health: { due_unsent: 2, enrollment_pending: 0, approval_unavailable: 0 }, errorMessage: "2 due recipient(s) unsent over 30 min; 0 enrollment pending; 0 approval unavailable" },
  { health: { due_unsent: 0, enrollment_pending: 3, approval_unavailable: 0 }, errorMessage: "0 due recipient(s) unsent over 30 min; 3 enrollment pending; 0 approval unavailable" },
])("preserves every deliberate skip and fails only for health backlog: %j", async ({ health, errorMessage }) => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  process.env.EMAIL_REPLY_MAILBOX = "support@example.com";
  const reasons = ["no_relevant_job", "timezone_unknown", "version_mismatch", "cadence_or_quiet_hours", "entitlement_review_stale"];
  const users = reasons.map((_, index) => `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`);
  mockRpc.mockImplementation(async (name: string, args?: { p_user_id: string }): Promise<unknown> => {
    if (name === "email_lifecycle_cohort") return users;
    if (name === "reconcile_email_lifecycle") return { unknown_handoffs: 0, expired_reservations: 0 };
    if (name === "evaluate_email_lifecycle") return args!.p_user_id === users[2] ? { user_id: args!.p_user_id, campaign_id: null, status: "due", reason: "eligible", job: "welcome" } : { user_id: args!.p_user_id, campaign_id: null, status: "held", reason: reasons[users.indexOf(args!.p_user_id)] };
    if (name === "claim_email_lifecycle") return { allowed: false, reason: "version_mismatch" };
    if (name === "email_automation_health") return health;
    return null;
  });
  const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
  const counts = Object.fromEntries(reasons.map(reason => [reason, 1]));
  const hasBacklog = errorMessage !== null;
  expect(await runEmailLifecycle(false)).toMatchObject({ status: hasBacklog ? "attention" : "ok", ...(hasBacklog ? { error_message: errorMessage } : {}), candidates: 5, accepted: 0, reasons: counts, health });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: hasBacklog ? "error" : "ok", error_message: errorMessage, produced: 0, summary: expect.objectContaining({ reasons: counts, health, reply_check: { status: "ok", checked: 4, recorded: 2 } }) }));
  expect(mockSend).not.toHaveBeenCalled();
  expect(mockReplyCheck).toHaveBeenCalledTimes(1);
  expect(mockRpc.mock.calls.filter(([name]) => name === "record_email_lifecycle_decision")).toHaveLength(5);
});

it.each(["email_lifecycle_cohort", "reconcile_email_lifecycle", "email_automation_health"])("records a %s query failure with its cause", async failedQuery => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  const userId = "11111111-1111-4111-8111-111111111111";
  mockRpc.mockImplementation(async (name: string): Promise<unknown> => {
    if (name === failedQuery) throw new Error(`Lifecycle storage failed: ${name}`);
    if (name === "email_lifecycle_cohort") return [userId];
    if (name === "reconcile_email_lifecycle") return { unknown_handoffs: 0, expired_reservations: 0 };
    if (name === "evaluate_email_lifecycle") return { user_id: userId, campaign_id: null, status: "held", reason: "timezone_unknown" };
    return null;
  });
  const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
  await expect(runEmailLifecycle(false)).rejects.toThrow(`Lifecycle storage failed: ${failedQuery}`);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "error", error_message: `Lifecycle storage failed: ${failedQuery}` }));
  expect(update.mock.calls[0][0].summary.reasons).toEqual(failedQuery === "email_automation_health" ? { timezone_unknown: 1 } : {});
  expect(mockSend).not.toHaveBeenCalled();
});

const cohortUsers = (count: number): string[] => Array.from({ length: count }, (_, i) => `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`);
const dueDecision = (userId: string) => ({ user_id: userId, campaign_id: null, status: "due", reason: "eligible", job: "welcome", source: { email: "surfer@example.com", name: null, home_beach_id: null, sessions: 0, last_completion: null, trial_end: null } });
const rpcUserIds = (name: string): string[] => mockRpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args.p_user_id);

it("skips users whose evaluation fails and still serves the rest of the cohort", async () => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  process.env.EMAIL_REPLY_MAILBOX = "support@example.com";
  const users = cohortUsers(4);
  const timeout = "Lifecycle storage failed: evaluate_email_lifecycle: 57014 canceling statement due to statement timeout";
  mockRpc.mockImplementation(async (name: string, args?: { p_user_id: string }): Promise<unknown> => {
    if (name === "email_lifecycle_cohort") return users;
    if (name === "reconcile_email_lifecycle") return { unknown_handoffs: 0, expired_reservations: 0 };
    if (name === "evaluate_email_lifecycle") {
      if (args!.p_user_id === users[1]) throw new Error(timeout);
      // A malformed decision is a failure too, but only the first failure's message is reported.
      if (args!.p_user_id === users[3]) return { user_id: args!.p_user_id, status: "due" };
      return args!.p_user_id === users[2] ? dueDecision(users[2]) : { user_id: args!.p_user_id, campaign_id: null, status: "held", reason: "quiet" };
    }
    if (name === "claim_email_lifecycle") return { allowed: true, attempt_id: args!.p_user_id, decision: dueDecision(args!.p_user_id) };
    if (name === "email_automation_health") return { due_unsent: 0, enrollment_pending: 0, approval_unavailable: 0 };
    return null;
  });
  mockSend.mockResolvedValue("accepted");
  const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
  const errorMessage = `Lifecycle evaluation failed for 2 user(s): ${timeout}`;
  const result = await runEmailLifecycle(false);
  expect(result).toMatchObject({ status: "attention", error_message: errorMessage, candidates: 4, accepted: 1 });
  expect(result.reasons).toEqual({ quiet: 1, accepted: 1 });
  // Decisions stay aligned with their users: the due user after the failed one is the one claimed.
  expect(rpcUserIds("record_email_lifecycle_decision")).toEqual([users[0], users[2]]);
  expect(rpcUserIds("claim_email_lifecycle")).toEqual([users[2]]);
  expect(mockSend).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "error", error_message: errorMessage, produced: 1 }));
});

it("never claims a due user whose decision cannot be recorded", async () => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  process.env.EMAIL_REPLY_MAILBOX = "support@example.com";
  const users = cohortUsers(2);
  const timeout = "Lifecycle storage failed: record_email_lifecycle_decision: 57014 canceling statement due to statement timeout";
  mockRpc.mockImplementation(async (name: string, args?: { p_user_id: string }): Promise<unknown> => {
    if (name === "email_lifecycle_cohort") return users;
    if (name === "reconcile_email_lifecycle") return { unknown_handoffs: 0, expired_reservations: 0 };
    if (name === "evaluate_email_lifecycle") return dueDecision(args!.p_user_id);
    if (name === "record_email_lifecycle_decision" && args!.p_user_id === users[0]) throw new Error(timeout);
    if (name === "claim_email_lifecycle") return { allowed: true, attempt_id: args!.p_user_id, decision: dueDecision(args!.p_user_id) };
    if (name === "email_automation_health") return { due_unsent: 0, enrollment_pending: 0, approval_unavailable: 0 };
    return null;
  });
  mockSend.mockResolvedValue("accepted");
  const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
  const errorMessage = `Lifecycle decision record failed for 1 user(s): ${timeout}`;
  expect(await runEmailLifecycle(false)).toMatchObject({ status: "attention", error_message: errorMessage, candidates: 2, accepted: 1 });
  expect(rpcUserIds("claim_email_lifecycle")).toEqual([users[1]]);
  expect(mockSend).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "error", error_message: errorMessage, produced: 1 }));
});

it("a claim failure still aborts the run with its cause", async () => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  process.env.EMAIL_REPLY_MAILBOX = "support@example.com";
  const [userId] = cohortUsers(1);
  const failure = "Lifecycle storage failed: claim_email_lifecycle: 57014 canceling statement due to statement timeout";
  mockRpc.mockImplementation(async (name: string): Promise<unknown> => {
    if (name === "email_lifecycle_cohort") return [userId];
    if (name === "reconcile_email_lifecycle") return { unknown_handoffs: 0, expired_reservations: 0 };
    if (name === "evaluate_email_lifecycle") return dueDecision(userId);
    if (name === "claim_email_lifecycle") throw new Error(failure);
    return null;
  });
  const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
  await expect(runEmailLifecycle(false)).rejects.toThrow(failure);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "error", error_message: failure, produced: 0 }));
  expect(mockSend).not.toHaveBeenCalled();
});

it.each(["eligibility", "handoff", "unknown", "accepted"])("reports %s outcomes with accurate status and failure detail", async outcome => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  process.env.EMAIL_REPLY_MAILBOX = "support@example.com";
  const userId = "11111111-1111-4111-8111-111111111111";
  const decision = { user_id: userId, campaign_id: null, status: "due", reason: "eligible", job: "welcome", source: { email: "surfer@example.com", name: null, home_beach_id: null, sessions: 0, last_completion: null, trial_end: null } };
  mockRpc.mockImplementation(async (name: string): Promise<unknown> => {
    if (name === "email_lifecycle_cohort") return [userId];
    if (name === "reconcile_email_lifecycle") return { unknown_handoffs: outcome === "handoff" ? 2 : 0, expired_reservations: 0 };
    if (name === "evaluate_email_lifecycle") return decision;
    if (name === "claim_email_lifecycle") return { allowed: true, attempt_id: userId, decision };
    if (name === "email_automation_health") return { due_unsent: 0, enrollment_pending: 0 };
    return null;
  });
  if (outcome === "eligibility") mockRefreshEligibility.mockResolvedValue({ checked: 0, failed: 1 });
  mockSend.mockResolvedValue(outcome === "unknown" ? "unknown" : "accepted");
  const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
  const errorMessage = outcome === "eligibility" ? "Lifecycle eligibility refresh failed for 1 user(s)" : outcome === "handoff" ? "Email lifecycle has 2 unresolved handoff(s)" : outcome === "unknown" ? "Email provider acceptance unknown; handoff requires reconciliation" : null;
  expect(await runEmailLifecycle(false)).toMatchObject({ status: errorMessage ? "attention" : "ok", ...(errorMessage ? { error_message: errorMessage } : {}) });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: errorMessage ? "error" : "ok", error_message: errorMessage, produced: ["eligibility", "accepted"].includes(outcome) ? 1 : 0 }));
  expect(mockSend).toHaveBeenCalledTimes(outcome === "handoff" ? 0 : 1);
});

it.each([false, true])("refreshes promo eligibility before reservation; provider failure=%s", async providerFails => {
 process.env.EMAIL_LIFECYCLE_ENABLED = "true";
 process.env.EMAIL_REPLY_MAILBOX = "support@example.com";
 const userId = "11111111-1111-4111-8111-111111111111";
 const order: string[] = [];
 mockRefreshUser.mockImplementation(async () => { order.push("provider_read"); if (providerFails) throw Error("provider unavailable"); });
 mockRpc.mockImplementation(async name => {
  if (name === "email_lifecycle_cohort") return [userId];
  if (name === "reconcile_email_lifecycle") return { unknown_handoffs:0, expired_reservations:0 };
  if (name === "evaluate_email_lifecycle") return { user_id:userId,campaign_id:"startup-lifecycle-v1",status:"due",reason:"eligible",job:"offer_ready",source:{audience:"free",email:"surfer@example.com",name:null,home_beach_id:null,sessions:5,last_completion:null,trial_end:null,offer_id:"33333333-3333-4333-8333-333333333333",offer_months:1} };
  if (name === "claim_email_lifecycle") { order.push("reservation"); return { allowed:false,reason:"eligibility_changed" }; }
  if (name === "email_automation_health") return { due_unsent:0,enrollment_pending:0 };
  if (name === "gmail_reply_known") return [];
  return null;
 });
 const update = jest.fn().mockReturnValue({ eq:async () => ({ error:null }) });
 mockDb.mockResolvedValue({from:() => ({insert:() => ({select:() => ({single:async () => ({data:{id:"run"},error:null})})}),update})});
 const result = runEmailLifecycle(false);
 const outcome = await result.catch(error => ({ error:error.message }));
 expect(outcome).toMatchObject(providerFails ? { error:"provider unavailable" } : { accepted:0 });
 expect(order).toEqual(providerFails ? ["provider_read"] : ["provider_read", "reservation"]);
 expect(mockRpc.mock.calls.filter(([name]) => name === "evaluate_email_lifecycle")).toHaveLength(1);
 expect(mockRefreshUser).toHaveBeenCalledWith(userId);
 expect(mockSend).not.toHaveBeenCalled();
 expect(update).toHaveBeenCalledWith(expect.objectContaining(providerFails ? { status:"error", error_message:"provider unavailable" } : { status:"ok", error_message:null }));
});

it("evaluates candidates a few at a time so one hourly burst cannot hit the statement timeout", async () => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  const users = Array.from({ length: 12 }, (_, i) => `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`);
  let inFlight = 0, peak = 0;
  mockRpc.mockImplementation(async (name: string, args?: Record<string, string>): Promise<unknown> => {
    if (name === "email_lifecycle_cohort") return users;
    if (name === "reconcile_email_lifecycle") return { unknown_handoffs: 0, expired_reservations: 0 };
    if (name === "evaluate_email_lifecycle") {
      peak = Math.max(peak, ++inFlight);
      await new Promise(resolve => setImmediate(resolve));
      inFlight--;
      return { user_id: args!.p_user_id, campaign_id: null, status: "held", reason: `r${users.indexOf(args!.p_user_id)}` };
    }
    if (name === "email_automation_health") return { due_unsent: 0, enrollment_pending: 0, approval_unavailable: 0 };
    return null;
  });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update: () => ({ eq: async () => ({ error: null }) }) }) });
  const result = await runEmailLifecycle(false);
  expect(peak).toBe(5);
  // Decisions stay aligned with their users despite batching.
  expect(result.reasons).toEqual(Object.fromEntries(users.map((_, i) => [`r${i}`, 1])));
});

const invalidEmailRun = async (badEmail: string, extraFailure?: string) => {
  process.env.EMAIL_LIFECYCLE_ENABLED = "true";
  process.env.EMAIL_REPLY_MAILBOX = "support@example.com";
  const users = cohortUsers(3);
  mockRpc.mockImplementation(async (name: string, args?: { p_user_id: string }): Promise<unknown> => {
    if (name === "email_lifecycle_cohort") return users;
    if (name === "reconcile_email_lifecycle") return { unknown_handoffs: 0, expired_reservations: 0 };
    if (name === "evaluate_email_lifecycle") {
      if (args!.p_user_id === users[0]) return { ...dueDecision(users[0]), source: { ...dueDecision(users[0]).source, email: badEmail } };
      if (args!.p_user_id === users[2] && extraFailure) throw new Error(extraFailure);
      return dueDecision(args!.p_user_id);
    }
    if (name === "claim_email_lifecycle") return { allowed: true, attempt_id: args!.p_user_id, decision: dueDecision(args!.p_user_id) };
    if (name === "email_automation_health") return { due_unsent: 0, enrollment_pending: 0, approval_unavailable: 0 };
    return null;
  });
  mockSend.mockResolvedValue("accepted");
  const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
  mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
  return { users, update, result: await runEmailLifecycle(false) };
};

it("skips a user whose address is not a valid email without failing the run", async () => {
  const { users, update, result } = await invalidEmailRun("surfer@localhost");
  expect(result).toMatchObject({ status: "ok", candidates: 3, accepted: 2 });
  expect(result.reasons).toEqual({ invalid_email: 1, accepted: 2 });
  expect(rpcUserIds("record_email_lifecycle_decision")).toEqual([users[1], users[2]]);
  expect(rpcUserIds("claim_email_lifecycle")).not.toContain(users[0]);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "ok", error_message: null }));
});

it("trims spaces around a stored address before it checks the format", async () => {
  const { users, result } = await invalidEmailRun("  surfer@example.com ");
  expect(result).toMatchObject({ status: "ok", accepted: 3 });
  expect(rpcUserIds("record_email_lifecycle_decision")).toContain(users[0]);
});

it("an invalid address does not hide a different evaluation failure", async () => {
  const timeout = "Lifecycle storage failed: evaluate_email_lifecycle: 57014 canceling statement due to statement timeout";
  const { update, result } = await invalidEmailRun("not-an-email", timeout);
  const errorMessage = `Lifecycle evaluation failed for 1 user(s): ${timeout}`;
  expect(result).toMatchObject({ status: "attention", error_message: errorMessage });
  expect(result.reasons).toEqual({ invalid_email: 1, accepted: 1 });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "error", error_message: errorMessage }));
});

it("dry run counts an invalid address as a reason instead of failing", async () => {
  const userId = "11111111-1111-4111-8111-111111111111";
  mockRpc.mockResolvedValueOnce([userId]).mockResolvedValueOnce({ ...dueDecision(userId), source: { ...dueDecision(userId).source, email: "bad@@example" } });
  expect(await runEmailLifecycle(true)).toEqual({ mode: "dry_run", candidates: 1, reasons: { invalid_email: 1 }, accepted: 0 });
});

describe("cohort entitlement refresh", () => {
  const order: string[] = [];
  const setup = (users: string[]) => {
    process.env.EMAIL_LIFECYCLE_ENABLED = "true";
    order.length = 0;
    mockRefreshEligibility.mockImplementation(async () => { order.push("queue"); return { checked: 0, failed: 0 }; });
    mockRpc.mockImplementation(async (name: string, args?: { p_user_id: string }): Promise<unknown> => {
      if (name === "email_lifecycle_cohort") return users;
      if (name === "reconcile_email_lifecycle") return { unknown_handoffs: 0, expired_reservations: 0 };
      if (name === "evaluate_email_lifecycle") { order.push("evaluate"); return { user_id: args!.p_user_id, campaign_id: null, status: "quiet", reason: "no_relevant_job" }; }
      if (name === "email_automation_health") return { due_unsent: 0, enrollment_pending: 0, approval_unavailable: 0 };
      return null;
    });
    const update = jest.fn().mockReturnValue({ eq: async () => ({ error: null }) });
    mockDb.mockResolvedValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "run" }, error: null }) }) }), update }) });
    return update;
  };

  it("refreshes the run's own cohort after the queue and before any evaluation", async () => {
    const users = cohortUsers(3);
    const update = setup(users);
    mockRefreshCohort.mockImplementation(async () => { order.push("cohort"); return { checked: 2, failed: 0 }; });
    await expect(runEmailLifecycle(false)).resolves.toMatchObject({ status: "ok", cohort_refresh: { checked: 2, failed: 0 } });
    expect(mockRefreshCohort).toHaveBeenCalledWith(users);
    expect(order).toEqual(["queue", "cohort", "evaluate", "evaluate", "evaluate"]);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "ok", summary: expect.objectContaining({ cohort_refresh: { checked: 2, failed: 0 } }) }));
  });

  it("reports failed cohort refreshes and still evaluates the cohort", async () => {
    const users = cohortUsers(2);
    const update = setup(users);
    mockRefreshCohort.mockResolvedValue({ checked: 1, failed: 1 });
    await expect(runEmailLifecycle(false)).resolves.toMatchObject({ status: "attention", error_message: "Lifecycle cohort eligibility refresh failed for 1 user(s)" });
    expect(rpcUserIds("evaluate_email_lifecycle")).toEqual(users);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "error", error_message: "Lifecycle cohort eligibility refresh failed for 1 user(s)" }));
  });

  it("fails the run when the cohort state read fails, before any evaluation or send", async () => {
    setup(cohortUsers(2));
    mockRefreshCohort.mockRejectedValue(new Error("Lifecycle cohort entitlement read failed: connection reset"));
    await expect(runEmailLifecycle(false)).rejects.toThrow("Lifecycle cohort entitlement read failed: connection reset");
    expect(order).toEqual(["queue"]);
    expect(mockSend).not.toHaveBeenCalled();
  });
});

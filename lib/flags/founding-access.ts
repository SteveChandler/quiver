import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServiceRoleClient } from '@/lib/supabase/server';

/**
 * Founding surfer access: one DB switch (`app_runtime_flags` row
 * `founding_access`) that gives signed-in non-Pro users every Pro feature
 * gate. When the row's `accounts_created_before` is set, only accounts made
 * before that time keep it; later signups get today's free gates. The DB
 * applies the same rule in `founding_access_enabled()` for the signed-in user.
 * Billing, trial and subscription code must keep reading real Pro status,
 * never this.
 */

// Hot paths (discover, surf call, scored) must not add a DB read per request.
const CACHE_TTL_MS = 60_000;
// An account's creation time never changes, so a read is kept for the instance.
const ACCOUNT_CACHE_MAX = 5_000;

interface FoundingAccessSettings {
  enabled: boolean;
  /** Only accounts created before this time get founding access. Null: every account. */
  accountsCreatedBefore: Date | null;
}

const OFF: FoundingAccessSettings = { enabled: false, accountsCreatedBefore: null };

let cached: { value: FoundingAccessSettings; expiresAt: number } | null = null;
let lastRead: FoundingAccessSettings | null = null;
let inFlight: Promise<FoundingAccessSettings> | null = null;
const accountCreatedAt = new Map<string, Date>();

function serviceConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function settingsFromRow(row: Record<string, unknown> | null): FoundingAccessSettings {
  if (!row) return OFF;
  const enabled = row.enabled === true;
  const raw = row.accounts_created_before;
  if (raw === null || raw === undefined) return { enabled, accountsCreatedBefore: null };
  const cutoff = new Date(String(raw));
  if (Number.isNaN(cutoff.getTime())) {
    // A cutoff we cannot read must not hand founding access to every new signup.
    console.warn('[founding-access] Signup cutoff is not a valid time; treating as off:', raw);
    return OFF;
  }
  return { enabled, accountsCreatedBefore: cutoff };
}

/** Throws on a failed read so the caller can tell an outage from a real off. */
async function readSettings(): Promise<FoundingAccessSettings> {
  // Unconfigured environments (local, tests) read as off without the client's
  // own fail-fast error.
  if (!serviceConfigured()) return OFF;
  // `*` keeps the read working before the cutoff column exists; generated
  // types do not include app_runtime_flags.
  const supabase = createSupabaseServiceRoleClient() as SupabaseClient;
  const { data, error } = await supabase
    .from('app_runtime_flags')
    .select('*')
    .eq('key', 'founding_access')
    .maybeSingle();
  if (error) throw new Error(error.message);
  return settingsFromRow((data as Record<string, unknown> | null) ?? null);
}

function valueAfterFailedRead(error: unknown): FoundingAccessSettings {
  const message = error instanceof Error ? error.message : error;
  if (lastRead === null) {
    console.warn('[founding-access] Switch read failed with no earlier read; treating as off:', message);
    return OFF;
  }
  console.warn(
    `[founding-access] Switch read failed; keeping last read value (${lastRead.enabled ? 'on' : 'off'}):`,
    message,
  );
  return lastRead;
}

/**
 * Cached per instance for at most 60 s with one in-flight read. A failed read
 * keeps the last successful value (a DB blip must not lock founding users out)
 * and is cached too, so an outage never becomes a per-request read. With no
 * earlier success it fails closed.
 */
export async function getFoundingAccessSettings(): Promise<FoundingAccessSettings> {
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  if (inFlight) return inFlight;
  inFlight = readSettings()
    .then(
      (value) => {
        lastRead = value;
        return value;
      },
      valueAfterFailedRead,
    )
    .then((value) => {
      cached = { value, expiresAt: Date.now() + CACHE_TTL_MS };
      return value;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** The one cutoff rule, shared with callers that already hold `profiles.created_at`. */
export function foundingAccessAppliesTo(
  settings: FoundingAccessSettings,
  accountCreatedAt: Date | string | null | undefined,
): boolean {
  if (!settings.enabled) return false;
  if (!settings.accountsCreatedBefore) return true;
  if (accountCreatedAt === null || accountCreatedAt === undefined) return false;
  const createdAt = accountCreatedAt instanceof Date ? accountCreatedAt : new Date(accountCreatedAt);
  if (Number.isNaN(createdAt.getTime())) return false;
  return createdAt.getTime() < settings.accountsCreatedBefore.getTime();
}

/**
 * Null means unknown (no profile row, or a failed read). Unknown is not
 * cached, so the next request reads again.
 */
async function readAccountCreatedAt(userId: string): Promise<Date | null> {
  const known = accountCreatedAt.get(userId);
  if (known) return known;
  const supabase = createSupabaseServiceRoleClient() as SupabaseClient;
  const { data, error } = await supabase
    .from('profiles')
    .select('created_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) {
    console.warn('[founding-access] Account read failed; treating as not founding:', error.message);
    return null;
  }
  const raw = (data as { created_at?: string | null } | null)?.created_at;
  if (!raw) return null;
  const createdAt = new Date(raw);
  if (Number.isNaN(createdAt.getTime())) return null;
  if (accountCreatedAt.size >= ACCOUNT_CACHE_MAX) accountCreatedAt.clear();
  accountCreatedAt.set(userId, createdAt);
  return createdAt;
}

/**
 * Founding access for one signed-in account: the switch is on and, when a
 * signup cutoff is set, the account was made before it. Reads the account only
 * when a cutoff is set.
 */
export async function isFoundingAccessEnabled(userId: string): Promise<boolean> {
  const settings = await getFoundingAccessSettings();
  if (!settings.enabled) return false;
  if (!settings.accountsCreatedBefore) return true;
  return foundingAccessAppliesTo(settings, await readAccountCreatedAt(userId));
}

export interface FeatureAccess {
  /** Real Pro/trial entitlement. Billing and paywall logic read only this. */
  isPro: boolean;
  /** Switch on, signed in, and not Pro. */
  foundingAccess: boolean;
  /** What every feature gate reads: `isPro || foundingAccess`. */
  hasFeatureAccess: boolean;
}

export interface FeatureAccessOptions {
  /** The user's entitlement row has `billing_issue` set. */
  billingIssue?: boolean;
}

interface FeatureAccessInput {
  isPro: boolean;
  signedIn: boolean;
  billingIssue: boolean;
  switchOn: boolean;
}

/**
 * The one founding access rule: not Pro, signed in, no billing issue, switch
 * on. Billing-issue rows never get it: the DB match gates and personalization
 * eligibility lock them first, so every surface agrees.
 */
export function featureAccessFor({
  isPro,
  signedIn,
  billingIssue,
  switchOn,
}: FeatureAccessInput): FeatureAccess {
  if (isPro) return { isPro: true, foundingAccess: false, hasFeatureAccess: true };
  const foundingAccess = signedIn && !billingIssue && switchOn;
  return { isPro: false, foundingAccess, hasFeatureAccess: foundingAccess };
}

/** Reads the switch only when the user could get founding access. */
export async function resolveFeatureAccess(
  userId: string | null | undefined,
  isPro: boolean,
  options: FeatureAccessOptions = {},
): Promise<FeatureAccess> {
  const signedIn = Boolean(userId);
  const billingIssue = options.billingIssue === true;
  const switchOn =
    !isPro && !!userId && !billingIssue && (await isFoundingAccessEnabled(userId));
  return featureAccessFor({ isPro, signedIn, billingIssue, switchOn });
}

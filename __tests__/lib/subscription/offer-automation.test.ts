/** @jest-environment node */
import { runProOfferAutomation, refreshLifecycleCohortEligibility, refreshLifecycleEligibility, refreshLifecycleUserEligibility } from '@/lib/subscription/offer-automation';
const mockRpc = jest.fn(), mockClaim = jest.fn(), mockReconcile = jest.fn(), mockRead = jest.fn(), mockStateRead = jest.fn();
jest.mock('@/lib/supabase/server', () => ({ createSupabaseServiceRoleClient: async () => ({ from: (table: string) => ({ select: (columns: string) => ({ in: (column: string, ids: string[]) => mockStateRead(table, columns, column, ids) }) }) }) }));
jest.mock('@/lib/email/lifecycle', () => ({ lifecycleRpc: (...args: unknown[]) => mockRpc(...args) }));
jest.mock('@/lib/subscription/offer-fulfillment', () => ({ fulfillProOffer: (...args: unknown[]) => mockClaim(...args), reconcileProOffers: () => mockReconcile() }));
jest.mock('@/lib/subscription/offer-provider', () => ({ ...jest.requireActual('@/lib/subscription/offer-provider'), readOfferSubscriber: (...args: unknown[]) => mockRead(...args) }));
const user_id = '11111111-1111-4111-8111-111111111111', award_id = '22222222-2222-4222-8222-222222222222';
beforeEach(() => { jest.resetAllMocks(); process.env.PRO_OFFERS_ENABLED = 'true'; process.env.REVENUECAT_SECRET_API_KEY = 'fixture'; });
it('automatically claims the due accepted reward and persists retry scheduling', async () => {
  mockRpc.mockImplementation(async name => name === 'email_automation_health' ? {approval_unavailable:0} : name === 'enroll_automatic_pro_offers' ? 1 : name === 'pro_offer_fulfillment_queue' ? [{ user_id, award_id }] : null);
  mockReconcile.mockResolvedValue({ checked: 0, unresolved: 0 }); mockClaim.mockResolvedValue({ status: 'held_active_access' });
  expect(await runProOfferAutomation()).toEqual({ checked: 0, unresolved: 0, attempted: 1, enrolled: 1 });
  expect(mockClaim).toHaveBeenCalledWith(user_id, award_id, fetch);
  expect(mockRpc).toHaveBeenLastCalledWith('defer_pro_offer_retry', { p_award_id: award_id });
});
it('disabled worker makes no RPCs or provider calls', async () => {
  delete process.env.PRO_OFFERS_ENABLED;
  expect((await runProOfferAutomation()).attempted).toBe(0); expect(mockRpc).not.toHaveBeenCalled();
});
it('reports expired program approval even when the fulfillment queue is empty', async () => {
 mockRpc.mockImplementation(async name => name === 'email_automation_health' ? {approval_unavailable:1} : name === 'enroll_automatic_pro_offers' ? 0 : []);
 mockReconcile.mockResolvedValue({checked:0,unresolved:0});
 expect(await runProOfferAutomation()).toEqual({checked:0,unresolved:1,attempted:0,enrolled:0});
 expect(mockClaim).not.toHaveBeenCalled();
});
it('failed provider reads never write fresh eligibility evidence', async () => {
  mockRpc.mockImplementation(async name => name === 'lifecycle_entitlement_queue' ? [user_id] : null);
  mockRead.mockRejectedValue(Error('offline'));
  expect(await refreshLifecycleEligibility()).toEqual({ checked: 0, failed: 1 });
  expect(mockRpc.mock.calls.some(([name]) => name === 'record_lifecycle_provider_snapshot')).toBe(false);
  expect(mockRpc).toHaveBeenCalledWith('record_lifecycle_entitlement_attempt', {p_user_id:user_id});
});

it('refreshes a newly paid user before a promo reservation without changing enrollment', async () => {
 mockRead.mockResolvedValue({entitlements:{'Quiver Pro':{expires_date:null,product_identifier:'paid'}},subscriptions:{}});
 await refreshLifecycleUserEligibility(user_id);
 expect(mockRead).toHaveBeenCalledWith(user_id,'fixture',fetch);
 expect(mockRpc.mock.calls).toEqual([['record_lifecycle_entitlement_attempt',{p_user_id:user_id}],['record_lifecycle_provider_snapshot',{p_user_id:user_id,p_active:true,p_trial:null}]]);
});

it.each(['app_store','play_store','stripe','rc_billing'])('retains independent cancellation and billing evidence for %s',async store => {
 const expiry=new Date(Date.now()+86400000).toISOString();
 mockRead.mockResolvedValue({entitlements:{'Quiver Pro':{expires_date:expiry,product_identifier:'pro'}},subscriptions:{pro:{store,is_sandbox:false,period_type:'trial',unsubscribe_detected_at:'2026-09-01T00:00:00Z',billing_issues_detected_at:null}}});
 await refreshLifecycleUserEligibility(user_id);
 expect(mockRpc).toHaveBeenLastCalledWith('record_lifecycle_provider_snapshot',{p_user_id:user_id,p_active:true,p_trial:{product_id:'pro',expires_at:expiry,store,will_renew:false,billing_issue:false}});
});

it('drains the entitlement queue in batches until it runs short', async () => {
  const full = Array.from({ length: 24 }, (_, i) => `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`);
  const batches = [full, full, [user_id]];
  mockRpc.mockImplementation(async name => name === 'lifecycle_entitlement_queue' ? batches.shift() ?? [] : null);
  mockRead.mockResolvedValue({ entitlements: {}, subscriptions: {} });
  expect(await refreshLifecycleEligibility()).toEqual({ checked: 49, failed: 0 });
  expect(mockRpc.mock.calls.filter(([name]) => name === 'lifecycle_entitlement_queue')).toHaveLength(3);
});

const cohort = Array.from({ length: 4 }, (_, i) => `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`);
const inMinutes = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();

it('refreshes only cohort users whose entitlement check is missing or ends within 15 minutes', async () => {
  mockStateRead.mockResolvedValue({ data: [
    { user_id: cohort[0], entitlement_verified_until: null },
    { user_id: cohort[1], entitlement_verified_until: inMinutes(-60) },
    { user_id: cohort[2], entitlement_verified_until: inMinutes(10) },
    { user_id: cohort[3], entitlement_verified_until: inMinutes(120) },
  ], error: null });
  mockRead.mockResolvedValue({ entitlements: {}, subscriptions: {} });
  expect(await refreshLifecycleCohortEligibility(cohort)).toEqual({ checked: 3, failed: 0 });
  expect(mockStateRead).toHaveBeenCalledWith('email_contact_state', 'user_id,entitlement_verified_until', 'user_id', cohort);
  expect(mockRead.mock.calls.map(([id]) => id)).toEqual(cohort.slice(0, 3));
  expect(mockRpc.mock.calls.filter(([name]) => name === 'record_lifecycle_provider_snapshot').map(([, args]) => args.p_user_id)).toEqual(cohort.slice(0, 3));
});

it('counts a failed cohort provider read without writing fresh evidence', async () => {
  mockStateRead.mockResolvedValue({ data: [{ user_id: cohort[0], entitlement_verified_until: null }, { user_id: cohort[1], entitlement_verified_until: null }], error: null });
  mockRead.mockImplementation(async (id: string) => { if (id === cohort[0]) throw Error('offline'); return { entitlements: {}, subscriptions: {} }; });
  expect(await refreshLifecycleCohortEligibility(cohort.slice(0, 2))).toEqual({ checked: 1, failed: 1 });
  expect(mockRpc.mock.calls.filter(([name]) => name === 'record_lifecycle_provider_snapshot').map(([, args]) => args.p_user_id)).toEqual([cohort[1]]);
});

it('fails the cohort refresh when the state read fails, instead of treating users as fresh', async () => {
  mockStateRead.mockResolvedValue({ data: null, error: { message: 'connection reset' } });
  await expect(refreshLifecycleCohortEligibility(cohort)).rejects.toThrow('Lifecycle cohort entitlement read failed: connection reset');
  expect(mockRead).not.toHaveBeenCalled();
});

it('makes no read for an empty cohort', async () => {
  expect(await refreshLifecycleCohortEligibility([])).toEqual({ checked: 0, failed: 0 });
  expect(mockStateRead).not.toHaveBeenCalled();
});

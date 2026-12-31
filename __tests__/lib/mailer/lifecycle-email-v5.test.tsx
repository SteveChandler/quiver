/** @jest-environment node */
import type { LifecycleDecision } from '@/lib/email/lifecycle';
import type { WelcomeContext } from '@/lib/email/welcome-context';
jest.mock('@react-email/render', () => ({ render: async (element: unknown) => jest.requireActual('react-dom/server').renderToStaticMarkup(element) }));

// Pinned in the startup-lifecycle-v5 migration. New copy needs a new approval and a new hash there.
const V5_HASH = '111a04b80f174c2891e8a48d5724a2bf0cca89ed5929545c3cfc29de66c00f44';
const V3_HASH = 'c4420192008baef0a920860820092f5e13e00788833963112bc2634c929fbde2';
const FLAGS = ['TRIAL_FEEDBACK_ENABLED', 'LIFECYCLE_V4_ENABLED', 'LIFECYCLE_V5_ENABLED'] as const;
type Module = typeof import('@/lib/mailer/lifecycle-email') & typeof import('@/lib/email/lifecycle');
function load(...on: (typeof FLAGS)[number][]): Module {
 const saved = FLAGS.map(flag => process.env[flag]);
 try {
  for (const flag of FLAGS) { if (on.includes(flag)) process.env[flag] = 'true'; else delete process.env[flag]; }
  let mod: Module | undefined;
  jest.isolateModules(() => { mod = { ...require('@/lib/mailer/lifecycle-email'), ...require('@/lib/email/lifecycle') }; });
  return mod!;
 } finally {
  FLAGS.forEach((flag, i) => { if (saved[i] === undefined) delete process.env[flag]; else process.env[flag] = saved[i]; });
 }
}
const v5 = () => load('TRIAL_FEEDBACK_ENABLED', 'LIFECYCLE_V5_ENABLED');
const decision: LifecycleDecision = { user_id: '11111111-1111-4111-8111-111111111111', campaign_id: 'startup-lifecycle-v5', status: 'due', reason: 'fixture', job: 'welcome',
 source: { audience: 'free', email: 'surfer@example.com', name: null, home_beach_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', sessions: 0, last_completion: null, trial_end: null } };
const noHome: LifecycleDecision = { ...decision, source: { ...decision.source!, home_beach_id: null } };
const beach = { name: 'Doheny', slug: 'doheny-state-beach' };
const render = (mod: Module, context?: WelcomeContext, d = decision) =>
 mod.renderLifecycleEmail(d, '22222222-2222-4222-8222-222222222222', 'https://example.com', 'founder@example.com', 'https://example.com/unsubscribe', undefined, context);

it('keeps the live v3 hash and welcome while the flag is unset', async () => {
 const v3 = load('TRIAL_FEEDBACK_ENABLED');
 expect(v3.LIFECYCLE_CONTENT_HASH).toBe(V3_HASH);
 const email = await render(v3, { beach, hasBoard: false });
 expect(email.subject).toBe('Why I built Quiver');
 expect(email.html).toContain('>Steve, Quiver</p>');
});

it('pins the v5 campaign, and leaves the v4 activation email out when both flags are on', () => {
 const mod = v5();
 expect([mod.LIFECYCLE_CAMPAIGN, mod.LIFECYCLE_VERSION, mod.LIFECYCLE_CONTENT_HASH]).toEqual(['startup-lifecycle-v5', 5, V5_HASH]);
 const both = load(...FLAGS);
 expect([both.LIFECYCLE_V4_ENABLED, both.LIFECYCLE_CONTENT_HASH]).toEqual([false, V5_HASH]);
 expect(load('LIFECYCLE_V5_ENABLED').LIFECYCLE_CONTENT_HASH).toBe(load().LIFECYCLE_CONTENT_HASH);
});

it('names the home beach and opens add-a-board for someone without one', async () => {
 const email = await render(v5(), { beach, hasBoard: false });
 expect(email.subject).toBe('Good for who?');
 for (const body of [email.text, email.html]) {
  expect(body).toContain('A great day for a shortboarder can be a miserable one on a longboard. Most forecasts give you both the same answer.');
  expect(body).toContain('Tell Quiver your level and your boards, and it’ll make the call on Doheny for you.');
  expect(body).toContain('See you out there, Steve');
  expect(body).not.toContain('Steve, Quiver');
 }
 expect(email.text).toContain('Get my call: https://example.com/app/spot/doheny-state-beach?returnIntent=board&utm_source=email&utm_medium=email&utm_campaign=startup-lifecycle-v5&email_type=welcome&message_instance_id=22222222-2222-4222-8222-222222222222');
});

it('opens the beach itself for someone with a board', async () => {
 const email = await render(v5(), { beach, hasBoard: true });
 expect(email.text).toContain('Get my call: https://example.com/app/spot/doheny-state-beach?utm_source=email&');
 expect(email.text).not.toContain('returnIntent');
});

it('asks where they surf and opens onboarding without a home beach', async () => {
 const email = await render(v5(), { beach: null, hasBoard: false }, noHome);
 expect(email.text).toContain('Tell Quiver where you surf, your level and your boards, and it’ll make the call for you.');
 expect(email.text).toMatch(/Get my call: https:\/\/example\.com\/app\?.*onboarding=required/);
});

it('still reads well when the home beach could not be read', async () => {
 const email = await render(v5(), { beach: null, hasBoard: true });
 expect(email.text).toContain('make the call on your home beach for you.');
 expect(email.text).toMatch(/Get my call: https:\/\/example\.com\/app\?utm_source/);
 expect(email.text).not.toMatch(/onboarding=required|undefined|null|\{beach\}/);
});

it('keeps other emails on their v3 copy and signoff', async () => {
 const email = await render(v5(), undefined, { ...decision, job: 'activation' });
 expect(email.subject).toBe('How was your last surf?');
 expect(email.html).toContain('>Steve, Quiver</p>');
});

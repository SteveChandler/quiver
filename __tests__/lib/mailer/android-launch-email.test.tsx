/** @jest-environment node */
import { ANDROID_LAUNCH_CAMPAIGN, ANDROID_LAUNCH_CONTENT_HASH, renderAndroidLaunchEmail } from '@/lib/mailer/android-launch-email';
import { LIFECYCLE_CONTENT_HASH } from '@/lib/mailer/lifecycle-email';
// Keep real React template rendering; avoid React Email's Jest-incompatible dynamic formatter import.
jest.mock('@react-email/render', () => ({ render: async (element: unknown) => jest.requireActual('react-dom/server').renderToStaticMarkup(element) }));

const PLAY = 'https://play.google.com/store/apps/details?id=app.quiversurf.surf';
const ADDRESS = 'Quiver Surf Technologies · 2261 Market Street STE 10852, San Francisco, CA 94114';
const UNSUBSCRIBE = 'https://example.com/api/email/lifecycle/unsubscribe?user_id=u&token=t';

it('renders the approved web variant exactly', async () => {
  const email = await renderAndroidLaunchEmail('web', UNSUBSCRIBE);
  expect(email.subject).toBe('Quiver is on Google Play');
  expect(email.text).toBe([
    'Quiver has an Android app now. It just went live on Google Play.',
    'If you check the surf on an Android phone, this one is for you.',
    'It has the same forecasts as the site, with your saved spots and surf alerts on your phone.',
    'It’s a first release and it’s just me building this. If something looks off on your phone, hit reply and tell me. It comes straight to me.',
    `Get it on Google Play: ${PLAY}`,
    'Steve, Quiver',
    ADDRESS,
    `Unsubscribe: ${UNSUBSCRIBE}`,
  ].join('\n\n'));
  expect(email.html).toContain('>Quiver is on Google Play</h1>');
  expect(email.html).toContain('>Get it on Google Play<');
  expect(email.html).toContain('A note from Steve');
});

it('renders the approved app variant exactly', async () => {
  const email = await renderAndroidLaunchEmail('app', UNSUBSCRIBE);
  expect(email.subject).toBe('Quiver for Android is out of testing');
  expect(email.text).toBe([
    'Quiver for Android is out of testing and live on Google Play.',
    'You ran the test version, so thank you. The reports from the test fixed real problems before anyone else saw them.',
    'If the app stops updating or acts strange, hit reply and tell me what phone you have.',
    `See it on Google Play: ${PLAY}`,
    'Steve, Quiver',
    ADDRESS,
    `Unsubscribe: ${UNSUBSCRIBE}`,
  ].join('\n\n'));
  expect(email.html).toContain('>Quiver for Android is out of testing</h1>');
  expect(email.html).toContain('>See it on Google Play<');
});

it.each(['web', 'app'] as const)('%s: Play link without tracking, sticker, address and unsubscribe footer', async variant => {
  const email = await renderAndroidLaunchEmail(variant, UNSUBSCRIBE);
  expect(email.html).toContain(`href="${PLAY}"`);
  expect(email.html).not.toMatch(/utm_|message_instance_id/);
  expect(email.html).toContain('/images/quiver-stickers/');
  expect(email.html).toContain(ADDRESS);
  expect(email.html).toContain(`href="${UNSUBSCRIBE.replaceAll('&', '&amp;')}"`);
  expect(email.html).not.toMatch(/<ol/);
});

it('refuses an unknown variant', async () => {
  await expect(renderAndroidLaunchEmail('ios' as never, UNSUBSCRIBE)).rejects.toThrow('Unknown android launch variant');
});

it('pins the campaign id and its content hash; a copy change needs a new approval', () => {
  expect(ANDROID_LAUNCH_CAMPAIGN).toBe('android-launch-2026-12');
  expect(ANDROID_LAUNCH_CONTENT_HASH).toBe('d8bfa4b2f4fab85a7692836bbdce7e9d98fe1bd4c8604d3d1628bb93f00e0df8');
  expect(ANDROID_LAUNCH_CONTENT_HASH).not.toBe(LIFECYCLE_CONTENT_HASH);
});

it('leaves the lifecycle v3 and current v4 hashes unchanged', () => {
  const env = { ...process.env };
  try {
    process.env.TRIAL_FEEDBACK_ENABLED = 'true'; delete process.env.LIFECYCLE_V4_ENABLED;
    jest.isolateModules(() => expect(require('@/lib/mailer/lifecycle-email').LIFECYCLE_CONTENT_HASH).toBe('c4420192008baef0a920860820092f5e13e00788833963112bc2634c929fbde2'));
    process.env.LIFECYCLE_V4_ENABLED = 'true';
    jest.isolateModules(() => expect(require('@/lib/mailer/lifecycle-email').LIFECYCLE_CONTENT_HASH).toBe('e8b76563662b20161af9bc18d33abdb23ed002332764535a7a24a96b07ce6c58'));
  } finally { process.env = env; }
});

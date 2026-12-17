/**
 * @jest-environment node
 */

const VALID_ANDROID_FINGERPRINT_1 =
  '11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00';
const VALID_ANDROID_FINGERPRINT_2 =
  'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';

describe('.well-known app-link manifests', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
    delete process.env.APPLE_TEAM_ID;
    delete process.env.APPLE_APP_ID;
    delete process.env.APPLE_APP_BUNDLE_IDS;
    delete process.env.APPLE_APP_BUNDLE_ID;
    delete process.env.APPLE_APP_SITE_ASSOCIATION_PATHS;
    delete process.env.ANDROID_APP_PACKAGES;
    delete process.env.ANDROID_APP_PACKAGE;
    delete process.env.ANDROID_SHA256_FINGERPRINTS;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("returns the same JSON bytes for both app-link hosts", async () => {
    const { GET } = await import('@/app/.well-known/apple-app-site-association/route');
    const wwwResponse = GET();
    const goResponse = GET();

    expect(wwwResponse.status).toBe(200);
    expect(goResponse.status).toBe(200);
    expect(wwwResponse.headers.get("content-type")).toContain("application/json");
    expect(goResponse.headers.get("content-type")).toContain("application/json");
    expect(await wwwResponse.text()).toBe(await goResponse.text());
  });

  it('emits only the approved native app-link path contract by default', async () => {
    const { GET } = await import('@/app/.well-known/apple-app-site-association/route');

    const response = GET();
    const body = await response.json();

    expect(body.applinks.details).toEqual([
      {
        appID: 'QBA8TA48NG.app.quiversurf.mobile',
        paths: [
          '/invite',
          '/invite/*',
          '/beach',
          '/beach/*',
          '/sessions',
          '/sessions/*',
          '/profile',
          '/profile/*',
          // Partner QR URLs require a code; the bare /p page is a 404.
          '/p/*',
          '/auth',
          '/auth/*',
          '/settings',
          '/map',
          '/alerts',
          '/alerts/*',
          // Regression: the nudge-email CTA must claim only the exact /app route.
          '/app',
          '/app/handoff',
          '/app/spot/*',
          '/app/forecast',
        ],
      },
    ]);
    expect(body.applinks.details[0].paths).not.toContain('/p');
    expect(body.applinks.details[0].paths).toContain('/p/*');
  });

  it("declares the dedicated go handoff host without changing the rule shape", () => {
    const contract = require("@/config/app-link-contract.json");
    expect(contract.host).toBe("www.quiversurf.app");
    expect(contract.handoff_host).toBe("go.quiversurf.app");
    expect(Array.isArray(contract.rules)).toBe(true);
  });

  it('does not let an environment override broaden the approved app-link contract', async () => {
    process.env.APPLE_APP_SITE_ASSOCIATION_PATHS = '/app*,/roadmap/*';
    const { GET } = await import('@/app/.well-known/apple-app-site-association/route');

    const response = GET();
    const body = await response.json();
    const paths = body.applinks.details[0].paths;

    expect(paths).not.toContain('/app*');
    expect(paths).not.toContain('/roadmap/*');
    expect(paths).toEqual(expect.arrayContaining([
      '/alerts',
      '/map',
      '/app/handoff',
      '/app/forecast',
    ]));
  });

  it('does not emit placeholder Apple team IDs as live app-link evidence', async () => {
    process.env.APPLE_TEAM_ID = 'YOUR_TEAM_ID';
    const { GET } = await import('@/app/.well-known/apple-app-site-association/route');

    const response = GET();
    const body = await response.json();

    expect(body.applinks.details[0].appID).toBe('QBA8TA48NG.app.quiversurf.mobile');
    expect(body.applinks.details[0].appID).not.toContain('YOUR');
  });

  it('serves the production Android signing fingerprints when no override is set', async () => {
    const { GET } = await import('@/app/.well-known/assetlinks.json/route');

    const body = await GET().json();

    expect(body[0].target.sha256_cert_fingerprints).toEqual([
      '02:EC:D8:87:98:E9:F2:EC:47:EE:EF:90:88:5B:AA:D4:A9:DD:9E:6B:C5:C0:D5:42:07:84:66:46:BE:D4:18:E2',
      '23:B8:8F:D1:3F:B6:58:4B:AA:1F:8D:89:DB:28:7D:9A:EC:75:A3:7C:87:76:C2:9D:9A:10:C8:32:8C:26:31:62',
      '0E:28:D0:8C:69:68:CC:8C:91:21:BB:42:79:85:90:FE:E2:54:D9:2A:D8:C1:4F:4B:F4:A5:7F:C8:23:30:88:CF',
    ]);
  });

  it('emits the Android app-link package with configured fingerprints', async () => {
    process.env.ANDROID_SHA256_FINGERPRINTS = `${VALID_ANDROID_FINGERPRINT_1},${VALID_ANDROID_FINGERPRINT_2}`;
    const { GET } = await import('@/app/.well-known/assetlinks.json/route');

    const response = GET();
    const body = await response.json();

    expect(body).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'app.quiversurf.surf',
          sha256_cert_fingerprints: [
            VALID_ANDROID_FINGERPRINT_1,
            VALID_ANDROID_FINGERPRINT_2,
          ],
        },
      },
    ]);
  });

  it('filters obvious placeholder Android fingerprints from live app-link evidence', async () => {
    process.env.ANDROID_SHA256_FINGERPRINTS = [
      'AA:BB:CC',
      'YOUR_SHA256_FINGERPRINT',
      VALID_ANDROID_FINGERPRINT_1,
      'REPLACE_ME',
    ].join(',');
    const { GET } = await import('@/app/.well-known/assetlinks.json/route');

    const response = GET();
    const body = await response.json();

    expect(body[0].target.sha256_cert_fingerprints).toEqual([
      VALID_ANDROID_FINGERPRINT_1,
    ]);
  });
});

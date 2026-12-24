jest.mock("@sentry/nextjs", () => ({ init: jest.fn(), captureRouterTransitionStart: jest.fn() }));
jest.mock("@/lib/posthog-client", () => ({ initPostHog: jest.fn() }));

function loadClientConfig() {
  let config: any;
  jest.isolateModules(() => {
    require("../../../instrumentation-client");
    config = require("@sentry/nextjs").init.mock.calls[0]?.[0];
  });
  return config;
}

describe("browser Sentry startup", () => {
  const originalEnv = process.env.NEXT_PUBLIC_VERCEL_ENV;
  beforeEach(() => { process.env.NEXT_PUBLIC_VERCEL_ENV = "production"; });
  afterEach(() => {
    if (originalEnv === undefined) delete process.env.NEXT_PUBLIC_VERCEL_ENV;
    else process.env.NEXT_PUBLIC_VERCEL_ENV = originalEnv;
  });

  it("starts when the module loads, because Next.js never calls register() here", () => {
    expect(loadClientConfig()).toMatchObject({ enabled: true, environment: "vercel-production" });
  });

  it("tags errors with the deployed release", () => {
    const originalSha = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA;
    process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA = "0123456789abcdef";
    try {
      expect(loadClientConfig()).toMatchObject({ release: "0123456789abcdef", dist: "0123456789ab" });
    } finally {
      if (originalSha === undefined) delete process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA;
      else process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA = originalSha;
    }
  });

  it("reports errors without browser traces or sessions", () => {
    const config = loadClientConfig();
    expect(config.integrations([{ name: "GlobalHandlers" }, { name: "BrowserTracing" }, { name: "BrowserSession" }]))
      .toEqual([{ name: "GlobalHandlers" }]);
    expect(config).not.toHaveProperty("tracesSampler");
    expect(config).not.toHaveProperty("tracesSampleRate");
  });

  it("hides sign-in codes in page addresses and breadcrumbs", () => {
    const monitoring = jest.requireActual("@/lib/monitoring/sentry-config");
    let config: any;
    jest.isolateModules(() => {
      jest.doMock("@/lib/monitoring/sentry-config", () => ({
        ...monitoring,
        detectSentryEnvironmentFromHostname: () => "production",
      }));
      require("../../../instrumentation-client");
      config = require("@sentry/nextjs").init.mock.calls[0][0];
    });
    jest.dontMock("@/lib/monitoring/sentry-config");
    const sent = config.beforeSend({
      message: "Page failed",
      request: { url: "https://www.quiversurf.app/auth/callback?code=synthetic-secret" },
      breadcrumbs: [{ data: { from: "/auth/confirm?token_hash=synthetic-secret&type=signup", to: "/" } }],
    }, {});
    expect(sent.message).toBe("Page failed");
    expect(JSON.stringify(sent)).not.toContain("synthetic-secret");
  });

  it("drops events from localhost", () => {
    expect(loadClientConfig().beforeSend({ message: "local" }, {})).toBeNull();
  });
});

import { redactSecrets } from "@/lib/monitoring/redact-secrets";
import { init, captureRouterTransitionStart } from "@sentry/nextjs";
import { initPostHog } from "@/lib/posthog-client";
import {
  detectSentryEnvironmentFromHostname,
  getSentryClientDsn,
  getSentryDist,
  getSentryRelease,
  getSentryRuntimeEnvironment,
  isSentryRuntimeEnabled,
  shouldDropSentryEnvironment,
} from "@/lib/monitoring/sentry-config";

// Next.js inlines public values only where they are named in full, so helpers
// that read `process.env` as an object find nothing in the browser.
const clientRuntimeEnv = {
  VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
  VERCEL_GIT_COMMIT_SHA: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
};

/**
 * Next.js will call this hook (when present) to instrument router
 * transitions. We simply forward to Sentry's helper so the existing
 * client-side `init` configuration handles the heavy lifting.
 */
export const onRouterTransitionStart = captureRouterTransitionStart;

/**
 * Detect environment based on hostname.
 * This prevents localhost errors from being reported as "production"
 * even when NODE_ENV=production (e.g., running `next start` locally).
 */
function detectEnvironment() {
  if (typeof window === "undefined") {
    return getSentryRuntimeEnvironment(clientRuntimeEnv);
  }

  // eslint-disable-next-line no-restricted-properties -- Reading hostname for environment detection, not navigation
  return detectSentryEnvironmentFromHostname(window.location.hostname, clientRuntimeEnv);
}

initPostHog();

// Next.js runs this module before hydration but, unlike `instrumentation.ts`,
// never calls an exported `register()`. Sentry has to start at module scope.
init({
  dsn: getSentryClientDsn(),
  environment: getSentryRuntimeEnvironment(clientRuntimeEnv),
  release: getSentryRelease(clientRuntimeEnv),
  dist: getSentryDist(clientRuntimeEnv),
  debug: false,
  enabled: isSentryRuntimeEnabled(clientRuntimeEnv),

  // Errors only. Browser traces would add an event for a share of every page
  // view, and their sampling decision would override the server's own rates.
  // Session tracking would send a request on every page view.
  integrations: (defaults) =>
    defaults.filter(({ name }) => name !== "BrowserTracing" && name !== "BrowserSession"),

  // Override environment based on actual hostname, not just NODE_ENV
  // This prevents localhost errors from polluting production error tracking
  beforeSend(event, hint) {
    const error = hint.originalException;
    // Drop errors that are intentionally thrown by E2E tests
    if (error instanceof Error && /^Test error \d+$/.test(error.message)) {
      return null;
    }

    const detectedEnv = detectEnvironment();

    // Drop localhost and preview events — don't send to Sentry
    if (shouldDropSentryEnvironment(detectedEnv)) {
      return null;
    }

    event.environment = detectedEnv;

    // Page addresses here can carry one-time sign-in codes.
    return redactSecrets(event);
  },
});

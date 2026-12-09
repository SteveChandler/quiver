import { redactSecrets } from "@/lib/monitoring/redact-secrets";
import { init, captureRouterTransitionStart } from "@sentry/nextjs";
import { initPostHog } from "@/lib/posthog-client";
import {
  detectSentryEnvironmentFromHostname,
  getQuiverTraceSampleRate,
  getSentryClientDsn,
  getSentryDist,
  getSentryRelease,
  getSentryRuntimeEnvironment,
  isSentryRuntimeEnabled,
  shouldDropSentryEnvironment,
} from "@/lib/monitoring/sentry-config";

// Next.js inlines the public value when it builds the browser bundle.
const clientRuntimeEnv = { VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV };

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

/**
 * Client-side instrumentation entrypoint (Next.js App Router).
 *
 * Sentry recommends moving `sentry.client.config.ts` into this file because
 * Turbopack will no longer load `sentry.client.config.ts`.
 */
export async function register(): Promise<void> {
  init({
    dsn: getSentryClientDsn(),
    environment: getSentryRuntimeEnvironment(clientRuntimeEnv),
    release: getSentryRelease(),
    dist: getSentryDist(),

    // Setting this option to true will print useful information to the console while you're setting up Sentry.
    debug: false,

    tracesSampler: getQuiverTraceSampleRate,

    enabled: isSentryRuntimeEnabled(clientRuntimeEnv),

    // Override environment based on actual hostname, not just NODE_ENV
    // This prevents localhost errors from polluting production error tracking
    beforeSend(event, hint) {
      const error = hint.originalException;
      // Drop errors that are intentionally thrown by E2E tests
      if (error instanceof Error && /^Test error \d+$/.test(error.message)) {
        return null;
      }

      // Detect environment based on hostname
      const detectedEnv = detectEnvironment();

      // Drop localhost and preview events — don't send to Sentry
      if (shouldDropSentryEnvironment(detectedEnv)) {
        return null;
      }

      // Override environment based on hostname
      event.environment = detectedEnv;

      return redactSecrets(event);
    },

    beforeSendTransaction(event) {
      const detectedEnv = detectEnvironment();

      if (shouldDropSentryEnvironment(detectedEnv)) {
        return null;
      }

      event.environment = detectedEnv;
      return redactSecrets(event);
    },

  });

}

/**
 * Scope rules for the friction gates in `weekly-signup-intel.ts`.
 * Kept apart from the script so the rules can be tested without a database.
 */

export type GateScopeRule = {
  /** Metadata key that names the surface, e.g. `source`. */
  key: string;
  /** Values of that key that the gate does not measure. */
  values: string[];
  /** Plain name of the excluded surfaces, shown in the report. */
  label: string;
  /** One sentence in the report that says why these events are not failures. */
  note: string;
};

export type GateBaselineRule = {
  eventType: string;
  key: string;
  values: string[];
};

export const AUTH_FAILURE_BASELINE = {
  baseEvents: ["login_form_submitted", "signup_form_submitted", "auth_provider_selected"],
  baseWhen: { eventType: "auth_provider_selected", key: "provider", values: ["apple", "google"] },
};

// /auth/sign-in, /auth/sign-up and the native welcome gate are screens the
// visitor navigates to or launches into. Leaving one is not a dismissed
// prompt, and they made 25 of the 37 "failures" in the 2026-11-27 report.
// The custom spot wall opens only when a signed-out visitor taps a marker on
// /map, so closing it is a decision too; it made 6 of 9 on 2026-12-04.
export const AUTH_MODAL_OUT_OF_SCOPE: GateScopeRule = {
  key: "source",
  values: ["auth-page", "redirect", "email-confirmed", "welcome_gate", "custom-spot-marker"],
  label: "full-page auth screens, the native welcome gate and the custom spot sign-up wall",
  note: "The visitor opened these; they are not prompted modals.",
};

// An unconfirmed address is sent to the confirm-email screen, which is the
// designed path. One device farm retrying such a login made 53 of the 55
// "failures" in the 2026-12-04 report.
export const AUTH_FAILURE_OUT_OF_SCOPE: GateScopeRule = {
  key: "reason",
  values: ["verification_required"],
  label: "sign-ins that the app sent to the confirm-email screen",
  note: "This is the designed path for an unconfirmed address, not an auth error.",
};

type GateEventScope = "counted" | "out-of-scope" | "dev-build";

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

/** Apply a metadata rule only to its named baseline event. */
export function matchesGateBaseline(
  event: { event_type: string; metadata: unknown },
  baseEvents: string[],
  baseWhen?: GateBaselineRule
): boolean {
  if (!baseEvents.includes(event.event_type)) return false;
  if (!baseWhen || event.event_type !== baseWhen.eventType) return true;
  const value = asRecord(event.metadata)[baseWhen.key];
  return typeof value === "string" && baseWhen.values.includes(value);
}

/** Emulator and development-channel builds are our own test traffic, not users. */
export function isDevBuildEvent(event: { metadata: unknown }): boolean {
  const meta = asRecord(event.metadata);
  return meta.is_emulator === true || meta.expo_channel === "development";
}

/**
 * Decide whether an event belongs in a gate's numerator or denominator.
 * The same rule applies to both, so a ratio never mixes two populations.
 */
export function classifyGateEvent(
  event: { metadata: unknown },
  outOfScope?: GateScopeRule
): GateEventScope {
  if (isDevBuildEvent(event)) return "dev-build";
  if (!outOfScope) return "counted";
  const value = asRecord(event.metadata)[outOfScope.key];
  return typeof value === "string" && outOfScope.values.includes(value) ? "out-of-scope" : "counted";
}

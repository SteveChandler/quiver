const CREDENTIAL_MARKER = /access[_-]?token|refresh[_-]?token|provider[_-]?token|offer[_-]?token|authorization|\bbearer\s|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|(?:[?&]|%3F|%26)(?:token|token_hash|code|key)(?:=|%3D)/i;
/** Sentry stores queries such as `http.query` without the leading `?`. */
const QUERY_FIELD = /(?:^|[._])query(?:_string)?$/i;
const LEADING_CREDENTIAL = /^(?:token|token_hash|code|key)=/i;
const SECRET_KEY = /^(?:.*token|token_hash|authorization|cookie|set-cookie|password|secret|api[_-]?key)$/i;

/** Scrub whole credential-bearing strings: SDK exceptions can embed serialized sessions. */
export function redactSecrets<T>(value: T): T {
  const seen = new WeakSet<object>();
  function scrub(input: unknown, depth: number): unknown {
    if (typeof input === "string") {
      return CREDENTIAL_MARKER.test(input) ? "[REDACTED]" : input;
    }
    if (!input || typeof input !== "object") return input;
    if (depth > 20 || seen.has(input)) return "[REDACTED]";
    seen.add(input);
    if (Array.isArray(input)) return input.map((item) => scrub(item, depth + 1));
    return Object.fromEntries(
      Object.entries(input).map(([key, item]) => [
        key,
        SECRET_KEY.test(key) ||
        (typeof item === "string" && QUERY_FIELD.test(key) && LEADING_CREDENTIAL.test(item))
          ? "[REDACTED]"
          : scrub(item, depth + 1),
      ])
    );
  }
  return scrub(value, 0) as T;
}

const BROWSER_SESSION_ID_KEY = "__quiver_session_id";
let inMemorySessionId: string | undefined;

/**
 * Returns a tab-scoped browser session identifier.
 * This is separate from the DB session_id column and from the persistent visitor ID.
 */
export function getBrowserSessionId(): string {
  if (typeof window === "undefined") return "";

  try {
    const storage = window.sessionStorage;
    let sessionId = storage.getItem(BROWSER_SESSION_ID_KEY);

    if (!sessionId) {
      sessionId = crypto.randomUUID();
      storage.setItem(BROWSER_SESSION_ID_KEY, sessionId);
    }

    return sessionId;
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== "SecurityError") throw error;
    return (inMemorySessionId ??= crypto.randomUUID());
  }
}

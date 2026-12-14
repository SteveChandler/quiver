/**
 * Keep server-side camera checks and playback consistent. Each caller
 * still enforces its provider policy and redirect rules before fetching.
 */
const CAM_BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36";

const ACCEPT_LANGUAGE = "en-US,en;q=0.9";

/** Headers for HTML page fetches (embed pages, camera pages). */
export const CAM_PAGE_HEADERS = {
  "User-Agent": CAM_BROWSER_USER_AGENT,
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
  "Accept-Language": ACCEPT_LANGUAGE,
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "cross-site",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
} as const;

/** Shared by stream requests, player configuration and health checks. */
export const CAM_MEDIA_HEADERS = {
  "User-Agent": CAM_BROWSER_USER_AGENT,
  Accept: "*/*",
  "Accept-Language": ACCEPT_LANGUAGE,
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "cross-site",
} as const;

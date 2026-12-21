const UNEXPECTED_HTML = "unexpected HTML response";

export function summarizeLookupMessage(message: string): string {
  if (!/^\s*<(?:!doctype\s+html|html\b|head\b|title\b|body\b)/i.test(message)) {
    return message;
  }

  const title = message.match(/<title\b[^>]*>([^<]*)<\/title>/i)?.[1].replace(/\s+/g, " ").trim();
  const status = title?.match(/(?:^|\|)\s*([45]\d{2})(?::\s*|\s+)(.+)$/);
  if (!status) return UNEXPECTED_HTML;

  return `${status[1]}: ${status[2].slice(0, 120)}`;
}

function lookupFailureReason(detail: string): string {
  const status = detail.match(/^([45]\d{2}): /);
  if (status) return `supabase ${status[1]}`;
  if (/^(?:(?:TypeError|FetchError): )?fetch failed$/.test(detail)) return "fetch failed";
  if (/^Could not query the database for the schema cache\.?$/.test(detail)) {
    return "PostgREST schema cache unavailable";
  }
  if (detail === UNEXPECTED_HTML || detail === "canceling statement due to statement timeout") {
    return detail;
  }
  return "database query failed";
}

export function createPageLookupError(
  operation: string,
  message: string | undefined,
  context: { slug?: string; city?: string; intent?: string },
): Error {
  const detail = summarizeLookupMessage(message?.trim() || "unknown error");
  return new Error(`${operation}: ${lookupFailureReason(detail)}`, {
    cause: { ...context, detail: detail.slice(0, 256) },
  });
}

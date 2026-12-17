import { NextResponse } from "next/server";
import { withAuth, withNoStore, withRateLimit } from "@/lib/middleware/api-wrappers";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const dynamic = "force-dynamic";

// The "Did we call it?" card is removed (2026-12-01). Installed app versions
// still call this route on each Home and Beach Detail mount, so the route keeps
// its auth check and its response shape, and always answers "no call".
async function pendingCallHandler(): Promise<NextResponse> {
  return NextResponse.json({ success: true, data: { call: null } });
}

const handleGet = withNoStore(
  withRateLimit(withAuth(pendingCallHandler, { errorMessage: "Failed to load pending call" }), "authenticated-default"),
);

export const GET = withErrorNoStore(handleGet, "/api/recommendations/pending-call-check");

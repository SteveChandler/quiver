import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { validateCronRequest } from "@/lib/middleware/api-wrappers";
import { runAndroidLaunchEmail } from "@/lib/email/android-launch-dispatcher";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Run by hand only (not in vercel.json): ?mode=dry-run first, then ?mode=live.
async function handleGet(request: Request): Promise<Response> {
  if (!validateCronRequest(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const mode = new URL(request.url).searchParams.get("mode");
  if (mode !== "dry-run" && mode !== "live") return NextResponse.json({ error: "mode must be dry-run or live" }, { status: 400 });
  try {
    const result = await runAndroidLaunchEmail(mode === "dry-run");
    return NextResponse.json(result, { status: result.status === "attention" ? 503 : 200 });
  } catch (error) {
    Sentry.captureException(error, { tags: { component: "android-launch-email" } });
    const errorMessage = (error instanceof Error ? error.message : String(error)) || "Android launch run failed without an error message";
    return NextResponse.json({ error: "Android launch run failed", error_message: errorMessage }, { status: 503 });
  }
}

export const GET = withErrorNoStore(handleGet, "/api/cron/android-launch-email");

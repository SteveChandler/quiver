import { z } from "zod";
import {
  withAuth,
  withRateLimit,
  type AuthenticatedHandler,
} from "@/lib/middleware/api-wrappers";
import {
  jsonPlainNoStore,
  withPlainNoStore,
} from "@/lib/middleware/api-wrappers/cache-wrappers";
import { confirmAppleRecovery } from "@/lib/auth/apple-recovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const bodySchema = z.object({
  recoveryId: z.uuid(),
}).strict();
const idempotencySchema = z.string().min(8).max(128);

export const confirmHandler: AuthenticatedHandler = async (
  request,
  { user },
) => {
  const parsedBody = bodySchema.safeParse(await request.json().catch(() => null));
  const parsedIdempotency = idempotencySchema.safeParse(
    request.headers.get("Idempotency-Key"),
  );
  if (!parsedBody.success || !parsedIdempotency.success) {
    return jsonPlainNoStore(
      { status: "unavailable", reason: "invalid_request" },
      400,
    );
  }

  const result = await confirmAppleRecovery({
    user,
    recoveryId: parsedBody.data.recoveryId,
    idempotencyKey: parsedIdempotency.data,
  });

  const status =
    result.status === "recent_auth_required"
      ? 428
      : result.status === "support_required"
        ? 409
        : result.status === "unavailable"
          ? 503
          : 200;

  return jsonPlainNoStore(result, status);
};

export const POST = withPlainNoStore(
  withRateLimit(withAuth(confirmHandler), "account-recovery"),
);

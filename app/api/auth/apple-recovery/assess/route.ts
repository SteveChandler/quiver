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
import { assessAppleRecovery } from "@/lib/auth/apple-recovery";
import { AppleIdentityTokenError } from "@/lib/auth/apple-identity-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const bodySchema = z.object({
  identityToken: z.string().min(1).max(16_384),
}).strict();
const idempotencySchema = z.string().min(8).max(128);

export const assessHandler: AuthenticatedHandler = async (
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

  let result;
  try {
    result = await assessAppleRecovery({
      user,
      identityToken: parsedBody.data.identityToken,
      idempotencyKey: parsedIdempotency.data,
    });
  } catch (error) {
    if (error instanceof AppleIdentityTokenError) {
      if (error.code === "configuration_error") {
        return jsonPlainNoStore(
          { status: "unavailable", reason: "configuration_error" },
          503,
        );
      }
      return jsonPlainNoStore(
        { status: "unavailable", reason: "invalid_apple_challenge" },
        400,
      );
    }
    throw error;
  }

  const status =
    result.status === "recent_auth_required"
      ? 428
      : result.status === "replayed" ||
          result.status === "support_required"
        ? 409
        : result.status === "unavailable"
          ? 503
          : 200;

  return jsonPlainNoStore(result, status);
};

export const POST = withPlainNoStore(
  withRateLimit(withAuth(assessHandler), "account-recovery"),
);

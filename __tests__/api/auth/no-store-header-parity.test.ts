jest.mock("next/server", () => require("@/__tests__/setup/mock-next-server"));

const mockAssess = jest.fn();
const mockConfirm = jest.fn();
const mockDetect = jest.fn();

jest.mock("@/lib/auth/apple-recovery", () => ({
  assessAppleRecovery: (...args: unknown[]) => mockAssess(...args),
  confirmAppleRecovery: (...args: unknown[]) => mockConfirm(...args),
}));

jest.mock("@/lib/auth/apple-orphan-detection", () => ({
  detectAppleOrphanAfterSignIn: (...args: unknown[]) => mockDetect(...args),
}));

jest.mock("@/lib/middleware/api-wrappers", () => ({
  withAuth:
    (handler: (...args: unknown[]) => unknown) =>
    (request: unknown, context: unknown) =>
      handler(request, context),
  withRateLimit:
    (handler: (...args: unknown[]) => unknown) =>
    (request: unknown, context: unknown) =>
      handler(request, context),
}));

import { NextRequest } from "next/server";
import { POST as assessPOST } from "@/app/api/auth/apple-recovery/assess/route";
import { POST as confirmPOST } from "@/app/api/auth/apple-recovery/confirm/route";
import { POST as detectPOST } from "@/app/api/v1/auth/apple-orphan-detection/route";

// Pins the exact wire shape (status, every header, body bytes) of the Apple
// recovery routes so moving their no-store wrappers cannot change a response.
const AUTH_CONTEXT = {
  user: { id: "11111111-1111-4111-8111-111111111111" },
} as never;
const EXPECTED_HEADERS = [
  ["cache-control", "no-store"],
  ["content-type", "application/json"],
];

function post(path: string, body: unknown, idempotencyKey?: string): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function wire(response: Response): Promise<{
  status: number;
  headers: string[][];
  body: string;
}> {
  return {
    status: response.status,
    headers: [...response.headers.entries()],
    body: await response.text(),
  };
}

describe("Apple recovery routes keep Cache-Control: no-store byte-identical", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("assess: success and invalid request", async () => {
    mockAssess.mockResolvedValue({ status: "recent_auth_required" });
    const ok = await assessPOST(
      post("/api/auth/apple-recovery/assess", { identityToken: "t" }, "assessment-key"),
      AUTH_CONTEXT,
    );
    expect(await wire(ok)).toEqual({
      status: 428,
      headers: EXPECTED_HEADERS,
      body: '{"status":"recent_auth_required"}',
    });

    const bad = await assessPOST(
      post("/api/auth/apple-recovery/assess", { identityToken: "" }),
      AUTH_CONTEXT,
    );
    expect(await wire(bad)).toEqual({
      status: 400,
      headers: EXPECTED_HEADERS,
      body: '{"status":"unavailable","reason":"invalid_request"}',
    });
  });

  it("confirm: success and invalid request", async () => {
    mockConfirm.mockResolvedValue({ status: "already_recovered" });
    const ok = await confirmPOST(
      post(
        "/api/auth/apple-recovery/confirm",
        { recoveryId: "22222222-2222-4222-8222-222222222222" },
        "confirmation-key",
      ),
      AUTH_CONTEXT,
    );
    expect(await wire(ok)).toEqual({
      status: 200,
      headers: EXPECTED_HEADERS,
      body: '{"status":"already_recovered"}',
    });

    const bad = await confirmPOST(
      post("/api/auth/apple-recovery/confirm", { recoveryId: "nope" }),
      AUTH_CONTEXT,
    );
    expect(await wire(bad)).toEqual({
      status: 400,
      headers: EXPECTED_HEADERS,
      body: '{"status":"unavailable","reason":"invalid_request"}',
    });
  });

  it("apple-orphan-detection: success and invalid request", async () => {
    mockDetect.mockResolvedValue({ status: "unavailable", reason: "x" });
    const ok = await detectPOST(
      post(
        "/api/v1/auth/apple-orphan-detection",
        {
          identityToken: "t",
          nativeInstallId: "22222222-2222-4222-8222-222222222222",
        },
        "detection-key",
      ),
      AUTH_CONTEXT,
    );
    expect(await wire(ok)).toEqual({
      status: 503,
      headers: EXPECTED_HEADERS,
      body: '{"status":"unavailable","reason":"x"}',
    });

    const bad = await detectPOST(
      post("/api/v1/auth/apple-orphan-detection", {}),
      AUTH_CONTEXT,
    );
    expect(await wire(bad)).toEqual({
      status: 400,
      headers: EXPECTED_HEADERS,
      body: '{"status":"unavailable","reason":"invalid_request"}',
    });
  });
});

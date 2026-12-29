import { errorMessage } from "@/lib/utils/error-message";

function oldErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

describe("errorMessage", () => {
  it.each<unknown>([
    new Error("fetch failed"),
    new TypeError("Cannot read properties of undefined"),
    new Error(""),
    new AggregateError([], "retry budget exhausted"),
    "network timeout",
    "",
    { message: "plain object" },
    { toString: () => "custom message" },
    null,
    undefined,
    -0,
    true,
    BigInt(42),
    Symbol("failure"),
    ["failed", "retrying"],
  ])("matches the old message for %p", (error) => {
    expect(errorMessage(error)).toBe(oldErrorMessage(error));
  });
});

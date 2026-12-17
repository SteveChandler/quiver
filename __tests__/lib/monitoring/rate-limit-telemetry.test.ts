import { logRateLimitViolation } from "@/lib/monitoring/rate-limit-telemetry";

describe("rate limit telemetry", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("warns when a client repeatedly hits the HLS proxy limit", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const error = jest.spyOn(console, "error").mockImplementation(() => {});

    for (let violation = 0; violation < 5; violation++) {
      logRateLimitViolation("hls-proxy", "192.0.2.10");
    }

    expect(warn).toHaveBeenCalledWith(
      "[HLS_PROXY_RATE_LIMIT_BURST]",
      expect.objectContaining({ endpoint: "hls-proxy", identifier: "192.0.2.x", violations: 5 }),
    );
    expect(error).not.toHaveBeenCalled();
  });

  it("still reports potential attacks on other endpoints", () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const error = jest.spyOn(console, "error").mockImplementation(() => {});

    for (let violation = 0; violation < 5; violation++) {
      logRateLimitViolation("public-default", "192.0.2.20");
    }

    expect(error).toHaveBeenCalledWith(
      "[POTENTIAL_ATTACK_DETECTED]",
      expect.objectContaining({ endpoint: "public-default", violations: 5 }),
    );
  });
});

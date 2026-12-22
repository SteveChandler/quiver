import { redactSecrets } from "@/lib/monitoring/redact-secrets";

describe("credential redaction", () => {
  it("removes serialized sessions, headers and nested tokens from telemetry", () => {
    const event = {
      exception: { values: [{ value: 'Cannot create property user on string {"access_token":"synthetic-access","refresh_token":"synthetic-refresh"}' }] },
      request: { headers: { authorization: "Bearer synthetic-access", cookie: "sb-project-auth-token=synthetic-refresh" } },
      breadcrumbs: [{ message: "Bearer synthetic-access", data: { refresh_token: "synthetic-refresh" } }],
      message: "A safe failure",
    };
    const result = redactSecrets(event);
    const output = JSON.stringify(result);
    expect(output).not.toContain("synthetic-access");
    expect(output).not.toContain("synthetic-refresh");
    expect(result.message).toBe("A safe failure");
    expect(event.request.headers.authorization).toBe("Bearer synthetic-access");
  });

  it.each(["?token=synthetic-secret", "refresh_token=synthetic-secret", "eyJabc.def.ghi"])(
    "redacts credential-bearing strings: %s", (input) => {
      expect(redactSecrets(input)).toBe("[REDACTED]");
    }
  );
});

it("removes offer claim tokens from structured and serialized request bodies", () => {
  const token = "a".repeat(43);
  expect(JSON.stringify(redactSecrets({ request: { data: { offerToken: token } } }))).not.toContain(token);
  expect(JSON.stringify(redactSecrets({ request: { data: JSON.stringify({ offerToken: token }) } }))).not.toContain(token);
});

describe("one-time codes in page addresses", () => {
  const secret = "synthetic-secret";

  it.each([
    ["http.query", `code=${secret}`],
    ["http.query", `?code=${secret}`],
    ["http.query", `token_hash=${secret}&type=recovery`],
    ["http.query", `type=recovery&token_hash=${secret}`],
    ["url.query", `token=${secret}`],
    ["query_string", `code=${secret}&next=%2F`],
    ["http.target", `/auth/confirm?token_hash=${secret}&type=signup`],
    ["http.url", `https://www.quiversurf.app/auth/callback?code=${secret}`],
    ["url.full", `https://www.quiversurf.app/auth/sign-in?redirectTo=%2Fsessions%2Fgarmin-link%3Fcode%3D${secret}`],
  ])("redacts %s: %s", (field, value) => {
    const event = { contexts: { trace: { data: { [field]: value } } }, spans: [{ data: { [field]: value } }] };
    expect(JSON.stringify(redactSecrets(event))).not.toContain(secret);
  });

  it("redacts a parsed token_hash parameter", () => {
    expect(redactSecrets({ query_string: { token_hash: secret, type: "signup" } })).toEqual({
      query_string: { token_hash: "[REDACTED]", type: "signup" },
    });
  });

  it("keeps ordinary queries and error text readable", () => {
    const event = {
      message: "code=ECONNRESET while fetching the forecast",
      data: { "http.query": "select=id,zip_code&postcode=eq.92007", "http.target": "/spots?utm_source=code" },
    };
    expect(redactSecrets(event)).toEqual(event);
  });
});

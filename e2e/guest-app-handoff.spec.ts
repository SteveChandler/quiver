import { expect, test } from "@playwright/test";

import {
  assertNoErrors,
  type ErrorCapture,
  setupErrorDetection,
} from "./utils/error-detection";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const HANDOFF_ID = "33333333-3333-4333-8333-333333333333";

test.use({ storageState: { cookies: [], origins: [] } });

async function mockTelemetry(
  page: Parameters<typeof setupErrorDetection>[0],
  onEvent?: (eventType: string) => void,
): Promise<void> {
  await page.route("**/api/events", async (route) => {
    const body = route.request().postDataJSON() as { eventType?: unknown };
    if (typeof body.eventType === "string") {
      onEvent?.(body.eventType);
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true }),
    });
  });
}

test.describe("Guest home page — desktop", () => {
  let errorCapture: ErrorCapture;

  test.beforeEach(async ({ page }) => {
    errorCapture = setupErrorDetection(page);
    await mockTelemetry(page);
  });

  test.afterEach(async ({ page }) => {
    await assertNoErrors(page, errorCapture, {
      context: "Guest home page desktop",
    });
  });

  test("hero shows the H1, search chips and the app link @smoke", async ({
    page,
  }) => {
    const response = await page.goto("/", {
      timeout: 15000,
      waitUntil: "domcontentloaded",
    });
    expect(response).not.toBeNull();
    expect(response!.status()).toBe(200);

    const hero = page.getByTestId("landing-v2-hero");
    await expect(
      hero.getByRole("heading", {
        level: 1,
        name: "Know where to paddle out.",
      }),
    ).toBeVisible({ timeout: 10000 });
    // Desktop: search chips in the hero, the app link in the header.
    await expect(hero.getByRole("link", { name: "Surf near me" })).toHaveAttribute(
      "href",
      "/forecast",
    );
    await expect(
      page.getByTestId("landing-v2-nav").getByRole("link", { name: "Get the app" }),
    ).toBeVisible();
  });
});

test.describe("Guest home page — iPhone UA", () => {
  test.use({ userAgent: IPHONE_UA, viewport: { width: 390, height: 844 } });

  let errorCapture: ErrorCapture;

  test.beforeEach(async ({ page }) => {
    errorCapture = setupErrorDetection(page);
    await mockTelemetry(page);
  });

  test.afterEach(async ({ page }) => {
    await assertNoErrors(page, errorCapture, {
      context: "Guest home page iPhone UA",
    });
  });

  test("first viewport has a visible H1 and the App Store badge @smoke", async ({
    page,
  }) => {
    const response = await page.goto("/", {
      timeout: 15000,
      waitUntil: "domcontentloaded",
    });
    expect(response).not.toBeNull();
    expect(response!.status()).toBe(200);

    const hero = page.getByTestId("landing-v2-hero");
    await expect(
      hero.getByRole("heading", {
        level: 1,
        name: "Know where to paddle out.",
      }),
    ).toBeVisible({ timeout: 10000 });
    // Phone: one store badge for that phone in the hero.
    await expect(
      hero.getByRole("link", { name: "Download on the App Store" }),
    ).toBeVisible({ timeout: 10000 });
  });
});

test.describe("Guest home page — Android UA", () => {
  test.use({ userAgent: ANDROID_UA, viewport: { width: 412, height: 915 } });

  let errorCapture: ErrorCapture;

  test.beforeEach(async ({ page }) => {
    errorCapture = setupErrorDetection(page);
    await mockTelemetry(page);
  });

  test.afterEach(async ({ page }) => {
    await assertNoErrors(page, errorCapture, {
      context: "Guest home page Android UA",
    });
  });

  test("first viewport has a visible H1 and the Google Play badge @smoke", async ({
    page,
  }) => {
    const response = await page.goto("/", {
      timeout: 15000,
      waitUntil: "domcontentloaded",
    });
    expect(response).not.toBeNull();
    expect(response!.status()).toBe(200);

    const hero = page.getByTestId("landing-v2-hero");
    await expect(
      hero.getByRole("heading", {
        level: 1,
        name: "Know where to paddle out.",
      }),
    ).toBeVisible({ timeout: 10000 });
    // Phone: one store badge for that phone in the hero. The target depends
    // on NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED, so only the badge is checked.
    await expect(
      hero.getByRole("link", { name: "Get it on Google Play" }),
    ).toBeVisible({ timeout: 10000 });
  });
});

test.describe("/app/handoff route", () => {
  test("iPhone UA redirects toward the campaign-tagged App Store", async ({
    page,
  }) => {
    const response = await page.request.get(
      `/app/handoff?source=qr&handoff_id=${HANDOFF_ID}`,
      {
      headers: { "user-agent": IPHONE_UA },
      maxRedirects: 0,
      },
    );

    expect([301, 302, 307, 308]).toContain(response.status());
    expect(response.headers()["location"] ?? "").toContain("apps.apple.com");
    // No page signal on this link, so it keeps the fallback web campaign.
    expect(
      new URL(response.headers()["location"] ?? "").searchParams.get("ct"),
    ).toBe("web");
  });

  test("link-preview bot UA still gets the redirect, never a 403", async ({
    page,
  }) => {
    const response = await page.request.get(
      `/app/handoff?source=qr&handoff_id=${HANDOFF_ID}`,
      {
        headers: {
          "user-agent": `facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php) ${IPHONE_UA}`,
        },
        maxRedirects: 0,
      },
    );

    expect([301, 302, 307, 308]).toContain(response.status());
    expect(response.headers()["location"] ?? "").toContain("apps.apple.com");
  });

  test("Android UA redirects to the guided beta page", async ({ page }) => {
    const response = await page.request.get(
      `/app/handoff?source=qr&handoff_id=${HANDOFF_ID}`,
      {
      headers: { "user-agent": ANDROID_UA },
      maxRedirects: 0,
      },
    );

    expect([301, 302, 307, 308]).toContain(response.status());
    expect(response.headers()["location"] ?? "").toBe(
      "/android-beta?source=android_beta_page&surface=android_beta&placement=direct&campaign=app_first_v1",
    );
  });

  test("desktop renders the handoff module @smoke", async ({ page }) => {
    const errorCapture = setupErrorDetection(page);
    let qrRenderTracked = false;
    await mockTelemetry(page, (eventType) => {
      if (eventType === "app_handoff_qr_rendered") {
        qrRenderTracked = true;
      }
    });

    let emailRequestBody: Record<string, unknown> | null = null;
    await page.route("**/api/app-link-email", async (route) => {
      emailRequestBody = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true }),
      });
    });

    const response = await page.goto(`/app/handoff?handoff_id=${HANDOFF_ID}`, {
      timeout: 15000,
      waitUntil: "domcontentloaded",
    });
    expect(response).not.toBeNull();
    expect(response!.status()).toBe(200);

    await expect(
      page.getByRole("heading", { level: 1, name: /get quiver on your phone/i }),
    ).toBeVisible({ timeout: 10000 });
    await expect(page.getByLabel(/email/i).first()).toBeVisible();
    await expect(page.getByTestId("app-handoff-qr")).toHaveAttribute(
      "data-smart-url",
      new RegExp(`handoff_id=${HANDOFF_ID}`),
    );
    await expect
      .poll(() => qrRenderTracked, {
        message: "Wait for the handoff form to hydrate before interacting",
      })
      .toBe(true);

    await page.getByLabel(/email/i).first().fill("handoff-test@example.com");
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText(/check your email/i)).toBeVisible();
    expect(emailRequestBody).toMatchObject({ handoff_id: HANDOFF_ID });

    await assertNoErrors(page, errorCapture, {
      context: "/app/handoff desktop handoff",
    });
  });
});

/**
 * /download redirects to the home page (307), which is the download page now.
 * The home page links no internal /download route, so no visitor can land on
 * a dead link.
 */
import { expect, test } from "@playwright/test";
import {
  assertNoErrors,
  type ErrorCapture,
  setupErrorDetection,
} from "./utils/error-detection";

test.use({ storageState: { cookies: [], origins: [] } });

test.describe("Guest home page → no /download link", () => {
  let errorCapture: ErrorCapture;

  test.beforeEach(async ({ page }) => {
    errorCapture = setupErrorDetection(page);
    // This spec checks links, not media; see guest-app-download-cta history.
    await page.route(/\/(videos\/|_next\/image)/, (route) => route.abort());
    await page.route("**/api/events", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: '{"success":true}' }),
    );
  });

  test.afterEach(async ({ page }) => {
    await assertNoErrors(page, errorCapture, {
      context: "Guest home page download links",
    });
  });

  test("the home page links no /download route @smoke", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });

    await expect(page.getByTestId("landing-v2")).toBeVisible({ timeout: 10000 });
    await expect(page.locator('a[href^="/download"]')).toHaveCount(0);
  });
});

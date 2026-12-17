/**
 * Guest Download Page Tests
 *
 * /download redirects to the home page (307). The home page is the download
 * page.
 *
 * @project guest
 */

import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test.describe("Guest Download Page", () => {
  test("redirects /download to the home page @smoke", async ({ request, page }) => {
    const response = await request.get("/download", { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(new URL(response.headers()["location"] ?? "", "http://x").pathname).toBe("/");

    await page.goto("/download", { waitUntil: "domcontentloaded" });
    expect(new URL(page.url()).pathname).toBe("/");
    await expect(page.getByTestId("landing-v2")).toBeVisible({ timeout: 10000 });
  });
});

import { expect, test, type Page } from "@playwright/test";

import {
  assertNoErrors,
  type ErrorCapture,
  setupErrorDetection,
} from "./utils/error-detection";

const HUB = "/es/mexico";
const ENGLISH_BEACH = "/mexico/baja-california/ensenada/san-miguel";

test.describe("Guest Spanish Mexico pages", () => {
  let errorCapture: ErrorCapture;

  test.beforeEach(async ({ page }: { page: Page }) => {
    errorCapture = setupErrorDetection(page);
  });

  test.afterEach(async ({ page }: { page: Page }) => {
    await assertNoErrors(page, errorCapture, { context: "guest Spanish Mexico pages" });
  });

  test("the hub renders in Spanish and lists beaches", async ({ page }) => {
    await page.goto(HUB, { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pronóstico de surf en México");
    await expect(page.getByRole("link", { name: "San Miguel" })).toHaveAttribute(
      "href",
      `/es${ENGLISH_BEACH}`,
    );
  });

  test("the beach page links to its English version both ways @requires-data", async ({ page }) => {
    await page.goto(`/es${ENGLISH_BEACH}`, { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reporte de surf en San Miguel");
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
      "href",
      new RegExp(`${ENGLISH_BEACH}$`),
    );

    await page.getByRole("link", { name: "View in English" }).click();
    await expect(page.getByRole("link", { name: "Ver este reporte en español" })).toHaveAttribute(
      "href",
      `/es${ENGLISH_BEACH}`,
    );
  });
});

import { expect, test, type Page } from "@playwright/test";

import {
  assertNoErrors,
  type ErrorCapture,
  setupErrorDetection,
} from "./utils/error-detection";

const FILM_PATH = "/videos/quiver-film-30s-720.mp4";
const VIDEO_ROOT = "/videos/";

const MEDIA_VIEWPORTS = [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "mobile", viewport: { width: 390, height: 844 } },
] as const;

function captureVideoRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith(VIDEO_ROOT)) requests.push(pathname);
  });
  return requests;
}

async function mockTelemetry(page: Page): Promise<void> {
  await page.route("**/api/events", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true }),
    });
  });
}

for (const { name, viewport } of MEDIA_VIEWPORTS) {
  test.describe(`Guest home page media budget — ${name}`, () => {
    test.use({ viewport });

    let errorCapture: ErrorCapture;

    test.beforeEach(async ({ page }) => {
      errorCapture = setupErrorDetection(page);
      await mockTelemetry(page);
    });

    test.afterEach(async ({ page }) => {
      await assertNoErrors(page, errorCapture, {
        context: `Home page media budget ${name}`,
      });
    });

    test("requests no video until the film is played @smoke", async ({
      page,
    }) => {
      const videoRequests = captureVideoRequests(page);
      const response = await page.goto("/", { waitUntil: "domcontentloaded" });

      expect(response).not.toBeNull();
      expect(response!.status()).toBe(200);

      const film = page.getByTestId("landing-v2-film");
      await expect(
        page.locator('[data-testid="landing-v2-hero"] + [data-testid="landing-v2-film"]'),
      ).toHaveCount(1);
      await film.scrollIntoViewIfNeeded();
      await expect(
        film.getByRole("heading", { name: "See your best time to surf in 30 seconds." }),
      ).toBeVisible();
      const play = film.getByRole("button", { name: "Play the 30-second film" });
      await expect(play).toBeVisible();
      // The play mark must stay clear of the middle of the poster (the word GOOD).
      const poster = await play.boundingBox();
      const mark = await play.locator("span").first().boundingBox();
      expect(poster).not.toBeNull();
      expect(mark).not.toBeNull();
      expect(mark!.x).toBeGreaterThan(poster!.x + poster!.width * 0.75);
      expect(mark!.y + mark!.height).toBeLessThan(poster!.y + poster!.height * 0.4);
      expect(videoRequests).toEqual([]);

      await play.click();
      await expect.poll(() => videoRequests.includes(FILM_PATH)).toBe(true);
      expect(videoRequests.every((path) => path === FILM_PATH)).toBe(true);
    });
  });
}

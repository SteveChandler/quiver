import { expect, test, type Page } from "@playwright/test";

import {
  assertNoErrors,
  type ErrorCapture,
  setupErrorDetection,
} from "./utils/error-detection";

const FILM_PATH = "/videos/quiver-launch-film-720.mp4";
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
      await film.scrollIntoViewIfNeeded();
      const play = film.getByRole("button", { name: "Play the 42-second film" });
      await expect(play).toBeVisible();
      expect(videoRequests).toEqual([]);

      await play.click();
      await expect.poll(() => videoRequests.includes(FILM_PATH)).toBe(true);
      expect(videoRequests.every((path) => path === FILM_PATH)).toBe(true);
    });
  });
}

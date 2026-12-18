/** @jest-environment node */
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

let mockCapturedImageElement: unknown = null;
let mockCapturedOptions: { fonts?: Array<{ name: string; weight: number }> } | null = null;

// The card reads its fonts, wordmark and checked photos from public/; a test can make one fail.
const mockMissingFiles = new Set<string>();
const mockFileErrors = new Map<string, Error>();
jest.mock("node:fs/promises", () => {
  const actual = jest.requireActual("node:fs/promises");
  return {
    ...actual,
    readFile: jest.fn(async (file: unknown, ...rest: unknown[]) => {
      const name = String(file);
      for (const [suffix, error] of mockFileErrors) if (name.endsWith(suffix)) throw error;
      for (const suffix of mockMissingFiles) {
        if (name.endsWith(suffix)) throw Object.assign(new Error(`ENOENT: ${name}`), { code: "ENOENT" });
      }
      return actual.readFile(file, ...rest);
    }),
  };
});

jest.mock("next/og", () => ({
  ImageResponse: jest.fn((element: unknown, options: unknown) => {
    mockCapturedImageElement = element;
    mockCapturedOptions = options as typeof mockCapturedOptions;
    return new Response(new Uint8Array([0]), {
      headers: { "content-type": "image/png" },
    });
  }),
}));

const mockQuery = {
  select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  is: jest.fn().mockReturnThis(),
  abortSignal: jest.fn().mockReturnThis(),
  maybeSingle: jest.fn(),
};
// A private or URL-only card finds its beach by name.
const mockBeachQuery = {
  select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  is: jest.fn().mockReturnThis(),
  abortSignal: jest.fn().mockReturnThis(),
  limit: jest.fn(),
};
const mockTideQuery = {
  select: jest.fn().mockReturnThis(),
  in: jest.fn().mockReturnThis(),
  gte: jest.fn().mockReturnThis(),
  lt: jest.fn().mockReturnThis(),
  order: jest.fn().mockReturnThis(),
  range: jest.fn(),
};
const mockFrom = jest.fn((table: string) => {
  if (table === "beaches") return mockBeachQuery;
  if (table === "tide_forecasts") return mockTideQuery;
  return mockQuery;
});

jest.mock("@/lib/supabase/server", () => ({
  createPublicReadClient: jest.fn(() => ({ from: mockFrom })),
}));

const SESSION_ID = "17eb5501-1905-44ff-bfa9-67c90b375ed6";
const SHARE_URL = encodeURIComponent(
  `https://www.quiversurf.app/sessions/${SESSION_ID}?utm_source=quiver_native`,
);
const DAY_CACHE =
  "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800";
const SESSION_CACHE =
  "public, max-age=300, s-maxage=300, stale-while-revalidate=60";

const storedRow = {
  rating: null,
  beach_name: "La Fonda",
  arrival_time: "2026-11-08T01:35:18+00:00",
  wave_height_ft: 4.5,
  wave_height_min_ft: null,
  wave_height_max_ft: null,
  wind_direction: "ENE",
  wind_speed_mph: 11,
  notes: "4-5ft, Fun",
  description: null,
  board_id: null,
  beach: {
    id: "4a0f2c1e-0000-4000-8000-00000000fd01",
    name: "La Fonda",
    timezone: "America/Tijuana",
    city: "La Misión",
    state: "BC",
  },
};

/** The right edge of the tide chart: the hero inner width (946 less two 8 px borders) less 44 px. */
const HERO_RIGHT = 930 - 44;

const OCEAN_BEACH_PIER = {
  id: "65d177de-e75a-4ad8-aa0d-48a67c0851b0",
  name: "Ocean Beach Pier",
  timezone: "America/Los_Angeles",
  city: "San Diego",
  state: "CA",
};

/** 26 hourly rows from local midnight of Nov 7 2026 in Tijuana (UTC-8). */
function tideRows(beachId: string = storedRow.beach.id): Array<Record<string, unknown>> {
  const start = Date.parse("2026-11-07T08:00:00Z");
  return Array.from({ length: 26 }, (_, index) => ({
    beach_id: beachId,
    ts: new Date(start + index * 3_600_000).toISOString(),
    tide_ft: 2.5 + 2 * Math.sin((index / 12.4) * 2 * Math.PI),
    tide_height_m: null,
    source: "noaa_hilo_interpolated",
    station_id: "9410170",
    created_at: "2026-11-01T00:00:00Z",
  }));
}

function cardMarkup(): string {
  if (!isValidElement(mockCapturedImageElement)) {
    throw new Error("Expected captured ImageResponse element");
  }
  return renderToStaticMarkup(mockCapturedImageElement as ReactElement);
}

function cardProps(): Record<string, unknown> {
  if (!isValidElement(mockCapturedImageElement)) {
    throw new Error("Expected captured ImageResponse element");
  }
  return mockCapturedImageElement.props as Record<string, unknown>;
}

async function render(query: string): Promise<Response> {
  const { GET } = await import("@/app/api/og/session/route");
  return GET(new NextRequest(`http://localhost:3000/api/og/session?${query}`));
}

let testJpeg: Uint8Array<ArrayBuffer>;
const missingImages = new Set<string>();

beforeAll(async () => {
  const sharp = (await import("sharp")).default;
  testJpeg = new Uint8Array(
    await sharp({ create: { width: 8, height: 6, channels: 3, background: "#336699" } }).jpeg().toBuffer(),
  );
});

/** Storage as the card reads the surfer's own photo: a picture, unless marked missing. */
async function siteFetch(url: URL | string): Promise<Response> {
  const href = String(url);
  // A CDN can answer a missing file with a placeholder picture and a 404 status.
  if (missingImages.has(href)) {
    return new Response(testJpeg, { status: 404, headers: { "content-type": "image/jpeg" } });
  }
  if (/\.(jpg|png)$/.test(href)) {
    return new Response(testJpeg, { headers: { "content-type": "image/jpeg" } });
  }
  return new Response("not found", { status: 404 });
}

function fetchedUrls(): string[] {
  return (global.fetch as jest.Mock).mock.calls.map(([url]) => String(url));
}

async function readFiles(): Promise<string[]> {
  const { readFile } = jest.requireMock("node:fs/promises") as { readFile: jest.Mock };
  return readFile.mock.calls.map(([file]) => String(file));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCapturedImageElement = null;
  mockCapturedOptions = null;
  missingImages.clear();
  mockMissingFiles.clear();
  mockFileErrors.clear();
  // The card reads the surfer's own photo from storage; the jest.setup fetch stub has no body.
  (global.fetch as jest.Mock).mockImplementation(siteFetch);
  mockQuery.maybeSingle.mockResolvedValue({ data: null, error: null });
  mockBeachQuery.limit.mockResolvedValue({ data: [], error: null });
  mockTideQuery.range.mockResolvedValue({ data: [], error: null });
});

describe("session share card shows only the surfer's own rating", () => {
  it("shows no rating pill, stars or label when the card has no rating", async () => {
    await render("beach=La+Fonda&size=4.5&windSpeed=11+mph&windLabel=ENE");

    expect(cardProps().stars).toBeNull();
    const markup = cardMarkup();
    expect(markup).not.toMatch(
      /Rough|Meh|Fun|Great|Epic|Poor|Fair|Good|rating/,
    );
    expect(markup).not.toContain("<svg");
  });

  it("does not fill a missing size with a stand-in", async () => {
    await render("beach=La+Fonda");

    expect(cardProps().size).toBe("");
    expect(cardMarkup()).not.toContain("Waist-Chest");
  });

  it("shows the rating as stars from the star number only, never the URL text", async () => {
    await render("beach=Del+Mar&rating=Fair&stars=4&size=3.5");

    expect(cardProps().stars).toBe(4);
    expect(cardMarkup()).not.toContain("Fair");
  });

  it("shows no stand-in beach and no doubled word when the beach is missing", async () => {
    await render("stars=4&size=3");

    const markup = cardMarkup();
    expect(markup).not.toContain("Your surf session");
    expect(markup).not.toMatch(/session session/i);
  });

  it("shows only wave heights in feet", async () => {
    await render("beach=La+Fonda&size=3-4m");

    expect(cardMarkup()).not.toContain("3-4m");
  });
});

describe("session share card for a stored session", () => {
  it("uses the stored rating of a public session over the Fair/3 that installed native builds send", async () => {
    mockQuery.maybeSingle.mockResolvedValue({ data: storedRow, error: null });

    const response = await render(
      `beach=La+Fonda&rating=Fair&stars=3&size=4.5&board=&shareUrl=${SHARE_URL}`,
    );

    expect(mockQuery.eq).toHaveBeenCalledWith("id", SESSION_ID);
    expect(mockQuery.eq).toHaveBeenCalledWith("is_public", true);
    expect(mockQuery.is).toHaveBeenCalledWith("deleted_at", null);
    expect(cardProps().stars).toBeNull();
    expect(cardMarkup()).not.toContain("Fair");
    expect(response.headers.get("Cache-Control")).toBe(SESSION_CACHE);
  });

  it("takes every stored field over the URL and keeps only the board name RLS hides", async () => {
    mockQuery.maybeSingle.mockResolvedValue({
      data: { ...storedRow, rating: 5, board_id: "board-1" },
      error: null,
    });

    await render(
      `beach=Elsewhere&stars=1&size=9&board=Ghombra&windLabel=W&windSpeed=30+mph&tagline=Other&date=January+1%2C+2020&shareUrl=${SHARE_URL}`,
    );

    expect(cardProps()).toEqual(
      expect.objectContaining({
        beach: "La Fonda",
        stars: 5,
        size: "4.5",
        board: "Ghombra",
        windLabel: "ENE",
        windSpeed: "11 mph",
        tagline: "4-5ft, Fun",
        date: "November 7, 2026",
      }),
    );
  });

  it("reads only columns the public session page already shows to any visitor", async () => {
    await render(`beach=La+Fonda&shareUrl=${SHARE_URL}`);

    // The public page reads the session through getSessionMetadata; the card may not read more.
    const source = readFileSync(
      join(process.cwd(), "actions/session-actions.ts"),
      "utf8",
    );
    const start = source.indexOf("export async function getSessionMetadata");
    const pageSelect = source.slice(start, source.indexOf(".eq(", start));
    const cardColumns = String(mockQuery.select.mock.calls[0][0])
      .replace(/beach:beaches\([^)]*\)/, "")
      .split(",")
      .map((column) => column.trim())
      .filter(Boolean)
      // board_id only decides whether the caller's board name stays; the page joins the board.
      .filter((column) => column !== "board_id");

    for (const column of cardColumns) {
      expect(pageSelect).toMatch(new RegExp(`\\b${column}\\b`));
    }
  });

  it("shows the logged wave height, not the range the public page does not show", async () => {
    mockQuery.maybeSingle.mockResolvedValue({
      data: {
        ...storedRow,
        wave_height_ft: 3.5,
        wave_height_min_ft: 3,
        wave_height_max_ft: 4,
      },
      error: null,
    });

    await render(`beach=La+Fonda&shareUrl=${SHARE_URL}`);

    expect(cardProps().size).toBe("3.5");
  });

  it("drops a size and board the stored public session never logged", async () => {
    mockQuery.maybeSingle.mockResolvedValue({
      data: { ...storedRow, rating: 4, wave_height_ft: null },
      error: null,
    });

    await render(
      `beach=Del+Mar&stars=4&size=3&board=Surfboard&shareUrl=${SHARE_URL}`,
    );

    expect(cardProps()).toEqual(
      expect.objectContaining({ stars: 4, size: "", board: "" }),
    );
  });

  it("keeps the URL params, with a short cache, when the session is private or deleted", async () => {
    mockQuery.maybeSingle.mockResolvedValue({ data: null, error: null });

    const response = await render(
      `beach=La+Fonda&stars=4&size=3&board=Fish&shareUrl=${SHARE_URL}`,
    );

    expect(cardProps()).toEqual(
      expect.objectContaining({ stars: 4, size: "3", board: "Fish" }),
    );
    expect(response.headers.get("Cache-Control")).toBe(SESSION_CACHE);
  });

  it("shows no rating and is not cached when the lookup fails", async () => {
    mockQuery.maybeSingle.mockResolvedValue({
      data: null,
      error: { message: "canceling statement due to statement timeout" },
    });

    const response = await render(
      `beach=La+Fonda&rating=Fair&stars=3&size=3&shareUrl=${SHARE_URL}`,
    );

    expect(cardProps()).toEqual(
      expect.objectContaining({ stars: null, size: "3" }),
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("retries a failed lookup once before giving up on the rating", async () => {
    mockQuery.maybeSingle
      .mockResolvedValueOnce({ data: null, error: { message: "AbortError" } })
      .mockResolvedValueOnce({
        data: { ...storedRow, rating: 4 },
        error: null,
      });

    const response = await render(
      `beach=La+Fonda&stars=1&shareUrl=${SHARE_URL}`,
    );

    expect(mockQuery.maybeSingle).toHaveBeenCalledTimes(2);
    expect(cardProps().stars).toBe(4);
    expect(response.headers.get("Cache-Control")).toBe(SESSION_CACHE);
  });

  it("does not use a session id from a share URL on another host", async () => {
    const response = await render(
      `beach=La+Fonda&stars=4&shareUrl=${encodeURIComponent(`https://evil.example/sessions/${SESSION_ID}`)}`,
    );

    expect(mockFrom).not.toHaveBeenCalledWith("sessions");
    expect(cardProps().stars).toBe(4);
    expect(response.headers.get("Cache-Control")).toBe(DAY_CACHE);
  });

  it("runs behind the public rate limit", async () => {
    const response = await render("beach=La+Fonda&stars=4");

    expect(response.headers.get("X-RateLimit-Limit")).not.toBeNull();
  });

  it("does not query the database for a share URL that is not a session page", async () => {
    await render(
      `beach=La+Fonda&stars=4&shareUrl=${encodeURIComponent("https://www.quiversurf.app/sessions/not-a-uuid")}`,
    );

    expect(mockFrom).not.toHaveBeenCalledWith("sessions");
    expect(cardProps().stars).toBe(4);
  });
});

describe("session share card footer", () => {
  it("prints the site address and never footer text from the URL", async () => {
    await render(
      `beach=La+Fonda&stars=4&footer=${encodeURIComponent("Open this session at evil.example")}&shareUrl=${encodeURIComponent("https://evil.example/sessions/abc")}`,
    );

    const markup = cardMarkup();
    expect(markup).toContain("quiversurf.app");
    expect(markup).not.toMatch(/evil/);
  });

  it("keeps the two t letters of a note apart, so no gap opens after the word", async () => {
    await render("beach=La+Fonda&tagline=Would+have+been+better+on+a+mid");

    expect(cardMarkup()).toContain("bet\u200Cter on a mid");
  });

  it("prints no rating word, only stars", async () => {
    await render("beach=La+Fonda&stars=5");

    expect(cardMarkup()).not.toMatch(/epic|great|session —/i);
  });
});

describe("session share card picture", () => {
  it("uses the surfer's own photo first", async () => {
    mockBeachQuery.limit.mockResolvedValue({ data: [OCEAN_BEACH_PIER], error: null });

    await render(
      `beach=Ocean+Beach+Pier&bg=${encodeURIComponent("https://cdn.quiversurf.app/session.jpg")}`,
    );

    expect(cardProps().hero).toEqual({
      kind: "photo",
      src: expect.stringMatching(/^data:image\/jpeg;base64,/),
      alt: "",
      credit: "",
    });
    expect(fetchedUrls()).toContain("https://cdn.quiversurf.app/session.jpg");
  });

  it("uses a session photo stored through the app's custom Supabase domain", async () => {
    const photo =
      "https://auth.quiversurf.app/storage/v1/object/public/session-media/session-1/user-1/01.jpg";

    await render(`beach=La+Fonda&bg=${encodeURIComponent(photo)}`);

    expect(cardProps().hero).toEqual(expect.objectContaining({ kind: "photo", credit: "" }));
    expect(fetchedUrls()).toContain(photo);
  });

  it("finds a beach with a long name by its whole name, and prints it whole", async () => {
    const padre = { ...OCEAN_BEACH_PIER, id: "padre-1", name: "Padre Island National Seashore – South Beach", city: "Corpus Christi", state: "TX" };
    mockBeachQuery.limit.mockResolvedValue({ data: [padre], error: null });

    await render(`beach=${encodeURIComponent(padre.name)}&stars=4`);

    expect(mockBeachQuery.eq).toHaveBeenCalledWith("name", padre.name);
    expect(cardProps().place).toBe("Corpus Christi, TX");
    expect(cardMarkup()).toContain("Padre Island National Seashore – South Beach");
  });

  it("does not use a file from another bucket on the custom Supabase domain", async () => {
    const photo = "https://auth.quiversurf.app/storage/v1/object/public/beach-photos/la-fonda.jpg";

    await render(`beach=La+Fonda&bg=${encodeURIComponent(photo)}`);

    expect(cardProps().hero).toBeNull();
    expect(fetchedUrls()).not.toContain(photo);
  });

  it("uses the checked photo when the surfer's own photo is missing", async () => {
    missingImages.add("https://cdn.quiversurf.app/session.jpg");
    mockBeachQuery.limit.mockResolvedValue({ data: [OCEAN_BEACH_PIER], error: null });

    await render(
      `beach=Ocean+Beach+Pier&bg=${encodeURIComponent("https://cdn.quiversurf.app/session.jpg")}`,
    );

    expect(cardProps().hero).toEqual(
      expect.objectContaining({ kind: "photo", credit: "Photo: Bengt Nyman · CC BY 3.0" }),
    );
  });

  it("skips a photo address that answers with a page, not a picture", async () => {
    (global.fetch as jest.Mock).mockImplementation(async (url: URL) =>
      String(url) === "https://cdn.quiversurf.app/session.jpg"
        ? new Response("<html></html>", { headers: { "content-type": "text/html" } })
        : siteFetch(url),
    );
    mockBeachQuery.limit.mockResolvedValue({ data: [OCEAN_BEACH_PIER], error: null });

    await render(
      `beach=Ocean+Beach+Pier&bg=${encodeURIComponent("https://cdn.quiversurf.app/session.jpg")}`,
    );

    expect(cardProps().hero).toEqual(
      expect.objectContaining({ kind: "photo", credit: "Photo: Bengt Nyman · CC BY 3.0" }),
    );
  });

  it("reads the wordmark from the bundle, not from a site", async () => {
    await render("beach=La+Fonda&stars=4");

    expect(cardProps().wordmarkSrc).toMatch(/^data:image\/png;base64,/);
    expect(await readFiles()).toContainEqual(expect.stringMatching(/public\/images\/share-cards\/quiver-wordmark\.png$/));
    expect(fetchedUrls()).toEqual([]);
  });

  it("leaves out a wordmark the bundle lacks, and does not cache that card", async () => {
    mockMissingFiles.add("quiver-wordmark.png");

    const response = await render("beach=La+Fonda&stars=4");

    expect(cardProps().wordmarkSrc).toBe("");
    expect(cardProps().stars).toBe(4);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("draws the tide line when the checked photo file is missing", async () => {
    mockMissingFiles.add("share-cards/ocean-beach-pier.jpg");
    mockBeachQuery.limit.mockResolvedValue({ data: [OCEAN_BEACH_PIER], error: null });
    mockTideQuery.range.mockResolvedValue({ data: tideRows(OCEAN_BEACH_PIER.id), error: null });

    await render("beach=Ocean+Beach+Pier&date=November+7%2C+2026");

    expect((cardProps().hero as { kind: string }).kind).toBe("tide");
    expect(cardMarkup()).not.toContain("Bengt Nyman");
  });

  it.each(["fetch failed", "terminated"])(
    "uses the checked photo, and does not cache the card, when the surfer's photo read ends with %p",
    async (message) => {
      (global.fetch as jest.Mock).mockImplementation(async (url: URL) =>
        String(url).endsWith(".jpg") ? Promise.reject(new TypeError(message)) : siteFetch(url),
      );
      mockBeachQuery.limit.mockResolvedValue({ data: [OCEAN_BEACH_PIER], error: null });

      const response = await render(
        `beach=Ocean+Beach+Pier&stars=3&bg=${encodeURIComponent("https://cdn.quiversurf.app/session.jpg")}`,
      );

      expect(cardProps().hero).toEqual(expect.objectContaining({ kind: "photo", credit: "Photo: Bengt Nyman · CC BY 3.0" }));
      expect(cardProps().stars).toBe(3);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    },
  );

  it("does not cache a card whose own photo store answered with a server error", async () => {
    (global.fetch as jest.Mock).mockImplementation(async () => new Response("busy", { status: 503 }));

    const response = await render(
      `beach=La+Fonda&bg=${encodeURIComponent("https://cdn.quiversurf.app/session.jpg")}`,
    );

    expect(cardProps().hero).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("keeps the normal cache when the surfer's photo is gone for good", async () => {
    missingImages.add("https://cdn.quiversurf.app/session.jpg");

    const response = await render(
      `beach=La+Fonda&bg=${encodeURIComponent("https://cdn.quiversurf.app/session.jpg")}`,
    );

    expect(cardProps().hero).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe(DAY_CACHE);
  });

  it("does not hide a code fault in the picture read, and does not cache the install card", async () => {
    (global.fetch as jest.Mock).mockImplementation(async (url: URL) =>
      String(url).endsWith(".jpg") ? ({ ok: true } as unknown as Response) : siteFetch(url),
    );
    mockBeachQuery.limit.mockResolvedValue({ data: [OCEAN_BEACH_PIER], error: null });

    const response = await render(
      `beach=Ocean+Beach+Pier&bg=${encodeURIComponent("https://cdn.quiversurf.app/session.jpg")}`,
    );

    expect(cardMarkup()).toContain("Get Quiver");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("uses the checked photo of the break, with its credit, when the surfer added none", async () => {
    mockQuery.maybeSingle.mockResolvedValue({
      data: { ...storedRow, beach_name: "Ocean Beach Pier", beach: OCEAN_BEACH_PIER },
      error: null,
    });

    await render(`beach=Ocean+Beach+Pier&shareUrl=${SHARE_URL}`);

    expect(cardProps()).toEqual(
      expect.objectContaining({
        place: "San Diego, CA",
        hero: expect.objectContaining({
          kind: "photo",
          src: expect.stringMatching(/^data:image\/jpeg;base64,/),
          credit: "Photo: Bengt Nyman · CC BY 3.0",
        }),
      }),
    );
    expect(await readFiles()).toContainEqual(expect.stringMatching(/public\/images\/share-cards\/ocean-beach-pier\.jpg$/));
    expect(cardMarkup()).toContain("Photo: Bengt Nyman · CC BY 3.0");
  });

  it("draws the tide of the session day for a break with no checked photo", async () => {
    mockQuery.maybeSingle.mockResolvedValue({ data: storedRow, error: null });
    mockTideQuery.range.mockResolvedValue({ data: tideRows(), error: null });

    await render(`beach=La+Fonda&shareUrl=${SHARE_URL}`);

    const hero = cardProps().hero as { kind: string; label: string; tide: { points: unknown[] } };
    expect(hero.kind).toBe("tide");
    expect(hero.label).toBe("TIDE · NOV 7");
    expect(hero.tide.points).toHaveLength(25);
    expect(mockTideQuery.gte).toHaveBeenCalledWith("ts", "2026-11-07T08:00:00.000Z");
  });

  it("keeps the tide line inside the chart on the day the clocks go back", async () => {
    const beach = { ...OCEAN_BEACH_PIER, id: "4a0f2c1e-0000-4000-8000-00000000fd02", name: "Pipes" };
    mockQuery.maybeSingle.mockResolvedValue({
      data: { ...storedRow, beach_name: "Pipes", arrival_time: "2026-11-01T16:00:00Z", beach },
      error: null,
    });
    // 26 hourly rows from local midnight: the day has 25 hours.
    const start = Date.parse("2026-11-01T07:00:00Z");
    mockTideQuery.range.mockResolvedValue({
      data: tideRows(beach.id).map((row, index) => ({ ...row, ts: new Date(start + index * 3_600_000).toISOString() })),
      error: null,
    });

    await render(`beach=Pipes&shareUrl=${SHARE_URL}`);

    const hero = cardProps().hero as { kind: string; tide: { hours: number } };
    expect(hero.kind).toBe("tide");
    expect(hero.tide.hours).toBe(25);
    const markup = cardMarkup();
    const line = markup.match(/<path d="(M[^"]+)" fill="none"/)?.[1] ?? "";
    const xs = [...line.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map((match) => Number(match[1]));
    expect(xs.length).toBeGreaterThan(20);
    expect(Math.max(...xs)).toBeLessThanOrEqual(HERO_RIGHT + 0.5);
  });

  it("shows no picture, no stand-in, and no cache, when the tide read fails", async () => {
    mockQuery.maybeSingle.mockResolvedValue({ data: storedRow, error: null });
    mockTideQuery.range.mockResolvedValue({ data: null, error: { message: "statement timeout" } });

    const response = await render(`beach=La+Fonda&shareUrl=${SHARE_URL}`);

    expect(cardProps().hero).toBeNull();
    expect(cardMarkup()).not.toMatch(/share-cards\/[a-z-]+\.jpg/);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("does not cache a card whose tide read was too slow", async () => {
    mockQuery.maybeSingle.mockResolvedValue({ data: storedRow, error: null });
    mockTideQuery.range.mockReturnValue(new Promise(() => undefined));

    const response = await render(`beach=La+Fonda&shareUrl=${SHARE_URL}`);

    expect(cardProps().hero).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("does not hide a code fault in the tide read as a missing tide", async () => {
    mockQuery.maybeSingle.mockResolvedValue({ data: storedRow, error: null });
    mockTideQuery.range.mockRejectedValue(new TypeError("rows.map is not a function"));

    await render(`beach=La+Fonda&shareUrl=${SHARE_URL}`);

    // The fault reaches the route's last guard, which draws the install card instead.
    expect(cardMarkup()).toContain("Get Quiver");
  });

  it("finds the beach of a private session by its name only when one public beach has it", async () => {
    mockBeachQuery.limit.mockResolvedValue({ data: [OCEAN_BEACH_PIER], error: null });

    await render("beach=Ocean+Beach+Pier&date=December+17%2C+2026");

    expect(mockBeachQuery.eq).toHaveBeenCalledWith("name", "Ocean Beach Pier");
    expect(mockBeachQuery.eq).toHaveBeenCalledWith("is_private", false);
    expect(mockBeachQuery.is).toHaveBeenCalledWith("deleted_at", null);
    expect(cardProps()).toEqual(
      expect.objectContaining({
        place: "San Diego, CA",
        dateStamp: "THU · DEC 17 · 2026",
        hero: expect.objectContaining({ kind: "photo" }),
      }),
    );
  });

  it("shows no beach picture when two beaches share the name", async () => {
    mockBeachQuery.limit.mockResolvedValue({
      data: [OCEAN_BEACH_PIER, { ...OCEAN_BEACH_PIER, id: "11111111-1111-4111-8111-111111111111" }],
      error: null,
    });

    await render("beach=Ocean+Beach+Pier&date=December+17%2C+2026");

    expect(cardProps()).toEqual(expect.objectContaining({ place: "", hero: null }));
  });

  it("does not hide a code fault in the beach lookup", async () => {
    mockBeachQuery.limit.mockRejectedValue(new TypeError("cannot read properties of undefined"));

    await render("beach=Ocean+Beach+Pier");

    expect(cardMarkup()).toContain("Get Quiver");
  });
});

describe("session share card fonts", () => {
  it("reads all five fonts from the bundle and keeps the day cache", async () => {
    const response = await render("beach=La+Fonda&stars=4");

    expect(mockCapturedOptions?.fonts).toHaveLength(5);
    expect(response.headers.get("Cache-Control")).toBe(DAY_CACHE);
  });

  it("draws the card without a font file the bundle lacks, and does not cache it", async () => {
    mockMissingFiles.add("SpaceMono-Bold.ttf");

    const response = await render("beach=La+Fonda&stars=4");

    expect(cardProps().stars).toBe(4);
    expect(mockCapturedOptions?.fonts).toHaveLength(4);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("does not hide a code fault in the font read", async () => {
    mockFileErrors.set("SpaceMono-Bold.ttf", new TypeError("path must be a string"));

    const response = await render("beach=La+Fonda&stars=4");

    expect(cardMarkup()).toContain("Get Quiver");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

/** @jest-environment node */
import { isValidElement } from "react";
import { NextRequest } from "next/server";

let mockCapturedImageElement: unknown = null;
let mockCapturedOptions: unknown = null;

jest.mock("next/og", () => ({
  ImageResponse: jest.fn((element: unknown, options: unknown) => {
    mockCapturedImageElement = element;
    mockCapturedOptions = options;
    return new Response(new Uint8Array(require("node:fs").readFileSync("public/og-image.png")), {
      headers: { "content-type": "image/png" },
    });
  }),
}));

// The session card finds a beach by name; the test gives it none so no read leaves the process.
jest.mock("@/lib/supabase/server", () => {
  const beachQuery = {
    select: () => beachQuery,
    eq: () => beachQuery,
    is: () => beachQuery,
    abortSignal: () => beachQuery,
    limit: async () => ({ data: [], error: null }),
  };
  return { createPublicReadClient: () => ({ from: () => beachQuery }) };
});

function capturedProps(): Record<string, unknown> {
  if (!isValidElement(mockCapturedImageElement)) {
    throw new Error("Expected captured ImageResponse element");
  }
  return mockCapturedImageElement.props as Record<string, unknown>;
}

describe("install-style OG share cards", () => {
  beforeEach(() => {
    mockCapturedImageElement = null;
    mockCapturedOptions = null;
    // The session card reads its fonts and pictures from the site; the jest.setup fetch stub has no body.
    (global.fetch as jest.Mock).mockImplementation(async (url: URL | string) =>
      String(url).endsWith(".jpg") || String(url).endsWith(".png")
        ? new Response(new Uint8Array(require("node:fs").readFileSync("public/og-image.png")), {
            headers: { "content-type": "image/png" },
          })
        : new Response(new Uint8Array([0, 1, 0, 0])),
    );
  });

  it("renders session share cards with the session-card anatomy and share footer", async () => {
    const { GET } = await import("@/app/api/og/session/route");

    const response = await GET(
      new NextRequest(
        "http://localhost:3000/api/og/session?format=jpeg&beach=Ocean+Beach&rating=Epic&stars=5&size=Chest-Head&board=Fish&windLabel=Offshore&windSpeed=7+mph&tagline=Clean+morning+waves&bg=https%3A%2F%2Fcdn.quiversurf.app%2Fsession.jpg&shareUrl=https%3A%2F%2Fwww.quiversurf.app%2Fsessions%2Fsession-abc",
      ) as never,
    );

    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(mockCapturedOptions).toEqual(expect.objectContaining({ width: 1080, height: 1920 }));
    expect(capturedProps()).toEqual(
      expect.objectContaining({
        beach: "Ocean Beach",
        // Intended change: the card derives the label from stars, so no `rating` prop is passed.
        stars: 5,
        size: "Chest-Head",
        board: "Fish",
        windLabel: "Offshore",
        windSpeed: "7 mph",
        tagline: "Clean morning waves",
        bg: "https://cdn.quiversurf.app/session.jpg",
        // Intended change: the card has no footer prop; the surfer's photo leads the card.
        hero: expect.objectContaining({ kind: "photo", src: expect.stringMatching(/^data:image\/jpeg;base64,/) }),
        qrImageSrc: expect.stringContaining("data:image/svg+xml"),
      }),
    );
  });

  it("drops untrusted session background image URLs", async () => {
    const { GET } = await import("@/app/api/og/session/route");

    const response = await GET(
      new NextRequest(
        "http://localhost:3000/api/og/session?beach=Ocean+Beach&rating=Epic&stars=5&size=Chest-Head&board=Fish&bg=http%3A%2F%2F127.0.0.1%3A54321%2Fprivate.png",
      ) as never,
    );

    expect(response.headers.get("content-type")).toBe("image/png");
    expect(capturedProps()).toEqual(
      expect.objectContaining({
        bg: "",
      }),
    );
  });

  it("drops same-site app URLs from session background images", async () => {
    const { GET } = await import("@/app/api/og/session/route");

    const response = await GET(
      new NextRequest(
        "http://localhost:3000/api/og/session?beach=Ocean+Beach&rating=Epic&bg=https%3A%2F%2Fwww.quiversurf.app%2Fapi%2Fprivate",
      ) as never,
    );

    expect(response.headers.get("content-type")).toBe("image/png");
    expect(capturedProps()).toEqual(
      expect.objectContaining({
        bg: "",
      }),
    );
  });

  it("renders query-only surf-call cards neutrally with install-card anatomy and QR attribution", async () => {
    const { GET } = await import("@/app/api/og/surf-call/route");

    const response = await GET(
      new Request(
        "http://localhost:3000/api/og/surf-call?beach=Big+Jetty&score=85&window=7-10am&waveHeight=3-5ft&conditionLabel=Great+Conditions&timeContext=Tomorrow+Morning&message=Good+wave+size",
      ) as never,
    );

    expect(response.headers.get("content-type")).toBe("image/png");
    expect(mockCapturedOptions).toEqual(expect.objectContaining({ width: 1200, height: 630 }));
    expect(capturedProps()).toEqual(
      expect.objectContaining({
        baseUrl: "http://localhost:3000",
        title: "Check current surf conditions",
        subtitle: expect.stringMatching(/wave, wind, and tide/i),
        footer: "Free surf forecasts and condition alerts by Quiver",
      }),
    );
    const qrValue = new URL(String(capturedProps().qrValue));
    expect(qrValue.pathname).toBe("/app/handoff");
    expect(qrValue.searchParams.get("surface")).toBe("og_surf_call_card");
    expect(qrValue.searchParams.get("qr_id")).toBe("surf_call_share_card");
    expect(qrValue.searchParams.get("utm_source")).toBe("qr");
  });
});

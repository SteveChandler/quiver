import { render, screen, waitFor } from "@testing-library/react";

const mockHeadersGet = jest.fn();
const mockRedirect = jest.fn((target: string) => {
  throw new Error(`NEXT_REDIRECT:${target}`);
});
const mockLogOpen = jest.fn<Promise<void>, [unknown]>(() => Promise.resolve());

jest.mock("next/headers", () => ({
  headers: jest.fn(async () => ({
    get: mockHeadersGet,
  })),
}));

jest.mock("next/navigation", () => ({
  redirect: (target: string) => mockRedirect(target),
}));

jest.mock("@/lib/analytics/app-handoff-server", () => ({
  logAppHandoffLinkOpenedServer: (arg: unknown) => mockLogOpen(arg),
}));

let mockClassifyOverride: (() => never) | null = null;
jest.mock("@/lib/analytics/app-handoff-traffic", () => {
  const actual = jest.requireActual("@/lib/analytics/app-handoff-traffic");
  return {
    ...actual,
    classifyHandoffRequest: (arg: unknown) =>
      mockClassifyOverride
        ? mockClassifyOverride()
        : actual.classifyHandoffRequest(arg),
  };
});

jest.mock("@/lib/analytics/app-handoff-tracking", () => ({
  trackAppHandoffView: jest.fn(),
  trackAppHandoffQrRendered: jest.fn(),
  trackAppHandoffEmailSubmit: jest.fn(),
  trackAppHandoffEmailSent: jest.fn(),
  trackAppHandoffEmailFailed: jest.fn(),
}));

import AppHandoffPage, { metadata } from "@/app/app/page";
import { buildSmartQrHandoffUrl } from "@/lib/constants/app-handoff";
import DedicatedAppHandoffPage from "@/app/app/handoff/page";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";
const HANDOFF_ID = "33333333-3333-4333-8333-333333333333";

function setRequestHeaders(headers: Record<string, string>): void {
  const lower: Record<string, string> = {
    "accept-language": "en-US,en;q=0.9",
    ...headers,
  };
  mockHeadersGet.mockImplementation(
    (key: string) => lower[key.toLowerCase()] ?? null,
  );
}

function redirectedCampaign(): string | null {
  const target = mockRedirect.mock.calls.at(-1)?.[0];
  return target ? new URL(target).searchParams.get("ct") : null;
}

describe("/app handoff page", () => {
  const FLAG = "NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED";
  const original = process.env[FLAG];

  beforeEach(() => {
    jest.clearAllMocks();
    mockClassifyOverride = null;
    // Android tests outside the flag block assume the beta path; a local
    // .env with the flag on must not change them.
    delete process.env[FLAG];
  });

  afterEach(() => {
    if (original === undefined) delete process.env[FLAG];
    else process.env[FLAG] = original;
  });

  it("is noindex", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("serves the same handoff behavior on the dedicated universal-link path", () => {
    expect(DedicatedAppHandoffPage).toBe(AppHandoffPage);
  });

  it("logs and redirects iPhone visitors to the campaign-tagged App Store URL", async () => {
    setRequestHeaders({
      host: "go.quiversurf.app",
      "user-agent": IPHONE_UA,
      "sec-fetch-mode": "navigate",
    });

    await expect(
      AppHandoffPage({
        searchParams: Promise.resolve({
          source: "map_literacy_panel",
          surface: "map",
          placement: "field_guide_qr",
          handoff_id: HANDOFF_ID,
          qr_id: "map_literacy_field_guide",
          target: "download",
          utm_source: "qr",
          utm_medium: "map_field_guide",
          utm_campaign: "app_first_v1",
        }),
      }),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(mockLogOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: HANDOFF_ID,
        metadata: expect.objectContaining({
          handoff_id: HANDOFF_ID,
          source: "map_literacy_panel",
          surface: "map",
          placement: "field_guide_qr",
          qr_id: "map_literacy_field_guide",
          target: "download",
          utm_source: "qr",
          utm_medium: "map_field_guide",
          platform: "ios",
          host: "go.quiversurf.app",
          ua_family: "Safari",
          destination_type: "app_store",
          handoff_channel: "qr",
          hit_kind: "route_hit",
          traffic_class: "human_candidate",
          handoff_id_source: "url",
        }),
        botFlagged: false,
      }),
    );
    expect(redirectedCampaign()).toBe("web_page");
  });

  it.each([
    ["email", { utm_source: "email", utm_medium: "app_link" }, "email"],
    [
      "partner QR",
      { surface: "partner_landing", utm_campaign: "partner_SURF12" },
      "partner_qr",
    ],
    [
      "share landing",
      {
        source: "share_landing",
        utm_source: "share",
        utm_medium: "link",
        utm_campaign: "share",
        utm_content: "7c1d7f4e-2b6a-4a57-9a5e-3d8f0b2f6a11",
      },
      "share",
    ],
    [
      "Smart App Banner",
      {
        source: "ios_smart_app_banner",
        surface: "smart_banner",
        placement: "apple_smart_banner",
        utm_source: "ios_safari",
        utm_medium: "smart_banner",
        utm_campaign: "app_first_v1",
      },
      "web_banner",
    ],
    [
      "App Links metadata",
      { source: "app_links", surface: "metadata", placement: "ios_app_link" },
      "web_app_links",
    ],
    [
      "beach page CTA",
      {
        source: "content-beach-detail-tourmaline",
        surface: "beach_detail",
        placement: "after_public_hourly_forecast",
      },
      "web_page",
    ],
    ["link with no page signals", {}, "web"],
  ])(
    "normalizes %s App Store attribution",
    async (_label, params, expected) => {
      setRequestHeaders({ "user-agent": IPHONE_UA });

      await expect(
        AppHandoffPage({
          searchParams: Promise.resolve({
            handoff_id: HANDOFF_ID,
            ...params,
          }),
        }),
      ).rejects.toThrow("NEXT_REDIRECT");

      expect(redirectedCampaign()).toBe(expected);
    },
  );

  it("logs and redirects Android visitors to the guided Android beta page", async () => {
    setRequestHeaders({ "user-agent": ANDROID_UA });

    await expect(
      AppHandoffPage({
        searchParams: Promise.resolve({
          source: "android_beta_page",
          surface: "android_beta",
          placement: "instructions_qr",
          handoff_id: HANDOFF_ID,
          qr_id: "android_beta_instructions",
          target: "android_beta",
          utm_source: "qr",
        }),
      }),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(mockLogOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: HANDOFF_ID,
        metadata: expect.objectContaining({
          handoff_id: HANDOFF_ID,
          source: "android_beta_page",
          surface: "android_beta",
          placement: "instructions_qr",
          qr_id: "android_beta_instructions",
          target: "android_beta",
          platform: "android",
          destination_type: "android_beta",
          destination_url:
            "/android-beta?source=android_beta_page&surface=android_beta&placement=instructions_qr&campaign=app_first_v1",
          handoff_channel: "qr",
        }),
      }),
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/android-beta?source=android_beta_page&surface=android_beta&placement=instructions_qr&campaign=app_first_v1",
    );
  });

  it("keeps the post-signup payoff attribution on the Android beta redirect", async () => {
    setRequestHeaders({ "user-agent": ANDROID_UA });

    await expect(
      AppHandoffPage({
        searchParams: Promise.resolve({
          source: "web_onboarding",
          surface: "post_signup_handoff",
          placement: "onboarding_payoff",
          target: "home",
        }),
      }),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(mockRedirect).toHaveBeenCalledWith(
      "/android-beta?source=web_onboarding&surface=post_signup_handoff&placement=onboarding_payoff&campaign=app_first_v1",
    );
  });

  it("replaces an invalid handoff ID at the server boundary", async () => {
    setRequestHeaders({ "user-agent": IPHONE_UA });

    await expect(
      AppHandoffPage({
        searchParams: Promise.resolve({
          handoff_id: "shared-campaign-name",
        }),
      }),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(mockLogOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        ),
        metadata: expect.not.objectContaining({
          handoff_id: "shared-campaign-name",
        }),
      }),
    );
  });

  it("renders the desktop handoff module for desktop visitors", async () => {
    setRequestHeaders({ "user-agent": DESKTOP_UA });

    render(
      await AppHandoffPage({
        searchParams: Promise.resolve({}),
      }),
    );

    expect(
      screen.getByRole("heading", { name: /get quiver on your phone/i }),
    ).toBeInTheDocument();
  });

  it("gives desktop noscript visitors direct store links, not the beta or a loop back", async () => {
    setRequestHeaders({ "user-agent": DESKTOP_UA });
    const tree = await AppHandoffPage({ searchParams: Promise.resolve({}) });

    // React never mounts <noscript> children on the client, so read the tree.
    const links: { href: string; text: string }[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== "object" || !("props" in node)) return;
      const element = node as { type: unknown; props: { href?: string; children?: unknown } };
      if (element.type === "a" && element.props.href) {
        links.push({ href: element.props.href, text: String(element.props.children) });
      }
      walk(element.props.children);
    };
    walk(tree);

    expect(links).toEqual([
      {
        href: "https://apps.apple.com/us/app/surf-forecast-report-quiver/id6759300320",
        text: "Download Quiver on the App Store",
      },
      {
        href: "https://play.google.com/store/apps/details?id=app.quiversurf.surf",
        text: "Get it on Google Play",
      },
    ]);
  });

  it("still redirects a link-preview bot to the same App Store URL, flagged as non-human", async () => {
    setRequestHeaders({
      "user-agent": `facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php) ${IPHONE_UA}`,
    });

    await expect(
      AppHandoffPage({
        searchParams: Promise.resolve({ handoff_id: HANDOFF_ID }),
      }),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(mockRedirect).toHaveBeenCalledWith(
      expect.stringContaining("apps.apple.com"),
    );
    expect(mockLogOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        botFlagged: true,
        metadata: expect.objectContaining({
          traffic_class: "preview_fetcher",
          destination_type: "app_store",
        }),
      }),
    );
  });

  it("records handoff_id_source minted when the URL carries no valid id", async () => {
    setRequestHeaders({ "user-agent": IPHONE_UA });

    await expect(
      AppHandoffPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(mockLogOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ handoff_id_source: "minted" }),
      }),
    );
  });

  it("logs the row unflagged and signal-free when classification fails, and still redirects", async () => {
    setRequestHeaders({ "user-agent": IPHONE_UA });
    mockClassifyOverride = () => {
      throw new Error("boom");
    };

    await expect(
      AppHandoffPage({
        searchParams: Promise.resolve({ handoff_id: HANDOFF_ID }),
      }),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith(
      expect.stringContaining("apps.apple.com"),
    );
    expect(mockLogOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        botFlagged: undefined,
        metadata: expect.not.objectContaining({ traffic_class: expect.anything() }),
      }),
    );
  });

  it("flags a desktop scraper but still renders the desktop page", async () => {
    setRequestHeaders({ "user-agent": "python-requests/2.31.0" });

    render(
      await AppHandoffPage({
        searchParams: Promise.resolve({}),
      }),
    );

    expect(mockLogOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        botFlagged: true,
        metadata: expect.objectContaining({
          platform: "desktop",
          destination_type: "desktop_handoff",
        }),
      }),
    );
    expect(
      screen.getByRole("heading", { name: /get quiver on your phone/i }),
    ).toBeInTheDocument();
  });

  describe("public Google Play handoff flag", () => {
    const TOKEN = "C".repeat(43);
    const POST_SIGNUP = {
      source: "web_onboarding",
      surface: "post_signup_handoff",
      placement: "onboarding_payoff",
    } as const;

    beforeEach(() => {
      (global as any).fetch = jest.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              success: true,
              storeUrl: `https://play.google.com/store/apps/details?id=app.quiversurf.surf&referrer=${TOKEN}`,
            }),
            { status: 200 },
          ),
        ),
      );
    });

    function qrParams(): Record<string, string> {
      const url = new URL(
        buildSmartQrHandoffUrl({
          ...POST_SIGNUP,
          qr_id: "post_signup_desktop",
          target: "home",
          handoff_id: HANDOFF_ID,
        }),
      );
      return Object.fromEntries(url.searchParams.entries());
    }

    async function expectPlayHandoff(
      expected: Record<string, string>,
    ): Promise<void> {
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(mockLogOpen).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            platform: "android",
            destination_type: "google_play_store_listing",
          }),
        }),
      );
      const link = screen.getByRole("link", { name: "Get it on Google Play" });
      await waitFor(() =>
        expect(link).toHaveAttribute("data-attributed", "true"),
      );
      const url = new URL(link.getAttribute("href") ?? "");
      expect(url.host).toBe("play.google.com");
      expect(url.searchParams.get("id")).toBe("app.quiversurf.surf");
      expect(url.searchParams.get("referrer")).toBe(TOKEN);
      const issue = (global.fetch as jest.Mock).mock.calls.find(
        ([u]) => u === "/api/install-attribution/issue",
      );
      expect(JSON.parse(issue[1].body)).toEqual(expected);
    }

    it("keeps every Android journey on the beta path when the flag is off", async () => {
      delete process.env[FLAG];
      for (const searchParams of [{}, { ...POST_SIGNUP }, qrParams()]) {
        mockRedirect.mockClear();
        setRequestHeaders({
          "user-agent": ANDROID_UA,
          "x-vercel-ip-country": "US",
        });
        await expect(
          AppHandoffPage({ searchParams: Promise.resolve(searchParams) }),
        ).rejects.toThrow("NEXT_REDIRECT");
        const target = mockRedirect.mock.calls.at(-1)?.[0] ?? "";
        expect(target.startsWith("/android-beta?")).toBe(true);
        expect(target).not.toContain("play.google.com");
      }
      expect(mockRedirect).toHaveBeenLastCalledWith(
        "/android-beta?source=web_onboarding&surface=post_signup_handoff&placement=onboarding_payoff&campaign=app_first_v1",
      );
    });

    it("sends a direct US Android /app visit to the attributed Play listing", async () => {
      process.env[FLAG] = "true";
      setRequestHeaders({
        "user-agent": ANDROID_UA,
        "x-vercel-ip-country": "US",
      });

      render(await AppHandoffPage({ searchParams: Promise.resolve({}) }));

      expect(screen.queryByText(/beta/i)).not.toBeInTheDocument();
      await expectPlayHandoff({
        source: "app_handoff_route",
        surface: "android_beta",
        placement: "direct",
        campaign: "app_first_v1",
      });
    });

    it("sends the post-signup payoff CTA to the Play listing with its attribution", async () => {
      process.env[FLAG] = "true";
      setRequestHeaders({
        "user-agent": ANDROID_UA,
        "x-vercel-ip-country": "US",
      });

      render(
        await AppHandoffPage({
          searchParams: Promise.resolve({ ...POST_SIGNUP }),
        }),
      );

      expect(screen.queryByText(/beta/i)).not.toBeInTheDocument();
      await expectPlayHandoff({ ...POST_SIGNUP, campaign: "app_first_v1" });
    });

    it("sends the desktop QR scanned on a US Android phone to the Play listing", async () => {
      process.env[FLAG] = "true";
      setRequestHeaders({
        "user-agent": ANDROID_UA,
        "x-vercel-ip-country": "US",
      });

      render(await AppHandoffPage({ searchParams: Promise.resolve(qrParams()) }));

      await expectPlayHandoff({ ...POST_SIGNUP, campaign: "app_first_v1" });
      expect(mockLogOpen).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            handoff_channel: "qr",
            target: "home",
          }),
        }),
      );
    });

    it.each([
      ["Mexico", { "x-vercel-ip-country": "MX" }],
      ["another country", { "x-vercel-ip-country": "GB" }],
      ["an unknown country", {}],
    ])("sends %s to the Play listing with the flag on", async (_label, geo) => {
      process.env[FLAG] = "true";
      setRequestHeaders({ "user-agent": ANDROID_UA, ...geo });

      render(
        await AppHandoffPage({
          searchParams: Promise.resolve({ ...POST_SIGNUP }),
        }),
      );

      expect(screen.queryByText(/beta/i)).not.toBeInTheDocument();
      await expectPlayHandoff({ ...POST_SIGNUP, campaign: "app_first_v1" });
    });

    it.each([
      [
        "the beta page QR",
        {
          source: "android_beta_page",
          surface: "android_beta",
          placement: "instructions_qr",
          target: "android_beta",
        },
        "/android-beta?source=android_beta_page&surface=android_beta&placement=instructions_qr&campaign=app_first_v1",
      ],
      [
        "an invite QR",
        {
          source: "invite_landing",
          surface: "invite_landing",
          placement: "desktop_invite_qr",
          target: "invite",
          utm_campaign: "invite_access",
        },
        "/android-beta?source=invite_landing&surface=invite_landing&placement=desktop_invite_qr&campaign=invite_access",
      ],
      [
        "a partner QR",
        {
          source: "partner_landing",
          surface: "partner_landing",
          placement: "desktop_partner_qr",
          target: "partner",
          utm_campaign: "partner_SURF12",
        },
        "/android-beta?source=partner_landing&surface=partner_landing&placement=desktop_partner_qr&campaign=app_first_v1",
      ],
    ])("keeps %s on the beta path for US and non-US Android with the flag on", async (_label, params, expected) => {
      process.env[FLAG] = "true";
      for (const country of ["US", "MX", "GB"]) {
        mockRedirect.mockClear();
        setRequestHeaders({
          "user-agent": ANDROID_UA,
          "x-vercel-ip-country": country,
        });

        await expect(
          AppHandoffPage({ searchParams: Promise.resolve(params) }),
        ).rejects.toThrow("NEXT_REDIRECT");

        expect(mockRedirect).toHaveBeenCalledWith(expected);
      }
    });

    it("leaves iPhone visitors on the App Store with the flag on", async () => {
      process.env[FLAG] = "true";
      setRequestHeaders({
        "user-agent": IPHONE_UA,
        "x-vercel-ip-country": "US",
      });

      await expect(
        AppHandoffPage({ searchParams: Promise.resolve({ ...POST_SIGNUP }) }),
      ).rejects.toThrow("NEXT_REDIRECT");

      const target = new URL(mockRedirect.mock.calls.at(-1)?.[0] ?? "");
      expect(target.host).toBe("apps.apple.com");
    });
  });
});

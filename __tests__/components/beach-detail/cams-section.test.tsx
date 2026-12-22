import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CamsSection } from "@/components/beach-detail/cams-section";
import type { BeachSources } from "@/hooks/use-beach-detail-data";

jest.mock("@/components/beach-detail/hls-video-player", () => ({
  __esModule: true,
  default: function MockHLSVideoPlayer({
    src,
    title,
    beachId,
    surface,
  }: {
    src: string;
    title?: string;
    beachId?: string;
    surface?: string;
  }) {
    return React.createElement("video", {
      "data-testid": "hls-video-player",
      "data-beach": beachId,
      "data-surface": surface,
      src,
      title,
    });
  },
}));

describe("CamsSection", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  describe("partner discovery recovery", () => {
    const previousFetch = global.fetch;
    const surfline = {
      camera_url: "https://embed.cdn-surfline.com/cams/5834a0733421b20545c4b584",
      resolve_hls: true, embed_allowed: true,
    };
    const hotel = { camera_url: "https://www.obhotel.com/Webcam-Oceanbeach.php" };
    const stream = "https://www.quiversurf.app/api/hls-proxy/hls.cdn-surfline.com/live/cam.m3u8?sig=test";

    function failure(status: number, delay: string | null): Response {
      const headers = new Headers();
      if (delay !== null) headers.set("Retry-After", delay);
      return { ok: false, status, headers } as Response;
    }

    async function advance(ms: number): Promise<void> {
      await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
    }

    beforeEach(() => {
      global.fetch = jest.fn();
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
      global.fetch = previousFetch;
    });

    it.each([
      ["home", "hero", surfline],
      ["beach_detail", "default", hotel],
    ] as const)("waits for the server delay and recovers the %s player", async (surface, variant, sources) => {
      const fetchSpy = jest.mocked(global.fetch)
        .mockResolvedValueOnce(failure(503, "2"))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ hlsUrl: stream }) } as Response);
      const { container } = render(<CamsSection sources={sources} surface={surface} variant={variant} />);
      await advance(0);
      await advance(1_999);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/connecting to live cam/i)).toBeInTheDocument();
      expect(container.querySelector("iframe")).toBeNull();
      await advance(1);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls[1][0]).toBe(`/api/cam-resolve?url=${encodeURIComponent(sources.camera_url)}`);
      expect(fetchSpy.mock.calls[1][1]?.cache).toBe("no-store");
      const player = await screen.findByTestId("hls-video-player");
      expect(player).toHaveAttribute("src", stream);
      expect(player).toHaveAttribute("data-surface", surface);
    });

    it("falls back to the Surfline embed instead of the still after one failed retry", async () => {
      const fetchSpy = jest.mocked(global.fetch).mockResolvedValue(failure(503, "1"));
      const { container } = render(<CamsSection variant="hero" beachName="Inches" sources={{
        ...surfline, cam_thumbnail_url: "https://camstills.cdn-surfline.com/us-east-2/pr-inches/latest_full.jpg",
      }} />);
      await advance(0);
      expect(container.querySelector("iframe")).toBeNull();
      await advance(1_000);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      const iframe = container.querySelector("iframe");
      expect(iframe).toHaveAttribute("src", surfline.camera_url);
      expect(screen.queryByAltText("Camera at Inches still frame")).not.toBeInTheDocument();
      await advance(20_000);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("does not embed a Surfline page that disallows embedding when discovery fails", async () => {
      jest.mocked(global.fetch).mockResolvedValue(failure(404, null));
      const { container } = render(<CamsSection sources={{ ...surfline, embed_allowed: false }} />);
      await advance(0);
      expect(container.querySelector("iframe")).toBeNull();
    });

    it("falls back to the stored still after one retry without a hero refresh button", async () => {
      const fetchSpy = jest.mocked(global.fetch).mockResolvedValue(failure(503, "1"));
      render(<CamsSection variant="hero" beachName="Inches" sources={{
        ...hotel, cam_thumbnail_url: "https://camstills.cdn-surfline.com/us-east-2/pr-inches/latest_full.jpg",
      }} />);
      await advance(0);
      expect(screen.queryByRole("button", { name: /refresh/i })).not.toBeInTheDocument();
      await advance(1_000);
      await advance(20_000);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByAltText("Camera at Inches still frame")).toBeInTheDocument();
    });

    it.each([[404, "2"], [429, "2"], [503, null], [503, "0"], [503, "bad"], [503, "11"]] as const)(
      "does not retry status %i with Retry-After %s",
      async (status, delay) => {
        const fetchSpy = jest.mocked(global.fetch).mockResolvedValue(failure(status, delay));
        render(<CamsSection sources={hotel} />);
        await advance(0);
        expect(screen.getByText(/live stream unavailable right now/i)).toBeInTheDocument();
        await advance(20_000);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      },
    );

    it("cancels pending timers on camera change and unmount", async () => {
      const fetchSpy = jest.mocked(global.fetch).mockResolvedValue(failure(503, "2"));
      const { rerender, unmount } = render(<CamsSection sources={hotel} />);
      await advance(0);
      await advance(1_000);
      rerender(<CamsSection sources={surfline} />);
      await advance(0);
      await advance(1_000);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByText(/connecting to live cam/i)).toBeInTheDocument();
      unmount();
      await advance(2_000);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("aborts an in-flight retry on refresh and ignores its late response", async () => {
      let finish!: (response: Response) => void;
      const pending = new Promise<Response>((resolve) => { finish = resolve; });
      const fetchSpy = jest.mocked(global.fetch)
        .mockResolvedValueOnce(failure(503, "1"))
        .mockReturnValueOnce(pending)
        .mockResolvedValueOnce(failure(404, null));
      render(<CamsSection sources={hotel} />);
      await advance(0);
      await advance(1_000);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      const signal = fetchSpy.mock.calls[1][1]?.signal;
      fireEvent.click(screen.getByRole("button", { name: /refresh/i }));
      expect(signal?.aborted).toBe(true);
      finish({ ok: true, json: async () => ({ hlsUrl: stream }) } as Response);
      await advance(0);
      expect(fetchSpy).toHaveBeenCalledTimes(3);
      expect(screen.queryByTestId("hls-video-player")).not.toBeInTheDocument();
      expect(screen.getByText(/live stream unavailable right now/i)).toBeInTheDocument();
    });
  });

  it.each([
    ["Napili Bay Beach", "https://www.napilisunset.com/live-webcam/"],
    ["Muir Beach", "https://www.sigward.com/"],
    ["Jenkinson’s Beach", "https://video.nest.com/live/JKTTcsayyN"],
    ["Kaunaoa Beach", "https://marriott.ozolio.com/mauna-kea-beach-hotel/"],
    ["Virginia Beach Oceanfront", "https://vbbound.com/webcams/courtyard-virginia-beach-boardwalk-webcam/"],
    ["Ponto", "https://www.lwwd.org/community-info/surf-cam-0"],
  ])("opens the verified %s provider without embedding", (beachName, cameraUrl) => {
    const { container } = render(
      <CamsSection sources={{ camera_url: cameraUrl, embed_allowed: false }} beachName={beachName} />
    );
    expect(screen.getByRole("link", { name: /open camera on/i })).toHaveAttribute("href", cameraUrl);
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("ties the viewing angle to the current source only", () => {
    const { rerender } = render(
      <CamsSection
        sources={{ camera_url: "https://www.youtube.com/watch?v=HKIc6CYlMzI" }}
        variant="hero"
        beachName="Pensacola Pier"
      />,
    );
    expect(screen.getByText("Pensacola Beach west view")).toBeInTheDocument();
    rerender(<CamsSection sources={{ camera_url: "https://youtu.be/anotherFeed" }} beachName="Pensacola Pier" />);
    expect(screen.queryByText("Pensacola Beach west view")).not.toBeInTheDocument();
  });

  it("renders YouTube cams as a click-out fallback instead of an iframe", () => {
    const sources: BeachSources = {
      camera_url: "https://www.youtube.com/watch?v=abc123",
      embed_allowed: true,
    };

    render(<CamsSection sources={sources} variant="hero" beachName="Higgins Beach" />);

    const link = screen.getByRole("link", {
      name: /camera at higgins beach: open camera on youtube/i,
    });
    expect(link).toHaveAttribute("href", "https://www.youtube.com/watch?v=abc123");
    expect(screen.queryByTitle("Live Cam")).not.toBeInTheDocument();
  });

  it("normalizes YouTube embed URLs to watch links", () => {
    const sources: BeachSources = {
      camera_url: "https://www.youtube.com/embed/abc123",
      embed_allowed: true,
    };

    render(<CamsSection sources={sources} beachName="Higgins Beach" />);

    expect(
      screen.getByRole("link", {
        name: /camera at higgins beach: open camera on youtube/i,
      })
    ).toHaveAttribute("href", "https://www.youtube.com/watch?v=abc123");
    expect(screen.queryByText(/refresh for the latest frame/i)).not.toBeInTheDocument();
  });

  it("renders Surfers View cams as external click-out links instead of iframes", () => {
    const sources = {
      camera_url:
        "https://thesurfersview.com/live-cams/new-jersey/belmar-beach-cam-and-surf-report/",
      embed_allowed: false,
      cam_thumbnail_url:
        "https://ccn-media.coastalcameranetwork.com/New_Jersey/easternlinesbelmar.stream/latest.jpg",
    } as BeachSources;

    render(<CamsSection sources={sources} beachName="Belmar" />);

    expect(
      screen.getByRole("link", {
        name: /camera at belmar: open camera on the surfers view/i,
      })
    ).toHaveAttribute(
      "href",
      "https://thesurfersview.com/live-cams/new-jersey/belmar-beach-cam-and-surf-report/"
    );
    expect(screen.queryByTitle("Live Cam")).not.toBeInTheDocument();
    expect(screen.queryByText(/refresh for the latest frame/i)).not.toBeInTheDocument();
  });

  it("renders Surfline report cams as external click-out links instead of iframes", () => {
    const sources = {
      camera_url:
        "https://www.surfline.com/surf-report/inches/5842041f4e65fad6a7708c67",
      embed_allowed: true,
    } as BeachSources;

    render(<CamsSection sources={sources} beachName="Inches" />);

    expect(
      screen.getByRole("link", {
        name: /camera at inches: open camera on surfline/i,
      })
    ).toHaveAttribute(
      "href",
      "https://www.surfline.com/surf-report/inches/5842041f4e65fad6a7708c67"
    );
    expect(screen.queryByTitle("Live Cam")).not.toBeInTheDocument();
    expect(screen.queryByText(/refresh for the latest frame/i)).not.toBeInTheDocument();
  });

  it("renders a stored still when the live cam URL is unavailable", () => {
    const sources = {
      camera_url: null,
      embed_allowed: false,
      cam_thumbnail_url:
        "https://camstills.cdn-surfline.com/us-east-2/pr-inches/latest_full.jpg",
    } as BeachSources;

    render(<CamsSection sources={sources} beachName="Inches" />);

    expect(screen.getByAltText("Camera at Inches still frame")).toHaveAttribute(
      "src",
      "https://camstills.cdn-surfline.com/us-east-2/pr-inches/latest_full.jpg",
    );
    expect(screen.getByText(/live stream unavailable right now/i)).toBeInTheDocument();
    expect(screen.queryByText(/suggest a cam/i)).not.toBeInTheDocument();
  });

  it("uses the same resolved HLS stream as native without loading the provider iframe", async () => {
    const camera = "https://embed.cdn-surfline.com/cams/5834a0733421b20545c4b584";
    const hlsUrl = "https://www.quiversurf.app/api/hls-proxy/hls.cdn-surfline.com/live/cam.m3u8?sig=test";
    const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
      ok: true, json: async () => ({ hlsUrl }),
    } as Response);
    const { container } = render(<CamsSection surface="home" sources={{
      beach_id: "beach-1", camera_url: camera, resolve_hls: true, embed_allowed: true,
    }} />);
    expect(container.querySelector("iframe")).toBeNull();
    const player = await screen.findByTestId("hls-video-player");
    expect(player).toHaveAttribute("src", hlsUrl);
    expect(player).toHaveAttribute("data-beach", "beach-1");
    expect(player).toHaveAttribute("data-surface", "home");
    expect(fetchSpy).toHaveBeenCalledWith(`/api/cam-resolve?url=${encodeURIComponent(camera)}`, {
      cache: "no-store", signal: expect.any(AbortSignal),
    });
  });

  it("renders authorized OB Hotel cams as in-app HLS video", async () => {
    const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        hlsUrl:
          "https://b16.hdrelay.com/camera/1549b2bd-baa9-4eb6-a6bf-c7500a22dc90/relay/playlist.m3u8",
      }),
    } as Response);
    const sources: BeachSources = {
      camera_url: "https://www.obhotel.com/Webcam-Oceanbeach.php",
      embed_allowed: false,
    };

    render(<CamsSection sources={sources} beachName="Ocean Beach" />);

    await waitFor(() => {
      expect(screen.getByTestId("hls-video-player")).toHaveAttribute(
        "src",
        "https://b16.hdrelay.com/camera/1549b2bd-baa9-4eb6-a6bf-c7500a22dc90/relay/playlist.m3u8"
      );
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/cam-resolve?url=https%3A%2F%2Fwww.obhotel.com%2FWebcam-Oceanbeach.php",
      { cache: "no-store", signal: expect.any(AbortSignal) }
    );
    expect(screen.queryByRole("link", { name: /open camera/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /open cam/i })).not.toBeInTheDocument();
  });

  it("renders the authorized Surfers View Ocean Beach page as in-app HLS video", async () => {
    const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        hlsUrl:
          "https://b16.hdrelay.com/camera/1549b2bd-baa9-4eb6-a6bf-c7500a22dc90/relay/playlist.m3u8",
      }),
    } as Response);
    const sources: BeachSources = {
      camera_url:
        "https://thesurfersview.com/live-cams/california/ocean-beach-san-diego-webcam-and-surf-report/",
      embed_allowed: false,
    };

    render(<CamsSection sources={sources} beachName="Ocean Beach" />);

    await waitFor(() => {
      expect(screen.getByTestId("hls-video-player")).toHaveAttribute(
        "src",
        "https://b16.hdrelay.com/camera/1549b2bd-baa9-4eb6-a6bf-c7500a22dc90/relay/playlist.m3u8"
      );
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/cam-resolve?url=https%3A%2F%2Fwww.obhotel.com%2FWebcam-Oceanbeach.php",
      { cache: "no-store", signal: expect.any(AbortSignal) }
    );
    expect(
      screen.queryByRole("link", {
        name: /open camera on the surfers view/i,
      })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /open cam/i })).not.toBeInTheDocument();
  });
});

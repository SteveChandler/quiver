import { render, screen } from "@testing-library/react";

import DownloadPage from "@/app/download/page";
import { SiteFooter } from "@/components/shared/site-footer";

const redirectMock = jest.fn((path: string) => {
  // next/navigation's redirect() throws to stop the render.
  throw new Error(`REDIRECT:${path}`);
});

jest.mock("next/navigation", () => ({
  redirect: (path: string) => redirectMock(path),
}));

jest.mock("next/headers", () => ({
  headers: jest.fn(async () => new Headers({ "user-agent": "Mozilla/5.0 (Macintosh)" })),
}));

jest.mock("@/components/download/download-view", () => ({
  DownloadView: ({ platform }: { platform: string }) => (
    <div data-testid="download-view" data-platform={platform} />
  ),
}));

const FLAG = "NEXT_PUBLIC_LANDING_REFRESH_V2_ENABLED";
const original = process.env[FLAG];

afterEach(() => {
  if (original === undefined) delete process.env[FLAG];
  else process.env[FLAG] = original;
  redirectMock.mockClear();
});

describe("/download with the v2 home page", () => {
  it("renders the download page while the flag is off", async () => {
    delete process.env[FLAG];

    render(await DownloadPage());

    expect(screen.getByTestId("download-view")).toHaveAttribute("data-platform", "desktop");
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("redirects to the home page when the flag is on", async () => {
    process.env[FLAG] = "true";

    await expect(DownloadPage()).rejects.toThrow("REDIRECT:/");
    expect(redirectMock).toHaveBeenCalledTimes(1);
  });

  it("does not redirect for a flag value other than 'true'", async () => {
    process.env[FLAG] = "1";

    render(await DownloadPage());

    expect(redirectMock).not.toHaveBeenCalled();
  });
});

describe("site footer download link", () => {
  it("shows 'Download Quiver' while the flag is off", () => {
    delete process.env[FLAG];

    render(<SiteFooter />);

    expect(screen.getByRole("link", { name: "Download Quiver" })).toHaveAttribute("href", "/download");
  });

  it("drops only 'Download Quiver' when the flag is on", () => {
    process.env[FLAG] = "true";

    render(<SiteFooter />);

    expect(screen.queryByRole("link", { name: "Download Quiver" })).toBeNull();
    expect(screen.getByRole("link", { name: "About Quiver" })).toHaveAttribute("href", "/about");
  });
});

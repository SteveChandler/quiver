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

afterEach(() => {
  redirectMock.mockClear();
});

describe("/download", () => {
  it("redirects to the home page", async () => {
    await expect(DownloadPage()).rejects.toThrow("REDIRECT:/");
    expect(redirectMock).toHaveBeenCalledTimes(1);
  });
});

describe("site footer download link", () => {
  it("drops only 'Download Quiver'", () => {
    render(<SiteFooter />);

    expect(screen.queryByRole("link", { name: "Download Quiver" })).toBeNull();
    expect(screen.getByRole("link", { name: "About Quiver" })).toHaveAttribute("href", "/about");
  });
});

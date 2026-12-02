import { render, screen, within } from "@testing-library/react";

import PrivacyPage from "@/app/privacy/page";

describe("PrivacyPage", () => {
  it("links to data deletion from the rights section", () => {
    render(<PrivacyPage />);

    const rights = screen.getByRole("heading", {
      name: "Exercising Your Rights",
    }).parentElement;

    expect(
      within(rights!).getByRole("link", { name: "Delete your data" }),
    ).toHaveAttribute("href", "/data-deletion");
  });
});

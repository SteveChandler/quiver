/**
 * Unit Tests for SurfSpotCard component
 *
 * Tests skill level rendering via formatSkillLevel():
 * - Standard values (beginner, intermediate, advanced)
 * - Compound values (intermediate-advanced)
 * - Null/undefined/empty skill level hides the skill chip (no "All levels" stand-in)
 * - Underscore format normalization
 *
 * Tests wave height and call word rendering:
 * - The linked page's headline height prints as given
 * - Empty/null/undefined wave heights are hidden
 * - The page's call word shows in its call colour; no number
 */

import React from "react";
import { render, screen } from "@testing-library/react";
import { SurfSpotCard } from "@/components/landing-page/surf-spot-card";

// Mock next/image
jest.mock("next/image", () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    return <img {...props} />;
  },
}));

// Mock next/navigation
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
  usePathname: jest.fn(() => "/"),
  useSearchParams: jest.fn(() => new URLSearchParams()),
}));

// Mock blur placeholders
jest.mock("@/lib/constants/blur-placeholders", () => ({
  getBlurPlaceholder: () => undefined,
}));

// Mock beach URL utils
jest.mock("@/lib/utils/beach-url-utils", () => ({
  getBeachHrefSafe: () => "/ca/san-diego/test-beach",
}));

const defaultProps = {
  id: "test-id",
  name: "Test Beach",
  location: "San Diego, CA",
};

describe("SurfSpotCard", () => {
  describe("skill level rendering", () => {
    it("hides the skill chip when skillLevel is undefined", () => {
      render(<SurfSpotCard {...defaultProps} />);
      expect(screen.queryByText("All levels")).not.toBeInTheDocument();
      expect(screen.queryByText("Check the local notes")).not.toBeInTheDocument();
    });

    it("hides the skill chip when skillLevel is null", () => {
      render(<SurfSpotCard {...defaultProps} skillLevel={null} />);
      expect(screen.queryByText("All levels")).not.toBeInTheDocument();
      expect(screen.queryByText("Check the local notes")).not.toBeInTheDocument();
    });

    it("hides the skill chip when skillLevel is empty string", () => {
      render(<SurfSpotCard {...defaultProps} skillLevel="" />);
      expect(screen.queryByText("All levels")).not.toBeInTheDocument();
      expect(screen.queryByText("Check the local notes")).not.toBeInTheDocument();
    });

    it("renders 'Advanced' for skillLevel='advanced'", () => {
      render(<SurfSpotCard {...defaultProps} skillLevel="advanced" />);
      expect(screen.getByText("Advanced")).toBeInTheDocument();
    });

    it("renders 'Beginner' for skillLevel='beginner'", () => {
      render(<SurfSpotCard {...defaultProps} skillLevel="beginner" />);
      expect(screen.getByText("Beginner")).toBeInTheDocument();
    });

    it("renders 'Intermediate' for skillLevel='intermediate'", () => {
      render(<SurfSpotCard {...defaultProps} skillLevel="intermediate" />);
      expect(screen.getByText("Intermediate")).toBeInTheDocument();
    });

    it("renders compound skill levels with capitalization", () => {
      render(
        <SurfSpotCard {...defaultProps} skillLevel="intermediate-advanced" />
      );
      expect(screen.getByText("Intermediate-Advanced")).toBeInTheDocument();
    });

    it("renders beginner-intermediate correctly", () => {
      render(
        <SurfSpotCard {...defaultProps} skillLevel="beginner-intermediate" />
      );
      expect(screen.getByText("Beginner-Intermediate")).toBeInTheDocument();
    });

    it("normalizes underscore format to title case", () => {
      render(
        <SurfSpotCard
          {...defaultProps}
          skillLevel="intermediate_to_advanced"
        />
      );
      expect(
        screen.getByText("Intermediate To Advanced")
      ).toBeInTheDocument();
    });
  });

  describe("wave height rendering", () => {
    // The card prints the linked page's headline height as the page prints it.
    it("prints the page height as given", () => {
      render(<SurfSpotCard {...defaultProps} waveHeight="3-4 ft" />);
      expect(screen.getByText("3-4 ft")).toBeInTheDocument();
    });

    it("keeps the page's own spacing", () => {
      render(<SurfSpotCard {...defaultProps} waveHeight="1-2ft" />);
      expect(screen.getByText("1-2ft")).toBeInTheDocument();
    });

    it("does not render wave section for an empty string", () => {
      render(<SurfSpotCard {...defaultProps} waveHeight="" />);
      expect(screen.queryByTestId("nearby-spot-height")).not.toBeInTheDocument();
    });

    it("does not render wave section for null", () => {
      render(<SurfSpotCard {...defaultProps} waveHeight={null} />);
      expect(screen.queryByText(/ft$/)).not.toBeInTheDocument();
    });

    it("does not render wave section for undefined", () => {
      render(<SurfSpotCard {...defaultProps} />);
      expect(screen.queryByText(/ft$/)).not.toBeInTheDocument();
    });
  });

  describe("call word", () => {
    it("shows the page's call word in its call colour", () => {
      render(<SurfSpotCard {...defaultProps} callLabel="MEH" waveHeight="0-1 ft" />);
      const call = screen.getByTestId("nearby-spot-call");
      expect(call).toHaveTextContent("MEH");
      expect(call).toHaveClass("bg-[#4A463C]");
    });

    it("shows no badge when the page has no call word", () => {
      render(<SurfSpotCard {...defaultProps} callLabel={null} waveHeight="3-4 ft" />);
      expect(screen.queryByTestId("nearby-spot-call")).not.toBeInTheDocument();
    });
  });
});

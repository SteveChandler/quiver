/**
 * Unit Tests for nearby-beach-enrichment utility
 *
 * Tests the enrichBeachesWithConditions function:
 * - Empty input handling
 * - Each card reads its linked beach page's headline (call word, height, tomorrow)
 * - Photo URL enrichment from beach_photos table
 * - Null value handling when data is missing
 * - First photo deduplication per beach
 */

import { enrichBeachesWithConditions } from "@/lib/utils/nearby-beach-enrichment";
import type { BeachPageHeadline } from "@/lib/utils/beach-page-headline";
import type { Beach } from "@/types/database";

// Mock dependencies
jest.mock("@/lib/services/beach-page-headline-service", () => ({
  readBeachPageHeadline: jest.fn(),
}));

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(),
}));

jest.mock("@/lib/supabase/query-builders", () => ({
  withApprovedPhotos: jest.fn(),
}));

describe("enrichBeachesWithConditions", () => {
  const { readBeachPageHeadline } = require("@/lib/services/beach-page-headline-service");
  const pageHeadlines = new Map<string, BeachPageHeadline | null>();
  const { createSupabaseServiceRoleClient } = require("@/lib/supabase/server");
  const { withApprovedPhotos } = require("@/lib/supabase/query-builders");

  beforeEach(() => {
    jest.clearAllMocks();
    pageHeadlines.clear();
    readBeachPageHeadline.mockImplementation(async (beachId: string) => pageHeadlines.get(beachId) ?? null);

    // Mock Supabase client
    const mockSupabase = {
      from: jest.fn(() => ({
        select: jest.fn(() => ({
          in: jest.fn(() => ({
            order: jest.fn(() => ({ data: null })),
          })),
        })),
      })),
    };

    createSupabaseServiceRoleClient.mockReturnValue(mockSupabase);

    // Mock withApprovedPhotos to return the query result
    withApprovedPhotos.mockImplementation((query: unknown) => query);
  });

  function createMockBeach(overrides: Partial<Beach> = {}): Beach {
    return {
      id: "beach-1",
      name: "Test Beach",
      slug: "test-beach",
      city: "San Diego",
      state: "CA",
      center_lat: 32.8,
      center_lng: -117.2,
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-01T00:00:00Z",
      ...overrides,
    } as Beach;
  }

  function createHeadline(overrides: Partial<BeachPageHeadline> = {}): BeachPageHeadline {
    return {
      waveHeight: "3-4 ft",
      timeLabel: "4:00 PM–5:03 PM",
      bestWindowLabel: "4:00 PM–5:03 PM",
      callLabel: "FAIR",
      pageScore: 61,
      isTomorrow: false,
      selectedRowTime: "2026-12-08T23:00:00Z",
      isCurrentConditionsRow: true,
      ...overrides,
    };
  }

  describe("Empty Input", () => {
    it("returns empty array for empty input", async () => {
      const result = await enrichBeachesWithConditions([]);

      expect(result).toEqual([]);
      expect(readBeachPageHeadline).not.toHaveBeenCalled();
      expect(createSupabaseServiceRoleClient).not.toHaveBeenCalled();
    });
  });

  describe("Page Headline Enrichment", () => {
    it("shows each linked page's call word, height and tomorrow, not a forecast-slot score", async () => {
      const beaches = [
        createMockBeach({ id: "pipeline", name: "Pipeline" }),
        createMockBeach({ id: "manasquan", name: "Manasquan Inlet" }),
      ];
      // Measured on main 2026-12-09: the Pipeline card read 61 and 2.8ft while its page read MEH, 14-15 ft.
      pageHeadlines.set("pipeline", createHeadline({ callLabel: "MEH", waveHeight: "14-15 ft", pageScore: 22 }));
      pageHeadlines.set("manasquan", createHeadline({ callLabel: "MEH", waveHeight: "1-2ft", isTomorrow: true, pageScore: 18 }));

      const result = await enrichBeachesWithConditions(beaches);

      expect(readBeachPageHeadline).toHaveBeenCalledWith("pipeline");
      expect(readBeachPageHeadline).toHaveBeenCalledWith("manasquan");
      expect(result[0]).toMatchObject({ id: "pipeline", callLabel: "MEH", waveHeight: "14-15 ft", isTomorrow: false, pageScore: 22 });
      expect(result[1]).toMatchObject({ id: "manasquan", callLabel: "MEH", waveHeight: "1-2ft", isTomorrow: true, pageScore: 18 });
      expect(result[0]).not.toHaveProperty("score");
    });

    it("keeps the page height when the page shows no call word", async () => {
      pageHeadlines.set("beach-1", createHeadline({ callLabel: null, pageScore: null }));

      const [card] = await enrichBeachesWithConditions([createMockBeach({ id: "beach-1" })]);

      expect(card).toMatchObject({ callLabel: null, waveHeight: "3-4 ft", pageScore: null });
    });

    it("shows no word and no height when the page has no headline or its read failed", async () => {
      // readBeachPageHeadline returns null for both; no other source fills the card.
      const [card] = await enrichBeachesWithConditions([createMockBeach({ id: "beach-1" })]);

      expect(card).toMatchObject({ callLabel: null, waveHeight: null, isTomorrow: false, pageScore: null });
    });
  });

  describe("Photo Enrichment", () => {
    it("returns null photoUrl when no photos exist", async () => {
      const beaches = [createMockBeach({ id: "beach-1" })];

      const result = await enrichBeachesWithConditions(beaches);

      expect(result[0].photoUrl).toBeNull();
    });

    it("enriches beaches with photo URLs", async () => {
      const beaches = [
        createMockBeach({ id: "beach-1" }),
        createMockBeach({ id: "beach-2" }),
      ];

      // Mock Supabase with photo data
      const mockSupabase = {
        from: jest.fn(() => ({
          select: jest.fn(() => ({
            in: jest.fn(() => ({
              order: jest.fn(() => ({
                data: [
                  { beach_id: "beach-1", image_url: "https://example.com/photo1.jpg" },
                  { beach_id: "beach-2", image_url: "https://example.com/photo2.jpg" },
                ],
              })),
            })),
          })),
        })),
      };

      createSupabaseServiceRoleClient.mockReturnValue(mockSupabase);

      const result = await enrichBeachesWithConditions(beaches);

      expect(result[0].photoUrl).toBe("https://example.com/photo1.jpg");
      expect(result[1].photoUrl).toBe("https://example.com/photo2.jpg");
    });

    it("uses first photo per beach (deduplication)", async () => {
      const beaches = [createMockBeach({ id: "beach-1" })];

      // Mock multiple photos for same beach
      const mockSupabase = {
        from: jest.fn(() => ({
          select: jest.fn(() => ({
            in: jest.fn(() => ({
              order: jest.fn(() => ({
                data: [
                  { beach_id: "beach-1", image_url: "https://example.com/first.jpg" },
                  { beach_id: "beach-1", image_url: "https://example.com/second.jpg" },
                  { beach_id: "beach-1", image_url: "https://example.com/third.jpg" },
                ],
              })),
            })),
          })),
        })),
      };

      createSupabaseServiceRoleClient.mockReturnValue(mockSupabase);

      const result = await enrichBeachesWithConditions(beaches);

      // Should use the first photo in the results
      expect(result[0].photoUrl).toBe("https://example.com/first.jpg");
    });
  });

  describe("Combined Enrichment", () => {
    it("combines page headline and photo data correctly", async () => {
      const beaches = [
        createMockBeach({ id: "beach-1", name: "Beach One" }),
        createMockBeach({ id: "beach-2", name: "Beach Two" }),
      ];

      pageHeadlines.set("beach-1", createHeadline({ callLabel: "GOOD", waveHeight: "2-3 ft", pageScore: 74 }));

      // Mock photo data
      const mockSupabase = {
        from: jest.fn(() => ({
          select: jest.fn(() => ({
            in: jest.fn(() => ({
              order: jest.fn(() => ({
                data: [
                  { beach_id: "beach-1", image_url: "https://example.com/photo1.jpg" },
                ],
              })),
            })),
          })),
        })),
      };

      createSupabaseServiceRoleClient.mockReturnValue(mockSupabase);

      const result = await enrichBeachesWithConditions(beaches);

      expect(result[0]).toMatchObject({
        id: "beach-1",
        name: "Beach One",
        callLabel: "GOOD",
        waveHeight: "2-3 ft",
        photoUrl: "https://example.com/photo1.jpg",
      });

      expect(result[1]).toMatchObject({
        id: "beach-2",
        name: "Beach Two",
        callLabel: null,
        waveHeight: null,
        photoUrl: null,
      });
    });

    it("preserves original beach properties", async () => {
      const beaches = [
        createMockBeach({
          id: "beach-1",
          name: "Test Beach",
          slug: "test-beach",
          city: "San Diego",
          state: "CA",
          lat: 32.8,
          lon: -117.2,
        }),
      ];

      const result = await enrichBeachesWithConditions(beaches);

      expect(result[0]).toMatchObject({
        id: "beach-1",
        name: "Test Beach",
        slug: "test-beach",
        city: "San Diego",
        state: "CA",
        center_lat: 32.8,
        center_lng: -117.2,
        callLabel: null,
        waveHeight: null,
        photoUrl: null,
      });
    });

    it("preserves skill_level through enrichment", async () => {
      const beaches = [
        createMockBeach({
          id: "beach-1",
          name: "Advanced Reef",
          skill_level: "advanced",
        }),
        createMockBeach({
          id: "beach-2",
          name: "Beginner Beach",
          skill_level: "beginner-intermediate",
        }),
        createMockBeach({
          id: "beach-3",
          name: "Unknown Level Beach",
        }),
      ];

      const result = await enrichBeachesWithConditions(beaches);

      expect(result[0].skill_level).toBe("advanced");
      expect(result[1].skill_level).toBe("beginner-intermediate");
      expect(result[2].skill_level).toBeUndefined();
    });
  });
});

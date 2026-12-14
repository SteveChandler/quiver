import { NextRequest } from "next/server";
import {
  handleApiError,
  createPaginatedResponse,
  CacheDuration,
  parsePaginationParams,
  createPaginationMeta,
  withBotBlockingAndRateLimit,
} from "@/lib/middleware/api-wrappers";
import { searchBeachCatalog } from "@/lib/utils/beach-search-utils";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const dynamic = 'force-dynamic';

async function beachSearchHandler(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const rawQuery = searchParams.get("query") || "";
    const query = rawQuery.trim();

    // Parse pagination parameters (default: page=1, limit=20, max=50)
    const { page, limit } = parsePaginationParams(searchParams, 20, 50);

    if (!query) {
      // Empty query - return empty results with cache
      return await createPaginatedResponse(
        [],
        createPaginationMeta(page, limit, 0),
        CacheDuration.MEDIUM
      );
    }

    // Get all matching results. A catalog failure throws and returns a 500, never [].
    const { beaches: allResults, place, suggestion } = await searchBeachCatalog(query);

    // Calculate pagination
    const total = allResults.length;
    const startIndex = (page - 1) * limit;
    const endIndex = startIndex + limit;
    const paginatedResults = allResults.slice(startIndex, endIndex);

    // Create pagination metadata
    const meta = createPaginationMeta(page, limit, total);

    // Return paginated results with 5min cache + SWR. `place` and `suggestion` are additive.
    return await createPaginatedResponse(
      paginatedResults,
      meta,
      CacheDuration.MEDIUM,
      { place, suggestion }
    );
  } catch (error) {
    console.error("Error searching beaches:", error);
    return handleApiError(error, "Failed to search beaches");
  }
}

// Apply bot blocking and rate limiting to prevent abuse of expensive search operations
const handleGet = withBotBlockingAndRateLimit(beachSearchHandler, "beach-search");

export const GET = withErrorNoStore(handleGet, "/api/beaches/search");

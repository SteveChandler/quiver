import { unstable_rethrow } from "next/navigation";
import { getCityWaterTempHistory } from "@/actions/forecast/intent-forecast-actions";
import { getCityStoredTideView } from "@/lib/data/server/city-measurement-reads";
import { getCachedBeachCameraUrl } from "@/lib/data/server/beach-detail-static-reads";
import type { CityCoastConfig } from "@/lib/data/city-coast-pages";
import { buildCamEmbed, getViewableUrl } from "@/lib/media/cam-embed";
import { getBeachHrefSafe } from "@/lib/utils/beach-url-utils";
import type { BeachWithMetrics } from "@/types/location";

async function findCoastCam(beaches: BeachWithMetrics[], pierSlug?: string): Promise<{ href: string; label: string } | null> {
  const choices = [...beaches].sort((a, b) => Number(b.slug === pierSlug) - Number(a.slug === pierSlug));
  for (const beach of choices) {
    try {
      const cameraUrl = await getCachedBeachCameraUrl(beach.id);
      const cam = buildCamEmbed(cameraUrl);
      if (cam.kind === "none") continue;
      const href = getViewableUrl(cameraUrl) ?? getBeachHrefSafe(beach);
      if (href) return { href, label: beach.slug === pierSlug ? "Watch the pier cam" : `Watch the ${beach.name} cam` };
    } catch (error) {
      unstable_rethrow(error);
      console.warn("[CityCoast] Camera unavailable", { beachId: beach.id });
    }
  }
  return null;
}

export async function getCoastDetails(city: string, state: string, beaches: BeachWithMetrics[], config: CityCoastConfig): Promise<{
  tide: Awaited<ReturnType<typeof getCityStoredTideView>>;
  water: Awaited<ReturnType<typeof getCityWaterTempHistory>>;
  cam: Awaited<ReturnType<typeof findCoastCam>>;
}> {
  const [tide, water, cam] = await Promise.all([
    getCityStoredTideView(city, state),
    getCityWaterTempHistory(city, state),
    config.breaks ? findCoastCam(beaches, config.breaks[config.landmarks.pier]?.slug) : null,
  ]);
  return { tide, water, cam };
}

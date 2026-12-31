"use server";

import { createPublicReadClient } from "@/lib/supabase/server";
import { resolveWindOrientation } from "@/lib/domains/shared/wind-orientation";
import {
  fetchHourlyWind,
  type OpenMeteoWindPoint,
} from "@/lib/services/open-meteo-wind-service";

export interface WindCheckerBeach {
  id: string;
  name: string;
  slug: string | null;
  lat: number;
  lon: number;
  wind_offshore_deg: number | null;
  wind_offshore_tol_deg: number | null;
  aspect_deg: number | null;
  learned_conditions?: unknown;
}

export interface WindCheckerData {
  beach: WindCheckerBeach;
  wind: OpenMeteoWindPoint[];
  hasOrientationData: boolean;
}

async function getWindCheckerBeach(
  slug: string
): Promise<{ success: boolean; data?: WindCheckerBeach; error?: string }> {
  const supabase = createPublicReadClient();

  const { data, error } = await supabase
    .from("beaches")
    .select(
      "id, name, slug, lat, lon, wind_offshore_deg, wind_offshore_tol_deg, aspect_deg, learned_conditions"
    )
    .eq("slug", slug)
    .eq("is_private", false)
    .single();

  if (error || !data) {
    return { success: false, error: "Beach not found" };
  }

  if (!data.lat || !data.lon) {
    return { success: false, error: "Beach has no coordinates" };
  }

  return {
    success: true,
    data: {
      id: data.id,
      name: data.name,
      slug: data.slug,
      lat: data.lat,
      lon: data.lon,
      wind_offshore_deg: data.wind_offshore_deg ?? null,
      wind_offshore_tol_deg: data.wind_offshore_tol_deg ?? null,
      aspect_deg: data.aspect_deg ?? null,
      learned_conditions: data.learned_conditions ?? null,
    },
  };
}

export async function getWindCheckerData(
  slug: string
): Promise<{ success: boolean; data?: WindCheckerData; error?: string }> {
  const beachResult = await getWindCheckerBeach(slug);
  if (!beachResult.success || !beachResult.data) {
    return { success: false, error: beachResult.error };
  }

  const beach = beachResult.data;
  const wind = await fetchHourlyWind(beach.lat, beach.lon);

  const { offshoreDeg, toleranceDeg } = resolveWindOrientation(beach);
  const hasOrientationData = offshoreDeg != null;

  return {
    success: true,
    data: {
      beach: {
        ...beach,
        wind_offshore_deg: offshoreDeg,
        wind_offshore_tol_deg: hasOrientationData ? toleranceDeg : null,
      },
      wind,
      hasOrientationData,
    },
  };
}

import { notFound, permanentRedirect } from "next/navigation";

import { getCamRegionBySlug, getCamRegionPath } from "@/lib/data/cam-regions";

export const revalidate = 3600;

/** Legacy region URL; /surf-cams/[region] renders every cam region page. */
export default async function CamsRegionPage({
  params,
}: {
  params: Promise<{ region: string }>;
}) {
  const { region: regionSlug } = await params;
  const region = getCamRegionBySlug(regionSlug);
  if (!region) notFound();

  permanentRedirect(getCamRegionPath(region));
}

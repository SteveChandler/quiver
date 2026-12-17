"use client";

import { useRoutePathname } from "@/hooks/use-route-pathname";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";
import { UnifiedSurfCard } from "./unified-surf-card";

interface BestSurfWindowProps {
  beachId: string;
  beachName: string;
  beachTimezone?: string | null;
  surfCall?: SurfCallResult | null;
  surfCallLoading?: boolean;
  surfCallIsTomorrow?: boolean;
  displayWindow?: { start: string | null; end: string | null } | null;
}

export function BestSurfWindow({
  beachId,
  beachName,
  beachTimezone,
  surfCall,
  surfCallLoading = false,
  surfCallIsTomorrow,
  displayWindow,
}: BestSurfWindowProps) {
  const pathname = useRoutePathname();

  if (surfCall) {
    return (
      <UnifiedSurfCard
        surfCall={surfCall}
        beachId={beachId}
        beachTimezone={beachTimezone}
        beachName={beachName}
        beachSlug={pathname?.split("/").pop() || undefined}
        isTomorrow={surfCallIsTomorrow}
        displayWindow={displayWindow}
      />
    );
  }

  if (!surfCallLoading) return null;

  return (
    <Card data-testid="best-surf-window-skeleton" className="rounded-3xl border-blue-100/60">
      <CardContent className="p-6 space-y-4">
        <Skeleton className="h-8 w-48 mb-4" />
        <Skeleton className="h-24 w-full rounded-2xl" />
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      </CardContent>
    </Card>
  );
}

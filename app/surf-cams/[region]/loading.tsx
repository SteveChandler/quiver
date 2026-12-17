import type { ReactElement } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { ZineSurface } from "@/components/zine";

const BLOCK = "rounded-none bg-[#E5D4B3]";

function CardSkeleton({ className }: { className?: string }): ReactElement {
  return (
    <div className={`border-2 border-[#11100D] bg-[#F5EEDC] ${className ?? ""}`}>
      <Skeleton className={`${BLOCK} aspect-video w-full`} />
      <div className="flex flex-col gap-2.5 border-t-2 border-[#11100D] px-4 py-3.5">
        <Skeleton className={`${BLOCK} h-[22px] w-[70%]`} />
        <Skeleton className={`${BLOCK} h-3 w-[45%]`} />
        <Skeleton className={`${BLOCK} h-[26px] w-[55%]`} />
      </div>
    </div>
  );
}

export default function Loading(): ReactElement {
  return (
    <ZineSurface sectionLabel="Surf cams" data-testid="cams-region-loading">
      <div role="status" aria-label="Loading surf cams">
        <Skeleton className={`${BLOCK} h-3 w-48`} />
        <Skeleton className={`${BLOCK} mt-6 h-3 w-56`} />
        <Skeleton className={`${BLOCK} mt-3 h-12 w-3/4 sm:h-16`} />
        <Skeleton className={`${BLOCK} mt-4 h-4 w-2/3`} />
        <div className="mt-7 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          <CardSkeleton className="md:col-span-2 lg:row-span-2" />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    </ZineSurface>
  );
}

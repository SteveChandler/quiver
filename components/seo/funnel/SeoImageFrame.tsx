import Image from "next/image";

import { PhotoCredit } from "@/components/photos/photo-credit";
import type { EditorialPhoto } from "@/lib/photos/editorial-photos";

interface SeoImageFrameProps {
  image: EditorialPhoto;
  className?: string;
  priority?: boolean;
  sizes: string;
}

export function SeoImageFrame({
  image,
  className,
  priority,
  sizes,
}: SeoImageFrameProps) {
  return (
    <figure className={className}>
      <div className="relative aspect-[16/10] overflow-hidden rounded-lg border border-gray-200">
        <Image
          src={image.src}
          alt={image.alt}
          fill
          priority={priority}
          sizes={sizes}
          className="object-cover"
        />
      </div>
      <figcaption><PhotoCredit photo={image} /></figcaption>
    </figure>
  );
}

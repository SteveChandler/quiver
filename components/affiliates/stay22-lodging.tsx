// Lodging links are plain anchors: no partner script, prefetch, or visitor data.
import { getBeachStay22Href, type Stay22Beach } from "@/lib/affiliates/stay22";

function LodgingLink({ city, href }: { city: string; href: string }) {
  return (
    // Paper and ink are set here because the card sits on more than one page surface.
    <aside
      aria-label={`${city} lodging`}
      className="mb-8 border-t-2 border-dashed border-[#11100D]/30 bg-[#F4EBD8] px-4 pb-4 pt-5 text-[#11100D]"
    >
      <p className="font-mono text-sm font-bold uppercase text-kicker-ink">Stay nearby</p>
      <a
        href={href}
        rel="sponsored noreferrer"
        className="mt-1 inline-flex min-h-11 items-center text-base font-bold text-[#9E5010] underline underline-offset-4 hover:text-[#7A3D0C] focus-visible:outline focus-visible:outline-2"
      >
        Find stays in {city}
      </a>
      <p className="text-sm text-[#11100D]/72">
        Quiver may earn a commission if you book through this link.
      </p>
    </aside>
  );
}

export function SanDiegoStaysLink({ params }: {
  params: { country: string; state: string; city: string };
}) {
  if (
    process.env.STAY22_SAN_DIEGO_PILOT_ENABLED !== "true" ||
    params.country !== "usa" ||
    params.state !== "ca" ||
    params.city !== "san-diego"
  ) {
    return null;
  }
  // A fixed link made in the Stay22 Hub for this one guide.
  return <LodgingLink city="San Diego" href="https://booking.stay22.com/quiver/gF5bZsshpt" />;
}

export function BeachStay22Link({ beach }: { beach: Stay22Beach }) {
  const href = getBeachStay22Href(beach);
  return href ? <LodgingLink city={beach.city!.trim()} href={href} /> : null;
}

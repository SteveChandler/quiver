// Fixed, individually attributed links generated in the Stay22 Hub.
// Links are plain anchors: no partner script, prefetch, or visitor data.
const BEACH_DESTINATIONS = new Map<string, [city: string, linkId: string]>([
  ["/ca/san-diego/mission-beach", ["San Diego", "KIzvFkM6jx"]],
  ["/ca/san-diego/pacific-beach", ["San Diego", "WYMHgiMs4C"]],
  ["/ca/san-clemente/san-onofre-state-beach", ["San Clemente", "zQ0Qm390dd"]],
  ["/ca/san-clemente/church", ["San Clemente", "F6SUstLfvp"]],
  ["/ca/huntington-beach/huntington-beach-pier", ["Huntington Beach", "X5TSshSRrN"]],
]);

function LodgingLink({ city, linkId }: { city: string; linkId: string }) {
  return (
    // Paper and ink are set here because the card sits on more than one page surface.
    <aside
      aria-label={`${city} lodging`}
      className="mb-8 border-t-2 border-dashed border-[#11100D]/30 bg-[#F4EBD8] px-4 pb-4 pt-5 text-[#11100D]"
    >
      <p className="font-mono text-sm font-bold uppercase text-kicker-ink">Stay nearby</p>
      <a
        href={`https://booking.stay22.com/quiver/${linkId}`}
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
  return <LodgingLink city="San Diego" linkId="gF5bZsshpt" />;
}

export function BeachStay22Link({ path, isPrivate, deletedAt }: {
  path: string;
  isPrivate: boolean | null | undefined;
  deletedAt: string | null | undefined;
}) {
  if (
    process.env.STAY22_BEACH_PILOT_ENABLED !== "true" ||
    (isPrivate !== false && isPrivate !== null) ||
    deletedAt !== null
  ) {
    return null;
  }
  const destination = BEACH_DESTINATIONS.get(path);
  return destination ? <LodgingLink city={destination[0]} linkId={destination[1]} /> : null;
}

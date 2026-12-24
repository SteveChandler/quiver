import type { Metadata } from "next";
import Link from "next/link";

import { ZineSurface } from "@/components/zine/zine-surface";
import { buildPageMetadata } from "@/lib/seo/meta";
import {
  SPANISH_BEACH_PAGES,
  SPANISH_MEXICO_HUB_PATH,
  spanishBeachPath,
} from "@/lib/seo/spanish-beach-pages";

const TITLE = "Pronóstico de surf en México: olas, swell y marea";

export function generateMetadata(): Metadata {
  const metadata = buildPageMetadata({
    title: TITLE,
    description:
      "Reportes de surf en español para playas de Baja California, Nayarit y Oaxaca: altura de las olas, swell, marea y mejor horario del día.",
    path: SPANISH_MEXICO_HUB_PATH,
    keywords: ["pronóstico de surf México", "reporte de surf", "olas hoy", "oleaje"],
  });
  return { ...metadata, openGraph: { ...metadata.openGraph, locale: "es_MX" } };
}

const LINK =
  "font-bold underline decoration-2 underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";

/** Spanish entry point: lists only beaches that have a Spanish page. */
export default function SpanishMexicoHubPage() {
  return (
    <div lang="es-MX">
      <ZineSurface sectionLabel="México" data-testid="spanish-mexico-hub">
        <h1 className="zine-display max-w-4xl text-4xl font-black uppercase leading-[0.95] text-[#11100D] sm:text-5xl">
          Pronóstico de surf en México
        </h1>
        <p className="mt-5 max-w-3xl text-lg leading-relaxed">
          Elige una playa para ver la altura de las olas, el swell, la marea y el mejor horario del día.
          Las alturas están en pies y en metros.
        </p>
        <ul className="mt-8 grid gap-6 border-t-2 border-dashed border-[#11100D]/35 pt-6 md:grid-cols-2">
          {SPANISH_BEACH_PAGES.map(({ path, name, place, summary }) => (
            <li key={path}>
              <h2 className="text-2xl">
                <Link href={spanishBeachPath(path)} className={LINK}>
                  {name}
                </Link>
              </h2>
              <p className="mt-1 font-mono text-sm text-[#8A5E00]">{place}</p>
              <p className="mt-2 text-base">{summary}</p>
            </li>
          ))}
        </ul>
        <p className="mt-10 text-base">
          Tenemos más playas de México en inglés.{" "}
          <Link href="/beaches/mexico" hrefLang="en" className={LINK}>
            <span lang="en">Browse all Mexico beaches</span>
          </Link>
        </p>
      </ZineSurface>
    </div>
  );
}

import type { Metadata } from "next";

import { SITE_URL } from "@/lib/constants/seo";

export const SPANISH_MEXICO_HUB_PATH = "/es/mexico";

interface SpanishBeachPage {
  /** Canonical English beach path. The Spanish page lives at `/es${path}`. */
  path: string;
  name: string;
  place: string;
  /** One line for the hub. */
  summary: string;
  description: string;
  /** Swell, wind and tide notes. Omitted where Quiver has no sourced note. */
  bestConditions?: string;
  access?: string;
}

/**
 * Beaches with a hand-written Spanish page. Every fact here comes from the
 * reviewed English copy in docs/imports/baja-surf-spots/2026-09-16 and
 * docs/imports/mainland-mexico/2026-12-22; add a beach only with copy of its own.
 * Google treats bulk automated translation as spam, so this is a list, not a
 * rule that covers every Mexico beach.
 */
export const SPANISH_BEACH_PAGES: readonly SpanishBeachPage[] = [
  {
    path: "/mexico/baja-california/ensenada/san-miguel",
    name: "San Miguel",
    place: "Ensenada, Baja California",
    summary: "La derecha clásica de Ensenada, sobre piedra bola.",
    description:
      "San Miguel es una derecha de punta sobre piedra bola en el extremo norte de Ensenada, donde termina la autopista de cuota en El Sauzal. Es la punta más constante del norte de Baja. Los swells del oeste y noroeste entran y forman paredes largas; el swell del sur casi no llega porque lo tapan Punta Banda y las islas. El arroyo desemboca en la punta, así que después de llover el agua suele estar sucia.",
    bestConditions:
      "La temporada principal es el invierno, con swell del oeste al noroeste. Conviene llegar temprano, antes de que cambie el viento, y con marea media a alta: con marea baja quedan más piedras expuestas en la parte de adentro.",
    access:
      "Está justo al terminar la autopista de cuota. Hay estacionamiento y zona para acampar, con costo.",
  },
  {
    path: "/mexico/baja-california/municipio-de-ensenada/punta-cabras",
    name: "Punta Cabras",
    place: "Municipio de Ensenada, Baja California",
    summary: "Varios picos de arena y arrecife al norte de Eréndira.",
    description:
      "Punta Cabras es un tramo de playa y arrecife al norte de Eréndira. No tiene una sola ola definida, sino varios picos repartidos que funcionan con swell del noroeste y del sur. Sigue siendo un lugar apartado, aunque hoy llega más gente que antes.",
    bestConditions:
      "Funciona con swell moderado del suroeste o del noroeste. La marea media y un viento ligero del este suelen dejar la ola más limpia.",
    access:
      "Sal de la Carretera 1 hacia Eréndira y sigue la costa al norte. El camino es de terracería: lleva llanta de refacción y todo lo que vayas a necesitar.",
  },
  {
    path: "/mexico/baja-california/municipio-de-san-quintin/el-socorro",
    name: "El Socorro",
    place: "San Quintín, Baja California",
    summary: "Una punta tranquila y con rocas al sur de San Quintín.",
    description:
      "El Socorro es una comunidad pequeña sobre la Carretera 1, al sur de San Quintín, donde el camino pasa cerca de la costa. La punta recibe pocos surfistas y hay rocas en la zona donde se espera la ola.",
    bestConditions:
      "El swell del suroeste con viento del este-noreste deja la ola más limpia. La marea media a alta es la opción más segura.",
    access:
      "Se llega por un tramo corto de terracería desde la Carretera 1. Los servicios están en San Quintín.",
  },
  {
    path: "/mexico/baja-california-sur/el-pescadero/cerritos-point",
    name: "Cerritos",
    place: "El Pescadero, Baja California Sur",
    summary: "Playa con clases y renta de tablas, y una derecha en la punta.",
    description:
      "Cerritos está al sur de El Pescadero, cerca de Todos Santos. Con swell del noroeste, una derecha da la vuelta al cabo del extremo norte; en verano la playa recibe swell del sur. En la playa hay renta de tablas, clases y comida.",
    bestConditions:
      "El swell del noroeste favorece la punta y el del suroeste, la playa. Suele estar mejor por la mañana, con swell chico a mediano y marea media. En días festivos se llena.",
    access: "El acceso y el estacionamiento están junto a la playa, saliendo de la Carretera 19.",
  },
  {
    path: "/mexico/nayarit/sayulita/sayulita",
    name: "Sayulita",
    place: "Sayulita, Nayarit",
    summary: "La ola del pueblo: banco de arena para principiantes y picos con más roca.",
    description:
      "Sayulita es la ola del pueblo, en uno de los lugares con más surf de Nayarit. Tiene un banco de arena que se presta para principiantes y, a un lado, picos con más roca. Sirve para todos los niveles y se llena de gente.",
    bestConditions: "El swell del norte llega sobre todo de diciembre a principios de abril.",
  },
  {
    path: "/mexico/oaxaca/puerto-escondido/zicatela-puerto-escondido",
    name: "Zicatela",
    place: "Puerto Escondido, Oaxaca",
    summary: "La ola pesada de Puerto Escondido, solo para surfistas con experiencia.",
    description:
      "Zicatela es la ola pesada de Puerto Escondido, una rompiente de playa sobre arena. El swell de verano trae izquierdas y derechas grandes y tubulares. Es solo para surfistas con experiencia: la orilla rompe con fuerza y hay corrientes de retorno.",
  },
  {
    path: "/mexico/oaxaca/brisas-de-zicatela/la-punta-puerto-escondido",
    name: "La Punta Zicatela",
    place: "Puerto Escondido, Oaxaca",
    summary: "La izquierda al sur de Zicatela, por lo general más fácil que la playa principal.",
    description:
      "La Punta es sobre todo una izquierda, en el extremo sur de Zicatela. Por lo general es más fácil que la playa principal y se llena cuando funciona. Hay rocas en la zona.",
  },
];

const PAGE_BY_PATH: ReadonlyMap<string, SpanishBeachPage> = new Map(
  SPANISH_BEACH_PAGES.map((page) => [page.path, page]),
);

/** The Spanish page for an English beach path, or null when none is written. */
export function getSpanishBeachPage(englishPath: string): SpanishBeachPage | null {
  return PAGE_BY_PATH.get(englishPath) ?? null;
}

export function spanishBeachPath(englishPath: string): string {
  return `/es${englishPath}`;
}

/**
 * Adds hreflang links to a page that has a version in the other language. Both
 * versions must emit the same set, each naming itself, or Google ignores it.
 */
export function withSpanishAlternates(metadata: Metadata, englishPath: string): Metadata {
  if (!getSpanishBeachPage(englishPath)) return metadata;
  const english = `${SITE_URL}${englishPath}`;
  return {
    ...metadata,
    alternates: {
      ...metadata.alternates,
      languages: {
        en: english,
        es: `${SITE_URL}${spanishBeachPath(englishPath)}`,
        "x-default": english,
      },
    },
  };
}

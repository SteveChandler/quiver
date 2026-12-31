import type { CoastLandmarks } from "@/lib/data/city-coast-pages";

type Point = [x: number, y: number];
type Vertex = [along: number, inland: number, elevation: number];
type RGB = [number, number, number];

export interface Face {
  points: Point[];
  color: string;
}

interface LayerFace extends Face {
  depth: number;
  pier: boolean;
}

export const COAST_WAVE_CAP = 125;
export const COAST_LOOP_SECONDS = 11;
const VIEW_INLAND = 0.385;
const STEP = 46;
const SEA_ROWS = 30;
const TAU = 2 * Math.PI;
const perspective = (inland: number): number => 1 / (1 + 2.2 * inland);
const clamp = (value: number): number => Math.min(1, Math.max(0, value));
const fraction = (value: number): number => value - Math.floor(value);

export function coastNoise(a: number, b: number): number {
  return fraction(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
}

function smooth(value: number, min: number, max: number): number {
  const t = clamp((value - min) / (max - min));
  return t * t * (3 - 2 * t);
}

export function coastFrame(phone: boolean): { width: number; height: number; top: number } {
  return phone ? { width: 390, height: 960, top: 0 } : { width: 1280, height: 400, top: 175 };
}

function breakX(index: number): number {
  return (90 + index * 157 - 640) / perspective(VIEW_INLAND);
}

export function coastLabelPosition(index: number, phone: boolean, pier?: number): Point {
  return phone ? [16, 70 + (breakX(index) - breakX(0)) * 0.4 + (index === pier ? 16 : 4)]
    : [640 + breakX(index) * perspective(VIEW_INLAND), 500];
}

function project([x, inland, z]: Vertex, phone: boolean, pier = false): Point {
  if (phone) {
    return [42 + inland * 400 - (pier ? 0 : z * 0.26), 70 + (x - breakX(0)) * 0.4 - z * (pier ? 0.2 : inland < 0.5 ? 0.06 : 0.42)];
  }
  const scale = perspective(inland);
  return [640 + x * scale, 110 + (500 - z) * scale];
}

export function scaleCoastWaves(heights: readonly (number | null)[]): number[] {
  const reference = Math.max(5.5, ...heights.map((height) => height ?? 0));
  return heights.map((height) => COAST_WAVE_CAP * Math.pow(clamp((height ?? 0) / reference), 1.25));
}

function waveHeight(x: number, peaks: readonly number[]): number {
  const index = (x - breakX(0)) / (breakX(1) - breakX(0));
  const left = Math.floor(index);
  const offset = index - left;
  const weight = smooth(offset, 0, 1);
  const height = (peaks[left] ?? 0) * (1 - weight) + (peaks[left + 1] ?? 0) * weight;
  return height * (0.34 + 0.66 * Math.pow(Math.cos(Math.min(offset, 1 - offset) * Math.PI), 0.75));
}

function light([a, b, c]: readonly Vertex[]): number {
  const ux = b[0] - a[0], uy = (b[1] - a[1]) * 1400, uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = (c[1] - a[1]) * 1400, vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const length = (nz < 0 ? -1 : 1) * (Math.hypot(nx, ny, nz) || 1);
  return Math.max(0, (-0.62 * nx - 0.38 * ny + 0.68 * nz) / length);
}

function hex(value: string): RGB {
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function shade(color: RGB, factor: number): string {
  return `rgb(${color.map((value) => Math.min(255, Math.round(value * factor))).join(",")})`;
}

function blend(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function inFrame(points: Point[], phone: boolean): boolean {
  const { width, height, top } = coastFrame(phone);
  return !points.every(([x]) => x < -4) && !points.every(([x]) => x > width + 4)
    && !points.every(([, y]) => y < top - 4) && !points.every(([, y]) => y > top + height + 4);
}

function triangles<T>(a: T, b: T, c: T, d: T, row: number): [T, T, T][] {
  return row % 2 ? [[a, b, d], [a, d, c]] : [[a, b, c], [b, d, c]];
}

const LAND_ROWS = [0.475, 0.51, 0.56, 0.62, 0.67, 0.71, 0.77, 0.84, 0.92, 1.02, 1.2, 1.45];

export function buildCoastLand(phone: boolean, landmarks: CoastLandmarks): { land: Face[]; pier: Face[] } {
  const faces: LayerFace[] = [];
  const key = (x: number, inland: number): number => phone ? x : -inland * 10000;
  const pierSites = "piers" in landmarks ? landmarks.piers : [{ at: landmarks.pier, style: "red-roof" as const }];
  const piers = pierSites.map(({ at }) => breakX(at));
  const hotel = "piers" in landmarks && landmarks.hotel !== undefined ? breakX(landmarks.hotel) : null;
  const bluff = "piers" in landmarks
    ? (x: number): number => Math.max(0, ...landmarks.bluffs.map(({ start, end, height }) =>
      height * clamp((x - breakX(start)) / 130) * clamp((breakX(end) - x) / 130)))
    : (x: number): number => clamp((x - breakX(landmarks.bluffs[0])) / 140)
      * clamp((breakX(landmarks.bluffs[1]) - x) / 160);
  const face = (vertices: Vertex[], color: string, depth: number, pier = false): void => {
    const points = vertices.map((vertex) => project(vertex, phone, pier));
    if (!inFrame(points, phone)) return;
    const factor = 0.52 + 0.62 * light(vertices) + (coastNoise(vertices[0][0], vertices[0][1] * 99) - 0.5) * 0.07;
    faces.push({ points, color: shade(hex(color), factor), depth, pier });
  };

  const landPoint = (column: number, row: number): Vertex => {
    const noise = coastNoise(column, row + 13);
    const x = -3100 + column * STEP + (row % 2 === 0 ? STEP / 2 : 0) + (noise - 0.5) * 17;
    const inland = LAND_ROWS[row] + (row < 3 ? (coastNoise(column, 5) - 0.5) * 0.022 : 0);
    if (row === 0) return [x, inland, noise * 4];
    if (row < 5) return [x, inland, row * 4 + noise * 5];
    if (row < 10) return [x, inland, 20 + bluff(x) * (58 + noise * 18) + noise * 4];
    return [x, inland, row === 10 ? 60 + noise * 110 : 20];
  };

  for (let column = 0; column < 135; column++) {
    for (let row = 0; row < LAND_ROWS.length - 1; row++) {
      const a = landPoint(column, row), b = landPoint(column + 1, row);
      const c = landPoint(column, row + 1), d = landPoint(column + 1, row + 1);
      triangles(a, b, c, d, row + 13).forEach((vertices, index) => {
        const x = vertices.reduce((sum, vertex) => sum + vertex[0], 0) / 3;
        const color = row === 0 ? "B8A27C" : row < 4 ? "E9C88F" : row === 4
          ? bluff(x) < 0.2 ? "E0BD85" : "D08B52"
          : row < 9 ? coastNoise(column * 2 + index, row + 53) > 0.45 ? "7F8B5C" : "97965F" : "3B4668";
        face(vertices, color, key(x, (LAND_ROWS[row] + LAND_ROWS[row + 1]) / 2));
      });
    }
  }

  const box = (x: number, v: number, width: number, length: number, z: number, height: number,
    side: string, roof: string, depth = key(x + width / 2, v), pier = false): void => {
    const a: Vertex = [x, v, z], b: Vertex = [x + width, v, z];
    const c: Vertex = [x + width, v + length, z], d: Vertex = [x, v + length, z];
    const top = ([x, v]: Vertex): Vertex => [x, v, z + height];
    face([d, a, top(a), top(d)], side, depth + 0.1, pier);
    face([c, b, top(b), top(c)], side, depth + 0.1, pier);
    face([a, b, top(b), top(a)], side, depth + 0.2, pier);
    face([top(a), top(b), top(c), top(d)], roof, depth + 0.3, pier);
  };

  pierSites.forEach(({ style }, index) => {
    const pier = piers[index];
    const hasRedRoof = style === "red-roof";
    const hasCottages = style === "cottages";
    const material = style === "concrete"
      ? { deck: "8E9298", top: "B4B7B8", legs: "777B80" }
      : hasCottages ? { deck: "B8925F", top: "D9B47E", legs: "8D6A42" }
        : { deck: "C9783C", top: "F78E42", legs: "8D5A36" };
    const halfWidth = hasRedRoof ? 24 : 21;
    const deckZ = hasRedRoof ? 108 : 100;
    const thickness = hasRedRoof ? 9 : 8;
    for (let v = 0.7; v > (hasRedRoof ? 0.2 : 0.24); v -= 0.05) {
      for (const offset of hasRedRoof ? [-17, 13] : [-15, 11]) {
        box(pier + offset, v, 5, 0.004, -4, deckZ + 4, material.legs, material.legs,
          phone ? pier - 20 : key(pier, v) + 260, true);
      }
      box(pier - halfWidth, v - 0.05, halfWidth * 2, 0.05, deckZ, thickness, material.deck, material.top,
        phone ? pier + 40 - v : key(pier, v - 0.05) + 100, true);
      if (hasCottages && v > 0.36) {
        for (const offset of [-20, 8]) {
          box(pier + offset, v - 0.036, 13, 0.028, 108, 17, "FFF6E3", "6F8FA0",
            phone ? pier + 45 - v : key(pier, v - 0.05) + 130, true);
        }
      }
    }
    const end = hasRedRoof ? 0.155 : 0.19;
    const endWidth = hasRedRoof ? 88 : 68;
    const depth = phone ? pier + 50 : key(pier, end) + 10;
    box(pier - endWidth / 2, end, endWidth, 0.05, deckZ, thickness, material.deck, material.top, depth, true);
    if (!hasRedRoof) return;

    box(pier - 32, end + 0.008, 64, 0.032, 117, 33, "FFF1D8", "E7D5B5", depth + 20, true);
    const ridge: Vertex = [pier, end + 0.024, 190];
    const roof: Vertex[] = [[pier - 32, end + 0.008, 150], [pier + 32, end + 0.008, 150],
      [pier + 32, end + 0.04, 150], [pier - 32, end + 0.04, 150]];
    roof.forEach((vertex, index) => face([vertex, roof[(index + 1) % 4], ridge],
      ["D9533F", "C04433", "A93A2C", "D9533F"][index], depth + 21 - index * 0.1, true));
  });

  const buildings = ["F0DFC0", "D9A877", "C8CBB8", "E8B07A"];
  if ("piers" in landmarks) {
    const start = breakX(landmarks.town.start);
    const end = breakX(landmarks.town.end);
    for (let n = 0; start + n * 31 <= end; n++) {
      const x = start + n * 31 + coastNoise(n, 3) * 18;
      if (x > end || (bluff(x) > 0.7 && x > breakX(5))) continue;
      box(x, 0.82 + coastNoise(n, 4) * 0.13, 30 + coastNoise(n, 6) * 20, 0.03,
        20 + Math.min(60, bluff(x) * 60), 22 + coastNoise(n, 7) * 30, buildings[n % 4], "F6EBD6");
    }
  } else {
    for (let n = 0; n < 34; n++) {
      const x = breakX(landmarks.town) + n * 47 + coastNoise(n, 3) * 20;
      const near = clamp(1 - Math.abs(x - breakX(landmarks.pier + 0.5)) / 500);
      box(x, 0.82 + coastNoise(n, 4) * 0.13, 34 + coastNoise(n, 6) * 22, 0.03, 20,
        24 + coastNoise(n, 7) * 34 + near * 60 * coastNoise(n, 8), buildings[n % 4], "F6EBD6");
    }
  }

  if (hotel !== null) {
    const v = 0.77;
    const depth = key(hotel, v) + 3;
    box(hotel - 95, v, 190, 0.03, 20, 44, "FFF8EA", "B5412F", depth);
    for (const [offset, width, height] of [[-88, 30, 62], [-14, 46, 84], [62, 26, 58]]) {
      const x = hotel + offset;
      box(x, v - 0.004, width, 0.03, 20, height, "FFF8EA", "B5412F", depth + 1);
      face([[x - 4, v - 0.006, 20 + height], [x + width + 4, v - 0.006, 20 + height],
        [x + width / 2, v + 0.01, 20 + height + width * 1.15]], "C04433", depth + 2);
    }
  }
  for (let n = 0; n < 30; n++) {
    const x = breakX(-0.6) + n * 92 + coastNoise(n, 11) * 50;
    if (piers.some((pier) => Math.abs(x - pier) < 60) || (hotel !== null && Math.abs(x - hotel) < 110)) continue;
    const v = 0.735, ground = 20 + bluff(x) * 66, top = ground + 70 + coastNoise(n, 12) * 34;
    const depth = key(x, v) + 0.5;
    if (!phone) face([[x - 2.5, v, ground], [x + 2.5, v, ground], [x + 1, v, top]], "6B4A30", depth);
    for (let m = 0; m < 7; m++) {
      const angle = m / 7 * TAU + coastNoise(n, m);
      const reach = Math.cos(angle) * 30;
      const spread = Math.sin(angle);
      face(phone
        ? [[x, v + 0.02, top], [x + reach, v + 0.02 + spread * 0.03, top],
          [x + Math.cos(angle + 0.45) * 18, v + 0.02 + Math.sin(angle + 0.45) * 0.018, top]]
        : [[x, v, top + 5], [x + reach * 0.55, v - 0.001, top + 7 + spread * 9],
          [x + reach, v, top - 13 + spread * 9]],
      m % 2 ? "3F7A52" : "2F6144", depth + 1 + m);
    }
  }

  faces.sort((a, b) => a.depth - b.depth);
  return { land: faces.filter((face) => !face.pier), pier: faces.filter((face) => face.pier) };
}

function phase(x: number, time: number, crest: number): number {
  return fraction(time / COAST_LOOP_SECONDS + crest / 2 + 0.055 * Math.sin(x * 0.0023) + 0.035 * Math.sin(x * 0.0061 + 1));
}

export function coastSurface(x: number, inland: number, time: number, peak: number): [number, number] {
  const angle = time / COAST_LOOP_SECONDS * TAU;
  let elevation = 5 * Math.sin(x * 0.011 + angle + inland * 30) + 4 * Math.sin(x * 0.019 - angle + inland * 55);
  let foam = 0;
  for (let crest = 0; crest < 2; crest++) {
    const p = phase(x, time, crest);
    const growth = smooth(p, 0.4, 0.8);
    const fade = smooth(p, 0.05, 0.3) * (1 - smooth(p, 0.84, 1));
    const distance = inland - (0.04 + 0.43 * p);
    const width = distance > 0 ? 0.022 : 0.05 - 0.014 * growth;
    elevation += peak * (0.2 + 0.8 * growth) * fade * Math.exp(-((distance / width) ** 2));
    foam = Math.max(foam, clamp(peak / 24) * smooth(p, 0.56, 0.72) * (1 - smooth(p, 0.93, 1))
      * smooth(distance, -0.024 - 0.012 * smooth(p, 0.7, 0.9), -0.012) * (1 - smooth(distance, 0.035, 0.075)));
  }
  return [Math.max(-6, elevation), foam];
}

function shoreline(x: number, time: number): number {
  let edge = 0.488 + 0.006 * Math.sin(x * 0.013);
  for (let crest = 0; crest < 2; crest++) {
    edge += 0.034 * Math.max(0, Math.cos(TAU * (phase(x, time, crest) - 0.98))) ** 3;
  }
  return edge;
}

const DEEP = hex("1C4A66"), CREST = hex("39989F"), FOAM = hex("FFFAEE");

interface SeaPoint {
  vertex: Vertex;
  point: Point;
  foam: number;
}

export function buildCoastSea(phone: boolean, heights: readonly (number | null)[]): (time: number) => Face[] {
  const start = phone ? breakX(0) - 260 : -1480;
  const columns = Math.ceil((phone ? breakX(7) - breakX(0) + 560 : 2960) / STEP);
  const peaks = scaleCoastWaves(heights);
  const mesh = Array.from({ length: columns + 1 }, (_, column) => {
    const x = start + column * STEP;
    return Array.from({ length: SEA_ROWS + 1 }, (_, row) => {
      const along = x + (row % 2 ? STEP / 2 : 0) + (coastNoise(column, row) - 0.5) * 14;
      return { along, peak: waveHeight(along, peaks), depth: (row / SEA_ROWS) ** 0.8 };
    });
  });

  return (time: number): Face[] => {
    const grid = mesh.map((column, index) => {
      const edge = shoreline(start + index * STEP, time);
      return column.map(({ along, peak, depth }): SeaPoint => {
        const v = -0.13 + (edge + 0.13) * depth;
        const [elevation, foam] = coastSurface(along, v, time, peak);
        const vertex: Vertex = [along, v, elevation * (1 - smooth(v, edge - 0.03, edge))];
        return { vertex, point: project(vertex, phone), foam: Math.max(foam, 0.95 * smooth(v, edge - 0.02, edge - 0.006)) };
      });
    });
    const faces: Face[] = [];

    const cell = (i: number, j: number): void => {
      const a = grid[i][j], b = grid[i + 1][j], c = grid[i][j + 1], d = grid[i + 1][j + 1];
      triangles(a, b, c, d, j).forEach((triangle, index) => {
        const points = triangle.map(({ point }) => point);
        if (!inFrame(points, phone)) return;
        const vertices = triangle.map(({ vertex }) => vertex);
        const lit = light(vertices);
        const foam = triangle.reduce((sum, p) => sum + p.foam, 0) / 3;
        const v = vertices.reduce((sum, p) => sum + p[1], 0) / 3;
        const z = vertices.reduce((sum, p) => sum + p[2], 0) / 3;
        const tint = clamp(smooth(v, 0.05, 0.5) * 0.62 + Math.max(0, z) / 150);
        const grain = (coastNoise((i * SEA_ROWS + j) * 2 + index, 9) - 0.5) * 0.09;
        const illumination = (phone ? 0.74 + 0.36 * lit : 0.52 + 0.62 * lit) * (1 - foam) + (0.9 + 0.13 * lit) * foam;
        faces.push({ points, color: shade(blend(blend(DEEP, CREST, tint), FOAM, foam), illumination + grain * (1 - foam * 0.6)) });
      });
    };
    if (phone) {
      for (let i = 0; i < columns; i++) for (let j = 0; j < SEA_ROWS; j++) cell(i, j);
    } else {
      for (let j = SEA_ROWS - 1; j >= 0; j--) for (let i = 0; i < columns; i++) cell(i, j);
    }
    return faces;
  };
}

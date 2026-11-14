// Terrain generated from the seed: untouched cells are never stored.
import { BOTTOM, LAYERS, R0, SEA, type V3, center, dot, norm } from "./grid";

export const AIR = 0, LIGHT_REGOLITH = 1, DARK_REGOLITH = 2, ROCK = 3, ICE = 4;
export const BLOCK_NAMES = ["Air", "Light regolith", "Dark regolith", "Rock", "Ice"];
export const BLOCK_COLORS: V3[] = [[0, 0, 0], [0.62, 0.61, 0.59], [0.3, 0.29, 0.28], [0.45, 0.43, 0.41], [0.78, 0.86, 0.95]];

const SOUTH: V3 = [0, 0, -1];
const X: V3 = [1, 0, 0], Y: V3 = [0, 1, 0];

// A point on the surface `dist` metres from the south pole, at azimuth `az` (0 points to +x).
export function fromSouthPole(az: number, dist: number): V3 {
  const a = dist / R0, s = Math.sin(a), c = Math.cos(a);
  return norm([SOUTH[0] * c + (Math.cos(az) * X[0] + Math.sin(az) * Y[0]) * s, SOUTH[1] * c + (Math.cos(az) * X[1] + Math.sin(az) * Y[1]) * s, SOUTH[2] * c + (Math.cos(az) * X[2] + Math.sin(az) * Y[2]) * s]);
}

export const CRATER_RADIUS = 75;
// Test variants of the peak of eternal light, to compare proportions.
export const PEAK_VARIANTS = [
  { name: "Steep peak: 62 m high, slopes up to 65°", height: 62, width: 24, dist: 85 },
  { name: "Lunar slopes: 45 m high, slopes up to 35°", height: 45, width: 55, dist: 105 },
  { name: "Broad massif: 35 m high, slopes up to 20°", height: 35, width: 80, dist: 125 },
];
export let peakVariant = 0;
export let PEAK = fromSouthPole(0, PEAK_VARIANTS[0].dist);
export const SHIP = fromSouthPole(0.35, 28);
export const DARK_PATCH = fromSouthPole(2.1, 170);

function hash(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841) ^ Math.imul(z | 0, 0xcb1ab31f) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * (3 - 2 * t);
// Value noise in [-1, 1].
function noise(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash(xi + dx, yi + dy, zi + dz, seed);
  return 2 * l(
    l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  ) - 1;
}

const smooth = (a: number, b: number, x: number) => fade(Math.min(1, Math.max(0, (x - a) / (b - a))));
const arc = (p: V3, q: V3) => R0 * Math.acos(Math.min(1, Math.max(-1, dot(p, q))));

const OCTAVES: [number, number][] = [[420, 16], [160, 7], [64, 3], [26, 1.3], [11, 0.5]];
const CRATER_CELL = 140;

function craters(q: V3): number {
  let h = 0;
  const gx = Math.floor(q[0] / CRATER_CELL), gy = Math.floor(q[1] / CRATER_CELL), gz = Math.floor(q[2] / CRATER_CELL);
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dz = -1; dz <= 1; dz++) {
        const x = gx + dx, y = gy + dy, z = gz + dz;
        if (hash(x, y, z, 77) > 0.3) continue;
        const c = norm([(x + hash(x, y, z, 1)) * CRATER_CELL, (y + hash(x, y, z, 2)) * CRATER_CELL, (z + hash(x, y, z, 3)) * CRATER_CELL]);
        const r = 8 + 45 * hash(x, y, z, 4) ** 2;
        const d = Math.hypot(q[0] - c[0] * R0, q[1] - c[1] * R0, q[2] - c[2] * R0) / r;
        if (d > 2.2) continue;
        h += d < 1 ? 0.25 * r * (d * d - 1) + 0.06 * r : 0.06 * r * Math.exp(-(((d - 1) / 0.3) ** 2));
      }
  return h;
}

function rawHeight(p: V3): number {
  const q: V3 = [p[0] * R0, p[1] * R0, p[2] * R0];
  const dPole = arc(p, SOUTH);
  const wild = smooth(150, 450, dPole); // calmer ground near the start
  let h = 0;
  for (const [len, amp] of OCTAVES) h += amp * (len > 50 ? 0.3 + 0.7 * wild : 1) * noise(q[0] / len, q[1] / len, q[2] / len, len);
  h += wild * craters(q);
  // The start crater: floor in permanent shadow, a peak on its rim in constant sunlight.
  const x = dPole / CRATER_RADIUS;
  h += x < 1 ? -30 + 36 * smooth(0.55, 1, x) : 6 * Math.exp(-(((x - 1) / 0.4) ** 2));
  const pv = PEAK_VARIANTS[peakVariant];
  h += pv.height * Math.exp(-((arc(p, PEAK) / pv.width) ** 2));
  return h;
}

let SHIP_FLOOR = Math.floor(rawHeight(SHIP));
// Surface height above sea level, in metres, for a unit direction.
export function height(p: V3): number {
  const h = rawHeight(p);
  const flat = 1 - smooth(5, 9, arc(p, SHIP)); // flat landing spot for the ship
  return flat > 0 ? h + (SHIP_FLOOR + 0.5 - h) * flat : h;
}

export interface Column {
  s: number; // first air layer
  rego: number; // regolith depth in layers
  dark: boolean;
  iceTop: boolean;
  iceBelow: boolean;
}

export function columnAt(p: V3): Column {
  const q: V3 = [p[0] * R0, p[1] * R0, p[2] * R0];
  const s = Math.min(LAYERS - 5, Math.max(5, SEA + Math.floor(height(p))));
  const mare = noise(q[0] / 500, q[1] / 500, q[2] / 500, 9) + 0.9 * Math.exp(-((arc(p, DARK_PATCH) / 55) ** 2));
  const inCrater = arc(p, SOUTH) / CRATER_RADIUS;
  return {
    s,
    rego: 2 + Math.floor(2 * (noise(q[0] / 30, q[1] / 30, q[2] / 30, 5) + 1)),
    dark: mare > 0.5,
    iceTop: inCrater < 0.8 && arc(p, SHIP) > 10 && noise(q[0] / 9, q[1] / 9, q[2] / 9, 3) > 0.1,
    iceBelow: inCrater < 0.7,
  };
}

const cache = new Map<number, Column>();
export function column(col: number): Column {
  let c = cache.get(col);
  if (!c) {
    if (cache.size > 300000) cache.clear();
    c = columnAt(center(col));
    cache.set(col, c);
  }
  return c;
}

export function terrainBlock(c: Column, l: number): number {
  if (l >= c.s) return AIR;
  const d = c.s - 1 - l;
  if (c.iceTop && d === 0) return ICE;
  if (c.iceBelow && d >= 1 && d <= 2) return ICE;
  if (d < c.rego) return c.dark ? DARK_REGOLITH : LIGHT_REGOLITH;
  return ROCK;
}

export const radiusOf = (layer: number) => BOTTOM + layer;

export function setPeakVariant(v: number) {
  peakVariant = v;
  PEAK = fromSouthPole(0, PEAK_VARIANTS[v].dist);
  cache.clear();
  SHIP_FLOOR = Math.floor(rawHeight(SHIP));
}

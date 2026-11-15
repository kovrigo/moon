// Terrain generated from the seed: untouched cells are never stored.
import { BOTTOM, LAYERS, R0, SEA, type V3, center, cross, dot, neighbors, norm } from "./grid";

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
// The peak of eternal light: 45 m high, slopes up to 35°, as steep as real lunar slopes get.
export const PEAK = fromSouthPole(0, 105);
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
  h += 45 * Math.exp(-((arc(p, PEAK) / 55) ** 2));
  return h;
}

const SHIP_FLOOR = Math.floor(rawHeight(SHIP));
// Surface height above sea level, in metres, for a unit direction.
export function height(p: V3): number {
  const h = rawHeight(p);
  const flat = 1 - smooth(5, 9, arc(p, SHIP)); // flat landing spot for the ship
  return flat > 0 ? h + (SHIP_FLOOR + 0.5 - h) * flat : h;
}

// Natural ground is a smooth surface, not stacked blocks. Each column's surface is a fan of six
// (five round a pentagon) flat triangles from the column centre to its corners. Neighbours share
// the corner heights, so the surface has no steps. Only mined or placed cells show hexagon sides.
export interface Column {
  s: number; // first layer with no ground at all
  sc: number; // first layer above the surface at the centre: depth for block kinds counts from here
  rego: number; // regolith depth in layers
  dark: boolean;
  iceTop: boolean;
  iceBelow: boolean;
  fan: Float64Array; // surface height in layers: centre, then each corner
  dirs: Float64Array; // centre, then corner directions, 3 numbers each
}

// Surface height in layers (fractional) for a unit direction.
export const surfaceHeight = (p: V3) => SEA + height(p);

const mareAt = (p: V3, q: V3) => noise(q[0] / 500, q[1] / 500, q[2] / 500, 9) + 0.9 * Math.exp(-((arc(p, DARK_PATCH) / 55) ** 2));
const iceAt = (q: V3) => noise(q[0] / 9, q[1] / 9, q[2] / 9, 3);
const iceGround = (p: V3) => arc(p, SOUTH) / CRATER_RADIUS < 0.8 && arc(p, SHIP) > 10;

export function columnAt(p: V3): Omit<Column, "fan" | "dirs" | "s" | "sc"> & { h: number } {
  const q: V3 = [p[0] * R0, p[1] * R0, p[2] * R0];
  return {
    h: surfaceHeight(p),
    rego: 2 + Math.floor(2 * (noise(q[0] / 30, q[1] / 30, q[2] / 30, 5) + 1)),
    dark: mareAt(p, q) > 0.5,
    iceTop: iceGround(p) && iceAt(q) > 0.1,
    iceBelow: arc(p, SOUTH) / CRATER_RADIUS < 0.7,
  };
}

// The colour of untouched ground at a point. It follows the same maps as the blocks but blends
// smoothly between them, so dark plains and ice show as soft patches, not as hexagons.
// `fine` false leaves out the small ice patches and uses their average: distant ground shows
// only large forms.
export function groundColor(p: V3, fine = true): V3 {
  const q: V3 = [p[0] * R0, p[1] * R0, p[2] * R0];
  const k = smooth(0.35, 0.65, mareAt(p, q));
  const L = BLOCK_COLORS[LIGHT_REGOLITH], D = BLOCK_COLORS[DARK_REGOLITH], I = BLOCK_COLORS[ICE];
  const c: V3 = [L[0] + (D[0] - L[0]) * k, L[1] + (D[1] - L[1]) * k, L[2] + (D[2] - L[2]) * k];
  const inCrater = arc(p, SOUTH) / CRATER_RADIUS;
  const where = (1 - smooth(0.72, 0.8, inCrater)) * smooth(10, 12, arc(p, SHIP));
  const ice = where * (fine ? smooth(0.02, 0.18, iceAt(q)) : 0.4);
  return [c[0] + (I[0] - c[0]) * ice, c[1] + (I[1] - c[1]) * ice, c[2] + (I[2] - c[2]) * ice];
}

// Corner heights, shared by the three columns that meet there, so they match exactly.
const cornerCache = new Map<string, number>();
function cornerHeight(a: number, b: number, c: number, p: V3): number {
  const k = a < b ? (b < c ? `${a},${b},${c}` : a < c ? `${a},${c},${b}` : `${c},${a},${b}`) : a < c ? `${b},${a},${c}` : b < c ? `${b},${c},${a}` : `${c},${b},${a}`;
  let h = cornerCache.get(k);
  if (h === undefined) {
    if (cornerCache.size > 400000) cornerCache.clear();
    h = surfaceHeight(p);
    cornerCache.set(k, h);
  }
  return h;
}

const cache = new Map<number, Column>();
export function column(col: number): Column {
  let c = cache.get(col);
  if (!c) {
    if (cache.size > 150000) cache.clear();
    const ctr = center(col);
    const base = columnAt(ctr);
    const nb = neighbors(col);
    const n = nb.length;
    const fan = new Float64Array(n + 1), dirs = new Float64Array(3 * (n + 1));
    fan[0] = base.h;
    dirs.set(ctr, 0);
    let max = base.h;
    for (let m = 0; m < n; m++) {
      const a = center(nb[m]), b = center(nb[(m + 1) % n]);
      const k = norm([ctr[0] + a[0] + b[0], ctr[1] + a[1] + b[1], ctr[2] + a[2] + b[2]]);
      dirs.set(k, 3 * (m + 1));
      fan[m + 1] = cornerHeight(col, nb[m], nb[(m + 1) % n], k);
      max = Math.max(max, fan[m + 1]);
    }
    const clampL = (l: number) => Math.min(LAYERS - 5, Math.max(5, l));
    const { h: _, ...rest } = base;
    c = { ...rest, s: clampL(Math.floor(max) + 1), sc: clampL(Math.floor(base.h) + 1), fan, dirs };
    cache.set(col, c);
  }
  return c;
}

// Where a direction falls in a column's fan: triangle m (centre, corner m, corner m+1) and its
// barycentric weights. Points just outside the hexagon extend the nearest triangle.
export function fanSpot(c: Column, p: V3): { m: number; w0: number; w1: number; w2: number } {
  const d = c.dirs, n = c.fan.length - 1;
  const cx = d[0], cy = d[1], cz = d[2];
  // A plane basis at the centre.
  const k0: V3 = [d[3] - cx, d[4] - cy, d[5] - cz];
  const e1 = norm(k0), e2 = cross([cx, cy, cz], e1);
  const px = (p[0] - cx) * e1[0] + (p[1] - cy) * e1[1] + (p[2] - cz) * e1[2];
  const py = (p[0] - cx) * e2[0] + (p[1] - cy) * e2[1] + (p[2] - cz) * e2[2];
  let best = { m: 0, w0: 1, w1: 0, w2: 0 }, bestMin = -Infinity;
  for (let m = 0; m < n; m++) {
    const i = 3 * (m + 1), j = 3 * (((m + 1) % n) + 1);
    const ax = (d[i] - cx) * e1[0] + (d[i + 1] - cy) * e1[1] + (d[i + 2] - cz) * e1[2];
    const ay = (d[i] - cx) * e2[0] + (d[i + 1] - cy) * e2[1] + (d[i + 2] - cz) * e2[2];
    const bx = (d[j] - cx) * e1[0] + (d[j + 1] - cy) * e1[1] + (d[j + 2] - cz) * e1[2];
    const by = (d[j] - cx) * e2[0] + (d[j + 1] - cy) * e2[1] + (d[j + 2] - cz) * e2[2];
    const det = ax * by - ay * bx;
    const w1 = (px * by - py * bx) / det, w2 = (ax * py - ay * px) / det, w0 = 1 - w1 - w2;
    const mn = Math.min(w0, w1, w2);
    if (mn > bestMin) { bestMin = mn; best = { m, w0, w1, w2 }; }
    if (mn >= 0) break;
  }
  return best;
}

// Natural surface height (layers) at a direction inside the column.
export function surfaceIn(c: Column, p: V3): number {
  const { m, w0, w1, w2 } = fanSpot(c, p);
  const n = c.fan.length - 1;
  return w0 * c.fan[0] + w1 * c.fan[m + 1] + w2 * c.fan[((m + 1) % n) + 1];
}

// Steepness of the natural surface at a direction: rise per metre, and the downhill direction.
export function slopeIn(c: Column, p: V3): { grade: number; down: V3 } {
  const { m } = fanSpot(c, p);
  const n = c.fan.length - 1, d = c.dirs;
  const P = (i: number): V3 => [d[3 * i] * R0, d[3 * i + 1] * R0, d[3 * i + 2] * R0];
  const A = P(0), B = P(m + 1), C = P(((m + 1) % n) + 1);
  const ha = c.fan[0], hb = c.fan[m + 1], hc = c.fan[((m + 1) % n) + 1];
  // Gradient of the height over the triangle's plane.
  const u: V3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v: V3 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
  const nrm = cross(u, v);
  const nn = dot(nrm, nrm);
  const du = hb - ha, dv = hc - ha;
  // g = (du * (v x n) + dv * (n x u)) / |n|^2
  const vn = cross(v, nrm), nu = cross(nrm, u);
  const g: V3 = [(du * vn[0] + dv * nu[0]) / nn, (du * vn[1] + dv * nu[1]) / nn, (du * vn[2] + dv * nu[2]) / nn];
  const grade = Math.hypot(g[0], g[1], g[2]);
  return { grade, down: grade > 1e-9 ? [-g[0] / grade, -g[1] / grade, -g[2] / grade] : [0, 0, 0] };
}

export function terrainBlock(c: Column, l: number): number {
  if (l >= c.s) return AIR;
  const d = Math.max(0, c.sc - 1 - l);
  if (c.iceTop && d === 0) return ICE;
  if (c.iceBelow && d >= 1 && d <= 2) return ICE;
  if (d < c.rego) return c.dark ? DARK_REGOLITH : LIGHT_REGOLITH;
  return ROCK;
}

export const radiusOf = (layer: number) => BOTTOM + layer;

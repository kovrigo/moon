// Hex grid on a sphere: the dual of a subdivided icosahedron.
// Every cell centre is a lattice point (i, j, k) on one of the 20 faces, i + j + k = N.
// The 12 icosahedron corners are the pentagons. The grid is turned so that every
// pentagon is at least 14.5° from both poles and the equator.

export type V3 = [number, number, number];

export const N = 2684; // subdivisions per icosahedron edge: 10·N² + 2 ≈ 72 million columns
export const R0 = 2230; // sea-level radius in cells (1 cell ≈ 1 m)
export const LAYERS = 400; // 200 below sea level, 200 above
export const SEA = 200; // layer index of the first cell above sea level
export const BOTTOM = R0 - SEA; // radius of the floor of layer 0

const NP = N + 1;
const NP2 = NP * NP;

// Pole axis in the icosahedron's own frame, found by maximising the smallest
// distance of any corner from the poles and the equator (14.545°).
const AXIS: V3 = [0.9554225497466956, 0, -0.29524185244560835];

export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

// World frame: +z is the north pole.
const e3 = norm(AXIS);
const e1 = norm(cross([0, 1, 0], e3));
const e2 = cross(e3, e1);

const PHI = (1 + Math.sqrt(5)) / 2;
const raw: V3[] = [];
for (const a of [-1, 1]) for (const b of [-PHI, PHI]) raw.push([0, a, b], [a, b, 0], [b, 0, a]);
export const VERTS: V3[] = raw.map((v) => {
  const u = norm(v);
  return [dot(u, e1), dot(u, e2), dot(u, e3)];
});

// Faces: vertex triples, counter-clockwise seen from outside.
export const FACES: [number, number, number][] = [];
{
  const edgeDot = 1 / Math.sqrt(5);
  const near = (a: number, b: number) => Math.abs(dot(VERTS[a], VERTS[b]) - edgeDot) < 1e-6;
  for (let a = 0; a < 12; a++)
    for (let b = a + 1; b < 12; b++)
      for (let c = b + 1; c < 12; c++)
        if (near(a, b) && near(b, c) && near(a, c)) {
          const A = VERTS[a], B = VERTS[b], C = VERTS[c];
          const n = cross([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]]);
          FACES.push(dot(n, A) > 0 ? [a, b, c] : [a, c, b]);
        }
}
export const FACE_CENTRES: V3[] = FACES.map(([a, b, c]) =>
  norm([VERTS[a][0] + VERTS[b][0] + VERTS[c][0], VERTS[a][1] + VERTS[b][1] + VERTS[c][1], VERTS[a][2] + VERTS[b][2] + VERTS[c][2]]),
);
const VERTEX_FACES: number[][] = VERTS.map((_, v) => FACES.map((f, i) => (f.includes(v) ? i : -1)).filter((i) => i >= 0));

// Cell centres use sine weights instead of plain barycentric ones: cell areas then
// vary by 18% across a face instead of 96%, and edges match exactly between faces.
const OMEGA = Math.acos(1 / Math.sqrt(5));
const SIN = new Float64Array(NP);
for (let t = 0; t <= N; t++) SIN[t] = Math.sin((t * OMEGA) / N);

export const colId = (f: number, i: number, j: number) => f * NP2 + i * NP + j;
export function decode(col: number): [number, number, number, number] {
  const f = Math.floor(col / NP2);
  const r = col - f * NP2;
  const i = Math.floor(r / NP);
  const j = r - i * NP;
  return [f, i, j, N - i - j];
}

export function lattice(f: number, i: number, j: number, k: number): V3 {
  const [a, b, c] = FACES[f];
  const A = VERTS[a], B = VERTS[b], C = VERTS[c];
  const wa = SIN[i], wb = SIN[j], wc = SIN[k];
  return norm([wa * A[0] + wb * B[0] + wc * C[0], wa * A[1] + wb * B[1] + wc * C[1], wa * A[2] + wb * B[2] + wc * C[2]]);
}

export function center(col: number): V3 {
  const [f, i, j, k] = decode(col);
  return lattice(f, i, j, k);
}

// A lattice point on an edge or corner belongs to the lowest-numbered face holding it.
export function canonical(f: number, i: number, j: number, k: number): number {
  if (i > 0 && j > 0 && k > 0) return colId(f, i, j);
  const fv = FACES[f];
  const w = new Map<number, number>();
  if (i > 0) w.set(fv[0], i);
  if (j > 0) w.set(fv[1], j);
  if (k > 0) w.set(fv[2], k);
  const vs = [...w.keys()];
  let g = -1;
  for (const cand of VERTEX_FACES[vs[0]]) if (vs.every((v) => FACES[cand].includes(v))) { g = cand; break; }
  const gv = FACES[g];
  return colId(g, w.get(gv[0]) ?? 0, w.get(gv[1]) ?? 0);
}

const DELTAS: V3[] = [[1, 0, -1], [1, -1, 0], [0, -1, 1], [-1, 0, 1], [-1, 1, 0], [0, 1, -1]];

const nbCache = new Map<number, number[]>();
// Neighbours ordered counter-clockwise seen from outside: 6, or 5 at a pentagon.
export function neighbors(col: number): number[] {
  const hit = nbCache.get(col);
  if (hit) return hit;
  const [f, i, j, k] = decode(col);
  let out: number[];
  if (i > 0 && j > 0 && k > 0) {
    out = DELTAS.map(([di, dj, dk]) => canonical(f, i + di, j + dj, k + dk));
    // Interior cells: DELTAS are already in counter-clockwise order.
  } else {
    const fv = FACES[f];
    const w = new Map<number, number>([[fv[0], i], [fv[1], j], [fv[2], k]]);
    const nonzero = [...w.entries()].filter(([, x]) => x > 0).map(([v]) => v);
    const set = new Set<number>();
    for (const g of VERTEX_FACES[nonzero[0]]) {
      if (!nonzero.every((v) => FACES[g].includes(v))) continue;
      const gv = FACES[g];
      const gi = w.get(gv[0]) ?? 0, gj = w.get(gv[1]) ?? 0, gk = w.get(gv[2]) ?? 0;
      for (const [di, dj, dk] of DELTAS) {
        const a = gi + di, b = gj + dj, c = gk + dk;
        if (a >= 0 && b >= 0 && c >= 0) set.add(canonical(g, a, b, c));
      }
    }
    set.delete(col);
    out = sortAround(center(col), [...set]);
  }
  if (nbCache.size > 200000) nbCache.clear();
  nbCache.set(col, out);
  return out;
}

function sortAround(c: V3, cols: number[]): number[] {
  const n0 = center(cols[0]);
  const d0 = dot(n0, c);
  const t1 = norm([n0[0] - c[0] * d0, n0[1] - c[1] * d0, n0[2] - c[2] * d0]);
  const t2 = cross(c, t1);
  const ang = (col: number) => {
    const p = center(col);
    return Math.atan2(dot(p, t2), dot(p, t1));
  };
  return cols.map((x) => [x, ang(x)] as const).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
}

// Corner m lies between neighbours m and m+1; edge m (corners m-1, m) faces neighbour m.
export function corners(col: number): V3[] {
  const c = center(col);
  const nb = neighbors(col).map(center);
  return nb.map((a, m) => {
    const b = nb[(m + 1) % nb.length];
    return norm([c[0] + a[0] + b[0], c[1] + a[1] + b[1], c[2] + a[2] + b[2]]);
  });
}

// Nearest cell centre to a unit direction. With a hint, walk from it.
export function locate(p: V3, hint = -1): number {
  let col = hint >= 0 ? hint : guess(p);
  let best = dot(center(col), p);
  for (;;) {
    let next = -1;
    for (const nb of neighbors(col)) {
      const d = dot(center(nb), p);
      if (d > best) { best = d; next = nb; }
    }
    if (next < 0) return col;
    col = next;
  }
}

function guess(p: V3): number {
  let f = 0, bd = -2;
  for (let g = 0; g < 20; g++) {
    const d = dot(FACE_CENTRES[g], p);
    if (d > bd) { bd = d; f = g; }
  }
  const [a, b, c] = FACES[f];
  const A = VERTS[a], B = VERTS[b], C = VERTS[c];
  const det = dot(A, cross(B, C));
  const w = [dot(p, cross(B, C)) / det, dot(A, cross(p, C)) / det, dot(A, cross(B, p)) / det].map((x) => Math.max(0, x));
  // Invert the sine weights: find λ with Σ asin(λ·w) / Ω = 1.
  let lo = 0, hi = 1 / Math.max(...w);
  for (let it = 0; it < 40; it++) {
    const mid = (lo + hi) / 2;
    const s = w.reduce((acc, x) => acc + Math.asin(Math.min(1, mid * x)) / OMEGA, 0);
    if (s > 1) hi = mid; else lo = mid;
  }
  const t = w.map((x) => Math.asin(Math.min(1, lo * x)) / OMEGA);
  let i = Math.round(t[0] * N), j = Math.round(t[1] * N);
  i = Math.min(N, Math.max(0, i));
  j = Math.min(N - i, Math.max(0, j));
  return canonical(f, i, j, N - i - j);
}

// Pentagon guard: an invisible wall keeps everyone 3 cells away from each pentagon.
const WALL_COS = Math.cos(3.5 / R0);
export function isWall(col: number): boolean {
  const c = center(col);
  for (const v of VERTS) if (dot(c, v) > WALL_COS) return true;
  return false;
}

export const isPentagon = (col: number) => neighbors(col).length === 5;

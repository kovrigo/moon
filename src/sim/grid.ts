// Square grid on a sphere: a cube blown up onto it, with equal angles between grid lines.
// Six faces, each split into N × N columns. Cell walls lie on planes through the centre of the
// moon, so every cell is a cube that widens a little upward. The south pole is the middle of a
// face, where the cells are the most even.

export type V3 = [number, number, number];

export const N = 3504; // columns along a face edge: 6·N² ≈ 74 million columns
export const R0 = 2230; // sea-level radius in cells (1 cell ≈ 1 m)
export const LAYERS = 400; // 200 below sea level, 200 above
export const SEA = 200; // layer index of the first cell above sea level
export const BOTTOM = R0 - SEA; // radius of the floor of layer 0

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

// Each face: outward normal n and axes u, v with u × v = n, so turning from +u to +v is
// counter-clockwise seen from outside.
export const FACE_AXES: [V3, V3, V3][] = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
  [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
];
export const FACE_CENTRES: V3[] = FACE_AXES.map((a) => a[0]);
// From a face's centre to its corners.
export const FACE_RADIUS = Math.acos(1 / Math.sqrt(3));

const Q = Math.PI / 2 / N; // angle per cell

// Direction of grid coordinates (x, y) on face f, counted in cells from the face's corner.
// Outside 0…N the face's plane runs on, onto the next faces.
export function gridDir(f: number, x: number, y: number): V3 {
  const [n, u, v] = FACE_AXES[f];
  const a = Math.tan(x * Q - Math.PI / 4), b = Math.tan(y * Q - Math.PI / 4);
  return norm([n[0] + a * u[0] + b * v[0], n[1] + a * u[1] + b * v[1], n[2] + a * u[2] + b * v[2]]);
}

export function faceOf(p: V3): number {
  let f = 0, best = -2;
  for (let g = 0; g < 6; g++) {
    const d = dot(FACE_CENTRES[g], p);
    if (d > best) { best = d; f = g; }
  }
  return f;
}

// Grid coordinates of a direction on face f (it must lie in front of that face).
export function gridAt(p: V3, f = faceOf(p)): [number, number] {
  const [n, u, v] = FACE_AXES[f];
  const pn = dot(p, n);
  return [(Math.atan(dot(p, u) / pn) + Math.PI / 4) / Q, (Math.atan(dot(p, v) / pn) + Math.PI / 4) / Q];
}

export const colId = (f: number, i: number, j: number) => (f * N + i) * N + j;
export function decode(col: number): [number, number, number] {
  const j = col % N, r = (col - j) / N;
  const i = r % N;
  return [(r - i) / N, i, j];
}

export function center(col: number): V3 {
  const [f, i, j] = decode(col);
  return gridDir(f, i + 0.5, j + 0.5);
}

// The column holding a direction. (The hint is no longer needed: the grid is found directly.)
export function locate(p: V3, _hint = -1): number {
  const f = faceOf(p);
  const [x, y] = gridAt(p, f);
  return colId(f, Math.min(N - 1, Math.max(0, Math.floor(x))), Math.min(N - 1, Math.max(0, Math.floor(y))));
}

// Neighbours toward +u, +v, -u, -v: counter-clockwise seen from outside.
const STEPS: [number, number][] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const nbCache = new Map<number, number[]>();
export function neighbors(col: number): number[] {
  const hit = nbCache.get(col);
  if (hit) return hit;
  const [f, i, j] = decode(col);
  const out = STEPS.map(([di, dj]) =>
    i + di >= 0 && i + di < N && j + dj >= 0 && j + dj < N ? colId(f, i + di, j + dj) : locate(gridDir(f, i + 0.5 + di, j + 0.5 + dj)),
  );
  if (nbCache.size > 200000) nbCache.clear();
  nbCache.set(col, out);
  return out;
}

// Corner m lies between neighbours m and m+1; edge m (corners m-1, m) faces neighbour m.
const CORNER_STEPS: [number, number][] = [[1, 1], [0, 1], [0, 0], [1, 0]];

// A grid point as one key and one direction, the same from every face that holds it.
export function gridPoint(f: number, gx: number, gy: number): { key: number; dir: V3 } {
  if (gx > 0 && gx < N && gy > 0 && gy < N) return { key: (f * (N + 1) + gx) * (N + 1) + gy, dir: gridDir(f, gx, gy) };
  // On a face edge: the lowest-numbered face holding the point owns it.
  const p = gridDir(f, gx, gy);
  for (let g = 0; g < 6; g++) {
    if (dot(p, FACE_CENTRES[g]) < 0.5) continue;
    const [x, y] = gridAt(p, g);
    const rx = Math.round(x), ry = Math.round(y);
    if (Math.abs(x - rx) < 1e-6 && Math.abs(y - ry) < 1e-6 && rx >= 0 && rx <= N && ry >= 0 && ry <= N)
      return { key: (g * (N + 1) + rx) * (N + 1) + ry, dir: gridDir(g, rx, ry) };
  }
  return { key: (f * (N + 1) + gx) * (N + 1) + gy, dir: p };
}

export function corner(col: number, m: number): { key: number; dir: V3 } {
  const [f, i, j] = decode(col);
  const [di, dj] = CORNER_STEPS[m];
  return gridPoint(f, i + di, j + dj);
}

export const corners = (col: number): V3[] => [0, 1, 2, 3].map((m) => corner(col, m).dir);

// The column across corner m, touching this one only at that corner; -1 at the eight corners
// of the cube, where only three columns meet.
export function diagonal(col: number, m: number): number {
  const [f, i, j] = decode(col);
  const [di, dj] = CORNER_STEPS[m];
  const x = i + 0.5 + (di ? 1 : -1), y = j + 0.5 + (dj ? 1 : -1);
  const d = x >= 0 && x < N && y >= 0 && y < N ? colId(f, Math.floor(x), Math.floor(y)) : locate(gridDir(f, x, y));
  const nb = neighbors(col);
  return d === col || d === nb[m] || d === nb[(m + 1) % 4] ? -1 : d;
}

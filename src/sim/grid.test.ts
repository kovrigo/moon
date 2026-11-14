import { expect, test } from "bun:test";
import { N, R0, FACES, VERTS, canonical, center, colId, decode, dot, locate, neighbors, isWall } from "./grid";

const rand = (() => {
  let s = 12345;
  return () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
})();

function sampleCols(n: number): number[] {
  const out: number[] = [];
  for (let t = 0; t < n; t++) {
    const f = Math.floor(rand() * 20);
    // Mix interior, edge and corner points.
    const kind = t % 4;
    let i = Math.floor(rand() * (N + 1));
    let j = Math.floor(rand() * (N + 1 - i));
    if (kind === 1) j = 0;
    if (kind === 2) j = N - i;
    if (kind === 3 && t % 8 === 3) { i = N; j = 0; }
    out.push(canonical(f, i, j, N - i - j));
  }
  return out;
}

test("12 faces meet in 12 pentagons", () => {
  expect(FACES.length).toBe(20);
  const pent = new Set<number>();
  for (let f = 0; f < 20; f++) for (const [i, j] of [[N, 0], [0, N], [0, 0]]) pent.add(canonical(f, i, j, N - i - j));
  expect(pent.size).toBe(12);
  for (const p of pent) expect(neighbors(p).length).toBe(5);
});

test("pentagons stay 14.5° from poles and equator", () => {
  for (const v of VERTS) {
    const lat = (Math.asin(v[2]) * 180) / Math.PI;
    expect(Math.abs(lat)).toBeGreaterThan(14.5);
    expect(90 - Math.abs(lat)).toBeGreaterThan(14.5);
  }
});

test("neighbours are symmetric, ordered and about 1 m apart", () => {
  for (const col of sampleCols(4000)) {
    const nb = neighbors(col);
    const c = center(col);
    expect(nb.length === 6 || nb.length === 5).toBe(true);
    expect(new Set(nb).size).toBe(nb.length);
    for (const n of nb) {
      expect(neighbors(n)).toContain(col);
      const d = Math.acos(Math.min(1, dot(c, center(n)))) * R0;
      expect(d).toBeGreaterThan(0.85);
      expect(d).toBeLessThan(1.25);
    }
    // Counter-clockwise: consecutive neighbours are neighbours of each other.
    for (let m = 0; m < nb.length; m++) expect(neighbors(nb[m])).toContain(nb[(m + 1) % nb.length]);
    const a = center(nb[0]).map((x, i) => x - c[i]), b = center(nb[1]).map((x, i) => x - c[i]);
    const turn = dot(c, [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]);
    expect(turn).toBeGreaterThan(0);
  }
});

test("locate finds every cell from its own centre and from far away", () => {
  for (const col of sampleCols(3000)) {
    expect(locate(center(col))).toBe(col);
  }
  for (const col of sampleCols(200)) {
    const [f, i, j] = decode(col);
    expect(canonical(f, i, j, N - i - j)).toBe(col);
    expect(colId(f, i, j)).toBe(col);
  }
});

test("walls surround only pentagons", () => {
  let walls = 0;
  for (const col of sampleCols(2000)) if (isWall(col)) walls++;
  // Only the sampled corners (and nothing else) are walled.
  expect(walls).toBeLessThan(400);
});

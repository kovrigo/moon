import { expect, test } from "bun:test";
import { N, R0, center, colId, corner, corners, decode, diagonal, dot, locate, neighbors } from "./grid";

const rand = (() => {
  let s = 12345;
  return () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
})();

// Interior columns, columns on face edges and the columns at the cube's corners.
function sampleCols(n: number): number[] {
  const out: number[] = [];
  const pick = () => Math.floor(rand() * N);
  for (let t = 0; t < n; t++) {
    const f = Math.floor(rand() * 6);
    const kind = t % 4;
    let i = pick(), j = pick();
    if (kind === 1) i = rand() < 0.5 ? 0 : N - 1;
    if (kind === 2) j = rand() < 0.5 ? 0 : N - 1;
    if (kind === 3 && t % 8 === 3) { i = rand() < 0.5 ? 0 : N - 1; j = rand() < 0.5 ? 0 : N - 1; }
    out.push(colId(f, i, j));
  }
  return out;
}
const arc = (a: number[], b: number[]) => Math.acos(Math.min(1, dot(a as never, b as never))) * R0;

test("neighbours are symmetric, ordered and about 1 m apart", () => {
  for (const col of sampleCols(4000)) {
    const nb = neighbors(col);
    const c = center(col);
    expect(new Set(nb).size).toBe(4);
    for (const n of nb) {
      expect(neighbors(n)).toContain(col);
      const d = arc(c, center(n));
      expect(d).toBeGreaterThan(0.7);
      expect(d).toBeLessThan(1.3);
    }
    const a = center(nb[0]).map((x, i) => x - c[i]), b = center(nb[1]).map((x, i) => x - c[i]);
    const turn = dot(c, [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]);
    expect(turn).toBeGreaterThan(0);
  }
});

test("neighbours share the corners of the side between them", () => {
  for (const col of sampleCols(3000)) {
    const nb = neighbors(col);
    for (let m = 0; m < 4; m++) {
      const mine = [corner(col, (m + 3) % 4).key, corner(col, m).key];
      const theirs = [0, 1, 2, 3].map((q) => corner(nb[m], q).key);
      for (const k of mine) expect(theirs).toContain(k);
    }
  }
});

test("diagonal columns touch at the corner only", () => {
  for (const col of sampleCols(3000)) {
    for (let m = 0; m < 4; m++) {
      const d = diagonal(col, m);
      // Only where three columns meet: the two neighbours at the corner touch each other.
      if (d < 0) { const nb = neighbors(col); expect(neighbors(nb[m])).toContain(nb[(m + 1) % 4]); continue; }
      const k = corner(col, m).key;
      expect([0, 1, 2, 3].map((q) => corner(d, q).key)).toContain(k);
      expect(neighbors(col)).not.toContain(d);
    }
  }
});

test("locate finds every column from its own centre", () => {
  for (const col of sampleCols(3000)) {
    expect(locate(center(col))).toBe(col);
    const [f, i, j] = decode(col);
    expect(colId(f, i, j)).toBe(col);
  }
});

test("cells are nearly square near the pole and stay within 1.45:1 everywhere", () => {
  let worst = 1;
  for (const col of sampleCols(3000)) {
    const k = corners(col);
    const s = [arc(k[0], k[1]), arc(k[1], k[2]), arc(k[2], k[3]), arc(k[3], k[0])];
    worst = Math.max(worst, Math.max(...s) / Math.min(...s));
    for (const x of s) {
      expect(x).toBeGreaterThan(0.6);
      expect(x).toBeLessThan(1.05);
    }
  }
  expect(worst).toBeLessThan(1.45);
  const pole = locate([0, 0, -1]), k = corners(pole);
  expect(arc(k[0], k[1]) / arc(k[1], k[2])).toBeCloseTo(1, 3);
});

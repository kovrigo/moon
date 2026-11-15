import { expect, test } from "bun:test";
import { BOTTOM, type V3, center, locate, neighbors, norm } from "./grid";
import { AIR, ICE, PEAK, SHIP, column, fromSouthPole, surfaceIn, terrainBlock } from "./terrain";
import { World } from "./world";

const world = new World();
const litHours = (p: V3) => {
  const col = locate(p);
  const r = BOTTOM + column(col).s + 1.62;
  let lit = 0;
  for (let k = 0; k < 24; k++) {
    const th = (2 * Math.PI * k) / 24;
    if (world.rayClear([p[0] * r, p[1] * r, p[2] * r], [Math.cos(th), Math.sin(th), 0])) lit++;
  }
  return lit;
};

test("the rim peak is always in sunlight", () => {
  expect(litHours(PEAK)).toBe(24);
});

test("the crater floor is never in sunlight", () => {
  for (const p of [fromSouthPole(0, 0), fromSouthPole(2, 30), SHIP]) expect(litHours(p)).toBe(0);
});

test("the crater floor holds ice", () => {
  let ice = 0;
  for (let k = 0; k < 200; k++) {
    const c = column(locate(fromSouthPole(k * 0.37, 15 + (k % 40))));
    for (let l = c.s - 3; l < c.s; l++) if (terrainBlock(c, l) === ICE) ice++;
  }
  expect(ice).toBeGreaterThan(100);
});

test("edits override terrain", () => {
  const col = locate(SHIP);
  const s = column(col).s;
  world.set(col, s - 1, AIR);
  expect(world.get(col, s - 1)).toBe(AIR);
  world.set(col, s - 1, ICE);
  expect(world.get(col, s - 1)).toBe(ICE);
});

test("natural ground is smooth: neighbours meet without steps", () => {
  for (let k = 0; k < 300; k++) {
    const col = locate(fromSouthPole(k * 0.71, 5 + k));
    const c = column(col), nb = neighbors(col), n = nb.length;
    for (let m = 0; m < n; m++) {
      // A point on the side shared with neighbour m, seen from both columns.
      const m0 = (m + n - 1) % n, d = c.dirs;
      const a: V3 = [d[3 * (m0 + 1)], d[3 * (m0 + 1) + 1], d[3 * (m0 + 1) + 2]], b: V3 = [d[3 * (m + 1)], d[3 * (m + 1) + 1], d[3 * (m + 1) + 2]];
      const p = norm([a[0] * 0.3 + b[0] * 0.7, a[1] * 0.3 + b[1] * 0.7, a[2] * 0.3 + b[2] * 0.7]);
      expect(Math.abs(surfaceIn(c, p) - surfaceIn(column(nb[m]), p))).toBeLessThan(1e-6);
    }
  }
});

test("mined cells are empty, placed cells full, the rest follows the surface", () => {
  const w = new World();
  const col = locate(fromSouthPole(1, 120)), c = column(col), p = center(col);
  const l = Math.floor(c.fan[0]);
  expect(w.fillTop(col, l, p)).toBeCloseTo(c.fan[0], 6);
  w.set(col, l, AIR);
  expect(w.fillTop(col, l, p)).toBe(l);
  w.set(col, l + 1, ICE);
  expect(w.solidAt(col, p, l + 1.5)).toBe(true);
});

test("surface ground over a mined cell falls away instead of hanging in the air", () => {
  const w = new World();
  // A steep column: its surface spans more than one cell.
  let col = -1;
  for (let k = 0; k < 400 && col < 0; k++) {
    const x = locate(fromSouthPole(k * 0.3, 50 + (k % 20)));
    const f = column(x).fan;
    if (Math.max(...f) - Math.min(...f) > 1.2 && Math.floor(Math.max(...f)) > Math.floor(Math.min(...f))) col = x;
  }
  expect(col).toBeGreaterThan(-1);
  const f = column(col).fan, lo = Math.floor(Math.min(...f)), hi = Math.floor(Math.max(...f));
  expect(w.fill(col, hi)).toBe(1);
  w.set(col, lo, AIR);
  for (let l = lo; l <= hi; l++) expect(w.fill(col, l)).toBe(0);
});

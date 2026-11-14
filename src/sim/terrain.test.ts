import { expect, test } from "bun:test";
import { BOTTOM, type V3, locate } from "./grid";
import { AIR, ICE, PEAK, SHIP, column, fromSouthPole, terrainBlock } from "./terrain";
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

// The world: terrain plus the cells players changed. Only changes are stored.
import { BOTTOM, LAYERS, type V3, isWall, locate, norm } from "./grid";
import { AIR, ROCK, column, surfaceIn, terrainBlock } from "./terrain";

// What fills a cell: nothing, natural ground up to the smooth surface, or a whole block.
export const EMPTY = 0, GROUND = 1, FULL = 2;

export const key = (col: number, layer: number) => col * LAYERS + layer;

export class World {
  edits = new Map<number, number>();
  // Lowest and highest edited layer per column, so meshing knows how deep to look.
  span = new Map<number, [number, number]>();

  set(col: number, layer: number, block: number) {
    this.edits.set(key(col, layer), block);
    const s = this.span.get(col);
    if (!s) this.span.set(col, [layer, layer]);
    else { s[0] = Math.min(s[0], layer); s[1] = Math.max(s[1], layer); }
  }

  get(col: number, layer: number): number {
    if (layer < 0) return ROCK;
    if (layer >= LAYERS) return AIR;
    const e = this.edits.get(key(col, layer));
    return e !== undefined ? e : terrainBlock(column(col), layer);
  }

  // Mined cells are empty, placed cells full, untouched ones hold ground below the surface.
  // Deep untouched cells are full, so tunnels keep their roof.
  fill(col: number, layer: number): number {
    if (layer < 0) return FULL;
    if (layer >= LAYERS) return EMPTY;
    const e = this.edits.get(key(col, layer));
    if (e !== undefined) return e === AIR ? EMPTY : FULL;
    const c = column(col);
    if (layer >= c.s) return EMPTY;
    if (layer < Math.floor(Math.min(...c.fan))) return FULL;
    // Loose ground at the surface does not hang in the air: with the cell under it mined, it is gone.
    return this.fill(col, layer - 1) === EMPTY ? EMPTY : GROUND;
  }

  // Top of what fills the cell at a direction, in layers: `layer` when nothing is there.
  fillTop(col: number, layer: number, p: V3): number {
    const f = this.fill(col, layer);
    if (f === FULL) return layer + 1;
    if (f === EMPTY) return layer;
    return Math.min(layer + 1, Math.max(layer, surfaceIn(column(col), p)));
  }

  // Is the point (unit direction, height in layers above BOTTOM) inside ground or a block?
  solidAt(col: number, p: V3, h: number): boolean {
    const l = Math.floor(h);
    return h < this.fillTop(col, l, p);
  }

  // The top of the ground or blocks under a direction, from the cell at `below` layers downward.
  topBelow(col: number, p: V3, below: number): number {
    for (let l = Math.floor(below); l >= 0; l--) {
      let t = this.fillTop(col, l, p);
      if (t <= l) continue;
      // Material that fills its cell to the top may go on in the cell above.
      for (let k = l + 1; t >= k; k++) {
        const u = this.fillTop(col, k, p);
        if (u <= k) break;
        t = u;
      }
      return t;
    }
    return 0;
  }

  load(entries: [number, number][]) {
    for (const [k, b] of entries) this.set(Math.floor(k / LAYERS), k % LAYERS, b);
  }

  // True when a straight line from `from` toward the unit direction `dir` reaches open sky.
  rayClear(from: V3, dir: V3, maxDist = 1500): boolean {
    let col = -1;
    const top = BOTTOM + LAYERS;
    // Steps grow with distance: far terrain only matters in bulk.
    for (let t = 0.5; t < maxDist; t += 0.4 + t * 0.01) {
      const p: V3 = [from[0] + dir[0] * t, from[1] + dir[1] * t, from[2] + dir[2] * t];
      const r = Math.hypot(p[0], p[1], p[2]);
      if (r >= top) return true;
      col = locate(norm(p), col);
      if (this.solidAt(col, norm(p), r - BOTTOM)) return false;
      const layer = Math.floor(r - BOTTOM);
      // Far above any terrain and climbing: nothing more can block.
      if (layer > column(col).s + 120) return true;
    }
    return true;
  }
}

// The world: terrain plus the cells players changed. Only changes are stored.
import { BOTTOM, LAYERS, type V3, isWall, locate, norm } from "./grid";
import { AIR, ROCK, column, terrainBlock } from "./terrain";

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

  // Solid for movement: blocks, plus the invisible walls round the pentagons.
  solid(col: number, layer: number): boolean {
    return this.get(col, layer) !== AIR || isWall(col);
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
      const layer = Math.floor(r - BOTTOM);
      if (this.get(col, layer) !== AIR) return false;
      // Far above any terrain and climbing: nothing more can block.
      if (layer > column(col).s + 120) return true;
    }
    return true;
  }
}

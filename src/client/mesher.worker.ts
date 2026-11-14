// Builds chunk meshes off the main thread. Holds its own copy of the edits.
import { BOTTOM, FACE_CENTRES, LAYERS, N, R0, SEA, type V3, canonical, center, colId, corners, cross, dot, lattice, neighbors, norm } from "../sim/grid";
import { AIR, BLOCK_COLORS, DARK_REGOLITH, LIGHT_REGOLITH, column, columnAt, height, setPeakVariant } from "../sim/terrain";
import { World } from "../sim/world";

export const CHUNK = 16;
const world = new World();

class Buf {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  constructor(readonly o: V3) {}
  tri(a: V3, b: V3, c: V3, n: V3, rgb: V3) {
    for (const v of [a, b, c]) {
      this.pos.push(v[0] - this.o[0], v[1] - this.o[1], v[2] - this.o[2]);
      this.nor.push(n[0], n[1], n[2]);
      this.col.push(rgb[0], rgb[1], rgb[2]);
    }
  }
  out() {
    return { pos: new Float32Array(this.pos), nor: new Float32Array(this.nor), col: new Float32Array(this.col) };
  }
}

const at = (d: V3, r: number): V3 => [d[0] * r, d[1] * r, d[2] * r];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const faceNormal = (a: V3, b: V3, c: V3) => norm(cross(sub(b, a), sub(c, a)));

function tint(block: number, col: number, layer: number): V3 {
  const base = BLOCK_COLORS[block];
  let h = Math.imul(col | 0, 0x27d4eb2d) ^ Math.imul(layer, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  const v = 0.94 + 0.12 * ((h >>> 0) / 4294967296);
  return [base[0] * v, base[1] * v, base[2] * v];
}

function meshChunk(f: number, ci: number, cj: number, origin: V3) {
  const b = new Buf(origin);
  for (let i = ci * CHUNK; i < (ci + 1) * CHUNK; i++)
    for (let j = cj * CHUNK; j < (cj + 1) * CHUNK; j++) {
      if (i + j > N) continue;
      const k = N - i - j;
      const col = colId(f, i, j);
      if (canonical(f, i, j, k) !== col) continue;
      const nb = neighbors(col);
      const cs = corners(col);
      const c = center(col);
      let lo = column(col).s, hi = lo;
      for (const x of [col, ...nb]) {
        const s = column(x).s;
        lo = Math.min(lo, s);
        hi = Math.max(hi, s);
        const sp = world.span.get(x);
        if (sp) { lo = Math.min(lo, sp[0]); hi = Math.max(hi, sp[1] + 1); }
      }
      lo = Math.max(0, lo - 1);
      hi = Math.min(LAYERS, hi + 1);
      for (let l = lo; l < hi; l++) {
        const block = world.get(col, l);
        if (block === AIR) continue;
        const rgb = tint(block, col, l);
        const r0 = BOTTOM + l, r1 = r0 + 1;
        const n = cs.length;
        if (world.get(col, l + 1) === AIR) {
          const m0 = at(c, r1);
          for (let m = 0; m < n; m++) {
            const a = at(cs[m], r1), d = at(cs[(m + 1) % n], r1);
            b.tri(m0, a, d, faceNormal(m0, a, d), rgb);
          }
        }
        if (l > 0 && world.get(col, l - 1) === AIR) {
          const m0 = at(c, r0);
          for (let m = 0; m < n; m++) {
            const a = at(cs[m], r0), d = at(cs[(m + 1) % n], r0);
            b.tri(m0, d, a, faceNormal(m0, d, a), rgb);
          }
        }
        for (let m = 0; m < n; m++) {
          if (world.get(nb[m], l) !== AIR) continue;
          const e0 = cs[(m + n - 1) % n], e1 = cs[m];
          const a = at(e0, r0), d = at(e1, r0), u = at(e1, r1), w = at(e0, r1);
          let nn = faceNormal(a, d, u);
          const out = sub(center(nb[m]), c);
          if (dot(nn, out) < 0) {
            nn = [-nn[0], -nn[1], -nn[2]];
            b.tri(a, u, d, nn, rgb);
            b.tri(a, w, u, nn, rgb);
          } else {
            b.tri(a, d, u, nn, rgb);
            b.tri(a, u, w, nn, rgb);
          }
        }
      }
    }
  return b.out();
}

// Coarse terrain beyond the detailed chunks, so the view reaches the horizon.
const FAR_STEP = 11; // divides N exactly, so faces meet without gaps
function meshFar(here: V3, inner: number, outer: number, origin: V3) {
  const b = new Buf(origin);
  const cosOuter = Math.cos(outer / R0 + 0.66); // 0.65 rad: face centre to its corners
  for (let f = 0; f < 20; f++) {
    if (dot(FACE_CENTRES[f], here) < cosOuter) continue;
    const cache = new Map<number, [V3, V3]>();
    const vert = (i: number, j: number): [V3, V3] => {
      const kk = i * (N + 1) + j;
      let v = cache.get(kk);
      if (!v) {
        const p = lattice(f, i, j, N - i - j);
        const r = BOTTOM + SEA + Math.floor(height(p)) - 0.6;
        const rgb = BLOCK_COLORS[columnAt(p).dark ? DARK_REGOLITH : LIGHT_REGOLITH];
        v = [at(p, r), rgb];
        cache.set(kk, v);
      }
      return v;
    };
    const near = (i: number, j: number) => {
      const d = R0 * Math.acos(Math.min(1, dot(lattice(f, i, j, N - i - j), here)));
      return d >= inner && d <= outer;
    };
    for (let i = 0; i < N; i += FAR_STEP)
      for (let j = 0; i + j < N; j += FAR_STEP) {
        const ci = Math.min(N, i + FAR_STEP / 3), cj = Math.min(N - ci, j + FAR_STEP / 3);
        if (!near(Math.round(ci), Math.round(cj))) continue;
        const [p0, c0] = vert(i, j), [p1] = vert(i + FAR_STEP, j), [p2] = vert(i, j + FAR_STEP);
        tri(b, p0, p1, p2, c0);
        if (i + j + 2 * FAR_STEP <= N) {
          const [p3] = vert(i + FAR_STEP, j + FAR_STEP);
          tri(b, p1, p3, p2, c0);
        }
      }
  }
  return b.out();
}

function tri(b: Buf, p0: V3, p1: V3, p2: V3, rgb: V3) {
  let n = faceNormal(p0, p1, p2);
  if (dot(n, p0) < 0) { n = [-n[0], -n[1], -n[2]]; b.tri(p0, p2, p1, n, rgb); }
  else b.tri(p0, p1, p2, n, rgb);
}

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.t === "peak") setPeakVariant(m.v);
  else if (m.t === "edits") {
    for (const [k, block] of m.list as [number, number][]) world.set(Math.floor(k / LAYERS), k % LAYERS, block);
  } else if (m.t === "chunk") {
    const out = meshChunk(m.f, m.ci, m.cj, m.origin);
    (self as unknown as Worker).postMessage({ t: "chunk", id: m.id, key: m.key, ...out }, [out.pos.buffer, out.nor.buffer, out.col.buffer]);
  } else if (m.t === "far") {
    const out = meshFar(m.here, m.inner, m.outer, m.origin);
    (self as unknown as Worker).postMessage({ t: "far", id: m.id, ...out }, [out.pos.buffer, out.nor.buffer, out.col.buffer]);
  }
};

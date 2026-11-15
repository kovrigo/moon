// Builds chunk meshes off the main thread. Holds its own copy of the edits.
import { BOTTOM, FACE_CENTRES, LAYERS, N, R0, SEA, type V3, canonical, center, colId, corners, cross, dot, lattice, neighbors, norm } from "../sim/grid";
import { BLOCK_COLORS, DARK_REGOLITH, LIGHT_REGOLITH, column, columnAt, height } from "../sim/terrain";
import { EMPTY, FULL, GROUND, World } from "../sim/world";

export const CHUNK = 16;
const world = new World();

class Buf {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  blk: number[] = [];
  block = 0; // the kind of block the next triangles belong to, for the shader's textures
  constructor(readonly o: V3) {}
  tri(a: V3, b: V3, c: V3, n: V3, rgb: V3) {
    for (const v of [a, b, c]) {
      this.pos.push(v[0] - this.o[0], v[1] - this.o[1], v[2] - this.o[2]);
      this.nor.push(n[0], n[1], n[2]);
      this.col.push(rgb[0], rgb[1], rgb[2]);
      this.blk.push(this.block);
    }
  }
  out() {
    return { pos: new Float32Array(this.pos), nor: new Float32Array(this.nor), col: new Float32Array(this.col), blk: new Float32Array(this.blk) };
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

type Pt = { d: V3; h: number };
const lerpPt = (a: Pt, b: Pt, t: number): Pt => ({ d: [a.d[0] + (b.d[0] - a.d[0]) * t, a.d[1] + (b.d[1] - a.d[1]) * t, a.d[2] + (b.d[2] - a.d[2]) * t], h: a.h + (b.h - a.h) * t });

// Keep the part of a polygon with height above (or below) a level.
function clip(poly: Pt[], level: number, above: boolean): Pt[] {
  const out: Pt[] = [];
  const inside = (p: Pt) => (above ? p.h >= level : p.h <= level);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) out.push(lerpPt(a, b, (level - a.h) / (b.h - a.h)));
  }
  return out;
}

// Emit a convex polygon facing `want`, at each point's own height or at a fixed one.
function emit(b: Buf, poly: Pt[], want: V3, rgb: V3, at_?: number) {
  if (poly.length < 3) return;
  const pos = poly.map((p) => at(norm(p.d), BOTTOM + (at_ ?? p.h)));
  for (let i = 1; i + 1 < pos.length; i++) {
    const p0 = pos[0], p1 = pos[i], p2 = pos[i + 1];
    const cr = cross(sub(p1, p0), sub(p2, p0));
    const area = Math.hypot(cr[0], cr[1], cr[2]);
    if (area < 1e-7) continue;
    let n: V3 = [cr[0] / area, cr[1] / area, cr[2] / area];
    if (dot(n, want) < 0) { n = [-n[0], -n[1], -n[2]]; b.tri(p0, p2, p1, n, rgb); }
    else b.tri(p0, p1, p2, n, rgb);
  }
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
      const c = center(col);
      const cc = column(col);
      const n = nb.length;
      const K = (m: number): V3 => [cc.dirs[3 * (m + 1)], cc.dirs[3 * (m + 1) + 1], cc.dirs[3 * (m + 1) + 2]];
      const H = (m: number) => cc.fan[m + 1];
      // The fan: triangles from the centre to each pair of corners.
      const tris: Pt[][] = [];
      for (let m = 0; m < n; m++) tris.push([{ d: c, h: cc.fan[0] }, { d: K(m), h: H(m) }, { d: K((m + 1) % n), h: H((m + 1) % n) }]);
      let lo = Infinity, hi = -Infinity;
      for (const x of [col, ...nb]) {
        const xc = column(x);
        lo = Math.min(lo, Math.floor(Math.min(...xc.fan)));
        hi = Math.max(hi, xc.s);
        const sp = world.span.get(x);
        if (sp) { lo = Math.min(lo, sp[0]); hi = Math.max(hi, sp[1] + 1); }
      }
      lo = Math.max(0, lo - 1);
      hi = Math.min(LAYERS - 1, hi + 1);
      const down: V3 = [-c[0], -c[1], -c[2]];
      for (let l = lo - 1; l < hi; l++) {
        const fl = world.fill(col, l), fu = world.fill(col, l + 1);
        const rgbL = tint(world.get(col, l), col, l), rgbU = tint(world.get(col, l + 1), col, l + 1);
        // The smooth surface inside this cell.
        // No per-cell tint on it: that would draw contour lines.
        const bl = world.get(col, l), bu = world.get(col, l + 1);
        b.block = bl;
        if (l >= lo && fl === GROUND) for (const t of tris) emit(b, clip(clip(t, l, true), l + 1, false), c, BLOCK_COLORS[bl]);
        // The flat boundary between this cell and the one above.
        const L = l + 1;
        const region = (above: boolean) => tris.map((t) => clip(t, L, above));
        const whole = [hexagon(K, n)];
        const face =
          fl === FULL && fu === EMPTY ? { polys: whole, want: c, rgb: rgbL } :
          fl === FULL && fu === GROUND ? { polys: region(false), want: c, rgb: rgbL } :
          fl === GROUND && fu === EMPTY ? { polys: region(true), want: c, rgb: rgbL } :
          fl === GROUND && fu === FULL ? { polys: region(false), want: down, rgb: rgbU } :
          fl === EMPTY && fu === FULL ? { polys: whole, want: down, rgb: rgbU } :
          fl === EMPTY && fu === GROUND ? { polys: region(true), want: down, rgb: rgbU } : null;
        b.block = face?.rgb === rgbU ? bu : bl;
        if (face) for (const p of face.polys) emit(b, p, face.want, face.rgb, L);
        b.block = bl;
        if (l < lo || fl === EMPTY) continue;
        // Sides toward each neighbour, where this cell holds more than the neighbour's cell.
        for (let m = 0; m < n; m++) {
          const fx = world.fill(nb[m], l);
          if (fx === FULL || (fl === GROUND && fx === GROUND)) continue;
          const m0 = (m + n - 1) % n;
          const A: Pt = { d: K(m0), h: H(m0) }, B: Pt = { d: K(m), h: H(m) };
          const clampH = (h: number) => Math.min(l + 1, Math.max(l, h));
          const own = (t: number) => (fl === FULL ? l + 1 : clampH(A.h + (B.h - A.h) * t));
          const other = (t: number) => (fx === EMPTY ? l : clampH(A.h + (B.h - A.h) * t));
          const ts = [0, 1];
          for (const lv of [l, l + 1]) {
            const t = (lv - A.h) / (B.h - A.h);
            if (t > 0 && t < 1) ts.push(t);
          }
          ts.sort((x, y) => x - y);
          const outDir = sub(center(nb[m]), c);
          for (let q = 0; q + 1 < ts.length; q++) {
            const ta = ts[q], tb = ts[q + 1];
            if (own(ta) - other(ta) < 1e-6 && own(tb) - other(tb) < 1e-6) continue;
            const da = lerpPt(A, B, ta).d, db = lerpPt(A, B, tb).d;
            emit(b, [{ d: da, h: other(ta) }, { d: db, h: other(tb) }, { d: db, h: own(tb) }, { d: da, h: own(ta) }], outDir, rgbL);
          }
        }
      }
    }
  return b.out();
}

const hexagon = (K: (m: number) => V3, n: number): Pt[] => Array.from({ length: n }, (_, m) => ({ d: K(m), h: 0 }));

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
        const r = BOTTOM + SEA + height(p) - 0.3;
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
        b.block = c0 === BLOCK_COLORS[DARK_REGOLITH] ? DARK_REGOLITH : LIGHT_REGOLITH;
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
  if (m.t === "edits") {
    for (const [k, block] of m.list as [number, number][]) world.set(Math.floor(k / LAYERS), k % LAYERS, block);
  } else if (m.t === "chunk") {
    const out = meshChunk(m.f, m.ci, m.cj, m.origin);
    (self as unknown as Worker).postMessage({ t: "chunk", id: m.id, key: m.key, ...out }, [out.pos.buffer, out.nor.buffer, out.col.buffer, out.blk.buffer]);
  } else if (m.t === "far") {
    const out = meshFar(m.here, m.inner, m.outer, m.origin);
    (self as unknown as Worker).postMessage({ t: "far", id: m.id, ...out }, [out.pos.buffer, out.nor.buffer, out.col.buffer, out.blk.buffer]);
  }
};

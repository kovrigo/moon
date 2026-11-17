// Builds chunk meshes off the main thread. Holds its own copy of the edits.
import { BOTTOM, FACE_AXES, FACE_CENTRES, FACE_RADIUS, LAYERS, N, R0, SEA, type V3, center, colId, cross, diagonal, dot, gridAt, gridPoint, neighbors, norm } from "../sim/grid";
import { BLOCK_COLORS, column, groundColor, height } from "../sim/terrain";
import { EMPTY, FULL, GROUND, World } from "../sim/world";

export const CHUNK = 16;
const CUT = 16;
const world = new World();

class Buf {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  blk: number[] = [];
  edg: number[] = [];
  tex: number[] = [];
  block = 0; // the kind of block the next triangles belong to, for the shader's textures
  // Texture coordinates of the next triangle, in cells, and which way it faces: 0 up, 1 toward
  // ±u, 2 toward ±v, 3 down, 4 none (far terrain).
  texOf: (v: V3, kind: number) => [number, number] = () => [0, 0];
  constructor(readonly o: V3, readonly face = -1) {}
  // Per-vertex normals, and per-vertex edge weights: component k falls to 0 at the edge facing
  // vertex k when that edge is a border to draw, and stays 1 otherwise. One colour, or one per vertex.
  tri3(v: V3[], n: V3[], e: V3[], color: V3 | V3[]) {
    const kind = this.face < 0 ? 4 : facing(this.face, v);
    for (let i = 0; i < 3; i++) {
      const t = kind === 4 ? [0, 0] : this.texOf(v[i], kind);
      this.tex.push(t[0], t[1], kind);
      const rgb = Array.isArray(color[0]) ? (color as V3[])[i] : (color as V3);
      this.pos.push(v[i][0] - this.o[0], v[i][1] - this.o[1], v[i][2] - this.o[2]);
      this.nor.push(n[i][0], n[i][1], n[i][2]);
      this.edg.push(e[i][0], e[i][1], e[i][2]);
      this.col.push(rgb[0], rgb[1], rgb[2]);
      this.blk.push(this.block);
    }
  }
  out() {
    return { pos: new Float32Array(this.pos), nor: new Float32Array(this.nor), col: new Float32Array(this.col), blk: new Float32Array(this.blk), edg: new Float32Array(this.edg), tex: new Float32Array(this.tex) };
  }
}

// Which way a triangle faces, as a block face would: up, toward the face's u or v axis, or down.
function facing(f: number, v: V3[]): number {
  const cr = cross(sub(v[1], v[0]), sub(v[2], v[0]));
  const up = norm(v[0]), [, u, w] = FACE_AXES[f];
  const a = Math.abs(dot(cr, up)), b = Math.abs(dot(cr, u) - dot(u, up) * dot(cr, up)), c = Math.abs(dot(cr, w) - dot(w, up) * dot(cr, up));
  if (a >= b && a >= c) return dot(cr, up) >= 0 ? 0 : 3;
  return b >= c ? 1 : 2;
}
// Texture coordinates on a chunk's face: grid position across, height up the sides.
function texOn(f: number) {
  return (v: V3, kind: number): [number, number] => {
    const [x, y] = gridAt(norm(v), f);
    return kind === 1 ? [y, Math.hypot(v[0], v[1], v[2]) - BOTTOM] : kind === 2 ? [x, Math.hypot(v[0], v[1], v[2]) - BOTTOM] : [x, y];
  };
}

const NO_EDGES: V3[] = [[1, 1, 1], [1, 1, 1], [1, 1, 1]];
const at = (d: V3, r: number): V3 => [d[0] * r, d[1] * r, d[2] * r];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

function tint(block: number, col: number, layer: number): V3 {
  const base = BLOCK_COLORS[block];
  let h = Math.imul(col | 0, 0x27d4eb2d) ^ Math.imul(layer, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  const v = 0.94 + 0.12 * ((h >>> 0) / 4294967296);
  return [base[0] * v, base[1] * v, base[2] * v];
}

// A polygon point: direction, height in layers, an optional smooth normal and ground colour,
// and flags: OUTER on the cell's rim, CLIPPED made by the last clip.
type Pt = { d: V3; h: number; n?: V3; c?: V3; e?: number };
const OUTER = 1, CLIPPED = 2;
const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const lerpPt = (a: Pt, b: Pt, t: number): Pt => ({ d: lerp3(a.d, b.d, t), h: a.h + (b.h - a.h) * t, n: a.n && b.n ? lerp3(a.n, b.n, t) : undefined, c: a.c && b.c ? lerp3(a.c, b.c, t) : undefined, e: (a.e ?? 0) & (b.e ?? 0) & OUTER });

// Keep the part of a polygon with height above (or below) a level.
function clip(poly: Pt[], level: number, above: boolean): Pt[] {
  const out: Pt[] = [];
  const inside = (p: Pt) => (above ? p.h >= level : p.h <= level);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ia = inside(a), ib = inside(b);
    if (ia) out.push({ ...a, e: (a.e ?? 0) & OUTER });
    if (ia !== ib) {
      const p = lerpPt(a, b, (level - a.h) / (b.h - a.h));
      out.push({ ...p, e: (p.e ?? 0) | CLIPPED });
    }
  }
  return out;
}

// Emit a convex polygon facing `want`, at each point's own height or at a fixed one.
// Natural ground (own heights) takes the points' ground colours, cut faces the block's `rgb`.
// `border(i)`: whether the polygon's edge from point i to point i+1 is drawn as a line.
function emit(b: Buf, poly: Pt[], want: V3, rgb: V3, at_?: number, border?: (i: number) => boolean) {
  if (poly.length < 3) return;
  const pos = poly.map((p) => at(norm(p.d), BOTTOM + (at_ ?? p.h)));
  const last = poly.length - 1;
  const bd = (i: number) => (border ? border(i) : false);
  for (let i = 1; i + 1 < pos.length; i++) {
    const p0 = pos[0], p1 = pos[i], p2 = pos[i + 1];
    const cr = cross(sub(p1, p0), sub(p2, p0));
    const area = Math.hypot(cr[0], cr[1], cr[2]);
    if (area < 1e-7) continue;
    let n: V3 = [cr[0] / area, cr[1] / area, cr[2] / area];
    const flip = dot(n, want) < 0;
    if (flip) n = [-n[0], -n[1], -n[2]];
    const ns = [poly[0], poly[i], poly[i + 1]].map((p) => {
      if (!p.n || at_ !== undefined) return n;
      const m = norm(p.n);
      return dot(m, want) < 0 ? ([-m[0], -m[1], -m[2]] as V3) : m;
    });
    // Edges of this triangle that are polygon edges marked as borders.
    const b0 = bd(i), b1 = i + 1 === last && bd(last), b2 = i === 1 && bd(0);
    const e: V3[] = [[1, b1 ? 0 : 1, b2 ? 0 : 1], [b0 ? 0 : 1, 1, b2 ? 0 : 1], [b0 ? 0 : 1, b1 ? 0 : 1, 1]];
    const q = [poly[0], poly[i], poly[i + 1]];
    const cs: V3 | V3[] = at_ === undefined && q.every((p) => p.c) ? q.map((p) => p.c!) : rgb;
    const csF: V3 | V3[] = cs === rgb ? rgb : [(cs as V3[])[0], (cs as V3[])[2], (cs as V3[])[1]];
    if (flip) b.tri3([p0, p2, p1], [ns[0], ns[2], ns[1]], [e[0], e[2], e[1]], csF);
    else b.tri3([p0, p1, p2], ns, e, cs);
  }
}

// Smooth normals of a column's fan: at the centre and at each corner, averaged over every
// triangle that meets there, in this column and its neighbours. Shared corners get the same
// normal from every side, so light runs smoothly over the ground.
const normalCache = new Map<number, V3[]>();
function fanNormals(col: number): V3[] {
  let out = normalCache.get(col);
  if (out) return out;
  if (normalCache.size > 60000) normalCache.clear();
  const tri = (x: number, m: number): V3 => {
    const c = column(x), n = c.fan.length - 1, d = c.dirs;
    const P = (i: number): V3 => at([d[3 * i], d[3 * i + 1], d[3 * i + 2]], BOTTOM + c.fan[i]);
    const A = P(0), B = P(m + 1), C = P(((m + 1) % n) + 1);
    const cr = cross(sub(B, A), sub(C, A));
    return dot(cr, A) < 0 ? [-cr[0], -cr[1], -cr[2]] : cr;
  };
  const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const cc = column(col), n = cc.fan.length - 1, nb = neighbors(col);
  let cn: V3 = [0, 0, 0];
  for (let m = 0; m < n; m++) cn = add(cn, tri(col, m));
  out = [norm(cn)];
  for (let m = 0; m < n; m++) {
    const k: V3 = [cc.dirs[3 * (m + 1)], cc.dirs[3 * (m + 1) + 1], cc.dirs[3 * (m + 1) + 2]];
    let s: V3 = add(tri(col, (m + n - 1) % n), tri(col, m));
    const dg = diagonal(col, m);
    for (const x of dg < 0 ? [nb[m], nb[(m + 1) % n]] : [nb[m], nb[(m + 1) % n], dg]) {
      const xc = column(x), xn = xc.fan.length - 1;
      let j = 0, best = -2;
      for (let q = 0; q < xn; q++) {
        const dd = xc.dirs[3 * (q + 1)] * k[0] + xc.dirs[3 * (q + 1) + 1] * k[1] + xc.dirs[3 * (q + 1) + 2] * k[2];
        if (dd > best) { best = dd; j = q; }
      }
      s = add(s, add(tri(x, (j + xn - 1) % xn), tri(x, j)));
    }
    out.push(norm(s));
  }
  normalCache.set(col, out);
  return out;
}

// Ground colours at a column's centre and corners. Corners are shared, so colour runs on smoothly.
const colorCache = new Map<number, V3[]>();
function fanColors(col: number): V3[] {
  let out = colorCache.get(col);
  if (out) return out;
  if (colorCache.size > 60000) colorCache.clear();
  const d = column(col).dirs;
  out = Array.from({ length: d.length / 3 }, (_, i) => groundColor([d[3 * i], d[3 * i + 1], d[3 * i + 2]]));
  colorCache.set(col, out);
  return out;
}

function meshChunk(f: number, ci: number, cj: number, origin: V3) {
  const b = new Buf(origin, f);
  b.texOf = texOn(f);
  for (let i = ci * CHUNK; i < Math.min(N, (ci + 1) * CHUNK); i++)
    for (let j = cj * CHUNK; j < Math.min(N, (cj + 1) * CHUNK); j++) {
      const col = colId(f, i, j);
      const nb = neighbors(col);
      const c = center(col);
      const cc = column(col);
      const n = nb.length;
      const K = (m: number): V3 => [cc.dirs[3 * (m + 1)], cc.dirs[3 * (m + 1) + 1], cc.dirs[3 * (m + 1) + 2]];
      const H = (m: number) => cc.fan[m + 1];
      // The fan: triangles from the centre to each pair of corners.
      const tris: Pt[][] = [];
      const fn = fanNormals(col), fc = fanColors(col);
      const m1 = (m: number) => ((m + 1) % n) + 1;
      for (let m = 0; m < n; m++) tris.push([{ d: c, h: cc.fan[0], n: fn[0], c: fc[0], e: 0 }, { d: K(m), h: H(m), n: fn[m + 1], c: fc[m + 1], e: OUTER }, { d: K((m + 1) % n), h: H((m + 1) % n), n: fn[m1(m)], c: fc[m1(m)], e: OUTER }]);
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
        const whole = [outline(K, n)];
        const face =
          fl === FULL && fu === EMPTY ? { polys: whole, want: c, rgb: rgbL } :
          fl === FULL && fu === GROUND ? { polys: region(false), want: c, rgb: rgbL } :
          fl === GROUND && fu === EMPTY ? { polys: region(true), want: c, rgb: rgbL } :
          fl === GROUND && fu === FULL ? { polys: region(false), want: down, rgb: rgbU } :
          fl === EMPTY && fu === FULL ? { polys: whole, want: down, rgb: rgbU } :
          fl === EMPTY && fu === GROUND ? { polys: region(true), want: down, rgb: rgbU } : null;
        // Flat cuts and sides of mined or placed cells are marked with CUT, so the shader can tell them from natural ground.
        b.block = (face?.rgb === rgbU ? bu : bl) + CUT;
        // Borders: the cell's rim, and the line where the cut meets the natural surface.
        if (face) for (const p of face.polys) emit(b, p, face.want, face.rgb, L, (i) => ((p[i].e ?? 0) & (p[(i + 1) % p.length].e ?? 0)) !== 0);
        b.block = bl + CUT;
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
            emit(b, [{ d: da, h: other(ta) }, { d: db, h: other(tb) }, { d: db, h: own(tb) }, { d: da, h: own(ta) }], outDir, rgbL, undefined, (i) => i === 0 || i === 2 || (i === 1 && tb === 1) || (i === 3 && ta === 0));
          }
        }
      }
    }
  return b.out();
}

const outline = (K: (m: number) => V3, n: number): Pt[] => Array.from({ length: n }, (_, m) => ({ d: K(m), h: 0, e: OUTER }));

// Coarse terrain beyond the detailed chunks, so the view reaches the horizon.
// `step` divides N exactly, so faces meet without gaps; `sink` lowers the ring under the finer one inside it.
function meshFar(here: V3, inner: number, outer: number, origin: V3, FAR_STEP: number, sink: number) {
  const b = new Buf(origin);
  const cosOuter = Math.cos(outer / R0 + FACE_RADIUS);
  // Grid points by their shared key, so faces meet and normals run on across face edges.
  const cache = new Map<number, [V3, V3]>();
  const vn = new Map<number, V3>();
  const list: [number, number, number][] = [];
  const vert = (f: number, x: number, y: number): number => {
    const { key, dir } = gridPoint(f, x, y);
    if (!cache.has(key)) cache.set(key, [at(dir, BOTTOM + SEA + height(dir) - sink), groundColor(dir, FAR_STEP < 8)]);
    return key;
  };
  const face = (a: number, bb: number, c: number) => {
    const pa = cache.get(a)![0], pb = cache.get(bb)![0], pc = cache.get(c)![0];
    let cr = cross(sub(pb, pa), sub(pc, pa));
    if (dot(cr, pa) < 0) cr = [-cr[0], -cr[1], -cr[2]];
    for (const k of [a, bb, c]) { const s0 = vn.get(k) ?? [0, 0, 0]; vn.set(k, [s0[0] + cr[0], s0[1] + cr[1], s0[2] + cr[2]]); }
    list.push([a, bb, c]);
  };
  for (let f = 0; f < 6; f++) {
    if (dot(FACE_CENTRES[f], here) < cosOuter) continue;
    for (let x = 0; x < N; x += FAR_STEP)
      for (let y = 0; y < N; y += FAR_STEP) {
        const d = R0 * Math.acos(Math.min(1, dot(gridPoint(f, x + FAR_STEP / 2, y + FAR_STEP / 2).dir, here)));
        if (d < inner || d > outer) continue;
        const k00 = vert(f, x, y), k10 = vert(f, x + FAR_STEP, y), k11 = vert(f, x + FAR_STEP, y + FAR_STEP), k01 = vert(f, x, y + FAR_STEP);
        face(k00, k10, k11);
        face(k00, k11, k01);
      }
  }
  b.block = 1;
  for (const [a, bb, c] of list) {
    const v = [a, bb, c].map((k) => cache.get(k)![0]);
    const ns = [a, bb, c].map((k) => norm(vn.get(k)!));
    const cs = [a, bb, c].map((k) => cache.get(k)![1]);
    const fnr = cross(sub(v[1], v[0]), sub(v[2], v[0]));
    if (dot(fnr, v[0]) < 0) b.tri3([v[0], v[2], v[1]], [ns[0], ns[2], ns[1]], NO_EDGES, [cs[0], cs[2], cs[1]]);
    else b.tri3(v, ns, NO_EDGES, cs);
  }
  return b.out();
}

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.t === "edits") {
    for (const [k, block] of m.list as [number, number][]) world.set(Math.floor(k / LAYERS), k % LAYERS, block);
  } else if (m.t === "chunk") {
    const out = meshChunk(m.f, m.ci, m.cj, m.origin);
    (self as unknown as Worker).postMessage({ t: "chunk", id: m.id, key: m.key, ...out }, [out.pos.buffer, out.nor.buffer, out.col.buffer, out.blk.buffer, out.edg.buffer, out.tex.buffer]);
  } else if (m.t === "far") {
    const out = meshFar(m.here, m.inner, m.outer, m.origin, m.step, m.sink);
    (self as unknown as Worker).postMessage({ t: "far", id: m.id, ...out }, [out.pos.buffer, out.nor.buffer, out.col.buffer, out.blk.buffer, out.edg.buffer, out.tex.buffer]);
  }
};

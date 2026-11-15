import * as THREE from "three";
import { BOTTOM, FACE_CENTRES, N, R0, type V3, center, colId, corners, cross, decode, dot, isWall, lattice, locate, neighbors, norm } from "../sim/grid";
import { AIR, BLOCK_COLORS, BLOCK_NAMES, DARK_PATCH, DARK_REGOLITH, ICE, LIGHT_REGOLITH, PEAK, ROCK, SHIP, column, fromSouthPole, slopeIn, surfaceHeight } from "../sim/terrain";
import { FULL, GROUND, World, key } from "../sim/world";
import { INKED, STYLES, comicPass, styleTerrain, styleUniform } from "./styles";

const CHUNK = 16;
const VIEW = Number(new URLSearchParams(location.hash.slice(1)).get("view")) || 170; // detailed terrain radius, metres
const FAR = 1500; // coarse terrain radius
const LUNAR_DAY = 3600; // seconds of game time
const GAME_DAY = 1200; // 24 game hours
const GRAVITY = 1.62;
const WALK = 1; // cells per second, as in the design
const RUN = 14 / 3.6; // test tool: 14 km/h
const JUMP = 2.05; // a tap clears one block
const JUMP_BOOST = 2.3; // holding Space pushes on for 0.4 s: two blocks
const JUMP_HOLD = 0.4;
const RADIUS = 0.3, HEIGHT = 1.8, EYE = 1.62;
const REACH = 5;
const COLLECT_TIME = 2;
const EARTH: V3 = norm([1, 0, -0.03]);
const SLOTS = [LIGHT_REGOLITH, DARK_REGOLITH, ROCK, ICE, 0, 0, 0, 0, 0];
const SAVE_KEY = "moon-step1-v3"; // v3: smooth ground
// Flashlight modes: reach is where the beam is still clearly visible on a wall facing you.
// Light falls off gentler than the inverse square so that both the near ground and a wall
// 1 km away fit on screen, as an eye adapted to the dark would see them.
const FLASH_DECAY = 0.6, FLASH_FAR = 0.2;
// Shift+F: lamp power. Full is half the first version's power; reach shrinks with it.
const POWER = [{ name: "full", k: 0.5 }, { name: "low", k: 0.2 }, { name: "very low", k: 0.1 }];
const reachOf = (mode: { reach: number }, k: number) => mode.reach * k ** (1 / FLASH_DECAY);
const FLASH = [
  { name: "off", angle: 0.42, penumbra: 0.35, reach: 0 },
  { name: "narrow", angle: 0.42, penumbra: 0.35, reach: 1000 },
  { name: "wide", angle: 0.65, penumbra: 0.5, reach: 600 },
  { name: "widest", angle: 0.95, penumbra: 0.6, reach: 400 },
];

const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const tangent = (v: V3, up: V3): V3 => add(v, up, -dot(v, up));
const rotate = (v: V3, axis: V3, ang: number): V3 => {
  const c = Math.cos(ang), s = Math.sin(ang), k = dot(axis, v), x = cross(axis, v);
  return [v[0] * c + x[0] * s + axis[0] * k * (1 - c), v[1] * c + x[1] * s + axis[1] * k * (1 - c), v[2] * c + x[2] * s + axis[2] * k * (1 - c)];
};
const vec = (v: V3) => new THREE.Vector3(v[0], v[1], v[2]);

// ---------- renderer and scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, preserveDrawingBuffer: true }) // kept for bug report screenshots;
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap; // soft edges keep shadow outlines smooth
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, 14000);
addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

const sun = new THREE.DirectionalLight(0xfff6e8, 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
// The light sits 1500 m toward the sun: shadows come from up to 1450 m away, as in the sunlight check.
Object.assign(sun.shadow.camera, { left: -230, right: 230, top: 230, bottom: -230, near: 50, far: 1800 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.0001;
sun.shadow.normalBias = 0.25; // smooth slopes at a grazing sun need more, or they show stripes
scene.add(sun, sun.target);
scene.add(new THREE.AmbientLight(0x8899bb, 0.04)); // faint fill; a hemisphere light would point one way on a sphere
const flashlight = new THREE.SpotLight(0xfff1d6, 0, 0, 0.42, 0.35, FLASH_DECAY);
// Hills and walls block the beam, so it cannot light the far side of a rise.
flashlight.castShadow = true;
flashlight.shadow.mapSize.set(2048, 2048);
Object.assign(flashlight.shadow.camera, { near: 0.3, far: 1300 });
flashlight.shadow.bias = -0.0002;
flashlight.shadow.normalBias = 0.15;
scene.add(flashlight, flashlight.target);

const sky = new THREE.Group();
{
  const n = 4000, pts = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const z = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - z * z);
    pts.set([r * Math.cos(a) * 10000, r * Math.sin(a) * 10000, z * 10000], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pts, 3));
  sky.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x9a9a9a, size: 1.4, sizeAttenuation: false })));
}
// The sun is a sprite: it always faces the camera, so it stays round at the edge of the view.
const sunDisc = (() => {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,253,240,1)");
  grad.addColorStop(0.24, "rgba(255,251,232,1)");
  grad.addColorStop(0.27, "rgba(255,240,200,0.35)");
  grad.addColorStop(1, "rgba(255,230,180,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthWrite: false }));
  // The disc fills 0.255 of the sprite's half-width; the real sun is 0.53° across.
  sprite.scale.setScalar((2 * 10000 * Math.tan((0.267 * Math.PI) / 180)) / 0.255);
  return sprite;
})();
// The Earth is a flat disc turned to the camera every frame, so it stays round at the edge of the
// view, shaded as a lit ball. 1.9° across, as seen from the Moon.
const earthSun = { value: new THREE.Vector3(1, 0, 0) };
const earth = new THREE.Mesh(
  new THREE.PlaneGeometry(2, 2),
  new THREE.ShaderMaterial({
    uniforms: { uSun: earthSun },
    vertexShader: "varying vec2 vUv;\n#include <common>\n#include <logdepthbuf_pars_vertex>\nvoid main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n#include <logdepthbuf_vertex>\n}",
    fragmentShader: "uniform vec3 uSun; varying vec2 vUv;\n#include <common>\n#include <logdepthbuf_pars_fragment>\nvoid main() {\n#include <logdepthbuf_fragment>\n  float r2 = dot(vUv, vUv); if (r2 > 1.0) discard;\n  vec3 n = vec3(vUv, sqrt(1.0 - r2));\n  vec3 col = vec3(0.08, 0.2, 0.62) * max(dot(n, uSun), 0.0) * 1.1 + vec3(0.002, 0.004, 0.01);\n  gl_FragColor = vec4(col, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}",
    depthWrite: false,
  }),
);
earth.scale.setScalar(10000 * Math.tan((0.95 * Math.PI) / 180));
earth.position.copy(vec(scale(EARTH, 10000)));
sky.add(sunDisc, earth);
scene.add(sky);

// ---------- world and meshing ----------
const world = new World();
// Both sides cast shadows: with the sun on the horizon, back faces alone leave gaps.
const terrainMat = new THREE.MeshLambertMaterial({ vertexColors: true, shadowSide: THREE.DoubleSide });
terrainMat.onBeforeCompile = styleTerrain;
// Coarse terrain: the shader cuts a hole round the player where the detailed chunks are.
// It also casts shadows: with the sun near the horizon, a shadow can come from a kilometre away.
const farMat = new THREE.MeshLambertMaterial({ vertexColors: true, shadowSide: THREE.DoubleSide });
const farDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
const farUniforms = { uCenter: { value: new THREE.Vector3() }, uHole: { value: VIEW - 8 } };
const cutHole = (sh: THREE.WebGLProgramParametersWithUniforms) => {
  Object.assign(sh.uniforms, farUniforms);
  sh.vertexShader = sh.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vWorld;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  sh.fragmentShader = sh.fragmentShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vWorld;\nuniform vec3 uCenter;\nuniform float uHole;")
    .replace("void main() {", "void main() {\n  if (distance(vWorld, uCenter) < uHole) discard;");
};
farDepth.onBeforeCompile = cutHole;
farMat.onBeforeCompile = (sh) => { cutHole(sh); styleTerrain(sh); };
const workers: Worker[] = [];
const busy: number[] = [];
const WORKERS = Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
for (let w = 0; w < WORKERS; w++) {
  // The single-file build hands over the worker's code as a blob URL.
  const worker = new Worker((globalThis as { MOON_WORKER_URL?: string }).MOON_WORKER_URL ?? "dist/mesher.worker.js", { type: "module" });
  worker.onmessage = (e) => onMeshed(w, e.data);
  workers.push(worker);
  busy.push(0);
}
const broadcastEdits = (list: [number, number][]) => workers.forEach((w) => w.postMessage({ t: "edits", list }));

interface Chunk { f: number; ci: number; cj: number; origin: V3; mesh?: THREE.Mesh; want: number; have: number; queued: boolean }
const chunks = new Map<string, Chunk>();
const chunkKey = (f: number, ci: number, cj: number) => `${f},${ci},${cj}`;
const faceChunkCentres: (V3[] | undefined)[] = [];
const PER_SIDE = Math.ceil((N + 1) / CHUNK);
function chunkCentres(f: number): V3[] {
  let list = faceChunkCentres[f];
  if (!list) {
    list = [];
    for (let ci = 0; ci < PER_SIDE; ci++)
      for (let cj = 0; cj < PER_SIDE; cj++) {
        const i = Math.min(N, ci * CHUNK + 8), j = Math.min(N - i, cj * CHUNK + 8);
        list.push(ci * CHUNK + cj * CHUNK <= N ? lattice(f, i, j, N - i - j) : [0, 0, 0]);
      }
    faceChunkCentres[f] = list;
  }
  return list;
}

let jobId = 0;
const queue: Chunk[] = [];
function request(c: Chunk) {
  c.want = ++jobId;
  if (!c.queued) { c.queued = true; queue.push(c); }
}
function pump(here: V3) {
  queue.sort((a, b) => dot(b.origin, here) - dot(a.origin, here));
  while (queue.length) {
    let w = 0;
    for (let i = 1; i < WORKERS; i++) if (busy[i] < busy[w]) w = i;
    if (busy[w] >= 2) break;
    const c = queue.shift()!;
    c.queued = false;
    busy[w]++;
    workers[w].postMessage({ t: "chunk", id: c.want, key: chunkKey(c.f, c.ci, c.cj), f: c.f, ci: c.ci, cj: c.cj, origin: c.origin });
  }
}

let farMesh: THREE.Mesh | undefined;
let farAt: V3 | null = null;
let farPending = false;
function onMeshed(w: number, m: { t: string; id: number; key?: string; pos: Float32Array; nor: Float32Array; col: Float32Array; blk: Float32Array; edg: Float32Array }) {
  busy[w]--;
  if (m.t === "far") {
    farPending = false;
    const geo = geometry(m);
    if (farMesh) { scene.remove(farMesh); farMesh.geometry.dispose(); }
    farMesh = new THREE.Mesh(geo, farMat);
    farMesh.customDepthMaterial = farDepth;
    farMesh.castShadow = true;
    farMesh.position.copy(vec(farAt!));
    scene.add(farMesh);
    return;
  }
  const c = chunks.get(m.key!);
  if (!c || m.id < c.have) return;
  c.have = m.id;
  if (c.mesh) { scene.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh = undefined; }
  if (m.pos.length === 0) return;
  c.mesh = new THREE.Mesh(geometry(m), terrainMat);
  c.mesh.position.copy(vec(c.origin));
  c.mesh.castShadow = c.mesh.receiveShadow = true;
  scene.add(c.mesh);
}
function geometry(m: { pos: Float32Array; nor: Float32Array; col: Float32Array; blk: Float32Array; edg: Float32Array }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(m.nor, 3));
  g.setAttribute("color", new THREE.BufferAttribute(m.col, 3));
  g.setAttribute("block", new THREE.BufferAttribute(m.blk, 1));
  g.setAttribute("edge", new THREE.BufferAttribute(m.edg, 3));
  g.computeBoundingSphere();
  return g;
}

function updateChunks(here: V3) {
  const reach = Math.cos(VIEW / R0 + 0.66);
  const keep = Math.cos((VIEW + 40) / R0);
  const want = Math.cos((VIEW + 12) / R0);
  for (let f = 0; f < 20; f++) {
    if (dot(FACE_CENTRES[f], here) < reach) continue;
    const list = chunkCentres(f);
    for (let n = 0; n < list.length; n++) {
      if (dot(list[n], here) < want) continue;
      const ci = Math.floor(n / PER_SIDE), cj = n % PER_SIDE, k = chunkKey(f, ci, cj);
      if (!chunks.has(k)) {
        const c: Chunk = { f, ci, cj, origin: scale(list[n], R0), want: 0, have: 0, queued: false };
        chunks.set(k, c);
        request(c);
      }
    }
  }
  for (const [k, c] of chunks) {
    if (dot(norm(c.origin), here) >= keep) continue;
    if (c.mesh) { scene.remove(c.mesh); c.mesh.geometry.dispose(); }
    chunks.delete(k);
    const qi = queue.indexOf(c);
    if (qi >= 0) queue.splice(qi, 1);
  }
  if (!farPending && (!farAt || R0 * Math.acos(Math.min(1, dot(norm(farAt), here))) > 250)) {
    farPending = true;
    farAt = scale(here, R0);
    workers[0].postMessage({ t: "far", id: 0, here, inner: 0, outer: FAR, origin: farAt });
    busy[0]++;
  }
}

function remeshAround(col: number) {
  for (const x of [col, ...neighbors(col)]) {
    const [f, i, j] = decode(x);
    const c = chunks.get(chunkKey(f, Math.floor(i / CHUNK), Math.floor(j / CHUNK)));
    if (c) request(c);
  }
}

// ---------- the ship ----------
const shipCol = locate(SHIP);
const shipBase = BOTTOM + surfaceHeight(SHIP);
{
  const g = new THREE.Group();
  const hull = new THREE.MeshLambertMaterial({ color: 0xc9ccd1 });
  const dark = new THREE.MeshLambertMaterial({ color: 0x3a3d42 });
  const pts = [[0, 1.2], [1.7, 1.2], [1.9, 2], [1.9, 5], [1.3, 6.6], [0.5, 7.4], [0, 7.6]].map(([x, y]) => new THREE.Vector2(x, y));
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 32), hull);
  g.add(body);
  for (let a = 0; a < 4; a++) {
    const ang = (a * Math.PI) / 2 + Math.PI / 4;
    const top = new THREE.Vector3(Math.cos(ang) * 1.7, 1.9, Math.sin(ang) * 1.7);
    const foot = new THREE.Vector3(Math.cos(ang) * 2.6, 0.1, Math.sin(ang) * 2.6);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, top.distanceTo(foot)), dark);
    leg.position.copy(top).add(foot).multiplyScalar(0.5);
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().sub(foot).normalize());
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.4, 0.12, 16), dark);
    pad.position.set(Math.cos(ang) * 2.6, 0.06, Math.sin(ang) * 2.6);
    g.add(leg, pad);
  }
  const hatch = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.5, 0.12), new THREE.MeshLambertMaterial({ color: 0x23262b, emissive: 0x332200 }));
  hatch.position.set(0, 2.9, 1.9);
  g.add(hatch);
  g.traverse((o) => { o.castShadow = o.receiveShadow = true; });
  g.position.copy(vec(scale(SHIP, shipBase)));
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vec(SHIP));
  scene.add(g);
}

// ---------- the astronaut ----------
// A stylized 1.8 m spacesuit, seen in the third-person view (V) to judge sizes.
const suit = new THREE.Group();
const limbs: Record<"armL" | "armR" | "legL" | "legR", THREE.Group> = {} as never;
{
  const white = new THREE.MeshLambertMaterial({ color: 0xe9e9e4 });
  const grey = new THREE.MeshLambertMaterial({ color: 0x8a8d92 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xd8a032, metalness: 0.9, roughness: 0.25 });
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.3, 6, 16), white);
  torso.scale.set(1.15, 1, 0.8);
  torso.position.y = 1.2;
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 16), white);
  helmet.position.y = 1.62;
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 12, -Math.PI * 0.35, Math.PI * 0.7, Math.PI * 0.3, Math.PI * 0.35), gold);
  visor.position.set(0, 1.62, 0.035);
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.55, 0.2), grey);
  pack.position.set(0, 1.25, -0.27);
  suit.add(torso, helmet, visor, pack);
  const limb = (name: keyof typeof limbs, x: number, y: number, r: number, l: number, end: THREE.Mesh) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 4, 12), white);
    m.position.y = -(l / 2 + r * 0.6);
    end.position.y = -(l + r);
    pivot.add(m, end);
    suit.add(pivot);
    limbs[name] = pivot;
  };
  const glove = () => new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 8), grey);
  const boot = () => { const b = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.1, 0.28), grey); b.geometry.translate(0, 0.02, 0.05); return b; };
  limb("armL", 0.3, 1.4, 0.075, 0.45, glove());
  limb("armR", -0.3, 1.4, 0.075, 0.45, glove());
  limb("legL", 0.12, 0.92, 0.1, 0.7, boot());
  limb("legR", -0.12, 0.92, 0.1, 0.7, boot());
  suit.traverse((o) => {
    o.castShadow = o.receiveShadow = true;
    // The lamp sits on the helmet: the suit casts no shadow in its own beam.
    o.onBeforeShadow = (_r, obj, _c, shadowCamera) => { if (shadowCamera === flashlight.shadow.camera) obj.modelViewMatrix.makeScale(0, 0, 0); };
  });
  suit.visible = false;
  scene.add(suit);
}
let thirdPerson = false, stride = 0;
let facing: V3 = [1, 0, 0]; // the suit turns to where it moves
function poseSuit(dt: number, up: V3) {
  const vh = tangent(player.vel, up);
  const speedH = len(vh);
  let swing = 0, arm = 0;
  if (player.grounded) {
    stride += (speedH / 0.9) * dt * Math.PI;
    const amp = Math.min(0.75, speedH * 0.45);
    swing = Math.sin(stride) * amp;
    arm = swing * 0.8;
  }
  const tuck = player.grounded ? 0 : 0.35;
  limbs.legL.rotation.x = swing - tuck;
  limbs.legR.rotation.x = -swing - tuck * 0.5;
  limbs.armL.rotation.x = -arm - tuck * 0.6;
  limbs.armR.rotation.x = arm - tuck * 0.6;
  limbs.armL.rotation.z = 0.12 + tuck * 0.5;
  limbs.armR.rotation.z = -0.12 - tuck * 0.5;
  if (speedH > 0.2) facing = norm(vh);
  facing = norm(tangent(facing, up));
  if (!(len(facing) > 0.5)) facing = player.fwd;
  const f = facing, r = cross(f, up);
  suit.matrixAutoUpdate = false;
  suit.matrix.makeBasis(vec(scale(r, -1)), vec(up), vec(f)).setPosition(vec(player.pos));
  suit.matrixWorldNeedsUpdate = true;
}

// ---------- player ----------
// Test tool: T jumps between these places in turn.
const PLACES: { name: string; at: V3; look: V3 }[] = [
  { name: "The ship", at: fromSouthPole(0.75, 22), look: PEAK },
  { name: "The peak of eternal light", at: PEAK, look: [0, 0, -1] },
  { name: "The dark plain outside the crater", at: DARK_PATCH, look: PEAK },
];
let placeIdx = 0;
let toast = "", toastTime = 0;
const player = { pos: [0, 0, 0] as V3, vel: [0, 0, 0] as V3, fwd: [1, 0, 0] as V3, pitch: 0, col: -1, grounded: false };
function spawn(i = 0) {
  const { name, at, look } = PLACES[i];
  placeIdx = i;
  player.col = locate(at);
  player.pos = scale(at, BOTTOM + world.topBelow(player.col, at, column(player.col).s) + 0.01);
  player.vel = [0, 0, 0];
  player.fwd = norm(tangent(add(look, at, -1), at));
  player.pitch = 0.15;
  toast = name;
  toastTime = 3;
}
spawn();

const inventory = new Map<number, number>();
let selected = 0;
let time = 0; // game seconds
let speed = 1;
let radiation = 0;
let flashMode = 1, powerMode = 0;

// ---------- save ----------
let dirty = false;
try {
  const raw = localStorage.getItem(SAVE_KEY);
  if (raw) {
    const s = JSON.parse(raw);
    world.load(s.edits);
    for (const [b, n] of s.inv) inventory.set(b, n);
    player.pos = s.pos; player.fwd = s.fwd; time = s.time; radiation = s.radiation;
    player.col = locate(norm(player.pos));
  }
} catch { /* no save, or storage blocked */ }
broadcastEdits([...world.edits]);

// Viewpoint for automated screenshots: #az=0&d=85&yaw=0&pitch=-10&t=900 (azimuth and yaw in degrees).
const view = new URLSearchParams(location.hash.slice(1));
const testView = view.has("d");
if (testView) {
  const dir = fromSouthPole((Number(view.get("az") ?? 0) * Math.PI) / 180, Number(view.get("d")));
  player.col = locate(dir);
  player.pos = scale(dir, BOTTOM + world.topBelow(player.col, dir, column(player.col).s) + 0.01);
  // Yaw 0 faces the peak; standing on the peak, it faces away from the pole.
  const toPeak = tangent(add(PEAK, dir, -1), dir);
  player.fwd = norm(len(toPeak) > 1e-5 ? toPeak : tangent(add(dir, [0, 0, -1], -1), dir));
  player.fwd = norm(rotate(player.fwd, dir, (-Number(view.get("yaw") ?? 0) * Math.PI) / 180));
  player.pitch = (Number(view.get("pitch") ?? 0) * Math.PI) / 180;
  time = Number(view.get("t") ?? 0);
  if (view.has("flash")) flashMode = Number(view.get("flash")) % FLASH.length;
  if (view.get("tp") === "1") thirdPerson = true;
  setTimeout(() => (help.style.display = "none"));
}
function save() {
  if (!dirty) return;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ edits: [...world.edits], inv: [...inventory], pos: player.pos, fwd: player.fwd, time, radiation }));
    dirty = false;
  } catch { /* storage blocked: play on without saving */ }
}
setInterval(save, 5000);
addEventListener("beforeunload", save);

// ---------- input ----------
const keys = new Set<string>();
let locked = false;
let holding = false;
let holdTime = 0;
let holdKey = "";
// Test conveniences: Q walks on by itself (Shift+Q runs), E collects without holding the mouse button.
let cruise = 0;
let autoCollect = false;
const canvas = renderer.domElement;
const help = document.getElementById("help")!;
canvas.addEventListener("click", () => canvas.requestPointerLock());
help.addEventListener("click", () => canvas.requestPointerLock());
document.addEventListener("pointerlockchange", () => {
  locked = document.pointerLockElement === canvas;
  help.style.display = locked ? "none" : "flex";
  holding = false;
});
addEventListener("contextmenu", (e) => e.preventDefault());
addEventListener("mousemove", (e) => {
  if (!locked) return;
  const up = norm(player.pos);
  player.fwd = norm(rotate(player.fwd, up, -e.movementX * 0.0022));
  player.pitch = Math.max(-1.55, Math.min(1.55, player.pitch - e.movementY * 0.0022));
});
addEventListener("mousedown", (e) => {
  if (!locked) return;
  if (e.button === 0) { holding = true; holdTime = 0; }
  if (e.button === 2) {
    if (target) place();
    else {
      const eye = add(player.pos, norm(player.pos), EYE);
      const { hit } = cast(eye, camDir(), VIEW);
      if (hit) walkTo(hit, e.shiftKey);
    }
  }
});
addEventListener("mouseup", (e) => { if (e.button === 0) holding = false; });
addEventListener("keydown", (e) => {
  // Test tool: Ctrl+1..7 (or Alt+1..7) switch the look of the ground.
  if ((e.ctrlKey || e.altKey) && /^Digit[1-7]$/.test(e.code)) {
    e.preventDefault();
    setStyle(Number(e.code.slice(5)) - 1);
    return;
  }
  keys.add(e.code);
  if (["KeyW", "KeyA", "KeyS", "KeyD", "Space", "KeyQ", "KeyT"].includes(e.code)) route = [];
  if (e.code.startsWith("Digit") && e.code !== "Digit0") selected = Number(e.code.slice(5)) - 1;
  if (e.code === "KeyF") {
    if (e.shiftKey) powerMode = (powerMode + 1) % POWER.length;
    else flashMode = (flashMode + 1) % FLASH.length;
    const fm = FLASH[flashMode];
    toast = fm.reach ? `Flashlight: ${fm.name}, power ${POWER[powerMode].name}, reach ${Math.round(reachOf(fm, POWER[powerMode].k))} m` : "Flashlight: off";
    toastTime = 2.5;
  }
  if (e.code === "KeyV" && !e.repeat) thirdPerson = !thirdPerson;
  if (e.code === "KeyQ") {
    const want = e.shiftKey ? RUN : WALK;
    cruise = cruise === want ? 0 : want;
  }
  if (e.code === "KeyE" && locked) autoCollect = !autoCollect;
  if (e.code === "KeyT") { spawn((placeIdx + 1) % PLACES.length); dirty = true; }
  if (e.code === "BracketRight") speed = Math.min(600, speed * 10);
  if (e.code === "BracketLeft") speed = Math.max(1, speed / 10);
  if (e.code === "KeyK") { for (const b of [LIGHT_REGOLITH, DARK_REGOLITH, ROCK, ICE]) inventory.set(b, (inventory.get(b) ?? 0) + 20); dirty = true; }
  if (e.code === "KeyN" && !locked && confirm("Start a new world? Your changes are lost.")) {
    try { localStorage.removeItem(SAVE_KEY); } catch { /* storage blocked */ }
    location.reload();
  }
});
addEventListener("keyup", (e) => keys.delete(e.code));

const camDir = () => norm(add(scale(player.fwd, Math.cos(player.pitch)), norm(player.pos), Math.sin(player.pitch)));

// ---------- picking ----------
interface Cell { col: number; layer: number }
let target: Cell | null = null;
let placeAt: Cell | null = null;
// The first cell along a ray that holds ground or a block, and the empty cell just before it.
function cast(eye: V3, dir: V3, reach: number): { hit: Cell | null; before: Cell | null } {
  let col = player.col, before: Cell | null = null;
  for (let t = 0.02; t < reach; t += t < REACH ? 0.03 : 0.08) {
    const p = add(eye, dir, t);
    const d = norm(p);
    col = locate(d, col);
    if (isWall(col)) return { hit: null, before: null };
    const h = len(p) - BOTTOM, layer = Math.floor(h);
    if (world.solidAt(col, d, h)) return { hit: { col, layer }, before };
    if (world.fill(col, layer) !== GROUND) before = { col, layer };
  }
  return { hit: null, before: null };
}
function pick(eye: V3, dir: V3) {
  const { hit, before } = cast(eye, dir, REACH);
  target = hit;
  placeAt = hit && before ? before : null;
}

function edit(col: number, layer: number, block: number) {
  world.set(col, layer, block);
  broadcastEdits([[key(col, layer), block]]);
  remeshAround(col);
  dirty = true;
}

function collect() {
  if (!target || target.layer <= 0) return;
  const b = world.get(target.col, target.layer);
  if (b === AIR) return;
  edit(target.col, target.layer, AIR);
  target = null;
  inventory.set(b, (inventory.get(b) ?? 0) + 1);
}

function place() {
  const b = SLOTS[selected];
  if (!placeAt || !b || (inventory.get(b) ?? 0) <= 0) return;
  // Never inside the player.
  const r = len(player.pos);
  const lo = Math.floor(r - BOTTOM), hi = Math.floor(r + HEIGHT - BOTTOM);
  if (placeAt.layer >= lo && placeAt.layer <= hi) {
    const c = center(placeAt.col);
    const d = len(add(scale(c, r), player.pos, -1));
    if (d < RADIUS + 0.6) return;
  }
  inventory.set(b, inventory.get(b)! - 1);
  edit(placeAt.col, placeAt.layer, b);
}

// ---------- auto walk (test tool) ----------
// Right click on a cell out of reach: walk there the way robots will, from cell centre to cell
// centre, turning only on a centre and only toward a hexagon side, jumping up ledges.
interface Leg { col: number; h: number; jump: number; speed: number; started: boolean }
let route: Leg[] = [];
let legTime = 0;
const JUMP_HIGH = Math.sqrt(2 * GRAVITY * 2.55); // the same height as a held jump

// The height you stand at in a column's centre, coming from height `near`; null if you cannot.
function standAt(col: number, near: number): number | null {
  if (isWall(col)) return null;
  const c = center(col);
  const g = ground(col, c, near + 2.6);
  if (g.down || g.top < near - 8) return null;
  for (const dh of [0.3, 1, HEIGHT]) if (world.solidAt(col, c, g.top + dh)) return null;
  return g.top;
}

// Middle of the side shared by a column and its neighbour number m.
function sideMid(col: number, m: number): V3 {
  const d = column(col).dirs, n = neighbors(col).length, m0 = (m + n - 1) % n;
  return norm([d[3 * (m0 + 1)] + d[3 * (m + 1)], d[3 * (m0 + 1) + 1] + d[3 * (m + 1) + 1], d[3 * (m0 + 1) + 2] + d[3 * (m + 1) + 2]]);
}

// How to get from standing at (a, ha) to the centre of neighbour m.
function move(a: number, ha: number, m: number, speed: number): Leg | null {
  const b = neighbors(a)[m];
  const hb = standAt(b, ha);
  if (hb === null) return null;
  const mid = sideMid(a, m);
  const sideA = world.topBelow(a, mid, ha + 2.6), sideB = world.topBelow(b, mid, ha + 2.6);
  const rise = hb - ha;
  const d = R0 * Math.acos(Math.min(1, dot(center(a), center(b))));
  // Smooth ground: just walk.
  if (Math.abs(sideB - sideA) <= STEP && rise <= MAX_GRADE * d) return { col: b, h: hb, jump: 0, speed, started: false };
  // Down a ledge: walk off slowly enough to land on the next centre.
  if (rise < 0 && sideB <= ha + STEP) {
    if (rise < -8) return null;
    const t = Math.sqrt((2 * -rise) / GRAVITY);
    return { col: b, h: hb, jump: 0, speed: Math.min(speed, (d / 2) / t), started: false };
  }
  // Up a ledge: jump.
  const bar = Math.max(sideB, hb) - ha;
  const v = bar + 0.15 <= (JUMP * JUMP) / (2 * GRAVITY) ? JUMP : JUMP_HIGH;
  if (bar + 0.15 > (v * v) / (2 * GRAVITY)) return null;
  if (world.solidAt(a, center(a), ha + bar + HEIGHT + 0.2)) return null;
  // Take-off speed that lands on the centre: the side stops you until your feet clear it.
  const tClear = (v - Math.sqrt(Math.max(0, v * v - 2 * GRAVITY * Math.max(0, bar - STEP)))) / GRAVITY;
  const tLand = (v + Math.sqrt(v * v - 2 * GRAVITY * rise)) / GRAVITY;
  const xe = d / 2 - RADIUS;
  let u = d / tLand;
  if (u * tClear > xe) u = (d - xe) / (tLand - tClear);
  return { col: b, h: hb, jump: v, speed: u, started: false };
}

// A* over columns: onto the cell's column when you can stand there, else to within reach of it.
function plan(from: number, h: number, goal: Cell, speed: number): Leg[] | null {
  const gp = scale(center(goal.col), BOTTOM + goal.layer + 0.5);
  const onTop = standAt(goal.col, goal.layer) !== null;
  const near = onTop ? 0 : REACH - 0.7;
  const dist = (col: number, hh: number) => (onTop ? R0 * Math.acos(Math.min(1, dot(center(col), center(goal.col)))) : len(add(scale(center(col), BOTTOM + hh + EYE), gp, -1)));
  type Node = { col: number; h: number; g: number; f: number; leg: Leg | null; prev: Node | null };
  const heap: Node[] = [];
  const push = (x: Node) => {
    heap.push(x);
    for (let i = heap.length - 1; i > 0; ) {
      const pI = (i - 1) >> 1;
      if (heap[pI].f <= heap[i].f) break;
      [heap[pI], heap[i]] = [heap[i], heap[pI]];
      i = pI;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        if (l < heap.length && heap[l].f < heap[s].f) s = l;
        if (r < heap.length && heap[r].f < heap[s].f) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]];
        i = s;
      }
    }
    return top;
  };
  const best = new Map<number, number>();
  push({ col: from, h, g: 0, f: Math.max(0, dist(from, h) - near), leg: null, prev: null });
  best.set(from, 0);
  for (let count = 0; heap.length && count < 60000; count++) {
    const x = pop();
    if (x.g > (best.get(x.col) ?? Infinity)) continue;
    if (onTop ? x.col === goal.col : dist(x.col, x.h) <= near) {
      const legs: Leg[] = [];
      for (let y: Node | null = x; y && y.leg; y = y.prev) legs.unshift(y.leg);
      return legs;
    }
    const nb = neighbors(x.col);
    for (let m = 0; m < nb.length; m++) {
      const leg = move(x.col, x.h, m, speed);
      if (!leg) continue;
      const g = x.g + 1 + (leg.jump ? 0.5 : 0);
      if (g >= (best.get(leg.col) ?? Infinity)) continue;
      best.set(leg.col, g);
      push({ col: leg.col, h: leg.h, g, f: g + Math.max(0, dist(leg.col, leg.h) - near), leg, prev: x });
    }
  }
  return null;
}

function walkTo(goal: Cell, run: boolean) {
  const speed = run ? RUN : WALK;
  const h = len(player.pos) - BOTTOM;
  const legs = plan(player.col, h, goal, speed);
  if (!legs) { route = []; toast = "No way there found"; toastTime = 2.5; return; }
  // First to the centre of the cell you stand in.
  route = [{ col: player.col, h, jump: 0, speed, started: false }, ...legs];
  legTime = 0;
  toast = `Walking there: ${legs.length} cells`;
  toastTime = 2;
}

// What the auto walk asks of the physics this step.
function autoWalk(up: V3, dt: number): { wish?: V3; jump?: { v: number; vh: V3 } } | null {
  if (!route.length) return null;
  const leg = route[0];
  legTime += dt;
  const off = tangent(add(scale(center(leg.col), len(player.pos)), player.pos, -1), up);
  const dist = len(off);
  if (!player.grounded) return null;
  if (leg.jump && !leg.started) {
    leg.started = true;
    return { jump: { v: leg.jump, vh: scale(norm(off), leg.speed) } };
  }
  if (dist < 0.03) {
    route.shift();
    legTime = 0;
    if (!route.length) { toast = "Arrived"; toastTime = 1.5; }
    return { wish: [0, 0, 0] };
  }
  if (legTime > 8) { route = []; toast = "Auto walk stuck, stopped"; toastTime = 2.5; return null; }
  leg.started = true;
  // After a jump, finish on the centre at walking speed.
  const speed = leg.jump ? WALK : leg.speed;
  return { wish: scale(norm(off), Math.min(speed, dist / dt)) };
}

// ---------- physics ----------
const STEP = 0.3; // the highest ledge you walk onto without jumping
const MAX_GRADE = Math.tan((40 * Math.PI) / 180); // steeper natural ground slides you down
let jumpHeld = 0;
let flight: V3 | null = null; // in the air the take-off velocity stays until touch-down
let sliding: V3 | null = null; // downhill direction while sliding on steep ground

// The ground under a point: its height, and whether it is natural ground too steep to stand on.
function ground(col: number, d: V3, h: number): { top: number; down: V3 | null } {
  const top = world.topBelow(col, d, h);
  const l = Math.ceil(top) - 1;
  if (world.fill(col, l) !== GROUND || top >= l + 1) return { top, down: null };
  const { grade, down } = slopeIn(column(col), d);
  return { top, down: grade > MAX_GRADE ? down : null };
}

// Material in a neighbour column next to the player: too high to step onto, and below head height.
function blocks(n: number, edge: V3, h: number): boolean {
  if (isWall(n)) return true;
  for (let l = Math.floor(h); l < h + HEIGHT - 0.05; l++) {
    const t = world.fillTop(n, l, edge);
    if (t > l && t > h + STEP) return true;
  }
  return false;
}

function step(dt: number) {
  const up = norm(player.pos);
  player.fwd = norm(tangent(player.fwd, up));
  const right = cross(player.fwd, up);
  let wish: V3 = [0, 0, 0];
  if (keys.has("KeyW")) wish = add(wish, player.fwd);
  if (keys.has("KeyS")) wish = add(wish, player.fwd, -1);
  if (keys.has("KeyD")) wish = add(wish, right);
  if (keys.has("KeyA")) wish = add(wish, right, -1);
  const run = keys.has("ShiftLeft") || keys.has("ShiftRight");
  if (len(wish) > 0) wish = scale(norm(wish), run ? RUN : WALK);
  else if (cruise) wish = scale(player.fwd, cruise);
  const auto = autoWalk(up, dt);
  if (auto?.wish) wish = auto.wish;
  let vr = dot(player.vel, up);
  let vh = tangent(player.vel, up);
  let jumped = false;
  if (player.grounded) {
    vh = wish;
    if (auto?.jump) { vr = auto.jump.v; vh = auto.jump.vh; jumpHeld = JUMP_HOLD; jumped = true; }
    else if (keys.has("Space")) { vr = JUMP; jumpHeld = 0; jumped = true; }
    if (jumped) { player.grounded = false; flight = vh; }
  } else if (sliding) {
    vh = add(vh, tangent(sliding, up), GRAVITY * 0.6 * dt);
  } else {
    // No steering in the air.
    if (!flight) flight = vh;
    vh = tangent(flight, up);
  }
  if (!player.grounded && keys.has("Space") && jumpHeld < JUMP_HOLD && vr > 0) {
    vr += JUMP_BOOST * dt;
    jumpHeld += dt;
  } else jumpHeld = JUMP_HOLD;
  vr -= GRAVITY * dt;
  player.vel = add(vh, up, vr);
  let p = add(player.pos, player.vel, dt);

  // Hexagon sides of mined and placed cells, and walls round the pentagons.
  let r = len(p);
  player.col = locate(norm(p), player.col);
  const h0 = r - BOTTOM;
  const c = center(player.col);
  const cd = column(player.col).dirs;
  const nb = neighbors(player.col);
  for (let m = 0; m < nb.length; m++) {
    const n = nb[m], m0 = (m + nb.length - 1) % nb.length;
    const k0: V3 = [cd[3 * (m0 + 1)], cd[3 * (m0 + 1) + 1], cd[3 * (m0 + 1) + 2]];
    const k1: V3 = [cd[3 * (m + 1)], cd[3 * (m + 1) + 1], cd[3 * (m + 1) + 2]];
    // The point of the shared side nearest the player.
    const e = add(k1, k0, -1);
    const t = Math.min(1, Math.max(0, dot(add(norm(p), k0, -1), e) / dot(e, e)));
    if (!blocks(n, norm(add(k0, e, t)), h0)) continue;
    const cc = scale(c, r), nn = scale(center(n), r);
    const d = norm(add(nn, cc, -1));
    const mid = scale(add(cc, nn), 0.5);
    const pen = dot(add(p, mid, -1), d) + RADIUS;
    if (pen > 0) {
      p = add(p, d, -pen);
      const vd = dot(player.vel, d);
      if (vd > 0) player.vel = add(player.vel, d, -vd);
    }
  }
  // The ship's hull.
  const off = tangent(add(p, scale(SHIP, shipBase), -1), SHIP);
  const ho = dot(add(p, scale(SHIP, shipBase), -1), SHIP);
  if (ho > -1 && ho < 7.5 && len(off) < 2.0 + RADIUS && len(off) > 1e-6) p = add(p, norm(off), 2.0 + RADIUS - len(off));

  // Floor and ceiling.
  r = len(p);
  const dir = norm(p);
  player.col = locate(dir, player.col);
  vr = dot(player.vel, dir);
  let g = ground(player.col, dir, r - BOTTOM);
  if (r - BOTTOM < g.top) {
    r = BOTTOM + g.top;
    if (vr < 0) player.vel = add(player.vel, dir, -vr);
  }
  const head = r - BOTTOM + HEIGHT;
  if (vr > 0 && world.solidAt(player.col, dir, head)) {
    r = BOTTOM + Math.floor(head) - HEIGHT - 0.001;
    player.vel = add(player.vel, dir, -vr);
  }
  let gap = r - BOTTOM - g.top;
  // Walking downhill: stay on the ground instead of hopping off it.
  if (player.grounded && !jumped && gap > 0 && gap < 0.25 && !g.down) { r -= gap; gap = 0; }
  const onGround = gap < 0.03 && dot(player.vel, dir) < 0.05; // rising off the ground is not standing on it
  if (onGround) g = ground(player.col, dir, r - BOTTOM + 0.001);
  player.grounded = onGround && !g.down;
  sliding = onGround ? g.down : null;
  if (player.grounded || sliding) flight = null;
  player.pos = scale(dir, r);
}

// ---------- HUD ----------
const $ = (id: string) => document.getElementById(id)!;
const hotbar = $("hotbar");
for (let s = 0; s < 9; s++) {
  const el = document.createElement("div");
  el.className = "slot";
  const b = SLOTS[s];
  el.innerHTML = `<span class="key">${s + 1}</span>${b ? `<span class="swatch" style="background:rgb(${BLOCK_COLORS[b].map((x) => Math.round(x * 255)).join(",")})"></span><span class="name">${BLOCK_NAMES[b]}</span>` : ""}<span class="count"></span>`;
  hotbar.appendChild(el);
}
const slotEls = [...hotbar.children] as HTMLElement[];
function hud(lit: boolean) {
  slotEls.forEach((el, s) => {
    el.classList.toggle("sel", s === selected);
    const b = SLOTS[s];
    (el.querySelector(".count") as HTMLElement).textContent = b ? String(inventory.get(b) ?? 0) : "";
  });
  const day = Math.floor(time / GAME_DAY) + 1;
  const mins = Math.floor(((time % GAME_DAY) / GAME_DAY) * 24 * 60);
  const hh = String(Math.floor(mins / 60)).padStart(2, "0"), mm = String(mins % 60).padStart(2, "0");
  const lunar = Math.floor(((time % LUNAR_DAY) / LUNAR_DAY) * 100);
  $("clock").textContent = `Day ${day} · ${hh}:${mm} · lunar day ${lunar}%${speed > 1 ? ` · time ×${speed}` : ""}`;
  $("radfill").style.width = `${radiation}%`;
  $("radfill").style.background = radiation > 70 ? "#e5484d" : "#f5a524";
  $("sunstate").textContent = lit ? "In sunlight: radiation rising" : "In shadow";
  $("sunstate").className = lit ? "lit" : "";
  const prog = $("progress");
  prog.style.display = (holding || autoCollect) && target ? "block" : "none";
  $("toast").textContent = toastTime > 0 ? toast : "";
  $("cruise").textContent = route.length ? `Auto walk: ${route.length} cells to go; W A S D stops` : cruise ? `Auto ${cruise === RUN ? "run: Shift+Q" : "walk: Q"} to stop` : "";
  prog.style.setProperty("--p", `${Math.min(1, holdTime / COLLECT_TIME) * 360}deg`);
  const pending = queue.length + busy.reduce((a, b) => a + b, 0);
  $("loading").textContent = pending > 0 ? `Loading terrain… ${pending}` : "";
  $("target").textContent = target ? BLOCK_NAMES[world.get(target.col, target.layer)] : "";
}

// ---------- looks ----------
let comic: ReturnType<typeof comicPass> | null = null;
function setStyle(v: number) {
  styleUniform.value = v;
  if (INKED.includes(v) && !comic) comic = comicPass(renderer, camera.far);
  try { localStorage.setItem("moon-style", String(v)); } catch { /* storage blocked */ }
  toast = `Look: ${STYLES[v]}`;
  toastTime = 2;
}
{
  let v = 0;
  try { v = Number(localStorage.getItem("moon-style") ?? 0) || 0; } catch { /* storage blocked */ }
  if (view.has("style")) v = Number(view.get("style"));
  setStyle(Math.min(STYLES.length - 1, Math.max(0, v)));
  toastTime = 0;
}

// ---------- main loop ----------
let last = performance.now();
let chunkTimer = 0, sunTimer = 0, lit = false, faintTimer = 0;
function frame(now: number) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;
  const gdt = dt * speed;
  toastTime -= dt;
  time += gdt;

  if (faintTimer > 0) {
    faintTimer -= dt;
    if (faintTimer <= 0) $("faint").style.display = "none";
  } else if (locked) {
    for (let t = 0; t < dt; t += 1 / 120) step(Math.min(1 / 120, dt - t));
  }

  const up = norm(player.pos);
  const eye = add(player.pos, up, EYE);
  const look = camDir();
  suit.visible = thirdPerson;
  poseSuit(dt, up);
  let cam = eye;
  if (thirdPerson) {
    // Back off along the view line, stopping short of terrain.
    let d = 0.3, col = player.col;
    for (; d < 4; d += 0.1) {
      const p = add(eye, look, -d);
      col = locate(norm(p), col);
      if (world.solidAt(col, norm(p), len(p) - BOTTOM)) break;
    }
    cam = add(eye, look, -(d - 0.3));
  }
  camera.position.copy(vec(cam));
  camera.up.copy(vec(up));
  camera.lookAt(vec(add(cam, look)));

  const theta = Math.PI + (2 * Math.PI * time) / LUNAR_DAY;
  const S: V3 = [Math.cos(theta), Math.sin(theta), 0];
  sun.position.copy(vec(add(player.pos, S, 1500)));
  sun.target.position.copy(vec(player.pos));
  sky.position.copy(camera.position);
  farUniforms.uCenter.value.copy(vec(player.pos));
  sunDisc.position.copy(vec(scale(S, 10000)));
  earth.quaternion.copy(camera.quaternion);
  earthSun.value.copy(vec(S)).applyQuaternion(camera.quaternion.clone().invert());
  const fm = FLASH[flashMode];
  flashlight.visible = fm.reach > 0;
  flashlight.intensity = POWER[powerMode].k * FLASH_FAR * fm.reach ** FLASH_DECAY;
  flashlight.distance = reachOf(fm, POWER[powerMode].k) * 1.5;
  flashlight.angle = fm.angle;
  flashlight.penumbra = fm.penumbra;
  flashlight.position.copy(vec(add(eye, cross(look, up), 0.25)));
  flashlight.target.position.copy(vec(add(eye, look, 10)));

  sunTimer -= dt;
  if (sunTimer <= 0) {
    sunTimer = 0.25;
    lit = world.rayClear(eye, S);
  }
  radiation = Math.max(0, Math.min(100, radiation + (lit ? 100 / 180 : -100 / 600) * gdt));
  if (radiation >= 100 && faintTimer <= 0) {
    faintTimer = 3;
    $("faint").style.display = "flex";
    radiation = 0;
    spawn();
  }

  pick(eye, look);
  const tk = target ? `${target.col},${target.layer}` : "";
  if (tk !== holdKey) { holdKey = tk; holdTime = 0; autoCollect = false; }
  if ((holding || autoCollect) && target) {
    holdTime += dt;
    if (holdTime >= COLLECT_TIME) { collect(); holdTime = 0; autoCollect = false; }
  } else holdTime = 0;

  chunkTimer -= dt;
  if (chunkTimer <= 0) { chunkTimer = 0.4; updateChunks(up); }
  pump(up);
  hud(lit);
  if (INKED.includes(styleUniform.value) && comic) comic.render(scene, camera, styleUniform.value >= 5 ? 1 : 0);
  else renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Debug hook for automated checks.
(window as unknown as { moon: unknown }).moon = {
  renderer, scene, sun, camera,
  player, world, chunks, inventory, keys, step, collect, place, get cruise() { return cruise; }, get autoCollect() { return autoCollect; },
  get target() { return target; }, get placeAt() { return placeAt; }, get pending() { return queue.length + busy.reduce((a, b) => a + b, 0); },
  get radiation() { return radiation; }, get lit() { return lit; },
  walkTo, grid: { locate, neighbors, center }, get route() { return route; }, get thirdPerson() { return thirdPerson; }, set thirdPerson(v: boolean) { thirdPerson = v; },
  get time() { return time; }, set time(t: number) { time = t; }, select(s: number) { selected = s; },
};

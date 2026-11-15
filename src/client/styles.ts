// Looks for the ground, switched with Ctrl+1 to Ctrl+7 (test tool): realistic grain and bumps,
// stylized low-poly, black-and-white comic ink, survey contour lines, colours painted by slope,
// pastel colours with ink outlines, and the same with smooth ground and drawn hexagon borders.
import * as THREE from "three";

export const STYLES = ["realistic", "stylized low-poly", "black-and-white comic", "survey: contour lines", "painted by slope and height", "pastel and ink", "pastel and ink, smooth"];
// The looks drawn by a pass over the finished picture.
export const INKED = [2, 5, 6];
const BOTTOM = 2030; // radius of layer 0, as in the grid
export const styleUniform = { value: 0 };

// Textures are drawn from noise in world space, so they need no texture files and no seams.
const NOISE = /* glsl */ `
uint hash3(ivec3 p) {
  uvec3 q = uvec3(p) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint n = (q.x ^ q.y ^ q.z) * 1597334673u;
  return n ^ (n >> 16);
}
float h01(ivec3 p) { return float(hash3(p)) / 4294967295.0; }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  ivec3 b = ivec3(i);
  return mix(
    mix(mix(h01(b), h01(b + ivec3(1, 0, 0)), f.x), mix(h01(b + ivec3(0, 1, 0)), h01(b + ivec3(1, 1, 0)), f.x), f.y),
    mix(mix(h01(b + ivec3(0, 0, 1)), h01(b + ivec3(1, 0, 1)), f.x), mix(h01(b + ivec3(0, 1, 1)), h01(b + ivec3(1, 1, 1)), f.x), f.y),
    f.z);
}
// Surface relief in metres, and a brightness factor, for each kind of block. fp is the size
// of a pixel on the ground: detail finer than a pixel fades out instead of flickering.
float oct(vec3 p, float k, float fp) { return mix(0.5, vnoise(p * k), clamp(1.5 - 3.0 * fp * k, 0.0, 1.0)); }
float relief(vec3 p, float blk, float fp, out float albedo) {
  if (blk > 3.5) { // ice
    float n = oct(p, 0.8, fp);
    albedo = 0.9 + 0.2 * n + 1.2 * pow(oct(p, 24.0, fp), 14.0);
    return 0.006 * n;
  }
  if (blk > 2.5) { // rock
    float n = 0.5 * oct(p, 0.5, fp) + 0.35 * oct(p, 2.3, fp) + 0.15 * oct(p, 9.0, fp);
    albedo = 0.65 + 0.7 * n;
    return 0.03 * n;
  }
  // regolith: fine dust with pebbles
  float n = 0.45 * oct(p, 0.35, fp) + 0.3 * oct(p, 1.6, fp) + 0.25 * oct(p, 7.0, fp);
  float pebble = smoothstep(0.76, 0.82, oct(p + 17.0, 5.0, fp));
  albedo = (0.8 + 0.4 * n) * (1.0 - 0.25 * pebble);
  return 0.012 * n + 0.015 * pebble;
}
vec3 bumped(vec3 surf_pos, vec3 surf_norm, float hgt, float faceDir) {
  vec2 dH = vec2(dFdx(hgt), dFdy(hgt));
  vec3 sx = dFdx(surf_pos), sy = dFdy(surf_pos);
  vec3 r1 = cross(sy, surf_norm), r2 = cross(surf_norm, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
  return normalize(abs(det) * surf_norm - grad);
}
vec3 palette(float blk) {
  if (blk > 3.5) return vec3(0.45, 0.8, 1.0);
  if (blk > 2.5) return vec3(0.42, 0.33, 0.3);
  if (blk > 1.5) return vec3(0.2, 0.18, 0.24);
  return vec3(0.78, 0.68, 0.52);
}
`;

// Shadows with one crisp, smooth edge. The shadow map is filtered over a few texels, then cut
// at the middle of the filter. With the sun on the horizon a texel stretches over metres of
// ground, and the plain filter drew its steps as jagged tone bands.
const CRISP = /* glsl */ `
#ifdef USE_SHADOWMAP
float shadowLerp(sampler2D m, vec2 size, vec2 uv, float z) {
  vec2 t = uv * size - 0.5;
  vec2 f = fract(t), b = (floor(t) + 0.5) / size, px = 1.0 / size;
  return mix(mix(texture2DCompare(m, b, z), texture2DCompare(m, b + vec2(px.x, 0.0), z), f.x),
             mix(texture2DCompare(m, b + vec2(0.0, px.y), z), texture2DCompare(m, b + px, z), f.x), f.y);
}
float crispShadow(sampler2D m, vec2 size, float intensity, float bias, float radius, vec4 coord) {
  coord.xyz /= coord.w;
  coord.z += bias;
  if (coord.x < 0.0 || coord.x > 1.0 || coord.y < 0.0 || coord.y > 1.0 || coord.z > 1.0) return 1.0;
  float s = 0.0;
  for (int i = -1; i <= 1; i++)
    for (int j = -1; j <= 1; j++) s += shadowLerp(m, size, coord.xy + vec2(float(i), float(j)) * 1.25 / size, coord.z);
  return mix(1.0 - intensity, 1.0, smoothstep(0.4, 0.6, s / 9.0));
}
#endif
`;

// Patch a terrain material: textures for style 0, flat colours and banded light for style 1.
// Style 2 keeps plain colours here; the comic pass inks the whole picture afterwards.
export function styleTerrain(sh: THREE.WebGLProgramParametersWithUniforms) {
  sh.uniforms.uStyle = styleUniform;
  sh.vertexShader = sh.vertexShader
    .replace("#include <common>", "#include <common>\nattribute float block;\nattribute vec3 edge;\nvarying vec3 vEdge;\nvarying float vBlock;\nvarying vec3 vWorldT;\nvarying vec3 vNormW;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvBlock = block;\nvEdge = edge;\nvWorldT = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvNormW = normalize(mat3(modelMatrix) * objectNormal);");
  sh.fragmentShader = sh.fragmentShader
    .replace("#include <common>", `#include <common>\nuniform int uStyle;\nvarying vec3 vEdge;\nvarying float vBlock;\nvarying vec3 vWorldT;\nvarying vec3 vNormW;\n${NOISE}`)
    .replace(
      "#include <color_fragment>",
      `#include <color_fragment>
  float albedo = 1.0;
  float blk = mod(vBlock, 16.0); // 16 and up: the cut faces of mined or placed cells
  bool natural = vBlock < 15.5;
  float hgt = relief(vWorldT, blk, length(fwidth(vWorldT)), albedo);
  if (uStyle == 0) diffuseColor.rgb *= albedo;
  else if (uStyle == 1) diffuseColor.rgb = palette(blk) * (0.9 + 0.2 * h01(ivec3(floor(vWorldT / 1.7))));
  // Height above sea level, for contour lines and height colours.
  float elev = length(vWorldT) - ${BOTTOM + 200}.0;
  float contour = 0.0;
  if (uStyle == 3) {
    // Lines only on natural ground: a flat cut lies exactly on a line and would glow all over.
    // Thin lines every metre of height, bold ones every 5 m; they fade where they would crowd.
    float w = fwidth(elev);
    float d1 = abs(fract(elev + 0.5) - 0.5) / max(w, 1e-4);
    float d5 = abs(fract(elev / 5.0 + 0.5) - 0.5) * 5.0 / max(w, 1e-4);
    if (natural) contour = max((1.0 - clamp(d1 - 0.3, 0.0, 1.0)) * clamp(1.5 - w * 4.0, 0.0, 1.0), 1.0 - clamp(d5 - 0.9, 0.0, 1.0));
    diffuseColor.rgb = blk > 3.5 ? vec3(0.62, 0.72, 0.8) : vec3(0.66);
  } else if (uStyle == 4) {
    // Flat dust is warm and light, slopes turn grey, cliffs dark brown; low ground is cooler.
    float slope = 1.0 - dot(normalize(vNormW), normalize(vWorldT));
    vec3 dust = blk > 1.5 && blk < 2.5 ? vec3(0.5, 0.46, 0.42) : vec3(0.82, 0.75, 0.62);
    vec3 c = mix(dust, vec3(0.56, 0.57, 0.62), smoothstep(0.04, 0.2, slope));
    c = mix(c, vec3(0.34, 0.27, 0.24), smoothstep(0.3, 0.55, slope));
    c *= mix(vec3(1.0), vec3(0.8, 0.88, 1.08), smoothstep(-5.0, -28.0, elev));
    c *= mix(vec3(1.0), vec3(1.08, 1.0, 0.9), smoothstep(10.0, 45.0, elev));
    if (blk > 3.5) c = vec3(0.7, 0.88, 1.0);
    diffuseColor.rgb = c * (0.9 + 0.2 * vnoise(vWorldT * 0.07));
  }`,
    )
    .replace("#include <shadowmap_pars_fragment>", `#include <shadowmap_pars_fragment>\n${CRISP}`)
    .replace(
      "#include <lights_fragment_begin>",
      `${THREE.ShaderChunk.lights_fragment_begin.replaceAll("getShadow(", "crispShadow(")}
  // How much sun reaches this point: the contour lines show only where it does not.
  float sunLit = 0.0;
  #if NUM_DIR_LIGHTS > 0
  {
    IncidentLight sunInc;
    getDirectionalLightInfo(directionalLights[0], sunInc);
    float sh = 1.0;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    DirectionalLightShadow sunSh = directionalLightShadows[0];
    sh = crispShadow(directionalShadowMap[0], sunSh.shadowMapSize, sunSh.shadowIntensity, sunSh.shadowBias, sunSh.shadowRadius, vDirectionalShadowCoord[0]);
    #endif
    sunLit = sh * saturate(dot(geometryNormal, sunInc.direction));
  }
  #endif`,
    )
    .replace(
      "#include <normal_fragment_maps>",
      `#include <normal_fragment_maps>
  if (uStyle == 0) normal = bumped(-vViewPosition, normal, hgt, faceDirection);
  if (uStyle == 1 || uStyle == 5) normal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))); // facets`,
    )
    .replace(
      "#include <opaque_fragment>",
      `if (uStyle == 1) {
    float base = max(dot(diffuseColor.rgb, vec3(0.333)), 1e-3);
    float s = dot(outgoingLight, vec3(0.333)) / base;
    float q = s < 0.015 ? 0.0 : exp2(floor(log2(s) * 1.4 + 0.5) / 1.4);
    outgoingLight = diffuseColor.rgb * q;
  }
  if (uStyle == 4) outgoingLight += diffuseColor.rgb * 0.025; // a little light in the shadows
  if (uStyle == 3) outgoingLight += vec3(0.02, 0.16, 0.2) * contour * (1.0 - smoothstep(0.0, 0.08, sunLit));
  if (uStyle == 6 && !natural) {
    // The hexagon borders of mined and placed cells: a thin line, one tone darker on lit
    // faces and one tone lighter in shadow, so it shows in every tone of the ink pass.
    float de = min(vEdge.x, min(vEdge.y, vEdge.z));
    float line = (1.0 - smoothstep(0.0, 1.4 * fwidth(de), de)) * clamp(2.0 - length(vViewPosition) / 60.0, 0.0, 1.0);
    float lo = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722)) * 1.1;
    vec3 marked = lo > 0.2 ? outgoingLight * min(0.4, 0.12 / lo) : lo > 0.04 ? outgoingLight * 0.12 : lo > 0.006 ? outgoingLight * 0.1 : outgoingLight + vec3(0.012);
    outgoingLight = mix(outgoingLight, marked, line);
  }
  #include <opaque_fragment>`,
    );
}

// The comic pass: the scene is drawn to a texture, then turned into ink: white where lit,
// halftone dots in the half-light, hatching in the dark, solid black in shadow, and outlines
// where the distance jumps.
export function comicPass(renderer: THREE.WebGLRenderer, far: number) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
  target.depthTexture = new THREE.DepthTexture(size.x, size.y, THREE.FloatType);
  const mat = new THREE.ShaderMaterial({
    uniforms: { tColor: { value: target.texture }, tDepth: { value: target.depthTexture }, uPx: { value: new THREE.Vector2(1 / size.x, 1 / size.y) }, uLogFar: { value: Math.log2(far + 1) }, uScale: { value: renderer.getPixelRatio() }, uMode: { value: 0 } },
    vertexShader: "varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform sampler2D tColor, tDepth;
      uniform vec2 uPx;
      uniform float uLogFar, uScale;
      uniform int uMode; // 0 black-and-white comic, 1 pastel and ink
      varying vec2 vUv;
      float dist(vec2 uv) { return exp2(texture2D(tDepth, uv).x * uLogFar) - 1.0; }
      float lum(vec2 uv) { return dot(texture2D(tColor, uv).rgb, vec3(0.2126, 0.7152, 0.0722)) * 1.1; }
      // Far away the light is averaged over a patch that grows with distance before it is cut
      // into tones, so distant ground shows large forms instead of countless specks. Only
      // pixels at about the same distance count, so ridges keep their outline. The average is
      // taken over the logarithm, as the tones are spaced.
      float lumFar(vec2 uv, float d0, float l0) {
        float r = clamp((d0 - 40.0) / 30.0, 0.0, 8.0) * uScale;
        if (r < 0.75) return l0;
        float sum = log2(l0 + 0.002), w = 1.0;
        for (int k = 0; k < 20; k++) {
          float a = float(k) * 2.39996;
          vec2 o = vec2(cos(a), sin(a)) * r * sqrt((float(k) + 0.5) / 20.0) * uPx;
          float dk = dist(uv + o);
          if (abs(dk - d0) < 0.06 * d0) { sum += log2(lum(uv + o) + 0.002); w += 1.0; }
        }
        return exp2(sum / w) - 0.002;
      }
      void main() {
        float d0 = dist(vUv), l = lum(vUv);
        bool sky = texture2D(tDepth, vUv).x > 0.9999;
        float ink = 1.0;
        vec2 fc = gl_FragCoord.xy / uScale;
        if (sky) ink = l > 0.12 ? 1.0 : 0.0; // black sky, white stars and sun
        else if (l > 0.2) ink = 1.0;
        else if (l > 0.04) {
          // halftone: black dots that shrink as the light grows
          vec2 g = mat2(0.7071, -0.7071, 0.7071, 0.7071) * fc / 6.0;
          float r = 0.62 * sqrt(1.0 - (l - 0.04) / 0.16);
          ink = length(fract(g) - 0.5) < r ? 0.0 : 1.0;
        } else if (l > 0.006) {
          float h1 = fract((fc.x + fc.y) / 5.0) < 0.45 ? 0.0 : 1.0;
          float h2 = fract((fc.x - fc.y) / 5.0) < 0.45 ? 0.0 : 1.0;
          ink = l > 0.018 ? h1 : min(h1, h2);
        } else ink = 0.0;
        // Outlines where the distance jumps between neighbouring pixels.
        float e = 0.0;
        for (int k = 0; k < 4; k++) {
          vec2 o = (k == 0 ? vec2(1.5, 0.0) : k == 1 ? vec2(-1.5, 0.0) : k == 2 ? vec2(0.0, 1.5) : vec2(0.0, -1.5)) * uPx * uScale;
          float dk = dist(vUv + o);
          e = max(e, abs(dk - d0) / min(dk, d0));
        }
        bool edge = e > 0.06 && d0 < 2000.0;
        if (edge) ink = 0.0;
        gl_FragColor = vec4(vec3(ink), 1.0);
        if (uMode == 1) {
          // Four flat tones from cream to indigo, keeping a little of each surface's own hue.
          vec3 col = texture2D(tColor, vUv).rgb * 1.1;
          vec3 hue = clamp(col / max(l, 1e-4), 0.6, 1.5);
          if (!sky) l = lumFar(vUv, d0, l);
          vec3 tone = l > 0.2 ? vec3(0.98, 0.94, 0.84) : l > 0.04 ? vec3(0.87, 0.67, 0.56) : l > 0.006 ? vec3(0.34, 0.33, 0.56) : vec3(0.11, 0.1, 0.25);
          vec3 c = sky ? (l > 0.12 ? vec3(1.0, 0.97, 0.9) : vec3(0.0)) : tone * mix(vec3(1.0), hue, 0.35);
          if (edge) c = vec3(0.04, 0.03, 0.09);
          gl_FragColor = vec4(c, 1.0);
        }
      }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  return {
    render(draw: () => void, mode: number) {
      mat.uniforms.uMode.value = mode;
      const s = renderer.getDrawingBufferSize(new THREE.Vector2());
      if (s.x !== target.width || s.y !== target.height) {
        target.setSize(s.x, s.y);
        mat.uniforms.uPx.value.set(1 / s.x, 1 / s.y);
        mat.uniforms.uScale.value = renderer.getPixelRatio();
      }
      renderer.setRenderTarget(target);
      draw();
      renderer.setRenderTarget(null);
      renderer.render(scene, cam);
    },
  };
}

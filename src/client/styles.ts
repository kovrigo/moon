// Looks for the ground, close to the block games: pixel textures on every cell, whose texels
// line up with the block edges, and faces shaded by the way they face. Switched with
// Ctrl+1 to Ctrl+3 (test tool):
// 1 pixel blocks: 16 texels per block, the sun's hard light and black lunar shadows;
// 2 pixel blocks with ink: the same textures, light in three flat tones, outlines in ink;
// 3 chunky and soft: 8 texels per block, more fill light in the shadows, darker block corners.
import * as THREE from "three";

export const STYLES = ["pixel blocks", "pixel blocks with ink", "chunky and soft"];
// The looks drawn with a pass over the finished picture.
export const INKED = [1];
export const styleUniform = { value: 0 };

const PIXELS = /* glsl */ `
uint hash3(ivec3 p) {
  uvec3 q = uvec3(p) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint n = (q.x ^ q.y ^ q.z) * 1597334673u;
  return n ^ (n >> 16);
}
float h01(ivec3 p) { return float(hash3(p)) / 4294967295.0; }
// Value noise over texels, for patterns larger than one texel.
float tnoise(vec2 x, int seed) {
  vec2 i = floor(x), f = x - i;
  f = f * f * (3.0 - 2.0 * f);
  ivec2 b = ivec2(i);
  return mix(mix(h01(ivec3(b, seed)), h01(ivec3(b + ivec2(1, 0), seed)), f.x),
             mix(h01(ivec3(b + ivec2(0, 1), seed)), h01(ivec3(b + ivec2(1, 1), seed)), f.x), f.y);
}
// Brightness of one texel, about 1 on average, by kind of block. Texels are whole: every
// texel of a block has one flat shade, as in the block games.
float texel(ivec2 t, float blk, int side) {
  float r = h01(ivec3(t, side));
  if (blk > 3.5) { // ice: pale, with faint diagonal streaks
    float streak = step(0.78, fract(float(t.x + t.y) / 7.0 + 0.13 * floor(tnoise(vec2(t) / 5.0, 7) * 3.0)));
    return 0.97 + 0.1 * streak + 0.06 * (r - 0.5);
  }
  if (blk > 2.5) { // rock: cobbles in four shades
    float n = tnoise(vec2(t) / 3.0, 11 + side);
    return 0.7 + 0.16 * floor(n * 4.0) + 0.08 * (r - 0.5);
  }
  // regolith: fine grey dust with dark and light grains
  float v = 0.88 + 0.24 * floor(tnoise(vec2(t) / 2.5, 3 + side) * 3.0) / 2.0;
  if (r > 0.92) v = 0.68;
  else if (r < 0.06) v = 1.16;
  return v;
}
`;

// Patch a terrain material for the current look.
export function styleTerrain(sh: THREE.WebGLProgramParametersWithUniforms) {
  sh.uniforms.uStyle = styleUniform;
  sh.vertexShader = sh.vertexShader
    .replace("#include <common>", "#include <common>\nattribute float block;\nattribute vec3 edge;\nattribute vec3 tex;\nvarying vec3 vEdge;\nvarying float vBlock;\nvarying vec3 vTex;\nvarying vec3 vWorldT;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvBlock = block;\nvEdge = edge;\nvTex = tex;\nvWorldT = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  sh.fragmentShader = sh.fragmentShader
    .replace("#include <common>", `#include <common>\nuniform int uStyle;\nvarying vec3 vEdge;\nvarying float vBlock;\nvarying vec3 vTex;\nvarying vec3 vWorldT;\n${PIXELS}`)
    .replace("#include <shadowmap_pars_fragment>", `#include <shadowmap_pars_fragment>\n${CRISP}`)
    .replace("#include <lights_fragment_begin>", THREE.ShaderChunk.lights_fragment_begin.replaceAll("getShadow(", "crispShadow("))
    .replace(
      "#include <color_fragment>",
      `#include <color_fragment>
  float blk = mod(vBlock, 16.0); // 16 and up: the cut faces of mined or placed cells
  bool natural = vBlock < 15.5;
  float kind = vTex.z + 0.5; // 0 up, 1 and 2 sideways, 3 down, 4 far terrain without texture
  // Pixel texture, fading to the average where texels get smaller than a pixel.
  vec2 tc = vTex.xy * (uStyle == 2 ? 8.0 : 16.0);
  float fade = kind > 4.0 ? 0.0 : clamp(2.0 - 1.2 * max(length(dFdx(tc)), length(dFdy(tc))), 0.0, 1.0);
  int side = kind < 1.0 || kind > 3.0 ? 0 : 1;
  diffuseColor.rgb *= mix(1.0, texel(ivec2(floor(tc)), blk, side), fade);
  // Shade by the way a face faces, as the block games do: tops full, sides darker, the two
  // side directions a little different. Natural slopes shade smoothly with their steepness.
  vec3 upV = normalize((viewMatrix * vec4(normalize(vWorldT), 0.0)).xyz);
  float face = natural ? mix(0.74, 1.0, smoothstep(0.35, 0.95, abs(dot(normalize(vNormal), upV))))
             : kind < 1.0 ? 1.0 : kind < 2.0 ? 0.82 : kind < 3.0 ? 0.68 : 0.55;
  diffuseColor.rgb *= face;
  // The edge of a mined or placed cell: distance to the nearest border, in the triangle.
  float de = natural ? 1.0 : min(vEdge.x, min(vEdge.y, vEdge.z));
  float nearBy = clamp(2.0 - length(vViewPosition) / 60.0, 0.0, 1.0);
  if (uStyle == 2 && !natural) diffuseColor.rgb *= 1.0 - 0.32 * (1.0 - smoothstep(0.0, 0.3, de)) * nearBy; // darker block corners`,
    )
    .replace(
      "#include <opaque_fragment>",
      `// Fill light in the shadows, from the Earth and the bright ground round about.
  outgoingLight += diffuseColor.rgb * (uStyle == 2 ? vec3(0.05, 0.06, 0.09) : vec3(0.022, 0.024, 0.03));
  if (uStyle == 1) {
    // Three flat tones near by; far away the light stays smooth, so it shows large forms.
    float base = max(dot(diffuseColor.rgb, vec3(0.333)), 1e-3);
    float s = dot(outgoingLight, vec3(0.333)) / base;
    float q = s < 0.03 ? 0.16 : s < 0.25 ? 0.45 : 1.0;
    q = mix(q, s, smoothstep(80.0, 200.0, length(vViewPosition)));
    outgoingLight = diffuseColor.rgb * q;
    // Block borders in ink on mined and placed cells.
    float line = (1.0 - smoothstep(1.2 * fwidth(de), 2.4 * fwidth(de), de)) * nearBy;
    outgoingLight = mix(outgoingLight, vec3(0.02, 0.02, 0.03), natural ? 0.0 : line);
  }
  #include <opaque_fragment>`,
    );
}

// Shadows with one crisp, smooth edge. The shadow map is filtered over a few texels, then cut
// at the middle of the filter. With the sun on the horizon a texel stretches over metres of
// ground, and the plain filter drew its steps as jagged bands.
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

// The ink pass: the scene is drawn to a texture, then copied with dark outlines where the
// distance jumps between neighbouring pixels.
export function comicPass(renderer: THREE.WebGLRenderer, far: number) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
  target.depthTexture = new THREE.DepthTexture(size.x, size.y, THREE.FloatType);
  const mat = new THREE.ShaderMaterial({
    uniforms: { tColor: { value: target.texture }, tDepth: { value: target.depthTexture }, uPx: { value: new THREE.Vector2(1 / size.x, 1 / size.y) }, uLogFar: { value: Math.log2(far + 1) }, uScale: { value: renderer.getPixelRatio() } },
    vertexShader: "varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform sampler2D tColor, tDepth;
      uniform vec2 uPx;
      uniform float uLogFar, uScale;
      varying vec2 vUv;
      float dist(vec2 uv) { return exp2(texture2D(tDepth, uv).x * uLogFar) - 1.0; }
      void main() {
        float d0 = dist(vUv);
        vec3 c = texture2D(tColor, vUv).rgb;
        float e = 0.0;
        for (int k = 0; k < 4; k++) {
          vec2 o = (k == 0 ? vec2(1.0, 0.0) : k == 1 ? vec2(-1.0, 0.0) : k == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0)) * uPx * uScale;
          float dk = dist(vUv + o);
          e = max(e, abs(dk - d0) / min(dk, d0));
        }
        if (e > 0.05 && d0 < 2000.0) c = vec3(0.0);
        gl_FragColor = vec4(c, 1.0);
        // The texture holds light before tone mapping, as the screen would get it.
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    depthTest: false,
    depthWrite: false,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  return {
    render(draw: () => void) {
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

import * as THREE from 'three'

// Procedural surface detail, done in shaders so there are no texture downloads:
// - printed PLA: 0.28 mm layer lines on walls, 45° top-surface lines, satin roughness
// - tenji (tactile paving) domes embossed on the plate top, bevel highlight on the hex edge
// - concrete/terrazzo floor
// The floor plates also carry the scroll-driven motion: footstep waves, independent steps,
// focus fade. Shared uniforms (U) are mutated by the scene every frame.

export const IMPACTS = 12

export function sharedUniforms () {
  return {
    uTime: { value: 0 },
    uWave: { value: 0 },
    uDepth: { value: 1 },
    uSeam: { value: 0 },
    uIndiv: { value: 0 },
    uSplit: { value: 0 },
    uFocus: { value: 0 },
    uTileGlow: { value: 0 },
    uSignal: { value: new THREE.Color(0xFFC21A) },
    uImp: { value: Array.from({ length: IMPACTS }, () => new THREE.Vector4(0, 0, -99, 0)) }
  }
}

// footstep waves, amplified 4x (strength); the plates also sink 4x deeper while the waves run (uDepth)
export const WAVE_GAIN = 4

// Same maths on the CPU (for the single real tile and the floating readouts)
export function waveAt (x, z, time, imps) {
  let a = 0
  for (const im of imps) {
    const dt = time - im.z
    if (dt < 0 || dt > 2.4) continue
    const r = Math.hypot(x - im.x, z - im.y)
    const front = dt * 0.55
    a += im.w * WAVE_GAIN * (Math.exp(-(((r - front) / 0.08) ** 2)) * Math.exp(-dt * 1.6) * 0.7 + Math.exp(-r * r / 0.0025) * Math.exp(-dt * 3.0))
  }
  return Math.min(1, a)
}

export function pulseAt (sx, sy, time) {
  const period = 1.8 + 3.4 * sx
  const tau = ((time + sy * period) % period + period) % period
  return tau < 0.1 ? tau / 0.1 : Math.exp(-(tau - 0.1) * 4.5)
}

export function stepIndex (sx, sy, time) {
  const period = 1.8 + 3.4 * sx
  return Math.floor((time + sy * period) / period)
}

const GLSL_FIELD = /* glsl */`
  uniform float uTime;
  uniform float uWave;
  uniform float uDepth;
  uniform float uSeam;
  uniform float uIndiv;
  uniform float uSplit;
  uniform float uFocus;
  uniform vec4 uImp[${IMPACTS}];
  float waveAt (vec2 p) {
    float a = 0.0;
    for (int i = 0; i < ${IMPACTS}; i++) {
      vec4 im = uImp[i];
      float dt = uTime - im.z;
      if (dt < 0.0 || dt > 2.4) continue;
      float r = distance(p, im.xy);
      float front = dt * 0.55;
      float ring = (r - front) / 0.08;
      a += im.w * 4.0 * (exp(-ring * ring) * exp(-dt * 1.6) * 0.7 + exp(-r * r / 0.0025) * exp(-dt * 3.0));
    }
    return min(a, 1.0);
  }
  float pulseAt (vec2 s) {
    float period = 1.8 + 3.4 * s.x;
    float tau = mod(uTime + s.y * period, period);
    return tau < 0.1 ? tau / 0.1 : exp(-(tau - 0.1) * 4.5);
  }
  float focusFade (vec2 c) {
    return clamp(uFocus * 2.3 - length(c) * 0.95, 0.0, 1.0);
  }
`

const GLSL_SURFACE = /* glsl */`
  varying vec3 vObjPos;
  varying vec3 vObjN;
  float hexSdf (vec2 p) { vec2 q = abs(p); return max(q.y, q.x * 0.8660254 + q.y * 0.5) - 0.05; }
`

// kind: 'plate' (domes on top + layer lines), 'print' (layer lines only)
// motion: 'floor' (instanced plates: press/fade/split), 'prism' (instanced base blocks: fade/split), null
export function patchSurface (material, U, { kind = 'print', motion = null, led = false } = {}) {
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        ${GLSL_FIELD}
        ${motion === 'floor' ? 'attribute vec2 aSeed;' : ''}
        varying vec3 vObjPos;
        varying vec3 vObjN;
        varying float vGlow;
        varying float vFade;
        uniform float uTileGlow;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vObjPos = position;
        vObjN = normal;
        vGlow = uTileGlow;
        vFade = 0.0;
        #ifdef USE_INSTANCING
          vec2 c = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
          float fade = focusFade(c);
          vFade = fade;
          ${motion === 'floor'
            ? `float pr = clamp(waveAt(c) * uWave + pulseAt(aSeed) * uIndiv, 0.0, 1.0);
               vGlow = pr * (1.0 - fade);
               transformed.y -= 0.018 * pr * uDepth;`
            : ''}
          transformed.y -= fade * 0.1;
          transformed.xz += c * uSplit * 0.07;
        #endif`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        ${GLSL_SURFACE}
        uniform vec3 uSignal;
        varying float vGlow;
        varying float vFade;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 nObj = normalize(vObjN);
          vec3 add = vec3(0.0);
          float rough = 0.0;
          float mm = 1000.0;
          ${kind === 'plate'
            ? `if (nObj.y > 0.9 && vObjPos.y > 0.0695) {
                 vec2 p = vObjPos.xz * mm;
                 vec2 cell = floor(p / 11.0 + 0.5) * 11.0;
                 vec2 dv = p - cell;
                 float r = length(dv);
                 float dome = smoothstep(3.5, 2.4, r);
                 float inside = -hexSdf(vObjPos.xz) * mm;
                 float keep = smoothstep(4.0, 6.5, inside)
                   * smoothstep(5.5, 7.5, length(p - vec2(0.0, 40.0)))
                   * smoothstep(5.5, 7.5, length(p - vec2(0.0, -40.0)));
                 add.xz += dv / 3.5 * dome * keep * 1.1;
                 float bev = 1.0 - smoothstep(0.0, 1.8, inside);
                 add.xz += normalize(vObjPos.xz + 1e-5) * bev * 1.6;
                 rough += sin((p.x + p.y) * 6.9813) * 0.07 * (1.0 - dome * keep);
                 rough -= dome * keep * 0.12;
               } else`
            : ''}
          if (abs(nObj.y) < 0.45) {
            float l = sin(vObjPos.y * mm * 22.44);
            add.y += l * 0.22;
            rough += l * 0.06;
          }
          vec3 nW = normalize(nObj + add);
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
          roughnessFactor = clamp(roughnessFactor + rough, 0.06, 1.0);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${led
          ? `{
               float top = step(0.0692, vObjPos.y);
               float d = length(vObjPos.xz * 1000.0 - vec2(0.0, 40.0));
               totalEmissiveRadiance += uSignal * smoothstep(2.7, 1.7, d) * top * vGlow * 9.0;
               totalEmissiveRadiance += uSignal * smoothstep(16.0, 0.0, d) * top * vGlow * 0.10;
             }`
          : ''}
        diffuseColor.rgb *= 1.0 - vFade;
        totalEmissiveRadiance *= 1.0 - vFade;`)
  }
  material.customProgramCacheKey = () => `surface-${kind}-${motion}-${led}`
  return material
}

// Dark grout ribbons between the hexes; carries the footstep wave as light.
export function groutMaterial (U) {
  const m = new THREE.MeshStandardMaterial({ color: 0x060607, roughness: 0.9, metalness: 0, side: THREE.DoubleSide })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        ${GLSL_FIELD}
        attribute vec2 aCell;
        varying vec2 vW;
        varying float vFadeG;
        varying float vG;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vW = (modelMatrix * vec4(position, 1.0)).xz;
        vFadeG = max(focusFade(vW), uSplit);
        // light the outline with its own tile's press (same sum as the plate), not the ring itself
        vG = clamp(waveAt(aCell) * uWave, 0.0, 1.0) * uSeam;
        transformed.y -= vFadeG * 0.1;`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        ${GLSL_FIELD}
        uniform vec3 uSignal;
        varying vec2 vW;
        varying float vFadeG;
        varying float vG;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float g = vG * (1.0 - vFadeG);
        totalEmissiveRadiance += uSignal * g * 1.25;`)
  }
  m.customProgramCacheKey = () => 'grout'
  return m
}

// Polished concrete with terrazzo flecks
export function concreteMaterial () {
  const m = new THREE.MeshStandardMaterial({ color: 0x17181B, roughness: 0.8, metalness: 0 })
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix * vec4(position, 1.0)).xz;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vGW;
        float h21 (vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vnoise (vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float n = vnoise(vGW * 9.0) * 0.5 + vnoise(vGW * 31.0) * 0.3 + vnoise(vGW * 97.0) * 0.2;
        // terrazzo: sparse round aggregate, anti-aliased, faded out where it would shimmer
        vec2 g = vGW * 170.0;
        vec2 id = floor(g);
        vec2 f = fract(g) - 0.5 - (vec2(h21(id), h21(id + 3.7)) - 0.5) * 0.5;
        float r = length(f);
        float aa = fwidth(r);
        float sz = 0.1 + 0.12 * h21(id + 9.1);
        float fleck = (1.0 - smoothstep(sz - aa, sz + aa, r)) * step(0.72, h21(id + 1.3)) * (1.0 - smoothstep(0.03, 0.12, aa));
        diffuseColor.rgb *= 0.86 + n * 0.24;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.11, 0.12) * (0.7 + 0.6 * h21(id + 5.3)), fleck * 0.3);
        // studio falloff: a pool of light around the tile
        diffuseColor.rgb *= mix(1.0, 0.3, smoothstep(0.12, 1.1, length(vGW)));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (vnoise(vGW * 14.0) - 0.5) * 0.25, 0.3, 1.0);`)
  }
  m.customProgramCacheKey = () => 'concrete'
  return m
}

// Soft contact shadow decal (radial falloff, drawn once into a small canvas)
export function contactShadowTexture () {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')
  const grd = g.createRadialGradient(64, 64, 8, 64, 64, 64)
  grd.addColorStop(0, 'rgba(0,0,0,0.85)')
  grd.addColorStop(0.55, 'rgba(0,0,0,0.35)')
  grd.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = grd
  g.fillRect(0, 0, 128, 128)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

// Film grain + vignette, applied after tone mapping
export const GrainShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAmount: { value: 0.045 }, uVignette: { value: 0.42 } },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main () { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAmount;
    uniform float uVignette;
    varying vec2 vUv;
    float h (vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main () {
      vec4 c = texture2D(tDiffuse, vUv);
      float g = h(vUv * vec2(1931.0, 1097.0) + fract(uTime * 7.13)) - 0.5;
      c.rgb += g * uAmount;
      vec2 d = vUv - 0.5;
      c.rgb *= 1.0 - dot(d, d) * uVignette * 2.0;
      gl_FragColor = c;
    }`
}

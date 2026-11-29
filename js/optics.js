// REALISM PLAN Phase 4: scope optics. Everything here is seen only by the scope camera (layer 4).
// - scopeLook(material, kind): adds to a three.js Standard/Physical material
//   * the scope light's fall-off: inverse square, 1 at 20 mm (D0), 4× at 10 mm, ¼ at 40 mm (no change for room lights),
//   * saline haze: a little light lost with depth and a faint warm veil (only while the scope renders: OPT_U.uScope),
//   * tissue detail drawn in the shader from the 3D position (no texture files): colour, small bumps, shine.
//     kinds: 'cartilage' pearly white, smooth, faint fibrillation; 'bone' ivory, pitted; 'meniscus' whiter with
//     circumferential fibres; 'ligament' (ACL/PCL) white-pink, longitudinal fibres, sheath vessels;
//     'soft' (synovium villi, fat pad lobules: colour from js/soft.js); 'plain' (scan parts: fall-off + haze only).
// - wetMaterial(): MeshPhysicalMaterial with a clear coat = the wet film (tight highlights from the tip light).
// - Saline: floating particles around the lens (GPU, wrap around the camera) and now and then small rising bubbles.
// - Phase 5 (js/look.js, tune.html): applyLook() sets tissue colours, shine, detail strength, light fall-off power
//   and haze colour from settings.look.
// - Meter: auto-exposure. The scope picture is shrunk to 32×32 on the GPU and read back without stalling
//   (readRenderTargetPixelsAsync); js/scope.js turns the light up/down to keep the centre-weighted mean steady.
// Code in metres; the user sees mm.
import * as THREE from 'three';

export const D0_M = 0.02;               // light reference distance: brightness 1 at 20 mm
const DMIN_M = 0.002;                   // closer than 2 mm the light does not get brighter (it would be infinite)
const TEX_M = 0.024;                    // the vessel picture covers 24 × 24 mm

/** Uniforms shared by every scope material (set by js/scope.js each frame). */
export const OPT_U = {
  uScope: { value: 0 },                 // 1 while the scope camera renders (haze), 0 for the room view
  uHaze: { value: 0.4 },                // saline haze strength 0..1
  uHazeCol: { value: new THREE.Color(1.0, 0.62, 0.42) },   // warm, slightly blood-tinged
  uLightK: { value: 1 },                // light power × exposure gain (1 = normal), for the haze veil
  uFallExp: { value: 2 },               // Phase 5: light fall-off power (2 = inverse square)
  uDetail: { value: 1 },                // Phase 5: tissue detail strength (fibres, villi, bumps), 1 = as built
  uFill: { value: 0 },                  // Phase 5: fill light = tip light bounced around the joint (0..1 of the direct light)
  uVesTex: { value: null },             // vessel texture (vesselTexture())
  uVesScale: { value: 1 / TEX_M },
};

/** Tissue kinds: material settings (colour = linear multiplier base, roughness, clear coat roughness). */
export const LOOKS = {
  cartilage: { id: 1, color: '#f4f3ee', roughness: 0.32, ccR: 0.07 },
  bone: { id: 2, color: '#eadfc6', roughness: 0.62, ccR: 0.2, cc: 0.6 },
  meniscus: { id: 3, color: '#f7f6f1', roughness: 0.38, ccR: 0.08 },
  ligament: { id: 4, color: '#f1e3dc', roughness: 0.42, ccR: 0.1 },
  soft: { id: 5, color: '#ffffff', roughness: 0.48, ccR: 0.09 },
  plain: { id: 0 },
};

// ---------- GLSL ----------
const FRAG_HEAD = /* glsl */`
uniform float uHaze, uLightK, uDetail, uFill;
uniform vec3 uHazeCol;
uniform sampler2D uVesTex;
uniform float uVesScale;
varying vec3 vObj;
varying vec3 vObjN;
float sHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float sNoise(vec3 x) {                       // value noise, 0..1
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(sHash(i), sHash(i + vec3(1, 0, 0)), f.x), mix(sHash(i + vec3(0, 1, 0)), sHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(sHash(i + vec3(0, 0, 1)), sHash(i + vec3(1, 0, 1)), f.x), mix(sHash(i + vec3(0, 1, 1)), sHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float scopeTri(vec3 p, vec3 n) {             // vessel picture (red channel) on the 3 axes
  vec3 w = pow(abs(n), vec3(4.0)); w /= (w.x + w.y + w.z + 1e-5);
  return texture2D(uVesTex, p.yz).r * w.x + texture2D(uVesTex, p.zx).r * w.y + texture2D(uVesTex, p.xy).r * w.z;
}
vec3 scopeBump(vec3 n, vec3 pos, float h) {  // bump from a height h (metres) by screen derivatives (Mikkelsen)
  vec3 dpx = dFdx(pos), dpy = dFdy(pos);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  vec3 nn = abs(det) * n - g;
  return dot(nn, nn) > 1e-30 ? normalize(nn) : n;
}
void scopeDetail(out vec3 c, out float h, out float rm) {
  vec3 p = vObj * 1000.0;                    // mm
  c = vec3(1.0); h = 0.0; rm = 1.0;
#if SCOPE_KIND == 1
  // cartilage: pearly white (faint blue / ivory patches), smooth, faint fibrillation
  float lo = sNoise(p * 0.12), fib = sNoise(p * vec3(1.2, 4.0, 1.2)) * 0.7 + sNoise(p * 7.0) * 0.3;
  c = mix(vec3(0.95, 0.975, 1.03), vec3(1.03, 0.985, 0.92), lo) * (0.975 + 0.025 * fib);
  h = (sNoise(p * 0.5) - 0.5) * 0.00004 + (fib - 0.5) * 0.000008;   // gentle waves + very faint fibrillation
  rm = 0.92 + 0.15 * fib;
#elif SCOPE_KIND == 2
  // bare bone: ivory-yellow, pitted
  float n1 = sNoise(p * 0.9), n2 = sNoise(p * 3.1);
  c = vec3(1.0, 0.95, 0.86) * (0.92 + 0.08 * n1) * (1.0 - 0.08 * smoothstep(0.65, 0.85, n2));
  h = (n1 * 0.7 + n2 * 0.3 - 0.5) * 0.00005;
  rm = 1.0 + 0.2 * n2;
#elif SCOPE_KIND == 3
  // meniscus: circumferential fibres (rings around its centre, wavy), stronger in places
  vec3 r = p - uMenC * 1000.0;
  float hh = dot(r, uMenU), rad = length(r - hh * uMenU), w = sNoise(p * 0.15) * 2.5;
  float f = sNoise(vec3(rad * 2.2 + w, hh * 2.2, 0.5)) * 0.65 + sNoise(vec3(rad * 5.0 + w, hh * 5.0, 3.5)) * 0.35;
  float br = 0.6 + 0.4 * sNoise(p * 0.4);
  c = vec3(1.0, 0.995, 0.985) * (1.0 - 0.1 * f * br);
  h = (f - 0.5) * br * 0.0001;
  rm = 0.9 + 0.25 * f;
#elif SCOPE_KIND == 4
  // ACL / PCL: longitudinal fibres along the band, white-pink, small vessels in the sheath
  vec3 r = p - uLigC * 1000.0;
  float a = dot(r, uLigAx); vec3 q = r - a * uLigAx;
  float w = sNoise(p * 0.2) * 1.5;
  float f = sNoise(q * 2.4 + vec3(w, 0.0, -w) + uLigAx * a * 0.06) * 0.65 + sNoise(q * 5.5 + uLigAx * a * 0.12) * 0.35;
  c = vec3(1.0, 0.95, 0.93) * (0.9 + 0.1 * f);
  float ves = scopeTri(vObj * uVesScale * 0.7, normalize(vObjN)) * smoothstep(0.35, 0.7, sNoise(p * 0.25));   // in patches
  c = mix(c, vec3(0.78, 0.36, 0.34), ves * 0.35);
  h = (f - 0.5) * 0.00012;
  rm = 0.9 + 0.2 * f;
#elif SCOPE_KIND == 5
  // soft tissue: synovial villi (small rounded bumps, redder tips); fat pad lobules (soft.js gives the colour)
  float v1 = sNoise(p * 1.5), v2 = sNoise(p * 3.6), vil = v1 * v1 * 0.7 + v2 * 0.3, syn = 1.0 - vFat;
  c = mix(vec3(1.0), vec3(1.08, 0.8, 0.8), vil * 0.5 * syn);
  h = syn * (vil - 0.4) * 0.00025 + vFat * (sNoise(p * 0.45) - 0.5) * 0.0004;
  rm = 0.85 + 0.3 * v2;
#endif
}`;

/** The light fall-off for scope materials: (D0 / d)^uFallExp, 2 = inverse square (three.js' own is clamped below 100 mm). */
function falloffChunk() {
  const old = 'float distanceFalloff = 1.0 / max( pow( lightDistance, decayExponent ), 0.01 );';
  const src = THREE.ShaderChunk.lights_pars_begin;
  if (!src.includes(old)) { console.warn('optics: light fall-off line not found (three.js changed)'); return src; }
  return src.replace(old, `float distanceFalloff = uScope > 0.5 ? pow( ${D0_M.toFixed(4)} / max( lightDistance, ${DMIN_M.toFixed(4)} ), uFallExp )
    : 1.0 / max( pow( lightDistance, decayExponent ), 0.01 );`);
}

/**
 * Add the scope look to a MeshStandard/MeshPhysical material. kind = key of LOOKS.
 * own = extra uniforms of this material (e.g. uMenC/uMenU for a meniscus, uLigC/uLigAx for a ligament).
 * before(shader) runs first (js/soft.js puts its push + colour in there).
 */
export function scopeLook(mat, kind, own = {}, before = null) {
  const id = LOOKS[kind].id, decl = Object.entries(own).map(([k, u]) => `uniform ${u.value.isVector3 ? 'vec3' : 'float'} ${k};`).join('\n');
  mat.onBeforeCompile = sh => {
    if (before) before(sh);
    Object.assign(sh.uniforms, OPT_U, own);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj;\nvarying vec3 vObjN;')
      .replace('#include <project_vertex>', 'vObj = position; vObjN = normal;\n#include <project_vertex>');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uScope, uFallExp;')
      // after all other declarations (js/soft.js adds vFat etc. after <common>)
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n#define SCOPE_KIND ${id}\n${decl}\n${FRAG_HEAD}`)
      .replace('#include <lights_pars_begin>', falloffChunk())
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        if (uScope > 0.5) {                     // saline: light lost with depth + faint warm veil from the tip light
          float dz = length(vViewPosition);
          // fill: the tip light bounced off the white joint surfaces lights every side a little (same fall-off, no shine)
          vec3 lit = gl_FragColor.rgb + diffuseColor.rgb * (uFill * ${(0.6 / Math.PI).toFixed(4)} * uLightK * pow(${D0_M.toFixed(4)} / max(dz, ${DMIN_M.toFixed(4)}), uFallExp));
          vec3 cc = lit * mix(1.0, exp(-dz / 0.06), uHaze)
            + uHazeCol * (uLightK * uHaze * 0.05 * (1.0 - exp(-dz / 0.01)));
          // camera highlight roll-off ("knee"): above 0.6 brightness is compressed instead of clipped
          gl_FragColor.rgb = mix(cc, 0.6 + 0.4 * (1.0 - exp(-(cc - 0.6) / 0.4)), step(0.6, cc));
        }`);
    if (!id) return;                            // 'plain': fall-off + haze only
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\nvec3 sdC; float sdH, sdR;\nscopeDetail(sdC, sdH, sdR);\n' +
        'sdC = max(mix(vec3(1.0), sdC, uDetail), vec3(0.0)); sdH *= uDetail; sdR = max(mix(1.0, sdR, uDetail), 0.05);\ndiffuseColor.rgb *= sdC;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * sdR, 0.03, 1.0);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = scopeBump(normal, -vViewPosition, sdH);')
      .replace('#include <clearcoat_normal_fragment_begin>', '#include <clearcoat_normal_fragment_begin>\n#ifdef USE_CLEARCOAT\nclearcoatNormal = normalize(mix(clearcoatNormal, normal, 0.6));\n#endif');   // no clear coat (dry): no line
  };
  mat.customProgramCacheKey = () => `scope-look-${kind}${before ? '-pre' : ''}`;
  mat.userData.look = kind;
  return mat;
}

/** A wet tissue material (MeshPhysicalMaterial, clear coat = the film of saline). */
export function wetMaterial(kind, opts = {}) {
  const L = LOOKS[kind];
  return new THREE.MeshPhysicalMaterial({ color: opts.color || L.color, roughness: L.roughness, metalness: 0,
    clearcoat: L.cc ?? 1, clearcoatRoughness: L.ccR, side: opts.side ?? THREE.FrontSide });
}

/** Wet look on/off for every scope material (clear coat 0 = dry), with the default shine. */
export function setWet(materials, on) { applyLook(materials, null, on); }

/**
 * Phase 5: the tuned look (settings.look, js/look.js) on the scope materials: tissue colour (cartilage, bone, meniscus,
 * ligament; soft tissue colours are set by js/soft.js), wet film strength, highlight size, roughness; and for all scope
 * materials: detail strength, light fall-off power, haze colour. look = null: as built (v9.0).
 */
export function applyLook(materials, look, wet = true) {
  const film = look ? look.filmPct / 100 : 1, spot = look ? look.spotPct / 100 : 1, rough = look ? look.roughPct / 100 : 1;
  for (const m of materials) {
    const kind = m.userData.look, L = LOOKS[kind];
    if (!m.isMeshPhysicalMaterial || !L || !L.id) continue;
    if (kind !== 'soft') m.color.set(look && look[kind] ? look[kind] : L.color);
    m.clearcoat = wet ? Math.min(1, (L.cc ?? 1) * film) : 0;
    m.clearcoatRoughness = Math.min(1, Math.max(0.01, L.ccR * spot));
    m.roughness = Math.min(1, Math.max(0.03, L.roughness * rough));
  }
  OPT_U.uFallExp.value = look ? look.falloff : 2;
  OPT_U.uDetail.value = look ? look.detailPct / 100 : 1;
  OPT_U.uFill.value = look ? look.fillPct / 100 : 0;
  OPT_U.uHazeCol.value.set(look ? look.haze : '#ffcead');
}

/** Main axis (unit) and centre of a geometry's points (power iteration on the covariance), scan frame. */
export function mainAxis(geo) {
  const P = geo.attributes.position, n = P.count, c = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) c.add(v.fromBufferAttribute(P, i));
  c.divideScalar(Math.max(1, n));
  const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(P, i).sub(c);
    const a = [v.x, v.y, v.z];
    for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) C[r * 3 + k] += a[r] * a[k];
  }
  let x = new THREE.Vector3(1, 0.7, 0.3).normalize();
  for (let it = 0; it < 40; it++) {
    x = new THREE.Vector3(C[0] * x.x + C[1] * x.y + C[2] * x.z, C[3] * x.x + C[4] * x.y + C[5] * x.z, C[6] * x.x + C[7] * x.y + C[8] * x.z).normalize();
  }
  return { c, ax: x };
}

/** Vessel (red), lobule septa (green) and mottling (blue) picture, 512 px, tiles seamlessly. Made once, shared. */
let vesTex = null;
export function vesselTexture() {
  if (vesTex) return vesTex;
  const S = 512, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d'), img = g.createImageData(S, S), d = img.data;
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  // lobules: distance to the nearest two of 40 points (wrapping); septa where they are about equal
  const P = Array.from({ length: 40 }, () => [rnd() * S, rnd() * S]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let f1 = 1e9, f2 = 1e9;
    for (const p of P) {
      const dx = Math.min(Math.abs(x - p[0]), S - Math.abs(x - p[0])), dy = Math.min(Math.abs(y - p[1]), S - Math.abs(y - p[1]));
      const r = Math.hypot(dx, dy);
      if (r < f1) { f2 = f1; f1 = r; } else if (r < f2) f2 = r;
    }
    const k = 4 * (y * S + x);
    d[k + 1] = 255 * Math.max(0, 1 - (f2 - f1) / 5);
    d[k + 2] = 128 + 60 * Math.sin(x * 0.11 + Math.sin(y * 0.07) * 3) * Math.sin(y * 0.13 + Math.sin(x * 0.05) * 2);
    d[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // vessels: branching, wandering lines, drawn 9 times (shifted by the tile size) so the picture tiles
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';
  const seg = [];
  const grow = (x, y, a, w, n) => {
    for (let i = 0; i < n; i++) {
      const x2 = x + Math.cos(a) * 9, y2 = y + Math.sin(a) * 9;
      seg.push([x, y, x2, y2, w]);
      x = x2; y = y2; a += (rnd() - 0.5) * 0.6; w *= 0.985;
      if (w > 1.2 && rnd() < 0.12) grow(x, y, a + (rnd() < 0.5 ? 1 : -1) * (0.5 + rnd() * 0.6), w * 0.6, Math.floor(n * 0.6));
    }
  };
  for (let i = 0; i < 9; i++) grow(rnd() * S, rnd() * S, rnd() * 6.28, 3 + rnd() * 4, 30 + Math.floor(rnd() * 25));
  for (const [x1, y1, x2, y2, w] of seg) for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
    g.strokeStyle = `rgba(255,0,0,${Math.min(1, 0.45 + w / 8)})`;
    g.lineWidth = w;
    g.beginPath(); g.moveTo(x1 + ox, y1 + oy); g.lineTo(x2 + ox, y2 + oy); g.stroke();
  }
  vesTex = new THREE.CanvasTexture(cv);
  vesTex.wrapS = vesTex.wrapT = THREE.RepeatWrapping;
  vesTex.colorSpace = THREE.NoColorSpace;      // data, not a photo
  vesTex.anisotropy = 4;
  OPT_U.uVesTex.value = vesTex;
  return vesTex;
}

/** Fisheye lens: angle off the lens axis (radians) at picture radius r (0..1, 1 = edge of the circle).
 *  k = 0: equidistant (angle ∝ radius); k > 0: stronger barrel (r ∝ sin(kθ)); k < 0: toward no distortion (r ∝ tan(|k|θ)). */
export function lensTheta(r, k, thetaMax) {
  if (k > 1e-4) return Math.asin(Math.min(1, r * Math.sin(k * thetaMax))) / k;
  if (k < -1e-4) return Math.atan(r * Math.tan(-k * thetaMax)) / -k;
  return r * thetaMax;
}
/** Distortion slider (0..100 %) -> k for lensTheta: 0 % = no distortion, 50 % = equidistant fisheye, 100 % = strong barrel. */
export function distortK(pct, thetaMax) {
  const s = (Math.min(100, Math.max(0, pct)) - 50) / 50;
  return s < 0 ? s : s * 0.8 * (Math.PI / 2) / thetaMax;
}

// ---------- saline: floating particles + rising bubbles ----------
const BOX_M = 0.03;            // particles fill a 30 mm box that moves with the lens (they stay put in the room)
const N_PART = 90, N_BUB = 12;
const UP = new THREE.Vector3(0, 1, 0);   // room up: bubbles rise

export class Saline {
  constructor(layer) {
    this.group = new THREE.Group();
    this.group.name = 'saline';
    let seed = 11;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    // particles: position = place in the box (0..1), aSize mm, aDrift mm/s
    const pos = new Float32Array(N_PART * 3), size = new Float32Array(N_PART), drift = new Float32Array(N_PART * 3);
    for (let i = 0; i < N_PART; i++) {
      pos.set([rnd(), rnd(), rnd()], i * 3);
      size[i] = 0.04 + 0.16 * rnd() ** 2;
      drift.set([(rnd() - 0.5) * 1.6, (rnd() - 0.3) * 1.2, (rnd() - 0.5) * 1.6], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aDrift', new THREE.BufferAttribute(drift, 3));
    this.U = { uTime: { value: 0 }, uBox: { value: BOX_M }, uPx: { value: 512 }, uLightK: OPT_U.uLightK };
    this.particles = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute float aSize; attribute vec3 aDrift;
        uniform float uTime, uBox, uPx, uLightK;
        varying float vA;
        void main() {
          vec3 w = position * uBox + aDrift * 0.001 * uTime;                       // fixed in the room, drifting slowly
          vec3 rel = mod(w - cameraPosition + 0.5 * uBox, uBox) - 0.5 * uBox;        // wrapped into the box around the lens
          vec4 mv = viewMatrix * vec4(cameraPosition + rel, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = length(rel), blur = smoothstep(0.004, 0.001, d);              // very near the lens: out of focus
          vA = min(uLightK * (${(D0_M * D0_M).toExponential(4)} / max(d * d, 4e-6)) * 0.25, 0.8) * (1.0 - 0.9 * blur) * smoothstep(0.5 * uBox, 0.3 * uBox, d);
          gl_PointSize = clamp(aSize * 0.001 * uPx / max(-mv.z, 1e-4) * (1.0 + 3.0 * blur), 1.0, 40.0);
        }`,
      fragmentShader: /* glsl */`
        varying float vA;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          if (r > 1.0) discard;
          gl_FragColor = vec4(vec3(1.0, 0.94, 0.84) * (1.0 - r * r) * vA, 1.0);
        }`,
    }));
    // bubbles: position (room), aR radius (m), aA brightness 0..1 (fades in/out)
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N_BUB * 3), 3));
    bg.setAttribute('aR', new THREE.BufferAttribute(new Float32Array(N_BUB), 1));
    bg.setAttribute('aA', new THREE.BufferAttribute(new Float32Array(N_BUB), 1));
    this.bubbles = new THREE.Points(bg, new THREE.ShaderMaterial({
      uniforms: this.U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute float aR, aA;
        uniform float uPx, uLightK;
        varying float vA;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = length(mv.xyz);
          vA = aA * uLightK * (${(D0_M * D0_M).toExponential(4)} / max(d * d, 4e-6)) * 0.6;
          gl_PointSize = aA > 0.0 ? clamp(2.0 * aR * uPx / max(-mv.z, 1e-4), 2.0, 64.0) : 0.0;
        }`,
      fragmentShader: /* glsl */`
        varying float vA;
        void main() {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float r = length(q);
          if (r > 1.0) discard;
          float rim = smoothstep(0.72, 0.93, r) * (1.0 - smoothstep(0.93, 1.0, r));   // bright thin edge
          float hi = smoothstep(0.28, 0.0, length(q - vec2(-0.35, -0.35)));            // highlight of the tip light
          gl_FragColor = vec4(vec3(0.95, 0.97, 1.0) * (rim * 0.7 + hi * 1.3 + 0.04) * min(vA, 2.0), 1.0);
        }`,
    }));
    for (const o of [this.particles, this.bubbles]) { o.frustumCulled = false; o.layers.set(layer); this.group.add(o); }
    this.bub = Array.from({ length: N_BUB }, () => ({ on: false, p: new THREE.Vector3(), r: 0, v: 0, age: 0, life: 0, ph: 0 }));
    this.nextSpawn = 2;          // seconds until the next bubble group
    this.rnd = rnd;
  }

  /** Each frame. cam: scope camera (world); isSaline(worldPos) -> true if that point is in the joint fluid. */
  update(dt, cam, isSaline, rtSize) {
    const now = performance.now() / 1000;
    dt = Math.min(1, now - (this.last || now));      // real clock (bubbles keep their pace if frames drop)
    this.last = now;
    this.U.uTime.value = now % 10000;
    this.U.uPx.value = rtSize * 0.5 * cam.projectionMatrix.elements[5];
    // bubbles: a small group every 3–10 s, 8–20 mm in front of the lens, a little below, rising (room up)
    this.nextSpawn -= dt;
    if (this.nextSpawn <= 0) { this.nextSpawn = 3 + 7 * this.rnd(); this.spawn(cam, isSaline); }
    const P = this.bubbles.geometry.attributes.position, R = this.bubbles.geometry.attributes.aR, A = this.bubbles.geometry.attributes.aA;
    this.bub.forEach((b, i) => {
      if (b.on) {
        b.age += dt;
        b.p.addScaledVector(UP, b.v * dt);
        b.p.x += Math.sin(b.age * 11 + b.ph) * 0.006 * dt;                       // small wobble
        b.p.z += Math.cos(b.age * 9 + b.ph) * 0.006 * dt;
        if (b.age > b.life) b.on = false;
      }
      P.setXYZ(i, b.p.x, b.p.y, b.p.z);
      R.setX(i, b.r);
      A.setX(i, b.on ? Math.min(1, b.age / 0.15, (b.life - b.age) / 0.3) : 0);
    });
    P.needsUpdate = R.needsUpdate = A.needsUpdate = true;
  }

  /** Start a small group of bubbles in front of the lens (only in the joint fluid). Returns how many started. */
  spawn(cam, isSaline) {
    const rnd = this.rnd, o = cam.getWorldPosition(new THREE.Vector3()), f = cam.getWorldDirection(new THREE.Vector3());
    const side = new THREE.Vector3().crossVectors(f, UP).normalize();
    const c = o.clone().addScaledVector(f, 0.008 + 0.012 * rnd()).addScaledVector(side, (rnd() - 0.5) * 0.01).addScaledVector(UP, -0.005);
    let n = 0;
    for (let k = 0, want = 1 + Math.floor(rnd() * 4); k < want; k++) {
      const b = this.bub.find(x => !x.on);
      if (!b) break;
      const p = c.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.003));
      if (isSaline && !isSaline(p)) continue;
      Object.assign(b, { on: true, r: 0.00015 + 0.00045 * rnd() ** 2, v: 0.015 + 0.025 * rnd(), age: 0, life: 1.5 + 1.5 * rnd(), ph: rnd() * 6.28 });
      b.p.copy(p);
      n++;
    }
    return n;
  }

  /** Bubbles in the room now (for tests): [{ p: [x,y,z], rMM }]. */
  live() { return this.bub.filter(b => b.on).map(b => ({ p: b.p.toArray(), rMM: b.r * 1000 })); }
}

// ---------- auto-exposure meter ----------
const MS = 32;                 // the scope picture is shrunk to 32 × 32 to measure it
export class Meter {
  constructor() {
    this.rt = new THREE.WebGLRenderTarget(MS, MS, { depthBuffer: false });   // linear, 8 bit
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: null } }, depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`
        uniform sampler2D map; varying vec2 vUv;
        void main() {                              // mean luminance of a 4 × 4 grid in this cell; sqrt keeps the darks
          float l = 0.0;
          for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++)
            l += dot(texture2D(map, vUv + (vec2(float(i), float(j)) - 1.5) / ${(4 * MS).toFixed(1)}).rgb, vec3(0.2126, 0.7152, 0.0722));
          gl_FragColor = vec4(sqrt(l / 16.0), 0.0, 0.0, 1.0);
        }`,
    });
    this.scene = new THREE.Scene();
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    q.frustumCulled = false;
    this.scene.add(q);
    this.cam = new THREE.Camera();
    this.buf = new Uint8Array(MS * MS * 4);
    this.busy = false;
    this.mean = null;          // centre-weighted mean (linear 0..1) of the latest reading
    this.fresh = false;        // a new reading came in (js/scope.js uses it once)
    this.lensR = 0.9;          // lens circle radius in the scope texture (-1..1 units)
  }

  /** Shrink the scope texture and start a read-back (if none is running). Call with the renderer free (xr off). */
  measure(renderer, tex) {
    if (this.busy) return;
    this.mat.uniforms.map.value = tex;
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt);
    renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(old);
    this.busy = true;
    const done = () => { this.busy = false; this.mean = this.weigh(); this.fresh = true; };
    if (renderer.readRenderTargetPixelsAsync) {
      renderer.readRenderTargetPixelsAsync(this.rt, 0, 0, MS, MS, this.buf).then(done).catch(() => { this.busy = false; });
      // three.js leaves its read buffer bound while it waits: any other pixel read would fail meanwhile -> unbind it now
      const gl = renderer.getContext();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    } else { renderer.readRenderTargetPixels(this.rt, 0, 0, MS, MS, this.buf); done(); }
  }

  /** Brightness the auto-exposure steers (linear): centre-weighted mean inside the lens circle, but at least
   *  0.5 × the share of near-white cells (highlight protection: a close, blown-out centre turns the gain down). */
  weigh() {
    let s = 0, w = 0, hot = 0, n = 0;
    for (let y = 0; y < MS; y++) for (let x = 0; x < MS; x++) {
      const u = (x + 0.5) / MS * 2 - 1, v = (y + 0.5) / MS * 2 - 1, rr = Math.hypot(u, v) / this.lensR;
      if (rr > 1) continue;
      const k = Math.exp(-2 * rr * rr), l = this.buf[(y * MS + x) * 4] / 255;
      s += k * l * l; w += k; n++;
      if (l * l > 0.6) hot++;                         // above the highlight knee
    }
    return w ? Math.max(s / w, 0.5 * hot / n) : 0;
  }
}

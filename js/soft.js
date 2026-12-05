// REALISM PLAN Phase 3: soft tissue that bends away from the scope (models/atlas/soft.glb, made by tools/parts/soft.mjs).
// Parts: synovium (capsule lining + suprapatellar pouch + infrapatellar fat pad, one surface), medial plica,
// ligamentum mucosum, floating synovial fronds. They have no real counterpart, so they never stop the lens: they move.
// How they move (vertex shader, GPU; softMoveJS below is the same maths in JS for tests):
// - The scope = a line from the lens back along the shaft (100 mm), radius pushMM (default 3 mm).
//   Every vertex is pushed away from that line by pushMM · exp(-d / (1.6 · pushMM)) (d = its distance to the line):
//   always at least pushMM - d, so nothing stays inside the scope; a smooth bulge around it.
// - Spring back: the last 7 places the scope passed (one per 2.5 mm moved) keep pushing, fading with
//   exp(-age / springS). The biggest push wins, then the vertex is moved out of the scope as it is now.
// - Each vertex has _soft = (free, fat, phase, sway): free 0 = fixed (on bone / the wall), 1 = moves fully;
//   fat = colour synovium -> fat pad; fronds and the plica edge also float a little in the saline (sway).
// - Colour: pink synovium with small vessels, yellow fat pad with lobules (a small texture drawn at start by
//   js/optics.js, mapped on the 3 axes of the scan frame: "triplanar"). Lit only by the scope's tip light (layer 4).
//   Phase 4 (js/optics.js): wet clear coat, synovial villi + fat lobule bumps, light fall-off, saline haze.
//   Phase 5 (setLook): synovium / fat pad / vessel colours from settings.look (the plica, mucosum and fronds keep their
//   shade relative to the synovium).
// - Probe phase 5: the probe (hook leg + shaft, radius 2 mm) pushes tissue away too (no spring-back trail).
// - Red-out: soft_cavity.bin holds the joint cavity and the fat pad (2 mm grid). When the lens is beyond the synovial
//   wall (in tissue) the scope picture turns pink, in the fat pad partly yellow (tissueAt(); the monitor mixes it in).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { settings } from './settings.js';
import { loadSDF } from './sdf.js';
import { scopeLook, wetMaterial, vesselTexture } from './optics.js';

const DIR = 'models/atlas/', FILE = DIR + 'soft.glb', INFO = DIR + 'soft.json';
export const SOFT_KEYS = ['synovium', 'medial_plica', 'lig_mucosum', 'fronds'];
export const SOFT_SHORT = { synovium: 'Synovium', medial_plica: 'Med plica', lig_mucosum: 'Lig mucos', fronds: 'Fronds' };
const N = 8;                  // scope places in the shader: now + 7 past
const STEP_M = 0.0025;        // a past place every 2.5 mm the scope moves
const SHAFT_M = 0.1;          // shaft length that pushes (lens -> back)
const SWAY_M = 0.0006;        // floating sway of the fronds, 0.6 mm
const PROBE_PUSH_M = 0.002;   // probe phase 5: the probe (3 mm shaft) pushes tissue 2 mm away from its centre line
const TEX_M = 0.024;          // the vessel / lobule picture covers 24 × 24 mm (js/optics.js vesselTexture)
const PERP = new THREE.Vector3(0.31, 0.72, 0.62).normalize();
const SYN0 = new THREE.Color('#c97a70');   // synovium colour as built (soft.json); other parts keep their ratio to it

// ---------- shader parts ----------
const VERT_HEAD = /* glsl */`
attribute vec4 _soft;
uniform vec3 uA[${N}];
uniform vec3 uB[${N}];
uniform float uW[${N}];
uniform float uR, uTime, uSway;
uniform vec3 uPA[2];                            // probe phase 5: the probe (hook leg, shaft) pushes too
uniform vec3 uPB[2];
uniform float uPR, uPW;
varying vec3 vRest;
varying vec3 vRestN;
varying float vFat;
vec3 segPushR(vec3 p, vec3 a, vec3 b, float R) {   // push away from the line a-b (instrument radius R)
  vec3 ab = b - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  vec3 d = p - (a + ab * t);
  float L = length(d);
  vec3 n = L > 1e-7 ? d / L : normalize(cross(ab, vec3(0.31, 0.72, 0.62)));
  return n * (R * exp(-L / (1.6 * R)));
}
vec3 segPush(vec3 p, vec3 a, vec3 b) { return segPushR(p, a, b, uR); }   // the scope
vec3 outOf(vec3 q, vec3 a, vec3 b, float need) {  // move q out of the line a-b to at least need
  vec3 ab = b - a;
  float t = clamp(dot(q - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  vec3 c = a + ab * t, d = q - c;
  float L = length(d);
  return L < need ? c + (L > 1e-7 ? d / L : normalize(cross(ab, vec3(0.31, 0.72, 0.62)))) * need : q;
}
vec3 softMove(vec3 p) {
  float fr = _soft.x;
  vec3 best = vec3(0.0);
  float bl = 0.0;
  for (int i = 0; i < ${N}; i++) {
    if (uW[i] <= 0.0) continue;
    vec3 v = segPush(p, uA[i], uB[i]) * uW[i];
    float l = dot(v, v);
    if (l > bl) { bl = l; best = v; }
  }
  if (uPW > 0.0) for (int i = 0; i < 2; i++) {    // the probe (no spring-back trail: it is thin)
    vec3 v = segPushR(p, uPA[i], uPB[i], uPR);
    float l = dot(v, v);
    if (l > bl) { bl = l; best = v; }
  }
  vec3 q = p + best * fr;
  float ph = _soft.z * 6.2832;
  q += (_soft.w * fr * uSway) * vec3(sin(uTime * 1.3 + ph), sin(uTime * 1.1 + ph * 1.7), cos(uTime * 0.9 + ph * 2.3));
  if (uW[0] > 0.0) q = outOf(q, uA[0], uB[0], uR * fr);   // never inside the scope as it is now
  if (uPW > 0.0) { q = outOf(q, uPA[0], uPB[0], uPR * fr); q = outOf(q, uPA[1], uPB[1], uPR * fr); }   // nor the probe
  return q;
}`;
const VERT_NORMAL = /* glsl */`
#include <beginnormal_vertex>
vec3 softP = softMove(position);
vRest = position; vRestN = objectNormal; vFat = _soft.y;
{ // bent normal: move two nearby points the same way
  vec3 ta = normalize(abs(objectNormal.y) < 0.9 ? cross(objectNormal, vec3(0.0, 1.0, 0.0)) : cross(objectNormal, vec3(1.0, 0.0, 0.0)));
  vec3 tb = cross(objectNormal, ta);
  vec3 nn = cross(softMove(position + ta * 0.0004) - softP, softMove(position + tb * 0.0004) - softP);
  if (dot(nn, nn) > 1e-24) objectNormal = normalize(nn);
}`;
const FRAG_HEAD = /* glsl */`
uniform sampler2D uTex;
uniform float uTexScale;
uniform vec3 uSyn, uFat, uVes;
varying vec3 vRest;
varying vec3 vRestN;
varying float vFat;
vec4 triplanar(vec3 p, vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= (w.x + w.y + w.z + 1e-5);
  return texture2D(uTex, p.yz) * w.x + texture2D(uTex, p.zx) * w.y + texture2D(uTex, p.xy) * w.z;
}`;
const FRAG_COLOR = /* glsl */`
#include <color_fragment>
{
  vec4 tx = triplanar(vRest * uTexScale, normalize(vRestN));
  vec3 base = mix(uSyn, uFat, vFat);
  base *= mix(0.92, 1.08, tx.b);                                       // fine mottling
  base = mix(base, base * vec3(1.05, 0.93, 0.72), vFat * tx.g * 0.8);  // fat pad: septa between lobules
  base = mix(base, uVes, tx.r * mix(0.85, 0.45, vFat));                // small vessels
  diffuseColor.rgb *= base;
}`;

/** The same push as the shader (for tests and the debug overlay). p, rest position (scan frame, metres) -> moved. */
export function softMoveJS(p, soft, U) {
  const R = U.uR.value, A = U.uA.value, B = U.uB.value, W = U.uW.value, fr = soft[0];
  const seg = (q, a, b) => {
    const ab = b.clone().sub(a), t = THREE.MathUtils.clamp(q.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-12), 0, 1);
    const c = a.clone().addScaledVector(ab, t), d = q.clone().sub(c), L = d.length();
    return { c, n: L > 1e-7 ? d.divideScalar(L) : ab.clone().cross(PERP).normalize(), L };
  };
  let best = new THREE.Vector3(), bl = 0;
  for (let i = 0; i < N; i++) {
    if (W[i] <= 0) continue;
    const s = seg(p, A[i], B[i]), v = s.n.multiplyScalar(R * Math.exp(-s.L / (1.6 * R)) * W[i]);
    if (v.lengthSq() > bl) { bl = v.lengthSq(); best = v; }
  }
  const PR = U.uPR.value;
  if (U.uPW.value > 0) for (let i = 0; i < 2; i++) {
    const s = seg(p, U.uPA.value[i], U.uPB.value[i]), v = s.n.multiplyScalar(PR * Math.exp(-s.L / (1.6 * PR)));
    if (v.lengthSq() > bl) { bl = v.lengthSq(); best = v; }
  }
  const q = p.clone().addScaledVector(best, fr);       // (the sway is left out: tests stop the clock)
  const out = (a, b, need) => { const s = seg(q, a, b); if (s.L < need) q.copy(s.c).addScaledVector(s.n, need); };
  if (W[0] > 0) out(A[0], B[0], R * fr);
  if (U.uPW.value > 0) { out(U.uPA.value[0], U.uPB.value[0], PR * fr); out(U.uPA.value[1], U.uPB.value[1], PR * fr); }
  return q;
}

export class Soft {
  constructor() {
    this.group = new THREE.Group();     // scan frame (inside the parts group)
    this.group.name = 'soft tissue';
    this.meshes = {};
    this.info = null;                   // models/atlas/soft.json
    this.cavity = null;                 // cavity + fat pad fields (js/sdf.js), for the red-out
    this.restOf = null;                 // posed scan point -> as built (set by js/parts.js; knee positions)
    this.trail = [];                    // scope places, newest first: { a, b (shaft line), left: time the scope left it }
    this.time = 0;
    this.own = {};                      // key -> { uSyn, uFat, base } (Phase 5 colours)
    this.U = {                          // shared by all soft materials
      uA: { value: Array.from({ length: N }, () => new THREE.Vector3()) },
      uB: { value: Array.from({ length: N }, () => new THREE.Vector3()) },
      uW: { value: new Float32Array(N) },
      uR: { value: 0.003 }, uTime: { value: 0 }, uSway: { value: SWAY_M },
      uPA: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uPB: { value: [new THREE.Vector3(), new THREE.Vector3()] },
      uPR: { value: PROBE_PUSH_M }, uPW: { value: 0 },
      uTex: { value: null }, uTexScale: { value: 1 / TEX_M }, uVes: { value: new THREE.Color('#7a1a1c') },
    };
  }

  get loaded() { return !!this.info; }

  /** Load soft.glb + soft.json. False if there is none. */
  async load() {
    const res = await fetch(INFO, { cache: 'no-store' }).catch(() => null);
    if (!res || !res.ok) return false;
    const info = await res.json();
    const gltf = await new GLTFLoader().loadAsync(FILE);
    this.U.uTex.value = vesselTexture();
    for (const p of info.parts) {
      const src = gltf.scene.getObjectByName(p.key);
      if (!src || !src.isMesh || !src.geometry.attributes._soft) continue;
      const geo = src.geometry;
      geo.computeVertexNormals();
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);   // it moves in the shader: never cull it
      // Phase 4: wet look (clear coat), villi / lobule bumps, light fall-off + haze (js/optics.js); the push + colour first
      const mat = wetMaterial('soft', { side: THREE.DoubleSide });
      const own = { uSyn: { value: new THREE.Color(p.color) }, uFat: { value: new THREE.Color('#e9c55e') } };
      this.own[p.key] = { ...own, base: new THREE.Color(p.color) };
      scopeLook(mat, 'soft', {}, sh => {
        Object.assign(sh.uniforms, this.U, own);
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_HEAD)
          .replace('#include <beginnormal_vertex>', VERT_NORMAL)
          .replace('#include <begin_vertex>', 'vec3 transformed = softP;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_HEAD)
          .replace('#include <color_fragment>', FRAG_COLOR);
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'soft ' + p.key;
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      this.meshes[p.key] = mesh;
      this.group.add(mesh);
    }
    if (info.cavity) this.cavity = await loadSDF(DIR + info.cavity).catch(err => { console.warn('soft cavity not loaded', err); return null; });
    this.info = info;
    return true;
  }

  /** Phase 5: colours from settings.look (synovium, fat pad, vessels). */
  setLook(look) {
    const syn = new THREE.Color(look.synovium);
    for (const o of Object.values(this.own)) {
      o.uSyn.value.setRGB(o.base.r / SYN0.r * syn.r, o.base.g / SYN0.g * syn.g, o.base.b / SYN0.b * syn.b);
      o.uFat.value.set(look.fat);
    }
    this.U.uVes.value.set(look.vessel);
  }

  /**
   * Each frame, before the scope renders. lens = scope lens (scan frame, metres, [x,y,z]) or null (no scope);
   * dir = unit direction of the scope (toward the tip), scan frame.
   * probe = { tip, corner, base } of the probe hook (scan frame, [x,y,z]) or null (probe phase 5: it pushes tissue too).
   */
  update(dt, lens, dir, probe = null) {
    const s = settings.soft, U = this.U;
    this.time = performance.now() / 1000;   // real seconds (the spring back keeps its pace if frames drop)
    U.uTime.value = s.sway ? this.time : 0;
    U.uR.value = s.pushMM / 1000;
    U.uPW.value = probe && s.on ? 1 : 0;
    U.uPR.value = (probe && probe.r) || PROBE_PUSH_M;   // disease phase 3: the shaver is thicker
    if (probe) {
      U.uPA.value[0].fromArray(probe.tip); U.uPB.value[0].fromArray(probe.corner);       // hook leg
      U.uPA.value[1].fromArray(probe.corner); U.uPB.value[1].fromArray(probe.base);      // shaft
    }
    const W = U.uW.value;
    if (!lens || !s.on) { this.trail.length = 0; W.fill(0); return; }
    const a = new THREE.Vector3(...lens), b = a.clone().addScaledVector(new THREE.Vector3(...dir), -SHAFT_M);
    // remember a past place every 2.5 mm of movement (the tissue there springs back slowly). A place starts to fade
    // when the scope leaves it; a big jump in one frame is filled in with places along the way.
    const last = this.trail[0], moved = last ? last.a.distanceTo(a) : Infinity;
    if (moved > STEP_M) {
      const n = last ? Math.min(N - 1, Math.floor(moved / STEP_M)) : 1;
      for (let k = 1; k <= n; k++) {                              // oldest first: the scope's place now ends up first
        const f = k / n, pa = last ? last.a.clone().lerp(a, f) : a.clone(), pb = last ? last.b.clone().lerp(b, f) : b.clone();
        if (this.trail[0]) this.trail[0].left = this.time;
        this.trail.unshift({ a: pa, b: pb, left: Infinity });     // the newest place: the scope is still there
      }
      this.trail.length = Math.min(this.trail.length, N - 1);
    }
    U.uA.value[0].copy(a); U.uB.value[0].copy(b); W[0] = 1;
    for (let i = 1; i < N; i++) {
      const t = this.trail[i - 1];
      W[i] = !t ? 0 : t.left === Infinity ? 1 : Math.exp(-(this.time - t.left) / Math.max(0.05, s.springS));
      if (W[i] < 0.02) W[i] = 0;
      if (t) { U.uA.value[i].copy(t.a); U.uB.value[i].copy(t.b); }
    }
  }

  /** Lens in tissue? p = lens (scan frame, metres). { mm: depth beyond the cavity wall (0 = in the joint space), fat: in
   *  the fat pad, amount: how much of the picture turns tissue colour (0..1) } or null (no field / soft tissue off). */
  tissueAt(p) {
    if (!this.cavity || !p || !settings.soft.on) return null;
    if (this.restOf) p = this.restOf(p);   // box mode knee positions: the fields are as built (js/parts.js restPoint)
    const g = this.cavity.fields.cavity.dist(p[0], p[1], p[2]), f = this.cavity.fields.fat.dist(p[0], p[1], p[2]);
    const mm = Math.max(0, g * 1000), fat = f < 0.0005, t = Math.min(1, Math.max(0, (mm - 0.5) / (fat ? 4 : 2.5)));
    return { mm, fat, amount: (fat ? 0.6 : 0.85) * t * t * (3 - 2 * t) };   // the fat pad: a yellow haze, you can still see a little
  }

  /** Moved position of vertex i of a part (scan frame), as the shader puts it now (sway left out). */
  moved(key, i) {
    const g = this.meshes[key].geometry, p = new THREE.Vector3().fromBufferAttribute(g.attributes.position, i);
    const s = g.attributes._soft, soft = [s.getX(i), s.getY(i), s.getZ(i), s.getW(i)];
    return softMoveJS(p, soft, this.U);
  }
}

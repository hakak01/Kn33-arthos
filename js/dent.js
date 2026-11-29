// Probe phase 5: meniscus dents and lifts in the scope picture (maths: js/dentmath.js).
// Each atlas meniscus material gets a small vertex-shader patch (dentBefore): vertices near the probe contact move by
// V · weight, normals bent to match. The Dent class runs every frame in MR: probe hook (tip + leg) vs each meniscus field
// (js/parts.js menDistKey, follows the meniscus trace warp), sets the uniforms, gives a text line for the panel/monitor.
// Only the picture changes: the stop rule and the contact check keep using the meniscus as built.
import * as THREE from 'three';
import { settings } from './settings.js';
import { gradient } from './sdf.js';
import { DentTracker, dentMoveJS } from './dentmath.js';

const VERT_HEAD = /* glsl */`
attribute float _free;
uniform vec3 uDentC, uDentN, uDentV;
uniform float uDentR, uDentT, uDentF;
vec3 dentMove(vec3 x) {                 // same maths as dentMoveJS (js/dentmath.js)
  vec3 d = x - uDentC;
  float a = dot(d, uDentN);             // across the surface: radius R; into the tissue: fades over T
  float w = exp(-max(0.0, dot(d, d) - a * a) / (uDentR * uDentR)) * exp(-max(0.0, -a) / uDentT)
    * (1.0 - uDentF * 0.65 * (1.0 - _free));   // lift: the outer rim is held (0.35 = DENT.minFree)
  return x + uDentV * w;
}`;
const VERT_NORMAL = /* glsl */`
#include <beginnormal_vertex>
vec3 dentP = position;
if (dot(uDentV, uDentV) > 0.0) {
  dentP = dentMove(position);
  vec3 ta = normalize(abs(objectNormal.y) < 0.9 ? cross(objectNormal, vec3(0.0, 1.0, 0.0)) : cross(objectNormal, vec3(1.0, 0.0, 0.0)));
  vec3 tb = cross(objectNormal, ta);
  vec3 nn = cross(dentMove(position + ta * 0.0003) - dentP, dentMove(position + tb * 0.0003) - dentP);
  if (dot(nn, nn) > 1e-24) objectNormal = normalize(nn);
}`;

/** Uniforms for one meniscus (kept in mesh.userData.dentU). */
export function dentUniforms() {
  return { uDentC: { value: new THREE.Vector3() }, uDentN: { value: new THREE.Vector3(0, 1, 0) }, uDentV: { value: new THREE.Vector3() },
    uDentR: { value: 0.0035 }, uDentT: { value: 0.0025 }, uDentF: { value: 0 } };
}

/** The `before` shader patch for js/optics.js scopeLook (runs before the optics patch). */
export function dentBefore(U) {
  return sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_HEAD)
      .replace('#include <beginnormal_vertex>', VERT_NORMAL)
      .replace('#include <begin_vertex>', 'vec3 transformed = dentP;');
  };
}

const NAME = { medial_meniscus: 'Medial meniscus', lateral_meniscus: 'Lateral meniscus' };

export class Dent {
  /** @param ctx { parts, probe (js/probe.js), probeOK(), toScan() -> Matrix4 room -> scan, or null } */
  constructor(ctx) {
    Object.assign(this, ctx);
    this.tracker = new DentTracker();
    this.state = null;
  }

  /** The menisci the probe can dent: [{ key, f, grad, up }]. */
  menisci() {
    const P = this.parts, man = P.atlas, out = [];
    for (const key of ['medial_meniscus', 'lateral_meniscus']) {
      const mesh = P.atlasMeshes[key];
      if (!mesh || !mesh.layers.mask || !mesh.userData.dentU) continue;   // hidden (Parts tab) = nothing to dent
      const f = (x, y, z) => P.menDistKey(key, x, y, z);
      const fr = man.menisci && man.menisci[key] && man.menisci[key].frame;
      out.push({ key, f, grad: p => gradient(f, p, 0.0004), up: fr ? fr.u : man.up || [0, 1, 0] });
    }
    return out;
  }

  /** Every frame in MR, after the instruments moved. */
  update(dt) {
    const P = this.parts, M = settings.contact.dent && P.atlasOn() && P.sdf ? this.toScan() : null;
    let g = null;
    if (M && this.probeOK()) {
      const w = this.probe.pointsWorld();
      g = { tip: w.tip.applyMatrix4(M).toArray(), corner: w.corner.applyMatrix4(M).toArray() };
    }
    this.state = M ? this.tracker.update(g, this.menisci(), dt) : (this.tracker.reset(), null);
    this.apply();
  }

  /** Put the state into the meniscus uniforms (only the dented one moves). */
  apply() {
    const s = this.state;
    for (const key of ['medial_meniscus', 'lateral_meniscus']) {
      const mesh = this.parts.atlasMeshes[key], U = mesh && mesh.userData.dentU;
      if (!U) continue;
      if (!s || s.key !== key) { U.uDentV.value.set(0, 0, 0); continue; }
      U.uDentC.value.fromArray(s.C); U.uDentN.value.fromArray(s.n0);
      U.uDentV.value.fromArray(s.V).multiplyScalar(s.amount);
      U.uDentR.value = s.R; U.uDentT.value = s.T; U.uDentF.value = s.F;
    }
  }

  /** Moved position of vertex i of a meniscus (scan frame), as the shader puts it now. For tests. */
  moved(key, i) {
    const g = this.parts.atlasMeshes[key].geometry, x = [0, 1, 2].map(a => g.attributes.position.array[3 * i + a]);
    return dentMoveJS(x, this.state && this.state.key === key ? this.state : null, g.attributes._free ? g.attributes._free.array[i] : 1);
  }

  /** e.g. "Medial meniscus: dent 1.2 mm" / "Lateral meniscus: lifted 2.0 mm" / '' (nothing now). */
  text() {
    const s = this.state;
    if (!s || s.amount < 0.5) return '';
    return s.mode === 'lift' ? `${NAME[s.key]}: lifted ${s.liftMM.toFixed(1)} mm` : `${NAME[s.key]}: dent ${s.depthMM.toFixed(1)} mm`;
  }
}

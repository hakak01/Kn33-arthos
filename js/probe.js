// The second instrument: an arthroscopic probe hook, tracked by the LEFT controller grip (the "probe hand";
// settings.hands.swap exchanges the hands, see js/xr.js). Drawn at true scale: shaft 3 mm, hook leg 5 mm.
// Calibrated with the same steps as the scope (js/calibration.js on settings.probe) + fine adjust (probemath.effective).
// Probe phase 5: a metal copy on the scope layer, so the hook shows in the arthroscope picture (settings.probe.inScope).
// DISEASE PLAN phase 3: the same rod can be drawn as a 4.5 mm SHAVER instead (settings.shaver.on, js/shaver.js ShaverModel):
// on the real shaft line, round end at the real bend, side window turned by the hand roll (settings.shaver.winDeg).
import * as THREE from 'three';
import { settings } from './settings.js';
import { hookFrame, effective, SHAFT_D_M, TIP_R_M } from './probemath.js';
import { SCOPE_LAYER } from './scope.js';
import { scopeLook } from './optics.js';
import { ShaverModel } from './shaver.js';
import { shaverFrame, SHAVER } from './shavermath.js';

// Probe phase 5: the copy the SCOPE camera sees (layer SCOPE_LAYER only), true scale, satin steel: shaft 3 mm, tapering
// over the last 2 mm to the bend (1.8 mm), hook leg 1.8 -> 1.4 mm, round tip 1.6 mm. Same tip / bend / shaft line as the
// drawn probe and the contact check (js/contactmath.js: shaft full width up to 2 mm behind the bend, hook 0.7 mm radius).
const SC = { taperM: 0.002, elbowR: 0.0009, hookTipR: 0.0007, tipR: 0.0008 };

const UP = new THREE.Vector3(0, 1, 0);

export class Probe {
  constructor() {
    this.group = new THREE.Group();      // goes on the probe mount (follows the left grip)
    this.key = '';
    const grey = this.grey = new THREE.MeshBasicMaterial({ color: 0xc9d1d6 });
    const cyl = r => { const g = new THREE.CylinderGeometry(r, r, 1, 12, 1); return new THREE.Mesh(g, grey); };
    this.shaft = cyl(SHAFT_D_M / 2);     // unit-length cylinders, placed by seg()
    this.hook = cyl(SHAFT_D_M / 2);
    this.tip = new THREE.Mesh(new THREE.SphereGeometry(TIP_R_M * 1.6, 14, 10), new THREE.MeshBasicMaterial({ color: 0xff8a2a }));
    this.base = new THREE.Mesh(new THREE.SphereGeometry(0.004, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff5fd2 }));
    this.group.add(this.shaft, this.hook, this.tip, this.base);
    // the scope's copy (metal, lit by the scope light only)
    const steel = this.steel = scopeLook(new THREE.MeshStandardMaterial({ color: 0xc8ced3, metalness: 0.7, roughness: 0.3 }), 'plain');
    const cone = (r0, r1) => new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 1, 20, 1), steel);   // r0 at A, r1 at B (seg)
    const ball = r => new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), steel);
    this.scope = { shaft: cone(SHAFT_D_M / 2, SHAFT_D_M / 2), taper: cone(SHAFT_D_M / 2, SC.elbowR), elbow: ball(SC.elbowR),
      hook: cone(SC.elbowR, SC.hookTipR), tip: ball(SC.tipR) };
    this.scopeGroup = new THREE.Group();
    this.scopeGroup.name = 'probe (scope view)';
    for (const m of Object.values(this.scope)) { m.layers.set(SCOPE_LAYER); this.scopeGroup.add(m); }
    this.group.add(this.scopeGroup);
    // disease phase 3: the shaver (room copy + scope copy), shown instead of the hook while settings.shaver.on
    this.shaverModel = new ShaverModel(grey, steel);
    this.group.add(this.shaverModel.room, this.shaverModel.scope);
    this.lost = false;
  }

  /** 'probe' (hook) or 'shaver': what the probe hand holds now. */
  get tool() { return settings.shaver && settings.shaver.on ? 'shaver' : 'probe'; }

  /** Put cylinder m between points a and b (grip frame). */
  seg(m, a, b) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), v = B.clone().sub(A);
    m.position.copy(A).addScaledVector(v, 0.5);
    m.scale.y = v.length();
    m.quaternion.setFromUnitVectors(UP, v.normalize());
  }

  /** Read settings.probe (calibration + fine adjust) and move the meshes. Cheap: nothing to do when nothing changed. */
  apply() {
    const p = settings.probe, sh = this.tool === 'shaver';
    const key = JSON.stringify([p.hasTip, p.tipM, p.hookDeg, p.hasAxis, p.axis, p.lenM, p.adjDeg, p.adjMM, sh, settings.shaver.winDeg]);
    this.showInScope();
    if (key === this.key) return;
    this.key = key;
    const e = effective(p), f = hookFrame(e.tip, p.hookDeg, undefined, e.axis);
    this.dir = new THREE.Vector3(...f.d);
    const base = f.corner.map((x, i) => x - e.lenM * f.d[i]);   // shaft runs from the clamp end to the hook corner
    this.base.position.fromArray(base);
    this.cornerL = new THREE.Vector3(...f.corner);   // where the shaft bends (grip frame), for contact (js/contact.js)
    this.seg(this.shaft, base, f.corner);
    this.seg(this.hook, f.corner, f.tip);
    this.tip.position.fromArray(f.tip);
    const S = this.scope, taper = f.corner.map((x, i) => x - SC.taperM * f.d[i]);   // scope copy
    this.seg(S.shaft, base, taper);
    this.seg(S.taper, taper, f.corner);
    this.seg(S.hook, f.corner, f.tip);
    S.elbow.position.fromArray(f.corner);
    S.tip.position.fromArray(f.tip);
    this.tip.material.color.setHex(p.hasTip ? 0x3fe07a : 0xff8a2a);   // green = calibrated, orange = guess
    // disease phase 3: shaver points (grip frame) + which instrument is drawn
    const sf = this.sf = shaverFrame(f, e.lenM, settings.shaver.winDeg);
    this.shaverModel.place(sf);
    this.shaverL = { end: new THREE.Vector3(...sf.end), dome: new THREE.Vector3(...sf.dome), win: new THREE.Vector3(...sf.win),
      base: new THREE.Vector3(...sf.base), n: new THREE.Vector3(...sf.n), d: new THREE.Vector3(...sf.d) };
    for (const m of [this.shaft, this.hook, this.tip]) m.visible = !sh;
    this.shaverModel.room.visible = sh;
    this.showInScope();
  }

  /** Tracking lost (js/track.js): the frozen probe is drawn red. */
  setLost(on) { this.grey.color.setHex(on ? 0xff4040 : 0xc9d1d6); this.lost = on; this.showInScope(); }

  /** Probe phase 5: the scope sees the probe unless switched off (settings.probe.inScope) or frozen (tracking lost). */
  showInScope() {
    const vis = settings.probe.inScope !== false && !this.lost, sh = this.tool === 'shaver';
    this.scopeGroup.visible = vis && !sh;
    if (this.shaverModel) this.shaverModel.scope.visible = vis && sh;
  }

  /** Hook tip in the grip frame / in the room (metres); shaft direction in the room (towards the tip). */
  tipLocal(v = new THREE.Vector3()) { this.apply(); return v.copy(this.tip.position); }
  tipWorld(v = new THREE.Vector3()) { return this.tip.getWorldPosition(v); }
  /** Probe phase 4: tip, bend (corner) and clamp end (base) of the shaft in the room (metres). */
  pointsWorld() {
    this.apply();
    this.group.updateWorldMatrix(true, false);
    const M = this.group.matrixWorld;
    return { tip: this.tip.position.clone().applyMatrix4(M), corner: this.cornerL.clone().applyMatrix4(M), base: this.base.position.clone().applyMatrix4(M) };
  }
  /** Disease phase 3: shaver points in the room: end, dome (centre of the round end), win (window centre on the tube), base;
   *  n = window direction, d = shaft direction (unit). */
  shaverWorld() {
    this.apply();
    this.group.updateWorldMatrix(true, false);
    const M = this.group.matrixWorld, L = this.shaverL, out = {};
    for (const k of ['end', 'dome', 'win', 'base']) out[k] = L[k].clone().applyMatrix4(M);
    for (const k of ['n', 'd']) out[k] = L[k].clone().transformDirection(M);
    return out;
  }
  /** What pushes soft tissue (js/soft.js via scope.probePoints): the hook, or the shaver (thick, its own radius r). */
  pushPoints() {
    if (this.tool !== 'shaver') return this.pointsWorld();
    const s = this.shaverWorld();
    return { tip: s.dome, corner: s.dome.clone(), base: s.base, r: SHAVER.R + 0.0005 };
  }
  dirWorld(v = new THREE.Vector3()) { this.apply(); return v.copy(this.dir).applyQuaternion(this.group.getWorldQuaternion(new THREE.Quaternion())); }
}

/** Live drift (fine-adjust page): spread of the drawn tip over the last 3 s while you tilt around a dot. */
export class LiveWander {
  constructor() { this.s = []; }
  reset() { this.s = []; }
  add(tip, dir, t) { this.s.push({ tip: tip.clone(), dir: dir.clone(), t }); while (this.s.length && t - this.s[0].t > 3) this.s.shift(); }
  stats() {
    if (this.s.length < 10) return null;
    const c = new THREE.Vector3();
    for (const x of this.s) c.add(x.tip);
    c.divideScalar(this.s.length);
    let max = 0, tilt = 0;
    for (const x of this.s) { max = Math.max(max, x.tip.distanceTo(c)); for (const y of [this.s[0], this.s[this.s.length - 1]]) tilt = Math.max(tilt, x.dir.angleTo(y.dir)); }
    return { maxMM: max * 1000, tiltDeg: tilt * 180 / Math.PI };
  }
}

/** One line for the debug box and the panel. */
export function probeSummary() {
  const p = settings.probe;
  if (!p.hasTip) return 'Probe: not calibrated';
  const adj = p.adjDeg.some(x => x) || p.adjMM.some(x => x) ? ' · adjusted' : '';
  return `Probe: tip ${p.tipRmsMM.toFixed(2)} mm RMS · shaft ${!p.hasAxis ? 'guessed' : p.axisBy === 'touches' ? 'by 2 touches' : `${p.axisErrDeg.toFixed(1)}°`}${adj}${p.on ? '' : ' · OFF'}`;
}

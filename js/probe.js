// The second instrument: an arthroscopic probe hook, tracked by the LEFT controller grip (the "probe hand";
// settings.hands.swap exchanges the hands, see js/xr.js). Drawn at true scale: shaft 3 mm, hook leg 5 mm.
// The hook tip comes from a pivot calibration (js/pivotcap.js), saved in settings.probe.
import * as THREE from 'three';
import { settings } from './settings.js';
import { hookFrame, SHAFT_D_M, TIP_R_M } from './probemath.js';

const UP = new THREE.Vector3(0, 1, 0);

export class Probe {
  constructor() {
    this.group = new THREE.Group();      // goes on the probe mount (follows the left grip)
    this.key = '';
    const grey = new THREE.MeshBasicMaterial({ color: 0xc9d1d6 });
    const cyl = r => { const g = new THREE.CylinderGeometry(r, r, 1, 12, 1); return new THREE.Mesh(g, grey); };
    this.shaft = cyl(SHAFT_D_M / 2);     // unit-length cylinders, placed by seg()
    this.hook = cyl(SHAFT_D_M / 2);
    this.tip = new THREE.Mesh(new THREE.SphereGeometry(TIP_R_M * 1.6, 14, 10), new THREE.MeshBasicMaterial({ color: 0xff8a2a }));
    this.base = new THREE.Mesh(new THREE.SphereGeometry(0.004, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff5fd2 }));
    this.group.add(this.shaft, this.hook, this.tip, this.base);
  }

  /** Put cylinder m between points a and b (grip frame). */
  seg(m, a, b) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), v = B.clone().sub(A);
    m.position.copy(A).addScaledVector(v, 0.5);
    m.scale.y = v.length();
    m.quaternion.setFromUnitVectors(UP, v.normalize());
  }

  /** Read settings.probe and move the meshes. Cheap: does nothing when the tip and hook did not change. */
  apply() {
    const p = settings.probe, key = `${p.hasTip}|${p.tipM.join(',')}|${p.hookDeg}|${p.hasAxis}|${p.axis.join(',')}|${p.lenM}`;
    if (key === this.key) return;
    this.key = key;
    const f = hookFrame(p.tipM, p.hookDeg, undefined, p.hasAxis ? p.axis : null);
    // measured shaft: from the hook back along the real shaft to the clamp; guessed: from the grip point
    const base = p.hasAxis ? f.corner.map((x, i) => x - p.lenM * f.d[i]) : [0, 0, 0];
    this.base.position.fromArray(base);
    this.seg(this.shaft, base, f.corner);
    this.seg(this.hook, f.corner, f.tip);
    this.tip.position.fromArray(f.tip);
    this.tip.material.color.setHex(p.hasTip ? 0x3fe07a : 0xff8a2a);   // green = calibrated, orange = guess
  }

  /** Hook tip in the grip frame / in the room (metres). */
  tipLocal(v = new THREE.Vector3()) { return v.fromArray(settings.probe.tipM); }
  tipWorld(v = new THREE.Vector3()) { return this.tip.getWorldPosition(v); }
}

/** One line for the debug box and the panel. */
export function probeSummary() {
  const p = settings.probe;
  if (!p.hasTip) return 'Probe: not calibrated';
  return `Probe: tip ${p.rmsMM.toFixed(2)} mm RMS · shaft ${p.hasAxis ? 'measured' : 'guessed'}${p.on ? '' : ' · OFF'}`;
}

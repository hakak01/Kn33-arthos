// The virtual arthroscope rod, fixed to the RIGHT controller (it hangs on a "mount" that follows the grip).
// Two ways to place it:
//  1. Calibrated (session 2): tip and direction measured by js/calibration.js, in the grip frame.
//  2. Manual sliders (session 1, fallback): turn, tilt, shift and length by eye.
// Lengths in metres inside the code; the user sees mm.
import * as THREE from 'three';
import { settings } from './settings.js';

const DIAMETER_M = 0.004;  // 4 mm, like a real arthroscope sheath
const TIP_RADIUS_M = 0.0025;
const FORWARD = new THREE.Vector3(0, 0, -1);
const GREEN = 0x3fe07a, YELLOW = 0xffe14d;

/** Slider definitions, shared by the web page and the headset panel. Values shown in mm or degrees. */
export const ROD_PARAMS = [
  { key: 'len',   label: 'Length',          unit: 'mm', min: 50,   max: 500, get: r => r.lengthM * 1000,    set: (r, v) => { r.lengthM = v / 1000; } },
  { key: 'yaw',   label: 'Turn left/right', unit: '°',  min: -180, max: 180, get: r => r.yawDeg,           set: (r, v) => { r.yawDeg = v; } },
  { key: 'pitch', label: 'Tilt up/down',    unit: '°',  min: -90,  max: 90,  get: r => r.pitchDeg,         set: (r, v) => { r.pitchDeg = v; } },
  { key: 'x',     label: 'Shift X',         unit: 'mm', min: -150, max: 150, get: r => r.offsetM[0] * 1000, set: (r, v) => { r.offsetM[0] = v / 1000; } },
  { key: 'y',     label: 'Shift Y',         unit: 'mm', min: -150, max: 150, get: r => r.offsetM[1] * 1000, set: (r, v) => { r.offsetM[1] = v / 1000; } },
  { key: 'z',     label: 'Shift Z',         unit: 'mm', min: -150, max: 150, get: r => r.offsetM[2] * 1000, set: (r, v) => { r.offsetM[2] = v / 1000; } },
];

/** Set one rod value (mm or degrees), rounded to whole steps and kept inside the slider range. */
export function setRodParam(p, v) {
  p.set(settings.rod, THREE.MathUtils.clamp(Math.round(v), p.min, p.max));
}

export class Rod {
  constructor() {
    this.group = new THREE.Group(); // goes on the right controller mount
    this.aim = new THREE.Group();   // the rod runs along its -Z, from its origin to the tip
    this.group.add(this.aim);
    this.visibleLenM = null;        // rod length outside the controller (landmarks.txt), for drawing only
    this.mode = 'manual';           // 'calibrated' | 'tip only' | 'manual'
    this.leverM = 0.165;            // tip distance from the grip point (m)

    // shaft: a cylinder 1 m long from z=0 to z=-1, then scaled to the rod length
    const geo = new THREE.CylinderGeometry(DIAMETER_M / 2, DIAMETER_M / 2, 1, 16, 1, false);
    geo.rotateX(Math.PI / 2);      // cylinder axis Y -> Z
    geo.translate(0, 0, -0.5);
    this.shaft = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: 0.65 }));
    this.tip = new THREE.Mesh(new THREE.SphereGeometry(TIP_RADIUS_M, 20, 14), new THREE.MeshBasicMaterial({ color: YELLOW }));
    this.base = new THREE.Mesh(new THREE.SphereGeometry(0.004, 16, 12), new THREE.MeshBasicMaterial({ color: 0xff5fd2 }));
    this.aim.add(this.shaft, this.tip, this.base);
    this.apply();
  }

  /** Read the rod settings (calibration first, sliders as fallback) and move the meshes. */
  apply() {
    const r = settings.rod, c = settings.calib, d = THREE.MathUtils.DEG2RAD;
    // the manual slider pose
    this.aim.position.fromArray(r.offsetM);
    this.aim.rotation.set(r.pitchDeg * d, r.yawDeg * d, 0, 'YXZ'); // turn first, then tilt
    let len = r.lengthM;
    this.mode = 'manual';

    if (c.use && c.hasTip) {
      const tip = new THREE.Vector3().fromArray(c.tipM);
      const dir = c.hasAxis ? new THREE.Vector3().fromArray(c.axis).normalize()
                            : FORWARD.clone().applyQuaternion(this.aim.quaternion); // slider direction
      // draw only the part outside the controller; fall back to the tip's distance along the rod
      len = this.visibleLenM || Math.max(0.05, tip.dot(dir));
      this.aim.quaternion.setFromUnitVectors(FORWARD, dir);
      this.aim.position.copy(tip).addScaledVector(dir, -len);
      this.mode = c.hasAxis ? 'calibrated' : 'tip only';
    }
    this.shaft.scale.z = len;
    this.tip.position.set(0, 0, -len);
    this.tip.material.color.setHex(this.mode === 'manual' ? YELLOW : GREEN);
    this.leverM = this.tipLocal().length();
  }

  /** Tracking lost (js/track.js): the frozen rod is drawn red. */
  setLost(on) { this.shaft.material.color.setHex(on ? 0xff4040 : 0x35e0ff); }

  /** Rod tip in the grip frame (metres). */
  tipLocal(v = new THREE.Vector3()) {
    return v.set(0, 0, -this.shaft.scale.z).applyQuaternion(this.aim.quaternion).add(this.aim.position);
  }

  /** Rod tip position in the room (metres). */
  tipWorld(v = new THREE.Vector3()) { return this.tip.getWorldPosition(v); }

  /** Rod direction in the room (unit, towards the tip). */
  dirWorld(v = new THREE.Vector3()) {
    return v.copy(FORWARD).applyQuaternion(this.aim.getWorldQuaternion(new THREE.Quaternion()));
  }
}

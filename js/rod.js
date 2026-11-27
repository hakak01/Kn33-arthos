// The virtual arthroscope rod, fixed to the RIGHT controller.
// It hangs from the controller's grip point (middle of the handle) and points along grip -Z
// ("forward" out of your fist). Sliders turn, tilt and shift it until it lies on the real rod.
// Lengths in metres inside the code; the sliders show mm.
import * as THREE from 'three';
import { settings } from './settings.js';

const DIAMETER_M = 0.004; // 4 mm, like a real arthroscope sheath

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
    this.group = new THREE.Group(); // goes on the right controller's grip
    this.aim = new THREE.Group();   // moved by Shift, turned by Turn/Tilt; the rod runs along its -Z
    this.group.add(this.aim);

    // shaft: a cylinder 1 m long from z=0 to z=-1, then scaled to the rod length
    const geo = new THREE.CylinderGeometry(DIAMETER_M / 2, DIAMETER_M / 2, 1, 16, 1, false);
    geo.rotateX(Math.PI / 2);      // cylinder axis Y -> Z
    geo.translate(0, 0, -0.5);
    this.shaft = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: 0.65 }));
    this.tip = new THREE.Mesh(new THREE.SphereGeometry(0.003, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffe14d }));
    this.base = new THREE.Mesh(new THREE.SphereGeometry(0.004, 16, 12), new THREE.MeshBasicMaterial({ color: 0xff5fd2 }));
    this.aim.add(this.shaft, this.tip, this.base);
    this.apply();
  }

  /** Read the rod settings and move the meshes. */
  apply() {
    const r = settings.rod, d = THREE.MathUtils.DEG2RAD;
    this.aim.position.fromArray(r.offsetM);
    this.aim.rotation.set(r.pitchDeg * d, r.yawDeg * d, 0, 'YXZ'); // turn first, then tilt
    this.shaft.scale.z = r.lengthM;
    this.tip.position.set(0, 0, -r.lengthM);
  }

  /** Rod tip position in the room (metres). */
  tipWorld(v = new THREE.Vector3()) { return this.tip.getWorldPosition(v); }
}

// Probe shaft direction: touch the probe SHAFT twice with the calibrated scope rod tip (right trigger):
// 1 near the hook, 2 near the clamp. Each touch is stored in the probe grip's frame, so the probe may move between
// touches. Each touch = average of 15 frames; refused if the two tips moved against each other by > 1.5 mm RMS meanwhile.
import * as THREE from 'three';
import { settings, changed } from './settings.js';
import { shaftFromTouches } from './probemath.js';
import { COLORS } from './calibration.js';

const FRAMES = 15, STILL_MM = 1.5;

export class ShaftCal {
  /**
   * @param o.scopeTip  () => scope tip in the room (raw pose, Vector3) or null
   * @param o.probeGrip () => probe grip { position, quaternion } or null
   * @param o.haptic    (intensity, ms) on the scope hand
   * @param o.onChange  () => redraw
   */
  constructor(o) { Object.assign(this, o); this.step = 'off'; this.pts = []; this.acc = null; this.msg = ''; this.result = null; }

  active() { return this.step !== 'off'; }
  start() { this.step = 'near'; this.pts = []; this.acc = null; this.result = null; this.msg = ''; this.onChange(); }
  cancel() { this.step = 'off'; this.acc = null; this.onChange(); }

  /** Right trigger: record a touch (or start again when done). */
  trigger() {
    if (this.step === 'done') { this.start(); return; }
    if (this.step === 'off' || this.acc) return;
    const c = settings.calib;
    if (!(c.use && c.hasTip)) { this.msg = 'Calibrate the scope tip first (Calib tab).'; this.onChange(); return; }
    this.acc = [];
  }

  /** Every frame: collect the touch being recorded. */
  update() {
    if (!this.acc) return;
    const t = this.scopeTip(), g = this.probeGrip();
    if (!t || !g) { this.acc = null; this.msg = 'A controller is not tracked. Try again.'; this.onChange(); return; }
    // scope tip in the probe grip frame
    this.acc.push(t.clone().sub(g.position).applyQuaternion(g.quaternion.clone().invert()));
    if (this.acc.length < FRAMES) return;
    const m = new THREE.Vector3();
    for (const p of this.acc) m.add(p);
    m.divideScalar(this.acc.length);
    const spread = Math.sqrt(this.acc.reduce((s, p) => s + p.distanceToSquared(m), 0) / this.acc.length) * 1000;   // RMS
    this.acc = null;
    if (spread > STILL_MM) { this.msg = `Moved ${spread.toFixed(1)} mm: hold still, touch again.`; this.haptic(0.3, 40); this.onChange(); return; }
    this.pts.push(m.toArray());
    this.haptic(0.6, 60);
    this.msg = '';
    if (this.step === 'near') this.step = 'far';
    else this.finish();
    this.onChange();
  }

  finish() {
    const p = settings.probe, r = shaftFromTouches(this.pts[0], this.pts[1], p.tipM);
    this.step = 'done';
    this.result = r;
    if (!r.ok) { r.text = r.reason; r.color = COLORS.bad; return; }
    // draw the shaft back to the clamp touch (+ 10 mm)
    const along = r.axis.reduce((s, a, i) => s + a * (p.tipM[i] - this.pts[1][i]), 0);
    Object.assign(p, { hasAxis: true, axis: r.axis.map(x => +x.toFixed(6)), lenM: +(along + 0.01).toFixed(4), axisApartMM: +r.apartMM.toFixed(0), axisErrDeg: 0, adjDeg: [0, 0], axisBy: 'touches',
      axisDate: new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) });
    r.color = COLORS.good;
    r.text = `Shaft saved: it was ${r.guessDeg.toFixed(0)}° off the guess.\nTouches ${r.apartMM.toFixed(0)} mm apart · tip off ${r.tipOffMM.toFixed(1)} mm\nThen set "Hook" to match.`;
    changed();
  }

  view() {
    const done = this.step === 'done', live = this.acc ? 'Recording… hold still' : this.msg;
    return {
      title: 'Probe shaft direction',
      text: '1. Hold the probe still.\n2. Scope tip on shaft behind the hook,\n    press the RIGHT TRIGGER.\n3. Same near the clamp.\nA = back.',
      live: live || (done ? '' : this.step === 'near' ? 'Next: touch 1 (near the hook)' : 'Next: touch 2 (near the clamp)'),
      liveColor: this.msg ? COLORS.bad : COLORS.info,
      result: this.result ? this.result.text : '', resultColor: this.result ? this.result.color : COLORS.text,
      trig: done ? 'Again (trigger)' : this.step === 'near' ? 'Touch 1 (trigger)' : 'Touch 2 (trigger)',
    };
  }
}

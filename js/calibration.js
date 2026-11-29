// Instrument calibration in MR, step by step: the scope rod (settings.calib, right hand) or the probe hook
// (settings.probe, left hand) — same steps, same code. Uses the RAW grip pose (not the smoothed one).
// Step 1 Rod tip: tip in a small dent (or a bottle cap), swing the controller in a cone (pivot calibration).
// Step 2 Rod direction: rod in a short still tube, twist it around its own axis.
// Then: Wander test: tip on a pencil dot, tilt around it, see how far the tip sphere moves.
// Right trigger = start / stop recording. A = accept / next. The thumbstick is not used (light post).
import * as THREE from 'three';
import { settings, changed } from './settings.js';
import { solvePivot, solveAxis, swingDegFromMean, rotAngleDeg, angleDeg, PIVOT_LIMITS, AXIS_LIMITS } from './calibmath.js';

const TRIM_S = 0.25;       // drop this much at the start and end (the trigger press jolts the hand)
const ENOUGH_S = 10;       // buzz here: "you can stop"
const MAX_S = 30;          // stop by itself
const WANDER_GOOD_MM = 2, WANDER_OK_MM = 3, WANDER_MIN_TILT = 15;
export const COLORS = { good: '#3fe07a', ok: '#ffc04d', bad: '#ff6b6b', info: '#9fe0ff', text: '#e6eef2' };

/** Step texts. probe = the hook (the tube may not pass the hook: a V-notch works too). */
const instructions = (step, probe, hand) => ({
  tip: [`1. Rest the ${probe ? 'hook' : 'rod'} tip in a small dent (or a bottle cap).`,
        `2. Press the ${hand} TRIGGER to start.`,
        '3. Swing the controller in a wide cone for about 10 s. Keep the tip in the dent.',
        '4. Press the trigger again to stop.'],
  axis: probe ? ['1. Lay the shaft in a short tube or a V-notch. Hold it still.',
                 `2. Press the ${hand} TRIGGER to start.`,
                 '3. Roll the probe about its shaft, both ways, about 10 s.',
                 '4. Press the trigger again to stop.']
              : ['1. Put the rod through the short tube. Hold the tube still.',
                 `2. Press the ${hand} TRIGGER to start.`,
                 '3. Twist the rod like a key, both ways, for about 10 s.',
                 '4. Press the trigger again to stop.'],
  wander: [`1. Put the ${probe ? 'hook' : 'rod'} tip on a pencil dot.`,
           `2. Press the ${hand} TRIGGER to start.`,
           '3. Tilt around the dot. Keep the real tip still.',
           '4. Watch the number. Trigger again to stop.'],
})[step];

/** Row-major 3×3 rotation from a quaternion. */
export function rowMajor(q) {
  const e = new THREE.Matrix4().makeRotationFromQuaternion(q).elements; // column-major
  return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
}

export class Calibrator {
  /**
   * @param o.store    () => the settings object written (settings.calib for the rod, settings.probe for the probe)
   * @param o.label    'Rod' or 'Probe' (texts);  o.hand () => 'RIGHT' / 'LEFT' (the hand that holds it)
   * @param o.rawGrip  () => { position, quaternion } of that hand's grip this frame, or null if not tracked
   * @param o.tipWorld (v) => tip sphere position in the room (what you see)
   * @param o.dirWorld (v) => rod direction in the room
   * @param o.haptic   (intensity 0..1, ms) => vibrate the right controller
   * @param o.onChange () => something to redraw
   */
  constructor(o) {
    this.store = () => settings.calib; this.label = 'Rod'; this.hand = () => 'RIGHT';
    Object.assign(this, o);
    const c = this.store();
    this.step = c.hasTip && c.hasAxis ? 'done' : 'tip';
    this.phase = 'ready';   // 'ready' | 'rec' | 'result'
    this.samples = [];
    this.result = null;
    this.live = '';
    this.liveColor = COLORS.info;
  }

  isRecording() { return this.phase === 'rec'; }

  // ---------- buttons ----------
  /** Right trigger: start, stop, or try again. */
  trigger() {
    if (this.step === 'done') return;
    if (this.phase === 'rec') this.stop();
    else this.start();
  }

  /** A button: accept and go on. */
  next() {
    if (this.phase === 'rec') return;
    if (this.step === 'tip' && this.result && this.result.ok) this.go('axis');
    else if (this.step === 'axis' && this.result && this.result.ok) this.go('done');
    else if (this.step === 'done') this.go('wander');
    else if (this.step === 'wander') this.go('done');
  }

  recalibrate() { this.go('tip'); }
  wanderTest() { this.go('wander'); }
  /** After "Clear calibration" or an import. */
  reset() { const c = this.store(); this.go(c.hasTip && c.hasAxis ? 'done' : 'tip'); }

  go(step) {
    this.step = step; this.phase = 'ready'; this.result = null; this.samples = []; this.live = '';
    this.onChange();
  }

  start() {
    this.phase = 'rec'; this.result = null; this.samples = []; this.t0 = null;
    this.sumR = new Array(9).fill(0); this.buzzed = false; this.maxTwist = 0;
    this.live = 'Recording… keep going'; this.liveColor = COLORS.info;
    this.haptic(0.6, 80);
    this.onChange();
  }

  stop() {
    this.phase = 'result';
    this.haptic(0.6, 80);
    const tEnd = this.samples.length ? this.samples[this.samples.length - 1].time : 0;
    const s = this.samples.filter(x => x.time >= TRIM_S && x.time <= tEnd - TRIM_S);
    if (this.step === 'tip') this.finishTip(s);
    else if (this.step === 'axis') this.finishAxis(s);
    else this.finishWander(s);
    this.live = '';
    this.onChange();
  }

  // ---------- every frame ----------
  update(timeS) {
    if (this.phase !== 'rec') return;
    if (this.t0 === null) this.t0 = timeS;
    const time = timeS - this.t0;
    const g = this.rawGrip();
    if (g) {
      const R = rowMajor(g.quaternion);
      const sample = { R, t: [g.position.x, g.position.y, g.position.z], time };
      if (this.step === 'wander') {
        sample.tip = this.tipWorld(new THREE.Vector3());
        sample.dir = this.dirWorld(new THREE.Vector3());
      }
      this.samples.push(sample);
      for (let k = 0; k < 9; k++) this.sumR[k] += R[k];
    }
    if (time >= ENOUGH_S && !this.buzzed) { this.buzzed = true; this.haptic(1, 150); }
    this.updateLive(time);
    if (time >= MAX_S) this.stop();
  }

  updateLive(time) {
    const n = this.samples.length, sec = `${time.toFixed(0)} s · ${n} samples`;
    const enough = time >= ENOUGH_S ? ' · enough, press trigger' : '';
    if (!n) { this.live = `${sec} · controller not seen`; this.liveColor = COLORS.bad; return; }
    if (this.step === 'tip') {
      const swing = swingDegFromMean(this.sumR.map(x => x / n));
      const wide = swing >= PIVOT_LIMITS.minSwingDeg;
      this.live = `${sec} · swing ${swing.toFixed(0)}°${wide ? enough : ' · swing wider'}`;
      this.liveColor = wide ? COLORS.good : COLORS.ok;
    } else if (this.step === 'axis') {
      const R0 = this.samples[0].R, R = this.samples[n - 1].R;
      this.maxTwist = Math.max(this.maxTwist, rotAngleDeg(R0, R)); // from the start pose
      const big = this.maxTwist >= AXIS_LIMITS.minTwistDeg / 2;
      this.live = `${sec} · twist ${this.maxTwist.toFixed(0)}°${big ? enough : ' · twist more'}`;
      this.liveColor = big ? COLORS.good : COLORS.ok;
    } else {
      const w = this.wanderStats(this.samples.filter(x => x.time >= TRIM_S));
      if (!w) return;
      this.live = `Now ${w.nowMM.toFixed(1)} mm · max ${w.maxMM.toFixed(1)} mm · tilt ${w.tiltDeg.toFixed(0)}°`;
      this.liveColor = w.maxMM < WANDER_GOOD_MM ? COLORS.good : w.maxMM < WANDER_OK_MM ? COLORS.ok : COLORS.bad;
    }
  }

  // ---------- results ----------
  finishTip(s) {
    const r = solvePivot(s);
    this.result = r;
    if (!r.ok) { r.text = r.reason; r.color = COLORS.bad; return; }
    const L = PIVOT_LIMITS;
    const grade = r.rmsMM < L.goodRmsMM ? 'good' : r.rmsMM < L.okRmsMM ? 'fair, try again for better' : 'poor, try again';
    r.color = r.rmsMM < L.goodRmsMM ? COLORS.good : r.rmsMM < L.okRmsMM ? COLORS.ok : COLORS.bad;
    r.text = `${this.label} tip error ${r.rmsMM.toFixed(2)} mm RMS: ${grade}.\n${r.n} samples used of ${r.nTotal} · swing ${r.swingDeg.toFixed(0)}° · ` +
      `tip ${Math.round(Math.hypot(...r.tip) * 1000)} mm from grip`;
    // use it at once (the green tip sphere moves to the new tip) and save
    const c = this.store();
    c.tipM = r.tip.map(x => +x.toFixed(6)); c.hasTip = true; c.use = true;
    if (c.adjMM) c.adjMM = [0, 0, 0];   // probe: the fine-adjust shift belonged to the old tip
    c.tipRmsMM = +r.rmsMM.toFixed(2); c.swingDeg = +r.swingDeg.toFixed(1); c.tipSamples = r.n;
    c.date = new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }); // local time
    changed();
  }

  finishAxis(s) {
    const c = this.store();
    const r = solveAxis(s, c.hasTip ? c.tipM : null);
    this.result = r;
    if (!r.ok) { r.text = r.reason; r.color = COLORS.bad; return; }
    const L = AXIS_LIMITS;
    r.color = r.errDeg < L.goodDeg ? COLORS.good : r.errDeg < L.okDeg ? COLORS.ok : COLORS.bad;
    const grade = r.errDeg < L.goodDeg ? 'good' : r.errDeg < L.okDeg ? 'fair' : 'poor, try again';
    const off = r.offAxisMM === null ? '' : ` · tip off the axis ${r.offAxisMM.toFixed(1)} mm`;
    r.text = `${this.label === 'Probe' ? 'Shaft' : 'Rod'} direction error ${r.errDeg.toFixed(2)}°: ${grade}.\nTwist ${r.twistDeg.toFixed(0)}° · ${r.n} samples${off}`;
    c.axis = r.axis.map(x => +x.toFixed(6)); c.hasAxis = true; c.use = true;
    c.axisErrDeg = +r.errDeg.toFixed(2); c.twistDeg = +r.twistDeg.toFixed(0);
    c.offAxisMM = r.offAxisMM === null ? 0 : +r.offAxisMM.toFixed(2);
    if (c.adjDeg) { c.adjDeg = [0, 0]; c.axisBy = 'roll'; c.lenM = Math.max(0.08, +r.axis.reduce((t, a, i) => t + a * c.tipM[i], 0).toFixed(4)); } // probe
    changed();
  }

  /** Spread of the tip sphere around its mean position. */
  wanderStats(s) {
    if (!s.length) return null;
    const c = new THREE.Vector3();
    for (const x of s) c.add(x.tip);
    c.divideScalar(s.length);
    let max = 0, tilt = 0;
    for (const x of s) { max = Math.max(max, x.tip.distanceTo(c)); tilt = Math.max(tilt, angleDeg(x.dir.toArray(), s[0].dir.toArray())); }
    return { nowMM: s[s.length - 1].tip.distanceTo(c) * 1000, maxMM: max * 1000, tiltDeg: tilt, n: s.length };
  }

  finishWander(s) {
    const w = this.wanderStats(s);
    if (!w || w.n < 30) { this.result = { ok: false, text: 'Too short. Record for a few seconds.', color: COLORS.bad }; return; }
    const filt = settings.filter.on ? 'smoothing on' : 'smoothing off';
    let text = `${this.label} tip moved at most ${w.maxMM.toFixed(1)} mm (aim: under ${WANDER_GOOD_MM} mm).\nTilt ${w.tiltDeg.toFixed(0)}° · ${filt}`;
    if (w.tiltDeg < WANDER_MIN_TILT) text += ` · tilt more (${WANDER_MIN_TILT}°+)`;
    const color = w.maxMM < WANDER_GOOD_MM ? COLORS.good : w.maxMM < WANDER_OK_MM ? COLORS.ok : COLORS.bad;
    this.result = { ok: true, text, color, ...w };
  }

  // ---------- what the panel shows ----------
  view() {
    const c = this.store(), probe = this.label === 'Probe', L = this.label, h = this.hand();
    const v = { live: this.live, liveColor: this.liveColor, result: this.result ? this.result.text : '',
      resultColor: this.result ? this.result.color : COLORS.text, trig: '', a: '' };
    const rec = this.phase === 'rec';
    v.trig = rec ? 'Stop (trigger)' : this.phase === 'result' ? 'Again (trigger)' : 'Start (trigger)';
    if (this.step === 'tip') {
      v.title = `Step 1 of 2 · ${L} tip`;
      v.text = instructions('tip', probe, h).join('\n');
      if (this.result && this.result.ok) v.a = 'Next step (A)';
    } else if (this.step === 'axis') {
      v.title = `Step 2 of 2 · ${probe ? 'Shaft' : 'Rod'} direction`;
      v.text = instructions('axis', probe, h).join('\n');
      if (this.result && this.result.ok) v.a = 'Finish (A)';
    } else if (this.step === 'wander') {
      v.title = 'Wander test';
      v.text = instructions('wander', probe, h).join('\n');
      if (!rec) v.a = 'Done (A)';
    } else {
      v.title = c.hasTip && c.hasAxis ? 'Calibration saved' : 'Not calibrated';
      v.text = c.hasTip && c.hasAxis
        ? `${L} tip error ${c.tipRmsMM.toFixed(2)} mm RMS\n${probe ? 'Shaft' : 'Rod'} direction error ${c.axisErrDeg.toFixed(2)}°\nSaved ${c.date}\n\n` +
          `Next: press A for the wander test. Use Recalibrate if the ${L.toLowerCase()} was moved in its clamp.`
        : 'Press Recalibrate to start.';
      v.trig = '';
      v.a = 'Wander test (A)';
    }
    return v;
  }
}

/** One line for the debug box. */
export function calibSummary() {
  const c = settings.calib;
  if (!c.hasTip) return 'Calib: none (manual sliders)';
  const dir = c.hasAxis ? `dir ${c.axisErrDeg.toFixed(1)}°` : 'dir from sliders';
  return `Calib: tip ${c.tipRmsMM.toFixed(2)} mm RMS · ${dir}${c.use ? '' : ' · OFF (manual)'}`;
}

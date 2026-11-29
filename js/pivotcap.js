// One-step pivot capture for ANY instrument (probe hook or scope): rest the tip in a small dent, swing the controller
// in a cone for about 10 s. The solver (js/calibmath.js solvePivot) is the algebraic least-squares pivot fit:
// Rᵢ·tip + tᵢ = pivot for all samples at once, one outlier pass. It gives the tip in the grip frame and the RMS error.
// Uses the RAW grip pose. target 'probe' -> settings.probe, 'scope' -> settings.calib (tip only; the rod direction
// stays as it was). Trigger of the hand being calibrated = start / stop.
import { settings, changed } from './settings.js';
import { solvePivot, swingDegFromMean, PIVOT_LIMITS } from './calibmath.js';
import { rowMajor, COLORS } from './calibration.js';

const TRIM_S = 0.25, ENOUGH_S = 10, MAX_S = 30;
const NAMES = { probe: 'Probe hook', scope: 'Scope rod' };

export class PivotCapture {
  /**
   * @param o.rawGrip  (target) => the grip of that instrument's hand this frame, or null if not tracked
   * @param o.haptic   (target, intensity, ms)
   * @param o.onChange () => redraw the panel
   */
  constructor(o) {
    Object.assign(this, o);
    this.target = 'probe';
    this.phase = 'ready';   // 'ready' | 'rec' | 'result'
    this.samples = []; this.result = null; this.live = ''; this.liveColor = COLORS.info;
  }

  isRecording() { return this.phase === 'rec'; }
  setTarget(t) { if (this.phase === 'rec') return; this.target = t; this.phase = 'ready'; this.result = null; this.live = ''; this.onChange(); }
  trigger() { if (this.phase === 'rec') this.stop(); else this.start(); }

  start() {
    this.phase = 'rec'; this.result = null; this.samples = []; this.t0 = null; this.buzzed = false;
    this.sumR = new Array(9).fill(0);
    this.live = 'Recording… keep going'; this.liveColor = COLORS.info;
    this.haptic(this.target, 0.6, 80);
    this.onChange();
  }

  /** Stop and solve. Trims the first and last 0.25 s (the trigger press jolts the hand). */
  stop() {
    this.phase = 'result';
    this.haptic(this.target, 0.6, 80);
    const tEnd = this.samples.length ? this.samples[this.samples.length - 1].time : 0;
    this.finish(this.samples.filter(x => x.time >= TRIM_S && x.time <= tEnd - TRIM_S));
    this.live = '';
    this.onChange();
  }

  /** Every frame while recording. */
  update(timeS) {
    if (this.phase !== 'rec') return;
    if (this.t0 === null) this.t0 = timeS;
    const time = timeS - this.t0, g = this.rawGrip(this.target);
    if (g) {
      const R = rowMajor(g.quaternion);
      this.samples.push({ R, t: [g.position.x, g.position.y, g.position.z], time });
      for (let k = 0; k < 9; k++) this.sumR[k] += R[k];
    }
    if (time >= ENOUGH_S && !this.buzzed) { this.buzzed = true; this.haptic(this.target, 1, 150); }
    const n = this.samples.length, sec = `${time.toFixed(0)} s · ${n} samples`;
    if (!n) { this.live = `${sec} · controller not seen`; this.liveColor = COLORS.bad; }
    else {
      const swing = swingDegFromMean(this.sumR.map(x => x / n)), wide = swing >= PIVOT_LIMITS.minSwingDeg;
      this.live = `${sec} · swing ${swing.toFixed(0)}°${wide ? (time >= ENOUGH_S ? ' · enough, press trigger' : '') : ' · swing wider'}`;
      this.liveColor = wide ? COLORS.good : COLORS.ok;
    }
    if (time >= MAX_S) this.stop();
  }

  finish(s) {
    const r = solvePivot(s), L = PIVOT_LIMITS;
    this.result = r;
    if (!r.ok) { r.text = r.reason; r.color = COLORS.bad; return; }
    const good = r.rmsMM < L.goodRmsMM, fair = r.rmsMM < L.okRmsMM;
    r.color = good ? COLORS.good : fair ? COLORS.ok : COLORS.bad;
    r.text = `${NAMES[this.target]} tip error ${r.rmsMM.toFixed(2)} mm RMS: ${good ? 'good' : fair ? 'fair, try again for better' : 'poor, try again'}.\n` +
      `${r.n} of ${r.nTotal} samples · swing ${r.swingDeg.toFixed(0)}° · tip ${Math.round(Math.hypot(...r.tip) * 1000)} mm from grip` +
      (this.target === 'scope' ? '\nScope tip changed: register again.' : '');
    const date = new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    const tip = r.tip.map(x => +x.toFixed(6));
    if (this.target === 'probe') {
      Object.assign(settings.probe, { tipM: tip, hasTip: true, rmsMM: +r.rmsMM.toFixed(2), swingDeg: +r.swingDeg.toFixed(1), n: r.n, date });
    } else {
      const c = settings.calib;   // same fields as the rod calibration (step 1), used at once
      Object.assign(c, { tipM: tip, hasTip: true, use: true, tipRmsMM: +r.rmsMM.toFixed(2), swingDeg: +r.swingDeg.toFixed(1), tipSamples: r.n, date });
    }
    changed();
  }

  view() {
    const rec = this.phase === 'rec', n = NAMES[this.target];
    return {
      title: `${n} · tip calibration`,
      text: `1. Tip in a small dent (bottle cap).\n2. Press the ${this.target === 'probe' ? 'LEFT' : 'RIGHT'} TRIGGER.\n3. Swing in a wide cone, about 10 s.\n4. Press the trigger again.`,
      live: this.live, liveColor: this.liveColor,
      result: this.result ? this.result.text : '', resultColor: this.result ? this.result.color : COLORS.text,
      trig: rec ? 'Stop (trigger)' : this.phase === 'result' ? 'Again (trigger)' : 'Start (trigger)',
    };
  }
}

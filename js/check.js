// Step 8 accuracy check in MR (panel tab "Check"). Uses the RAW right-grip pose, like calibration and registration.
// Dot check: touch the pencil dots again (right trigger, tip averaged 0.5 s, must stay within 1.5 mm); each touch is
//   compared with where the SAVED registration draws that dot. A = result: error per dot, RMS, worst, PASS / FAIL against
//   the limit (3 mm default), drift warning (common shift / turn of all dots, or error growing since the first check).
//   "Register from these dots" makes a new dots-only registration from the same touches.
// Pivot check: tip in a dent, swing ~10 s (trigger start / stop): how far the SAVED tip wanders, and how far the real tip
//   is from it (rod moved in its clamp?). "Use new tip" saves the new tip.
// Results (last 50) in settings.check.results; the newest one for the registration in use drives the monitor warning.
import * as THREE from 'three';
import { settings, changed } from './settings.js';
import { DOT_IDS, scanPoint } from './landmarks.js';
import { COLORS, rowMajor } from './calibration.js';
import { checkDots, driftTrend, pivotCheck, CHECK_LIMITS } from './checkmath.js';

const TRIM_S = 0.15, HOLD_S = 0.5, STILL_MM = 1.5;   // dot touch: same rules as the registration
const PIV_TRIM_S = 0.25, PIV_ENOUGH_S = 10, PIV_MAX_S = 30;
const KEEP = 50;
const f1 = x => x.toFixed(1);
const stamp = () => new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export class Checker {
  /**
   * @param o.reg      the Registrar (js/registration.js): its pose T, rawTip(), solveDots()
   * @param o.rawGrip  () => right grip { position, quaternion } or null
   * @param o.names    names of dots 1–7
   * @param o.haptic   (intensity, ms) => vibrate the right controller
   * @param o.onChange () => redraw the panel
   */
  constructor(o) {
    Object.assign(this, o);
    this.step = 'start';    // 'start' | 'dots' | 'result' | 'pivot' | 'pivotResult'
    this.phase = 'ready';   // 'ready' | 'hold' (dot) | 'rec' (pivot swing)
    this.touched = new Map(); this.skipped = new Set(); this.cur = 0;
    this.res = null; this.piv = null; this.msg = ''; this.msgColor = COLORS.info; this.live = '';
  }

  isBusy() { return this.phase !== 'ready'; }

  /** Back to the start (registration cleared, settings imported, MR ended). */
  reset() {
    this.step = 'start'; this.phase = 'ready'; this.touched = new Map(); this.skipped = new Set(); this.cur = 0;
    this.res = null; this.piv = null; this.live = ''; this.say('');
  }
  say(t, c = COLORS.info) { this.msg = t; this.msgColor = c; }

  /** Why a check cannot run now ('' = it can). The pivot check needs only the calibration. */
  ready(pivot = this.step === 'pivot' || this.step === 'pivotResult') {
    if (!(settings.calib.hasTip && settings.calib.use)) return 'Calibrate the rod first (tab Calib).';
    if (!pivot && !this.reg.T) return 'Register the knee first (tab Register).';
    return '';
  }

  firstOpen(after = 0) {
    const open = i => scanPoint(i) && !this.touched.has(i) && !this.skipped.has(i);
    return DOT_IDS.find(i => i > after && open(i)) || DOT_IDS.find(open) || 0;
  }

  // ---------- buttons ----------
  /** Right trigger: record a dot / start or stop the pivot swing / start a new check. */
  trigger() {
    const why = this.ready();
    if (why) { this.say(why, COLORS.bad); this.onChange(); return; }
    if (this.phase === 'rec') { this.stopPivot(); return; }
    if (this.phase !== 'ready') return;
    if (this.step === 'pivot' || this.step === 'pivotResult') { this.startPivot(); return; }
    if (this.step !== 'dots') { this.startDots(); this.onChange(); return; }   // start only: no touch recorded yet
    if (!this.cur) { this.say('All dots done. Press A for the result.'); this.onChange(); return; }
    this.phase = 'hold'; this.t0 = null; this.samples = [];
    this.say(`Hold still… recording dot ${this.cur}`);
    this.haptic(0.4, 40);
    this.onChange();
  }

  /** A: result (dots) / back. */
  next() {
    if (this.isBusy()) return;
    if (this.step === 'dots') this.finishDots();
    else if (this.step === 'pivotResult' || this.step === 'pivot') { this.step = this.res ? 'result' : 'start'; this.say(''); this.onChange(); }
    else if (this.step === 'result' || this.step === 'start') { this.startDots(); this.onChange(); }
  }

  startDots() {
    this.step = 'dots'; this.phase = 'ready'; this.touched = new Map(); this.skipped = new Set();
    this.cur = this.firstOpen(); this.res = null;
    this.say(this.cur ? '' : 'No dots on the scan: mark them on the web page first.', this.cur ? COLORS.info : COLORS.bad);
  }

  /** Touch a dot again (its row on the panel). */
  selectDot(i) {
    if (this.isBusy() || !scanPoint(i)) return;
    if (this.step !== 'dots') { const t = this.touched; this.startDots(); this.touched = t; }
    this.cur = i; this.skipped.delete(i);
    this.say(`Touch dot ${i} again.`);
    this.onChange();
  }

  skip() {
    if (this.isBusy() || this.step !== 'dots' || !this.cur) return;
    this.skipped.add(this.cur); this.touched.delete(this.cur);
    this.cur = this.firstOpen(this.cur);
    this.say(this.cur ? '' : 'Press A for the result.');
    this.onChange();
  }

  /** Limit button: 2 → 2.5 → 3 → 4 → 5 → 1.5 mm. */
  nextLimit() {
    const L = [1.5, 2, 2.5, 3, 4, 5], c = settings.check;
    c.limitMM = L[(L.indexOf(c.limitMM) + 1) % L.length];
    if (this.res && this.res.ok) this.res = this.compute();      // the result is graded again with the new limit
    changed(); this.onChange();
  }

  pivotMode() {
    if (this.isBusy()) return;
    this.step = 'pivot'; this.piv = null; this.say('');
    this.onChange();
  }

  // ---------- dots ----------
  /** Touched dots with their scan points, in dot order. */
  pairs() {
    const ids = DOT_IDS.filter(i => this.touched.has(i) && scanPoint(i));
    return { ids, P: ids.map(i => scanPoint(i)), Q: ids.map(i => this.touched.get(i)) };
  }

  compute() {
    const { ids, P, Q } = this.pairs();
    const r = checkDots(P, Q, this.reg.T, settings.check.limitMM);
    r.ids = ids;
    return r;
  }

  /** Error (mm) of one touched dot against the saved registration. */
  dotErr(i) {
    const q = this.touched.get(i), p = scanPoint(i);
    if (!q || !p || !this.reg.T) return -1;
    const R = this.reg.T.R, t = this.reg.T.t;
    const w = [0, 1, 2].map(k => R[k * 3] * p[0] + R[k * 3 + 1] * p[1] + R[k * 3 + 2] * p[2] + t[k]);
    return Math.hypot(w[0] - q[0], w[1] - q[1], w[2] - q[2]) * 1000;
  }

  finishDots() {
    const r = this.compute();
    if (!r.ok) { this.say(r.reason, COLORS.bad); this.onChange(); return; }
    this.res = r; this.step = 'result';
    const errMM = DOT_IDS.map(i => { const k = r.ids.indexOf(i); return k < 0 ? -1 : +r.errMM[k].toFixed(2); });
    this.save({ kind: 'dots', n: r.n, rmsMM: +r.rmsMM.toFixed(2), meanMM: +r.meanMM.toFixed(2), maxMM: +r.maxMM.toFixed(2),
      worstDot: r.ids[r.worst], pass: r.pass, limitMM: settings.check.limitMM, errMM,
      shiftMM: r.drift ? +r.drift.shiftMM.toFixed(2) : -1, turnDeg: r.drift ? +r.drift.turnDeg.toFixed(2) : -1,
      leftMM: r.drift ? +r.drift.leftMM.toFixed(2) : -1, driftWarn: r.driftWarn });
    this.haptic(1, r.pass ? 120 : 400);
    this.say(r.pass ? 'PASS: the registration is still good.' : `FAIL: register again${r.driftWarn ? ' (the knee seems to have moved)' : ''}.`,
      r.pass ? COLORS.good : COLORS.bad);
    this.onChange();
  }

  /** New dots-only registration from the touches of this check. */
  registerFromDots() {
    if (this.isBusy() || !this.res || !this.res.ok) return;
    const reg = this.reg;
    reg.startOver(true);
    reg.touched = new Map(this.touched);
    reg.solveDots();                         // Horn fit, saved, new anchor (same as the Register tab)
    if (!settings.reg.has || reg.step !== 'result') { this.say(reg.msg || 'Fit failed.', COLORS.bad); this.onChange(); return; }
    const last = settings.check.results[settings.check.results.length - 1];
    if (last) last.reregistered = true;
    this.res = null; this.step = 'start';
    this.say(`Registered again: RMS ${f1(settings.reg.rmsMM)} mm (${settings.reg.n} dots). Check again.`, COLORS.good);
    changed(); this.onChange();
  }

  // ---------- pivot ----------
  startPivot() {
    this.step = 'pivot'; this.phase = 'rec'; this.piv = null; this.samples = []; this.t0 = null; this.buzzed = false;
    this.live = 'Recording… swing in a cone';
    this.haptic(0.6, 80);
    this.onChange();
  }

  stopPivot() {
    this.phase = 'ready'; this.haptic(0.6, 80); this.live = '';
    const tEnd = this.samples.length ? this.samples[this.samples.length - 1].time : 0;
    const s = this.samples.filter(x => x.time >= PIV_TRIM_S && x.time <= tEnd - PIV_TRIM_S);
    const r = pivotCheck(s, settings.calib.tipM);
    this.piv = r; this.step = 'pivotResult';
    if (!r.ok) { this.say(r.reason, COLORS.bad); this.onChange(); return; }
    this.save({ kind: 'pivot', savedRmsMM: +r.savedRmsMM.toFixed(2), savedMaxMM: +r.savedMaxMM.toFixed(2),
      newRmsMM: +r.newRmsMM.toFixed(2), movedMM: +r.movedMM.toFixed(2), swingDeg: +r.swingDeg.toFixed(1), n: r.n,
      pass: r.grade !== 'poor' && !r.moved });
    this.say(r.moved ? `Tip ${f1(r.movedMM)} mm off: rod moved in clamp? Use new tip.`
      : r.grade === 'poor' ? 'Saved tip wanders a lot: recalibrate (tab Calib).' : 'Saved tip calibration still good.',
    r.moved || r.grade === 'poor' ? COLORS.bad : r.grade === 'good' ? COLORS.good : COLORS.ok);
    this.onChange();
  }

  /** Save the tip found by the pivot check as the new calibrated tip. */
  useNewTip() {
    const r = this.piv;
    if (!r || !r.ok || !r.fitOk || this.isBusy()) return;
    const c = settings.calib;
    c.tipM = r.newTip.map(x => +x.toFixed(6)); c.tipRmsMM = +r.newRmsMM.toFixed(2); c.swingDeg = +r.swingDeg.toFixed(1);
    c.tipSamples = r.n; c.date = stamp();
    this.piv = { ...r, used: true };
    this.say('New tip saved. Now register again (old tip used).', COLORS.ok);
    changed(); this.onChange();
  }

  // ---------- saved results ----------
  save(entry) {
    const R = settings.check.results;
    R.push({ ...entry, date: stamp(), time: Date.now(), regStamp: settings.reg.stamp || 0, regDate: settings.reg.date });
    if (R.length > KEEP) R.splice(0, R.length - KEEP);
    changed();
  }

  /** Newest dot check of the registration in use (or null). */
  lastDots() {
    const R = settings.check.results;
    for (let k = R.length - 1; k >= 0; k--) if (R[k].kind === 'dots' && R[k].regStamp === (settings.reg.stamp || 0) && !R[k].reregistered) return R[k];
    return null;
  }

  trend() { return driftTrend(settings.check.results, settings.reg.stamp || 0); }

  /** Two short lines for the OR monitor when the registration in use failed its check, else []. */
  warning() {
    if (!settings.reg.has) return [];
    const l = this.lastDots(), tr = this.trend();
    if (l && l.driftWarn) return ['Knee moved?', `drift ${f1(l.shiftMM)} mm`];
    if (tr && tr.warn) return ['Accuracy drift', `+${f1(tr.growMM)} mm`];
    if (l && !l.pass) return ['Check failed', 'register again'];
    return [];
  }

  // ---------- every frame in MR ----------
  update(timeS) {
    if (this.phase === 'hold') this.updateHold(timeS);
    else if (this.phase === 'rec') this.updatePivot(timeS);
  }

  updateHold(timeS) {
    if (this.t0 === null) this.t0 = timeS;
    const t = timeS - this.t0, tip = this.reg.rawTip();
    if (tip && t >= TRIM_S) this.samples.push(tip);
    if (t < TRIM_S + HOLD_S || (this.samples.length < 5 && t < TRIM_S + HOLD_S + 1)) return;   // slow frames: < 5 samples yet -> record up to 1 s longer
    this.phase = 'ready';
    if (this.samples.length < 5) { this.say('Controller not seen (tracking lost?). Try again.', COLORS.bad); this.onChange(); return; }
    const c = this.samples.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(this.samples.length);
    const moveMM = Math.max(...this.samples.map(v => v.distanceTo(c))) * 1000;
    if (moveMM > STILL_MM) { this.say(`The tip moved ${f1(moveMM)} mm. Hold still and press again.`, COLORS.bad); this.haptic(1, 300); this.onChange(); return; }
    const i = this.cur;
    this.touched.set(i, c.toArray());
    const e = this.dotErr(i), L = settings.check.limitMM;
    this.haptic(0.8, 60);
    this.cur = this.firstOpen(i);
    this.say(`Dot ${i}: ${f1(e)} mm${this.cur ? '' : ' · all done, press A'}`, e <= L ? COLORS.good : e <= L * CHECK_LIMITS.worstFactor ? COLORS.ok : COLORS.bad);
    this.onChange();
  }

  updatePivot(timeS) {
    if (this.t0 === null) this.t0 = timeS;
    const time = timeS - this.t0, g = this.rawGrip();
    if (g) this.samples.push({ R: rowMajor(g.quaternion), t: [g.position.x, g.position.y, g.position.z], time });
    if (time >= PIV_ENOUGH_S && !this.buzzed) { this.buzzed = true; this.haptic(1, 150); }
    this.live = `${time.toFixed(0)} s · ${this.samples.length} samples${time >= PIV_ENOUGH_S ? ' · enough, press trigger' : ''}`;
    if (time >= PIV_MAX_S) this.stopPivot();
  }

  // ---------- what the panel shows ----------
  errColor(e) {
    const L = settings.check.limitMM;
    return e <= L ? COLORS.good : e <= L * CHECK_LIMITS.worstFactor ? COLORS.ok : COLORS.bad;
  }

  /** Row for dot i: name, error now (and at registration). */
  row(i) {
    const name = this.names[i - 1] || `Dot ${i}`, regE = settings.reg.errMM[i - 1];
    const at = regE >= 0 ? ` (reg ${f1(regE)})` : '';
    let right = '', color = null;
    if (!scanPoint(i)) right = 'not on scan';
    else if (this.step === 'dots' && this.cur === i) right = this.phase === 'hold' ? 'recording…' : '← now';
    else if (this.touched.has(i) && (this.step === 'dots' || this.step === 'result')) { const e = this.dotErr(i); right = `${f1(e)} mm${at}`; color = this.errColor(e); }
    else if (this.skipped.has(i)) right = 'skipped';
    return { text: `${i}  ${name}`, right, color, now: this.step === 'dots' && this.cur === i };
  }

  view() {
    const why = this.ready(), L = settings.check.limitMM;
    const v = { title: '', text: '', result: '', resultColor: COLORS.text, trig: '', a: '', live: this.live };
    const pass = `Pass: RMS ≤ ${L} mm and no dot over ${f1(L * CHECK_LIMITS.worstFactor)} mm.`;
    if (this.step === 'start') {
      v.title = 'Accuracy check';
      v.text = why || `Touch the pencil dots again: each touch is compared with the SAVED registration. ${pass}`;
      v.trig = why ? '' : 'Start (trigger)'; v.a = why ? '' : 'Start (A)';
    } else if (this.step === 'dots') {
      const n = DOT_IDS.filter(i => scanPoint(i)).length;
      v.title = this.cur ? `Check dot ${this.cur} · touched ${this.touched.size} of ${n}` : `All dots touched (${this.touched.size})`;
      v.text = why || (this.cur ? `${this.names[this.cur - 1] || ''}.\nTip on the pencil dot, hold still, RIGHT TRIGGER.` : 'Press A for the result.');
      v.trig = this.cur && !why ? (this.phase === 'hold' ? 'Hold still…' : `Record dot ${this.cur}`) : '';
      v.a = this.touched.size >= CHECK_LIMITS.minDots ? 'Result (A)' : '';
    } else if (this.step === 'result' && this.res) {
      const r = this.res, d = r.drift;
      v.title = r.pass ? `PASS · RMS ${f1(r.rmsMM)} mm` : `FAIL · RMS ${f1(r.rmsMM)} mm`;
      v.text = `${r.n} dots · mean ${f1(r.meanMM)} mm · worst dot ${r.ids[r.worst]} ${f1(r.maxMM)} mm. ${pass}`;
      v.result = d ? `Common shift ${f1(d.shiftMM)} mm · turn ${f1(d.turnDeg)}° · left after it ${f1(d.leftMM)} mm` +
        (r.driftWarn ? '\nDRIFT: the knee (or room tracking) moved since the registration.' : '\nNo drift (dots did not move together).') : '';
      v.resultColor = r.driftWarn ? COLORS.bad : COLORS.good;
      v.trig = 'Check again (trigger)'; v.a = 'Check again (A)';
    } else if (this.step === 'pivot' || this.step === 'pivotResult') {
      v.title = 'Pivot check (rod tip)';
      v.text = '1. Rod tip in a small dent. 2. RIGHT TRIGGER. 3. Swing the controller in a cone ~10 s, tip still. 4. Trigger.';
      v.trig = this.phase === 'rec' ? 'Stop (trigger)' : this.piv ? 'Again (trigger)' : 'Start (trigger)';
      v.a = 'Back (A)';
      const p = this.piv;
      if (p && p.ok) {
        v.result = `Saved tip wanders ${f1(p.savedRmsMM)} mm RMS (max ${f1(p.savedMaxMM)})${p.moved ? '' : `: ${p.grade}`}\n` +
          `Real tip ${f1(p.movedMM)} mm from the saved tip · new fit ${f1(p.newRmsMM)} mm · swing ${p.swingDeg.toFixed(0)}°`;
        v.resultColor = p.moved || p.grade === 'poor' ? COLORS.bad : p.grade === 'good' ? COLORS.good : COLORS.ok;
      }
    }
    const tr = this.trend();
    v.trend = tr ? `This registration: first check ${f1(tr.firstRmsMM)} → now ${f1(tr.lastRmsMM)} mm RMS ` +
      `(${tr.n} checks, ${Math.round(tr.minutes)} min)${tr.warn ? ' · DRIFT' : ''}` : '';
    v.trendColor = tr && tr.warn ? COLORS.bad : '#8fa6b2';
    return v;
  }
}

/** Lines for the web page (newest first). */
export function checkSummary(n = 5) {
  const R = settings.check.results;
  if (!R.length) return 'No checks yet: in MR use the panel tab "Check".';
  return R.slice(-n).reverse().map(r => r.kind === 'probeMarks'
    ? `${r.date}: probe landmarks ${r.pass ? 'PASS' : 'FAIL'} · gap RMS ${f1(r.gapRmsMM)} mm, worst ${f1(r.maxGapMM)} mm, ` +
      `farthest from spot ${f1(r.maxSpotMM)} mm, ${r.n} spots${r.scopeGapMM && r.scopeGapMM.some(x => x !== null) ? ' (+ scope)' : ''}` +
      `${r.pass ? '' : ` · ${{ probe: 'PROBE CALIBRATION', registration: 'REGISTRATION', both: 'probe + registration', spot: 'knee shifted', unknown: 'cause unknown' }[r.cause] || ''}`}`
    : r.kind === 'dots'
    ? `${r.date}: dots ${r.pass ? 'PASS' : 'FAIL'} · RMS ${f1(r.rmsMM)} mm, worst ${f1(r.maxMM)} mm (dot ${r.worstDot}), ${r.n} dots, ` +
      `limit ${r.limitMM} mm${r.driftWarn ? ` · DRIFT ${f1(r.shiftMM)} mm` : ''}${r.reregistered ? ' · registered again' : ''}`
    : `${r.date}: pivot · saved tip wanders ${f1(r.savedRmsMM)} mm, real tip ${f1(r.movedMM)} mm off${r.pass ? '' : ' · RECALIBRATE'}`).join('\n');
}

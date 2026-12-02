// Probe phase 2: 3-landmark accuracy check on the ATLAS knee (Probe tab -> "Landmark check…", panel page 'probeCheck').
// For each of 3 spots (js/probemath.js PROBE_MARKS; a yellow ball marks it on the real knee and in the scope picture):
//   hook tip on the spot on the REAL bone, hold still, probe-hand trigger (0.5 s average, must stay within 1.5 mm).
//   Optional, first: the SCOPE tip on the same spot, scope trigger (tells a probe error from a registration error).
// Measured per touch: gap = signed distance from the tip to the virtual bone/cartilage surface (atlas SDF; + = above it,
//   − = inside), spot = distance to the marked spot. PASS = every |gap| ≤ 2 mm and every spot ≤ 5 mm.
// "Apply tip shift": the probe tip shift (grip frame) that best removes the gaps, added to the fine adjust (settings.probe.adjMM).
// Raw controller poses (no smoothing), like the calibration and the accuracy check.
// Results go to settings.check.results (kind 'probeMarks', last 50) with the other accuracy checks.
import * as THREE from 'three';
import { settings, changed } from './settings.js';
import { COLORS } from './calibration.js';
import { SCOPE_LAYER } from './scope.js';
import { PROBE_MARKS, MARK_LIMITS, TIP_R_M, gradeMarks, tipShift } from './probemath.js';
import { gradient } from './sdf.js';

const TRIM_S = 0.15, HOLD_S = 0.5, STILL_MM = 1.5, KEEP = 50;
const f1 = x => x.toFixed(1);
const sg = x => `${x < 0 ? '−' : '+'}${Math.abs(x).toFixed(1)}`;   // signed mm for the user
const stamp = () => new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export class ProbeChecker {
  /**
   * @param o.parts    js/parts.js Parts (atlas on/off, its SDF; group = scan frame)
   * @param o.hardDist (x,y,z) => signed distance (m) to bone/cartilage in the scan frame (scope.hardDist)
   * @param o.toScan   () => Matrix4 room -> scan frame, or null (knee not registered)
   * @param o.probePose () => { tip: Vector3 room, q: Quaternion of the probe grip } (raw), or null
   * @param o.scopeTip () => Vector3 room (raw scope grip + calibrated tip), or null
   * @param o.haptic   (who 'probe' | 'scope', intensity, ms)
   * @param o.onChange () => redraw the panel
   */
  constructor(o) {
    Object.assign(this, o);
    this.step = 'start';      // 'start' | 'touch' | 'result'
    this.phase = 'ready';     // 'ready' | 'hold'
    this.who = 'probe';       // instrument being recorded
    this.cur = 0;             // spot index, -1 = all done
    this.touch = PROBE_MARKS.map(() => ({ probe: null, scope: null }));
    this.skipped = new Set();
    this.res = null; this.shift = null; this.msg = ''; this.msgColor = COLORS.info;
    // the spot: a ball seen on the real knee (room view, drawn on top) and a smaller one in the scope picture
    const ball = (r, opts) => new THREE.Mesh(new THREE.SphereGeometry(r, 16, 10), new THREE.MeshBasicMaterial({ color: 0xffd23f, ...opts }));
    this.roomMark = ball(0.0015, { depthTest: false, transparent: true, opacity: 0.9 });
    this.roomMark.renderOrder = 10;
    this.scopeMark = ball(0.001, { transparent: true, opacity: 0.8 });
    this.scopeMark.layers.set(SCOPE_LAYER);
    this.roomMark.visible = this.scopeMark.visible = false;
    this.parts.group.add(this.roomMark, this.scopeMark);   // scan frame
  }

  hand(who) { return who === 'probe' ? 'LEFT' : 'RIGHT'; }   // normal-setup words: the panel swaps them (js/hands.js)
  isBusy() { return this.phase !== 'ready'; }
  say(t, c = COLORS.info) { this.msg = t; this.msgColor = c; }

  /** Why the check cannot run now ('' = it can). */
  ready() {
    const p = settings.probe;
    if (!(this.parts.atlasOn() && this.parts.sdf)) return 'Needs the ATLAS scope view (Parts tab).';
    if (!this.toScan()) return 'Register the knee first (tab Register).';
    if (!p.on) return 'Turn the probe ON (Probe tab).';
    if (!p.hasTip) return 'Calibrate the probe tip first (Probe tab).';
    return '';
  }

  reset() {
    this.step = 'start'; this.phase = 'ready'; this.cur = 0; this.res = null; this.shift = null;
    this.touch = PROBE_MARKS.map(() => ({ probe: null, scope: null }));
    this.skipped = new Set();
    this.say('');
  }

  /** Spot i in the scan frame (metres). Femur spots: they move with the femur in a box knee position (else stay). */
  spot(i) { return this.parts.followPoint(PROBE_MARKS[i].p.map(x => x / 1000), 'femur'); }

  nextOpen(after = -1) {
    const n = PROBE_MARKS.length, open = i => !this.touch[i].probe && !this.skipped.has(i);
    for (let k = 1; k <= n; k++) { const i = (after + k + n) % n; if (open(i)) return i; }
    return -1;
  }

  // ---------- buttons ----------
  /** who = 'probe' (probe-hand trigger) or 'scope' (scope-hand trigger). */
  trigger(who = 'probe') {
    const why = this.ready();
    if (why) { this.say(why, COLORS.bad); this.onChange(); return; }
    if (this.phase !== 'ready') return;
    if (this.step !== 'touch') { this.start(); this.onChange(); return; }   // start only: nothing recorded yet
    if (this.cur < 0) { this.say('All spots done. Press A for the result.'); this.onChange(); return; }
    if (who === 'scope' && !(settings.calib.hasTip && settings.calib.use)) { this.say('Scope not calibrated (tab Calib).', COLORS.bad); this.onChange(); return; }
    this.phase = 'hold'; this.who = who; this.t0 = null; this.samples = [];
    this.say(`Hold still… ${who} on spot ${this.cur + 1}`);
    this.haptic(who, 0.4, 40);
    this.onChange();
  }

  /** A: start / result / again. */
  next() {
    if (this.isBusy()) return;
    if (this.step === 'touch') this.finish();
    else { this.start(); this.onChange(); }
  }

  start() {
    this.reset();
    this.step = 'touch';
    if (this.ready()) this.say(this.ready(), COLORS.bad);
  }

  /** Touch spot i (again): its row on the panel. */
  select(i) {
    if (this.isBusy()) return;
    if (this.step !== 'touch') { const t = this.touch; this.start(); this.touch = t; }
    this.cur = i; this.res = null; this.skipped.delete(i);
    this.say(`Touch spot ${i + 1} again.`);
    this.onChange();
  }

  skip() {
    if (this.isBusy() || this.step !== 'touch' || this.cur < 0) return;
    const i = this.cur;
    this.skipped.add(i);
    this.cur = this.nextOpen(i);
    this.say(this.cur < 0 ? 'Press A for the result.' : `Spot ${i + 1} skipped.`);
    this.onChange();
  }

  // ---------- result ----------
  rows() { return PROBE_MARKS.map((m, i) => ({ i, ...this.touch[i] })).filter(r => r.probe); }

  finish() {
    const rows = this.rows();
    const r = gradeMarks(rows.map(x => ({ gapMM: x.probe.gapMM, spotMM: x.probe.spotMM, scope: x.scope })));
    if (!r.ok) { this.say(r.reason, COLORS.bad); this.onChange(); return; }
    // gap to remove per spot: probe minus scope (same spot: registration error cancels), else probe minus the tip radius
    this.shift = tipShift(rows.map(x => ({ a: x.probe.a, bMM: x.probe.gapMM - (x.scope ? x.scope.gapMM : TIP_R_M * 1000) })));
    this.res = r; this.step = 'result';
    const per = k => PROBE_MARKS.map((m, i) => { const t = this.touch[i][k]; return t ? +t.gapMM.toFixed(2) : null; });
    this.save({ kind: 'probeMarks', n: r.n, pass: r.pass, gapRmsMM: +r.gapRmsMM.toFixed(2), maxGapMM: +r.maxGapMM.toFixed(2),
      maxSpotMM: +r.maxSpotMM.toFixed(2), gapMM: per('probe'), scopeGapMM: per('scope'),
      spotMM: PROBE_MARKS.map((m, i) => (this.touch[i].probe ? +this.touch[i].probe.spotMM.toFixed(2) : null)),
      cause: r.cause, shiftMM: this.shift.ok ? this.shift.shiftMM.map(x => +x.toFixed(2)) : null });
    this.haptic('probe', 1, r.pass ? 120 : 400);
    this.say(r.pass ? 'PASS: the probe tip is on the virtual surface.' : 'FAIL: see below.', r.pass ? COLORS.good : COLORS.bad);
    this.onChange();
  }

  /** Add the suggested shift to the probe tip (fine adjust, probe controller frame). */
  /** Is there a tip shift worth applying (0.5 mm or more)? */
  canShift() { const s = this.shift; return !!(this.step === 'result' && s && s.ok && !s.used && s.sizeMM >= 0.5); }

  applyShift() {
    const s = this.shift;
    if (!this.canShift() || this.isBusy()) return;
    const p = settings.probe;
    p.adjMM = p.adjMM.map((x, i) => +(x + s.shiftMM[i]).toFixed(1));
    s.used = true;
    this.say('Tip shifted (see Adjust…). Check again to confirm.', COLORS.ok);
    changed(); this.onChange();
  }

  save(entry) {
    const R = settings.check.results;
    R.push({ ...entry, date: stamp(), time: Date.now(), regStamp: settings.reg.stamp || 0, regDate: settings.reg.date });
    if (R.length > KEEP) R.splice(0, R.length - KEEP);
    changed();
  }

  // ---------- every frame in MR ----------
  /** @param open is the Probe landmark page showing? */
  update(timeS, open) {
    const show = open && this.step === 'touch' && this.cur >= 0 && !this.ready();
    this.roomMark.visible = this.scopeMark.visible = show;
    if (show) { const p = this.spot(this.cur); this.roomMark.position.fromArray(p); this.scopeMark.position.fromArray(p); }
    if (this.phase === 'hold') this.updateHold(timeS);
  }

  updateHold(timeS) {
    if (this.t0 === null) this.t0 = timeS;
    const t = timeS - this.t0;
    if (t >= TRIM_S) {
      const s = this.who === 'probe' ? this.probePose() : { tip: this.scopeTip() };
      if (s && s.tip) this.samples.push({ tip: s.tip.clone(), q: s.q ? s.q.clone() : null });
    }
    if (t < TRIM_S + HOLD_S || (this.samples.length < 5 && t < TRIM_S + HOLD_S + 1)) return;   // slow frames: < 5 samples yet -> record up to 1 s longer
    this.phase = 'ready';
    const who = this.who, i = this.cur, S = this.samples;
    if (S.length < 5) { this.say('Controller not seen (tracking lost?). Try again.', COLORS.bad); this.onChange(); return; }
    const c = S.reduce((a, x) => a.add(x.tip), new THREE.Vector3()).divideScalar(S.length);
    const moveMM = Math.max(...S.map(x => x.tip.distanceTo(c))) * 1000;
    if (moveMM > STILL_MM) { this.say(`The tip moved ${f1(moveMM)} mm. Hold still and press again.`, COLORS.bad); this.haptic(who, 1, 300); this.onChange(); return; }
    const M = this.toScan();
    if (!M) { this.say('Knee not registered.', COLORS.bad); this.onChange(); return; }
    const scan = c.clone().applyMatrix4(M).toArray(), f = this.hardDist;
    const gapMM = f(...scan) * 1000, sp = this.spot(i);
    const spotMM = Math.hypot(scan[0] - sp[0], scan[1] - sp[1], scan[2] - sp[2]) * 1000;
    const rec = { room: c.toArray(), scan, gapMM, spotMM };
    if (who === 'probe') {
      // surface normal at the touch (scan -> room -> probe grip frame) for the tip shift
      // Far off the surface (> 1.5 mm) the nearest bone may be ANOTHER wall (e.g. in the notch): take the normal at the
      // marked spot instead (0.5 mm above its own surface), so the tip shift sees the intended surface.
      const m = new THREE.Vector3(...PROBE_MARKS[i].n).transformDirection(this.parts.femMat).toArray(), at = Math.abs(gapMM) > 1.5 ? sp.map((x, k) => x + m[k] * 0.0005) : scan;
      let n = gradient(f, at);
      if (!n.some(x => x)) n = m;
      const toRoom = M.clone().invert(), q = S[S.length >> 1].q;
      rec.a = new THREE.Vector3(...n).transformDirection(toRoom).applyQuaternion(q.clone().invert()).toArray();
    }
    this.touch[i][who] = rec;
    this.haptic(who, 0.8, 60);
    const bad = Math.abs(gapMM) > MARK_LIMITS.gapMM || spotMM > MARK_LIMITS.spotMM;
    const txt = `${who === 'probe' ? 'Probe' : 'Scope'} spot ${i + 1}: gap ${sg(gapMM)} mm · ${f1(spotMM)} mm from the spot`;
    if (who === 'probe') this.cur = this.nextOpen(i);
    this.say(txt + (who === 'probe' && this.cur < 0 ? ' · press A' : ''), bad ? COLORS.bad : COLORS.good);
    this.onChange();
  }

  // ---------- what the panel shows ----------
  /** Live line: where the probe tip is now (gap to the virtual surface, distance to the current spot). */
  liveText() {
    if (this.ready()) return '';
    const s = this.probePose(), M = this.toScan();
    if (!s) return 'Probe not seen / tracking lost.';
    const p = s.tip.clone().applyMatrix4(M).toArray(), gap = this.hardDist(...p) * 1000;
    let t = `Probe tip to surface ${gap < 50 ? `${sg(gap)} mm` : 'far'}`;
    if (this.step === 'touch' && this.cur >= 0) {
      const q = this.spot(this.cur), d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * 1000;
      if (d < 30) t += ` · spot ${f1(d)} mm`;
    }
    return t;
  }

  row(i) {
    const m = PROBE_MARKS[i], t = this.touch[i], L = MARK_LIMITS;
    let right = '', color = null;
    if (this.step === 'touch' && this.cur === i && this.phase === 'hold') right = 'recording…';
    else if (t.probe) {
      right = `gap ${sg(t.probe.gapMM)} · ${f1(t.probe.spotMM)} mm off${t.scope ? ` · scope ${sg(t.scope.gapMM)}` : ''}`;
      color = Math.abs(t.probe.gapMM) <= L.gapMM && t.probe.spotMM <= L.spotMM ? COLORS.good : COLORS.bad;
    } else if (t.scope) right = `scope ${sg(t.scope.gapMM)} · probe next`;
    else if (this.step === 'touch' && this.cur === i) right = '← now';
    else if (this.skipped.has(i)) right = 'skipped';
    return { text: `${i + 1}  ${m.short}`, right, color, now: this.step === 'touch' && this.cur === i };
  }

  view() {
    const why = this.ready(), L = MARK_LIMITS, P = this.hand('probe'), Sc = this.hand('scope');
    const v = { title: '', text: '', result: '', resultColor: COLORS.text, a: '' };
    const rule = `Pass: tip within ${L.gapMM} mm of the virtual surface and ${L.spotMM} mm of the spot.`;
    if (this.step === 'start') {
      v.title = 'Probe landmark check';
      v.text = why || `3 spots on the knee (a yellow ball marks each). Hook tip on the REAL bone at the ball, hold still, ${P} trigger. ` +
        `Optional, first: the scope tip on the same spot, ${Sc} trigger. ${rule}`;
      v.a = why ? '' : 'Start (A)';
    } else if (this.step === 'touch') {
      const m = PROBE_MARKS[this.cur];
      v.title = m ? `Spot ${this.cur + 1} of 3: ${m.short}` : `All spots touched (${this.rows().length})`;
      v.text = why || (m ? `${m.hint}\nHook tip on it, hold still, ${P} TRIGGER. (Scope first? ${Sc} trigger.)` : 'Press A for the result.');
      v.a = this.rows().length >= L.minMarks ? 'Result (A)' : '';
    } else if (this.step === 'result' && this.res) {
      const r = this.res, s = this.shift;
      v.title = `${r.pass ? 'PASS' : 'FAIL'} · gap RMS ${f1(r.gapRmsMM)} mm`;
      v.text = `${r.n} spots · worst gap ${f1(r.maxGapMM)} mm · farthest from spot ${f1(r.maxSpotMM)} mm` +
        (r.nScope ? ` · scope gap RMS ${f1(r.scopeRmsMM)} mm` : '') + `. ${rule}`;
      const sh = s && s.ok && s.sizeMM < 0.5 ? '' : s && s.ok ? `\nTip shift: X ${sg(s.shiftMM[0])} Y ${sg(s.shiftMM[1])} Z ${sg(s.shiftMM[2])} mm ` +
        `(gaps ${f1(s.beforeMM)} → ${f1(s.afterMM)} mm${s.dirs < 3 ? `, ${s.dirs} of 3 directions` : ''})` : s && s.reason ? `\n${s.reason}` : '';
      v.result = r.advice + sh;
      v.resultColor = r.pass ? COLORS.good : r.cause === 'unknown' ? COLORS.ok : COLORS.bad;
      v.a = 'Check again (A)';
    }
    return v;
  }
}

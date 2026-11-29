// Registration in MR: put the scan exactly on the real knee.
// 1. Touch pencil dots 1–7 with the calibrated rod tip (right trigger; the tip is averaged over 0.5 s).
// 2. Rigid fit (Horn, no scaling): error per dot and RMS in mm. The scan locks onto the real knee.
// 3. Point refine (Phase 1): touch 30–40 points on condyles, trochlea and plateau (trigger each, 0.5 s still);
//    ICP onto the scanned bone surfaces the scope shows (femur, tibia, patella parts, placed on knee.glb = today's
//    90° setup); mean error before → after, femur and tibia points separately; keep it or go back to the dots fit.
// 4. Saved in localStorage, plus a Quest anchor at the knee so the next MR session finds the same place.
// Uses the RAW right-grip pose (not the smoothed one), like the calibration.
import * as THREE from 'three';
import { settings, changed } from './settings.js';
import { fitRigid, scaleCheck, icp, apply, applyInv } from './regmath.js';
import { DOT_IDS, scanPoint } from './landmarks.js';
import { COLORS } from './calibration.js';

const TRIM_S = 0.15;          // ignore the trigger-press jolt
const HOLD_S = 0.5;           // then average the tip this long
const STILL_MM = 1.5;         // the tip must stay within this while averaging
const PTS_MIN = 20;           // point refine: fit from 20 points (aim for 30–40)
const MOVED_MM = 1;           // femur and tibia points differ more than this: the knee may have moved on the board
const GOOD_MM = 2, OK_MM = 3; // colours: green < 2 mm, yellow < 3 mm, red ≥ 3 mm
export const errColor = e => (e < GOOD_MM ? COLORS.good : e < OK_MM ? COLORS.ok : COLORS.bad);

// ---------- pose helpers (T = { R: [9] row-major, t: [3] } scan -> room) ----------
export function toMatrix(T) {
  const R = T.R;
  return new THREE.Matrix4().set(R[0], R[1], R[2], T.t[0], R[3], R[4], R[5], T.t[1], R[6], R[7], R[8], T.t[2], 0, 0, 0, 1);
}
export function fromMatrix(m) {
  const e = m.elements; // column-major
  return { R: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], t: [e[12], e[13], e[14]] };
}
const savedT = () => ({ R: [...settings.reg.R], t: [...settings.reg.t] });
const round6 = a => a.map(x => +x.toFixed(6));

export class Registrar {
  /**
   * @param o.rawGrip  () => right grip { position, quaternion } or null
   * @param o.tipLocal (v) => rod tip in the grip frame (calibrated)
   * @param o.closest  (p) => nearest scan-surface point to scan point p (arrays, metres)
   * @param o.boneOf   (p) => 'femur' | 'tibia' | 'patella' | '' for scan point p (point counter, per-bone error)
   * @param o.names    names of dots 1–7
   * @param o.haptic   (intensity, ms) => vibrate the right controller
   * @param o.onChange () => redraw the panel
   */
  constructor(o) {
    Object.assign(this, o);
    this.T = settings.reg.has ? savedT() : null;  // where the scan is drawn in the room now (null = not registered)
    this.status = settings.reg.has ? 'saved' : 'none';
    this.anchor = null; this.wantAnchor = false; this.needRel = false; this.session = null;
    this.tipNow = null;     // live readout text
    this.startOver(true);
  }

  // ---------- state ----------
  startOver(quiet) {
    this.step = settings.reg.has && quiet ? 'result' : 'dots';
    this.phase = 'ready';   // 'ready' | 'hold' (averaging the tip: a dot or a refine point)
    this.touched = new Map(); this.skipped = new Set();
    this.cur = this.firstOpen();
    this.surf = []; this.refine = null; this.msg = ''; this.msgColor = COLORS.info;
    if (!quiet) this.onChange();
  }

  firstOpen(after = 0) {
    const open = i => scanPoint(i) && !this.touched.has(i) && !this.skipped.has(i);
    return DOT_IDS.find(i => i > after && open(i)) || DOT_IDS.find(open) || 0;
  }

  ready() {
    if (!(settings.calib.hasTip && settings.calib.use)) return 'Calibrate the rod first (tab Calibrate).';
    if (DOT_IDS.filter(i => scanPoint(i)).length < 3) return 'Mark the dots on the scan first: web page box "Landmarks on the scan", or Import JSON.';
    return '';
  }

  isBusy() { return this.phase !== 'ready'; }

  /** Tip in the room from the raw grip pose, or null. */
  rawTip() {
    const g = this.rawGrip();
    return g ? this.tipLocal(new THREE.Vector3()).applyQuaternion(g.quaternion).add(g.position) : null;
  }

  // ---------- buttons ----------
  trigger() {
    const why = this.ready();
    if (why) { this.say(why, COLORS.bad); return; }
    if (this.step === 'dots' && this.phase === 'ready') {
      if (!this.cur) this.cur = this.firstOpen();
      if (!this.cur) { this.say('All dots done. Press A to fit.', COLORS.info); return; }
      this.phase = 'hold'; this.t0 = null; this.samples = [];
      this.say(`Hold still… recording dot ${this.cur}`, COLORS.info);
      this.haptic(0.4, 40);
    } else if ((this.step === 'surface' || this.step === 'refined') && this.phase === 'ready') {
      if (this.step === 'refined') { this.step = 'surface'; this.surf = []; this.refine = null; }   // again: new points
      this.phase = 'hold'; this.t0 = null; this.samples = [];
      this.say(`Hold still… recording point ${this.surf.length + 1}`, COLORS.info);
      this.haptic(0.4, 40);
    }
    this.onChange();
  }

  next() {
    if (this.isBusy()) return;
    if (this.step === 'dots') this.solveDots();
    else if (this.step === 'result') this.surfaceMode();
    else if (this.step === 'refined' && this.refine && this.refine.ok) this.keepRefined();
    else if (this.step === 'surface') {
      if (this.surf.length >= PTS_MIN) this.fitPoints();
      else if (!this.surf.length) this.step = 'result';
      else this.say(`Need at least ${PTS_MIN} points (have ${this.surf.length}).`, COLORS.ok);
      this.onChange();
    }
  }

  /** Touch a dot again (a row on the panel, or "Redo previous"). */
  selectDot(i) {
    if (this.isBusy() || !scanPoint(i)) return;
    this.step = 'dots'; this.cur = i; this.skipped.delete(i); this.refine = null;
    this.say(`Touch dot ${i} again.`, COLORS.info);
    this.onChange();
  }

  redoPrev() {
    if (this.step === 'surface' && !this.isBusy()) {   // point refine: drop the last point
      const p = this.surf.pop();
      if (p) this.say(`Point ${this.surf.length + 1} removed.`, COLORS.info);
      this.onChange();
      return;
    }
    const done = [...this.touched.keys()];
    if (done.length) this.selectDot(done[done.length - 1]);
  }

  skip() {
    if (this.isBusy() || this.step !== 'dots' || !this.cur) return;
    this.skipped.add(this.cur);
    this.touched.delete(this.cur);
    this.cur = this.firstOpen(this.cur);
    if (!this.cur) this.solveDots(); else this.onChange();
  }

  surfaceMode() {
    if (this.isBusy()) return;
    if (!this.T) { this.say('Fit the dots first.', COLORS.bad); this.onChange(); return; }
    this.step = 'surface'; this.phase = 'ready'; this.refine = null; this.say('', COLORS.info);
    this.onChange();
  }

  keepDotsOnly() {
    if (this.step !== 'refined') return;
    this.refine = null; this.step = 'result';
    this.say('Kept the dots-only fit.', COLORS.info);
    this.onChange();
  }

  say(t, c) { this.msg = t; this.msgColor = c; }

  // ---------- solving ----------
  pairs() {
    const ids = DOT_IDS.filter(i => this.touched.has(i) && scanPoint(i));
    return { ids, P: ids.map(i => scanPoint(i)), Q: ids.map(i => this.touched.get(i)) };
  }

  solveDots() {
    const { ids, P, Q } = this.pairs();
    const f = fitRigid(P, Q);
    if (!f.ok) { this.say(f.reason, COLORS.bad); this.onChange(); return; }
    const errMM = DOT_IDS.map(i => { const k = ids.indexOf(i); return k < 0 ? -1 : +f.errMM[k].toFixed(2); });
    this.accept(f.T, { method: 'dots', rmsMM: +f.rmsMM.toFixed(2), maxMM: +f.maxMM.toFixed(2), n: f.n, errMM,
      scale: +scaleCheck(f.T, P, Q).toFixed(4), surfBeforeMM: 0, surfAfterMM: 0, surfN: 0 });
    const w = ids[f.worst];
    this.say(f.maxMM >= OK_MM ? `Dot ${w} is off by ${f.maxMM.toFixed(1)} mm: tap its row to touch it again.` : 'Locked. Check the fit: touch bone anywhere.',
      f.maxMM >= OK_MM ? COLORS.ok : COLORS.good);
    this.step = 'result';
    this.haptic(1, 120);
    this.onChange();
  }

  /** ICP of the touched points onto the bone surfaces (dots kept at 20 % weight). */
  fitPoints() {
    const { P, Q } = this.pairs();
    const t0 = performance.now();
    const r = icp(this.surf, this.closest, this.T, { P, Q });
    r.ms = performance.now() - t0;
    if (r.ok) {                                  // mean error of the femur points and of the tibia points, after
      const by = { femur: [], tibia: [] };
      for (const q of this.surf) {
        const p = applyInv(r.T, q), c = this.closest(p), d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
        const b = this.boneOf(p);
        if (by[b] && d <= 0.005) by[b].push(d * 1000);
      }
      const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : -1);
      r.femurMM = mean(by.femur); r.tibiaMM = mean(by.tibia); r.nFemur = by.femur.length; r.nTibia = by.tibia.length;
      r.moved = r.nFemur >= 5 && r.nTibia >= 5 && Math.abs(r.femurMM - r.tibiaMM) > MOVED_MM;
    }
    this.refine = r;
    this.step = 'refined';
    this.haptic(1, 120);
    this.say(r.ok ? '' : r.reason, r.ok ? COLORS.info : COLORS.bad);
  }

  /** A refine point was recorded (room point). */
  addPoint(c) {
    this.surf.push(c.toArray());
    const b = this.boneOf(applyInv(this.T, c.toArray()));
    this.haptic(0.8, 60);
    this.say(`Point ${this.surf.length} recorded${b ? ` (${b})` : ''}.`, COLORS.good);
    this.onChange();
  }

  /** Touched points per bone (with the current fit), e.g. "femur 12 · tibia 9". */
  pointCount() {
    const n = {};
    for (const q of this.surf) { const b = this.boneOf(applyInv(this.T, q)) || 'other'; n[b] = (n[b] || 0) + 1; }
    return Object.entries(n).map(([k, v]) => `${k} ${v}`).join(' · ') || 'none yet';
  }

  keepRefined() {
    const r = this.refine, { ids } = this.pairs();
    const errMM = DOT_IDS.map(i => { const k = ids.indexOf(i); return k < 0 || !r.dots ? -1 : +r.dots.errMM[k].toFixed(2); });
    this.accept(r.T, { method: 'dots + points', rmsMM: r.dots ? +r.dots.rmsMM.toFixed(2) : 0, maxMM: r.dots ? +r.dots.maxMM.toFixed(2) : 0,
      n: ids.length, errMM, surfBeforeMM: +r.beforeMeanMM.toFixed(2), surfAfterMM: +r.afterMeanMM.toFixed(2), surfN: r.used,
      surfFemurMM: +r.femurMM.toFixed(2), surfTibiaMM: +r.tibiaMM.toFixed(2) });
    this.refine = null; this.step = 'result';
    this.say('Refined fit kept and saved.', COLORS.good);
    this.onChange();
  }

  /** Use a new pose: draw it, save it, and put a new anchor there. */
  accept(T, info) {
    this.T = T;
    Object.assign(settings.reg, info, { has: true, R: round6(T.R), t: round6(T.t), anchorId: '', stamp: Date.now(),
      date: new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) });
    this.status = 'live';
    this.dropAnchor();
    this.wantAnchor = true;
    changed();
  }

  /** Forget the registration (page button "Clear registration", or an import). */
  reset() {
    this.dropAnchor();
    this.T = settings.reg.has ? savedT() : null;
    this.status = settings.reg.has ? 'saved' : 'none';
    this.startOver(true);
    this.onChange();
  }

  // ---------- anchors (Quest Browser: saved across MR sessions) ----------
  dropAnchor() {
    const old = settings.reg.anchorId;
    if (this.anchor) { try { this.anchor.delete(); } catch (e) { /* already gone */ } }
    this.anchor = null;
    if (old && this.session && this.session.deletePersistentAnchor) this.session.deletePersistentAnchor(old).catch(() => {});
  }

  sessionStart(session) {
    this.session = session;
    this.anchor = null; this.wantAnchor = false;
    this.touched.clear(); this.skipped.clear(); this.phase = 'ready';
    this.T = settings.reg.has ? savedT() : null;
    this.status = settings.reg.has ? 'saved' : 'none';
    this.step = settings.reg.has ? 'result' : 'dots';
    this.cur = this.firstOpen();
    const id = settings.reg.anchorId;
    if (settings.reg.has && id && session.restorePersistentAnchor) {
      session.restorePersistentAnchor(id).then(a => {
        this.anchor = a; this.needRel = false; this.status = 'anchor';
        this.onChange();
      }).catch(e => { console.warn('anchor not restored', e); this.say('Saved anchor not found: check the fit, register again if needed.', COLORS.ok); this.onChange(); });
    }
    this.onChange();
  }

  sessionEnd() { this.session = null; this.anchor = null; this.phase = 'ready'; }

  updateAnchor(frame, refSpace) {
    if (!frame || !refSpace) return;
    if (this.wantAnchor && this.T && frame.createAnchor) {
      this.wantAnchor = false;
      const p = new THREE.Vector3(), q = new THREE.Quaternion();
      toMatrix(this.T).decompose(p, q, new THREE.Vector3());
      frame.createAnchor(new XRRigidTransform({ x: p.x, y: p.y, z: p.z }, { x: q.x, y: q.y, z: q.z, w: q.w }), refSpace)
        .then(a => {
          this.anchor = a; this.needRel = true;
          if (a.requestPersistentHandle) a.requestPersistentHandle().then(id => { settings.reg.anchorId = id; changed(); }).catch(e => console.warn('anchor not saved', e));
        }).catch(e => console.warn('anchor not created', e));
    }
    if (!this.anchor) return;
    const pose = frame.getPose(this.anchor.anchorSpace, refSpace);
    if (!pose) return;
    const A = new THREE.Matrix4().fromArray(pose.transform.matrix);
    if (this.needRel) {          // first sight of a new anchor: remember the scan pose relative to it
      const rel = A.clone().invert().multiply(toMatrix(this.T));
      const p = new THREE.Vector3(), q = new THREE.Quaternion();
      rel.decompose(p, q, new THREE.Vector3());
      settings.reg.relP = round6(p.toArray()); settings.reg.relQ = round6(q.toArray());
      this.needRel = false;
      changed();
      return;
    }
    const r = settings.reg;
    const rel = new THREE.Matrix4().compose(new THREE.Vector3(...r.relP), new THREE.Quaternion(...r.relQ), new THREE.Vector3(1, 1, 1));
    this.T = fromMatrix(A.multiply(rel)); // the anchor keeps the scan on the real knee
  }

  // ---------- every frame in MR ----------
  update(timeS, frame, refSpace) {
    this.updateAnchor(frame, refSpace);
    if (this.phase === 'hold') this.updateHold(timeS);
    if (!this.lastLive || timeS - this.lastLive > 0.1) { this.lastLive = timeS; this.updateLive(); }
  }

  updateHold(timeS) {
    if (this.t0 === null) this.t0 = timeS;
    const t = timeS - this.t0, tip = this.rawTip();
    if (tip && t >= TRIM_S) this.samples.push(tip);
    if (t < TRIM_S + HOLD_S || (this.samples.length < 5 && t < TRIM_S + HOLD_S + 1)) return;   // slow frames: < 5 samples yet -> record up to 1 s longer
    this.phase = 'ready';
    if (this.samples.length < 5) { this.say('Controller not seen (tracking lost?). Try again.', COLORS.bad); this.onChange(); return; }
    const c = this.samples.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(this.samples.length);
    const moveMM = Math.max(...this.samples.map(v => v.distanceTo(c))) * 1000;
    if (moveMM > STILL_MM) { this.say(`The tip moved ${moveMM.toFixed(1)} mm. Hold still and press again.`, COLORS.bad); this.haptic(1, 300); this.onChange(); return; }
    if (this.step === 'surface') { this.addPoint(c); return; }
    const i = this.cur;
    this.touched.set(i, c.toArray());
    this.haptic(0.8, 60);
    this.cur = this.firstOpen(i);
    this.say(`Dot ${i} recorded (still within ${moveMM.toFixed(1)} mm).`, COLORS.good);
    if (!this.cur) this.solveDots(); else this.onChange();
  }

  /** Live line: tip to bone surface, and to the nearest dot. */
  updateLive() {
    const tip = this.T && this.rawTip();
    if (!tip) { this.tipNow = null; return; }
    const q = tip.toArray(), p = applyInv(this.T, q), c = this.closest(p);
    const d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) * 1000;
    let near = '';
    for (const i of DOT_IDS) {
      const s = scanPoint(i);
      if (!s) continue;
      const r = apply(this.T, s), dd = Math.hypot(r[0] - q[0], r[1] - q[1], r[2] - q[2]) * 1000;
      if (dd < 10) near = ` · dot ${i}: ${dd.toFixed(1)} mm`;
    }
    this.tipNow = { mm: d, text: `Tip to bone surface: ${d < 50 ? d.toFixed(1) + ' mm' : 'far'}${near}` };
  }

  // ---------- what the panel shows ----------
  statusText() {
    return { none: 'Not registered', live: 'Registered now', anchor: 'Saved fit, found by its anchor',
      saved: 'Saved fit, NOT checked: touch bone to check' }[this.status];
  }

  /** Row text for dot i (1..7). */
  row(i) {
    const name = this.names[i - 1], r = settings.reg;
    let right = '', color = null;
    if (!scanPoint(i)) right = 'not on scan';
    else if (this.step === 'dots') {
      right = this.cur === i ? (this.phase === 'hold' ? 'recording…' : '← now') : this.touched.has(i) ? 'touched' : this.skipped.has(i) ? 'skipped' : '';
    } else if (r.has && r.errMM[i - 1] >= 0) { right = `${r.errMM[i - 1].toFixed(1)} mm`; color = errColor(r.errMM[i - 1]); }
    else if (r.has) right = 'not used';
    return { text: `${i}  ${name}`, right, color, now: this.step === 'dots' && this.cur === i };
  }

  view() {
    const r = settings.reg, why = this.ready();
    const v = { title: '', text: '', live: '', liveColor: COLORS.info, result: '', resultColor: COLORS.text, trig: '', a: '',
      msg: this.msg, msgColor: this.msgColor };
    if (this.tipNow) { v.live = this.tipNow.text; v.liveColor = errColor(this.tipNow.mm); }
    if (this.step === 'dots') {
      const n = DOT_IDS.filter(i => scanPoint(i)).length, done = this.touched.size;
      v.title = this.cur ? `Dot ${this.cur} · touched ${done} of ${n}` : `All dots touched (${done})`;
      v.text = why || (this.cur ? `${this.names[this.cur - 1]}.\nPut the rod tip on the pencil dot. Hold still and press the RIGHT TRIGGER.`
        : 'Press A to fit the scan to the dots.');
      v.trig = this.cur && !why ? (this.phase === 'hold' ? 'Hold still…' : `Record dot ${this.cur}`) : '';
      v.a = done >= 3 ? 'Fit now (A)' : '';
    } else if (this.step === 'result') {
      v.title = `Registered · ${r.method}`;
      v.text = `${this.statusText()}.\nTouch the bone anywhere: the live line shows how far the tip is from the scan surface.`;
      v.a = 'Point refine (A)';
    } else if (this.step === 'surface') {
      const n = this.surf.length;
      v.title = `Point refine · ${n} points`;
      v.text = `Touch bare bone, hold still, press the trigger: one point each. Spread 30–40 points over both condyles, ` +
        `the trochlea and both sides of the plateau. Now: ${this.pointCount()}.`;
      v.trig = this.phase === 'hold' ? 'Hold still…' : `Record point ${n + 1}`;
      v.a = n >= PTS_MIN ? `Fit ${n} points (A)` : n ? '' : 'Back (A)';
    } else if (this.step === 'refined') {
      const f = this.refine;
      v.title = 'Point refine result';
      if (f && f.ok) {
        const mm = x => (x < 0 ? '—' : `${x.toFixed(1)} mm`);
        v.text = `Mean error ${f.beforeMeanMM.toFixed(1)} → ${f.afterMeanMM.toFixed(1)} mm (${f.used} of ${f.n} points)\n` +
          `Femur points ${mm(f.femurMM)} · tibia points ${mm(f.tibiaMM)}${f.moved ? ' → knee moved on the board?' : ''}\n` +
          `The scan moved ${f.moveMM.toFixed(1)} mm, turned ${f.turnDeg.toFixed(1)}°.`;
        v.a = 'Keep refined (A)';
      } else v.text = f ? f.reason : '';
      v.trig = 'Again (trigger)';
    }
    if (r.has && this.step !== 'dots') {
      v.result = `Dot error RMS ${r.rmsMM.toFixed(1)} mm · worst ${r.maxMM.toFixed(1)} mm · ${r.n} dots` +
        (r.surfN ? `\nPoints mean ${r.surfBeforeMM.toFixed(1)} → ${r.surfAfterMM.toFixed(1)} mm (${r.surfN} pts)` : '') +
        `\nScan size check ${((r.scale - 1) * 100).toFixed(1)} % (not applied) · ${r.date}`;
      v.resultColor = errColor(r.rmsMM);
    }
    return v;
  }
}

/** One line for the debug box. */
export function regSummary(status) {
  const r = settings.reg;
  if (!r.has) return 'Reg: none';
  return `Reg: RMS ${r.rmsMM.toFixed(1)} mm · ${r.n} dots · ${r.method}${status ? ' · ' + status : ''}`;
}

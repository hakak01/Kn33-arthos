// NEW calibration method, tried NEXT TO the old one (v29.0). The old code (js/calibration.js, js/calibmath.js) is not changed.
// Setting "Calibration: OLD / NEW" (Calib tab). Default OLD.
//
// Storage: the OLD calibration stays in the main settings key (knee-mr-settings-v1). The NEW one has its own key (KEY below).
// Every module reads the instrument calibration from settings.calib (scope) and settings.probe (probe). While NEW is on,
// the NEW values are copied into those two objects (live) and the OLD values are parked in memory; settings.save() then
// writes the OLD values back in their place (setSaveView), so the old key never gets the new values, and the new key never
// gets the old ones. OFF again: the live NEW values go back to their key, the parked OLD values come back.
//
// New method (physical setup: wooden block on the knee board, cone dimple A + a snug straight tube):
// 1. Tip: algebraic pivot, 5 s swirl in dimple A, RMS in mm, rejected > 1.5 mm. True tip = pivot + rod radius along the axis.
// 2. Axis: hold the trigger while the rod slides in and out of the tube 3 times.
// 3. The instruments (js/rod.js, js/probe.js) are drawn from this tip + axis (they read settings.calib / settings.probe).
// 4. Session check: touch dimple A -> gap in mm (green ≤ 2, amber 2–4, red > 4).
// Compare page (both modes): touch dimple A + 3 Sawbones dots -> error in mm each, saved per mode for a fair comparison.
// Plain JS (no three.js): Node tests use it with a fake localStorage.
import { settings, changed, defaults, setSaveView } from './settings.js';
import { SCOPE_CAL_KEYS, PROBE_CAL_KEYS } from './hands.js';
import { NEW_LIMITS, solvePivotNew, solveSlide, trueTip, gapGrade, quatToR, distMM, scanToRoom, roomToScan } from './calnewmath.js';

export const KEY = 'knee-mr-calib-new-v1';
const HOLD_S = 0.5;   // check / compare: average the tip over this time (hold still)
export const COL = { green: '#3fe07a', amber: '#ffc04d', red: '#ff6b6b', info: '#9fe0ff', text: '#e6eef2' };
const copy = x => JSON.parse(JSON.stringify(x));
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, copy(o[k])]));
const r6 = a => a.map(x => +x.toFixed(6));
const f1 = x => x.toFixed(1);
const now = () => new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const ROLE = { scope: 'right', probe: 'left' };
const extra = () => ({ hasPivot: false, pivotTipM: [0, 0, 0], dirDeg: 0, lineMM: 0, travelMM: 0, runs: 0 });

/** Empty NEW store (same calibration keys as the old objects, plus what only the new method has). */
export function freshStore() {
  const d = defaults();
  return { mode: 'old', radiusMM: { scope: 2, probe: 2 }, cmpDots: [3, 4, 6],
    scope: { ...pick(d.calib, SCOPE_CAL_KEYS), ...extra() },
    probe: { ...pick(d.probe, PROBE_CAL_KEYS), ...extra() },
    a: { has: false, room: [0, 0, 0], hasScan: false, scan: [0, 0, 0], date: '' },   // dimple A
    results: [] };   // compare rounds: { date, mode, inst, errMM [A, d1, d2, d3] (-1 = skipped), dots, meanMM }
}

/** Copy only known keys with the same type (an old or broken saved value cannot break the app). */
function mergeKnown(dst, src) {
  if (!src || typeof src !== 'object') return;
  for (const k of Object.keys(dst)) {
    if (!(k in src)) continue;
    const d = dst[k], s = src[k];
    if (k === 'results') { if (Array.isArray(s)) dst[k] = s.filter(x => x && typeof x === 'object').slice(-30).map(copy); }
    else if (Array.isArray(d)) { if (Array.isArray(s) && s.length === d.length && s.every(Number.isFinite)) dst[k] = [...s]; }
    else if (d && typeof d === 'object') mergeKnown(d, s);
    else if (typeof s === typeof d) dst[k] = s;
  }
}

export class CalNew {
  /**
   * @param o.grip   (role 'right'|'left') => raw trusted grip { position {x,y,z}, quaternion {x,y,z,w} } or null
   * @param o.held   (role) => trigger of that hand held down (not on a panel)
   * @param o.tipDir (inst 'scope'|'probe') => { tip [3], dir [3] } raw room tip + rod direction of the LIVE instrument, or null
   * @param o.regT   () => registration { R, t } (scan -> room) or null
   * @param o.scanPoint (i) => dot i in the scan frame or null;  o.names dot names
   * @param o.haptic (role, k, ms);  o.onChange ()
   */
  constructor(o) {
    Object.assign(this, { grip: () => null, held: () => false, tipDir: () => null, regT: () => null, scanPoint: () => null,
      names: [], haptic: () => {}, onChange: () => {} }, o);
    this.store = freshStore();
    this.live = false;       // NEW values are in settings.calib / settings.probe now
    this.parked = null;      // the OLD values while NEW is live
    this.inst = 'scope';     // which instrument the NEW page works on
    this.aThisSession = false;   // dimple A was found in this MR session (its room point can be used as it is)
    this.go('tip');
    this.cmpNew();
    setSaveView((s, forExport) => this.saveView(s, forExport));
  }

  // ---------- storage + mode ----------
  load() {
    try { const raw = localStorage.getItem(KEY); if (raw) mergeKnown(this.store, JSON.parse(raw)); } catch (e) { console.warn('calnew: not loaded', e); }
    if (this.store.mode === 'new') { if (settings.hands.swap) this.store.mode = 'old'; else this.goLive(); }
    this.go(this.cur().hasTip && this.cur().hasAxis ? 'done' : 'tip');
  }
  saveStore() {
    if (this.live) this.capture();
    try { localStorage.setItem(KEY, JSON.stringify(this.store)); } catch (e) { console.warn('calnew: not saved', e); }
  }
  isNew() { return this.live; }
  mode() { return this.live ? 'new' : 'old'; }
  /** The live NEW values (maybe changed by the probe Adjust page or "Clear calibration") back into the store. */
  capture() { Object.assign(this.store.scope, pick(settings.calib, SCOPE_CAL_KEYS)); Object.assign(this.store.probe, pick(settings.probe, PROBE_CAL_KEYS)); }
  goLive() {
    this.parked = { calib: pick(settings.calib, SCOPE_CAL_KEYS), probe: pick(settings.probe, PROBE_CAL_KEYS) };
    if (!this.store.probe.hasTip) this.store.probe.hookDeg = this.parked.probe.hookDeg;   // keep the hook turned as before
    this.applyLive();
    this.live = true;
  }
  applyLive() { Object.assign(settings.calib, pick(this.store.scope, SCOPE_CAL_KEYS)); Object.assign(settings.probe, pick(this.store.probe, PROBE_CAL_KEYS)); }
  goOld() {
    if (!this.live) return;
    this.capture();
    Object.assign(settings.calib, this.parked.calib); Object.assign(settings.probe, this.parked.probe);
    this.live = false; this.parked = null;
  }
  /** "Calibration: OLD / NEW" button. Returns a message when it cannot switch. */
  setMode(m) {
    if (m === this.mode()) return '';
    if (m === 'new' && settings.hands.swap) { this.say('Hands are swapped: swap them back (Probe tab) before using NEW.', COL.red); return 'swapped'; }
    if (m === 'new') this.goLive(); else this.goOld();
    this.store.mode = m;
    this.saveStore(); changed();
    this.go(m === 'new' && !(this.cur().hasTip && this.cur().hasAxis) ? 'tip' : 'done');
    this.cmpNew();
    return '';
  }
  toggleMode() { return this.setMode(this.live ? 'old' : 'new'); }
  /** settings.save() / export: while NEW is live, the OLD values go into the main key. Export also carries the NEW store. */
  saveView(s, forExport) {
    let out = s;
    if (this.live) {
      this.saveStore();
      out = copy(s); Object.assign(out.calib, this.parked.calib); Object.assign(out.probe, this.parked.probe);
    }
    if (forExport) { if (out === s) out = copy(s); out.calibNew = copy(this.store); }
    return out;
  }
  /** Import JSON (main.js): OLD first, so the imported calibration lands in the old place. */
  beforeImport() { this.wasNew = this.live; this.goOld(); }
  afterImport(data) {
    if (data && data.calibNew) { const f = freshStore(); mergeKnown(f, data.calibNew); this.store = f; }
    else if (this.wasNew) this.store.mode = 'new';
    if (this.store.mode === 'new' && !settings.hands.swap) this.goLive(); else this.store.mode = 'old';
    this.saveStore(); changed();
    this.go('done'); this.cmpNew();
  }

  // ---------- the NEW page: instrument, steps ----------
  cur() { return this.store[this.inst]; }
  role() { return ROLE[this.inst]; }
  hand() { return this.inst === 'scope' ? 'RIGHT' : 'LEFT'; }
  radius() { return this.store.radiusMM[this.inst]; }
  setInst(i) { if (this.phase === 'rec') return; this.inst = i; this.go(this.cur().hasTip && this.cur().hasAxis ? 'done' : 'tip'); }
  toggleInst() { this.setInst(this.inst === 'scope' ? 'probe' : 'scope'); }
  say(msg, color = COL.info) { this.msg = msg; this.msgColor = color; this.onChange(); }
  go(step) { this.step = step; this.phase = 'ready'; this.samples = []; this.result = null; this.live2 = ''; this.msg = ''; this.onChange(); }
  isRecording() { return this.phase === 'rec' || this.cmp.phase === 'rec'; }

  /** Rod radius ± 0.25 mm (0–5 mm). The true tip moves with it at once (from the saved pivot). */
  nudgeRadius(dmm) {
    const r = Math.min(5, Math.max(0, Math.round((this.radius() + dmm) * 4) / 4));
    this.store.radiusMM[this.inst] = r;
    const c = this.cur();
    if (c.hasPivot && c.hasAxis) { c.tipM = r6(trueTip(c.pivotTipM, c.axis, r)); this.afterSave(); } else { this.saveStore(); this.onChange(); }
  }

  /** Trigger press of a hand (role). Only the hand that holds this instrument works. */
  trigger(role, onCompare = false) {
    if (onCompare) return this.cmpTrigger(role);
    if (role !== this.role()) { this.say(`Use the ${this.hand()} trigger (it holds the ${this.inst}).`, COL.amber); return; }
    if (this.step === 'done') this.go('check');
    if (this.phase === 'rec') { if (this.step === 'tip') this.stop(); return; }   // tip: trigger again = stop early
    if (this.step === 'axis' && !this.cur().hasPivot) { this.say('Do step 1 (tip) first.', COL.amber); return; }
    if (this.step === 'check' && !this.aRef()) { this.say(this.aWhy(), COL.amber); return; }
    this.phase = 'rec'; this.samples = []; this.t0 = null; this.result = null; this.msg = '';
    this.haptic(this.role(), 0.6, 80); this.onChange();
  }
  /** A button: next step / again. */
  next() {
    if (this.phase === 'rec') return;
    if (this.step === 'tip' && this.result && this.result.ok) this.go('axis');
    else if (this.step === 'axis' && this.result && this.result.ok) this.go('check');
    else if (this.step === 'check' || this.step === 'done') this.go('done');
  }

  /** Every frame (time in seconds). */
  update(timeS) {
    this.cmpUpdate(timeS);
    if (this.phase !== 'rec') return;
    if (this.t0 === null) this.t0 = timeS;
    const t = timeS - this.t0, L = NEW_LIMITS;
    if (this.step === 'check') {
      const p = this.dimplePoint(); if (p) this.samples.push(p);
      this.live2 = `Hold still… ${this.samples.length} samples`;
      if (t >= HOLD_S) this.stop();
    } else {
      const g = this.grip(this.role());
      if (g) this.samples.push({ R: quatToR(g.quaternion), t: [g.position.x, g.position.y, g.position.z], time: t });
      if (this.step === 'tip') {
        this.live2 = `Swirling… ${Math.max(0, L.recS - t).toFixed(1)} s left · ${this.samples.length} poses`;
        if (t >= L.recS) this.stop();
      } else {
        this.live2 = `Sliding… ${t.toFixed(1)} s · ${this.samples.length} poses · let go of the trigger to finish`;
        if (t > 0.3 && !this.held(this.role())) this.stop();
      }
    }
    this.onChange();
  }

  stop() {
    this.phase = 'result'; this.live2 = '';
    this.haptic(this.role(), 0.6, 80);
    const c = this.cur(), s = this.samples;
    if (this.step === 'tip') {
      const r = this.result = solvePivotNew(s);
      if (r.ok) {
        c.hasPivot = true; c.pivotTipM = r6(r.tip); c.tipRmsMM = +r.rmsMM.toFixed(2); c.swingDeg = +r.swingDeg.toFixed(1); c.tipSamples = r.n;
        c.hasTip = true; c.tipM = r6(c.hasAxis ? trueTip(r.tip, c.axis, this.radius()) : r.tip); c.date = now();
        if (c.adjMM) { c.adjMM = [0, 0, 0]; }   // probe: a fine shift belonged to the old tip
        this.setA(r.pivot);
        r.text = `Tip error ${r.rmsMM.toFixed(2)} mm RMS (limit ${NEW_LIMITS.maxRmsMM} mm): ACCEPTED.\n${r.n} of ${r.nTotal} poses · swirl ${r.swingDeg.toFixed(0)}° · ` +
          `tip ${Math.round(Math.hypot(...r.tip) * 1000)} mm from the grip. Dimple A saved.`;
        r.color = COL.green;
        this.afterSave();
      } else { r.text = r.reason; r.color = COL.red; }
    } else if (this.step === 'axis') {
      const r = this.result = solveSlide(s, c.pivotTipM);
      if (r.ok) {
        c.hasAxis = true; c.axis = r6(r.axis); c.axisErrDeg = +r.dirDeg.toFixed(2); c.dirDeg = c.axisErrDeg;
        c.lineMM = +r.lineMM.toFixed(2); c.travelMM = Math.round(r.travelMM); c.runs = r.runs; c.twistDeg = 0; c.offAxisMM = c.lineMM;
        c.tipM = r6(trueTip(c.pivotTipM, r.axis, this.radius()));
        if (this.inst === 'probe') { c.adjDeg = [0, 0]; c.axisBy = 'slide'; c.axisDate = now(); c.lenM = Math.max(0.08, +r.axis.reduce((t, a, i) => t + a * c.tipM[i], 0).toFixed(4)); }
        r.text = `Rod direction error ${r.dirDeg.toFixed(2)}° · off the tube line ${r.lineMM.toFixed(1)} mm: ACCEPTED.\n` +
          `${r.runs} slides, ${Math.round(r.travelMM)} mm travel. True tip = pivot + ${this.radius().toFixed(2)} mm radius.`;
        r.color = r.dirDeg < 1 ? COL.green : COL.amber;
        this.afterSave();
      } else { r.text = r.reason; r.color = COL.red; }
    } else {
      const r = this.result = this.gapResult(s);
      if (r.ok) this.haptic(this.role(), r.grade === 'green' ? 0.3 : 1, r.grade === 'green' ? 60 : 200);
    }
    this.onChange();
  }

  /** NEW values saved; while NEW is live the instruments get them at once. */
  afterSave() { if (this.live) this.applyLive(); this.saveStore(); changed(); this.onChange(); }

  // ---------- dimple A ----------
  /** Dimple A = the pivot point (centre of the rounded rod end, room). Also kept in knee (scan) coordinates when registered. */
  setA(room) {
    const T = this.regT(), a = this.store.a;
    Object.assign(a, { has: true, room: r6(room), hasScan: !!T, scan: T ? r6(roomToScan(T, room)) : [0, 0, 0], date: now() });
    this.aThisSession = true;
  }
  /** Dimple A in the room now: the same MR session -> as found; later -> through the registration (block on the knee board). */
  aRef() {
    const a = this.store.a, T = this.regT();
    if (!a.has) return null;
    if (this.aThisSession) return a.room;
    return a.hasScan && T ? scanToRoom(T, a.scan) : null;
  }
  aWhy() {
    const a = this.store.a;
    if (!a.has) return 'Dimple A not found yet: do NEW step 1 (tip) once.';
    return a.hasScan ? 'Register the knee first (Register tab): dimple A is kept relative to the knee.' :
      'Dimple A was found before the knee was registered: register, then do NEW step 1 again.';
  }
  sessionStart() { this.aThisSession = false; }
  /** The centre of the rounded rod end of the live instrument (room) = what sits in a cone dimple. Old: the tip itself. */
  dimplePoint(inst = this.inst) {
    const td = this.tipDir(inst);
    if (!td) return null;
    const r = this.live ? this.store.radiusMM[inst] / 1000 : 0;
    return td.tip.map((x, i) => x - td.dir[i] * r);
  }
  gapResult(s) {
    const A = this.aRef();
    if (s.length < 3 || !A) return { ok: false, text: s.length < 3 ? 'Controller not seen. Try again.' : this.aWhy(), color: COL.red };
    const p = s.reduce((m, q) => m.map((x, i) => x + q[i] / s.length), [0, 0, 0]);
    const mm = distMM(p, A), grade = gapGrade(mm);
    return { ok: true, mm, grade, color: COL[grade], text: `Gap at dimple A: ${f1(mm)} mm (${grade.toUpperCase()}: ≤ 2 green, 2–4 amber, > 4 red).` +
      (grade === 'red' ? '\nThe rod may have moved in its clamp: calibrate again.' : '') };
  }

  // ---------- Compare page (both modes) ----------
  cmpNew() { this.cmp = { i: 0, err: [-1, -1, -1, -1], phase: 'ready', s: [], t0: null, msg: '', inst: this.cmp ? this.cmp.inst : 'scope' }; this.onChange(); }
  cmpTargets() { return ['A', ...this.store.cmpDots]; }
  cmpName(i) { const t = this.cmpTargets()[i]; const nm = typeof this.names === 'function' ? this.names() : this.names;
    return t === 'A' ? 'Dimple A' : `Dot ${t} · ${(nm && nm[t - 1]) || ''}`; }
  cmpToggleInst() { if (this.cmp.phase === 'rec') return; this.cmp.inst = this.cmp.inst === 'scope' ? 'probe' : 'scope'; this.cmpNew(); }
  /** Change dot slot k (0..2) to the next dot 1..7 (not one used in the other slots). */
  cmpNextDot(k) {
    const D = this.store.cmpDots;
    let v = D[k];
    for (let n = 0; n < 7; n++) { v = v % 7 + 1; if (!D.includes(v)) break; }
    D[k] = v; this.saveStore(); this.cmpNew();
  }
  cmpPick(i) { if (this.cmp.phase !== 'rec') { this.cmp.i = i; this.cmp.msg = ''; this.onChange(); } }
  cmpTrigger(role) {
    const c = this.cmp;
    if (role !== ROLE[c.inst]) { c.msg = `Use the ${c.inst === 'scope' ? 'RIGHT' : 'LEFT'} trigger (${c.inst}).`; this.onChange(); return; }
    if (c.phase === 'rec') return;
    if (c.i >= 4) this.cmpNew();
    c.phase = 'rec'; c.s = []; c.t0 = null; c.msg = '';
    this.haptic(role, 0.5, 60); this.onChange();
  }
  cmpTarget(i) {
    const t = this.cmpTargets()[i];
    if (t === 'A') return this.aRef();
    const p = this.scanPoint(t), T = this.regT();
    return p && T ? scanToRoom(T, p) : null;
  }
  cmpUpdate(timeS) {
    const c = this.cmp;
    if (c.phase !== 'rec') return;
    if (c.t0 === null) c.t0 = timeS;
    const isA = c.i === 0;
    const td = this.tipDir(c.inst), p = isA ? this.dimplePoint(c.inst) : td && td.tip;
    if (p) c.s.push(p);
    if (timeS - c.t0 < HOLD_S) return;
    c.phase = 'ready';
    const goal = this.cmpTarget(c.i);
    if (c.s.length < 3 || !goal) { c.msg = c.s.length < 3 ? 'Controller not seen. Try again.' : isA ? this.aWhy() : 'Register the knee and mark this dot on the scan first.'; this.onChange(); return; }
    const m = c.s.reduce((a, q) => a.map((x, k) => x + q[k] / c.s.length), [0, 0, 0]);
    c.err[c.i] = +distMM(m, goal).toFixed(1);
    this.haptic(ROLE[c.inst], 0.4, 50);
    const nextI = [1, 2, 3].find(k => k > c.i && c.err[k] < 0) ?? [0, 1, 2, 3].find(k => c.err[k] < 0);
    if (nextI === undefined) { this.cmpSave(); c.i = 4; } else c.i = nextI;
    this.onChange();
  }
  /** A on the Compare page: skip this target (or start a new round when done). */
  cmpNext() {
    const c = this.cmp;
    if (c.phase === 'rec') return;
    if (c.i >= 4) { this.cmpNew(); return; }
    const k = [0, 1, 2, 3].find(j => j > c.i && c.err[j] < 0);
    if (k === undefined) { if (c.err.some(e => e >= 0)) this.cmpSave(); c.i = 4; } else c.i = k;
    this.onChange();
  }
  cmpSave() {
    const c = this.cmp, ok = c.err.filter(e => e >= 0);
    const r = { date: now(), mode: this.mode(), inst: c.inst, errMM: [...c.err], dots: [...this.store.cmpDots],
      meanMM: ok.length ? +(ok.reduce((s, x) => s + x, 0) / ok.length).toFixed(1) : -1, regStamp: settings.reg.stamp || 0 };
    this.store.results.push(r);
    this.store.results = this.store.results.slice(-30);
    this.saveStore();
  }
  /** One line per saved round (newest first). */
  cmpLines(n = 6) {
    return this.store.results.slice(-n).reverse().map(r => `${r.mode.toUpperCase()} ${r.inst}: ` +
      r.errMM.map((e, k) => `${k ? r.dots[k - 1] : 'A'} ${e < 0 ? '—' : f1(e)}`).join(' · ') + ` · mean ${r.meanMM < 0 ? '—' : f1(r.meanMM)} mm`);
  }
  /** Mean of the last 5 rounds per mode (same instrument as the page). */
  cmpSummary() {
    const m = mode => { const R = this.store.results.filter(r => r.mode === mode && r.inst === this.cmp.inst && r.meanMM >= 0).slice(-5);
      return R.length ? `${f1(R.reduce((s, r) => s + r.meanMM, 0) / R.length)} mm (${R.length})` : '—'; };
    return `${this.cmp.inst === 'scope' ? 'Scope' : 'Probe'} mean: OLD ${m('old')} · NEW ${m('new')}`;
  }

  // ---------- panel text ----------
  view() {
    const c = this.cur(), h = this.hand(), rec = this.phase === 'rec', R = this.result;
    const v = { title: '', text: '', live: this.msg || this.live2, liveColor: this.msg ? this.msgColor : COL.info,
      result: R ? R.text : '', resultColor: R ? R.color : COL.text, trig: rec ? '' : 'Start (trigger)', a: '' };
    if (this.step === 'tip') {
      v.title = `NEW 1/3 · ${this.inst} tip`;
      v.text = `1. Put the rod tip deep in cone dimple A.\n2. Press the ${h} TRIGGER once.\n3. Swirl the controller in a wide cone for 5 s (it stops by itself). Keep the tip in the dimple.`;
      if (rec) v.trig = 'Stop early (trigger)';
      if (R && R.ok) v.a = 'Next: axis (A)';
    } else if (this.step === 'axis') {
      v.title = `NEW 2/3 · ${this.inst} axis`;
      v.text = `1. Put the rod in the straight tube of the block.\n2. HOLD the ${h} TRIGGER.\n3. Slide the rod in and out 3 times (about 3 cm each way). Do not tilt it.\n4. Let go of the trigger.`;
      if (rec) v.trig = 'Recording (let go)';
      if (R && R.ok) v.a = 'Next: check A (A)';
    } else if (this.step === 'check') {
      v.title = `NEW 3/3 · check at dimple A`;
      v.text = `Touch the rod tip into dimple A, hold still, press the ${h} TRIGGER.\nDo this at the start of every session.`;
      v.a = 'Done (A)';
    } else {
      v.title = c.hasTip && c.hasAxis ? `NEW ${this.inst} calibration saved` : `NEW ${this.inst}: not calibrated`;
      v.text = c.hasTip && c.hasAxis
        ? `Tip ${c.tipRmsMM.toFixed(2)} mm RMS · direction ${c.axisErrDeg.toFixed(2)}° · ${c.runs} slides\nRod radius ${this.radius().toFixed(2)} mm added · ${c.date}\n\nTrigger = session check at dimple A.`
        : 'Press "1 Tip" to start.';
      v.trig = 'Check A (trigger)';
    }
    return v;
  }
  cmpView() {
    const c = this.cmp, hand = c.inst === 'scope' ? 'RIGHT' : 'LEFT';
    const rows = [0, 1, 2, 3].map(i => { const e = c.err[i];
      const nm = this.cmpName(i);
      return { name: `${i === c.i ? '▶ ' : ''}${nm.length > 24 ? nm.slice(0, 23) + '…' : nm}`, err: e < 0 ? '—' : `${f1(e)} mm`, color: e < 0 ? COL.text : COL[gapGrade(e)], cur: i === c.i }; });
    const help = c.phase === 'rec' ? 'Hold still…' : c.i >= 4 ? 'Round saved. Trigger = new round.' :
      `${this.cmpName(c.i)}: tip on it, hold still, ${hand} TRIGGER. A = skip.`;
    return { rows, help: c.msg || help, helpColor: c.msg ? COL.amber : COL.info, lines: this.cmpLines(), summary: this.cmpSummary() };
  }
  /** One line for the panel / web page. */
  summary() {
    const s = this.store.scope, p = this.store.probe, one = c => (c.hasTip && c.hasAxis ? `${c.tipRmsMM.toFixed(2)} mm, ${c.axisErrDeg.toFixed(1)}°` : 'none');
    return `Calibration ${this.mode().toUpperCase()} · NEW scope ${one(s)} · probe ${one(p)}`;
  }
}

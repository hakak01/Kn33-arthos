// Box mode (portal box trainer), step 1: box calibration, fulcrum lock, checks, passthrough overlay.
// v21.0: swing calibration (default): rod through the hole, handle swung 3 s -> hole = point closest to all rod lines.
// Step 2: kneeT() = where the atlas knee sits in the box (tibia fixed, portal points on the AL / AM holes).
// v25.0: optional LOW hole (front wall, straight below AL) and TOP-AM hole (top surface, beside TOP). Extension / valgus then
// lie on their back on TOP (AL portal) + TOP-AM (AM portal); figure-of-4 lies on its lateral side on LOW (AL portal) + AL
// (AM portal). The knee slides to the new hole pair in 1 s (boxmath siteFor, kneePlacement(site), blendPlacement).
// Step 4 (v23.0): afterKnee() = contact. Nothing real is inside the box, so the drawn scope / probe in a hole slide back along
// their rods to stop on the virtual bone + cartilage (scope also on the menisci; the probe may press a meniscus in by "Meniscus
// gives"); push = how far the hand is past the stop -> buzz, red picture edge, cartilage hits (maths: js/boxmath.js STOP...).
// Sawbones mode is untouched: nothing here runs unless settings.box.on is true (only the overlay hides itself).
// The instruments are the SAME rods as in Sawbones mode (js/rod.js scope, js/probe.js probe), already smoothed by the One Euro
// filter in js/track.js. This module only bends the mount pose afterwards so the rod passes through the hole it is in.
import * as THREE from 'three';
import * as S from './settings.js';
import { kneePlacement, turnPlacement, boxFrame, distText, HoleLock, Sampler, LineSampler, linePivot, swingGrade, depthText, dist, HOLE_IDS, HOLE_NAMES, IN_RADIUS_M,
  EXTRA_IDS, siteFor, sideOf, blendPlacement, toBox, SITE_TEXT, dirWords,
  toAnchor, fromAnchor, dirToAnchor, dirFromAnchor, STOP, clearance, nearestPart, stopDepth, giveStop, PushTracker, pushPulse } from './boxmath.js';
import { gradient } from './sdf.js';
import { ANIM_S } from './posemath.js';
import { SHAVER } from './shavermath.js';

const RETOUCH_LIMIT_MM = 2;    // target: re-touch of a hole within 2 mm of its saved point
const STEPS = ['al', 'am', 'top', 'low', 'tam'];   // LOW and TOP-AM are optional (A = skip)
const COL = { scope: 0x35e0ff, probe: 0xffa040 };
const NAME = { scope: 'Scope', probe: 'Probe' };
const FLASH_S = 1.5;           // step 4: "CARTILAGE HIT" stays this long on the OR monitor
const HOOK_K = [0, 0.25, 0.5, 0.75, 1];   // probe points checked by the stop: bend (0) … round tip (1)
export const HIT_STEPS = [1, 2, 3, 4, 5];       // "Hit at" button (mm)
export const GIVE_STEPS = [0, 1, 2, 3, 4, 5];   // "Meniscus gives" button (mm)

export class BoxMode {
  /** ctx: { scene, rod, probe, rodMount, probeMount, scopeTip(), scopeLine() -> { a, d, L } (raw grip), headPos(), frozen(role), pulse(role,k,ms), changed(),
   *  tibia() (atlas tibia frame), poseTurn() (old figure-of-4 turn 0..1), poseId() (knee position id while positions work, else 'flex90'),
   *  kneeSDF() -> { toScan (Matrix4 room -> scan), hard(x,y,z), men(x,y,z), tissue(p) } | null (step 4: the knee's surfaces) } */
  constructor(ctx) {
    this.c = ctx;
    this.frame = null;                   // active box frame (after calibration or "Use saved calibration")
    this.step = 'idle';                  // 'idle' | 'al' | 'am' | 'top' | 'low' | 'tam' (calibrating) | 'retouch' | 'one' (one optional hole)
    this.retouchId = null; this.oneId = null;
    this.sampler = new Sampler(0.5, 0.003);
    this.swing = new LineSampler();       // swing method: rod lines for 3 s
    this._progT = 0;
    this.pts = {};                       // touched centres during a calibration
    this.msg = ''; this.t = 0;
    this.lock = { scope: new HoleLock(), probe: new HoleLock() };
    this.cur = { scope: { id: null, f: null }, probe: { id: null, f: null } };   // this frame
    this._v = new THREE.Vector3(); this._w = new THREE.Vector3(); this._q = new THREE.Quaternion();
    this.group = new THREE.Group(); this.group.visible = false; this.group.name = 'box overlay';
    ctx.scene.add(this.group);
    this.rings = {}; this.rodLines = {};
    // magenta balls = the knee's own AL / AM portal points (they should sit in the hole rings)
    this.kneeMarks = new THREE.Group();
    for (let i = 0; i < 2; i++) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.004, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff40d0, depthTest: false })); m.renderOrder = 11; this.kneeMarks.add(m); }
    this.group.add(this.kneeMarks);
    this.built = '';
    // v20.2 Quest anchor at AL: the saved box stays on the real box in the next MR session (room positions alone move)
    this.session = null; this.anchor = null; this.wantAnchor = false; this.needRel = false;
    this.anchorFrame = false;            // true = this.frame comes from the anchor
    this.anchorState = '';               // '' | 'looking' | 'found' | 'missing' | 'new'
    // step 4: contact. push trackers (contact, hits), drawn depth last frame, monitor flash
    this.push = { scope: new PushTracker(), probe: new PushTracker() };
    this.stopD = { scope: null, probe: null };
    this.menEng = null;                  // probe pressing a meniscus in (meniscus give, boxmath giveStop) or null
    this.flash = ''; this.flashT = 0; this.lastHit = '';
  }

  get on() { return !!S.settings.box.on; }
  get saved() { return S.settings.box.cal; }
  isBusy() { return this.sampler.active || this.swing.active; }
  /** 'swing' (default: rod through the hole, swing the handle) or 'touch' (tip on the hole centre). */
  get method() { return S.settings.box.method === 'touch' ? 'touch' : 'swing'; }

  // ---------- step 2: knee in the box ----------
  /** v25.0: the hole pair the knee sits on for the current position ('front' | 'top' | 'low'). */
  siteNow() { return siteFor(this.c.poseId ? this.c.poseId() : 'flex90', this.frame); }
  /** Knee pose { R, t } (scan frame -> room, as reg.T) + portals, site, text… or null: box mode off, box not calibrated, or no atlas
   *  yet. When the position changes to another hole pair the knee slides there in ANIM_S (as the femur moves, js/kneepose.js). */
  kneeT() {
    if (!this.on || !this.frame) { this._site = undefined; this._last = null; this._from = null; return null; }
    const tib = this.c.tibia && this.c.tibia();
    if (!tib) return null;
    const f = this.frame, site = this.siteNow();
    // step 3 fallback: figure-of-4 WITHOUT a LOW hole turns the whole knee so its AM portal goes toward TOP (0..1)
    const turn = site === 'front' && !f.holes.low && this.c.poseTurn ? this.c.poseTurn() : 0;
    const key = JSON.stringify([site, f.holes.al.n, HOLE_IDS.map(id => f.holes[id] ? f.holes[id].p : 0), tib.J, S.settings.box.portals, turn]);
    if (key !== this._pk) {
      this._pk = key;
      const base = kneePlacement(f, tib, S.settings.box.portals, site);
      this._target = site === 'front' ? turnPlacement(base, f, turn) : base && { ...base, ...sideOf(base, f) };
    }
    if (site !== this._site) {           // another hole pair: move there from where the knee is now
      this._from = this._site !== undefined && this._last ? this._last : null; this._site = site; this._t0 = this.t;
    }
    let place = this._target;
    if (this._from) {
      const k = (this.t - this._t0) / ANIM_S;
      if (k >= 1 || !place) this._from = null;
      else place = blendPlacement(this._from, place, k <= 0 ? 0 : k * k * (3 - 2 * k));
    }
    this._last = place;
    return place;
  }
  /** Figure-of-4 line: on LOW + AL (v25.0), or the old TOP turn with the hint to cut a LOW hole. '' in other positions. */
  fig4Text() {
    const p = this.kneeT();
    if (!p || p.sideDeg === undefined || S.settings.box.pose.id !== 'fig4') return '';
    const sp = (dist(p.portals.al, p.portals.am) * 100).toFixed(1), deg = Math.round(p.sideDeg);
    if (p.site === 'low') return deg <= 15 ? `Lateral side down (${deg}° off).`   // short: the page shows 4 lines
      : `Tilted ${deg}°: LOW should be straight below AL, ${sp} cm lower (yours is ${(p.lowIdealMM / 10).toFixed(1)} cm off).`;
    if (deg <= 15) return `Figure-of-4: lies on its lateral side (${deg}° off).`;
    return `Figure-of-4: ${deg}° short of lying on its lateral side. Cut a LOW hole ${sp} cm straight below AL and add it on the Box page.`;
  }
  /** Knee position page: where the knee lies now, which holes are its portals, which way the foot points; hints for missing holes. */
  placeText() {
    const p = this.kneeT(), tib = this.c.tibia && this.c.tibia();
    if (!p || !tib) return '';
    const f = this.frame, id = S.settings.box.pose.id, posing = (this.c.poseId ? this.c.poseId() : 'flex90') === id;
    const R = p.R, u = tib.u, foot = [0, 3, 6].map(r => -(R[r] * u[0] + R[r + 1] * u[1] + R[r + 2] * u[2]));
    let t = p.turnDeg > 1 ? `Knee turned ${Math.round(p.turnDeg)}° about the AL hole toward TOP (no LOW hole).`   // old figure-of-4 way
      : `Knee ${SITE_TEXT[p.site]}${p.moving ? ' (moving…)' : ''}: AL portal = ${HOLE_NAMES[p.ids.al]} hole, AM portal = ${HOLE_NAMES[p.ids.am]} hole.`;
    if (p.site !== 'front') t += ` Foot points ${dirWords(f, foot)}.`;
    if (posing && (id === 'ext' || id === 'valgus') && !f.holes.tam) t += ' To lie on its back: cut a TOP-AM hole beside TOP (AL–AM apart) and add it on the Box page.';
    if (id === 'fig4') t += ' ' + this.fig4Text();
    return t;
  }
  /** OR monitor corner: an instrument is in a hole that is not one of the knee's portals now (e.g. still in AL after a move to TOP). */
  portalWarn() {
    const p = this.on && this.frame ? this.kneeT() : null;
    if (!p) return [];
    const off = ['scope', 'probe'].filter(n => { const id = this.cur[n].id; return id && id !== p.ids.al && id !== p.ids.am; });
    return off.length ? [`${off.map(n => NAME[n]).join(' + ')}: use`, `${HOLE_NAMES[p.ids.al]} + ${HOLE_NAMES[p.ids.am]}`] : [];
  }
  kneeText() { const p = this.kneeT(); return p ? p.text : (this.on ? (this.frame ? 'Knee: atlas not loaded yet.' : 'Calibrate the box and the knee is placed on the AL and AM holes.') : ''); }

  // ---------- calibration ----------
  /** What to do for one hole, in the chosen method. */
  _ask(id) {
    const H = HOLE_NAMES[id], opt = this.step === id && EXTRA_IDS.includes(id);   // optional step of "Calibrate box"
    if (opt) return `OPTIONAL ${H} hole (${id === 'low' ? 'front wall, below AL' : 'top, beside TOP'}): ` +   // short: the panel cuts long text
      (this.method === 'swing' ? 'scope through it, trigger, swing 3 s.' : 'scope tip on its centre, trigger.') +
      ` A = skip (${S.settings.box.cal.extra[id + 'Has'] ? 'keeps the saved one' : 'no such hole'}).`;
    return this.method === 'swing'
      ? `${H}: push the scope through the ${H} hole (tip 2–5 cm inside the box), press the trigger, then swing the handle in a small circle for 3 s.`
      : `Touch the scope tip to the centre of the ${H} hole, hold still, press the trigger.`;
  }
  /** Calibration step running (any hole of "Calibrate box"). */
  calibrating() { return STEPS.includes(this.step); }
  startCalibrate() { this.pts = {}; this.step = 'al'; this.sampler.reset(); this.swing.reset(); this.msg = this._ask('al'); this.c.changed(); }
  cancel() { this.step = 'idle'; this.retouchId = null; this.oneId = null; this.sampler.reset(); this.swing.reset(); this.msg = 'Cancelled.'; this.c.changed(); }
  /** Box page button: swing <-> touch (not while a hole is being recorded). */
  toggleMethod() {
    if (this.isBusy()) return;
    S.settings.box.method = this.method === 'swing' ? 'touch' : 'swing'; S.changed();
    if (this.step !== 'idle') this.msg = this._ask(this.step === 'retouch' ? this.retouchId : this.step === 'one' ? this.oneId : this.step);
    this.c.changed();
  }

  useSaved() {
    const c = this.saved;
    if (!c.has) return;
    if (this.anchorFrame && this.anchor && this.frame) { this.msg = 'The saved box is already placed by its Quest anchor. Re-touch a hole to check it.'; this.c.changed(); return; }
    this.frame = this._frameOf(c.al, c.am, c.top, c.nFront); this.anchorFrame = false;   // + LOW / TOP-AM if saved
    this.msg = (this.anchorState === 'looking' ? 'Saved box loaded; its Quest anchor is still being looked for (it will move the box when found). '
      : 'Saved box loaded WITHOUT a Quest anchor: the room may have shifted since. ') + 'Re-touch each hole; if FAIL, calibrate again.';
    this.c.changed();
  }
  _frameOf(al, am, top, nFront) {
    // eye chosen so "away from the user" gives the stored front direction
    const eye = nFront ? [al[0] - nFront[0], al[1] - nFront[1], al[2] - nFront[2]] : null;
    return boxFrame(al, am, top, eye, this._extra());
  }
  /** v25.0: saved optional holes in box coordinates { low, tam } (null = not cut / not calibrated). */
  _extra() { const e = S.settings.box.cal.extra; return { low: e.lowHas ? e.low : null, tam: e.tamHas ? e.tam : null }; }
  /** Same box, optional holes changed: rebuild the frame (keeps an anchored frame anchored). */
  _rebuild() { if (this.frame) { const h = this.frame.holes; this.frame = this._frameOf(h.al.p, h.am.p, h.top.p, h.al.n); } }

  /** Box page "Add LOW" / "Add TOP-AM": calibrate that one optional hole of the current box (A = cancel). */
  setHole(id) {
    if (!EXTRA_IDS.includes(id) || this.isBusy()) return;
    if (!this.frame) { this.msg = 'Calibrate the box (or Use saved) first.'; this.c.changed(); return; }
    this.step = 'one'; this.oneId = id; this.retouchId = null; this.sampler.reset(); this.swing.reset();
    this.msg = this._ask(id) + ' A = cancel.'; this.c.changed();
  }
  /** Box page "Forget LOW + TOP-AM": the box has no optional holes any more (positions go back to the front holes). */
  forgetExtras() {
    if (this.isBusy()) return;
    const e = S.settings.box.cal.extra; e.lowHas = false; e.tamHas = false;
    this._rebuild(); S.changed(); S.save();
    this.msg = 'LOW and TOP-AM forgotten: extension / valgus stand up on AL + AM, figure-of-4 turns toward TOP.'; this.c.changed();
  }
  /** A on the Box page: skip an optional hole during "Calibrate box"; else cancel. */
  aButton() {
    if (!this.isBusy() && this.step === 'low') { this.step = 'tam'; this.msg = `LOW skipped. Now ${this._ask('tam')}`; this.c.changed(); return; }
    if (!this.isBusy() && this.step === 'tam') { this.step = 'idle'; this.msg = 'TOP-AM skipped. Box calibration done.'; this.c.changed(); return; }
    if (this.step !== 'idle') this.cancel();
  }

  retouch(id) {
    if (!this.frame) { this.msg = 'Calibrate the box first.'; this.c.changed(); return; }
    this.step = 'retouch'; this.retouchId = id; this.sampler.reset(); this.swing.reset();
    this.msg = this._ask(id); this.c.changed();
  }

  /** Right (scope hand) trigger on the Box page. */
  trigger() {
    if (this.step === 'idle' || this.isBusy()) return;
    if (!this.c.scopeTip()) { this.msg = 'Scope not tracked.'; this.c.changed(); return; }
    if (this.method === 'swing') { this.swing.start(this.t); this._progT = 0; this.msg = 'Swing the handle in a small circle… (3 s)'; }
    else { this.sampler.start(this.t); this.msg = 'Hold still…'; }
    this.c.changed();
  }

  _sampled(r) {
    this.c.pulse('right', r.ok ? 0.5 : 0.2, r.ok ? 40 : 90);
    if (!r.ok) { this.msg = `Moved ${r.spreadMM.toFixed(1)} mm while sampling (limit 3 mm). Hold still and press the trigger again.`; return; }
    this._gotPoint(r.mean, '');
  }

  /** Swing finished: hole point from the rod lines, or the reason it failed. */
  _swung(lines, L) {
    const r = linePivot(lines), g = swingGrade(r, L);
    this.lastSwing = r;
    this.c.pulse('right', g.ok ? 0.5 : 0.2, g.ok ? 40 : 90);
    if (!g.ok) { this.msg = g.text; return; }
    this._gotPoint(r.p, ` (${g.text})`);
  }

  /** A hole point was measured (touch or swing): hole check, or the next calibration step. note = swing quality text. */
  _gotPoint(p, note) {
    if (this.step === 'retouch') {
      const h = this.frame.holes[this.retouchId], mm = dist(p, h.p) * 1000, pass = mm <= RETOUCH_LIMIT_MM;
      this.msg = `${HOLE_NAMES[this.retouchId]}: ${mm.toFixed(1)} mm from the saved point (target ≤ ${RETOUCH_LIMIT_MM} mm) — ${pass ? 'PASS' : 'FAIL: recalibrate'}${note}`;
      const b = S.settings.box; b.results.push({ date: new Date().toISOString().slice(0, 16), hole: this.retouchId, mm: +mm.toFixed(2), pass, method: this.method });
      if (b.results.length > 20) b.results.splice(0, b.results.length - 20);
      this.step = 'idle'; this.retouchId = null; S.changed(); return;
    }
    if (this.step === 'one' || EXTRA_IDS.includes(this.step)) {   // v25.0: an optional hole, stored in box coordinates
      const id = this.step === 'one' ? this.oneId : this.step, e = S.settings.box.cal.extra;
      e[id] = toBox(this.frame, p).map(v => Math.round(v * 1e6) / 1e6); e[id + 'Has'] = true;
      this._rebuild(); S.changed(); S.save();
      if (this.step === 'low') { this.step = 'tam'; this.msg = `LOW saved${note}. Now ${this._ask('tam')}`; return; }
      this.step = 'idle'; this.oneId = null;
      this.msg = `${HOLE_NAMES[id]} saved${note}. ` + (id === 'low' ? 'Figure-of-4 now lies on LOW + AL.' : 'Extension and valgus now lie on TOP + TOP-AM.');
      return;
    }
    this.pts[this.step] = [...p];
    const i = STEPS.indexOf(this.step);
    if (i < 2) { this.step = STEPS[i + 1]; this.msg = `${HOLE_NAMES[STEPS[i]]} saved${note}. Now ${this._ask(this.step)}`; return; }
    // AL, AM, TOP done: build the frame (saved LOW / TOP-AM kept: they are box coordinates), save it; then the optional holes
    const eye = this.c.headPos();
    const f = boxFrame(this.pts.al, this.pts.am, this.pts.top, eye, this._extra());
    this.frame = f; this.step = 'low';
    const c = S.settings.box.cal;
    c.has = true; c.al = [...this.pts.al]; c.am = [...this.pts.am]; c.top = [...this.pts.top]; c.nFront = [...f.holes.al.n];
    c.date = new Date().toISOString().slice(0, 16); c.method = this.method;
    this.newAnchor(); S.changed(); S.save();   // save now: a new calibration must not be lost if the browser closes
    this.msg = `Box saved${note}. Now ${this._ask('low')}`;   // short: the panel shows 4 lines
  }

  // ---------- Quest anchor at AL (v20.2) ----------
  sessionStart(session) {
    this.session = session; this.anchor = null; this.wantAnchor = false; this.needRel = false;
    // room positions from an earlier session are NOT valid now: the box comes back by its anchor, or by "Use saved calibration"
    this.frame = null; this.anchorFrame = false; this.lock.scope.reset(); this.lock.probe.reset();
    const c = this.saved;
    this.anchorState = '';
    if (c.has && c.anchorId && c.relHas && session && session.restorePersistentAnchor) {
      this.anchorState = 'looking';
      session.restorePersistentAnchor(c.anchorId).then(a => {
        if (this.session !== session) return;
        this.anchor = a; this.anchorState = 'found'; this.c.changed();
      }).catch(e => {
        console.warn('box anchor not restored', e); this.anchorState = 'missing';
        this.msg = 'Saved box anchor not found. Calibrate the box again (or "Use saved calibration", then Re-touch).'; this.c.changed();
      });
    }
  }
  sessionEnd() { this.session = null; this.anchor = null; this.wantAnchor = false; this.needRel = false; this.anchorFrame = false; }

  /** Forget the old anchor (also the saved one) and, if make, ask for a new one at AL. Called after a new calibration. */
  newAnchor(make = true) {
    const c = this.saved, old = c.anchorId;
    if (this.anchor) { try { this.anchor.delete(); } catch (e) { /* already gone */ } }
    if (old && this.session && this.session.deletePersistentAnchor) this.session.deletePersistentAnchor(old).catch(() => {});
    this.anchor = null; this.anchorFrame = false; this.needRel = false;
    c.anchorId = ''; c.relHas = false;
    this.wantAnchor = make && !!this.session; this.anchorState = this.wantAnchor ? 'new' : '';
  }

  /** Every frame in MR (with the XR frame): create the anchor after a calibration, then keep the box on it. */
  updateAnchor(frame, refSpace) {
    if (!frame || !refSpace) return;
    const c = this.saved;
    if (this.wantAnchor && c.has && frame.createAnchor && typeof XRRigidTransform !== 'undefined') {
      this.wantAnchor = false;
      const session = this.session;
      frame.createAnchor(new XRRigidTransform({ x: c.al[0], y: c.al[1], z: c.al[2] }, { x: 0, y: 0, z: 0, w: 1 }), refSpace).then(a => {
        if (this.session !== session) { try { a.delete(); } catch (e) { /* gone */ } return; }
        this.anchor = a; this.needRel = true;
        if (a.requestPersistentHandle) a.requestPersistentHandle().then(id => { c.anchorId = id; S.changed(); this.c.changed(); }).catch(e => console.warn('box anchor not saved', e));
      }).catch(e => console.warn('box anchor not created', e));
    }
    if (!this.anchor) return;
    let pose = null;
    try { pose = frame.getPose(this.anchor.anchorSpace, refSpace); } catch (e) { pose = null; }
    if (!pose) return;                     // anchor not tracked this frame: keep the box where it is
    const M = Array.from(pose.transform.matrix), r6 = a => a.map(v => Math.round(v * 1e6) / 1e6);
    if (this.needRel) {                    // first sight of a new anchor: store the holes in its frame
      c.rel.al = r6(toAnchor(M, c.al)); c.rel.am = r6(toAnchor(M, c.am)); c.rel.top = r6(toAnchor(M, c.top)); c.rel.nFront = r6(dirToAnchor(M, c.nFront));
      c.relHas = true; this.needRel = false; this.anchorFrame = true; this.anchorState = 'found';
      S.changed(); this.c.changed(); return;
    }
    if (!c.relHas) return;
    const al = fromAnchor(M, c.rel.al), am = fromAnchor(M, c.rel.am), top = fromAnchor(M, c.rel.top);
    // the Quest refines its room map: follow the anchor, but rebuild the frame only when it moved more than 0.2 mm
    if (this.anchorFrame && this.frame && dist(al, this.frame.holes.al.p) < 2e-4 && dist(am, this.frame.holes.am.p) < 2e-4 && dist(top, this.frame.holes.top.p) < 2e-4) return;
    const first = !this.anchorFrame;
    this.frame = this._frameOf(al, am, top, dirFromAnchor(M, c.rel.nFront)); this.anchorFrame = true; this.anchorState = 'found';
    if (first) { this.msg = 'Saved box found by its Quest anchor. Re-touch a hole to check it.'; this.c.changed(); }
  }
  anchorText() {
    return { looking: 'Quest anchor: looking…', found: 'Quest anchor: found', missing: 'Quest anchor: NOT found',
      new: this.saved.relHas ? 'Quest anchor: saved' : 'Quest anchor: being made…' }[this.anchorState] || (this.saved.has ? 'no Quest anchor (old save)' : '');
  }

  // ---------- fulcrum lock ----------
  /** Instrument geometry in its mount frame: handle point H, unit direction to the tip, length L (m). */
  _geo(name) {
    const { rod, probe } = this.c;
    if (name === 'scope') {
      rod.apply();
      const H = rod.aim.position.clone(), dir = new THREE.Vector3(0, 0, -1).applyQuaternion(rod.aim.quaternion);
      return { H, dir, L: rod.shaft.scale.z };
    }
    probe.apply();
    const H = probe.base.position.clone(), v = probe.cornerL.clone().sub(H);   // probe: the shaft end (the bend) is the "tip"
    return { H, dir: v.clone().normalize(), L: v.length() };
  }

  _fulcrum(name, mount, role, other) {
    const cur = this.cur[name], lock = this.lock[name], was = cur.id;
    cur.id = null; cur.f = null; cur.L = 0; cur.stop = null;
    if (!mount.visible || this.c.frozen(role)) { lock.reset(); this.stopD[name] = null; return; }
    const g = this._geo(name);
    mount.updateMatrixWorld(true);
    const Hw = g.H.clone().applyMatrix4(mount.matrixWorld);
    const dw = g.dir.clone().applyQuaternion(mount.quaternion).normalize();
    const r = lock.step(Hw.toArray(), dw.toArray(), g.L, this.frame, id => this.cur[other].id === id);
    cur.L = g.L;
    if (r.changed) this.c.pulse(role, r.id ? 0.4 : 0.2, 40);
    if (!r.id) return;
    // turn the mount about H (shortest turn: roll about the rod stays as the hand has it) so the rod points at the hole
    this._q.setFromUnitVectors(dw, this._v.fromArray(r.f.d));
    mount.quaternion.premultiply(this._q);
    mount.position.copy(Hw).sub(this._w.copy(g.H).applyQuaternion(mount.quaternion));
    mount.updateMatrixWorld(true);
    cur.id = r.id; cur.f = r.f;
    if (r.id !== was) this.stopD[name] = null;   // new hole: the depth stop starts again at the hole
  }

  /** Call every frame in MR, AFTER the mounts were updated (smoothed) by js/track.js. */
  update(t) {
    this.t = t;
    if (!this.on) {
      if (this.cur.scope.id || this.cur.probe.id) { this.lock.scope.reset(); this.lock.probe.reset(); this.cur.scope.id = this.cur.probe.id = null; }
      this.group.visible = false; return;
    }
    if (this.sampler.active) {
      const tip = this.c.scopeTip();
      if (!tip) { this.sampler.reset(); this.msg = 'Scope tracking lost. Try again.'; this.c.changed(); }
      else { const r = this.sampler.add(t, tip.toArray()); if (r) { this._sampled(r); this.c.changed(); } }
    }
    if (this.swing.active) {                      // swing method: one raw rod line per frame
      const ln = this.c.scopeLine();
      if (!ln) { this.swing.reset(); this.msg = 'Scope tracking lost. Press the trigger and swing again.'; this.c.changed(); }
      else {
        const lines = this.swing.add(t, ln.a, ln.d);
        if (lines) { this._swung(lines, ln.L); this.c.changed(); }
        else if (t - this._progT > 0.25) {        // live progress: time and swing so far
          this._progT = t;
          const r = this.swing.lines.length > 5 ? linePivot(this.swing.lines) : null;
          this.msg = `Swinging… ${this.swing.elapsed(t).toFixed(1)} of ${this.swing.sec} s · swing ${r ? r.spreadDeg.toFixed(0) : 0}° (need 5° or more)`;
          this.c.changed();
        }
      }
    }
    this._fulcrum('scope', this.c.rodMount, 'right', 'probe');
    this._fulcrum('probe', this.c.probeMount, 'left', 'scope');
  }

  // ---------- step 4: contact (the drawn tips stop on the virtual bone / cartilage) ----------
  /** Call every frame in MR AFTER the knee is placed (main.js: boxKnee, kneeToRoom). An instrument in a hole slides back along
   *  its rod so its drawn tip stays on the surface; buzz, red edge and hits from the push. Then the passthrough overlay. */
  afterKnee(dt) {
    if (!this.on) return;
    if ((this.flashT -= dt) <= 0) { this.flashT = 0; this.flash = ''; }
    const s = S.settings.box.contact, hitM = s.hitMM / 1000;
    const k = s.on && this.frame && this.c.kneeSDF ? this.c.kneeSDF() : null;
    for (const [name, mount, role] of [['scope', this.c.rodMount, 'right'], ['probe', this.c.probeMount, 'left']]) {
      const cur = this.cur[name], tr = this.push[name];
      const st = k && cur.id ? this._stop(name, mount, cur, k, s) : null;
      if (!st) { this.stopD[name] = null; if (name === 'probe') this.menEng = null; }
      cur.stop = st;
      for (const e of tr.update(st, hitM)) this._event(e, name, role);
      const b = s.buzz ? tr.buzz(hitM) : 0;
      if (b > 0) this.c.pulse(role, b, 40);   // resistance: a light, growing buzz while the hand pushes past the stop
    }
    this._overlay();
  }

  /** One instrument in its hole: drawn depth = the hand's depth, or less where its tip meets the knee. Moves the mount. */
  _stop(name, mount, cur, k, s) {
    const M = k.toScan, V = this._v, h = cur.f;
    const holePt = this.frame.holes[cur.id].p;
    const hole = V.fromArray(holePt).applyMatrix4(M).toArray(), d = this._w.fromArray(h.d).transformDirection(M).toArray();
    let pts, r, eng = null;
    if (name === 'scope') {
      pts = [{ o: [0, 0, 0], r: STOP.scopeGapM, men: !!S.settings.scope.menisciStop }];
      r = stopDepth(clearance(pts, hole, d, k.hard, k.men), this.stopD[name], h.depth);
    } else {   // probe: the bend is on the rod line; the hook leg and its round tip stick out sideways. A meniscus gives a little.
      const w = this.c.probe.pointsWorld(), t = w.tip.applyMatrix4(M), c = w.corner.applyMatrix4(M), o = t.sub(c).toArray();
      pts = HOOK_K.map(q => ({ o: o.map(x => x * q), r: STOP.probeR, men: true }));
      if (this.c.probe.tool === 'shaver') {   // disease phase 3: the shaver's round end + window part (on the rod line, 4.5 mm)
        const s = this.c.probe.shaverWorld(), dm = s.dome.applyMatrix4(M).sub(c).toArray(), dd = s.d.transformDirection(M).toArray();
        pts = [0, 0.0025, 0.005].map(k => ({ o: dm.map((x, i) => x - dd[i] * k), r: SHAVER.R, men: true }));
      }
      ({ r, eng } = giveStop(pts, hole, d, k.hard, k.men, this.stopD[name], h.depth, s.giveMM / 1000, this.menEng, p => gradient(k.men, p, 0.0005)));
      this.menEng = eng;
    }
    this.stopD[name] = r.D;
    const back = h.depth - r.D;   // the hand is this much further in than the drawn tip: slide the drawn instrument back
    if (back > 1e-7) { mount.position.addScaledVector(V.fromArray(h.d), -back); mount.updateMatrixWorld(true); }
    r.tissue = '';
    if (r.stopped || r.clear < 0.001) {   // what it touches (only near a surface: the cartilage test costs a BVH query)
      const n = nearestPart(pts, hole, d, k.hard, k.men, r.D, eng);
      r.tissue = n.field === 'men' ? 'meniscus' : k.tissue(n.p);
    }
    return r;
  }

  /** Buzz + monitor flash for a contact event of one instrument. */
  _event(e, name, role) {
    const p = pushPulse(e);
    if (e.kind === 'start' && name === 'probe') return;   // the probe's touch buzz comes from js/contact.js already
    if (p) this.c.pulse(role, ...p);
    if (e.kind === 'hit') {
      this.lastHit = `${NAME[name]} pushed ${S.settings.box.contact.hitMM} mm into ${e.tissue}`;
      if (e.tissue === 'cartilage') { this.flash = 'CARTILAGE HIT'; this.flashT = FLASH_S; }
      this.c.changed();
    }
  }

  /** Cartilage hits so far (scope + probe). */
  hitsTotal() { return this.push.scope.hits.cartilage + this.push.probe.hits.cartilage; }
  /** "Reset counts" (a contact going on now stays as it is). */
  resetCounts() {
    for (const n of ['scope', 'probe']) { this.push[n].hits = { cartilage: 0, bone: 0, meniscus: 0 }; this.push[n].maxPushM = 0; }
    this.lastHit = ''; this.flash = ''; this.flashT = 0;
  }

  /** Red edge of the scope picture, 0..1 (0 = none): grows with the push; full while a cartilage hit flashes. */
  redEdge() {
    const s = S.settings.box.contact;
    if (!this.on || !s.on || !s.red) return 0;
    if (this.flashT > FLASH_S - 0.5) return 1;
    const hitM = s.hitMM / 1000;
    return Math.max(this.push.scope.red(hitM), this.push.probe.red(hitM));
  }

  /** One instrument's contact line, e.g. "Scope: ON cartilage · push 1.2 mm" / "Probe: free 4.0 mm" / "Scope: not in a hole". */
  contactLine(name) {
    const c = this.cur[name], st = c.stop, tr = this.push[name], N = NAME[name];
    if (!this.on || !this.frame) return `${N}: ${this.on ? 'box not calibrated' : 'box mode off'}`;
    if (!c.id) return `${N}: not in a hole`;
    if (!st) return `${N}: in ${HOLE_NAMES[c.id]} · ${S.settings.box.contact.on ? 'no knee surfaces (ATLAS view?)' : 'contact stop OFF'}`;
    if (tr.on || st.stopped) return `${N}: ON ${st.tissue || tr.tissue || 'surface'} · push ${(st.push * 1000).toFixed(1)} mm`;
    return `${N}: free ${st.clear >= 0.01 ? 'more than 10' : (Math.max(0, st.clear) * 1000).toFixed(1)} mm`;
  }

  /** Lines for the OR monitor (top right): pushing now + cartilage hits. */
  monitorLines() {
    const s = S.settings.box.contact;
    if (!this.on || !s.on || !this.frame) return [];
    const now = ['scope', 'probe'].filter(n => this.push[n].on && this.push[n].push >= 0.001)
      .map(n => `${NAME[n]} push ${(this.push[n].push * 1000).toFixed(0)} mm`);
    return [...now, `Cartilage hits ${this.hitsTotal()}`];
  }

  /** Panel text for the Box "Contact…" page. */
  contactView() {
    const P = this.push, h = n => P[n].hits, deep = Math.max(P.scope.maxPushM, P.probe.maxPushM) * 1000;
    return {
      lines: [this.contactLine('scope'), this.contactLine('probe')],
      hits: `Cartilage hits: ${this.hitsTotal()} (scope ${h('scope').cartilage} · probe ${h('probe').cartilage})`,
      other: `Hard pushes on bone ${h('scope').bone + h('probe').bone} · on meniscus ${h('scope').meniscus + h('probe').meniscus} · deepest push ${deep.toFixed(1)} mm`,
      last: this.lastHit ? `Last: ${this.lastHit}` : '',
    };
  }

  // ---------- passthrough overlay: rings on the holes, virtual rod lines, outline of the walls ----------
  _overlay() {
    const show = !!S.settings.box.overlay && !!this.frame;
    this.group.visible = show;
    if (!show) return;
    const f = this.frame, key = JSON.stringify([f.holes.al.n, HOLE_IDS.map(id => f.holes[id] ? f.holes[id].p : 0)]);
    if (key !== this.built) this._build(f, key);
    const kp = this.kneeT();
    this.kneeMarks.visible = !!kp;
    if (kp) { this.kneeMarks.children[0].position.fromArray(kp.portals.al); this.kneeMarks.children[1].position.fromArray(kp.portals.am); }
    // ring colours: instrument in it; green = a portal of the knee now; grey = not used in this position
    for (const id of Object.keys(this.rings)) this.rings[id].material.color.setHex(this.cur.scope.id === id ? COL.scope : this.cur.probe.id === id ? COL.probe
      : !kp || id === kp.ids.al || id === kp.ids.am ? 0x6bff6b : 0x8a8a8a);
    for (const name of ['scope', 'probe']) {
      const mount = name === 'scope' ? this.c.rodMount : this.c.probeMount, ln = this.rodLines[name], c = this.cur[name];
      ln.visible = mount.visible;
      if (!mount.visible) continue;
      const g = this._geo(name);
      mount.updateMatrixWorld(true);
      const H = g.H.clone().applyMatrix4(mount.matrixWorld), d = g.dir.clone().applyQuaternion(mount.quaternion).normalize();
      const tip = H.clone().addScaledVector(d, g.L), back = H.clone().addScaledVector(d, -0.05);
      const p = ln.geometry.attributes.position; p.setXYZ(0, back.x, back.y, back.z); p.setXYZ(1, tip.x, tip.y, tip.z); p.needsUpdate = true;
      ln.geometry.computeBoundingSphere();
    }
  }

  _build(f, key) {
    this.built = key;
    while (this.group.children.length > 1) { const o = this.group.children.pop(); o.geometry && o.geometry.dispose(); }   // child 0 = kneeMarks
    const mat = (c, o = 1) => new THREE.LineBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: o });
    const V = a => new THREE.Vector3(...a), up = new THREE.Vector3(0, 0, 1);
    this.rings = {};
    for (const id of HOLE_IDS) {
      const h = f.holes[id];
      if (!h) continue;                  // optional hole not cut
      const ring = new THREE.Mesh(new THREE.TorusGeometry(IN_RADIUS_M, 0.0012, 8, 36), new THREE.MeshBasicMaterial({ color: 0x6bff6b, depthTest: false }));
      ring.position.copy(V(h.p)); ring.quaternion.setFromUnitVectors(up, V(h.n)); ring.renderOrder = 9;
      this.rings[id] = ring; this.group.add(ring);
      const axis = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(h.p), V(h.p).addScaledVector(V(h.n), 0.06)]), mat(0x6bff6b, 0.5));
      axis.renderOrder = 9; this.group.add(axis);
    }
    // approximate wall outlines sized from the holes (not measured): front wall around AL/AM, top surface around TOP
    const x = V(f.x), z = V(f.z), al = V(f.holes.al.p), am = V(f.holes.am.p), m = 0.08;
    const front = [al.clone().addScaledVector(x, -m).addScaledVector(V(f.y), 0.03), am.clone().addScaledVector(x, m).addScaledVector(V(f.y), 0.03),
      am.clone().addScaledVector(x, m).addScaledVector(V(f.y), -0.15), al.clone().addScaledVector(x, -m).addScaledVector(V(f.y), -0.15)];
    const tp = V(f.holes.top.p), tr = [[-m, -m], [m, -m], [m, m], [-m, m]].map(([a, b]) => tp.clone().addScaledVector(x, a).addScaledVector(z, b));
    for (const pts of [front, tr]) { const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), mat(0xffffff, 0.6)); l.renderOrder = 9; this.group.add(l); }
    for (const name of ['scope', 'probe']) {
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -0.1)]), mat(COL[name]));
      l.renderOrder = 10; l.frustumCulled = false; this.rodLines[name] = l; this.group.add(l);
    }
  }

  // ---------- text for the headset panel / web page ----------
  depthLine(name) {
    const c = this.cur[name], p = c.id && this.on && this.frame ? this.kneeT() : null;
    const role = p ? (c.id === p.ids.al ? 'AL portal' : c.id === p.ids.am ? 'AM portal' : 'not a portal now') : '';
    return `${name === 'scope' ? 'Scope' : 'Probe'}: ${this.on && this.frame ? depthText(c.id, c.f, role) : 'box mode off or not calibrated'}`;
  }
  view() {
    const c = this.saved, f = this.frame;
    const title = this.step === 'idle' ? (f ? 'Box calibrated' : 'Box not calibrated') :
      this.step === 'retouch' ? `Re-touch ${HOLE_NAMES[this.retouchId]}` : this.step === 'one' ? `Adding ${HOLE_NAMES[this.oneId]}` :
      `Calibrating ${HOLE_NAMES[this.step]}`;   // short: the panel title is one line
    const results = S.settings.box.results.slice(-3).map(r => `${HOLE_NAMES[r.hole]} ${r.mm} mm ${r.pass ? 'ok' : 'FAIL'}`).join(' · ');
    return { title, msg: this.msg, dist: distText(f), saved: c.has ? `Saved: ${c.date.replace('T', ' ')}${c.method ? ' · ' + c.method : ''} · ${this.anchorText()}` : 'No saved calibration', results: results ? `Last hole check: ${results}` : '', warn: !!(f && f.warn), knee: this.kneeText(), kneeWarn: !!(this.kneeT() && this.kneeT().warn) };
  }
}


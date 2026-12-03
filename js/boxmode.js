// Box mode (portal box trainer), step 1: box calibration, fulcrum lock, checks, passthrough overlay.
// v21.0: swing calibration (default): rod through the hole, handle swung 3 s -> hole = point closest to all rod lines.
// Step 2: kneeT() = where the atlas knee sits in the box (tibia fixed, portal points on the AL / AM holes).
// Sawbones mode is untouched: nothing here runs unless settings.box.on is true (only the overlay hides itself).
// The instruments are the SAME rods as in Sawbones mode (js/rod.js scope, js/probe.js probe), already smoothed by the One Euro
// filter in js/track.js. This module only bends the mount pose afterwards so the rod passes through the hole it is in.
import * as THREE from 'three';
import * as S from './settings.js';
import { kneePlacement, turnPlacement, boxFrame, distText, HoleLock, Sampler, LineSampler, linePivot, swingGrade, depthText, dist, HOLE_IDS, HOLE_NAMES, IN_RADIUS_M,
  toAnchor, fromAnchor, dirToAnchor, dirFromAnchor } from './boxmath.js';

const RETOUCH_LIMIT_MM = 2;    // target: re-touch of a hole within 2 mm of its saved point
const STEPS = ['al', 'am', 'top'];
const COL = { scope: 0x35e0ff, probe: 0xffa040 };

export class BoxMode {
  /** ctx: { scene, rod, probe, rodMount, probeMount, scopeTip(), scopeLine() -> { a, d, L } (raw grip), headPos(), frozen(role), pulse(role,k,ms), changed() } */
  constructor(ctx) {
    this.c = ctx;
    this.frame = null;                   // active box frame (after calibration or "Use saved calibration")
    this.step = 'idle';                  // 'idle' | 'al' | 'am' | 'top' (calibrating) | 'retouch'
    this.retouchId = null;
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
  }

  get on() { return !!S.settings.box.on; }
  get saved() { return S.settings.box.cal; }
  isBusy() { return this.sampler.active || this.swing.active; }
  /** 'swing' (default: rod through the hole, swing the handle) or 'touch' (tip on the hole centre). */
  get method() { return S.settings.box.method === 'touch' ? 'touch' : 'swing'; }

  // ---------- step 2: knee in the box ----------
  /** Knee pose { R, t } (scan frame -> room, as reg.T) or null: box mode off, box not calibrated, or no atlas yet. Cached per frame. */
  kneeT() {
    if (!this.on || !this.frame) return null;
    const tib = this.c.tibia && this.c.tibia();
    if (!tib) return null;
    const turn = this.c.poseTurn ? this.c.poseTurn() : 0;   // step 3: figure-of-4 turn of the whole knee (0..1)
    const key = JSON.stringify([this.frame.origin, this.frame.holes.al.n, this.frame.holes.am.p, this.frame.holes.top.p, tib.J, S.settings.box.portals, turn]);
    if (key !== this._pk) { this._pk = key; this._place = turnPlacement(kneePlacement(this.frame, tib, S.settings.box.portals), this.frame, turn); }
    return this._place;
  }
  kneeText() { const p = this.kneeT(); return p ? p.text : (this.on ? (this.frame ? 'Knee: atlas not loaded yet.' : 'Calibrate the box and the knee is placed on the AL and AM holes.') : ''); }

  // ---------- calibration ----------
  /** What to do for one hole, in the chosen method. */
  _ask(id) {
    const H = HOLE_NAMES[id];
    return this.method === 'swing'
      ? `${H}: push the scope through the ${H} hole (tip 2–5 cm inside the box), press the trigger, then swing the handle in a small circle for 3 s.`
      : `Touch the scope tip to the centre of the ${H} hole, hold still, press the trigger.`;
  }
  startCalibrate() { this.pts = {}; this.step = 'al'; this.sampler.reset(); this.swing.reset(); this.msg = this._ask('al'); this.c.changed(); }
  cancel() { this.step = 'idle'; this.retouchId = null; this.sampler.reset(); this.swing.reset(); this.msg = 'Cancelled.'; this.c.changed(); }
  /** Box page button: swing <-> touch (not while a hole is being recorded). */
  toggleMethod() {
    if (this.isBusy()) return;
    S.settings.box.method = this.method === 'swing' ? 'touch' : 'swing'; S.changed();
    if (this.step !== 'idle') this.msg = this._ask(this.step === 'retouch' ? this.retouchId : this.step);
    this.c.changed();
  }

  useSaved() {
    const c = this.saved;
    if (!c.has) return;
    if (this.anchorFrame && this.anchor && this.frame) { this.msg = 'The saved box is already placed by its Quest anchor. Re-touch a hole to check it.'; this.c.changed(); return; }
    this.frame = this._frameOf(c.al, c.am, c.top, c.nFront); this.anchorFrame = false;
    this.msg = (this.anchorState === 'looking' ? 'Saved box loaded; its Quest anchor is still being looked for (it will move the box when found). '
      : 'Saved box loaded WITHOUT a Quest anchor: the room may have shifted since. ') + 'Re-touch each hole; if FAIL, calibrate again.';
    this.c.changed();
  }
  _frameOf(al, am, top, nFront) {
    // eye chosen so "away from the user" gives the stored front direction
    const eye = nFront ? [al[0] - nFront[0], al[1] - nFront[1], al[2] - nFront[2]] : null;
    return boxFrame(al, am, top, eye);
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
    this.pts[this.step] = [...p];
    const i = STEPS.indexOf(this.step);
    if (i < 2) { this.step = STEPS[i + 1]; this.msg = `${HOLE_NAMES[STEPS[i]]} saved${note}. Now ${this._ask(this.step)}`; return; }
    // all three touched: build the frame, save it
    const eye = this.c.headPos();
    const f = boxFrame(this.pts.al, this.pts.am, this.pts.top, eye);
    this.frame = f; this.step = 'idle';
    const c = S.settings.box.cal;
    c.has = true; c.al = [...this.pts.al]; c.am = [...this.pts.am]; c.top = [...this.pts.top]; c.nFront = [...f.holes.al.n];
    c.date = new Date().toISOString().slice(0, 16); c.method = this.method;
    this.newAnchor(); S.changed(); S.save();   // save now: a new calibration must not be lost if the browser closes
    this.msg = `Box calibrated and saved (${this.method} method)${note}.`;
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
    const cur = this.cur[name], lock = this.lock[name];
    cur.id = null; cur.f = null; cur.L = 0;
    if (!mount.visible || this.c.frozen(role)) { lock.reset(); return; }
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
    this._overlay();
  }

  // ---------- passthrough overlay: rings on the holes, virtual rod lines, outline of the walls ----------
  _overlay() {
    const show = !!S.settings.box.overlay && !!this.frame;
    this.group.visible = show;
    if (!show) return;
    const f = this.frame, key = JSON.stringify([f.origin, f.holes.al.n, f.holes.am.p, f.holes.top.p]);
    if (key !== this.built) this._build(f, key);
    const kp = this.kneeT();
    this.kneeMarks.visible = !!kp;
    if (kp) { this.kneeMarks.children[0].position.fromArray(kp.portals.al); this.kneeMarks.children[1].position.fromArray(kp.portals.am); }
    for (const id of HOLE_IDS) this.rings[id].material.color.setHex(this.cur.scope.id === id ? COL.scope : this.cur.probe.id === id ? COL.probe : 0x6bff6b);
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
    for (const id of HOLE_IDS) {
      const h = f.holes[id];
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
    const c = this.cur[name];
    return `${name === 'scope' ? 'Scope' : 'Probe'}: ${this.on && this.frame ? depthText(c.id, c.f) : 'box mode off or not calibrated'}`;
  }
  view() {
    const c = this.saved, f = this.frame;
    const title = this.step === 'idle' ? (f ? 'Box calibrated' : 'Box not calibrated') :
      this.step === 'retouch' ? `Re-touch ${HOLE_NAMES[this.retouchId]}` : `Calibrating: touch ${HOLE_NAMES[this.step]}`;
    const results = S.settings.box.results.slice(-3).map(r => `${HOLE_NAMES[r.hole]} ${r.mm} mm ${r.pass ? 'ok' : 'FAIL'}`).join(' · ');
    return { title, msg: this.msg, dist: distText(f), saved: c.has ? `Saved: ${c.date.replace('T', ' ')}${c.method ? ' · ' + c.method : ''} · ${this.anchorText()}` : 'No saved calibration', results: results ? `Last hole check: ${results}` : '', warn: !!(f && f.warn), knee: this.kneeText(), kneeWarn: !!(this.kneeT() && this.kneeT().warn) };
  }
}


// Probe phase 6: triangulation metrics + timed triangulation drill (Probe tab -> "Triangulation…", page 'probeTri').
// Each frame in MR (after the scope picture and the contact check):
//  - LIVE: is the drawn probe tip in the scope picture? (inside the round picture, 1–60 mm from the lens, line of sight
//    clear of bone / menisci and of soft tissue (synovium, fat pad) where it is not pushed aside, lens not in soft
//    tissue), how far from the lens, how far off the centre, where (clock),
//    and the angle between the scope and the probe shafts (triangulation angle).
//  - SESSION: % of the time the tip was in the picture, time to find it (from the start or after a loss), losses
//    (found, then out > 0.5 s), probe tip path while NOT seen ("blind" path), touches of bone / cartilage / meniscus
//    while not seen ("blind touches"). Counted only while both instruments are tracked and in the joint.
//  - DRILL: 5 targets on the atlas knee (js/trimath.js DRILL); each: see it, bring the probe tip into view, touch it
//    (tip within reachMM, seen). Scope-hand trigger = start, A = skip. Results -> settings.tri.results (last 50).
// Maths: js/trimath.js (plain). Code in metres; the user sees mm, degrees and seconds.
import * as THREE from 'three';
import { settings, changed } from './settings.js';
import { SCOPE_LAYER } from './scope.js';
import { TRI, DRILL, DRILL_SEE, inPicture, arrowOf, lineClear, segDist, axisAngle, TriStats, TriDrill, clock } from './trimath.js';

export { DRILL };
export const REACH_STEPS = [2, 3, 4, 5];   // "Reach" button (mm)
const KEEP = 50;
const _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _ray = new THREE.Ray();

export class Triangulation {
  /**
   * @param ctx { parts, scope, probe, rod, contact (js/contact.js: live tip gap), probeOK() (seen, not frozen, ON),
   *   scopeOK() (tracked, not frozen), toScan() -> Matrix4 room->scan | null, haptic(role, k, ms) }
   */
  constructor(ctx) {
    Object.assign(this, ctx);
    this.stats = new TriStats();       // whole session (until "Reset counts")
    this.drill = new TriDrill(DRILL.length);
    this.live = null;                  // this frame: { why, active, inView, mm, deg, clock, angleDeg } (why '' = counted)
    this.target = null;                // drill: this frame's target check { seen, why, mm, deg, clock, tipMM }
    this.last = null;                  // last saved drill result
    this.flash = ''; this.flashT = 0;   // short monitor message until this time (s)
    this.marker = new THREE.Mesh(new THREE.SphereGeometry(0.0012, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.8 }));
    this.marker.layers.set(SCOPE_LAYER);   // seen only through the scope
    this.marker.visible = false;
    this.parts.group.add(this.marker);     // scan frame
  }

  /** Why nothing can be measured now ('' = it can). */
  notReady() {
    if (!this.parts.atlasOn() || !this.parts.sdf) return 'Needs the ATLAS view (Parts tab: Scope view ATLAS).';
    if (!this.toScan()) return 'Register the knee first (tab Register).';
    if (!settings.scope.on) return 'Scope view is OFF (Scope tab).';
    return '';
  }

  /** Drill target i (scan frame, metres), moved with the meniscus trace warp. */
  point(i) {
    const q = DRILL[i], p = q.p.map(x => x / 1000);
    return this.parts.followPoint(p, q.follows);   // meniscus warp, or (box knee positions) the femur
  }

  /** Scan point -> where it is in the scope picture (+ is the line to it clear of bone / menisci and soft tissue?). */
  look(pScan, o) {
    const sc = this.scope;
    _v.fromArray(pScan).applyMatrix4(_m.copy(sc.toScan).invert());          // scan -> room
    _v.applyMatrix4(_m.copy(sc.camera.matrixWorld).invert());               // room -> camera
    const r = inPicture(_v.toArray(), settings.scope.fovDeg / 2, o);
    if (!r.why && !lineClear(sc.stopDist, sc.lensScan, pScan)) r.why = 'blocked';
    if (!r.why && this.softHides(sc.lensScan, pScan)) r.why = 'tissue';
    return r;
  }

  /** Soft tissue (synovium + fat pad, medial plica, lig. mucosum, fronds: the js/soft.js meshes as built) between the
   *  lens and p? A ray against each shown mesh (BVH, built on first use); a hit does not count where the scope (pushMM
   *  around the lens) or the drawn probe (2 mm around its hook leg and shaft) pushes the tissue away. */
  softHides(lens, p) {
    const soft = this.parts.soft;
    if (!soft || !soft.meshes || !settings.soft.on || (soft.group && !soft.group.visible)) return false;
    const pushR = settings.soft.pushMM / 1000, pr = this.probePts;
    const d = [p[0] - lens[0], p[1] - lens[1], p[2] - lens[2]], L = Math.hypot(...d), far = L - TRI.softSkipMM / 1000;
    if (far <= 0) return false;
    _ray.origin.fromArray(lens); _ray.direction.set(d[0] / L, d[1] / L, d[2] / L);
    for (const mesh of Object.values(soft.meshes)) {
      if (!mesh.visible) continue;
      const g = mesh.geometry;
      if (!g.boundsTree) { if (!g.computeBoundsTree) continue; g.computeBoundsTree({ indirect: true }); }   // indirect: the index is not reordered
      for (const h of g.boundsTree.raycast(_ray, THREE.DoubleSide, 0, far)) {
        const q = h.point.toArray();
        if (h.distance < pushR) continue;   // pushed off the lens
        if (pr && (segDist(q, pr.tip, pr.corner) < 0.002 || segDist(q, pr.corner, pr.base) < 0.002)) continue;   // off the probe
        return true;
      }
    }
    return false;
  }

  reset() { this.stats.reset(); }

  /** Build the soft tissue BVHs now (after the parts are loaded), so the first frame in MR does not stall. */
  prepare() {
    const soft = this.parts.soft;
    if (soft && soft.meshes) for (const m of Object.values(soft.meshes)) if (!m.geometry.boundsTree && m.geometry.computeBoundsTree) m.geometry.computeBoundsTree({ indirect: true });
  }

  /** Scope-hand trigger on the page: start (or restart) the drill. */
  start() {
    if (this.notReady()) return;
    this.drill.start(performance.now() / 1000);
    this.scuff0 = this.contact.total();
    this.flash = ''; this.haptic('right', 0.6, 60);
  }
  /** A on the page: skip the current target. */
  skip() { this.drill.skip(performance.now() / 1000); this.afterStep(); }
  /** Stop button. */
  stop() { this.drill.stop(performance.now() / 1000); this.afterStep(); }

  /** Save the result once, when the drill has just finished. */
  afterStep() { if (this.drill.state === 'done' && this.savedT0 !== this.drill.t0) this.save(); }

  save() {
    this.savedT0 = this.drill.t0;
    const r = this.drill.result({ scuffs: this.contact.total() - (this.scuff0 || 0), reachMM: settings.tri.reachMM });
    const R = settings.tri.results;
    R.push(r);
    if (R.length > KEEP) R.splice(0, R.length - KEEP);
    this.last = r;
    changed();
    this.haptic('right', 1, 200);
  }

  /** Every frame in MR, after scope.render (camera of this frame) and contact.update (tip gap of this frame). */
  update() {
    const t = performance.now() / 1000, sc = this.scope, o = settings.tri;
    if (t > this.flashT) this.flash = '';
    let why = this.notReady();
    if (!why && !this.scopeOK()) why = 'Scope not tracked.';
    else if (!why && !this.probeOK()) why = 'Probe not seen (or frozen / OFF).';
    else if (!why && !settings.probe.inScope) why = 'The hook is not drawn in the scope ("In scope" OFF, Contact page).';
    else if (!why && (!sc.lensScan || sc.outside)) why = 'Scope not in the joint.';
    let L = { why, active: false, inView: false };
    this.probePts = null;
    let tipScan = null;
    if (!why) {
      tipScan = this.probe.tipWorld(_w).applyMatrix4(sc.toScan).toArray();
      this.probePts = sc.probeScan();   // the probe pushes soft tissue (js/soft.js): not in the way there
      if (sc.hardDist(...tipScan) * 1000 > TRI.jointMM) L.why = 'Probe tip not in the joint.';
      else {
        const r = this.look(tipScan);
        const redOut = sc.tissue && sc.tissue.amount > 0.5;
        const angleDeg = axisAngle(this.rod.dirWorld(_v).toArray(), this.probe.dirWorld(_w).toArray());
        L = { why: '', active: true, inView: !r.why && !redOut, pic: redOut ? 'red-out' : r.why, mm: r.mm, deg: r.deg, clock: r.clock, angleDeg };
      }
    }
    this.live = L;
    const cl = this.contact.live, gapMM = cl && cl.tip ? cl.tip.gapMM : null;
    const f = { t, active: L.active, inView: L.inView, tip: tipScan, angleDeg: L.angleDeg, gapMM, touchMM: settings.contact.touchMM };
    for (const e of this.stats.update(f)) if (e === 'blindTouch') { this.flash = 'Probe touched, not seen'; this.flashT = t + 1.5; }
    // drill
    const D = this.drill, run = D.state === 'run';
    this.marker.visible = run && o.marker;
    this.target = null;
    if (!run) return;
    const p = this.point(D.i);
    this.marker.position.fromArray(p);
    this.marker.material.color.setHex(D.step === 'touch' ? 0x3fe07a : 0xffd23f);
    let seen = false, tipMM = null;
    if (sc.lensScan && !sc.outside && !(sc.tissue && sc.tissue.amount > 0.5)) {
      const r = this.look(p, DRILL_SEE);
      seen = !r.why;
      this.target = { ...r, seen };
    } else this.target = { why: 'no scope', seen: false };
    if (tipScan) tipMM = Math.hypot(tipScan[0] - p[0], tipScan[1] - p[1], tipScan[2] - p[2]) * 1000;
    this.target.tipMM = tipMM;
    const ev = D.update({ ...f, targetSeen: seen, tipInView: L.inView, tipToTargetMM: tipMM, reachMM: o.reachMM });
    for (const e of ev) {
      if (e === 'seen') this.haptic('right', 0.4, 40);
      if (e === 'probe') this.haptic('left', 0.4, 40);
      if (e === 'touched') { this.haptic('left', 0.8, 80); this.flash = `✓ ${DRILL[D.i - 1].short}`; this.flashT = t + 1.5; }
    }
    this.afterStep();
  }

  // ---------- text ----------
  /** Live line for the panel: { text, color }. */
  liveText() {
    const L = this.live;
    if (!L) return { text: '—', color: '#9fe0ff' };
    if (L.why) return { text: L.why, color: '#ffc04d' };
    if (L.inView) return { text: `Tip IN VIEW · ${L.mm.toFixed(0)} mm from lens · ${L.deg.toFixed(0)}° off centre`, color: '#3fe07a' };
    const w = { behind: `${arrowOf(L.clock)} beside / behind the lens`, edge: `${arrowOf(L.clock)} ${L.clock} o'clock, ${L.deg.toFixed(0)}° off centre`, far: `too far (${L.mm.toFixed(0)} mm)`,
      close: 'at the lens', blocked: `${arrowOf(L.clock)} behind bone / meniscus`, tissue: `${arrowOf(L.clock)} behind soft tissue`, 'red-out': 'lens in soft tissue' }[L.pic] || '';
    return { text: `Tip NOT in view: ${w}`, color: '#ff9b6b' };
  }

  /** Session numbers for the panel. */
  sessionLines() {
    const s = this.stats.summary(), f1 = x => (x === null ? '—' : x.toFixed(1));
    if (!s.activeS) return ['No probe work counted yet (both instruments in the joint).'];
    return [
      `In view ${s.viewPct.toFixed(0)} % of ${clock(s.activeS)} · losses ${s.losses}`,
      `Find time: last ${f1(s.findLastS)} s · mean ${f1(s.findMeanS)} s (${s.finds}×)`,
      `Not seen: tip path ${s.blindMM.toFixed(0)} mm · touches ${s.blindTouches} of ${s.touches}`,
      `Scope–probe angle ${s.angleDeg === null ? '—' : `${s.angleDeg.toFixed(0)}°`} (mean while seen)`,
    ];
  }

  /** Drill step text. */
  stepText() {
    const D = this.drill, T = this.target;
    if (D.state !== 'run') return '';
    if (D.step === 'see') {
      if (!T || T.why === 'no scope') return '1 Find the target with the scope';
      return T.seen ? '1 Target seen… hold' : `1 Find the target ${['edge', 'blocked', 'tissue'].includes(T.why) ? `${arrowOf(T.clock)} ` : ''}(${{ edge: 'off picture', far: 'too far', close: 'too close', behind: 'behind', blocked: 'blocked', tissue: 'behind tissue' }[T.why] || ''})`;
    }
    if (D.step === 'probe') return this.live && this.live.inView ? '2 Probe tip seen… hold' : '2 Bring the probe tip into view';
    return `3 Touch it: tip ${T && T.tipMM !== null ? `${T.tipMM.toFixed(0)} mm` : '—'} away`;
  }

  /** Lines for the OR monitor (bottom left) while the drill runs, or the probe hint. */
  monitorLines() {
    const D = this.drill, fl = this.flash ? [this.flash] : [];
    if (D.state === 'run') return [...fl, `Tri ${D.i + 1}/${DRILL.length} ${DRILL[D.i].short}`, `${clock(D.elapsed(performance.now() / 1000))} · losses ${D.stats.losses}`, this.stepText()];
    if (D.state === 'done' && this.last && performance.now() / 1000 - (D.t0 + D.tEnd) < 8)
      return [`Drill done ${clock(this.last.timeS)}`, `Find ${this.last.triMeanS ?? '—'} s · losses ${this.last.losses}`];
    const L = this.live;
    if (settings.tri.hint && L && L.active && !L.inView && L.pic !== 'red-out') return [...fl, `Probe ${arrowOf(L.clock)} ${L.deg.toFixed(0)}°`];
    return fl;
  }

  /** Row text for drill target k. */
  row(k) {
    const D = this.drill, r = D.rows[k], now = D.state === 'run' && k === D.i;
    const f = x => (x === undefined ? '…' : x.toFixed(1));
    return { text: `${k + 1}  ${DRILL[k].name}`, now,
      right: !r ? (now ? ['see', 'probe', 'touch'][['see', 'probe', 'touch'].indexOf(D.step)] + '…' : '') : r.skipped ? 'skipped' : `${f(r.seeS)} · ${f(r.triS)} · ${f(r.touchS)} s`,
      color: !r ? '#c8d8dc' : r.skipped ? '#ff9a7a' : r.touchS !== undefined ? '#9fe0b0' : '#ffd27f' };
  }

  /** Drill result lines for the panel. */
  resultText() {
    const R = settings.tri.results, best = R.filter(r => !r.skipped).reduce((b, r) => (!b || r.timeS < b.timeS ? r : b), null);
    const res = r => `${clock(r.timeS)}, find ${r.triMeanS ?? '—'} s, in view ${r.viewPct ?? '—'} %, losses ${r.losses}, not seen ${r.blindMM} mm${r.skipped ? `, skipped ${r.skipped}` : ''}`;
    const out = [];
    if (this.drill.state === 'run') out.push(`Running ${clock(this.drill.elapsed(performance.now() / 1000))} · ${this.stepText()}`);
    else if (R.length) out.push(`Last: ${res(R[R.length - 1])}`);
    if (best) out.push(`Best (all 5): ${clock(best.timeS)}`);
    return out.join('\n');
  }

  /** Download all drill results as a JSON file. */
  exportResults() {
    const blob = new Blob([JSON.stringify({ kind: 'knee-triangulation-results', targets: DRILL.map(d => d.name), results: settings.tri.results }, null, 2)],
      { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `knee-triangulation-results-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}

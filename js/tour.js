// REALISM PLAN Phase 6: timed diagnostic tour of 9 stops reachable at 90° flexion (panel tab "Tour").
// - Each stop is one (or two) target points on the ATLAS knee, scan frame, found offline from the atlas geometry
//   (cartilage / ligament / meniscus surface; every one checked to be visible through a straight scope from the front).
//   Meniscus points follow the meniscus trace warp, the patella point follows the patella sliders.
// - A point is SEEN when it stays in the centre of the scope picture (within coneDeg of the view direction) at
//   minMM–maxMM from the lens, with a clear line of sight (no bone / meniscus in between, lens not in soft tissue),
//   for holdS seconds (short drops under 0.25 s are forgiven).
// - Scores: total time, real tip path length (mm), bone hits (the real tip touches bone or cartilage: within 0.5 mm;
//   counted again only after it was 1.5 mm away), stops skipped. Results are saved with the date (settings.tour.results).
// Code in metres; the user sees mm, degrees and seconds.
import * as THREE from 'three';
import { settings, changed } from './settings.js';
import { SCOPE_LAYER } from './scope.js';

import { STOPS, viewCheck, HitCounter, clock } from './tourmath.js';

export { STOPS };
const GRACE_S = 0.25;            // a centred view lost for less than this does not restart the hold
const JUMP_M = 0.03;             // tip moves more than 30 mm in one frame = tracking jump, not counted in the path
const KEEP = 50;                 // results kept
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = a => Math.hypot(a[0], a[1], a[2]);

// ---------- the tour ----------
export class Tour {
  /** @param o { parts, scope, haptic(k, ms), scuffs() -> cartilage scuffs so far (probe phase 4, js/contact.js) } */
  constructor({ parts, scope, haptic, scuffs }) {
    this.parts = parts; this.scope = scope; this.haptic = haptic || (() => {});
    this.scuffs = scuffs || (() => 0); this.scuff0 = 0;
    this.state = 'idle';            // 'idle' | 'run' | 'done'
    this.i = 0; this.j = 0;         // current stop, current point in it
    this.held = 0; this.lost = 0;
    this.check = null;              // last viewCheck of the current point (or { why: 'no scope' })
    this.stopT = [];                // seconds from the start when each stop was seen, -1 = skipped
    this.hits = new HitCounter();
    this.pathM = 0; this.lastTip = null;
    this.t0 = 0; this.tEnd = 0;
    this.flash = ''; this.flashT = 0;   // short message on the monitor after a stop is seen
    this.marker = new THREE.Mesh(new THREE.SphereGeometry(0.0012, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0x3fe07a, transparent: true, opacity: 0.75 }));
    this.marker.layers.set(SCOPE_LAYER);
    this.marker.visible = false;
    parts.group.add(this.marker);   // scan frame
  }

  /** Target point (scan frame, metres) of stop i point j, moved like its part. */
  point(i = this.i, j = this.j) {
    const q = STOPS[i].pts[j], p = q.p.map(x => x / 1000), P = this.parts;
    if (q.follows === 'patella') {
      const m = P.atlasMeshes.patella;
      return m ? new THREE.Vector3(...p).applyMatrix4(m.matrix).toArray() : p;
    }
    if (q.follows && P.menWarp[q.follows]) return P.menWarp[q.follows].apply(p);
    return p;
  }

  elapsed() { return this.state === 'run' ? (performance.now() - this.t0) / 1000 : this.state === 'done' ? this.tEnd : 0; }
  ready() { return !!(this.parts.sdf && this.parts.atlasOn()); }

  start() {
    if (!this.ready()) return;
    Object.assign(this, { state: 'run', i: 0, j: 0, held: 0, lost: 0, stopT: [], pathM: 0, lastTip: null, t0: performance.now(), flash: '' });
    this.hits = new HitCounter();
    this.scuff0 = this.scuffs();
    this.haptic(0.6, 60);
  }

  /** Right trigger on the Tour tab: start (or restart). */
  trigger() { this.start(); }

  /** A on the Tour tab: skip the current stop. */
  skip() {
    if (this.state !== 'run') return;
    this.stopT[this.i] = -1;
    this.nextStop();
  }

  /** Stop button: end now (the stops not seen count as missed). */
  stop() {
    if (this.state !== 'run') return;
    for (let k = this.i; k < STOPS.length; k++) this.stopT[k] = -1;
    this.finish();
  }

  nextStop() {
    this.i++; this.j = 0; this.held = 0; this.lost = 0;
    if (this.i >= STOPS.length) this.finish();
  }

  finish() {
    this.tEnd = (performance.now() - this.t0) / 1000;
    this.state = 'done';
    const seen = this.stopT.filter(t => t >= 0).length;
    const r = { date: new Date().toISOString().slice(0, 16).replace('T', ' '), timeS: +this.tEnd.toFixed(1),
      pathMM: Math.round(this.pathM * 1000), hits: this.hits.n, scuffs: this.scuffs() - this.scuff0, seen, missed: STOPS.length - seen,
      stopsS: this.stopT.map(t => +t.toFixed(1)) };
    const R = settings.tour.results;
    R.push(r);
    if (R.length > KEEP) R.splice(0, R.length - KEEP);
    this.last = r;
    changed();
    this.haptic(1, 200);
  }

  /** Each frame in MR, after scope.render (uses the lens + view of this frame). */
  update(dt) {
    const sc = this.scope, o = settings.tour, run = this.state === 'run';
    this.marker.visible = run && o.marker;
    if (!run) return;
    if (this.marker.visible) this.marker.position.fromArray(this.point());
    // scores: path of the real tip, bone hits
    const tip = sc.tipScan;
    if (tip) {
      if (this.lastTip) { const d = len(sub(tip, this.lastTip)); if (d < JUMP_M) this.pathM += d; }
      this.lastTip = tip.slice();
      if (this.hits.update(sc.hardTipMM)) this.flash = 'Bone hit!';
    } else this.lastTip = null;
    // is the current point in the centre of the view?
    if (!sc.lensScan) { this.check = { ok: false, why: 'no scope' }; }
    else {
      const v = sc.viewDirWorld(new THREE.Vector3()).transformDirection(sc.toScan).toArray();
      this.check = viewCheck(sc.lensScan, v, this.point(), o, sc.stopDist);
      if (this.check.ok && sc.tissue && sc.tissue.amount > 0.5) this.check = { ...this.check, ok: false, why: 'in tissue' };
      if (this.check.ok && sc.outside) this.check = { ...this.check, ok: false, why: 'outside' };
    }
    if (this.check.ok) { this.held += dt; this.lost = 0; }
    else if ((this.lost += dt) > GRACE_S) this.held = 0;
    if (this.held >= o.holdS) {
      this.haptic(0.8, 80);
      const s = STOPS[this.i];
      if (this.j + 1 < s.pts.length) { this.flash = `✓ ${s.pts[this.j].label}`; this.j++; this.held = 0; this.lost = 0; }
      else { this.flash = `✓ ${s.short}`; this.stopT[this.i] = this.elapsed(); this.nextStop(); }
      this.flashT = performance.now();
    }
  }

  // ---------- texts ----------
  whyText() {
    const c = this.check;
    if (!c) return '';
    if (c.ok) return `Hold… ${Math.min(this.held, settings.tour.holdS).toFixed(1)} / ${settings.tour.holdS.toFixed(1)} s`;
    return { far: `Too far (${c.mm.toFixed(0)} mm)`, close: `Too close (${c.mm.toFixed(0)} mm)`, 'off centre': `Not centred (${c.deg.toFixed(0)}°)`,
      blocked: 'View blocked', 'in tissue': 'Lens in soft tissue', outside: 'Outside the joint', 'no scope': 'Scope not in the knee' }[c.why] || '';
  }

  /** Lines for the OR monitor (bottom left). */
  monitorLines() {
    const fl = this.flash && performance.now() - this.flashT < 1500 ? [this.flash] : [];
    if (this.state === 'done') return [`Tour done ${clock(this.tEnd)}`, `Hits ${this.hits.n} · missed ${this.last.missed}`];
    if (this.state !== 'run') return [];
    const s = STOPS[this.i], pt = s.pts.length > 1 ? ` ${s.pts[this.j].tag}` : '';   // short: the lines must stay left of the round picture
    return [...fl, `${this.i + 1}/${STOPS.length} ${s.short}${pt}`, `${clock(this.elapsed())} · hits ${this.hits.n}`, this.whyText()];
  }

  /** Text for the panel. */
  view() {
    const R = settings.tour.results, best = R.filter(r => !r.missed).reduce((b, r) => (!b || r.timeS < b.timeS ? r : b), null);
    const res = r => `${clock(r.timeS)}, path ${r.pathMM} mm, bone hits ${r.hits}${r.scuffs ? `, scuffs ${r.scuffs}` : ''}, missed ${r.missed} (${r.date})`;
    const lines = [];
    if (this.state === 'done' && this.last) lines.push(`Done: ${res(this.last)}`);
    else if (R.length) lines.push(`Last: ${res(R[R.length - 1])}`);
    if (best) lines.push(`Best (all 9): ${clock(best.timeS)}, ${best.hits} hits`);
    let live;
    if (!this.ready()) live = 'Needs the ATLAS scope view + stop rule (Parts tab).';
    else if (this.state === 'run') {
      const s = STOPS[this.i];
      live = `${this.i + 1}/${STOPS.length} ${s.short}${s.pts.length > 1 ? ` ${s.pts[this.j].tag}` : ''} · ${this.whyText()}`;
    } else live = this.state === 'done' ? 'Finished. Right trigger = start again.' : 'Right trigger = start the timer.';
    return { live, liveColor: this.check && this.check.ok ? '#9fe0b0' : '#ffd27f', result: lines.join('\n'),
      stats: this.state === 'idle' ? '' : `Time ${clock(this.elapsed())} · path ${Math.round(this.pathM * 1000)} mm · bone hits ${this.hits.n} · scuffs ${this.scuffs() - this.scuff0}` };
  }

  /** Row text for stop k. */
  row(k) {
    const t = this.stopT[k];
    return { text: `${k + 1}  ${STOPS[k].name}`, right: t === undefined ? '' : t < 0 ? 'missed' : clock(t),
      color: t === undefined ? '#c8d8dc' : t < 0 ? '#ff9a7a' : '#9fe0b0', now: this.state === 'run' && k === this.i };
  }

  /** Download all results as a JSON file. */
  exportResults() {
    const blob = new Blob([JSON.stringify({ kind: 'knee-tour-results', stops: STOPS.map(s => s.name), results: settings.tour.results }, null, 2)],
      { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `knee-tour-results-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}

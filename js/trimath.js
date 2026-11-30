// Probe phase 6: triangulation metrics (plain JS, no three.js; shared with tests/tri.test.mjs).
// Triangulation = bringing the probe tip into the scope picture and onto a target, without seeing the probe from outside.
// Measured like the VR / box trainers in the literature (time to bring the instrument into view, visualisation losses,
// instrument movement while not seen, efficiency of motion): see PROGRESS.md "Probe phase 6" for the sources.
// Metres and seconds in code; the user sees mm, degrees and seconds.

export const TRI = {
  edgeDeg: 2,       // the tip is "in the picture" when it is at least this far inside the edge of the round picture
  minMM: 1,         // ...and this far from the lens (closer: the lens cannot focus / the tip is at the glass)
  maxMM: 60,        // ...and not farther than this (saline haze: too dim to see)
  skipMM: 1.5,      // line of sight: the last 1.5 mm before the tip are not checked (the tip may lie on a surface)
  softSkipMM: 2,    // soft tissue: the last 2 mm before the tip are not checked (the probe pushes it off its own tip)
  holdS: 0.3,       // "found" = in view this long without a break
  lossS: 0.5,       // after being found: out of view longer than this = one visualisation LOSS
  jointMM: 25,      // the probe tip counts only when it is within this of the bone (in the joint, not outside the knee)
  jumpM: 0.03,      // a tip move > 30 mm in one frame = tracking jump, not counted in a path
  rearmMM: 1,       // a touch ends when the tip is this much above the touch distance (same as js/contactmath.js)
  maxDtS: 0.25,     // longer frame gaps count as this (a paused tab must not add minutes)
};

// Drill targets: 5 spots on the ATLAS knee a probe can reach at 90° flexion (scan frame mm, from the probe landmark
// check spots and the tour stops). follows = what moves the point (meniscus trace warp) or nothing.
export const DRILL = [
  { name: 'Trochlear groove', short: 'Trochlea', p: [-1.1, -7.3, -6.9] },
  { name: 'Medial femoral condyle (front)', short: 'Med. condyle', p: [18.2, -33.2, 14.1] },
  { name: 'Medial meniscus, anterior horn', short: 'MM ant. horn', p: [9.7, -44.5, 29.4], follows: 'medial_meniscus' },
  { name: 'Lateral wall of the notch', short: 'Notch wall', p: [-9.4, -28.0, 6.3] },
  { name: 'Lateral meniscus body', short: 'LM body', p: [-32.5, -46.8, 14.8], follows: 'lateral_meniscus' },
];
export const DRILL_SEE = { minMM: 3, maxMM: 40 };   // a target is "seen" in the picture at this distance from the lens

const D2R = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = a => Math.hypot(a[0], a[1], a[2]);

/**
 * Where is point q in the scope picture? q = point in the scope CAMERA frame (x right, y up, looking along −z), metres.
 * halfDeg = half the field of view (the round picture). Returns { mm, deg (from the view centre), clock (1–12, where
 * in the picture: 12 = top), why: '' (in the picture) | 'behind' | 'edge' (outside the round picture) | 'far' | 'close' }.
 * (The caller adds 'blocked' = bone / meniscus in the way, 'tissue' = soft tissue in the way.)
 */
export function inPicture(q, halfDeg, o = {}) {
  const minMM = o.minMM ?? TRI.minMM, maxMM = o.maxMM ?? TRI.maxMM;
  const mm = len(q) * 1000, deg = Math.atan2(Math.hypot(q[0], q[1]), -q[2]) / D2R;
  const clock = ((Math.round(Math.atan2(q[0], q[1]) / (30 * D2R)) + 12) % 12) || 12;
  let why = '';
  if (q[2] >= 0) why = 'behind';
  else if (deg > halfDeg - TRI.edgeDeg) why = 'edge';
  else if (mm > maxMM) why = 'far';
  else if (mm < minMM) why = 'close';
  return { mm, deg, clock, why };
}

/** Arrow for a clock hour (where to look / where the probe is): 12 ↑, 3 →, 6 ↓, 9 ←. */
export function arrowOf(clock) { return ['↑', '↗', '↗', '→', '↘', '↘', '↓', '↙', '↙', '←', '↖', '↖'][clock % 12]; }

/** Is the straight line a -> b clear? f(x,y,z) = distance (m) to what blocks the view. The last skipM before b is not checked. */
export function lineClear(f, a, b, skipM = TRI.skipMM / 1000) {
  const d = sub(b, a), L = len(d);
  if (L <= skipM) return true;
  let s = 0;
  for (let i = 0; i < 400 && s < L - skipM; i++) {
    const t = s / L, g = f(a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t);
    if (g < 0.0002) return false;
    s += Math.max(g * 0.9, 0.0003);   // sphere tracing (f changes at most 1 m per m)
  }
  return true;
}

/** Distance (m) from point p to the segment a–b. */
export function segDist(p, a, b) {
  const d = sub(b, a), w = sub(p, a), L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const t = L2 > 0 ? Math.max(0, Math.min(1, (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / L2)) : 0;
  return len([w[0] - d[0] * t, w[1] - d[1] * t, w[2] - d[2] * t]);
}

/** Angle (degrees) between two instrument directions (unit vectors towards their tips): the triangulation angle. */
export function axisAngle(a, b) {
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / ((len(a) * len(b)) || 1);
  return Math.acos(Math.max(-1, Math.min(1, c))) / D2R;
}

/**
 * Session metrics of the probe tip in the scope picture (one per drill, one for the whole session).
 * update(f) once a frame with f = { t (s, real clock), active (both instruments tracked, scope in the joint, probe tip in
 * the joint), inView (bool), tip ([x,y,z] scan frame m) | null, angleDeg, gapMM (tip to the nearest hard surface) | null,
 * touchMM }. A frame that is not active pauses everything (the clock does not run).
 */
export class TriStats {
  constructor() { this.reset(); }

  reset() {
    Object.assign(this, {
      activeS: 0, viewS: 0,             // time counted / time the tip was in the picture
      state: 'off',                     // 'off' (not active) | 'search' | 'seen' | 'gone' (out < lossS)
      heldS: 0, outS: 0, searchS: 0,    // in view without a break; out of view since; searching since
      finds: [],                        // find times (s): from the start (or from going out of view, for a loss) until the
                                        // tip came into view and then stayed in view holdS
      losses: 0,                        // found, then out of view > lossS
      blindM: 0, pathM: 0,              // probe tip path while NOT in the picture / in total
      touches: 0, blindTouches: 0,      // tip touches (gap < touchMM), and those while not in the picture
      armed: true, angleSum: 0, angleN: 0,
      lastT: null, lastTip: null,
    });
  }

  /** One frame. Returns the events of this frame: [] or ['found' | 'lost' | 'blindTouch'] */
  update(f) {
    const ev = [], dt = this.lastT === null ? 0 : Math.min(Math.max(f.t - this.lastT, 0), TRI.maxDtS);
    this.lastT = f.t;
    if (!f.active) { this.state = 'off'; this.lastTip = null; this.heldS = 0; this.armed = true; return ev; }
    if (this.state === 'off') { this.state = 'search'; this.searchS = 0; this.heldS = 0; }
    this.activeS += dt;
    // path (jumps ignored); "blind" = while the tip is not in the picture
    if (f.tip && this.lastTip) {
      const d = len(sub(f.tip, this.lastTip));
      if (d < TRI.jumpM) { this.pathM += d; if (!f.inView) this.blindM += d; }
    }
    this.lastTip = f.tip ? f.tip.slice() : null;
    if (f.inView) {
      this.viewS += dt; this.heldS += dt; this.outS = 0;
      if (Number.isFinite(f.angleDeg)) { this.angleSum += f.angleDeg; this.angleN++; }
      if (this.state === 'gone') this.state = 'seen';   // a short drop: not a loss
      else if (this.state === 'search') {
        this.searchS += dt;
        if (this.heldS >= TRI.holdS - 1e-9) { this.finds.push(Math.max(0, this.searchS - this.heldS)); this.state = 'seen'; ev.push('found'); }
      }
    } else {
      this.heldS = 0;
      if (this.state === 'seen') { this.state = 'gone'; this.outS = 0; }
      if (this.state === 'gone') {
        this.outS += dt;
        if (this.outS > TRI.lossS) { this.losses++; this.state = 'search'; this.searchS = this.outS; ev.push('lost'); }
      } else this.searchS += dt;
    }
    // touches (hysteresis like js/contactmath.js); a touch while the tip is not seen = blind touch
    if (f.gapMM !== null && f.gapMM !== undefined && Number.isFinite(f.gapMM)) {
      if (this.armed && f.gapMM < f.touchMM) {
        this.armed = false; this.touches++;
        if (!f.inView) { this.blindTouches++; ev.push('blindTouch'); }
      } else if (f.gapMM > f.touchMM + TRI.rearmMM) this.armed = true;
    }
    return ev;
  }

  /** Numbers for the panel and the saved results. */
  summary() {
    const n = this.finds.length, mean = n ? this.finds.reduce((a, b) => a + b, 0) / n : null;
    return {
      activeS: this.activeS, viewPct: this.activeS > 0 ? 100 * this.viewS / this.activeS : null,
      finds: n, findMeanS: mean, findLastS: n ? this.finds[n - 1] : null,
      losses: this.losses, blindMM: this.blindM * 1000, pathMM: this.pathM * 1000,
      touches: this.touches, blindTouches: this.blindTouches,
      angleDeg: this.angleN ? this.angleSum / this.angleN : null,
    };
  }
}

/**
 * Timed triangulation drill: for each target in turn, 1 SEE it in the scope picture, 2 bring the probe tip INTO the
 * picture, 3 TOUCH the target with the probe tip (tip within reachMM, tip in the picture) for holdS. Times per step.
 * update(f) once a frame: f = { t, targetSeen (bool), tipInView (bool), tipToTargetMM | null, reachMM } plus the
 * TriStats fields (active, inView, tip, angleDeg, gapMM, touchMM) for the drill's own stats.
 */
export class TriDrill {
  constructor(n = DRILL.length) { this.n = n; this.state = 'idle'; this.stats = new TriStats(); this.rows = []; }

  start(t) {
    Object.assign(this, { state: 'run', i: 0, step: 'see', t0: t, stepT: t, held: 0, rows: [], tEnd: 0, lastT: t });
    this.stats.reset();
    this.mark = this.snap();
  }

  /** Stats numbers at the start of a target (per-target losses / blind path are differences). */
  snap() { return { losses: this.stats.losses, blindM: this.stats.blindM, blindTouches: this.stats.blindTouches }; }

  elapsed(t) { return this.state === 'run' ? t - this.t0 : this.state === 'done' ? this.tEnd : 0; }

  /** A = skip the current target. */
  skip(t) { if (this.state === 'run') { this.rows[this.i] = { skipped: true }; this.next(t); } }

  /** Stop button: the targets left count as skipped. */
  stop(t) {
    if (this.state !== 'run') return;
    for (let k = this.i; k < this.n; k++) this.rows[k] = { skipped: true };
    this.finish(t);
  }

  next(t) {
    this.i++; this.step = 'see'; this.stepT = t; this.held = 0; this.mark = this.snap();
    if (this.i >= this.n) this.finish(t);
  }

  finish(t) { this.state = 'done'; this.tEnd = t - this.t0; }

  /** One frame. Returns [] or ['seen' | 'probe' | 'touched' | 'done']. */
  update(f) {
    if (this.state !== 'run') return [];
    const ev = [], dt = Math.min(Math.max(f.t - this.lastT, 0), TRI.maxDtS);
    this.lastT = f.t;
    this.stats.update(f);
    const ok = this.step === 'see' ? f.targetSeen
      : this.step === 'probe' ? f.tipInView
      : f.tipInView && f.tipToTargetMM !== null && f.tipToTargetMM <= f.reachMM;
    this.held = ok ? this.held + dt : 0;
    if (this.held < TRI.holdS - 1e-9) return ev;
    const r = this.rows[this.i] || (this.rows[this.i] = {}), s = f.t - this.stepT;
    this.held = 0; this.stepT = f.t;
    if (this.step === 'see') { r.seeS = s; this.step = 'probe'; ev.push('seen'); }
    else if (this.step === 'probe') { r.triS = s; this.step = 'touch'; ev.push('probe'); }
    else {
      r.touchS = s;
      const m = this.mark, S = this.stats;
      r.losses = S.losses - m.losses; r.blindMM = (S.blindM - m.blindM) * 1000; r.blindTouches = S.blindTouches - m.blindTouches;
      ev.push('touched');
      this.next(f.t);
      if (this.state === 'done') ev.push('done');
    }
    return ev;
  }

  /** The result to save (after 'done'). */
  result(extra = {}) {
    const S = this.stats.summary(), done = this.rows.filter(r => r && !r.skipped), tri = done.map(r => r.triS);
    const r1 = x => (x === null || x === undefined ? null : +x.toFixed(1));
    return {
      date: new Date().toISOString().slice(0, 16).replace('T', ' '), timeS: r1(this.tEnd),
      done: done.length, skipped: this.n - done.length,
      triMeanS: tri.length ? r1(tri.reduce((a, b) => a + b, 0) / tri.length) : null,
      viewPct: S.viewPct === null ? null : Math.round(S.viewPct), losses: S.losses,
      blindMM: Math.round(S.blindMM), pathMM: Math.round(S.pathMM), blindTouches: S.blindTouches,
      angleDeg: S.angleDeg === null ? null : Math.round(S.angleDeg),
      targets: this.rows.map(r => (!r || r.skipped ? null : { seeS: r1(r.seeS), triS: r1(r.triS), touchS: r1(r.touchS), losses: r.losses, blindMM: Math.round(r.blindMM) })),
      ...extra,
    };
  }
}

/** m:ss from seconds. */
export const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Box mode maths (plain JS, no three.js, so Node tests can import it). Metres, room frame (y up).
// Points and directions are [x, y, z] arrays.
export const HOLE_IDS = ['al', 'am', 'top'];
export const HOLE_NAMES = { al: 'AL', am: 'AM', top: 'TOP' };
export const IN_RADIUS_M = 0.01;    // rod must pass this close to the hole point
export const PAST_WALL_M = 0.005;   // ... and its tip must be this far past the wall (enter)
export const LEAVE_DEPTH_M = 0.005; // instrument leaves the hole when depth < 0.5 cm
export const WARN_DIFF_M = 0.01;    // AL–AM and AL–TOP should be within 1 cm of each other

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 1e-9 ? mul(a, 1 / l) : [0, 0, 0]; };
export const dist = (a, b) => len(sub(a, b));

/**
 * Box frame from the three touched hole centres. origin = AL; x = AL->AM flattened to horizontal; y = up; z = x × y.
 * Inward directions (into the box): front holes = horizontal, perpendicular to x, pointing AWAY from `eye`
 * (the headset position when calibrating, so away from the user); TOP hole = down.
 */
export function boxFrame(al, am, top, eye = null) {
  let x = unit([am[0] - al[0], 0, am[2] - al[2]]);
  if (len(x) < 0.5) x = [1, 0, 0];                  // AL and AM straight above each other: should not happen
  const y = [0, 1, 0], z = cross(x, y);
  let n = z;                                        // horizontal and perpendicular to AL->AM
  if (eye && dot(n, sub(al, eye)) < 0) n = mul(n, -1);   // point away from the user
  const alAm = dist(al, am), alTop = dist(al, top);
  return {
    origin: [...al], x, y, z,
    holes: { al: { p: [...al], n }, am: { p: [...am], n }, top: { p: [...top], n: [0, -1, 0] } },
    alAmM: alAm, alTopM: alTop, diffM: Math.abs(alAm - alTop),
    warn: Math.abs(alAm - alTop) > WARN_DIFF_M,
  };
}

/** Text for the distances (cm, 1 decimal), with the 1 cm warning. */
export function distText(f) {
  if (!f) return 'Box not calibrated.';
  const cm = v => (v * 100).toFixed(1);
  return `AL–AM ${cm(f.alAmM)} cm · AL–TOP ${cm(f.alTopM)} cm` +
    (f.warn ? `\nWARNING: they differ by ${cm(f.diffM)} cm (more than 1 cm). Move the TOP hole or calibrate again.` : '\nDistances match (within 1 cm).');
}

/** Fulcrum: handle point H (rod axis at the controller), rod length L (handle to tip), hole point. */
export function fulcrum(H, L, hole) {
  const v = sub(hole, H), dh = len(v), d = unit(v);
  const depth = Math.max(0, L - dh);
  return { d, depth, distToHole: dh, tip: add(hole, mul(d, depth)) };
}

/** Closest distance from point P to the segment A–B (metres). */
export function segDist(P, A, B) {
  const ab = sub(B, A), l2 = dot(ab, ab);
  const t = l2 > 1e-12 ? Math.max(0, Math.min(1, dot(sub(P, A), ab) / l2)) : 0;
  return dist(P, add(A, mul(ab, t)));
}

/** Is the rod (segment H -> tip) "in" this hole? Within 1 cm of the hole point AND the tip is past the wall. */
export function inHole(H, tip, hole, n) {
  return segDist(hole, H, tip) <= IN_RADIUS_M && dot(sub(tip, hole), n) >= PAST_WALL_M && dot(sub(H, hole), n) < 0;
}

/**
 * Lock state for ONE instrument. Call step() every frame with the handle, rod direction and length.
 * `taken(id)` says whether another instrument holds that hole. Returns { id|null, fulcrum|null, changed }.
 */
export class HoleLock {
  constructor() { this.id = null; }
  reset() { this.id = null; }
  step(H, dir, L, frame, taken) {
    let changed = false;
    if (!frame) { changed = this.id !== null; this.id = null; return { id: null, f: null, changed }; }
    if (this.id) {                                   // inside: stay until the depth is below 0.5 cm
      const h = frame.holes[this.id], f = fulcrum(H, L, h.p);
      if (f.depth < LEAVE_DEPTH_M) { this.id = null; changed = true; } else return { id: this.id, f, changed };
    }
    const tip = add(H, mul(dir, L));                 // free rod: is it going into a hole?
    for (const id of HOLE_IDS) {
      if (taken(id)) continue;
      const h = frame.holes[id];
      if (inHole(H, tip, h.p, h.n)) { this.id = id; changed = true; return { id, f: fulcrum(H, L, h.p), changed }; }
    }
    return { id: null, f: null, changed };
  }
}

/** Averages ~0.5 s of still samples. add() returns null while sampling, then { ok, mean, spreadMM }. */
export class Sampler {
  constructor(seconds = 0.5, maxSpreadM = 0.003) { this.sec = seconds; this.max = maxSpreadM; this.reset(); }
  reset() { this.t0 = null; this.pts = []; }
  get active() { return this.t0 !== null; }
  start(t) { this.t0 = t; this.pts = []; }
  add(t, p) {
    if (this.t0 === null) return null;
    this.pts.push(p);
    if (t - this.t0 < this.sec || this.pts.length < 3) return null;
    const n = this.pts.length, mean = this.pts.reduce((a, q) => add(a, q), [0, 0, 0]).map(v => v / n);
    const spread = Math.max(...this.pts.map(q => dist(q, mean)));
    this.reset();
    return { ok: spread <= this.max, mean, spreadMM: spread * 1000 };
  }
}

/** Depth line for the panel: 'in AL, depth 7.3 cm (73 mm)' or 'free'. */
export function depthText(id, f) {
  if (!id || !f) return 'free (not in a hole)';
  return `in ${HOLE_NAMES[id]}, depth ${(f.depth * 100).toFixed(1)} cm (${Math.round(f.depth * 1000)} mm)`;
}

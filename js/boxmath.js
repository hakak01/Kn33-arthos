// Box mode maths (plain JS, no three.js, so Node tests can import it). Metres, room frame (y up).
// Points and directions are [x, y, z] arrays.
import { eigSym3 } from './calibmath.js';
export const HOLE_IDS = ['al', 'am', 'top'];
export const HOLE_NAMES = { al: 'AL', am: 'AM', top: 'TOP' };
export const IN_RADIUS_M = 0.01;    // rod must pass this close to the hole point
export const PAST_WALL_M = 0.008;   // ... and its tip must be this far past the wall (enter at 8 mm)
export const LEAVE_DEPTH_M = 0.003; // instrument leaves the hole when depth < 3 mm (gap 3-8 mm: no on/off buzzing from hand tremor)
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

// ---------- Quest anchor (v20.2): the saved box follows the real room across MR sessions ----------
// M = the anchor pose as a 4×4 column-major matrix (XRRigidTransform.matrix). Points/directions into and out of the anchor frame.
/** Room point -> anchor frame (rigid inverse: Rᵀ (p − t)). */
export function toAnchor(M, p) {
  const d = [p[0] - M[12], p[1] - M[13], p[2] - M[14]];
  return [0, 1, 2].map(c => M[c * 4] * d[0] + M[c * 4 + 1] * d[1] + M[c * 4 + 2] * d[2]);
}
/** Anchor-frame point -> room (R p + t). */
export function fromAnchor(M, p) {
  return [0, 1, 2].map(r => M[r] * p[0] + M[4 + r] * p[1] + M[8 + r] * p[2] + M[12 + r]);
}
/** Directions: rotation only. */
export const dirToAnchor = (M, v) => toAnchor(M, [v[0] + M[12], v[1] + M[13], v[2] + M[14]]);
export const dirFromAnchor = (M, v) => fromAnchor(M, v).map((x, i) => x - M[12 + i]);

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

// ---------- v21.0 swing calibration: the hole = the point the rod turns about ----------
// The scope is pushed through the hole and the handle swung in a small circle for 3 s. Every frame gives one rod line
// (a = handle point, d = unit direction handle -> tip, raw grip). The hole point = the point closest to ALL lines (least squares).
// Better than touching the centre by eye: it finds the real fulcrum, and an error in the tip LENGTH does not change it.
export const SWING = { seconds: 3, minLines: 15, minSwingDeg: 5, maxRmsMM: 2, minInsideM: 0.005 };

/** Point closest to all lines. Returns { p, rmsMM, maxMM, spreadDeg (rms swing about the mean direction), dir, along } or null. */
export function linePivot(lines) {
  const n = lines.length;
  if (n < 2) return null;
  const A = [0, 0, 0, 0, 0, 0, 0, 0, 0], b = [0, 0, 0];
  let md = [0, 0, 0];
  for (const { a, d } of lines) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const P = (i === j ? 1 : 0) - d[i] * d[j];      // projection across the line
      A[i * 3 + j] += P / n; b[i] += P * a[j] / n;
    }
    md = add(md, d);
  }
  const e = eigSym3(A);                               // eigenvalues 0..1; the smallest ≈ mean sin² of the swing angle
  if (e[0].value < 1e-6) return null;                 // all lines parallel: no swing at all
  let p = [0, 0, 0];
  for (const { value, vector } of e) p = add(p, mul(vector, dot(vector, b) / value));
  const res = lines.map(({ a, d }) => { const v = sub(p, a); return len(sub(v, mul(d, dot(v, d)))); });
  const dir = unit(md), along = lines.reduce((s, { a, d }) => s + dot(sub(p, a), d), 0) / n;
  return { p, dir, along, rmsMM: Math.sqrt(res.reduce((s, r) => s + r * r, 0) / n) * 1000, maxMM: Math.max(...res) * 1000,
    spreadDeg: Math.asin(Math.min(1, Math.sqrt(e[0].value))) * 180 / Math.PI };
}

/** Is a swing result good? L = rod length handle -> tip (m). { ok, text } (text = the reason, or a short summary when ok). */
export function swingGrade(r, L) {
  if (!r) return { ok: false, text: 'Too few rod positions recorded (tracking lost?). Press the trigger and swing again.' };
  if (r.spreadDeg < SWING.minSwingDeg) return { ok: false, text: `Swing too small (${r.spreadDeg.toFixed(1)}°, need ${SWING.minSwingDeg}° or more). Swing the handle in a wider circle and press the trigger again.` };
  if (r.rmsMM > SWING.maxRmsMM) return { ok: false, text: `The rod lines do not meet at one point (${r.rmsMM.toFixed(1)} mm, limit ${SWING.maxRmsMM} mm). Did the box or the rod in its clamp move? Try again.` };
  const inside = L - r.along;
  if (r.along <= 0 || inside < SWING.minInsideM) return { ok: false, text: `The turning point is not between the handle and the tip (tip ${Math.round(inside * 1000)} mm past it). Push the tip at least 1 cm into the box and try again.` };
  return { ok: true, text: `lines meet within ${r.rmsMM.toFixed(1)} mm, swing ${r.spreadDeg.toFixed(0)}°, tip ${Math.round(inside * 1000)} mm inside` };
}

/** Records rod lines for SWING.seconds. add() returns null while recording, then the list of lines. */
export class LineSampler {
  constructor(seconds = SWING.seconds) { this.sec = seconds; this.reset(); }
  reset() { this.t0 = null; this.lines = []; }
  get active() { return this.t0 !== null; }
  start(t) { this.t0 = t; this.lines = []; }
  elapsed(t) { return this.t0 === null ? 0 : t - this.t0; }
  add(t, a, d) {
    if (this.t0 === null) return null;
    if (this.lines.length < 2000) this.lines.push({ a: [...a], d: unit(d) });
    if (t - this.t0 < this.sec) return null;
    const out = this.lines; this.reset();
    return out.length >= SWING.minLines ? out : [];
  }
}

/** Depth line for the panel: 'in AL, depth 7.3 cm (73 mm)' or 'free'. */
export function depthText(id, f) {
  if (!id || !f) return 'free (not in a hole)';
  return `in ${HOLE_NAMES[id]}, depth ${(f.depth * 100).toFixed(1)} cm (${Math.round(f.depth * 1000)} mm)`;
}

// ---------- Step 2: the atlas knee in the box ----------
// Default portal points in the TIBIA frame (mm): [medial, proximal, anterior] from the joint centre J.
// AL = lateral (negative medial), AM = medial; about 12 mm above the joint line and 32 mm in front of its centre (skin side).
export const PORTAL_DEFAULT_MM = { al: [-24, 12, 32], am: [24, 12, 32] };
/** Tibia frame in the scan frame (metres): J = joint centre, e2 = medial, u = proximal (plateau normal), e1 = anterior. */
export function tibiaFrame(frameM, frameL) {
  const J = [0, 1, 2].map(i => (frameM.c[i] + frameL.c[i]) / 2);
  return { J, e2: frameM.e2, u: frameM.u, e1: frameM.e1 };
}
/** Scan-frame point of tibia-frame coordinates [medial, proximal, anterior] in mm. */
export function tibPoint(tib, mm) {
  return [0, 1, 2].map(i => tib.J[i] + (mm[0] * tib.e2[i] + mm[1] * tib.u[i] + mm[2] * tib.e1[i]) / 1000);
}
/**
 * Where the knee (scan frame) sits in the room. The proximal tibia is fixed to the box frame at 90° flexion: plateau level
 * (proximal = up), front of the knee toward the user (anterior = -n of the front holes), medial toward AM. The midpoint of the
 * two portal points sits on the midpoint of the AL and AM holes (a spacing difference is shared). Returns
 * { R (9, row-major), t (3), errMM: {al, am}, handedOK, text, warn }.
 */
export function kneePlacement(frame, tib, portalsMM = PORTAL_DEFAULT_MM) {
  if (!frame || !tib) return null;
  const Y = [0, 1, 0], Z = mul(frame.holes.al.n, -1);       // anterior points toward the user
  let X = cross(Y, Z);                                       // medial (x of the scan) = Y × Z
  const handedOK = dot(X, frame.x) > 0;                      // right knee: medial must point from AL toward AM
  X = unit(X);
  // R = [X Y Z] · [e2 u e1]ᵀ (columns), row-major
  const Rm = [X, Y, Z], Sm = [tib.e2, tib.u, tib.e1], R = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) R.push(Rm[0][r] * Sm[0][c] + Rm[1][r] * Sm[1][c] + Rm[2][r] * Sm[2][c]);
  const ap = m => [R[0] * m[0] + R[1] * m[1] + R[2] * m[2], R[3] * m[0] + R[4] * m[1] + R[5] * m[2], R[6] * m[0] + R[7] * m[1] + R[8] * m[2]];
  const pal = tibPoint(tib, portalsMM.al), pam = tibPoint(tib, portalsMM.am);
  const midS = mul(add(pal, pam), 0.5), midR = mul(add(frame.holes.al.p, frame.holes.am.p), 0.5);
  const t = sub(midR, ap(midS));
  const al = add(ap(pal), t), am = add(ap(pam), t);
  const errMM = { al: dist(al, frame.holes.al.p) * 1000, am: dist(am, frame.holes.am.p) * 1000 };
  const worst = Math.max(errMM.al, errMM.am);
  const warn = !handedOK || worst > 8;
  const text = !handedOK ? 'Knee NOT placed right: AL and AM are on the wrong sides for a right knee. Calibrate again with AL on the left as seen from the front.'
    : `Knee in the box (tibia fixed, 90° flexion). Portal points vs holes: AL ${errMM.al.toFixed(1)} mm, AM ${errMM.am.toFixed(1)} mm` +
      (worst > 8 ? '. WARNING: the box holes are not spaced like the knee portals (box ' + (frame.alAmM * 1000).toFixed(0) + ' mm, knee ' + (dist(pal, pam) * 1000).toFixed(0) + ' mm).' : '.');
  return { R, t, errMM, handedOK, text, warn, portals: { al, am } };
}

// ---------- Step 3: figure-of-4 turn of the whole knee ----------
/**
 * Figure-of-4: the whole knee turns about its AL portal point so its AM portal goes toward the TOP hole (the shortest
 * turn; medial side up). b = 0..1 (part of the turn, for the 1 s animation). place = kneePlacement() result.
 * Returns a new placement { ...place, R, t, portals, turnDeg, topErrMM (AM portal to the TOP hole) }, or place when b = 0.
 */
export function turnPlacement(place, frame, b) {
  if (!place || !frame || !(b > 1e-6)) return place;
  const p = place.portals.al, a = unit(sub(place.portals.am, p)), c = unit(sub(frame.holes.top.p, p));
  const ax = cross(a, c), s = len(ax);
  if (s < 1e-9) return place;
  const k = mul(ax, 1 / s), ang = Math.atan2(s, dot(a, c)) * Math.min(1, b);
  const co = Math.cos(ang), si = Math.sin(ang), C = 1 - co, [x, y, z] = k;
  const Q = [co + x * x * C, x * y * C - z * si, x * z * C + y * si,          // row-major rotation (Rodrigues)
    y * x * C + z * si, co + y * y * C, y * z * C - x * si,
    z * x * C - y * si, z * y * C + x * si, co + z * z * C];
  const rot = v => [Q[0] * v[0] + Q[1] * v[1] + Q[2] * v[2], Q[3] * v[0] + Q[4] * v[1] + Q[5] * v[2], Q[6] * v[0] + Q[7] * v[1] + Q[8] * v[2]];
  const about = v => add(rot(sub(v, p)), p);
  const R = [];
  for (let r = 0; r < 3; r++) for (let cc = 0; cc < 3; cc++) R.push(Q[r * 3] * place.R[cc] + Q[r * 3 + 1] * place.R[3 + cc] + Q[r * 3 + 2] * place.R[6 + cc]);
  const am = about(place.portals.am);
  return { ...place, R, t: about(place.t), portals: { al: about(place.portals.al), am }, turnDeg: ang * 180 / Math.PI,
    topErrMM: segDist(frame.holes.top.p, p, add(p, mul(sub(am, p), 10))) * 1000, ...sideOf(place, frame, am) };
}

/**
 * v24.0: how well the figure-of-4 knee lies on its LATERAL side (as on the bed in theatre). The portals differ only side
 * to side, so the knee's medial direction is AL -> AM portal; it can only point straight up (lateral side down) if the
 * TOP hole is straight above the AL hole, AL–AM apart. Returns { sideDeg (0 = lying on its lateral side, 90 = upright),
 * topIdealMM (TOP hole -> that ideal spot) }. place = kneePlacement() result (before the turn); amNow = AM portal after it.
 */
export function sideOf(place, frame, amNow = place.portals.am) {
  const al = place.portals.al, med = unit(sub(amNow, al)), sideDeg = Math.acos(Math.max(-1, Math.min(1, med[1]))) * 180 / Math.PI;
  const ideal = add(frame.holes.al.p, [0, dist(place.portals.al, place.portals.am), 0]);
  return { sideDeg, topIdealMM: dist(frame.holes.top.p, ideal) * 1000 };
}

// ---------- Step 4: contact. Nothing real is inside the box, so the DRAWN instruments stop on the virtual knee ----------
// An instrument in a hole can only slide along the line hole -> tip (the hole is its fulcrum). Its drawn tip stops where
// that line meets bone or cartilage (scope: also the menisci; probe: a meniscus may be pressed in a little, so dents and
// lifts still work). The hand can go further: PUSH = how far the hand's tip is past the stop. With no force feedback in a
// box, the push stands for the force: the red picture edge and the "cartilage hit" grow from it.
export const STOP = {
  scopeGapM: 0.0005,  // scope lens stays 0.5 mm off the surface (the same gap as the scope stop rule, js/scope.js)
  probeR: 0.0007,     // probe hook leg + round tip radius (as js/contactmath.js)
  onM: 0.0005,        // a contact starts when the hand is 0.5 mm past the stop...
  offM: 0.0005,       // ...and ends when the hand's tip is 0.5 mm back in front of the surface (no on/off buzz from tremor)
  epsM: 0.00005,      // clearance below 0.05 mm = touching
  maxIter: 80,        // steps per frame (along a surface at a very flat angle it converges slowly: then it counts as stopped)
  buzzFromM: 0.001,   // resistance buzz while the hand is more than 1 mm past the stop
};

// Meniscus give (probe only): the meniscus is hard until the probe stops on it; then it is ENGAGED: the touching probe point
// may go `give` metres further in along the surface normal at the touch (n, out of the meniscus), measured from where it
// touched (E), whatever the meniscus thickness (a thin free edge cannot be passed through). Released when that point is back
// 0.3 mm out of the touch plane or 15 mm away (as js/dentmath.js, which draws the dent / lift).
export const MEN = { releaseM: 0.0003, farM: 0.015 };

const at = (hole, d, q, D) => [hole[0] + d[0] * D + q.o[0], hole[1] + d[1] * D + q.o[1], hole[2] + d[2] * D + q.o[2]];

/** Clearance terms of point i at depth D: { h (bone etc.), m (meniscus; Infinity when it does not count) }. */
function terms(pts, i, hole, d, hard, men, eng, D) {
  const q = pts[i], p = at(hole, d, q, D), h = hard(p[0], p[1], p[2]) - q.r;
  if (!q.men || (eng && i !== eng.k)) return { p, h, m: Infinity };     // engaged: the other hook points sink with the dent
  if (eng) return { p, h, m: eng.give + dot(sub(p, eng.E), eng.n) };     // engaged point: at most `give` in from the touch
  return { p, h, m: men(p[0], p[1], p[2]) - q.r };
}

/**
 * Clearance (m) of an instrument moved to depth D along the rod line. hole, d (unit) = the line, scan frame.
 * pts = [{ o: offset from the line point (scan frame), r: radius (m), men: the menisci stop it too }].
 * hard, men = signed distance functions (bone + cartilage + patella; menisci). eng = meniscus give state or null.
 */
export function clearance(pts, hole, d, hard, men, eng = null) {
  return D => {
    let c = Infinity;
    for (let i = 0; i < pts.length; i++) { const t = terms(pts, i, hole, d, hard, men, eng, D); c = Math.min(c, t.h, t.m); }
    return c;
  };
}

/** The instrument point nearest a surface at depth D: { i, p (scan frame), field 'hard' | 'men', c (clearance m) }. */
export function nearestPart(pts, hole, d, hard, men, D, eng = null) {
  let best = { i: 0, p: null, field: 'hard', c: Infinity };
  for (let i = 0; i < pts.length; i++) {
    const t = terms(pts, i, hole, d, hard, men, eng, D);
    if (t.h < best.c) best = { i, p: t.p, field: 'hard', c: t.h };
    if (t.m < best.c) best = { i, p: t.p, field: 'men', c: t.m };
  }
  return best;
}

/**
 * Depth stop with the meniscus give (probe). Like stopDepth, plus: engage when stopped on a meniscus (give > 0), release
 * when backed out. normal(p) = unit normal of the meniscus at p (out of it). Returns { r (stopDepth result), eng }.
 */
export function giveStop(pts, hole, d, hard, men, prevD, want, give, eng, normal) {
  let r = stopDepth(clearance(pts, hole, d, hard, men, eng), prevD, want);
  if (eng) {
    const v = sub(at(hole, d, pts[eng.k], r.D), eng.E);
    if (give <= 0 || dot(v, eng.n) > MEN.releaseM || len(v) > MEN.farM) { eng = null; r = stopDepth(clearance(pts, hole, d, hard, men), r.D, want); }
  }
  if (!eng && give > 0 && r.stopped) {
    const nb = nearestPart(pts, hole, d, hard, men, r.D);
    if (nb.field === 'men' && nb.c < 4 * STOP.epsM) {
      eng = { k: nb.i, E: nb.p, n: normal(nb.p), give };
      r = stopDepth(clearance(pts, hole, d, hard, men, eng), r.D, want);
    }
  }
  if (eng) eng.give = give;
  return { r, eng };
}

/**
 * Depth stop along the rod line. clear(D) = clearance at depth D (≥ 0 = free; changes at most 1 m per m of D).
 * prevD = the drawn depth last frame (null when the instrument has just entered the hole: start at the hole);
 * want = the hand's depth. 1. A turn of the rod (or the knee moving) put it into something: slide back along the shaft.
 * 2. Go on toward the hand's depth; stop at the first contact. Returns { D, push, stopped, clear } (metres).
 */
export function stopDepth(clear, prevD, want) {
  want = Math.max(0, want);
  let D = prevD === null || prevD === undefined ? 0 : Math.min(prevD, want), c = clear(D), i = 0;
  while (c < 0 && D > 0 && i++ < STOP.maxIter) { D = Math.max(0, D - Math.max(-c, STOP.epsM)); c = clear(D); }
  let stopped = false;
  i = 0;
  while (D < want) {
    if (c < STOP.epsM || i++ >= STOP.maxIter) { stopped = true; break; }
    D = Math.min(want, D + c);       // never further than the clearance: no point can pass a surface
    c = clear(D);
  }
  return { D, push: stopped ? want - D : 0, stopped, clear: c };
}

/**
 * Contact and pushes of ONE instrument. update(s, hitM): s = stopDepth() result + { tissue }, or null (not in a hole).
 * A contact starts when the hand is STOP.onM past the stop and ends when its tip is STOP.offM back in front of the surface.
 * A HIT = the push reaches hitM during a contact (once; again only after the push went below hitM / 2), counted per tissue.
 * Returns the new events: [{ kind: 'start' | 'hit' | 'end', tissue }].
 */
export class PushTracker {
  constructor() { this.reset(); }
  reset() { this.hits = { cartilage: 0, bone: 0, meniscus: 0 }; this.maxPushM = 0; this.on = false; this.tissue = ''; this.armed = true; this.push = 0; }
  update(s, hitM) {
    const ev = [];
    const end = () => { if (this.on) ev.push({ kind: 'end', tissue: this.tissue }); this.on = false; this.armed = true; this.push = 0; return ev; };
    if (!s) return end();
    this.push = s.push;
    if (!this.on && s.push >= STOP.onM) { this.on = true; this.armed = true; this.tissue = s.tissue || ''; ev.push({ kind: 'start', tissue: this.tissue }); }
    else if (this.on && !s.stopped && s.clear > STOP.offM) return end();
    if (!this.on) return ev;
    if (s.stopped && s.tissue) this.tissue = s.tissue;        // slid onto another tissue
    this.maxPushM = Math.max(this.maxPushM, s.push);
    if (this.armed && s.push >= hitM) {
      this.armed = false;
      if (this.tissue in this.hits) this.hits[this.tissue]++;
      ev.push({ kind: 'hit', tissue: this.tissue });
    } else if (!this.armed && s.push < hitM / 2) this.armed = true;
    return ev;
  }
  /** Red picture edge, 0..1: 0 = no contact; 0.3 touching; 1 at the hit limit. */
  red(hitM) { return this.on ? 0.3 + 0.7 * Math.min(1, this.push / Math.max(hitM, 1e-4)) : 0; }
  /** Resistance buzz strength while pushing (0 = none): 0.1 at buzzFromM … 0.5 at the hit limit. */
  buzz(hitM) {
    if (!this.on || this.push <= STOP.buzzFromM) return 0;
    return 0.1 + 0.4 * Math.min(1, (this.push - STOP.buzzFromM) / Math.max(hitM - STOP.buzzFromM, 1e-4));
  }
}

/** Haptic pulse for a box contact event: [intensity 0..1, ms], or null. Cartilage hits strongest (tissue damage). */
export function pushPulse(e) {
  if (e.kind === 'hit') return { cartilage: [1, 90], bone: [0.8, 60], meniscus: [0.6, 50] }[e.tissue] || [0.8, 60];
  if (e.kind === 'start') return { bone: [0.55, 30], cartilage: [0.35, 25], meniscus: [0.2, 15] }[e.tissue] || [0.4, 25];
  return null;
}


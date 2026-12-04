// DISEASE PLAN phase 1: meniscal tears (plain JS, no three.js). Shared by the offline builder (tools/parts/tears.mjs: cuts
// the slit into the atlas meniscus) and the app (js/disease.js: which vertices are the torn piece, how the probe moves it,
// and the distance to the torn meniscus for the stop rule / contact / box mode). Metres, knee.glb scan frame.
//
// Where a tear lies is given in the meniscus' own POLAR frame (js/menwarp.js, manifest menisci[key].frame): angle θ around
// its centre on the plateau (0° = anterior (+z), 90° = medial (+x), 180° = posterior, 270° = lateral), distance r, height h
// along the tibia's up axis. s = (r − rin)/(rout − rin) = 0 at the inner (free) edge … 1 at the outer rim (atlas profile).
// Cut shapes (a thin slit, gapMM wide, through the meniscus):
//   long    vertical longitudinal: the surface s = s0 from θ1 to θ2 (a bucket handle is a long one)
//   horiz   horizontal cleavage: from the free edge to s = s1 at mid height (height table hc(θ, r) made by the builder)
//   radial  the plane θ = θ0 from the free edge to s = s1 (s1 > 1 = through the rim: complete, e.g. a root tear);
//           the slit opens wider toward the free edge
//   flap    oblique (parrot-beak) flap: a straight vertical cut from the free edge at θa, angDeg to the edge, lenMM long; the
//           flap is the triangle tip (θa) – cut end – foot of the cut end on the free edge, attached along that base
// Each case has torn pieces (FRAGMENTS) the probe can move:
//   shift   every point moves by w·D (w = weight 0 … 1 of the point, D = the piece's move): the inner piece of a longitudinal
//           tear (ends held), the upper leaf of a horizontal tear (bends about its deep end, a bump around where it is
//           held), the sides of a radial tear (fade away from the cut)
//   hinge   the flap turns about the middle of its base (ball joint); its weight fades near the base.
// Weights come from the point AS BUILT (the meniscus trace warp moves the mesh; the weights stay with the tissue).
// The probe (Tear.update) works like the meniscus dent (js/dentmath.js): when the hook presses into a torn piece it holds it;
// the piece follows the hook's press + slide (friction), within limits (not into the rim or the tibia, at most maxMM; a
// STABLE tear slips off the hook). A piece that stays (bucket handle, flap) keeps its deepest press: backing the hook off
// does not pull it back. Let go: it stays where it is (bucket handle, flap) or springs back.
import { toPolar, fromPolar, profileSampler } from './menwarp.js';
import { hookPoint, deepest } from './dentmath.js';

const TAU = 2 * Math.PI, D2R = Math.PI / 180, MM = 0.001;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = a => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => mul(a, 1 / (len(a) || 1));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };   // smoothstep
/** a − b, wrapped to [−π, π). */
export const angRel = (a, b) => ((a - b) % TAU + 3 * Math.PI) % TAU - Math.PI;
/** v turned by ang (rad) about the unit axis k (Rodrigues). */
export function rotate(k, ang, v) {
  const c = Math.cos(ang), s = Math.sin(ang), kv = cross(k, v), d = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * d, v[1] * c + kv[1] * s + k[1] * d, v[2] * c + kv[2] * s + k[2] * d];
}
// quaternions [x, y, z, w] (only to add two turns of the flap)
const qAA = (k, a) => { const s = Math.sin(a / 2); return [k[0] * s, k[1] * s, k[2] * s, Math.cos(a / 2)]; };
const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qToAA = q => { const w = clamp(q[3], -1, 1), s = Math.sqrt(Math.max(0, 1 - w * w)); let a = 2 * Math.acos(w), k = s < 1e-9 ? [1, 0, 0] : [q[0] / s, q[1] / s, q[2] / s];
  if (a > Math.PI) { a = TAU - a; k = mul(k, -1); } return { k, a }; };
/** Turn taking direction a to direction b: { k, a } (axis, angle). */
function fromTo(a, b) {
  const u = unit(a), v = unit(b), c = clamp(dot(u, v), -1, 1), k = cross(u, v), s = len(k);
  if (s < 1e-9) return { k: [1, 0, 0], a: 0 };
  return { k: mul(k, 1 / s), a: Math.atan2(s, c) };
}

// ---------- the tears (geometry as built: one torn mesh per entry, models/atlas/tears/<id>.glb) ----------
// th in degrees (polar frame above), s / t fractions, mm as named. Checked against the atlas (tools/parts/tears.mjs prints
// the length, depth and distance from the rim of each cut).
export const TEAR_GEOS = {
  mm_long:   { key: 'medial_meniscus', cut: 'long', th: [150, 186], s: 0.78, gapMM: 0.5 },
  mm_bucket: { key: 'medial_meniscus', cut: 'long', th: [100, 236], s: 0.72, gapMM: 0.6 },
  mm_horiz:  { key: 'medial_meniscus', cut: 'horiz', th: [118, 205], s: 0.62, t: 0.5, gapMM: 0.45 },
  mm_flap:   { key: 'medial_meniscus', cut: 'flap', th0: 172, lenMM: 9, angDeg: 45, gapMM: 0.55 },
  mm_root:   { key: 'medial_meniscus', cut: 'radial', th0: 232, s: 1.4, gapMM: 2.0, openMM: 0.4 },
  lm_radial: { key: 'lateral_meniscus', cut: 'radial', th0: 232, s: 0.62, gapMM: 0.6, openMM: 1.2 },
};

// ---------- the cases (Disease tab). move: maxMM = how far the torn piece can go (STABLE tears: < 3 mm), stays = it stays
// where the probe left it (else it springs back), friction = how much of a slide along the surface it follows,
// judge = the probing test applies (longitudinal tears: moves > 3 mm = UNSTABLE), L = radial tear: how far along the meniscus a side moves with its edge (mm), sigma = horizontal leaf: width of the lifted
// bump (mm), maxDeg = flap turn. start = displaced at the start (mm toward the notch). ----------
export const TEAR_CASES = [
  { id: 'none', short: 'Normal knee', name: 'Normal knee (no tear)', text: 'Both menisci intact.' },
  { id: 'mm_long', geo: 'mm_long', short: 'MM longitudinal', name: 'Medial meniscus: vertical longitudinal tear, posterior horn',
    text: 'Peripheral (about 4 mm from the rim, red-white zone), about 1 cm long. Probe it: it moves less than 3 mm = STABLE.',
    move: { maxMM: 2.2, stays: false, friction: 0.8, judge: true } },
  { id: 'mm_bucket', geo: 'mm_bucket', short: 'MM bucket handle', name: 'Medial meniscus: bucket-handle tear (in place)',
    text: 'Long vertical tear (about 4 cm, body to posterior horn). UNSTABLE: hook the inner fragment and pull it toward the notch; push it back to reduce it.',
    move: { maxMM: 13, stays: true, friction: 0.85, judge: true } },
  { id: 'mm_bucket_disp', geo: 'mm_bucket', short: 'MM bucket DISPLACED', name: 'Medial meniscus: DISPLACED bucket-handle tear',
    text: 'The inner fragment lies flipped toward the notch. Find it, then push it back into place (reduce it) with the probe.',
    move: { maxMM: 13, stays: true, friction: 0.85, judge: true }, start: { mm: 9, upMM: 1.5 } },
  { id: 'mm_horiz', geo: 'mm_horiz', short: 'MM horizontal', name: 'Medial meniscus: horizontal cleavage tear',
    text: 'Degenerative tear in the posterior horn and body, splitting it into an upper and a lower leaf. Hook between the leaves and lift the upper leaf.',
    move: { maxMM: 4, stays: false, friction: 0.7, sigma: 4 } },
  { id: 'mm_flap', geo: 'mm_flap', short: 'MM flap', name: 'Medial meniscus: flap tear (oblique / parrot-beak)',
    text: 'Oblique tear in the posterior horn: a triangle of meniscus with its tip free at the inner edge. Hook the tip and flip the flap out.',
    move: { maxDeg: 150, stays: true, friction: 0.85 } },
  { id: 'mm_root', geo: 'mm_root', short: 'MM root tear', name: 'Medial meniscus: posterior root tear',
    text: 'Complete radial tear about 6 mm from the posterior root attachment (LaPrade type 2): the gap is open and the free end lifts and moves.',
    move: { maxMM: 5, stays: false, friction: 0.8, L: 12, sides: ['a'] } },
  { id: 'lm_radial', geo: 'lm_radial', short: 'LM radial', name: 'Lateral meniscus: radial tear',
    text: 'At the junction of body and posterior horn, about 60 % of the width. Pull one edge with the hook to open the gap.',
    move: { maxMM: 3, stays: false, friction: 0.8, L: 4 } },
];
export const caseById = id => TEAR_CASES.find(c => c.id === id) || TEAR_CASES[0];

/** The torn pieces of a case: [{ id, kind 'shift' | 'hinge', local (bump around the hold), side ±1 (radial), name }]. */
export function fragmentsOf(c, G) {
  if (!G) return [];
  if (G.cut === 'long') return [{ id: 'inner', kind: 'shift', name: 'inner fragment' }];
  if (G.cut === 'horiz') return [{ id: 'upper', kind: 'shift', local: true, name: 'upper leaf' }];
  if (G.cut === 'flap') return [{ id: 'flap', kind: 'hinge', name: 'flap' }];
  const sides = (c.move && c.move.sides) || ['a', 'b'];
  return sides.map(s => ({ id: s, kind: 'shift', side: s === 'a' ? -1 : 1, name: s === 'a' ? 'edge (body side)' : 'edge (horn side)' }));
}

/** Height table of a horizontal tear: the slit height hc at (θ, r) = base + t × (thickness), from the meniscus as built.
 *  field(b) = signed distance (m) of the intact meniscus at a built point. Made by the builder, stored in tears.json. */
export function makeHcTable(G, F, prof, field) {
  const th0 = G.th[0] - 8, th1 = G.th[1] + 8, dth = 2, nth = Math.round((th1 - th0) / dth) + 1;
  let rlo = Infinity, rhi = -Infinity;
  for (let i = 0; i < nth; i++) { const q = prof((th0 + i * dth) * D2R); rlo = Math.min(rlo, q.rin); rhi = Math.max(rhi, q.rin + G.s * (q.rout - q.rin)); }
  const r0 = rlo - 0.003, dr = 0.0005, nr = Math.round((rhi + 0.003 - r0) / dr) + 1, v = new Array(nth * nr).fill(null);
  for (let i = 0; i < nth; i++) for (let j = 0; j < nr; j++) {
    const th = (th0 + i * dth) * D2R, r = r0 + j * dr;
    let best = null, lo = null;                                // longest run inside the meniscus on this vertical line
    for (let h = -0.012; h <= 0.012 + 1e-9; h += 0.0001) {
      const inside = field(fromPolar(F, [th, r, h])) < 0;
      if (inside && lo === null) lo = h;
      if ((!inside || h > 0.012 - 1e-9) && lo !== null) { if (!best || h - lo > best[1] - best[0]) best = [lo, h]; lo = null; }
    }
    if (best && best[1] - best[0] > 0.0002) v[i * nr + j] = best[0] + G.t * (best[1] - best[0]);
  }
  for (let i = 0; i < nth; i++) {                              // outside the meniscus: the nearest value along r (the slit
    for (let j = 0; j < nr; j++) if (v[i * nr + j] === null) {  // leaves the free edge straight out)
      let k = 1; while (k < nr && v[i * nr + j + k] == null && v[i * nr + j - k] == null) k++;
      const a = v[i * nr + j + k], b = v[i * nr + j - k];
      v[i * nr + j] = a != null && j + k < nr ? a : b != null && j - k >= 0 ? b : null;
    }
  }
  for (let j = 0; j < nr; j++) for (let i = 0; i < nth; i++) if (v[i * nr + j] === null) {   // empty rows: from the next row
    for (let k = 1; k < nth; k++) { const a = v[(i + k) * nr + j], b = v[(i - k) * nr + j]; if (i + k < nth && a != null) { v[i * nr + j] = a; break; } if (i - k >= 0 && b != null) { v[i * nr + j] = b; break; } }
  }
  const out = v.map(x => (x === null ? 0 : x));
  for (let pass = 0; pass < 2; pass++) {                       // smooth a little (the slit should not follow every bump)
    const c = [...out];
    for (let i = 0; i < nth; i++) for (let j = 1; j < nr - 1; j++) out[i * nr + j] = (c[i * nr + j - 1] + 2 * c[i * nr + j] + c[i * nr + j + 1]) / 4;
  }
  return { th0, dth, r0: +r0.toFixed(6), dr, nth, nr, v: out.map(x => +x.toFixed(6)) };
}

/** Slit height of a horizontal tear at (θ rad, r), bilinear in its table. */
function hcAt(T, th, r) {
  const x = clamp((angRel(th, T.th0 * D2R) / D2R) / T.dth, 0, T.nth - 1.001), y = clamp((r - T.r0) / T.dr, 0, T.nr - 1.001);
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, v = T.v, n = T.nr;
  return (v[i * n + j] * (1 - b) + v[i * n + j + 1] * b) * (1 - a) + (v[(i + 1) * n + j] * (1 - b) + v[(i + 1) * n + j + 1] * b) * a;
}

/** Plane coordinates (along e1, e2) of a polar point. */
const plane = (th, r) => [r * Math.cos(th), r * Math.sin(th)];
/** Flap triangle in plane coordinates (metres along e1, e2): A = tip on the free edge at θ0; the cut runs from A at angDeg
 *  to the free edge (toward larger θ, into the meniscus) for lenMM to B; C = foot of B on the free edge, pushed 2 mm past it
 *  (toward the centre) so all of the flap's free edge lies inside the triangle A B C. Cut = A -> B (the slit starts 2 mm
 *  before A, at Ax, so it opens through the free edge), base = B -> C (attached). n = into the meniscus, t = along the edge. */
export function flapTri(G, prof) {
  const ta = G.th0 * D2R, edge = th => plane(th, prof(th).rin), A = edge(ta), A2 = edge(ta + 0.02);
  let t = [A2[0] - A[0], A2[1] - A[1]], L = Math.hypot(t[0], t[1]); t = [t[0] / L, t[1] / L];
  let n = [-t[1], t[0]];
  if (n[0] * A[0] + n[1] * A[1] < 0) n = [-n[0], -n[1]];          // n points away from the centre = into the meniscus
  const c = Math.cos(G.angDeg * D2R), s = Math.sin(G.angDeg * D2R), Lc = G.lenMM * MM;
  const B = [A[0] + Lc * (c * t[0] + s * n[0]), A[1] + Lc * (c * t[1] + s * n[1])], depth = Lc * s;
  const C = [B[0] - (depth + 0.002) * n[0], B[1] - (depth + 0.002) * n[1]], Ce = [B[0] - depth * n[0], B[1] - depth * n[1]];
  const d = [c * t[0] + s * n[0], c * t[1] + s * n[1]];
  return { A, B, C, Ce, n, t, Ax: [A[0] - 0.002 * d[0], A[1] - 0.002 * d[1]], depth, ta };
}
/** Signed distance (m) from plane point P to the line X -> Y, positive on the side of point Z. */
function sideDist(X, Y, Z, P) {
  const e = [Y[0] - X[0], Y[1] - X[1]], L = Math.hypot(e[0], e[1]) || 1, n = [-e[1] / L, e[0] / L];
  const s = Math.sign((Z[0] - X[0]) * n[0] + (Z[1] - X[1]) * n[1]) || 1;
  return s * ((P[0] - X[0]) * n[0] + (P[1] - X[1]) * n[1]);
}
/** Flap: signed distance to the triangle region (< 0 inside) and the distance from its base (inside). */
function flapIn(T, th, r) {
  const P = plane(th, r), dCut = sideDist(T.A, T.B, T.C, P), dBase = sideDist(T.B, T.C, T.A, P), dEdge = sideDist(T.C, T.A, T.B, P);
  return { region: -Math.min(dCut, dBase, dEdge), base: dBase };
}

/**
 * Signed distance (m) to the SLIT of a tear at built point b: negative inside the gap. The builder keeps
 * max(meniscus, −slit), so the slit is cut out of the meniscus. F = frame, prof = profileSampler(profile).
 */
export function cutDist(G, F, prof, b, hcTable = G.hc) {
  const [th, r, h] = toPolar(F, b), q = prof(th), w = q.rout - q.rin, g = G.gapMM * MM;
  if (G.cut === 'long' || G.cut === 'horiz') {
    const t1 = G.th[0] * D2R, t2 = G.th[1] * D2R, arcIn = Math.min(angRel(th, t1), angRel(t2, th)) * r;   // > 0 inside the range
    if (G.cut === 'long') return Math.max(Math.abs(r - (q.rin + G.s * w)) - g / 2, -arcIn);
    return Math.max(Math.abs(h - hcAt(hcTable, th, r)) - g / 2, r - (q.rin + G.s * w), -arcIn);
  }
  if (G.cut === 'radial') {
    const s = (r - q.rin) / w, open = (G.openMM || 0) * MM * (1 - clamp(s / Math.min(1, G.s), 0, 1));
    return Math.max(Math.abs(angRel(th, G.th0 * D2R)) * r - (g + open) / 2, r - (q.rin + G.s * w), -Math.cos(angRel(th, G.th0 * D2R)));
  }
  // flap: distance in the plane to the cut segment A -> B (round at B), through the whole height
  const L = flapTri(G, prof), P = plane(th, r), e = [L.B[0] - L.Ax[0], L.B[1] - L.Ax[1]];
  const t = clamp(((P[0] - L.Ax[0]) * e[0] + (P[1] - L.Ax[1]) * e[1]) / (e[0] * e[0] + e[1] * e[1]), 0, 1);
  return Math.hypot(P[0] - L.Ax[0] - t * e[0], P[1] - L.Ax[1] - t * e[1]) - g / 2;
}

/**
 * One torn meniscus in the app (and in the Node tests): weights, moves, the distance to it, and the probe holding it.
 * o = { caseDef, geo (TEAR_GEOS entry + hc table from tears.json), frame, profile (manifest menisci[key].profile),
 *       field(b) -> signed distance (m) to the INTACT meniscus as built, warp() -> current trace warp or null,
 *       notch: built point in the intercondylar notch (displaced bucket handle), up (tibia up, unit) }
 */
export class Tear {
  constructor(o) {
    this.c = o.caseDef; this.G = o.geo; this.F = o.frame; this.prof = profileSampler(o.profile); this.field = o.field;
    this.warpOf = o.warp || (() => null); this.notch = o.notch || null;
    this.mv = { friction: 0.8, stays: false, maxMM: 3, maxDeg: 150, L: 5, sigma: 6, ...(this.c.move || {}) };
    this.frags = fragmentsOf(this.c, this.G).map(f => ({ ...f, D: [0, 0, 0], k: [1, 0, 0], ang: 0, thg: null, maxMM: 0 }));
    if (this.G.cut === 'flap') this.flap = this.flapInfo();
    this._w = new Array(this.frags.length).fill(0);
    this.reset();
  }

  /** Back to the start of the case (displaced case: displaced again). */
  reset() {
    for (const f of this.frags) { f.D = [0, 0, 0]; f.ang = 0; f.thg = null; f.maxMM = 0; }
    this.on = null; this.wasDisplaced = false; this.unstableSaid = false; this.grabs = 0; this.slips = 0;
    if (this.c.start && this.frags[0]) {
      const f = this.frags[0], mid = this.toCur(this.restMid()), u = this.F.u;
      const n = this.toCur(this.notch || this.F.c), d = sub(n, mid), dir = unit(sub(d, mul(u, dot(d, u))));
      f.D = this.constrain(f, add(mul(dir, this.c.start.mm * MM), mul(u, (this.c.start.upMM || 0) * MM)), null).D;
      f.maxMM = len(f.D) / MM; this.wasDisplaced = true; this.unstableSaid = true;
    }
    this.changed();
  }

  toBuilt(p) { const w = this.warpOf(); return w ? w.invert(p) : p; }
  toCur(b) { const w = this.warpOf(); return w ? w.apply(b) : b; }

  /** Polar form of a built point: { th, r, h, q (profile at th), s }. */
  polar(b) { const [th, r, h] = toPolar(this.F, b), q = this.prof(th); return { th, r, h, q, s: (r - q.rin) / (q.rout - q.rin) }; }
  rAt(q, s) { return q.rin + s * (q.rout - q.rin); }

  /** Middle of the torn piece as built (longitudinal: halfway along, halfway across, mid height). */
  restMid() {
    const G = this.G, th = (G.th ? (G.th[0] + G.th[1]) / 2 : G.th0) * D2R, q = this.prof(th);
    const top = q.hin + (q.hout - q.hin) * G.s / 2;
    return fromPolar(this.F, [th, this.rAt(q, G.s / 2), q.hb + 0.5 * (top - q.hb)]);
  }

  /** Flap: hinge = middle of the base (built), tip = its free-edge corner (0.7 mm in). */
  flapInfo() {
    const L = flapTri(this.G, this.prof), F = this.F;
    const at = P2 => { const th = Math.atan2(P2[1], P2[0]), r = Math.hypot(P2[0], P2[1]), q = this.prof(th), s = clamp((r - q.rin) / (q.rout - q.rin), 0, 1);
      const top = q.hin + (q.hout - q.hin) * s; return fromPolar(F, [th < 0 ? th + TAU : th, r, q.hb + 0.5 * (top - q.hb)]); };
    return { L, H: at([(L.B[0] + L.Ce[0]) / 2, (L.B[1] + L.Ce[1]) / 2]), tip: at([L.A[0] + 0.0007 * L.n[0], L.A[1] + 0.0007 * L.n[1]]) };
  }

  /** Weight of fragment f at polar point P (0 … 1). thg = where the piece is held (local bump), null = none. */
  weightOf(f, P, thg = f.thg) {
    const G = this.G, m = this.mv;
    if (G.cut === 'long' || G.cut === 'horiz') {
      const u = angRel(P.th, G.th[0] * D2R) / ((G.th[1] - G.th[0]) * D2R);
      if (!(u > 0 && u < 1)) return 0;
      if (G.cut === 'long') return P.s < G.s ? ss(0, 0.25, u) * ss(0, 0.25, 1 - u) : 0;
      if (P.s >= G.s || P.h <= hcAt(G.hc, P.th, P.r)) return 0;
      const bump = thg === null ? 1 : Math.exp(-((angRel(P.th, thg) * P.r) ** 2) / (2 * (m.sigma * MM) ** 2));
      return ss(0, 0.15, u) * ss(0, 0.15, 1 - u) * ss(0, 1, (G.s - P.s) / G.s) * bump;
    }
    if (G.cut === 'radial') {
      const a = angRel(P.th, G.th0 * D2R), e = a * P.r;
      if (Math.abs(a) > Math.PI / 2 || e * f.side <= 0) return 0;
      const free = G.s > 1 ? 1 - 0.4 * clamp(P.s, 0, 1) : clamp(1 - P.s / (G.s + 0.25), 0, 1);
      return Math.exp(-Math.abs(e) / (m.L * MM)) * free;
    }
    // flap: inside the triangle free edge – cut – base, fading over 3 mm near the base
    const t = flapIn(this.flap.L, P.th, P.r);
    return t.region < 0 ? ss(0, 0.003, t.base) : 0;
  }

  /** Weights of all fragments at built point b (scratch array: copy it to keep it). */
  weights(b, out = this._w) { const P = this.polar(b); for (let i = 0; i < this.frags.length; i++) out[i] = this.weightOf(this.frags[i], P); return out; }

  /** Signed distance (m) to the REGION of fragment f (as built; < 0 inside). Box mode leaves a held piece out. */
  regionDist(f, P) {
    const G = this.G;
    if (G.cut === 'long' || G.cut === 'horiz') {
      const arcIn = Math.min(angRel(P.th, G.th[0] * D2R), angRel(G.th[1] * D2R, P.th)) * P.r, rs = this.rAt(P.q, G.s);
      return G.cut === 'long' ? Math.max(P.r - rs, -arcIn) : Math.max(hcAt(G.hc, P.th, P.r) - P.h, P.r - rs, -arcIn);
    }
    if (G.cut === 'radial') {
      const e = angRel(P.th, G.th0 * D2R) * P.r * f.side;
      return Math.max(-e, e - 3 * this.mv.L * MM, P.r - this.rAt(P.q, Math.min(1.05, G.s)));
    }
    return flapIn(this.flap.L, P.th, P.r).region;
  }

  /** Is any piece moved? */
  moved() { return this.reach > 1e-5; }
  /** Call after the state changed: hinge point in the current frame, how far anything moved (for the fast "far" test). */
  changed() {
    if (this.flap) this.Hc = this.toCur(this.flap.H);
    let r = 0;
    for (const f of this.frags) r = Math.max(r, f.kind === 'hinge' ? 2 * 0.015 * Math.sin(Math.min(Math.PI, f.ang) / 2) : len(f.D));
    this.reach = r;
  }

  /** Current-frame rest point q (weights w) -> where it is now. */
  movePoint(q, w) {
    let p = q;
    for (let i = 0; i < this.frags.length; i++) {
      const f = this.frags[i], k = w[i];
      if (!(k > 0)) continue;
      if (f.kind === 'hinge') { if (f.ang > 0) p = add(this.Hc, rotate(f.k, f.ang * k, sub(p, this.Hc))); }
      else p = [p[0] + f.D[0] * k, p[1] + f.D[1] * k, p[2] + f.D[2] * k];
    }
    return p;
  }

  /** movePoint undone with the weights w held fixed: the pieces' moves in reverse order. */
  unmove(p, w) {
    let q = p;
    for (let i = this.frags.length - 1; i >= 0; i--) {
      const f = this.frags[i], k = w[i];
      if (!(k > 0)) continue;
      if (f.kind === 'hinge') { if (f.ang > 0) q = add(this.Hc, rotate(f.k, -f.ang * k, sub(q, this.Hc))); }
      else q = [q[0] - f.D[0] * k, q[1] - f.D[1] * k, q[2] - f.D[2] * k];
    }
    return q;
  }

  /** Where a current point p was at rest (inverse of movePoint): q = unmove(p, weights(q)), solved by damped iteration
   *  from several starts (p itself, and p with each moved piece's full move undone).
   *  Returns [{ q, b, w, res }] for each start (res = how far the found point misses p). */
  restOf(p) {
    const starts = [p];
    for (const f of this.frags) {
      if (f.kind === 'hinge' && f.ang > 1e-4) starts.push(add(this.Hc, rotate(f.k, -f.ang, sub(p, this.Hc))));
      else if (f.kind === 'shift' && len(f.D) > 1e-5) starts.push(sub(p, f.D));
    }
    return starts.map(q0 => {
      let q = q0, b = this.toBuilt(q), w = this.weights(b, []), best = null;
      for (let it = 0; it < 8; it++) {
        const res = len(sub(p, this.movePoint(q, w)));
        if (!best || res < best.res) best = { q, b, w, res };
        if (res < 1e-7) break;
        const t = this.unmove(p, w);
        q = add(q, mul(sub(t, q), it < 4 ? 1 : 0.6));         // damped after a few steps (weights that jump at a cut)
        b = this.toBuilt(q); w = this.weights(b, []);
      }
      return best;
    });
  }

  /** Is fragment f away from its rest place? */
  fragMoved(f) { return f.kind === 'hinge' ? f.ang > 1e-4 : len(f.D) > 1e-5; }

  /** Signed distance (m) from current point p to the torn meniscus as it is now (the thin slit is not counted: it is
   *  narrower than any instrument). = the nearer of: the part that stays (the intact meniscus without the regions of the
   *  moved pieces) and each moved piece where it is now (its rest point found by restOf, inside its region).
   *  excl = a fragment left out (box mode: the piece the probe holds, so the drawn probe can carry it). */
  dist(p, excl = null) {
    const b0 = this.toBuilt(p), d0 = this.field(b0);
    if (!this.moved() && !excl) return d0;
    if (d0 - this.reach > 0.006) return d0 - this.reach;          // far away: a lower bound is enough
    const out = this.frags.filter(f => f === excl || this.fragMoved(f)), P0 = this.polar(b0);
    let best = d0;
    for (const f of out) { const rd = this.regionDist(f, P0); if (rd < 0) best = Math.max(best, -rd); }   // its place is empty
    if (out.some(f => f !== excl)) for (const R of this.restOf(p)) {
      const P = this.polar(R.b), fb = this.field(R.b);
      for (const f of out) {
        if (f === excl) continue;
        const d = Math.max(fb, this.regionDist(f, P)) + R.res;
        if (d < best) best = d;
      }
    }
    return best;
  }

  /** Disease phase 3 (shaver): the tissue at current point p as BUILT: { b (built point), d (distance as dist()), frag (the
   *  moved piece it lies in, or null = the part that stays / nothing moved) }. Same choice as dist(): the nearer tissue. */
  tissueAt(p) {
    const b0 = this.toBuilt(p);
    const best = { b: b0, d: this.field(b0), frag: null };
    if (!this.moved()) return best;
    const out = this.frags.filter(f => this.fragMoved(f)), P0 = this.polar(b0);
    for (const f of out) { const rd = this.regionDist(f, P0); if (rd < 0) best.d = Math.max(best.d, -rd); }   // its place is empty
    let res = best;
    for (const R of this.restOf(p)) {
      const P = this.polar(R.b), fb = this.field(R.b);
      for (const f of out) { const d = Math.max(fb, this.regionDist(f, P)) + R.res; if (d < res.d) res = { b: R.b, d, frag: f }; }
    }
    return res;
  }

  /** Disease phase 3: is built point b in a torn (loose) piece? (any piece's weight above 0.3) */
  tornAt(b) {
    const P = this.polar(b);
    return this.frags.some(f => this.weightOf(f, P, null) > 0.3);
  }

  /** Outward normal of the torn meniscus at p (numeric). */
  grad(p, excl = null) {
    const h = 0.0003, g = [0, 1, 2].map(a => { const P = [...p], M = [...p]; P[a] += h; M[a] -= h; return this.dist(P, excl) - this.dist(M, excl); });
    return unit(g);
  }

  /** Local directions at angle th (current frame ≈ built: the warp only stretches along r): rho = out toward the rim,
   *  tau = toward larger θ, up. */
  dirs(th) {
    const F = this.F, c = Math.cos(th), s = Math.sin(th);
    return { rho: add(mul(F.e1, c), mul(F.e2, s)), tau: add(mul(F.e1, -s), mul(F.e2, c)), up: F.u };
  }

  /** Limits on a shift move D of fragment f: not into the rim / other side / tibia, at most maxMM. Returns { D, cut }. */
  constrain(f, D, thg) {
    const G = this.G, th = thg !== null && thg !== undefined ? thg : (G.th ? (G.th[0] + G.th[1]) / 2 : G.th0) * D2R, d = this.dirs(th);
    const lim = (n, c) => { const x = dot(D, n); if (x > c) D = sub(D, mul(n, x - c)); };
    if (G.cut === 'long') { lim(d.rho, 0.3 * MM); lim(mul(d.up, -1), 0.5 * MM); }
    else if (G.cut === 'horiz') { lim(d.rho, 0.3 * MM); lim(mul(d.up, -1), 0); }
    else if (G.cut === 'radial') { lim(mul(d.tau, -f.side), G.gapMM * MM / 2); lim(mul(d.up, -1), 0.5 * MM); }   // side −1 lies at θ < θ0: +τ = toward the cut
    const L = len(D), max = this.mv.maxMM * MM;
    return L > max ? { D: mul(D, max / L), cut: L - max } : { D, cut: 0 };
  }

  /** How far fragment f is moved now (mm): its move, or the flap tip's sweep. */
  moveMM(f) {
    if (f.kind !== 'hinge') return len(f.D) / MM;
    const t = sub(this.toCur(this.flap.tip), this.Hc);
    return 2 * len(t) * Math.sin(f.ang / 2) / MM;
  }
  /** The most-moved piece: { f, mm, maxMM } (or null without pieces). */
  status() {
    let best = null;
    for (const f of this.frags) { const mm = this.moveMM(f); if (!best || mm > best.mm) best = { f, mm, maxMM: f.maxMM }; }
    return best;
  }

  /**
   * One frame of the probe. g = { tip, corner } of the hook (scan frame) or null (not seen / off). r = hook radius.
   * Returns events: [{ kind: 'grab' | 'release' | 'slip' | 'unstable' | 'reduced', frag, mm }].
   */
  update(g, dt, r = 0.0007) {
    const T = TEAR_TRACK, ev = [], m = this.mv;
    let changed = false;
    if (this.on && !g) { ev.push({ kind: 'release', frag: this.on.f.id }); this.on = null; }
    if (this.on) {                                                 // holding: the piece follows the hook
      const o = this.on, f = o.f, P = hookPoint(g, o.k), Dv = sub(P, o.E), dn = dot(Dv, o.n0);
      // a piece that stays (bucket handle, flap) keeps the deepest press (it does not follow the hook back out);
      // let go = the hook backed out of the surface (a piece that stays: 1 mm back from the deepest press)
      if (m.stays) o.dnMin = Math.min(o.dnMin, dn);
      const back = m.stays ? dn - o.dnMin > T.releaseStaysM : dn > T.releaseM;
      if (back || len(Dv) > T.farM) { ev.push({ kind: 'release', frag: f.id }); this.on = null; }
      else {
        const V = add(mul(o.n0, Math.min(0, m.stays ? o.dnMin : dn)), mul(sub(Dv, mul(o.n0, dn)), m.friction));
        if (f.kind === 'hinge') {
          const a0 = sub(o.M0, this.Hc), t = fromTo(a0, add(a0, V)), q = qToAA(qMul(qAA(t.k, t.a), o.Q0));
          let ang = q.a;
          if (ang > m.maxDeg * D2R + T.slipRad) { ev.push({ kind: 'slip', frag: f.id }); this.on = null; this.slips++; }
          f.k = q.k; f.ang = Math.min(ang, m.maxDeg * D2R);
        } else {
          const want = add(o.D0, mul(V, 1 / o.wM)), c = this.constrain(f, want, f.thg);
          f.D = c.D;
          if (c.cut > T.slipM) { ev.push({ kind: 'slip', frag: f.id }); this.on = null; this.slips++; }
        }
        changed = true;
      }
    }
    if (!this.on && g) {                                           // a new hold? the hook pressed into a torn piece
      const b = deepest((x, y, z) => this.dist([x, y, z]), g, r);
      if (b.gapM < 0) {
        let pick = null;
        for (const R of this.restOf(b.p)) {
          if (R.res > 0.0005) continue;
          const P = this.polar(R.b);
          this.frags.forEach(f => { const w = this.weightOf(f, P, f.local ? P.th : f.thg); if (w >= T.minW && (!pick || w > pick.w)) pick = { f, w, R, P }; });
        }
        if (pick) {
          const f = pick.f, n0 = this.grad(b.p);
          if (f.local) f.thg = pick.P.th;
          this.on = { f, k: b.k, E: sub(b.p, mul(n0, b.gapM)), n0, dnMin: Infinity, D0: [...f.D], wM: Math.max(T.minWM, pick.w),
            Q0: qAA(f.k, f.ang), M0: this.movePoint(pick.R.q, pick.R.w) };
          this.grabs++;
          ev.push({ kind: 'grab', frag: f.id });
          return [...ev, ...this.update(g, 0, r)];
        }
      }
    }
    if (!this.on && !m.stays) {                                    // let go: the piece springs back
      const k = Math.exp(-dt / T.springS);
      for (const f of this.frags) {
        if (len(f.D) > 1e-6 || f.ang > 1e-6) { f.D = len(f.D) * k < 1e-5 ? [0, 0, 0] : mul(f.D, k); f.ang = f.ang * k < 1e-4 ? 0 : f.ang * k; changed = true; }
      }
    }
    if (changed) this.changed();
    for (const f of this.frags) {                                  // stability and reduction
      const mm = this.moveMM(f);
      if (mm > f.maxMM) f.maxMM = mm;
      if (m.judge && !this.unstableSaid && f.maxMM >= T.unstableMM) { this.unstableSaid = true; ev.push({ kind: 'unstable', frag: f.id, mm }); }
      if (mm >= T.displacedMM) this.wasDisplaced = true;
      if (this.wasDisplaced && mm <= T.reducedMM && f === this.frags[0]) { this.wasDisplaced = false; ev.push({ kind: 'reduced', frag: f.id, mm }); }
    }
    return ev;
  }

  /** Is the probe holding a piece now? */
  holding() { return this.on ? this.on.f : null; }
}

/** Probe holding rules (see the top). */
export const TEAR_TRACK = {
  releaseM: 0.0004,   // the hook point backed 0.4 mm out of where it took hold = let go
  releaseStaysM: 0.001,   // a piece that stays: the hook backed 1 mm out from its deepest press = let go
  farM: 0.04,         // more than 40 mm from where it took hold = let go (tracking jump)
  slipM: 0.0025,      // pulled 2.5 mm past the limit = the hook slips off (a stable tear)
  slipRad: 0.5,       // flap: turned ~30° past its limit = slips off
  minW: 0.2,          // a touch counts on a torn piece where its weight is at least this
  minWM: 0.3,         // the move is divided by the weight where it is held (at most × 3.3)
  springS: 0.15,      // spring back time constant (s)
  unstableMM: 3,      // moved this far = UNSTABLE (clinical rule: > 3 mm on probing)
  displacedMM: 6,     // a displaced piece …
  reducedMM: 1.5,     // … is reduced when back within this
};

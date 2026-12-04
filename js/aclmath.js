// DISEASE PLAN phase 2: ACL pathology (plain JS, no three.js; Node tests + app js/acl.js). Metres, knee.glb scan frame "as
// built" (the femur where the scan has it; box-mode knee positions are added by the app: js/acl.js blends each vertex with
// the femur move by its femur weight, like js/parts.js deform 'line').
//
// The ACL of the atlas is a fibre band (tools/parts/atlas.mjs), fitted by tools/parts/acl.mjs as a centreline with an ellipse
// across it (models/atlas/acl.json: 21 rings, t = 0 at the tibial footprint … 1 at the femoral footprint). Same for the PCL.
// Cases (Disease tab, ACL page; settings.disease.aclId). Tear places follow the MRI classification of van der List et al.
// 2017 (distal remnant length: type I proximal avulsion > 90 %, II proximal 75–90 %, III midsubstance 25–75 %):
//   intact       the atlas band itself; probing: taut, firm end point (moves ≤ 2.5 mm)
//   acl_mid      complete midsubstance tear (type III, acute): tibial stump (55 %) falls forward, femoral stump hangs from the
//                lateral wall, mop ends (frayed fibres), blood on the torn ends
//   acl_fem      proximal avulsion off the femur (type I, acute): the whole ligament off the lateral wall ("empty wall", a few
//                torn wisps left) lying back on the PCL; lift it with the hook: does it reach the wall again? (repair idea)
//   acl_partial  partial tear: AM bundle torn (two short stumps), PL bundle intact but lax at 90° flexion (the AM bundle is
//                the tight one in flexion: Petersen & Zantop 2007)
//   acl_chronic  chronic tear healed onto the PCL (Crain et al. 2005, group 1, the commonest scar pattern): a thin pale band
//                from the tibia to the PCL, lateral wall empty; looks continuous but is lax (false continuity)
// Pieces the probe moves (one hook):
//   tent   a band fixed at both ends (intact ACL, PL bundle, scar on the PCL): pushed at u, it bends like a pulled cord,
//          up to maxMM (the end point), springs back fast
//   hinge  a stump fixed at one end: turns about its attachment (weight ramps up from the attachment), stays nearly where
//          it is left (slow settle back), up to maxDeg
//   fixed  wisps on the wall (not moved)
// The hook pushes a piece only on the side it came from (one-sided contact, like a finger on a string): to pull the ACL
// forward, go behind it first (the drawn hook passes through a band that is not pushed far enough: "slipped through").

const MM = 0.001, D2R = Math.PI / 180, TAU = 2 * Math.PI;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = a => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => mul(a, 1 / (len(a) || 1));
const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const perp = (v, T) => sub(v, mul(T, dot(v, T)));
/** v turned by ang (rad) about the unit axis k (Rodrigues). */
export function rotate(k, ang, v) {
  const c = Math.cos(ang), s = Math.sin(ang), kv = cross(k, v), d = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * d, v[1] * c + kv[1] * s + k[1] * d, v[2] * c + kv[2] * s + k[2] * d];
}
// quaternions [x, y, z, w]: only to add two turns of a stump
const qAA = (k, a) => { const s = Math.sin(a / 2); return [k[0] * s, k[1] * s, k[2] * s, Math.cos(a / 2)]; };
const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qToAA = q => { const w = clamp(q[3], -1, 1), s = Math.sqrt(Math.max(0, 1 - w * w)); let a = 2 * Math.acos(w), k = s < 1e-9 ? [1, 0, 0] : [q[0] / s, q[1] / s, q[2] / s];
  if (a > Math.PI) { a = TAU - a; k = mul(k, -1); } return { k, a }; };
/** Turn taking direction a to direction b: { k, a }. */
function fromTo(a, b) {
  const u = unit(a), v = unit(b), k = cross(u, v), s = len(k);
  return s < 1e-12 ? { k: [1, 0, 0], a: 0 } : { k: mul(k, 1 / s), a: Math.atan2(s, clamp(dot(u, v), -1, 1)) };
}
/** Small seeded random numbers (same stumps every time). */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------- the cases ----------
// pieces: see buildAcl. limMM (tent) / maxDeg (hinge) = how far the probe can move it (maxMM = the most it was moved); laxMM = moved this far = LAX (once);
// end: 'firm' (intact: taut) or 'soft' at the tent limit; tauS = spring back time.
export const ACL_CASES = [
  { id: 'intact', short: 'Normal ACL', name: 'Normal ACL (intact)',
    text: 'Both bundles intact from the tibia to the lateral wall of the notch. Probe it: hook behind it and pull forward: it is TAUT with a firm end point (moves about 2 mm).' },
  { id: 'acl_mid', short: 'Midsubstance tear', name: 'ACL: complete midsubstance tear (acute)',
    text: 'Torn in the middle (van der List type III). Two stumps with frayed "mop" ends and blood on them; the tibial stump falls forward. Hook a stump: it is LAX, no end point.' },
  { id: 'acl_fem', short: 'Femoral avulsion', name: 'ACL: proximal avulsion off the femur (acute)',
    text: 'Torn off the femur (type I): the lateral wall is empty (only a few wisps), the ligament lies back on the PCL. Hook it and lift it back up: does it reach the wall?' },
  { id: 'acl_partial', short: 'Partial (AM torn)', name: 'ACL: partial tear, anteromedial bundle torn',
    text: 'The AM bundle is torn (two short stumps); the PL bundle is intact but lax at 90° (the AM bundle is the tight one in flexion). Probe the PL bundle: soft end point.' },
  { id: 'acl_chronic', short: 'Old tear on PCL', name: 'ACL: chronic tear healed onto the PCL',
    text: 'Old tear: the remnant is thin and pale and runs from the tibia to the PCL, not to the lateral wall (empty wall). It looks continuous but is LAX (false continuity).' },
];
export const aclCaseById = id => ACL_CASES.find(c => c.id === id) || ACL_CASES[0];

/** Probe rules. */
export const ACL_TRACK = {
  rHook: 0.0007,     // hook radius (m)
  releaseM: 0.0008,  // the hook 0.8 mm clear of the piece = let go
  slipM: 0.003,      // pushed 3 mm past what the piece can give = the hook slips through / off
  endTolM: 0.0001,   // within 0.1 mm of the tent limit = the end point is felt
  wallMM: 5,         // avulsed stump end within 5 mm of the centre of its femoral footprint (about 24 × 5 mm) = reaches the wall
  minW: 0.5,         // hinge: the push is divided by the weight where it is held (at most × 2)
  stepDeg: 4,        // hinge: at most 4° more turn per frame (290°/s at 72 Hz)
};

// ---------- the band (acl.json) ----------
/** A fitted band: frame at t (t < 0 / > 1 runs straight on along the end tangent, into the bone). */
export class Band {
  constructor(b) {
    this.b = b; this.R = b.rings; this.n = this.R.length - 1;
    this.L = this.R.slice(1).reduce((s, r, j) => s + len(sub(r.c, this.R[j].c)), 0);
    this.T = this.R.map((r, j) => unit(sub(this.R[Math.min(this.n, j + 1)].c, this.R[Math.max(0, j - 1)].c)));
  }
  /** { c, T, U, W, a, b } at t. */
  at(t) {
    const x = clamp(t, 0, 1) * this.n, j = Math.min(this.n - 1, Math.floor(x)), f = x - j, r0 = this.R[j], r1 = this.R[j + 1];
    const T = unit(lerp(this.T[j], this.T[j + 1], f));
    let c = lerp(r0.c, r1.c, f);
    if (t < 0) c = add(this.R[0].c, mul(this.T[0], t * this.L));
    if (t > 1) c = add(this.R[this.n].c, mul(this.T[this.n], (t - 1) * this.L));
    const U = unit(perp(lerp(r0.U, r1.U, f), T));
    return { c, T, U, W: cross(T, U), a: r0.a + (r1.a - r0.a) * f, b: r0.b + (r1.b - r0.b) * f };
  }
  /** t of the nearest centreline point to p (extends past the ends). */
  paramOf(p) {
    let best = { d: Infinity, t: 0 };
    for (let j = 0; j < this.n; j++) {
      const A = this.R[j].c, e = sub(this.R[j + 1].c, A), k = dot(sub(p, A), e) / dot(e, e);
      const kk = (j === 0 && k < 0) || (j === this.n - 1 && k > 1) ? k : clamp(k, 0, 1), d = len(sub(p, add(A, mul(e, kk))));
      if (d < best.d) best = { d, t: (j + kk) / this.n };
    }
    return best.t;
  }
}

/** Radius (m) of the ellipse (U, W, a, b) along the in-plane unit direction d. */
const radAlong = (d, U, W, a, b) => { const x = dot(d, U) / a, y = dot(d, W) / b; return 1 / Math.sqrt(x * x + y * y || 1e-12); };

// ---------- geometry ----------
/** Mesh arrays being built. */
class Out {
  constructor() { this.pos = []; this.col = []; this.u = []; this.piece = []; this.fw = []; this.idx = []; }
  get n() { return this.pos.length / 3; }
  v(p, col, u, piece, fw) { this.pos.push(p[0], p[1], p[2]); this.col.push(col[0], col[1], col[2]); this.u.push(u); this.piece.push(piece); this.fw.push(fw); return this.n - 1; }
}
const WHITE = [1, 1, 1];

/**
 * A tube along frames F(s), s = s0 … s1 (nr rings, na around); cap0 / cap1 = 'flat' (centre point) or 'dome' (rounded, the
 * torn end). info(s) = { u, fw, col(s, angle) }. Grooves = the band's fibre bundles (14, 5 % deep, twisting 90°).
 */
function tube(O, F, s0, s1, { nr, na = 32, cap0 = 'flat', cap1 = 'flat', piece, u, fw, col, grooves = 14, depth = 0.05, twist = 90, taper1 = 0 }) {
  const rings = [], tw = twist * D2R, i0 = O.idx.length, g = s1 > s0 ? 1 : -1;   // g: the rings run along +T or −T
  const ring = (fr, s, scale, shift = 0) => {
    const ids = [];
    for (let i = 0; i < na; i++) {
      const f = TAU * i / na, r = scale * (1 + depth * Math.cos(grooves * (f - tw * s)));
      const p = add(add(fr.c, mul(fr.T, shift)), add(mul(fr.U, r * fr.a * Math.cos(f)), mul(fr.W, r * fr.b * Math.sin(f))));
      ids.push(O.v(p, col(s, f, p), u(s), piece, fw(s)));
    }
    return ids;
  };
  const len01 = Math.abs(s1 - s0);
  for (let j = 0; j <= nr; j++) {
    const s = s0 + (s1 - s0) * j / nr, fr = F(s), k = taper1 ? 1 - taper1 * ss(1 - 0.12 / Math.max(len01, 0.12), 1, j / nr) : 1;
    rings.push(ring(fr, s, k));
  }
  const domeRings = (s, dir, scaleEnd) => {   // rounded torn end: 3 shrinking rings, then the tip point (dir: ±T)
    const fr = F(s), h = 0.55 * Math.min(fr.a, fr.b) * scaleEnd, out = [];
    for (let k = 1; k <= 3; k++) { const th = k / 3.4 * Math.PI / 2; out.push(ring(fr, s, scaleEnd * Math.cos(th), dir * h * Math.sin(th))); }
    const tp = add(fr.c, mul(fr.T, dir * h));
    out.push([O.v(tp, col(s, 0, tp), u(s), piece, fw(s))]);
    return out;
  };
  for (let j = 0; j < rings.length - 1; j++) quads(O, rings[j], rings[j + 1]);
  // caps: isEnd = after the last ring (in the order the rings run), else before the first
  const endCap = (rA, s, isEnd, kind, scale) => {
    const dir = isEnd ? g : -g;
    if (kind === 'dome') {
      const R = domeRings(s, dir, scale); let prev = rA;
      for (const r of R.slice(0, 3)) { isEnd ? quads(O, prev, r) : quads(O, r, prev); prev = r; }
      fan(O, prev, R[3][0], isEnd);
    } else { const fr = F(s); fan(O, rA, O.v(fr.c, col(s, 0, fr.c), u(s), piece, fw(s)), isEnd); }
  };
  endCap(rings[0], s0, false, cap0, 1);
  endCap(rings[rings.length - 1], s1, true, cap1, 1 - taper1);
  outward(O, i0);
}
/** Triangles from index i0 on (one closed piece): turned so that they face outward (positive volume). */
function outward(O, i0) {
  const P = O.pos, I = O.idx;
  let vol = 0;
  for (let t = i0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    vol += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  if (vol < 0) for (let t = i0; t < I.length; t += 3) { const x = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = x; }
}
function quads(O, A, B) { const n = A.length; for (let i = 0; i < n; i++) { const a = A[i], b = A[(i + 1) % n], c = B[i], d = B[(i + 1) % n]; O.idx.push(a, b, d, a, d, c); } }
function fan(O, R, c, out) { const n = R.length; for (let i = 0; i < n; i++) out ? O.idx.push(R[i], R[(i + 1) % n], c) : O.idx.push(R[(i + 1) % n], R[i], c); }

/**
 * Frayed fibres ("mop end") from the end disc of a stump: frame fr at the end, dir = +1 along fr.T. n strands 1.2–5 mm,
 * radius 0.15–0.4 mm, spread up to 40°, curling a little toward `droop`. Same piece, u just past the end.
 */
function fibres(O, fr, dir, { n, rand, piece, u, fw, col, lenMM = [1.2, 5], spread = 40, droop = null, r0 = [0.15, 0.4] }) {
  const T = mul(fr.T, dir);
  for (let k = 0; k < n; k++) {
    const ph = TAU * rand(), rho = 0.85 * Math.sqrt(rand()), L = (lenMM[0] + (lenMM[1] - lenMM[0]) * rand()) * MM;
    const S = add(add(fr.c, mul(T, -0.0004)), add(mul(fr.U, rho * fr.a * Math.cos(ph)), mul(fr.W, rho * fr.b * Math.sin(ph))));
    const side = unit(add(mul(fr.U, Math.cos(ph)), mul(fr.W, Math.sin(ph)))), sp = spread * D2R * (0.3 + 0.7 * rand()) * rho;
    const d = unit(add(mul(T, Math.cos(sp)), mul(side, Math.sin(sp))));
    let q = unit(perp([rand() - 0.5, rand() - 0.5, rand() - 0.5], d));
    if (droop) q = unit(add(q, mul(unit(perp(droop, d)), 1.2)));
    const curl = 0.25 + 0.5 * rand(), r = (r0[0] + (r0[1] - r0[0]) * rand()) * MM, e1 = unit(perp(q, d)), e2 = cross(d, e1);
    const rings = [], i0 = O.idx.length;
    for (let j = 0; j <= 4; j++) {
      const x = j / 4, c = add(add(S, mul(d, x * L)), mul(q, x * x * L * curl)), rr = r * (1 - 0.8 * x), ids = [];
      for (let i = 0; i < 5; i++) { const f = TAU * i / 5; ids.push(O.v(add(c, add(mul(e1, rr * Math.cos(f)), mul(e2, rr * Math.sin(f)))), col(x), u, piece, fw)); }
      rings.push(ids);
    }
    for (let j = 0; j < 4; j++) quads(O, rings[j], rings[j + 1]);
    const tip = add(add(S, mul(d, 1.08 * L)), mul(q, 1.15 * L * curl));
    fan(O, rings[4], O.v(tip, col(1), u, piece, fw), true);
    fan(O, rings[0], O.v(add(S, mul(d, -r)), col(0), u, piece, fw), false);
    outward(O, i0);
  }
}

// colours (multiplied with the ligament colour): fresh blood on acute torn ends, pale scar on a chronic remnant
const BLOOD = [0.78, 0.33, 0.31], PALE = [0.97, 0.94, 0.86];
const hash3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
/** Smooth value noise 0 … 1 on a 1.5 mm lattice (blood blotches, not single dots). */
function blotch(p) {
  const q = [p[0] / 0.0015, p[1] / 0.0015, p[2] / 0.0015], i = q.map(Math.floor), f = q.map((x, k) => { const t = x - i[k]; return t * t * (3 - 2 * t); });
  let v = 0;
  for (let c = 0; c < 8; c++) { const dx = c & 1, dy = (c >> 1) & 1, dz = c >> 2; v += hash3(i[0] + dx, i[1] + dy, i[2] + dz) * (dx ? f[0] : 1 - f[0]) * (dy ? f[1] : 1 - f[1]) * (dz ? f[2] : 1 - f[2]); }
  return v;
}
const tint = (base, to, k) => [base[0] + (to[0] - base[0]) * k, base[1] + (to[1] - base[1]) * k, base[2] + (to[2] - base[2]) * k];

/**
 * Build a case's torn ACL in the scan frame as built.
 * info = acl.json; o = { hard(p) -> signed distance to bone (m), as built, or null; seed }.
 * Returns { geo: { pos, col, idx, u, piece, fw } (null for 'intact': the app keeps the atlas mesh), pieces: [...] }.
 * piece = { id, name, kind 'tent' | 'hinge' | 'fixed', line: [{ u, c, U, W, a, b, T }] (rest, as built), fw (femur weight
 *   of the line: number, or 'u' = its u), limMM / maxDeg, laxMM, end, tauS, A (hinge anchor), ramp (hinge weight 0 → 1 over
 *   u 0 … ramp), free (hinge: rest free-end point), wall (point to reach, or null) }
 */
export function buildAcl(caseDef, info, o = {}) {
  const B = new Band(info.acl), P = new Band(info.pcl), up = info.up, ant = info.ant, rand = rng(o.seed || 7);
  const L = B.L, ext = 0.0016 / L;                                     // attached ends run 1.6 mm on into the bone
  const id = caseDef.id, pieces = [], O = new Out();
  const lineOf = (F, s0, s1, uOf, n = 16) => Array.from({ length: n + 1 }, (_, j) => { const s = s0 + (s1 - s0) * j / n, f = F(s); return { u: uOf(s), ...f }; });
  if (id === 'intact') {
    pieces.push({ id: 'acl', name: 'ACL', kind: 'tent', line: lineOf(t => B.at(t), 0, 1, t => t, 20), fw: 'u', limMM: 2.5, end: 'firm', tauS: 0.05 });
    return { geo: null, pieces, band: B, pcl: P };
  }
  const acute = id !== 'acl_chronic';
  const colOf = freeEnd => (s, f, u, p) => {                          // acute: blood toward a torn end + blotches
    let c = acute ? WHITE : PALE;
    if (acute) { const e = freeEnd ? ss(0.5, 1, u) : 0, spot = p ? ss(0.62, 0.85, blotch(p)) : 0; c = tint(c, BLOOD, Math.max(0.75 * e * (0.6 + 0.4 * (p ? blotch(mul(p, 2.3)) : 1)), 0.4 * spot)); }
    return c;
  };
  /** Rest droop of a stump: turn it about A so that its free-end direction goes `deg` toward `toward` (built frame). */
  const droopOf = (A, free, toward, deg) => {
    const d = unit(sub(free, A)), k = unit(cross(d, unit(perp(toward, d))));
    return { k, ang: deg * D2R };
  };
  /** Frames of a straight-band stump s0 … s1 with an offset across the band (partial tear bundles) and its rest turn. */
  const stump = (s0, s1, sA, opts) => {
    const { off = 0, scaleA = 1, scaleB = 1, A, turn = null, ramp = 0.35 } = opts, sgn = s1 > sA ? 1 : -1;
    const uOf = s => (s - sA) / (s1 - sA);
    const w = s => ss(0, ramp, uOf(s));
    const F = s => {
      const f = B.at(s), dA = unit(perp(ant, f.T)), dP = cross(f.T, dA);
      const rA = radAlong(dA, f.U, f.W, f.a, f.b), rP = radAlong(dP, f.U, f.W, f.a, f.b);
      let c = add(f.c, mul(dA, off * rA)), U = dA, W = dP, a = rA * scaleA, b = rP * scaleB;
      if (!off) ({ U, W, a, b } = f);
      let T = mul(f.T, sgn);
      if (turn) { const ang = turn.ang * w(s); c = add(A, rotate(turn.k, ang, sub(c, A))); U = rotate(turn.k, ang, U); W = rotate(turn.k, ang, W); T = rotate(turn.k, ang, T); }
      return { c, T: mul(T, sgn), U, W: cross(mul(T, sgn), U), a, b };
    };
    return { F, uOf, w };
  };
  const nrOf = (s0, s1) => Math.max(6, Math.round(Math.abs(s1 - s0) * L / 0.00045));

  /** Add a torn stump: tube + dome + frayed fibres; returns its piece. */
  const addStump = ({ pid, name, s0, s1, sA, A, towards, deg, fwv, off = 0, scaleA = 1, scaleB = 1, nFib = 18, lenMM = [1.5, 5], maxDeg = 70, tauS = 1.2, laxMM = 4, ramp = 0.25 }) => {
    const free0 = B.at(s1).c, turn = towards ? droopOf(A, free0, towards, deg) : null;
    const S = stump(s0, s1, sA, { off, scaleA, scaleB, A, turn, ramp }), pi = pieces.length, col = colOf(1);
    tube(O, S.F, s0, s1, { nr: nrOf(s0, s1), cap0: 'flat', cap1: 'dome', piece: pi, u: S.uOf, fw: () => fwv, col: (s, f, p) => col(s, f, S.uOf(s), p), taper1: 0.22 });
    const fe = S.F(s1), fr = { ...fe, a: fe.a * 0.8, b: fe.b * 0.8 };
    fibres(O, fr, s1 > sA ? 1 : -1, { n: nFib, rand, piece: pi, u: 1.05, fw: fwv, col: x => tint(col(s1, 0, 1, fe.c), BLOOD, acute ? 0.35 + 0.4 * x : 0), lenMM, droop: turn ? mul(up, -1) : null });
    pieces.push({ id: pid, name, kind: 'hinge', A, ramp, line: lineOf(S.F, sA, s1, S.uOf, 12), fw: fwv, maxDeg, tauS, laxMM, free: fe.c });
    return pieces[pi];
  };

  if (id === 'acl_mid') {                                             // type III: torn at 55 % of the length
    addStump({ pid: 'tib', name: 'tibial stump', s0: -ext, s1: 0.53, sA: 0, A: B.at(0).c, towards: add(ant, mul(up, -0.35)), deg: 32, fwv: 0 });
    addStump({ pid: 'fem', name: 'femoral stump', s0: 1 + ext, s1: 0.68, sA: 1, A: B.at(1).c, towards: mul(up, -1), deg: 22, fwv: 1, nFib: 14, lenMM: [1.2, 4] });
  } else if (id === 'acl_fem') {                                      // type I: off the femur, lying back on the PCL
    const A = B.at(0).c, free = B.at(0.96).c;
    // the PCL point nearest the free end, then 1 mm off its surface on the ACL side: the stump's end rests there
    let best = null;
    for (let t = 0.25; t <= 0.9; t += 0.01) { const f = P.at(t), d = len(sub(f.c, free)); if (!best || d < best.d) best = { d, f, t }; }
    const toPcl = unit(perp(sub(A, best.f.c), best.f.T)), rP = radAlong(toPcl, best.f.U, best.f.W, best.f.a, best.f.b);
    const target = add(best.f.c, mul(toPcl, rP + 0.6 * Math.min(B.at(0.96).a, B.at(0.96).b) + 0.001));
    const t1 = fromTo(sub(free, A), sub(target, A)), deg = t1.a / D2R;
    const p = addStump({ pid: 'lig', name: 'torn ACL', s0: -ext, s1: 0.96, sA: 0, A, towards: rotate(t1.k, Math.PI / 2, unit(sub(free, A))), deg, fwv: 0,
      nFib: 16, lenMM: [1, 3.2], maxDeg: deg + 20, tauS: 1.5, ramp: 0.25 });
    p.wall = B.at(1).c; p.restDeg = deg; p.onPcl = { t: best.t, target };
    // wisps left on the lateral wall (fixed, follow the femur)
    const fr = B.at(1), n = cross(fr.T, fr.U), wi = pieces.length;
    fibres(O, { c: fr.c, T: mul(fr.T, -1), U: fr.U, W: n, a: fr.a * 0.6, b: fr.b * 0.7 }, 1,
      { n: 10, rand, piece: wi, u: 1, fw: 1, col: x => tint(WHITE, BLOOD, 0.5 + 0.3 * x), lenMM: [0.8, 2.2], spread: 55, r0: [0.12, 0.3] });
    pieces.push({ id: 'wall', name: 'wisps on the wall', kind: 'fixed', line: [], fw: 1 });
  } else if (id === 'acl_partial') {                                  // AM bundle torn, PL bundle intact (thinner, lax)
    const PL = stump(-ext, 1 + ext, 0, { off: -0.48, scaleA: 0.56, scaleB: 0.92 }), pi = pieces.length;
    tube(O, PL.F, -ext, 1 + ext, { nr: nrOf(-ext, 1 + ext), piece: pi, u: s => s, fw: s => clamp(s, 0, 1), col: (s, f, p) => colOf(false)(s, f, 0, p), grooves: 8 });
    pieces.push({ id: 'pl', name: 'PL bundle', kind: 'tent', line: lineOf(PL.F, 0, 1, t => t, 20), fw: 'u', limMM: 5, end: 'soft', laxMM: 4, tauS: 0.12 });
    addStump({ pid: 'amT', name: 'AM stump (tibial)', s0: -ext, s1: 0.47, sA: 0, A: B.at(0).c, towards: ant, deg: 18, fwv: 0, off: 0.48, scaleA: 0.56, scaleB: 0.92, nFib: 12, lenMM: [1.2, 4] });
    addStump({ pid: 'amF', name: 'AM stump (femoral)', s0: 1 + ext, s1: 0.64, sA: 1, A: B.at(1).c, towards: mul(up, -1), deg: 15, fwv: 1, off: 0.48, scaleA: 0.56, scaleB: 0.92, nFib: 10, lenMM: [1, 3.5] });
  } else if (id === 'acl_chronic') {                                  // healed onto the PCL: tibia -> PCL, thin and pale
    const T0 = B.at(0), fem = B.at(0.9).c;
    let best = null;
    for (let t = 0.35; t <= 0.85; t += 0.01) { const f = P.at(t), d = len(sub(f.c, fem)); if (!best || d < best.d) best = { d, f, t }; }
    const toAcl = unit(perp(sub(B.at(0.5).c, best.f.c), best.f.T)), rP = radAlong(toAcl, best.f.U, best.f.W, best.f.a, best.f.b);
    const Q = add(best.f.c, mul(toAcl, 0.4 * rP));                    // ends a little inside the PCL (grown onto it)
    const K = lerp(B.at(0.45).c, Q, 0.25);                             // sags a little toward the PCL
    const at = s => { const t = clamp(s, 0, 1), a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t; return add(add(mul(T0.c, a), mul(K, b)), mul(Q, c)); };
    const tan = s => unit(sub(at(Math.min(1, s + 0.01)), at(Math.max(0, s - 0.01))));
    const F = s => {
      const t = clamp(s, 0, 1), T = tan(t), c = s < 0 ? add(T0.c, mul(T0.T, s * L)) : s > 1 ? add(Q, mul(tan(1), (s - 1) * L)) : at(t);
      const f = B.at(clamp(t * 0.5, 0, 1)), U = unit(perp(f.U, T)), k = 0.95 - 0.4 * ss(0, 0.35, t) - 0.1 * ss(0.7, 1, t);
      return { c, T, U, W: cross(T, U), a: f.a * k, b: f.b * k * 0.95 };
    };
    const pi = pieces.length, fwQ = best.t;                            // the PCL end follows the PCL (its own weight there)
    tube(O, F, -ext, 1.04, { nr: nrOf(-ext, 1.04), piece: pi, u: s => s, fw: s => clamp(s, 0, 1) * fwQ, col: () => PALE, depth: 0.02, grooves: 6 });
    pieces.push({ id: 'scar', name: 'scarred remnant', kind: 'tent', line: lineOf(F, 0, 1, t => t, 20), fw: 'scar', fwQ, limMM: 6, end: 'soft', laxMM: 4, tauS: 0.2, onPcl: { t: best.t, Q } });
  }
  // rest shape: what the droop put into bone goes back out (0.3 mm clear); the attached ends stay in it
  if (o.hard) pushOut(O, o.hard, pieces);
  const geo = { pos: Float32Array.from(O.pos), col: Float32Array.from(O.col), idx: Uint32Array.from(O.idx), u: Float32Array.from(O.u), piece: Uint8Array.from(O.piece), fw: Float32Array.from(O.fw) };
  return { geo, pieces, band: B, pcl: P };
}

/** Rest geometry: vertices of turned stumps that lie in bone go back out along the bone normal (not their attached ends). */
function pushOut(O, hard, pieces) {
  for (let i = 0; i < O.n; i++) {
    const pc = pieces[O.piece[i]];
    if (!pc || pc.kind !== 'hinge' || O.u[i] < 0.15) continue;
    const p = outOf(hard, [O.pos[3 * i], O.pos[3 * i + 1], O.pos[3 * i + 2]]);
    O.pos[3 * i] = p[0]; O.pos[3 * i + 1] = p[1]; O.pos[3 * i + 2] = p[2];
  }
}
/** A point in bone (or closer than 0.3 mm) goes out along the gradient of hard (a few steps). */
export function outOf(hard, p, gap = 0.0003) {
  for (let it = 0; it < 5; it++) {
    const d = hard(p);
    if (!(d < gap)) return p;
    const h = 0.0004, g = [0, 1, 2].map(k => { const a = [...p], b = [...p]; a[k] += h; b[k] -= h; return hard(a) - hard(b); }), L = len(g);
    if (!(L > 0)) return p;
    p = add(p, mul(g, (gap + 0.00005 - d) / L));
  }
  return p;
}

// ---------- knee positions (box mode): femur move F (column-major 4×4 array) blended by the femur weight w ----------
/** p moved part way with the femur: p + (F·p − p)·w. */
export function blendPt(F, p, w) {
  if (!F || !(w > 0)) return p;
  const q = [F[0] * p[0] + F[4] * p[1] + F[8] * p[2] + F[12], F[1] * p[0] + F[5] * p[1] + F[9] * p[2] + F[13], F[2] * p[0] + F[6] * p[1] + F[10] * p[2] + F[14]];
  return lerp(p, q, w);
}
/** Direction through the blended linear part ((1 − w)·I + w·R). */
export function blendDir(F, v, w) {
  if (!F || !(w > 0)) return v;
  const q = [F[0] * v[0] + F[4] * v[1] + F[8] * v[2], F[1] * v[0] + F[5] * v[1] + F[9] * v[2], F[2] * v[0] + F[6] * v[1] + F[10] * v[2]];
  return lerp(v, q, w);
}
/** Inverse of blendDir: the built-frame direction that blends to v. */
export function unblendDir(F, v, w) {
  if (!F || !(w > 0)) return v;
  const m = [0, 1, 2].map(r => [0, 1, 2].map(c => (r === c ? 1 - w : 0) + w * F[c * 4 + r]));
  const det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  if (Math.abs(det) < 1e-9) return v;
  const inv = [[m[1][1] * m[2][2] - m[1][2] * m[2][1], m[0][2] * m[2][1] - m[0][1] * m[2][2], m[0][1] * m[1][2] - m[0][2] * m[1][1]],
    [m[1][2] * m[2][0] - m[1][0] * m[2][2], m[0][0] * m[2][2] - m[0][2] * m[2][0], m[0][2] * m[1][0] - m[0][0] * m[1][2]],
    [m[1][0] * m[2][1] - m[1][1] * m[2][0], m[0][1] * m[2][0] - m[0][0] * m[2][1], m[0][0] * m[1][1] - m[0][1] * m[1][0]]];
  return [0, 1, 2].map(r => (inv[r][0] * v[0] + inv[r][1] * v[1] + inv[r][2] * v[2]) / det);
}

/** Tent shape: 1 at the held place uh, 0 at both ends (a pulled cord, a little rounded). */
export function tentShape(u, uh) {
  if (!(u > 0 && u < 1)) return 0;
  const x = u <= uh ? u / Math.max(uh, 1e-6) : (1 - u) / Math.max(1 - uh, 1e-6);
  return 0.5 * x + 0.5 * Math.sin(Math.PI / 2 * x);
}

/**
 * The ACL of a case with the probe: piece states, the hook, events.
 * built = buildAcl(...). States: tent { D (m, built frame), uh }, hinge { k, ang (rad) }.
 */
export class AclModel {
  constructor(caseDef, built) {
    this.c = caseDef; this.pieces = built.pieces.map(p => ({ ...p })); this.band = built.band;
    this.reset();
  }
  reset() {
    for (const p of this.pieces) { p.D = [0, 0, 0]; p.uh = 0.5; p.k = [1, 0, 0]; p.ang = 0; p.maxMM = 0; p.endSaid = false; p.wallSaid = false; p.reached = false; }
    this.on = null; this.block = new Set(); this.laxSaid = false; this.taut = null; this.touches = 0; this.slips = 0; this.prevH = null;
  }
  /** Femur weight of a piece's line point. */
  fwOf(p, u) { return p.fw === 'u' ? clamp(u, 0, 1) : p.fw === 'scar' ? clamp(u, 0, 1) * p.fwQ : p.fw; }
  /** Hinge weight at u. */
  wOf(p, u) { return ss(0, p.ramp, u); }
  /** Built rest point q of piece p at param u -> where it is now (built frame). */
  movePt(p, q, u) {
    if (p.kind === 'tent') { const k = tentShape(u, p.uh); return k > 0 ? add(q, mul(p.D, k)) : q; }
    if (p.kind === 'hinge' && p.ang > 0) { const w = this.wOf(p, u); return w > 0 ? add(p.A, rotate(p.k, p.ang * w, sub(q, p.A))) : q; }
    return q;
  }
  moveDir(p, v, u) { return p.kind === 'hinge' && p.ang > 0 ? rotate(p.k, p.ang * this.wOf(p, u), v) : v; }
  /** The piece's line now: [{ u, c, T, U, W, a, b, w }] in the CURRENT frame (posed with F, or as built). */
  lineNow(p, F) {
    return p.line.map(s => {
      const w = this.fwOf(p, s.u), c = blendPt(F, this.movePt(p, s.c, s.u), w);
      const T = unit(blendDir(F, this.moveDir(p, s.T, s.u), w)), U = unit(perp(blendDir(F, this.moveDir(p, s.U, s.u), w), T));
      return { u: s.u, c, T, U, W: cross(T, U), a: s.a, b: s.b, w };
    });
  }
  /** How far piece p is moved (mm): tent = |D|; hinge = its free end's sweep. */
  movedMM(p) {
    if (p.kind === 'tent') return len(p.D) / MM;
    if (p.kind === 'hinge') return 2 * len(sub(p.free, p.A)) * Math.sin(p.ang / 2) / MM;
    return 0;
  }
  /** Most-moved piece { p, mm, maxMM } or null. */
  status() {
    let best = null;
    for (const p of this.pieces) if (p.kind !== 'fixed') { const mm = this.movedMM(p); if (!best || mm > best.mm || (mm === best.mm && p.maxMM > best.maxMM)) best = { p, mm, maxMM: p.maxMM }; }
    return best;
  }
  holding() { return this.on ? this.on.p : null; }
  /** Moved at all? (vertices need rewriting) */
  sig() { return this.pieces.map(p => `${p.D.map(x => x.toFixed(6))}|${p.uh.toFixed(3)}|${p.ang.toFixed(5)}|${p.k.map(x => x.toFixed(4))}`).join(';'); }

  /**
   * Where the hook meets piece p: over the hook samples H (current frame), the one that needs the biggest push.
   * side = the push direction held so far (null: new contact, each sample its own). Returns { need (m), u, X, T, n (push
   * direction, unit, across the line), w (femur weight there), e (lateral miss) } or null (no line).
   */
  contact(p, L, H, side) {
    const T0 = ACL_TRACK, last = L.length - 1;
    let best = null;
    for (const h of H) {
      let nb = null;
      for (let j = 0; j < last; j++) {
        const A = L[j], Bq = L[j + 1], e = sub(Bq.c, A.c), ee = dot(e, e), k0 = dot(sub(h, A.c), e) / ee;
        if (j === last - 1 && p.kind === 'hinge' && (k0 - 1) * Math.sqrt(ee) > 0.0005) continue;   // past the free end
        const k = clamp(k0, 0, 1), X = add(A.c, mul(e, k)), d = len(sub(h, X));
        if (!nb || d < nb.d) nb = { d, j, k, X };
      }
      if (!nb) continue;
      const A = L[nb.j], Bq = L[nb.j + 1], f = nb.k, T = unit(lerp(A.T, Bq.T, f)), U = unit(perp(lerp(A.U, Bq.U, f), T)), W = cross(T, U);
      const a = A.a + (Bq.a - A.a) * f, b = A.b + (Bq.b - A.b) * f, v = perp(sub(nb.X, h), T), vl = len(v);
      const sd = side ? unit(perp(side, T)) : vl > 1e-9 ? mul(v, 1 / vl) : U, ld = cross(T, sd);
      const s = dot(v, sd), e = Math.abs(dot(v, ld)), rs = radAlong(sd, U, W, a, b) + T0.rHook, rl = radAlong(ld, U, W, a, b) + T0.rHook;
      const need = e < rl ? rs * Math.sqrt(1 - (e / rl) ** 2) - s : -(e - rl) - Math.max(0, -s);
      const u = A.u + (Bq.u - A.u) * f;
      if (p.kind === 'hinge' && u < 0.1) continue;                     // next to its attachment a stump is held by the bone
      if (!best || need > best.need) best = { need, u, X: nb.X, T, n: sd, w: A.w + (Bq.w - A.w) * f, e, h };
    }
    return best;
  }

  /** Push piece p by `need` along n (current frame) at contact c. Returns how much it could NOT move (m). */
  push(p, c, F) {
    const db = unblendDir(F, mul(c.n, c.need), c.w);
    if (p.kind === 'tent') {
      const Tb = unit(p.line[Math.round(clamp(c.u, 0, 1) * (p.line.length - 1))].T), uc = clamp(c.u, 0.08, 0.92);
      const want = add(mul(p.D, tentShape(uc, p.uh)), perp(db, Tb)), L = len(want), max = p.limMM * MM;
      p.uh = uc;
      p.D = L > max ? mul(want, max / L) : want;
      return Math.max(0, L - max);
    }
    if (p.kind === 'hinge') {
      // the held point now (built), its arm from the attachment; turn the arm so the point moves by db (more turn where the
      // weight is small), added to the turn so far; at most maxDeg
      const s = p.line[Math.round(clamp(c.u, 0, 1) * (p.line.length - 1))], X = this.movePt(p, s.c, s.u), arm = sub(X, p.A);
      const w = Math.max(ACL_TRACK.minW, this.wOf(p, c.u)), t = fromTo(arm, add(arm, db));
      const da = Math.min(t.a / w, ACL_TRACK.stepDeg * D2R);           // a stump does not snap round in one frame
      const q = qToAA(qMul(qAA(t.k, da), qAA(p.k, p.ang))), max = p.maxDeg * D2R;
      p.k = q.k; p.ang = Math.min(q.a, max);
      return Math.max(0, q.a - max) * len(sub(p.free, p.A));
    }
    return 0;
  }

  /**
   * One frame. g = { tip, corner } of the hook in the CURRENT frame (scan, posed knee) or null; F = femur move (box-mode
   * knee position) or null; busy = the probe holds something else (a torn meniscus). Returns events:
   * [{ kind: 'hook' | 'release' | 'slip' | 'end' | 'lax' | 'wall', piece, mm }].
   */
  update(g, dt, F = null, busy = false) {
    const T0 = ACL_TRACK, ev = [];
    const H = g ? Array.from({ length: 13 }, (_, i) => lerp(g.corner, g.tip, i / 12)) : null;
    for (const p of this.pieces) {                                     // spring / settle back
      const k = Math.exp(-dt / (p.tauS || 1));
      if (p.kind === 'tent' && len(p.D) > 0) p.D = len(p.D) * k < 2e-6 ? [0, 0, 0] : mul(p.D, k);
      if (p.kind === 'hinge' && p.ang > 0 && p !== (this.on && this.on.p)) p.ang = p.ang * k < 1e-4 ? 0 : p.ang * k;
    }
    if (this.on && (!H || busy)) { ev.push({ kind: 'release', piece: this.on.p.id }); this.on = null; }
    if (this.on) {
      // let go = the hook is clear of the piece (plain distance); else it pushes along the side it came from
      const o = this.on, p = o.p, L = this.lineNow(p, F), near = this.contact(p, L, H, null), c = this.contact(p, L, H, o.side);
      if (!near || !c || near.need < -T0.releaseM) { ev.push({ kind: 'release', piece: p.id }); this.on = null; }
      else {
        if (c.need > 0) {
          const cut = this.push(p, c, F);
          if (cut > T0.slipM) { ev.push({ kind: 'slip', piece: p.id }); this.on = null; this.block.add(p); this.slips++; }
          else if (p.kind === 'tent' && cut > 0 && !p.endSaid && len(p.D) >= p.limMM * MM - T0.endTolM) {
            p.endSaid = true; ev.push({ kind: 'end', piece: p.id, mm: p.limMM, end: p.end });
            if (p.end === 'firm') this.taut = p.limMM;
          }
        }
      }
    }
    const lines = new Map();
    const lineOf = p => { if (!lines.has(p)) lines.set(p, this.lineNow(p, F)); return lines.get(p); };
    if (H) for (const p of [...this.block]) { const c = this.contact(p, lineOf(p), H, null); if (!c || c.need < -0.0003) this.block.delete(p); }
    if (!this.on && H && !busy) {                                      // a new touch: the hook meets a piece
      let pick = null;
      for (const p of this.pieces) {
        if (p.kind === 'fixed' || !p.line.length || this.block.has(p)) continue;
        const c = this.contact(p, lineOf(p), H, null);
        if (c && c.need > 0 && (!pick || c.need > pick.c.need)) pick = { p, c };
      }
      if (pick) {
        // push direction: from where the hook came (last frame's point), else straight out of the piece
        let n = pick.c.n;
        if (this.prevH) { const hp = this.prevH[H.indexOf(pick.c.h)] || null; if (hp) { const v = perp(sub(pick.c.X, hp), pick.c.T); if (len(v) > 1e-6) n = unit(v); } }
        this.on = { p: pick.p, side: n };
        this.touches++;
        pick.p.endSaid = false; pick.p.wallSaid = false;
        ev.push({ kind: 'hook', piece: pick.p.id });
        const c = this.contact(pick.p, this.lineNow(pick.p, F), H, n);
        if (c && c.need > 0) this.push(pick.p, c, F);
      }
    }
    this.prevH = H;
    for (const p of this.pieces) {                                     // most moved, lax, back at the wall
      const mm = this.movedMM(p);
      if (mm > p.maxMM) p.maxMM = mm;
      if (p.laxMM && !this.laxSaid && mm >= p.laxMM) { this.laxSaid = true; ev.push({ kind: 'lax', piece: p.id, mm }); }
      if (p.wall && p.kind === 'hinge') {
        const end = this.movePt(p, p.free, 1), d = len(sub(end, p.wall)) / MM;
        p.wallMM = d;
        if (d <= ACL_TRACK.wallMM && !p.wallSaid) { p.wallSaid = true; p.reached = true; ev.push({ kind: 'wall', piece: p.id, mm: d }); }
      }
    }
    return ev;
  }
}

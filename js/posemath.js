// Box mode step 3: knee positions (plain JS, no three.js, so Node tests can import it). Metres, the knee SCAN frame
// (the atlas as built = the Sawbones at ~90° flexion = the "rest" pose). The tibia stays where it is; this module says
// where the FEMUR and the PATELLA go for a position. 4×4 matrices are column-major arrays (like three.js Matrix4.elements).
//
// Model (simple, tunable, not a full knee kinematics model):
// - Flexion axis = line through the centres of circles fitted to the posterior medial and lateral femoral condyles
//   (sagittal plane), i.e. the "flexion facet" centres. The femur turns about it.
// - Contact: after turning, the femur slides along the tibial axis until the femoral surface sits on the tibia + menisci
//   with the same smallest gap as in the scan (no new overlap, no new gap).
// - Balance + valgus / varus: the femur tilts about an anterior-posterior line through the contact of the CLOSED
//   compartment until (medial gap − lateral gap) is the scan's value + the set opening (0 = balanced like the scan:
//   both compartments in contact, e.g. in extension; + mm = medial opens (valgus); − mm = lateral opens (varus)).
// - Patella: rides on the femur. It turns about the flexion axis (in the femur's frame) so the patellar tendon (inferior
//   pole -> tibial tubercle) keeps its length, and moves toward / away from that axis so it sits on the trochlea with the
//   same gap as in the scan. Of the two tendon solutions, the one nearest a turn of 0.7 × the femur's turn (backwards)
//   is used: the patella flexes on the femur about 0.7 × as much as the knee flexes.
// - LEVEL (v24.0, default): the Sawbones scan sits with its femur turned ~8° on the tibia (the ropes allow it), so the
//   lateral condyle is 5–7 mm off the plateau at 90° ("lateral compartment too roomy"). With inp.level the gaps are
//   measured femoral cartilage -> TIBIAL cartilage only (tibDist without menisci) and both sides must have the closer
//   side's scan gap: the femur turns back until both condyles sit on the tibia like the medial one. The menisci are then
//   squashed out of the femur where it presses on them (js/parts.js squashMenisci). Normal knee at 90°: the lateral side
//   opens only under varus stress (6.7 ± 1.9 mm, Tokuhara 2004, JBJS Br 86:1133) = the figure-of-4 position here.
export const PAT_RATIO = 0.7;

const DEG = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mulS = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 1e-12 ? mulS(a, 1 / l) : [0, 0, 0]; };

// ---------- positions ----------
export const POSE_IDS = ['flex90', 'ext', 'valgus', 'fig4'];
export const POSE_NAMES = { flex90: '90° flexion', ext: 'Full extension', valgus: 'Valgus (opens medial)', fig4: 'Figure-of-4 (opens lateral)' };
export const POSE_SHORT = { flex90: '90°', ext: 'Extension', valgus: 'Valgus', fig4: 'Figure-of-4' };
export const POSE_DEFAULTS = { id: 'flex90', valgusMM: 4, varusMM: 4, valgusFlexDeg: 25 };
export const ANIM_S = 1;   // a change of position takes ~1 s

/** Target of a position: { flex (degrees), open (mm; + = medial opens, − = lateral opens), turn (0..1, figure-of-4 turn
 *  of the whole knee in the box) }. restFlex = the flexion of the scan (the "90°" position is exactly the scan). */
export function poseParams(id, cfg, restFlex) {
  if (id === 'ext') return { flex: 0, open: 0, turn: 0 };
  if (id === 'valgus') return { flex: cfg.valgusFlexDeg, open: cfg.valgusMM, turn: 0 };
  if (id === 'fig4') return { flex: restFlex, open: -cfg.varusMM, turn: 1 };
  return { flex: restFlex, open: 0, turn: 0 };
}
/** Smooth step between two parameter sets, k = 0..1 (eased). */
export function lerpParams(a, b, k) {
  const e = k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k);
  return { flex: a.flex + (b.flex - a.flex) * e, open: a.open + (b.open - a.open) * e, turn: a.turn + (b.turn - a.turn) * e };
}

// ---------- 4×4 helpers (column-major) ----------
export const I4 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mul4(A, B) {
  const C = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    C[c * 4 + r] = A[r] * B[c * 4] + A[4 + r] * B[c * 4 + 1] + A[8 + r] * B[c * 4 + 2] + A[12 + r] * B[c * 4 + 3];
  }
  return C;
}
export const apply4 = (M, p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]];
export const dir4 = (M, v) => [M[0] * v[0] + M[4] * v[1] + M[8] * v[2], M[1] * v[0] + M[5] * v[1] + M[9] * v[2], M[2] * v[0] + M[6] * v[1] + M[10] * v[2]];
/** Inverse of a rigid (rotation + shift) matrix. */
export function invRigid(M) {
  const t = [M[12], M[13], M[14]];
  const R = [M[0], M[4], M[8], M[1], M[5], M[9], M[2], M[6], M[10]];   // Rᵀ, column-major
  return [R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0,
    -(R[0] * t[0] + R[3] * t[1] + R[6] * t[2]), -(R[1] * t[0] + R[4] * t[1] + R[7] * t[2]), -(R[2] * t[0] + R[5] * t[1] + R[8] * t[2]), 1];
}
export const shift4 = v => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, v[0], v[1], v[2], 1];
/** Turn by `ang` radians about the line through p with unit direction d (right hand rule). */
export function rotLine(p, d, ang) {
  const c = Math.cos(ang), s = Math.sin(ang), C = 1 - c, [x, y, z] = d;
  const R = [c + x * x * C, y * x * C + z * s, z * x * C - y * s, 0,
    x * y * C - z * s, c + y * y * C, z * y * C + x * s, 0,
    x * z * C + y * s, y * z * C - x * s, c + z * z * C, 0, 0, 0, 0, 1];
  const Rp = dir4(R, p);
  R[12] = p[0] - Rp[0]; R[13] = p[1] - Rp[1]; R[14] = p[2] - Rp[2];
  return R;
}
export const isI4 = M => M.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-12);

/** Least-squares circle through 2D points [[x, y], …] (Kåsa fit). { cx, cy, r, rmsMM } or null. */
export function fitCircle2(pts) {
  if (pts.length < 5) return null;
  // x² + y² + D x + E y + F = 0 -> normal equations
  let a11 = 0, a12 = 0, a13 = 0, a22 = 0, a23 = 0, b1 = 0, b2 = 0, b3 = 0;
  for (const [x, y] of pts) {
    const z = -(x * x + y * y);
    a11 += x * x; a12 += x * y; a13 += x; a22 += y * y; a23 += y; b1 += x * z; b2 += y * z; b3 += z;
  }
  const n = pts.length, A = [[a11, a12, a13], [a12, a22, a23], [a13, a23, n]], b = [b1, b2, b3];
  const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d = det(A);
  if (Math.abs(d) < 1e-30) return null;
  const col = k => A.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)));
  const D = det(col(0)) / d, E = det(col(1)) / d, F = det(col(2)) / d;
  const cx = -D / 2, cy = -E / 2, r2 = cx * cx + cy * cy - F;
  if (!(r2 > 0)) return null;
  const r = Math.sqrt(r2), rms = Math.sqrt(pts.reduce((s, [x, y]) => s + (Math.hypot(x - cx, y - cy) - r) ** 2, 0) / n);
  return { cx, cy, r, rmsMM: rms * 1000 };
}

/** Every k-th point of a flat [x,y,z,…] array, as [[x,y,z], …], keeping at most `max` points (and those passing keep()). */
function pick(V, max, keep = null) {
  const all = [];
  for (let i = 0; i < V.length; i += 3) { const p = [V[i], V[i + 1], V[i + 2]]; if (!keep || keep(p, i / 3)) all.push(p); }
  if (all.length <= max) return all;
  const step = all.length / max, out = [];
  for (let k = 0; k < max; k++) out.push(all[Math.floor(k * step)]);
  return out;
}

/**
 * Build the knee model once (atlas loaded). inp:
 *   tib { J, e2 (medial), u (proximal), e1 (anterior) } — tibia frame (js/boxmath.js tibiaFrame), scan frame
 *   cartV, cartN — femoral cartilage vertex positions / normals (flat arrays); femV — femur bone vertices
 *   tibV — tibia bone vertices; patV — patella + patellar cartilage vertices AS PLACED (patella sliders applied); patCartV
 *   tibDist(x,y,z) — distance to tibia + cartilage + menisci (m) (with level: tibia + cartilage only);
 *   femDist(x,y,z) — distance to the femur + cartilage AS BUILT; level — balance both condyles (see LEVEL above)
 * Returns the model, or { error } when a part of it cannot be found.
 */
export function buildPoseModel(inp) {
  const { tib } = inp, J = tib.J;
  const rel = p => { const q = sub(p, J); return [dot(q, tib.e2), dot(q, tib.u), dot(q, tib.e1)]; };   // [medial, proximal, anterior]
  // 1. flexion axis: posterior condyles (facing down at 90°), one circle per condyle in the sagittal plane
  const sides = { m: [], l: [] };
  for (let i = 0; i < inp.cartV.length; i += 3) {
    const n = unit([inp.cartN[i], inp.cartN[i + 1], inp.cartN[i + 2]]);
    if (dot(n, tib.u) > -0.3) continue;                       // keep surfaces facing the tibia (down at 90°)
    const r = rel([inp.cartV[i], inp.cartV[i + 1], inp.cartV[i + 2]]);
    if (r[0] > 0.008) sides.m.push(r); else if (r[0] < -0.008) sides.l.push(r);
  }
  const centre = {};
  for (const k of ['m', 'l']) {
    // a thin sagittal slice (±3 mm) through the middle of the condyle: points from its whole width would fall inside the circle
    const mls = sides[k].map(r => r[0]).sort((a, b) => a - b), mid = mls[Math.floor(mls.length / 2)];
    sides[k] = sides[k].filter(r => Math.abs(r[0] - mid) < 0.003);
    const c = fitCircle2(sides[k].map(r => [r[2], r[1]]));   // (anterior, proximal)
    if (!c || c.r < 0.008 || c.r > 0.06) return { error: `flexion axis: the ${k === 'm' ? 'medial' : 'lateral'} condyle circle was not found` };
    const ml = sides[k].reduce((s, r) => s + r[0], 0) / sides[k].length;
    centre[k] = { p: add(J, add(add(mulS(tib.e2, ml), mulS(tib.u, c.cy)), mulS(tib.e1, c.cx))), r: c.r, rmsMM: c.rmsMM, n: sides[k].length };
  }
  const axis = { p: mulS(add(centre.m.p, centre.l.p), 0.5), d: unit(sub(centre.m.p, centre.l.p)) };
  // 2. femur shaft direction (toward the hip) from the farthest 15 % of femur vertices; rest flexion; turn direction
  const fv = pick(inp.femV, 6000).map(p => ({ p, r: len(sub(p, axis.p)) })).sort((a, b) => b.r - a.r);
  const far = fv.slice(0, Math.max(10, Math.floor(fv.length * 0.15))).map(o => o.p);
  const hip = unit(sub(mulS(far.reduce(add, [0, 0, 0]), 1 / far.length), axis.p));
  const flexOf = h => { const hs = sub(h, mulS(axis.d, dot(h, axis.d))); return Math.atan2(-dot(hs, tib.e1), dot(hs, tib.u)) / DEG; };
  const restFlex = flexOf(hip);
  const sgn = flexOf(dir4(rotLine(axis.p, axis.d, DEG), hip)) > restFlex ? 1 : -1;
  // 3. femur surface samples near the joint (cartilage + bone within 45 mm of the joint centre), by side
  const near = p => len(sub(p, J)) < 0.045;
  const S = [...pick(inp.cartV, 1500, near), ...pick(inp.femV, 900, near)].map(p => ({ p, med: rel(p)[0] >= 0 }));
  const Sfast = S.filter((_, i) => i % 4 === 0);
  const m = { tib, axis, centre, hip, restFlex, sgn, S, Sfast, tibDist: inp.tibDist, femDist: inp.femDist };
  m.g0 = gaps(m, I4(), S);
  m.level = !!inp.level;
  if (m.level) {                                      // both condyles sit like the closer one (see LEVEL above)
    m.g0scan = m.g0;
    const g = Math.min(m.g0.med, m.g0.lat);
    m.g0 = { med: g, lat: g, all: g };
  }
  // 4. patella: tubercle (front of the tibia 12–50 mm below the joint centre, near the middle), inferior pole, tendon
  let T = null, best = -Infinity;
  for (let i = 0; i < inp.tibV.length; i += 3) {
    const p = [inp.tibV[i], inp.tibV[i + 1], inp.tibV[i + 2]], r = rel(p);
    if (Math.abs(r[0]) < 0.012 && r[1] < -0.012 && r[1] > -0.05 && r[2] > best) { best = r[2]; T = p; }
  }
  if (T && inp.patV && inp.patV.length) {
    const PV = pick(inp.patV, 4000);
    let P0 = PV[0];
    for (const p of PV) if (len(sub(p, T)) < len(sub(P0, T))) P0 = p;
    const Pc = mulS(PV.reduce(add, [0, 0, 0]), 1 / PV.length), q = sub(Pc, axis.p);
    const rho = unit(sub(q, mulS(axis.d, dot(q, axis.d))));
    const PS = pick(inp.patCartV && inp.patCartV.length ? inp.patCartV : inp.patV, 300);
    m.pat = { T, P0, Lt: len(sub(P0, T)), rho, PS };
    m.pat.g0 = patGap(m, 0, 0);
  }
  return m;
}

/** Smallest gap (m) of the femur samples (moved by F) to the tibia + menisci: { all, med, lat }. */
export function gaps(m, F, S = m.S) {
  let med = Infinity, lat = Infinity;
  for (const s of S) {
    const q = apply4(F, s.p), d = m.tibDist(q[0], q[1], q[2]);
    if (s.med) { if (d < med) med = d; } else if (d < lat) lat = d;
  }
  return { all: Math.min(med, lat), med, lat };
}

/** Patella relative to the femur (femur's own frame): turn phi about the flexion axis after a radial shift r. */
const patRel = (m, phi, r) => mul4(rotLine(m.axis.p, m.axis.d, phi), shift4(mulS(m.pat.rho, r)));
/** Smallest gap (m) of the patellar cartilage to the femur, in the femur's own frame. */
function patGap(m, phi, r) {
  const M = patRel(m, phi, r);
  let g = Infinity;
  for (const p of m.pat.PS) { const q = apply4(M, p); g = Math.min(g, m.femDist(q[0], q[1], q[2])); }
  return g;
}

/** Slide the femur along the tibial axis so the given side(s) sit with the scan's gap. */
function settle(m, F, S, side) {
  for (let it = 0; it < 4; it++) {
    const g = gaps(m, F, S), now = g[side], want = m.g0[side];
    if (!Number.isFinite(now)) break;
    const d = want - now;
    if (Math.abs(d) < 2e-5) break;
    F = mul4(shift4(mulS(m.tib.u, d)), F);
  }
  return F;
}

/**
 * Femur and patella matrices for parameters { flex, open } (degrees, mm). fast = fewer samples (during the animation).
 * prevPhi = the patella turn (radians) of the last frame (keeps the same solution; null = start from 0.7 × the knee). Returns
 * { F (femur: as built -> posed), P (patella: as placed -> posed), flexDeg, gapMM { med, lat }, openMM (medial − lateral
 * gap vs the scan), phi (radians), phiDeg, patShiftMM, tendonErrMM }.
 */
export function solvePose(m, prm, { fast = false, prevPhi = null } = {}) {
  const S = fast ? m.Sfast : m.S;
  // 1. flexion about the axis, then sit on the tibia
  const turn = m.sgn * (prm.flex - m.restFlex) * DEG;
  let F = rotLine(m.axis.p, m.axis.d, turn);
  F = settle(m, F, S, 'all');
  // 2. balance / valgus / varus: (medial − lateral gap) − the scan's = prm.open (mm). Tilt about the closed side's contact
  //    along the tibia's AP axis, then sit that side down again.
  const want = prm.open / 1000, rest = m.g0.med - m.g0.lat;
  const diff = G => G.med - G.lat - rest;
  const g1 = gaps(m, F, S);
  let openMM = diff(g1) * 1000;
  if (Math.abs(diff(g1) - want) > 5e-5) {
    // closed side: the side that must touch (valgus: lateral; varus: medial; balance: the side touching now)
    const closed = want > 0 ? 'lat' : want < 0 ? 'med' : (g1.med - m.g0.med < g1.lat - m.g0.lat ? 'med' : 'lat');
    let C = null, cd = Infinity;
    for (const s of S) {
      if ((s.med ? 'med' : 'lat') !== closed) continue;
      const q = apply4(F, s.p), d = m.tibDist(q[0], q[1], q[2]);
      if (d < cd) { cd = d; C = q; }
    }
    const tilt = a => settle(m, mul4(rotLine(C, m.tib.e1, a), F), S, closed);
    const h = a => diff(gaps(m, tilt(a), S)) - want;
    let a0 = 0, h0 = diff(g1) - want, a1 = -h0 / 0.04, h1 = h(a1);
    if (Math.abs(h1) > Math.abs(h0)) { a1 = -a1; h1 = h(a1); }   // wrong way: the other direction
    for (let it = 0; it < 8 && Math.abs(h1) > 2e-5 && h1 !== h0; it++) {
      const a2 = a1 - h1 * (a1 - a0) / (h1 - h0);
      a0 = a1; h0 = h1; a1 = a2; h1 = h(a1);
    }
    F = tilt(a1);
    openMM = (h1 + want) * 1000;
  }
  const g = gaps(m, F, S), hipNow = dir4(F, m.hip), hs = sub(hipNow, mulS(m.axis.d, dot(hipNow, m.axis.d)));
  const out = { F, P: F, flexDeg: Math.atan2(-dot(hs, m.tib.e1), dot(hs, m.tib.u)) / DEG, gapMM: { med: g.med * 1000, lat: g.lat * 1000 }, openMM, phiDeg: 0, tendonErrMM: 0 };
  // 3. patella: keep the tendon length (turn phi) and the trochlea gap (radial shift r)
  if (m.pat) {
    const { T, P0, Lt } = m.pat;
    const f = (phi, r) => len(sub(apply4(mul4(F, patRel(m, phi, r)), P0), T)) - Lt;
    const guess = prevPhi === null ? -PAT_RATIO * turn : prevPhi;   // the patella turns back on the femur ~0.7 × the knee
    // turn that keeps the tendon length for a radial shift r: the root of f nearest the guess (2° scan ±120°, then bisection)
    const rootPhi = r => {
      let best = null;
      for (let k = -60; k < 60; k++) {
        const a = guess + k * 2 * DEG, b = a + 2 * DEG, fa = f(a, r), fb = f(b, r);
        if (!(fa === 0 || fa * fb < 0)) continue;
        let lo = a, hi = b, flo = fa;
        for (let it = 0; it < 30; it++) { const mid = (lo + hi) / 2, fm = f(mid, r); if (flo * fm <= 0) hi = mid; else { lo = mid; flo = fm; } }
        const root = (lo + hi) / 2;
        if (best === null || Math.abs(root - guess) < Math.abs(best - guess)) best = root;
      }
      return best;
    };
    // radial shift r so the patella sits on the femur with the scan's gap (secant; the tendon turn is solved inside)
    const G = r => { const ph = rootPhi(r); return { ph, g: ph === null ? NaN : patGap(m, ph, r) - m.pat.g0 }; };
    let r0 = 0, A = G(0), phi = A.ph === null ? guess : A.ph, r = 0;
    if (A.ph !== null && Math.abs(A.g) > 2e-5) {
      let r1 = -A.g, B = G(r1);
      for (let it = 0; it < 8 && B.ph !== null && Math.abs(B.g) > 2e-5 && B.g !== A.g; it++) {
        const r2 = r1 - B.g * (r1 - r0) / (B.g - A.g);
        r0 = r1; A = B; r1 = r2; B = G(r1);
      }
      if (B.ph !== null) { phi = B.ph; r = r1; }
    }
    out.P = mul4(F, patRel(m, phi, r));
    out.phi = phi; out.phiDeg = phi / DEG;
    out.tendonErrMM = f(phi, r) * 1000;
    out.patShiftMM = r * 1000;
  }
  return out;
}

/**
 * Part of a femur move, for tissue between the bones: turn by w × the femur's turn about `pivot` (the flexion axis point)
 * and shift by w × how far the pivot moved. w = 0: as built, w = 1: F exactly. Bends the capsule around the knee instead
 * of pulling it straight through the joint (a straight blend of two far-apart places would).
 */
export function partialPose(F, pivot, w) {
  if (w <= 0) return I4();
  if (w >= 1) return F.slice();
  // rotation part of F -> quaternion -> slerp from identity
  const m00 = F[0], m01 = F[4], m02 = F[8], m10 = F[1], m11 = F[5], m12 = F[9], m20 = F[2], m21 = F[6], m22 = F[10];
  const tr = m00 + m11 + m22;
  let qw, qx, qy, qz;
  if (tr > 0) { const S = Math.sqrt(tr + 1) * 2; qw = 0.25 * S; qx = (m21 - m12) / S; qy = (m02 - m20) / S; qz = (m10 - m01) / S; }
  else if (m00 > m11 && m00 > m22) { const S = Math.sqrt(1 + m00 - m11 - m22) * 2; qw = (m21 - m12) / S; qx = 0.25 * S; qy = (m01 + m10) / S; qz = (m02 + m20) / S; }
  else if (m11 > m22) { const S = Math.sqrt(1 + m11 - m00 - m22) * 2; qw = (m02 - m20) / S; qx = (m01 + m10) / S; qy = 0.25 * S; qz = (m12 + m21) / S; }
  else { const S = Math.sqrt(1 + m22 - m00 - m11) * 2; qw = (m10 - m01) / S; qx = (m02 + m20) / S; qy = (m12 + m21) / S; qz = 0.25 * S; }
  const half = Math.acos(Math.min(1, Math.abs(qw))), sgn = qw < 0 ? -1 : 1, sh = Math.sin(half);
  const axis = sh > 1e-9 ? [sgn * qx / sh, sgn * qy / sh, sgn * qz / sh] : [1, 0, 0];
  const R = rotLine(pivot, axis, 2 * half * w);                       // partial turn about the pivot
  const moved = apply4(F, pivot);                                     // where the pivot went
  return mul4(shift4(mulS(sub(moved, pivot), w)), R);
}
/** partialPose for weights 0, 1/n, …, 1 (a table, so thousands of vertices are cheap). */
export function partialTable(F, pivot, n = 64) { return Array.from({ length: n + 1 }, (_, k) => partialPose(F, pivot, k / n)); }

/** How much a scan point follows the femur (0 = stays with the tibia, 1 = moves with the femur), from its distances to
 *  the two bones as built: dT / (dT + dF). Used for soft tissue, ligaments and targets not on a bone. */
export function femurWeight(dT, dF) {
  const a = Math.max(0, Math.abs(dT)), b = Math.max(0, Math.abs(dF));
  if (dF <= 0) return 1;
  if (dT <= 0) return 0;
  return a + b > 0 ? a / (a + b) : 0.5;
}
/** A rest point moved part way (weight w) with the femur: partialPose about the pivot. */
export function blendPoint(F, p, w, pivot = [0, 0, 0]) {
  if (w <= 0) return p;
  return apply4(w >= 1 ? F : partialPose(F, pivot, w), p);
}

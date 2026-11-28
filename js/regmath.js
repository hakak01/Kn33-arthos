// Registration maths (plain JS, no three.js, so it can be tested in Node).
// A rigid transform T = { R: [9] row-major rotation, t: [3] metres } maps a point p in the SCAN (model) frame
// to the room: room = R·p + t. No scaling.
//  fitRigid  : Horn's quaternion method (Horn 1987, J Opt Soc Am A 4:629), weighted least squares.
//  scaleCheck: best-fit scale (Umeyama 1991), information only: is the scan's size right?
//  icp       : surface refine (Besl & McKay 1992), with the landmark pairs kept in the fit.

// ---------- small helpers ----------
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const norm = a => Math.hypot(a[0], a[1], a[2]);
export const mulMV = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
const mulMtV = (M, v) => [M[0] * v[0] + M[3] * v[1] + M[6] * v[2], M[1] * v[0] + M[4] * v[1] + M[7] * v[2], M[2] * v[0] + M[5] * v[1] + M[8] * v[2]];
const DEG = 180 / Math.PI;

/** Apply T to a scan point -> room point. */
export const apply = (T, p) => add(mulMV(T.R, p), T.t);
/** Room point -> scan point (inverse of T). */
export const applyInv = (T, q) => mulMtV(T.R, sub(q, T.t));

/** Eigen-decomposition of a symmetric n×n matrix (array of rows), Jacobi. Values ascending, unit vectors. */
export function eigSym(A) {
  const n = A.length, a = A.map(r => [...r]);
  const v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < n; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < n; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - s * y; v[k][q] = s * x + c * y; }
    }
  }
  return a.map((_, i) => ({ value: a[i][i], vector: v.map(r => r[i]) })).sort((x, y) => x.value - y.value);
}

/** Unit quaternion (w, x, y, z) -> row-major rotation. */
export function quatToR([w, x, y, z]) {
  return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
          2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
          2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
}

/** Angle (degrees) between two rotations. */
export function rotDiffDeg(A, B) {
  let tr = 0;
  for (let k = 0; k < 9; k++) tr += A[k] * B[k];
  return Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * DEG;
}

function centroid(P, w, W) {
  let c = [0, 0, 0];
  P.forEach((p, i) => { c = add(c, scale(p, w[i])); });
  return scale(c, 1 / W);
}

/** Spread of points across the line through them (m): small = points almost in a line. */
export function lineSpreadM(P) {
  const w = P.map(() => 1), c = centroid(P, w, P.length);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of P) { const d = sub(p, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j] / P.length; }
  return Math.sqrt(Math.max(0, eigSym(C)[1].value)); // 2nd biggest spread (RMS distance from the best line)
}

export const FIT_LIMITS = { minPoints: 3, minLineSpreadM: 0.005 };

/**
 * Best rigid fit of scan points P onto room points Q (Horn). Optional weights w.
 * Returns { ok, reason, T, errMM [per point], rmsMM, maxMM, worst (index), n }.
 */
export function fitRigid(P, Q, w = null) {
  const n = P.length;
  if (n < FIT_LIMITS.minPoints) return { ok: false, reason: `Need at least ${FIT_LIMITS.minPoints} dots (have ${n}).`, n };
  if (lineSpreadM(P) < FIT_LIMITS.minLineSpreadM) return { ok: false, reason: 'The dots are almost in a line. Use dots on both bones.', n };
  w = w || P.map(() => 1);
  const W = w.reduce((s, x) => s + x, 0);
  const cp = centroid(P, w, W), cq = centroid(Q, w, W);
  // S[j][k] = Σ w (p - cp)_j (q - cq)_k
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const a = sub(P[i], cp), b = sub(Q[i], cq);
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) S[j][k] += w[i] * a[j] * b[k];
  }
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  const q = eigSym(N)[3].vector;              // biggest eigenvalue -> best rotation
  const R = quatToR(q.map(x => x / Math.hypot(...q)));
  const t = sub(cq, mulMV(R, cp));
  const T = { R, t };
  return { ok: true, reason: '', T, n, ...errors(T, P, Q) };
}

/** Distance (mm) between each fitted scan point and its room point. */
export function errors(T, P, Q) {
  const errMM = P.map((p, i) => norm(sub(apply(T, p), Q[i])) * 1000);
  const rmsMM = Math.sqrt(errMM.reduce((s, e) => s + e * e, 0) / (errMM.length || 1));
  let worst = 0;
  errMM.forEach((e, i) => { if (e > errMM[worst]) worst = i; });
  return { errMM, rmsMM, maxMM: errMM.length ? errMM[worst] : 0, worst };
}

/** Best-fit scale room/scan with the rotation of T (Umeyama). 1.00 = scan size is right. */
export function scaleCheck(T, P, Q) {
  const w = P.map(() => 1), cp = centroid(P, w, P.length), cq = centroid(Q, w, Q.length);
  let num = 0, den = 0;
  P.forEach((p, i) => { const a = mulMV(T.R, sub(p, cp)); num += dot(sub(Q[i], cq), a); den += dot(a, a); });
  return den > 0 ? num / den : 1;
}

const median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
const rms = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / (a.length || 1));

export const ICP_LIMITS = { minPoints: 20, maxRounds: 40, outlierM: 0.005, landmarkShare: 0.2 };

/**
 * Surface refine (ICP). surf: room points touched on the bone. closest(p) -> nearest scan-surface point to scan point p.
 * start: T from the dot fit. dots: { P (scan), Q (room) } kept in the fit with landmarkShare (20 %) of the total weight,
 * so the scan cannot slide along smooth bone.
 * Returns { ok, reason, T, before/after surface RMS mm and mean mm (points within 5 mm), used, rounds, moveMM, turnDeg, dots: errors() after }.
 */
export function icp(surf, closest, start, dots = { P: [], Q: [] }) {
  const L = ICP_LIMITS;
  if (surf.length < L.minPoints) return { ok: false, reason: `Too few surface points (${surf.length}, need ${L.minPoints}). Touch more bone.` };
  const dist = T => surf.map(q => { const p = applyInv(T, q); return norm(sub(p, closest(p))); });
  const inl = d => d.filter(x => x <= L.outlierM);       // surface RMS: points within 5 mm only
  const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
  const before = inl(dist(start)), beforeMM = rms(before) * 1000, beforeMeanMM = mean(before) * 1000;
  let T = start, rounds = 0, used = 0;
  for (; rounds < L.maxRounds; rounds++) {
    // pairs: each room point with the nearest scan point (found in the scan frame)
    const pairs = surf.map(q => { const p = applyInv(T, q), c = closest(p); return { c, q, d: norm(sub(p, c)) }; });
    const thr = Math.min(L.outlierM, Math.max(3 * median(pairs.map(x => x.d)), 0.001));
    const kept = pairs.filter(x => x.d <= thr);
    used = kept.length;
    if (used < L.minPoints) return { ok: false, reason: 'Most surface points are far from the scan. Do the dot fit again first.' };
    const P = kept.map(x => x.c), Q = kept.map(x => x.q), w = kept.map(() => 1);
    if (dots.P.length) {
      const wd = (L.landmarkShare / (1 - L.landmarkShare)) * used / dots.P.length;
      dots.P.forEach((p, i) => { P.push(p); Q.push(dots.Q[i]); w.push(wd); });
    }
    const f = fitRigid(P, Q, w);
    if (!f.ok) return { ok: false, reason: f.reason };
    const dMove = norm(sub(f.T.t, T.t)) + 0.1 * rotDiffDeg(f.T.R, T.R) / DEG; // rough change
    T = f.T;
    if (dMove < 1e-5) { rounds++; break; }
  }
  const after = dist(T);
  const afterMM = rms(inl(after)) * 1000, afterMeanMM = mean(inl(after)) * 1000;
  // how far the refine moved the scan (at the centre of the dots, or of the surface points)
  const ref = dots.P.length ? dots.P : surf.map(q => applyInv(start, q));
  const c = scale(ref.reduce(add, [0, 0, 0]), 1 / ref.length);
  const moveMM = norm(sub(apply(T, c), apply(start, c))) * 1000;
  return { ok: true, reason: '', T, beforeMM, afterMM, beforeMeanMM, afterMeanMM, used, n: surf.length, rounds, moveMM, turnDeg: rotDiffDeg(T.R, start.R),
    dots: dots.P.length ? errors(T, dots.P, dots.Q) : null };
}

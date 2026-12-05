// NEW calibration maths (v29.0, plain JS, no three.js: Node tests use it). The OLD maths (js/calibmath.js) is not changed.
// A sample = one raw grip pose { R: [9] grip->room rotation, row-major, t: [3] grip position in the room (m) }.
// 1. Tip: algebraic pivot calibration. Unknowns x = [tip (grip frame), pivot (room)]; every pose gives R·tip − pivot = −t.
//    All poses stacked -> 6×6 normal equations, solved directly. Rod tip swirled in cone dimple A for 5 s.
// 2. Axis: the rod slides in and out of a snug straight tube. The tip points (R·tip + t) lie on the tube line;
//    its direction d (room) seen from the grip (Rᵀd) is the rod axis. Rolling the rod in the tube does not change Rᵀd.
// 3. True tip: the pivot is the CENTRE of the rounded rod end; the real end is one rod radius further along the axis.
import { eigSym3, swingDegFromMean } from './calibmath.js';   // reused, not changed

export const NEW_LIMITS = {
  recS: 5, minSamples: 40, minSwingDeg: 15, maxRmsMM: 1.5,         // tip: 5 s swirl, reject above 1.5 mm RMS
  minTravelMM: 20, strokeMM: 10, minRuns: 5, maxLineMM: 2, maxDirDeg: 2,   // axis: 3 × in + out = 6 runs (5 accepted)
  greenMM: 2, amberMM: 4,                                            // session check / compare colours
};

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const norm = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => scale(a, 1 / (norm(a) || 1));
const mulMV = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
const mulMtV = (M, v) => [M[0] * v[0] + M[3] * v[1] + M[6] * v[2], M[1] * v[0] + M[4] * v[1] + M[7] * v[2], M[2] * v[0] + M[5] * v[1] + M[8] * v[2]];
const rms = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / (a.length || 1));
const median = a => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)] || 0; };
const DEG = 180 / Math.PI;
export const distMM = (a, b) => norm(sub(a, b)) * 1000;

/** Row-major 3×3 rotation from a quaternion {x, y, z, w}. */
export function quatToR(q) {
  const { x, y, z, w } = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}

/** Solve A x = b (small dense system, Gauss-Jordan with partial pivoting). null if singular. */
function solveLinear(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** One algebraic pivot solve: [Σ RᵢᵀRᵢ  −ΣRᵢᵀ; −ΣRᵢ  N·I] [tip; pivot] = [−ΣRᵢᵀtᵢ; Σtᵢ]. */
function pivotAlg(samples) {
  const n = samples.length, A = Array.from({ length: 6 }, () => new Array(6).fill(0)), b = new Array(6).fill(0);
  for (let i = 0; i < 3; i++) { A[i][i] = n; A[i + 3][i + 3] = n; }   // RᵢᵀRᵢ = I
  for (const s of samples) {
    const Rt = mulMtV(s.R, s.t);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) { A[i][j + 3] -= s.R[j * 3 + i]; A[i + 3][j] -= s.R[i * 3 + j]; }   // −Rᵀ, −R
      b[i] -= Rt[i]; b[i + 3] += s.t[i];
    }
  }
  const x = solveLinear(A, b);
  if (!x) return null;
  const tip = x.slice(0, 3), pivot = x.slice(3);
  const res = samples.map(s => norm(sub(add(mulMV(s.R, tip), s.t), pivot)));
  return { tip, pivot, res };
}

/**
 * Tip by the algebraic pivot. Returns { ok, reason, tip (grip, m), pivot (room, m), rmsMM, maxMM, n, nTotal, swingDeg }.
 * One outlier pass (tip slipped / tracking glitch), like the old method. Rejected above NEW_LIMITS.maxRmsMM.
 */
export function solvePivotNew(samples) {
  const L = NEW_LIMITS, nTotal = samples.length;
  if (nTotal < L.minSamples) return { ok: false, reason: `Too few poses (${nTotal}): the controller was not seen. Try again.`, nTotal };
  const Rm = new Array(9).fill(0);
  for (const s of samples) for (let k = 0; k < 9; k++) Rm[k] += s.R[k] / nTotal;
  const swingDeg = swingDegFromMean(Rm);
  if (swingDeg < L.minSwingDeg) return { ok: false, reason: `Swirl wider: ${swingDeg.toFixed(0)}°, need ${L.minSwingDeg}° or more.`, nTotal, swingDeg };
  let r = pivotAlg(samples), n = nTotal;
  if (!r) return { ok: false, reason: 'Could not solve: swirl in a wider cone.', nTotal, swingDeg };
  const thr = Math.max(3 * median(r.res), 0.002);
  const kept = samples.filter((s, i) => r.res[i] <= thr);
  if (kept.length < nTotal && kept.length >= 0.8 * nTotal) { const r2 = pivotAlg(kept); if (r2) { r = r2; n = kept.length; } }
  const rmsMM = rms(r.res) * 1000, maxMM = Math.max(...r.res) * 1000;
  const out = { ok: true, reason: '', tip: r.tip, pivot: r.pivot, rmsMM, maxMM, n, nTotal, swingDeg };
  if (rmsMM > L.maxRmsMM) { out.ok = false; out.reason = `REJECTED: error ${rmsMM.toFixed(2)} mm (limit ${L.maxRmsMM} mm). Keep the tip deep in dimple A and swirl again.`; }
  return out;
}

/** Monotone runs of ≥ strokeMM along the slide (one "in" or one "out" = one run). */
export function countRuns(proj, strokeMM = NEW_LIMITS.strokeMM) {
  const h = strokeMM / 1000;
  let runs = 0, dir = 0, ext = proj[0], start = proj[0];
  for (const x of proj) {
    if (dir >= 0 && x > ext) ext = x; else if (dir <= 0 && x < ext) ext = x;
    if (dir === 0 && Math.abs(x - start) >= h) { dir = Math.sign(x - start); ext = x; runs = 1; }
    else if (dir !== 0 && (ext - x) * dir >= h) { dir = -dir; ext = x; runs++; }   // turned back by ≥ strokeMM
  }
  return runs;
}

/**
 * Rod axis from sliding in the tube. tip = calibrated tip (grip frame; any point on the rod axis works).
 * Returns { ok, reason, axis (unit, grip frame, controller -> tip), dirDeg, lineMM, travelMM, runs, n }.
 */
export function solveSlide(samples, tip) {
  const L = NEW_LIMITS, n = samples.length;
  if (n < 20) return { ok: false, reason: `Too short (${n} poses). Hold the trigger while you slide.`, n };
  const pts = samples.map(s => add(mulMV(s.R, tip), s.t));
  const c = scale(pts.reduce(add, [0, 0, 0]), 1 / n);
  const C = new Array(9).fill(0);
  for (const p of pts) { const v = sub(p, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i * 3 + j] += v[i] * v[j] / n; }
  const d = unit(eigSym3(C)[2].vector);                          // biggest spread = the tube line (room)
  const proj = pts.map(p => dot(sub(p, c), d));
  const travelMM = (Math.max(...proj) - Math.min(...proj)) * 1000;
  const lineMM = rms(pts.map((p, i) => norm(sub(sub(p, c), scale(d, proj[i]))))) * 1000;   // off the line
  const runs = countRuns(proj);
  const dirs = samples.map(s => mulMtV(s.R, d));                // the tube direction seen from the grip
  let axis = unit(dirs.reduce(add, [0, 0, 0]));
  const sign = dot(axis, tip) < 0 ? -1 : 1;                     // the axis points from the controller to the tip
  axis = scale(axis, sign);
  const dirDeg = rms(dirs.map(w => Math.acos(Math.min(1, Math.abs(dot(unit(w), axis)))) * DEG));
  const out = { ok: true, reason: '', axis, dirDeg, lineMM, travelMM, runs, n };
  if (travelMM < L.minTravelMM) { out.ok = false; out.reason = `Slide further: ${travelMM.toFixed(0)} mm, need ${L.minTravelMM} mm or more.`; }
  else if (runs < L.minRuns) { out.ok = false; out.reason = `Only ${runs} slides seen: slide in and out 3 times (6 slides) while holding the trigger.`; }
  else if (dirDeg > L.maxDirDeg || lineMM > L.maxLineMM) { out.ok = false; out.reason = `Not a clean slide (direction ${dirDeg.toFixed(1)}°, off the line ${lineMM.toFixed(1)} mm). Hold the block still, do not tilt the rod in the tube.`; }
  return out;
}

/** True tip = pivot (centre of the rounded end) + radius along the axis. All in the grip frame, metres. */
export const trueTip = (pivotTip, axis, radiusMM) => add(pivotTip, scale(unit(axis), radiusMM / 1000));

/** Colour word for a gap in mm: green ≤ 2, amber 2–4, red > 4. */
export const gapGrade = mm => (mm <= NEW_LIMITS.greenMM ? 'green' : mm <= NEW_LIMITS.amberMM ? 'amber' : 'red');

/** Scan point -> room with a registration { R row-major, t }. And back. */
export const scanToRoom = (T, p) => add(mulMV(T.R, p), T.t);
export const roomToScan = (T, q) => mulMtV(T.R, sub(q, T.t));

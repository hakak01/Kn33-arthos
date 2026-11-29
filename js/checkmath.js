// Step 8 accuracy check maths (plain JS, no three.js; tested in tests/check.test.mjs).
// 1. Dot check: the pencil dots are touched again; each touch is compared with where the SAVED registration puts that
//    dot in the room. Pass = RMS ≤ limit and no dot over 1.5 × limit.
//    Drift = the best rigid move from "where the dots should be" to "where they were touched": if most of the error is
//    one common shift / turn, the knee (or the headset's room tracking) moved since the registration.
// 2. Pivot check: tip in a dent, swing the controller (as in the tip calibration). The SAVED tip should stay on one
//    point in the room; a new pivot fit tells how far the real tip is from the saved one (rod moved in its clamp?).
// Code in metres; results in mm and degrees.
import { fitRigid, apply, rotDiffDeg } from './regmath.js';
import { solvePivot } from './calibmath.js';

export const CHECK_LIMITS = {
  limitMM: 3,          // default pass limit (RMS of the dot errors); the Check tab changes it (1–5 mm)
  worstFactor: 1.5,    // no single dot may be over 1.5 × the limit
  minDots: 3,          // fewest dots for a check (and for the drift fit)
  driftMM: 2,          // common shift of the dots ≥ this = drift warning
  driftDeg: 2,         // or a common turn ≥ this
  growMM: 1,           // RMS grew this much since the first check of the same registration = drift warning
  tipGoodMM: 1.5, tipOkMM: 3,   // pivot check: spread of the saved tip while swinging (like the calibration)
  tipMovedMM: 2,       // pivot check: new tip this far from the saved one = recalibrate
};

const norm = a => Math.hypot(a[0], a[1], a[2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const rms = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / (a.length || 1));
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/**
 * Compare touched dots with the saved registration.
 * @param P scan points of the touched dots (metres, scan frame)
 * @param Q touched room points (same order)
 * @param T saved registration, scan -> room { R row-major, t }
 * @param limitMM pass limit
 * @returns { ok, reason, n, errMM[], meanMM, rmsMM, maxMM, worst, pass, drift: { shiftMM, turnDeg, leftMM } | null, driftWarn }
 */
export function checkDots(P, Q, T, limitMM = CHECK_LIMITS.limitMM) {
  const L = CHECK_LIMITS, n = P.length;
  if (n < L.minDots) return { ok: false, reason: `Touch at least ${L.minDots} dots (have ${n}).`, n };
  const pred = P.map(p => apply(T, p));                       // where the saved fit says each dot is
  const errMM = pred.map((p, i) => norm(sub(Q[i], p)) * 1000);
  const rmsMM = rms(errMM), meanMM = errMM.reduce((s, x) => s + x, 0) / n;
  let worst = 0;
  errMM.forEach((e, i) => { if (e > errMM[worst]) worst = i; });
  const maxMM = errMM[worst];
  const pass = rmsMM <= limitMM && maxMM <= limitMM * L.worstFactor;
  // drift: best rigid move pred -> Q. shift = mean distance each dot moves under it, turn = its angle,
  // left = RMS that remains after it (touch noise + scan / calibration error, not drift)
  let drift = null;
  const f = fitRigid(pred, Q);
  if (f.ok) {
    const shiftMM = pred.reduce((s, p) => s + norm(sub(apply(f.T, p), p)), 0) / n * 1000;
    drift = { shiftMM, turnDeg: rotDiffDeg(f.T.R, I3), leftMM: f.rmsMM };
  }
  const driftWarn = !!drift && (drift.shiftMM >= L.driftMM || drift.turnDeg >= L.driftDeg);
  return { ok: true, reason: '', n, errMM, meanMM, rmsMM, maxMM, worst, pass, drift, driftWarn };
}

/**
 * Drift over time: the first saved check of the same registration vs the newest one.
 * @param results saved checks [{ regStamp, rmsMM, time }], oldest first
 * @param regStamp the registration in use
 * @returns { n, firstRmsMM, lastRmsMM, growMM, minutes, warn } or null (fewer than 2 checks of this registration)
 */
export function driftTrend(results, regStamp) {
  const mine = results.filter(r => r.kind === 'dots' && r.regStamp === regStamp && Number.isFinite(r.rmsMM));
  if (mine.length < 2) return null;
  const a = mine[0], b = mine[mine.length - 1], growMM = b.rmsMM - a.rmsMM;
  return { n: mine.length, firstRmsMM: a.rmsMM, lastRmsMM: b.rmsMM, growMM,
    minutes: (b.time - a.time) / 60000, warn: growMM >= CHECK_LIMITS.growMM };
}

/**
 * Pivot check: samples { R [9] row-major grip -> room, t [3] } with the tip resting in a dent.
 * @param tipM saved tip (grip frame, metres)
 * @returns { ok, reason, savedRmsMM, savedMaxMM, newRmsMM, movedMM, newTip, swingDeg, n, grade: 'good'|'fair'|'poor', moved }
 */
export function pivotCheck(samples, tipM) {
  const L = CHECK_LIMITS;
  const fit = solvePivot(samples);                         // also checks: enough samples, wide enough swing
  if (!fit.ok && !fit.tip) return { ok: false, reason: fit.reason };
  // the SAVED tip in the room for every sample: it should stay on one point
  const pts = samples.map(s => [0, 1, 2].map(k => s.R[k * 3] * tipM[0] + s.R[k * 3 + 1] * tipM[1] + s.R[k * 3 + 2] * tipM[2] + s.t[k]));
  const c = [0, 1, 2].map(k => pts.reduce((s, p) => s + p[k], 0) / pts.length);
  const d = pts.map(p => norm(sub(p, c)) * 1000);
  const savedRmsMM = rms(d), savedMaxMM = Math.max(...d);
  const movedMM = norm(sub(fit.tip, tipM)) * 1000;
  const grade = savedRmsMM < L.tipGoodMM ? 'good' : savedRmsMM < L.tipOkMM ? 'fair' : 'poor';
  return { ok: true, reason: fit.ok ? '' : fit.reason, fitOk: fit.ok, savedRmsMM, savedMaxMM, newRmsMM: fit.rmsMM,
    movedMM, newTip: fit.tip, swingDeg: fit.swingDeg, n: samples.length, grade, moved: movedMM >= L.tipMovedMM };
}

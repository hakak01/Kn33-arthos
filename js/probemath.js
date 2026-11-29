// Probe hook geometry (plain JS, no three.js, so it can be tested on its own). Metres, grip frame.
// The pivot calibration gives the hook TIP. The shaft direction is MEASURED (two touches on the shaft with the scope tip,
// shaftFromTouches) or, if not measured, guessed as grip point -> tip. The last HOOK_LEN_M is bent 90° (the hook).
// hookDeg turns the hook about the shaft (0 = points down in the grip frame).
import { eigSym3 } from './calibmath.js';
export const HOOK_LEN_M = 0.005;     // hook leg of a real arthroscopic probe: about 3–5 mm
export const SHAFT_D_M = 0.003;      // shaft diameter 3 mm
export const TIP_R_M = 0.0007;       // hook tip radius

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };

/** { d: shaft direction (towards the tip), h: direction the hook points, corner: where the shaft bends, tip }.
 *  axis = measured shaft direction (grip frame), or null = guess from the grip point to the tip. */
export function hookFrame(tip, hookDeg = 0, legM = HOOK_LEN_M, axis = null) {
  const d = axis ? unit(axis) : Math.hypot(...tip) < 1e-6 ? [0, 0, -1] : unit(tip);
  let h = [0, -1, 0];                                   // start: grip "down", made square to the shaft
  const k = dot(h, d);
  h = [h[0] - k * d[0], h[1] - k * d[1], h[2] - k * d[2]];
  h = Math.hypot(...h) < 0.1 ? unit([1 - d[0] * d[0], -d[0] * d[1], -d[0] * d[2]]) : unit(h);
  const a = hookDeg * Math.PI / 180, c = cross(d, h);   // h ⟂ d: turn about d
  h = unit(h.map((x, i) => x * Math.cos(a) + c[i] * Math.sin(a)));
  return { d, h, corner: tip.map((x, i) => x - legM * h[i]), tip: [...tip] };
}

export const SHAFT_MIN_APART_MM = 40;   // the two touches must be at least this far apart (direction error ~1 mm / 40 mm ≈ 1.4°)

/**
 * Shaft direction from two points touched on the shaft (grip frame, metres): near = close to the hook, far = close to the
 * clamp. Returns { ok, reason, axis (unit, far -> near = towards the tip), apartMM, tipOffMM (calibrated tip's distance
 * from the touched line: expect about 5–10 mm = hook leg + shaft and scope radius), guessDeg (angle to the old guess) }.
 */
export function shaftFromTouches(near, far, tip) {
  const v = near.map((x, i) => x - far[i]), apartMM = Math.hypot(...v) * 1000;
  if (apartMM < SHAFT_MIN_APART_MM) return { ok: false, apartMM, reason: `Touches only ${apartMM.toFixed(0)} mm apart: need ${SHAFT_MIN_APART_MM} mm. Touch one near the hook, one near the clamp.` };
  const axis = unit(v), w = tip.map((x, i) => x - far[i]), along = dot(w, axis);
  const tipOffMM = Math.hypot(...w.map((x, i) => x - along * axis[i])) * 1000;
  const g = Math.hypot(...tip) < 1e-6 ? [0, 0, -1] : unit(tip);
  const guessDeg = Math.acos(Math.max(-1, Math.min(1, dot(g, axis)))) * 180 / Math.PI;
  const out = { ok: true, reason: '', axis, apartMM, tipOffMM, guessDeg };
  if (along < 0) { out.ok = false; out.reason = 'Wrong order: touch near the HOOK first, then near the clamp.'; }
  else if (tipOffMM > 20) { out.ok = false; out.reason = `The tip is ${tipOffMM.toFixed(0)} mm from the touched line: touch the shaft itself (and calibrate the tip first).`; }
  return out;
}

/** Turn vector v about the grip X axis (tilt, + = shaft goes up) then about Y (turn, + = shaft goes right). */
export function tiltTurn(v, tiltDeg, turnDeg) {
  const a = tiltDeg * Math.PI / 180, b = -turnDeg * Math.PI / 180;
  const y = v[1] * Math.cos(a) - v[2] * Math.sin(a), z = v[1] * Math.sin(a) + v[2] * Math.cos(a);
  return [v[0] * Math.cos(b) + z * Math.sin(b), y, -v[0] * Math.sin(b) + z * Math.cos(b)];
}

// ---------- Phase 2: 3-landmark check on the ATLAS knee (js/probecheck.js) ----------
// Three spots on hard surfaces (cartilage) of the atlas knee, scan frame mm, found by tools/parts/probemarks.mjs.
// Each faces a different way (up, front, side), so together they test the probe tip in all 3 directions. All on the femur,
// reachable at 90° flexion (the lateral plateau was tried: only ~1.7 mm room for a 3 mm probe under the condyle).
// n = outward surface normal there (the app measures it again from the SDF at the touch).
export const PROBE_MARKS = [
  { name: 'Trochlear groove', short: 'Trochlea', p: [-1.1, -7.3, -6.9], n: [-0.12, 0.89, 0.43],
    hint: 'Deepest point of the groove at the front of the femur, just above the patella.' },
  { name: 'Medial femoral condyle', short: 'Med. condyle', p: [18.2, -33.2, 14.1], n: [-0.03, -0.03, 1],
    hint: 'Front-most point of the medial condyle (at 90° it faces you), in the middle of the condyle.' },
  { name: 'Lateral wall of the notch', short: 'Notch wall', p: [-9.4, -28.0, 6.3], n: [0.92, -0.09, 0.39],
    hint: 'Inner side of the LATERAL condyle, front part of the notch (where the ACL starts). It faces the middle.' },
];
// gapMM: the tip may be this far off the virtual surface. spotMM: this far from the marked spot (found by eye).
// The calibrated tip is the CENTRE of the hook's round end, so on a surface it sits about TIP_R_M above it.
// sameMM: probe and scope gaps at the same spot closer than this = "off the same way" (registration).
export const MARK_LIMITS = { gapMM: 2, spotMM: 5, minMarks: 2, sameMM: 1, maxShiftMM: 8, minEig: 0.25 };

const rmsOf = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / (a.length || 1));

/**
 * Grade the landmark touches.
 * @param rows [{ gapMM, spotMM, scope: { gapMM, spotMM } | null }] (only the touched landmarks)
 * @returns { ok, reason, n, gapRmsMM, maxGapMM, maxSpotMM, pass, nScope, scopeRmsMM, diffRmsMM, cause, advice }
 *   cause: '' (pass) | 'probe' (probe off, scope fine) | 'registration' (both off the same way) | 'both' | 'spot' | 'unknown'
 */
export function gradeMarks(rows) {
  const L = MARK_LIMITS, n = rows.length;
  if (n < L.minMarks) return { ok: false, n, reason: `Touch at least ${L.minMarks} spots with the probe (have ${n}).` };
  const gaps = rows.map(r => r.gapMM), gapRmsMM = rmsOf(gaps);
  const maxGapMM = Math.max(...gaps.map(Math.abs)), maxSpotMM = Math.max(...rows.map(r => r.spotMM));
  const pass = maxGapMM <= L.gapMM && maxSpotMM <= L.spotMM;
  const both = rows.filter(r => r.scope);
  const scopeRmsMM = both.length ? rmsOf(both.map(r => r.scope.gapMM)) : null;
  const diffRmsMM = both.length ? rmsOf(both.map(r => r.gapMM - r.scope.gapMM)) : null;
  let cause = '', advice = 'The probe tip lies on the virtual surface: probe + registration are good.';
  if (!pass) {
    // the probe is off the surface: is the scope (same spots) on it? yes = probe calibration; no = registration
    // (both off the same way) or both (they also differ by > 1 mm). Probe on the surface but far from the spots = 'spot'.
    if (maxGapMM <= L.gapMM) cause = 'spot';
    else if (both.length >= L.minMarks) {
      const scopeOff = Math.max(...both.map(r => Math.abs(r.scope.gapMM))) > L.gapMM;
      const differ = Math.max(...both.map(r => Math.abs(r.gapMM - r.scope.gapMM))) > L.sameMM;
      cause = !scopeOff ? 'probe' : differ ? 'both' : 'registration';
    } else cause = 'unknown';
    advice = {
      probe: 'The SCOPE is on the surface but the probe is not: probe calibration is off. Press "Apply tip shift" or calibrate the probe again.',
      registration: 'Scope and probe are off the SAME way: the registration is off. Register again (or Point refine on the Register tab).',
      both: 'Scope and probe are both off, differently: calibrate the probe, then register again.',
      spot: 'The tip is on the surface but far from the marked spot: the knee is shifted along the bone. Register again.',
      unknown: 'Touch the same spots with the SCOPE tip too (right trigger) to tell if the probe or the registration is off.',
    }[cause];
  }
  return { ok: true, reason: '', n, gapRmsMM, maxGapMM, maxSpotMM, pass, nScope: both.length, scopeRmsMM, diffRmsMM, cause, advice };
}

/**
 * Probe tip shift (grip frame) that best removes the surface gaps.
 * If the measured tip is off by d (grip frame), a touch on a real surface reads gap ≈ (Rᵀn)·d (R = grip rotation, n = surface normal).
 * @param rows [{ a: Rᵀn (unit, grip frame), bMM: gap to remove (mm) }]
 * @returns { ok, reason, shiftMM [x,y,z] to ADD to the tip, sizeMM, dirs (how many directions could be measured: 1–3),
 *   beforeMM, afterMM (RMS of the gaps before / after the shift) }
 *   Directions the touches cannot see (all normals nearly parallel in the grip frame) are left at 0.
 */
export function tipShift(rows) {
  const L = MARK_LIMITS;
  if (rows.length < 3) return { ok: false, reason: 'Needs all 3 spots touched with the probe.' };
  const M = [0, 0, 0, 0, 0, 0, 0, 0, 0], g = [0, 0, 0];
  for (const r of rows) for (let i = 0; i < 3; i++) { g[i] += r.a[i] * r.bMM; for (let j = 0; j < 3; j++) M[i * 3 + j] += r.a[i] * r.a[j]; }
  const d = [0, 0, 0];
  let dirs = 0;
  eigSym3(M).forEach(({ value: lam, vector: v }) => {
    if (lam < L.minEig) return;                         // this direction is not seen by the touches
    const c = dot(v, g) / lam;
    for (let i = 0; i < 3; i++) d[i] += c * v[i];
    dirs++;
  });
  const shiftMM = d.map(x => -x), sizeMM = Math.hypot(...d);
  const beforeMM = rmsOf(rows.map(r => r.bMM)), afterMM = rmsOf(rows.map(r => r.bMM - dot(r.a, d)));
  const out = { ok: true, reason: '', shiftMM, sizeMM, dirs, beforeMM, afterMM };
  if (!dirs) { out.ok = false; out.reason = 'Touch the spots with the probe held at different angles.'; }
  else if (sizeMM > L.maxShiftMM) { out.ok = false; out.reason = `Shift ${sizeMM.toFixed(1)} mm is too big: calibrate the probe again.`; }
  return out;
}

/** The probe as used (grip frame): calibrated tip + fine shift; shaft direction (measured, else grip point -> tip)
 *  turned by the fine angles about the tip; lenM = drawn shaft length. p = settings.probe. */
export function effective(p) {
  const tip = p.tipM.map((x, i) => x + p.adjMM[i] / 1000);
  const d0 = p.hasAxis ? unit(p.axis) : Math.hypot(...p.tipM) < 1e-6 ? [0, 0, -1] : unit(p.tipM);
  return { tip, axis: unit(tiltTurn(d0, p.adjDeg[0], p.adjDeg[1])), lenM: p.hasAxis ? p.lenM : Math.max(0.05, Math.hypot(...p.tipM)) };
}

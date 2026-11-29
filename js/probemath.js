// Probe hook geometry (plain JS, no three.js, so it can be tested on its own). Metres, grip frame.
// The pivot calibration gives the hook TIP. The shaft direction is MEASURED (two touches on the shaft with the scope tip,
// shaftFromTouches) or, if not measured, guessed as grip point -> tip. The last HOOK_LEN_M is bent 90° (the hook).
// hookDeg turns the hook about the shaft (0 = points down in the grip frame).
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

/** The probe as used (grip frame): calibrated tip + fine shift; shaft direction (measured, else grip point -> tip)
 *  turned by the fine angles about the tip; lenM = drawn shaft length. p = settings.probe. */
export function effective(p) {
  const tip = p.tipM.map((x, i) => x + p.adjMM[i] / 1000);
  const d0 = p.hasAxis ? unit(p.axis) : Math.hypot(...p.tipM) < 1e-6 ? [0, 0, -1] : unit(p.tipM);
  return { tip, axis: unit(tiltTurn(d0, p.adjDeg[0], p.adjDeg[1])), lenM: p.hasAxis ? p.lenM : Math.max(0.05, Math.hypot(...p.tipM)) };
}

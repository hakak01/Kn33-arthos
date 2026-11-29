// Probe hook geometry (plain JS, no three.js, so it can be tested on its own). Metres, grip frame.
// The pivot calibration gives the hook TIP. The shaft runs from the grip point to the tip; the last HOOK_LEN_M of it
// is bent 90° (the hook). hookDeg turns the hook about the shaft (0 = points down in the grip frame).
export const HOOK_LEN_M = 0.005;     // hook leg of a real arthroscopic probe: about 3–5 mm
export const SHAFT_D_M = 0.003;      // shaft diameter 3 mm
export const TIP_R_M = 0.0007;       // hook tip radius

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };

/** { d: shaft direction (grip point -> tip), h: direction the hook points, corner: where the shaft bends, tip } */
export function hookFrame(tip, hookDeg = 0, legM = HOOK_LEN_M) {
  const d = Math.hypot(...tip) < 1e-6 ? [0, 0, -1] : unit(tip);
  let h = [0, -1, 0];                                   // start: grip "down", made square to the shaft
  const k = dot(h, d);
  h = [h[0] - k * d[0], h[1] - k * d[1], h[2] - k * d[2]];
  h = Math.hypot(...h) < 0.1 ? unit([1 - d[0] * d[0], -d[0] * d[1], -d[0] * d[2]]) : unit(h);
  const a = hookDeg * Math.PI / 180, c = cross(d, h);   // h ⟂ d: turn about d
  h = unit(h.map((x, i) => x * Math.cos(a) + c[i] * Math.sin(a)));
  return { d, h, corner: tip.map((x, i) => x - legM * h[i]), tip: [...tip] };
}

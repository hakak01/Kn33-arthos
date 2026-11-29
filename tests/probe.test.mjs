// Node test: probe hook geometry. Run: node tests/probe.test.mjs
import { hookFrame, HOOK_LEN_M, shaftFromTouches, tiltTurn, effective } from '../js/probemath.js';
import { solvePivot } from '../js/calibmath.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(...a);
const tip = [0.02, -0.03, -0.2];
for (const deg of [0, 90, 180, 270]) {
  const f = hookFrame(tip, deg);
  ok(Math.abs(len(f.d) - 1) < 1e-9 && Math.abs(len(f.h) - 1) < 1e-9 && Math.abs(dot(f.d, f.h)) < 1e-9, `hook ${deg}°: shaft and hook square, unit vectors`);
  ok(Math.abs(len(f.corner.map((x, i) => f.tip[i] - x)) - HOOK_LEN_M) < 1e-9, `hook ${deg}°: hook leg ${HOOK_LEN_M * 1000} mm`);
}
ok(hookFrame(tip, 0).h[1] < -0.9, 'hook 0° points down');
ok(hookFrame(tip, 180).h[1] > 0.9, 'hook 180° points up');
const down = hookFrame([0, -0.2, 0], 0);  // shaft straight down: no division by zero
ok(Number.isFinite(down.h[0]) && Math.abs(dot(down.d, down.h)) < 1e-9, 'shaft along the "down" reference still gives a valid hook');
ok(hookFrame([0, 0, 0]).d[2] === -1, 'tip at the origin gives a valid direction');

// the pivot solver recovers a left-hand tip from a simulated swing (same solver the scope uses)
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const rotAA = (ax, a) => { const [x, y, z] = ax, c = Math.cos(a), s = Math.sin(a), C = 1 - c;
  return [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C]; };
const mv = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
const pivotPt = [0.3, 1.0, -0.4], samples = [];
for (let i = 0; i < 600; i++) {
  const ph = i / 600 * 8 * Math.PI, R = rotAA([Math.cos(ph), 0, Math.sin(ph)], 0.4);
  const r = mv(R, tip);
  samples.push({ R, t: [pivotPt[0] - r[0] + g() * 3e-4, pivotPt[1] - r[1] + g() * 3e-4, pivotPt[2] - r[2] + g() * 3e-4], time: i / 60 });
}
const r = solvePivot(samples);
ok(r.ok && Math.hypot(...r.tip.map((x, i) => x - tip[i])) * 1000 < 0.5 && r.rmsMM < 1, `pivot fit: tip within 0.5 mm (RMS ${r.rmsMM.toFixed(2)} mm)`);
// shaft direction from two touches
const ax = [0.1, -0.25, -0.96].map((x, _, a) => x / Math.hypot(...a));
const corner = tip.map((x, i) => x - 0.005 * hookFrame(tip, 0, HOOK_LEN_M, ax).h[i]);
const side = [0.0035, 0, 0];   // touches on the shaft surface, 3.5 mm off its centre line
const near = corner.map((x, i) => x - 0.01 * ax[i] + side[i]), far = corner.map((x, i) => x - 0.1 * ax[i] + side[i]);
const sh = shaftFromTouches(near, far, tip);
const angErr = Math.acos(Math.min(1, sh.axis.reduce((s, a, i) => s + a * ax[i], 0))) * 180 / Math.PI;
ok(sh.ok && angErr < 0.01 && Math.abs(sh.apartMM - 90) < 0.01, `shaft from 2 touches: direction error ${angErr.toFixed(3)}°, ${sh.apartMM.toFixed(0)} mm apart, tip ${sh.tipOffMM.toFixed(1)} mm off the line, guess was ${sh.guessDeg.toFixed(0)}° off`);
ok(!shaftFromTouches(far, near, tip).ok, 'wrong order (clamp first) is refused');
ok(!shaftFromTouches(near, near.map((x, i) => x + 0.02 * ax[i]), tip).ok, 'touches 20 mm apart are refused');
ok(!shaftFromTouches(near.map((x, i) => x + [0.05, 0, 0][i]), far.map((x, i) => x + [0.05, 0, 0][i]), tip).ok, 'touches 50 mm away from the tip are refused');
const hf = hookFrame(tip, 0, HOOK_LEN_M, ax);
ok(Math.abs(dot(hf.d, hf.h)) < 1e-9 && Math.abs(dot(hf.d, ax) - 1) < 1e-9, 'with a measured axis the hook stays square to it');

// fine adjust
const up = tiltTurn([0, 0, -1], 10, 0), right = tiltTurn([0, 0, -1], 0, 10);
ok(up[1] > 0.17 && Math.abs(up[0]) < 1e-9, `tilt +10° lifts the shaft (y ${up[1].toFixed(3)})`);
ok(right[0] > 0.17 && Math.abs(right[1]) < 1e-9, `turn +10° swings it right (x ${right[0].toFixed(3)})`);
const P = { tipM: [0.01, -0.02, -0.2], hasAxis: true, axis: [0, 0, -1], lenM: 0.15, adjDeg: [3, -2], adjMM: [1, -0.5, 2] };
const E = effective(P), ang = Math.acos(-E.axis[2]) * 180 / Math.PI;
ok(Math.abs(E.tip[0] - 0.011) < 1e-12 && Math.abs(E.tip[2] + 0.198) < 1e-12, 'tip shift in mm is added to the calibrated tip');
ok(Math.abs(ang - Math.hypot(3, 2)) < 0.05, `shaft turned ${ang.toFixed(2)}° by tilt 3° + turn −2°`);
const G = effective({ ...P, hasAxis: false, adjDeg: [0, 0], adjMM: [0, 0, 0] });
ok(Math.abs(G.lenM - Math.hypot(...P.tipM)) < 1e-12 && Math.abs(G.axis[2] + 0.997) < 0.01, 'no measured shaft: guess = grip point -> tip');

console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);

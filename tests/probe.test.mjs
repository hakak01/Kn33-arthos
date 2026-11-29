// Node test: probe hook geometry. Run: node tests/probe.test.mjs
import { hookFrame, HOOK_LEN_M } from '../js/probemath.js';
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
console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);

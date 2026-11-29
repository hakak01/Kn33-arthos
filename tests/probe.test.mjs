// Node test: probe hook geometry. Run: node tests/probe.test.mjs
import { hookFrame, HOOK_LEN_M, shaftFromTouches, tiltTurn, effective, PROBE_MARKS, MARK_LIMITS, gradeMarks, tipShift } from '../js/probemath.js';
import { parseSDF } from '../js/sdf.js';
import fs from 'fs';
import zlib from 'zlib';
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

// ---------- phase 2: 3-landmark check on the atlas knee ----------
{
const sdfFile = new URL('../models/atlas/joint_sdf.bin', import.meta.url);
if (fs.existsSync(sdfFile)) {
  const b = zlib.gunzipSync(fs.readFileSync(sdfFile)), F = parseSDF(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)).fields;
  const gaps = PROBE_MARKS.map(m => F.bones.dist(...m.p.map(x => x / 1000)) * 1000);
  ok(PROBE_MARKS.length === 3 && gaps.every(x => Math.abs(x) < 0.3), `3 spots, each on the atlas bone/cartilage surface (${gaps.map(x => x.toFixed(2)).join(', ')} mm)`);
  const men = PROBE_MARKS.map(m => Math.min(F.meniscus_m.dist(...m.p.map(x => x / 1000)), F.meniscus_l.dist(...m.p.map(x => x / 1000))) * 1000);
  ok(men.every(d => d > 3), `spots are clear of the menisci (${men.map(d => d.toFixed(1)).join(', ')} mm)`);
} else console.log('SKIP atlas SDF not found');
const nAng = (a, b) => Math.acos(dot(a, b) / len(a) / len(b)) * 180 / Math.PI;
ok(nAng(PROBE_MARKS[0].n, PROBE_MARKS[1].n) > 45 && nAng(PROBE_MARKS[1].n, PROBE_MARKS[2].n) > 45 && nAng(PROBE_MARKS[0].n, PROBE_MARKS[2].n) > 45, 'the spots face different ways (normals > 45° apart)');

const row = (g, s, sc) => ({ gapMM: g, spotMM: s, scope: sc === undefined ? null : { gapMM: sc, spotMM: s } });
let gr = gradeMarks([row(0.6, 1.5), row(0.9, 2), row(0.4, 3)]);
ok(gr.ok && gr.pass && !gr.cause, 'gaps 0.4–0.9 mm, spots ≤ 3 mm: PASS');
ok(!gradeMarks([row(0.6, 1)]).ok, 'one spot only: refused');
gr = gradeMarks([row(3.5, 1, 0.5), row(-2.8, 2, 0.7), row(2.6, 1, 0.3)]);
ok(!gr.pass && gr.cause === 'probe', 'probe off, scope on the surface: cause = probe calibration');
gr = gradeMarks([row(3.2, 2, 3.0), row(2.9, 2, 2.6), row(3.4, 2, 3.1)]);
ok(!gr.pass && gr.cause === 'registration', 'probe and scope off the same way: cause = registration');
gr = gradeMarks([row(0.5, 7, 0.4), row(0.7, 6, 0.6), row(0.6, 2, 0.5)]);
ok(!gr.pass && gr.cause === 'spot', 'on the surface but 6–7 mm from the spots: knee shifted along the bone');
gr = gradeMarks([row(3.5, 1), row(0.2, 1), row(0.3, 1)]);
ok(!gr.pass && gr.cause === 'unknown' && /SCOPE/.test(gr.advice), 'fail without scope touches: asks for scope touches');

// tip shift: a tip error d (grip frame) shows as gap = (Rᵀn)·d on each touch; the solver gives the shift back (−d)
const rotY = a => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];   // row-major
const rotX = a => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
const mulMt = (R, v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];
const unitV = v => v.map(x => x / len(v));
const d = [1.5, -1, 2];
const touches = PROBE_MARKS.map((m, i) => { const R = i === 1 ? rotY(0.4) : i === 2 ? rotX(-0.3) : rotY(-0.2); return mulMt(R, unitV(m.n)); });
let sh = tipShift(touches.map(a => ({ a, bMM: dot(a, d) })));
ok(sh.ok && sh.dirs === 3 && len(sh.shiftMM.map((x, i) => x + d[i])) < 0.01 && sh.afterMM < 0.01,
  `tip off by (1.5, −1, 2) mm: shift found (${sh.shiftMM.map(x => x.toFixed(2)).join(', ')}) mm, gaps ${sh.beforeMM.toFixed(2)} -> ${sh.afterMM.toFixed(2)} mm`);
sh = tipShift([0, 1, 2].map(() => ({ a: [0, 1, 0], bMM: 1.2 })));
ok(sh.ok && sh.dirs === 1 && Math.abs(sh.shiftMM[1] + 1.2) < 1e-9 && sh.shiftMM[0] === 0 && sh.shiftMM[2] === 0, 'all normals the same way: only that direction is shifted');
ok(!tipShift(touches.map(a => ({ a, bMM: dot(a, [9, 6, 0]) }))).ok, 'shift over 8 mm: refused (calibrate again)');
ok(!tipShift(touches.slice(0, 2).map(a => ({ a, bMM: 1 }))).ok, 'fewer than 3 spots: no shift');
ok(MARK_LIMITS.gapMM === 2 && MARK_LIMITS.spotMM === 5, 'limits: gap 2 mm, spot 5 mm');
}

console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);

// Node test: probe phase 6 triangulation maths (js/trimath.js).
//   node tests/tri.test.mjs
import { TRI, DRILL, inPicture, arrowOf, lineClear, axisAngle, TriStats, TriDrill } from '../js/trimath.js';
import { PROBE_MARKS } from '../js/probemath.js';
import { STOPS } from '../js/tourmath.js';

let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const near = (a, b, e) => Math.abs(a - b) <= e;
const D2R = Math.PI / 180;

// ---------- where in the picture ----------
const at = (deg, clockDeg, mm) => {   // camera frame: looking along −z; clockDeg 0 = up, 90 = right
  const r = mm / 1000, a = deg * D2R, c = clockDeg * D2R;
  return [r * Math.sin(a) * Math.sin(c), r * Math.sin(a) * Math.cos(c), -r * Math.cos(a)];
};
let r = inPicture(at(0, 0, 10), 50);
ok(r.why === '' && near(r.mm, 10, 1e-6) && near(r.deg, 0, 1e-6), 'straight ahead 10 mm: in the picture, 0° off centre');
r = inPicture(at(40, 90, 15), 50);
ok(r.why === '' && near(r.deg, 40, 1e-6) && r.clock === 3 && arrowOf(r.clock) === '→', `40° to the right: in view, 3 o'clock → (${r.clock})`);
ok(inPicture(at(30, 0, 15), 50).clock === 12 && inPicture(at(30, 180, 15), 50).clock === 6 && inPicture(at(30, 270, 15), 50).clock === 9,
  "up = 12, down = 6, left = 9 o'clock");
ok(inPicture(at(49, 90, 15), 50).why === 'edge', '49° off with a 100° lens: outside the round picture (2° edge)');
ok(inPicture(at(100, 90, 15), 50).why === 'behind', 'beside / behind the lens: not in view');
ok(inPicture(at(10, 0, 80), 50).why === 'far' && inPicture(at(10, 0, 0.5), 50).why === 'close', 'too far (80 mm) / too close (0.5 mm)');

// ---------- line of sight (a ball of bone, radius 5 mm, at the origin) ----------
const ball = (x, y, z) => Math.hypot(x, y, z) - 0.005;
ok(!lineClear(ball, [-0.02, 0, 0], [0.02, 0, 0]), 'line through the ball: blocked');
ok(lineClear(ball, [-0.02, 0.007, 0], [0.02, 0.007, 0]), 'line 2 mm beside the ball: clear');
ok(lineClear(ball, [-0.02, 0, 0], [-0.0055, 0, 0]), 'target 0.5 mm off the surface (last 1.5 mm not checked): clear');
ok(near(axisAngle([0, 0, 1], [1, 0, 1]), 45, 1e-9) && near(axisAngle([1, 0, 0], [-1, 0, 0]), 180, 1e-9), 'axis angle 45° / 180°');

// ---------- session stats (72 frames a second) ----------
const fps = 72, dt = 1 / fps;
const run = (st, s, f, t0) => { let t = t0; for (let i = 0; i < Math.round(s * fps); i++) { t += dt; st.update({ touchMM: 1, gapMM: null, tip: null, ...f(t), t }); } return t; };
let st = new TriStats(), t = 0;
t = run(st, 1, () => ({ active: false }), t);
ok(st.summary().activeS === 0, 'not active (probe outside the knee): the clock does not run');
t = run(st, 2, () => ({ active: true, inView: false }), t);
t = run(st, 1, () => ({ active: true, inView: true, angleDeg: 60 }), t);
let s = st.summary();
ok(s.finds === 1 && near(s.findLastS, 2, 0.03), `searched 2 s, then in view: 1 find, find time ${s.findLastS.toFixed(2)} s (≈ 2)`);
ok(near(s.viewPct, 100 / 3, 1.5) && near(s.angleDeg, 60, 1e-9), `in view ${s.viewPct.toFixed(1)} % (1 of 3 s), angle 60°`);
t = run(st, 0.3, () => ({ active: true, inView: false }), t);
t = run(st, 1, () => ({ active: true, inView: true }), t);
ok(st.losses === 0 && st.finds.length === 1, 'out of view 0.3 s: not a loss');
t = run(st, 1.2, () => ({ active: true, inView: false }), t);
ok(st.losses === 1, 'out of view 1.2 s: one loss');
t = run(st, 1, () => ({ active: true, inView: true }), t);
s = st.summary();
ok(s.finds === 2 && near(s.findLastS, 1.2, 0.03), `found again: find time ${s.findLastS.toFixed(2)} s (= time out of view)`);
ok(near(s.findMeanS, 1.6, 0.03), `mean find time ${s.findMeanS.toFixed(2)} s`);
// blind path: 10 mm while not in view, 10 mm while in view, a 50 mm jump
st = new TriStats(); t = 0;
const move = (st, from, to, s, inView, t) => run(st, s, tt => ({ active: true, inView, tip: [from + (to - from) * Math.min(1, (tt - t) / s), 0, 0] }), t);
t = move(st, 0, 0.01, 1, false, t);
t = move(st, 0.01, 0.02, 1, true, t);
st.update({ t: t + dt, active: true, inView: false, tip: [0.07, 0, 0], touchMM: 1, gapMM: null });
s = st.summary();
ok(near(s.blindMM, 10, 0.3) && near(s.pathMM, 20, 0.3), `tip path not seen ${s.blindMM.toFixed(1)} mm of ${s.pathMM.toFixed(1)} mm (jump ignored)`);
// touches
st = new TriStats(); t = 0;
const touch = (gapMM, inView) => { t += dt; return st.update({ t, active: true, inView, tip: null, gapMM, touchMM: 1 }); };
const e1 = touch(0.5, false); touch(0.4, false); touch(1.5, false); touch(0.3, false);
ok(e1.includes('blindTouch') && st.touches === 1 && st.blindTouches === 1, 'touch while not seen = blind touch (once, not re-armed at 1.5 mm)');
touch(2.5, true); touch(0.5, true);
ok(st.touches === 2 && st.blindTouches === 1, 'touch while seen: a touch, not blind');

// ---------- drill ----------
const dr = new TriDrill(DRILL.length);
t = 100; dr.start(t);
const step = (s, f) => { for (let i = 0; i < Math.round(s * fps); i++) { t += dt; const ev = dr.update({ t, active: true, inView: f.tipInView, tip: null, gapMM: null, touchMM: 1, reachMM: 3, targetSeen: false, tipInView: false, tipToTargetMM: null, ...f }); if (ev.length) return ev; } return []; };
let ev = step(1, { targetSeen: false });
ok(!ev.length && dr.step === 'see', 'drill: target not seen = waits in step 1');
ev = step(2, { targetSeen: true });
ok(ev.includes('seen') && dr.step === 'probe' && near(dr.rows[0].seeS, 1.3, 0.05), `seen after the 0.3 s hold: see ${dr.rows[0].seeS.toFixed(2)} s`);
step(0.8, { targetSeen: true, tipInView: false });
ev = step(2, { targetSeen: true, tipInView: true });
ok(ev.includes('probe') && dr.step === 'touch' && near(dr.rows[0].triS, 1.1, 0.05), `probe tip into view: tri ${dr.rows[0].triS.toFixed(2)} s`);
ev = step(1, { tipInView: true, tipToTargetMM: 5 });
ok(!ev.length, 'tip 5 mm from the target (reach 3 mm): not yet');
ev = step(1, { tipInView: false, tipToTargetMM: 1 });
ok(!ev.length, 'tip on the target but NOT seen: does not count');
ev = step(1, { tipInView: true, tipToTargetMM: 2 });
ok(ev.includes('touched') && dr.i === 1 && dr.step === 'see', 'tip within 3 mm and seen for 0.3 s: touched, next target');
dr.skip(t);
ok(dr.rows[1].skipped && dr.i === 2, 'A = skip target 2');
for (let k = 2; k < DRILL.length; k++) { step(1, { targetSeen: true }); step(1, { tipInView: true }); ev = step(1, { tipInView: true, tipToTargetMM: 1 }); }
ok(ev.includes('done') && dr.state === 'done', 'all 5 targets: drill done');
const res = dr.result({ scuffs: 2 });
ok(res.done === 4 && res.skipped === 1 && res.targets.length === 5 && res.targets[1] === null && res.targets[0].seeS === 1.3 && res.scuffs === 2 && typeof res.timeS === 'number',
  `result: ${res.done} done, ${res.skipped} skipped, time ${res.timeS} s, find mean ${res.triMeanS} s`);
const d2 = new TriDrill(5); d2.start(0); d2.stop(3);
ok(d2.state === 'done' && d2.result().skipped === 5 && d2.result().timeS === 3, 'stop: all left targets skipped');

// ---------- targets are the checked spots (probe landmark check + tour) ----------
const same = (a, b) => a.every((x, i) => x === b[i]);
ok(same(DRILL[0].p, PROBE_MARKS[0].p) && same(DRILL[1].p, PROBE_MARKS[1].p) && same(DRILL[3].p, PROBE_MARKS[2].p), 'targets 1, 2, 4 = the probe landmark check spots');
ok(same(DRILL[2].p, STOPS[5].pts[0].p) && same(DRILL[4].p, STOPS[7].pts[0].p) && DRILL[2].follows === 'medial_meniscus' && DRILL[4].follows === 'lateral_meniscus',
  'targets 3, 5 = tour meniscus points, following the meniscus trace');
ok(TRI.holdS === 0.3 && TRI.lossS === 0.5, 'hold 0.3 s, loss after 0.5 s');

console.log(fails ? `${fails} FAILED` : 'all pass');
process.exit(fails ? 1 : 0);

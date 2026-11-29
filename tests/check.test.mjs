// Node test for step 8: accuracy check maths (js/checkmath.js): dot errors vs the saved registration, pass / fail,
// drift (common shift / turn), drift over time, pivot check of the saved tip. Saved results survive a settings reload.
// Run: node tests/check.test.mjs
import { fileURLToPath } from 'url';
import path from 'path';
const JS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'js');
let store = null;
globalThis.localStorage = { getItem: () => store, setItem: (k, v) => { store = v; } };
const C = await import(path.join(JS, 'checkmath.js'));
const RM = await import(path.join(JS, 'regmath.js'));
const S = await import(path.join(JS, 'settings.js'));

let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const rot = (ax, deg) => { const n = Math.hypot(...ax), a = deg * Math.PI / 360; return RM.quatToR([Math.cos(a), ...ax.map(x => x / n * Math.sin(a))]); };
const mul = (A, B) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]));

// 7 dots spread over a knee-sized box (scan frame, metres), a registration T (scan -> room)
const P = [[0, 0.06, 0.02], [0, 0.03, 0.03], [-0.03, 0.01, 0.02], [0.03, 0.01, 0.02], [-0.03, -0.03, 0.025], [0.03, -0.03, 0.025], [0, -0.06, 0.015]];
const T = { R: rot([0.3, 1, -0.4], 137), t: [0.35, 0.8, -0.55] };
const touch = (T2, noiseMM) => P.map(p => RM.apply(T2, p).map(x => x + gauss() * noiseMM / 1000 / Math.sqrt(3)));

// ---------- same pose, small touch noise: PASS, no drift ----------
let r = C.checkDots(P, touch(T, 0.8), T, 3);
ok(r.ok && r.n === 7 && r.pass && !r.driftWarn, `0.8 mm touch noise: PASS, RMS ${r.rmsMM.toFixed(2)} mm, shift ${r.drift.shiftMM.toFixed(2)} mm, no drift`);
ok(r.errMM.length === 7 && r.maxMM >= r.rmsMM && r.rmsMM >= r.meanMM - 1e-9, 'per-dot errors, worst ≥ RMS ≥ mean');

// ---------- knee shifted 4 mm on the board: FAIL + drift ----------
const shifted = { R: T.R, t: [T.t[0] + 0.004, T.t[1], T.t[2] - 0.0005] };
r = C.checkDots(P, touch(shifted, 0.5), T, 3);
ok(r.ok && !r.pass && r.driftWarn && Math.abs(r.drift.shiftMM - 4.03) < 0.5, `knee moved 4 mm: FAIL, drift shift ${r.drift.shiftMM.toFixed(2)} mm, left ${r.drift.leftMM.toFixed(2)} mm`);
ok(r.drift.leftMM < 1, 'after the common shift, only touch noise is left (< 1 mm)');

// ---------- knee turned 3° about its centre: drift by turn ----------
const c = [0, 0, 0.02], Rt = mul(rot([0, 0, 1], 3), T.R);
const turned = { R: Rt, t: RM.apply(T, c).map((x, k) => x - (Rt[k * 3] * c[0] + Rt[k * 3 + 1] * c[1] + Rt[k * 3 + 2] * c[2])) };
r = C.checkDots(P, touch(turned, 0.3), T, 3);
ok(r.driftWarn && Math.abs(r.drift.turnDeg - 3) < 0.6, `knee turned 3°: drift, turn ${r.drift.turnDeg.toFixed(2)}°, shift ${r.drift.shiftMM.toFixed(2)} mm`);

// ---------- one bad touch (dot 4 off by 6 mm): FAIL by the worst dot, no drift ----------
const Q1 = touch(T, 0.3); Q1[3] = Q1[3].map((x, k) => x + [0.006, 0, 0][k]);
r = C.checkDots(P, Q1, T, 3);
ok(!r.pass && r.worst === 3 && r.maxMM > 5 && r.rmsMM < 3, `one dot 6 mm off: FAIL (worst dot 4, ${r.maxMM.toFixed(1)} mm > 4.5; RMS ${r.rmsMM.toFixed(1)} mm ≤ 3)`);
ok(!r.driftWarn, `one bad dot is not drift (shift ${r.drift.shiftMM.toFixed(2)} mm)`);

// ---------- limit ----------
r = C.checkDots(P, touch(shifted, 0.3), T, 5);
ok(r.pass, `limit 5 mm: the 4 mm shift passes (RMS ${r.rmsMM.toFixed(2)} mm) but still warns of drift: ${r.driftWarn}`);
ok(r.driftWarn, 'drift warning does not depend on the limit');

// ---------- too few dots ----------
r = C.checkDots(P.slice(0, 2), touch(T, 0).slice(0, 2), T, 3);
ok(!r.ok && /at least 3/.test(r.reason), `2 dots: refused ("${r.reason}")`);
r = C.checkDots(P.slice(0, 3), touch(T, 0.2).slice(0, 3), T, 3);
ok(r.ok && r.pass && r.n === 3, '3 dots: enough for a check');

// ---------- drift over time ----------
const R0 = [
  { kind: 'dots', regStamp: 1, rmsMM: 1.0, time: 0 },
  { kind: 'pivot', regStamp: 1, time: 60000 },
  { kind: 'dots', regStamp: 2, rmsMM: 0.5, time: 120000 },     // another registration
  { kind: 'dots', regStamp: 1, rmsMM: 2.3, time: 600000 },
];
let tr = C.driftTrend(R0, 1);
ok(tr && tr.n === 2 && Math.abs(tr.growMM - 1.3) < 1e-9 && tr.warn && Math.abs(tr.minutes - 10) < 1e-9, `RMS 1.0 → 2.3 mm in 10 min: drift (+${tr.growMM.toFixed(1)} mm)`);
ok(C.driftTrend(R0, 2) === null, 'one check of a registration: no trend yet');
ok(!C.driftTrend([{ kind: 'dots', regStamp: 3, rmsMM: 1, time: 0 }, { kind: 'dots', regStamp: 3, rmsMM: 1.5, time: 1 }], 3).warn, '+0.5 mm: no drift');

// ---------- pivot check ----------
const tip = [0.03, -0.06, -0.14], pivot = [0.2, 0.9, -0.4];
const swing = (tipTrue, noiseMM) => Array.from({ length: 600 }, (_, i) => {
  const a = i / 600 * 6 * Math.PI, R = rot([Math.cos(a), Math.sin(a), 0.2], 25 + 5 * Math.sin(a / 3));
  const Rt2 = [0, 1, 2].map(k => R[k * 3] * tipTrue[0] + R[k * 3 + 1] * tipTrue[1] + R[k * 3 + 2] * tipTrue[2]);
  return { R, t: pivot.map((x, k) => x - Rt2[k] + gauss() * noiseMM / 1000 / Math.sqrt(3)), time: i / 72 };
});
let pv = C.pivotCheck(swing(tip, 0.5), tip);
ok(pv.ok && pv.grade === 'good' && !pv.moved && pv.movedMM < 0.5, `same tip: saved tip wanders ${pv.savedRmsMM.toFixed(2)} mm (good), real tip ${pv.movedMM.toFixed(2)} mm off`);
const tipMoved = [tip[0], tip[1] + 0.002, tip[2] - 0.003];    // rod slipped 3.6 mm in its clamp
pv = C.pivotCheck(swing(tipMoved, 0.5), tip);
ok(pv.ok && pv.moved && Math.abs(pv.movedMM - 3.61) < 0.4 && pv.savedRmsMM > 1, `rod slipped 3.6 mm: found ${pv.movedMM.toFixed(2)} mm, saved tip wanders ${pv.savedRmsMM.toFixed(2)} mm (${pv.grade})`);
ok(Math.hypot(...pv.newTip.map((x, k) => x - tipMoved[k])) * 1000 < 0.5, 'the new tip is the real one (< 0.5 mm)');
pv = C.pivotCheck(swing(tip, 0.5).slice(0, 100), tip);
ok(!pv.ok && /Too few/.test(pv.reason), `too short: refused ("${pv.reason}")`);

// ---------- results saved with the settings ----------
S.settings.check.results.push({ kind: 'dots', regStamp: 5, rmsMM: 1.2, pass: true, errMM: [1, 1, 1, 1, 1, 1, -1] });
S.settings.check.limitMM = 2.5; S.settings.reg.stamp = 5;
S.save();
const saved = JSON.parse(store);
saved.check.results.push('broken', null);
store = JSON.stringify(saved);
S.settings.check.results = []; S.settings.check.limitMM = 3;
S.load();
ok(S.settings.check.results.length === 1 && S.settings.check.results[0].rmsMM === 1.2 && S.settings.check.limitMM === 2.5 && S.settings.reg.stamp === 5,
  'check results + limit + registration stamp survive a reload (broken entries dropped)');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);

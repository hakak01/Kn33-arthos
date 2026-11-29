// Node test for Phase 6: tour maths (js/tourmath.js), auto speed steps (js/perf.js), saved tour results (js/settings.js).
// Run: node tests/tour.test.mjs
import { fileURLToPath } from 'url';
import path from 'path';
const JS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'js');
let store = null;                                   // fake localStorage (settings.js saves there)
globalThis.localStorage = { getItem: () => store, setItem: (k, v) => { store = v; } };
const T = await import(path.join(JS, 'tourmath.js'));
const S = await import(path.join(JS, 'settings.js'));
const P = await import(path.join(JS, 'perf.js'));

let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const o = { coneDeg: 12, minMM: 3, maxMM: 25 };

// ---------- stops ----------
ok(T.STOPS.length === 9 && T.STOPS.reduce((n, s) => n + s.pts.length, 0) === 10, '9 stops, 10 points (medial meniscus: 2 horns)');
ok(T.STOPS.every(s => s.name && s.short && s.hint && s.pts.every(p => p.p.length === 3 && p.p.every(Number.isFinite))), 'every stop has a name, hint and points');

// ---------- view check ----------
const L = [0, 0, 0], v = [0, 0, -1], t = d => [0, 0, -d / 1000];
ok(T.viewCheck(L, v, t(10), o).ok, 'target 10 mm straight ahead: seen');
ok(T.viewCheck(L, v, t(30), o).why === 'far' && T.viewCheck(L, v, t(2), o).why === 'close', 'too far (30 mm) / too close (2 mm)');
const side = deg => [Math.sin(deg * Math.PI / 180) * 0.01, 0, -Math.cos(deg * Math.PI / 180) * 0.01];
ok(T.viewCheck(L, v, side(11), o).ok && T.viewCheck(L, v, side(13), o).why === 'off centre', 'centre cone: 11° in, 13° out');
// a wall (plane z = -5 mm) between the lens and the target blocks the view; a surface right at the target does not
const wall = (x, y, z) => Math.abs(z + 0.005) - 0.0005;
ok(T.viewCheck(L, v, t(10), o, wall).why === 'blocked', 'bone in between: blocked');
const atTarget = (x, y, z) => Math.abs(z + 0.010);
ok(T.viewCheck(L, v, t(10), o, atTarget).ok, 'the surface the target lies on does not block it');
const c = T.viewCheck(L, v, side(5), o);
ok(Math.abs(c.mm - 10) < 1e-6 && Math.abs(c.deg - 5) < 1e-6, 'distance (mm) and angle (°) reported');

// ---------- hits ----------
const h = new T.HitCounter();
[5, 2, 0.4, 0.2, 0.3, 1.0, 0.4, 2.0, 0.1, null, 3].forEach(x => h.update(x));
ok(h.n === 2, `bone hits with hysteresis (touch, stay, lift 1 mm, touch = still 1; lift 2 mm, touch = 2): ${h.n}`);
ok(T.clock(0) === '0:00' && T.clock(75.9) === '1:15' && T.clock(600) === '10:00', 'clock m:ss');

// ---------- saved results ----------
S.settings.tour.results.push({ date: '2026-11-29 10:00', timeS: 95.2, pathMM: 812, hits: 3, seen: 9, missed: 0, stopsS: [1, 2] });
S.save();
const saved = JSON.parse(store);
S.settings.tour.results.length = 0;
S.load();
ok(S.settings.tour.results.length === 1 && S.settings.tour.results[0].pathMM === 812, 'tour results are saved and loaded back');
store = JSON.stringify({ ...saved, tour: { ...saved.tour, results: 'bad' }, meniscus: { mi: [{ x: 1 }] } });
S.load();
ok(Array.isArray(S.settings.tour.results) && S.settings.meniscus.mi.length === 0, 'a broken file cannot break the results or the trace');

// ---------- auto speed ----------
const sp = new P.Speed({ getContext: () => ({}) });
sp.session = { frameRate: 72 };
let tm = 1000, lv = [];
sp.onLevel = () => lv.push(sp.level);
const run = (fps, secs) => { for (let i = 0; i < secs * fps; i++) { tm += 1000 / fps; sp.frame(tm); } };
run(72, 6);
ok(sp.level === 0 && Math.abs(sp.fps - 72) < 0.5, `72 fps: stays at full (fps ${sp.fps.toFixed(1)})`);
run(55, 8);
ok(sp.level >= 1, `55 fps: steps down (step ${sp.level}, steps ${lv.join(',')})`);
const low = sp.level;
run(72, 12);
ok(sp.level === low, 'back at 72 fps: no step up within 30 s of the slow step');
run(72, 30);
const back = sp.level;
ok(back < low, `after 30 s more at 72 fps: tries better steps again (step ${low} -> ${back})`);
run(55, 4);                                   // that step is too slow again: down, and now it waits 60 s
const again = sp.level;
run(72, 45);
ok(again === back + 1 && sp.level === again, `the same step slow twice: waits longer (still step ${sp.level} after 45 s)`);
run(72, 30);
ok(sp.level < again, `… and tries again after 60 s (step ${sp.level})`);
run(30, 40);
ok(sp.level === P.LEVELS.length - 1, `very slow: down to the last step (${P.LEVELS[sp.level].text})`);
ok(S.settings.perf.level === sp.level, 'the step is saved in the settings');
S.settings.perf.auto = false;
ok(sp.caps().res === Infinity && sp.caps().every === 1, 'auto speed off: full picture');

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);

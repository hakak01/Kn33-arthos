// Node test: NEW calibration (v29.0, js/calnewmath.js + js/calnew.js): algebraic pivot, tube slide, true tip, gap colours,
// OLD / NEW storage in separate localStorage keys. Run: node tests/calnew.test.mjs
const mem = {};   // fake localStorage (before the modules load)
globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
const { solvePivotNew, solveSlide, trueTip, gapGrade, countRuns, quatToR, NEW_LIMITS } = await import('../js/calnewmath.js');
const S = await import('../js/settings.js');
const { CalNew, KEY } = await import('../js/calnew.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const mmOf = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 1000;

// seeded random + gaussian noise
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = s => s * Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const qAxis = (ax, ang) => { const n = Math.hypot(...ax), s = Math.sin(ang / 2); return { x: ax[0] / n * s, y: ax[1] / n * s, z: ax[2] / n * s, w: Math.cos(ang / 2) }; };
const qMul = (a, b) => ({ w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z, x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w });
const mv = (R, v) => [0, 1, 2].map(i => R[i * 3] * v[0] + R[i * 3 + 1] * v[1] + R[i * 3 + 2] * v[2]);

// quatToR: 90° about z turns x into y
const Rz = quatToR(qAxis([0, 0, 1], Math.PI / 2));
ok(mmOf(mv(Rz, [1, 0, 0]), [0, 1, 0]) < 1e-6, 'quatToR: 90° about z, x -> y');

// ---------- 1. pivot: rod tip 180 mm out of the grip, swirled 25° around dimple A ----------
const TIP = [0.012, -0.03, -0.175], PIV = [0.2, 0.9, -0.4];
const base = qAxis([1, 0.3, 0], 0.6);
function swirl(n, coneDeg, noiseMM, slipMM = 0) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / (n / 3), tilt = coneDeg * Math.PI / 180 * (0.6 + 0.4 * rnd());
    const q = qMul(qAxis([Math.cos(a), Math.sin(a), 0], tilt), qMul(base, qAxis([0, 0, 1], 0.4 * Math.sin(a * 0.7))));
    const R = quatToR(q), p = mv(R, TIP);
    const slip = slipMM ? [gauss(slipMM / 1000), gauss(slipMM / 1000), gauss(slipMM / 1000)] : [0, 0, 0];
    out.push({ R, t: [0, 1, 2].map(k => PIV[k] + slip[k] - p[k] + gauss(noiseMM / 1000)) });
  }
  return out;
}
let r = solvePivotNew(swirl(360, 25, 0.3));
ok(r.ok && mmOf(r.tip, TIP) < 0.5 && mmOf(r.pivot, PIV) < 0.5, `pivot: tip found within ${mmOf(r.tip, TIP).toFixed(2)} mm, dimple ${mmOf(r.pivot, PIV).toFixed(2)} mm (RMS ${r.rmsMM.toFixed(2)} mm)`);
r = solvePivotNew(swirl(360, 25, 0.2, 2.5));
ok(!r.ok && r.rmsMM > NEW_LIMITS.maxRmsMM && /REJECTED/.test(r.reason), `pivot: tip slipping 2.5 mm -> rejected (RMS ${r.rmsMM.toFixed(2)} mm > 1.5)`);
r = solvePivotNew(swirl(360, 5, 0.2));
ok(!r.ok && /wider/.test(r.reason), `pivot: 5° cone -> "swirl wider" (${r.swingDeg.toFixed(0)}°)`);
ok(!solvePivotNew(swirl(10, 25, 0.2)).ok, 'pivot: too few poses -> not ok');

// ---------- 2. slide: rod in a tube along room direction D, 3 times in and out (±20 mm), small roll + tremor ----------
const AX = [0.05, -0.15, -0.987].map((x, _, a) => x / Math.hypot(...a));
function slide(cycles, ampMM, tiltDeg = 0, rollDeg = 10) {
  const out = [], q0 = qAxis([0.2, 1, 0.1], 0.8), R0 = quatToR(q0), D = mv(R0, AX), n = cycles * 60;
  for (let i = 0; i < n; i++) {
    const s = ampMM / 1000 * Math.sin(2 * Math.PI * i / 60);
    let q = qMul(q0, qAxis(AX, rollDeg * Math.PI / 180 * Math.sin(i / 13)));          // roll about the rod axis
    if (tiltDeg) q = qMul(qAxis([1, 0, 0], tiltDeg * Math.PI / 180 * Math.sin(i / 7)), q);
    const R = quatToR(q), p = mv(R, TIP), C = [0.1, 0.8, -0.3];
    out.push({ R, t: [0, 1, 2].map(k => C[k] + D[k] * s - p[k] + gauss(0.0002)) });
  }
  return out;
}
let a = solveSlide(slide(3, 20), TIP);
const angErr = Math.acos(Math.min(1, a.axis.reduce((t, x, i) => t + x * AX[i], 0))) * 180 / Math.PI;
ok(a.ok && angErr < 0.3 && a.runs >= 6 && a.travelMM > 35, `slide: axis within ${angErr.toFixed(2)}° (spread ${a.dirDeg.toFixed(2)}°, ${a.runs} slides, ${a.travelMM.toFixed(0)} mm, line ${a.lineMM.toFixed(2)} mm)`);
ok(!solveSlide(slide(1, 20), TIP).ok, 'slide: only 1 in-out -> not ok (need 3)');
ok(!solveSlide(slide(3, 5), TIP).ok, 'slide: 10 mm travel -> "slide further"');
ok(!solveSlide(slide(3, 20, 6, 0), TIP).ok, 'slide: rod tilted 6° in the tube -> not clean');
ok(countRuns([0, 0.012, 0.024, 0.01, -0.005, 0.02].map(x => x)) === 3, 'countRuns: up, down, up = 3');

// ---------- 3. true tip + colours ----------
ok(mmOf(trueTip([0, 0, -0.17], [0, 0, -1], 2), [0, 0, -0.172]) < 1e-6, 'true tip = pivot + 2 mm along the axis');
ok(gapGrade(2) === 'green' && gapGrade(3.9) === 'amber' && gapGrade(4.1) === 'red', 'gap colours: ≤ 2 green, 2–4 amber, > 4 red');

// ---------- 4. storage: OLD and NEW never overwrite each other ----------
const OLD = { hasTip: true, tipM: [0.01, 0.02, -0.15], hasAxis: true, axis: [0, 0, -1], tipRmsMM: 0.9, date: 'old scope' };
Object.assign(S.settings.calib, OLD);
Object.assign(S.settings.probe, { hasTip: true, tipM: [0, -0.01, -0.16], hookDeg: 90, date: 'old probe' });
S.save();
const oldKey = () => JSON.parse(mem['knee-mr-settings-v1']);
const cn = new CalNew({});
cn.load();
ok(!cn.isNew() && cn.mode() === 'old', 'default mode = OLD');
cn.setMode('new');
ok(cn.isNew() && S.settings.calib.hasTip === false && S.settings.probe.hookDeg === 90, 'NEW live: empty new scope calibration, hook turn kept');
// a NEW calibration arrives
Object.assign(cn.store.scope, { hasPivot: true, pivotTipM: [0, 0, -0.2], hasTip: true, hasAxis: true, axis: [0, 0, -1], tipM: [0, 0, -0.202], tipRmsMM: 0.5, date: 'new scope' });
cn.afterSave();
S.save();
ok(S.settings.calib.date === 'new scope' && S.settings.calib.tipM[2] === -0.202, 'NEW values are live (instruments use them)');
ok(oldKey().calib.date === 'old scope' && oldKey().calib.tipM[0] === 0.01, 'old key still holds the OLD scope values');
ok(JSON.parse(mem[KEY]).scope.date === 'new scope' && JSON.parse(mem[KEY]).mode === 'new', 'new key holds the NEW values + mode');
// the probe Adjust page (or anything else) changes the live NEW probe: saved to NEW only
S.settings.probe.adjMM = [1, 0, 0]; S.save();
ok(JSON.parse(mem[KEY]).probe.adjMM[0] === 1 && oldKey().probe.adjMM[0] === 0, 'a live change in NEW mode goes to the NEW key only');
// a reload in NEW mode
const s2 = JSON.parse(mem['knee-mr-settings-v1']);
ok(s2.calib.date === 'old scope', 'reload: old key unchanged');
cn.setMode('old');
ok(!cn.isNew() && S.settings.calib.date === 'old scope' && S.settings.probe.adjMM[0] === 0, 'back to OLD: old values live again');
S.save();
ok(oldKey().calib.date === 'old scope' && JSON.parse(mem[KEY]).scope.date === 'new scope' && JSON.parse(mem[KEY]).mode === 'old', 'both keys keep their own values');
// export carries both, the main part with the OLD values
cn.setMode('new');
let exp = null; S.setSaveView; { const v = cn.saveView(S.settings, true); exp = v; }
ok(exp.calib.date === 'old scope' && exp.calibNew.scope.date === 'new scope', 'export: OLD in calib, NEW in calibNew');
// a fresh CalNew (= page reload) comes back in NEW mode
const cn2 = new CalNew({}); Object.assign(S.settings.calib, OLD); cn2.load();
ok(cn2.isNew() && S.settings.calib.date === 'new scope', 'reload with mode NEW: NEW values live at start');
// hands swapped: NEW refused
cn2.setMode('old'); S.settings.hands.swap = true;
ok(cn2.setMode('new') === 'swapped' && !cn2.isNew(), 'NEW refused while the hands are swapped');
S.settings.hands.swap = false;

// ---------- 5. compare round + session check with a fake hand ----------
let tipNow = [0.3, 0.9, -0.4];
const T = { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
const cn3 = new CalNew({ tipDir: () => ({ tip: [...tipNow], dir: [0, 0, -1] }), regT: () => T, scanPoint: i => [0.3 + i / 1000, 0.9, -0.4], names: () => [] });
cn3.load(); cn3.setMode('new');
cn3.store.radiusMM.scope = 2;
cn3.setA([0.3, 0.9, -0.398]);     // dimple A = rod end centre: tip − 2 mm along dir (0,0,-1) = z −0.398
const run = (fn) => { fn(); for (let k = 0; k <= 10; k++) cn3.update(k * 0.06); };
cn3.go('check'); run(() => cn3.trigger('right'));
ok(cn3.result && cn3.result.ok && cn3.result.mm < 0.01 && cn3.result.grade === 'green', `session check: gap ${cn3.result && cn3.result.mm.toFixed(2)} mm, green`);
tipNow = [0.303, 0.9, -0.4];
cn3.go('check'); run(() => cn3.trigger('right'));
ok(cn3.result.grade === 'amber' && Math.abs(cn3.result.mm - 3) < 0.01, 'session check: 3 mm -> amber');
cn3.go('check'); run(() => cn3.trigger('left'));
ok(cn3.phase !== 'rec' && /RIGHT trigger/.test(cn3.msg), 'session check: the wrong hand is refused');
// compare: A, dots 3, 4, 6
cn3.cmpNew(); tipNow = [0.3, 0.9, -0.4];
for (const goal of [[0.3, 0.9, -0.4], [0.303, 0.9, -0.4], [0.304 + 0.005, 0.9, -0.4], [0.306, 0.9, -0.4]]) {
  tipNow = goal; for (let k = 0; k <= 10; k++) { if (!k) cn3.trigger('right', true); cn3.update(10 + k * 0.06 + cn3.store.results.length); }
}
const last = cn3.store.results[cn3.store.results.length - 1];
ok(last && last.mode === 'new' && last.errMM[0] === 0 && last.errMM[1] === 0 && last.errMM[2] === 5 && last.errMM[3] === 0 && last.meanMM === 1.3,
  `compare round saved: ${last && last.errMM.join(', ')} mm, mean ${last && last.meanMM}`);
ok(/NEW scope: A 0.0 · 3 0.0 · 4 5.0 · 6 0.0 · mean 1.3 mm/.test(cn3.cmpLines()[0]), 'compare line: ' + cn3.cmpLines()[0]);
ok(JSON.parse(mem[KEY]).results.length >= 1, 'compare rounds saved in the NEW key');

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);

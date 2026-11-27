// Synthetic tests for js/regmath.js (known answer). Run: node tests/regmath.test.mjs "$PWD/js/regmath.js"
const M = await import(process.argv[2]);
let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) process.exitCode = 1; };
const unit = a => { const n = Math.hypot(...a); return a.map(x => x / n); };
const quat = (ax, deg) => { const u = unit(ax), h = deg * Math.PI / 360; return [Math.cos(h), ...u.map(x => x * Math.sin(h))]; };
const noisy = (p, mm) => p.map(x => x + gauss() * mm / 1000);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const compose = (A, B) => { // A after B
  const R = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let s = 0; for (let k = 0; k < 3; k++) s += A.R[i*3+k] * B.R[k*3+j]; R.push(s); }
  return { R, t: M.apply(A, B.t) };
};

// true scan -> room pose
const truth = { R: M.quatToR(quat([0.3, 1, -0.4], 137)), t: [0.4, 0.75, -0.55] };
// 7 dots on the scan (m), spread over femur and tibia like the real ones
const dotsP = [[0.01, 0.08, 0.02], [0.012, 0.03, 0.025], [0.03, -0.01, 0.0], [-0.025, -0.01, 0.0],
               [0.03, -0.03, 0.02], [-0.028, -0.03, 0.02], [0.0, -0.06, 0.035]];
const dotsQ = n => dotsP.map(p => noisy(M.apply(truth, p), n));
// how far a fitted pose is from the truth: at the dots' centre (mm) and in rotation (deg)
const centre = dotsP.reduce((s, p) => s.map((x, k) => x + p[k] / dotsP.length), [0, 0, 0]);
const off = T => ({ mm: dist(M.apply(T, centre), M.apply(truth, centre)) * 1000, deg: M.rotDiffDeg(T.R, truth.R) });

// ---- 1. exact points -> exact answer
let f = M.fitRigid(dotsP, dotsQ(0));
ok(f.ok && f.rmsMM < 1e-6 && off(f.T).deg < 1e-6, `exact dots: RMS ${f.rmsMM.toExponential(1)} mm, ${off(f.T).deg.toExponential(1)}°`);

// ---- 2. 1 mm noise: pose found, error per dot is right
f = M.fitRigid(dotsP, dotsQ(1));
let o = off(f.T);
ok(f.ok && o.mm < 0.8 && o.deg < 1.5, `1 mm noise: pose off by ${o.mm.toFixed(2)} mm, ${o.deg.toFixed(2)}° · RMS ${f.rmsMM.toFixed(2)} mm`);
ok(f.rmsMM > 0.4 && f.rmsMM < 1.6 && f.errMM.length === 7, `per-dot errors: ${f.errMM.map(e => e.toFixed(1)).join(' ')} mm`);
// many trials: average pose error with 1 mm noise
let sumMM = 0, sumDeg = 0;
for (let k = 0; k < 200; k++) { const r = off(M.fitRigid(dotsP, dotsQ(1)).T); sumMM += r.mm; sumDeg += r.deg; }
ok(sumMM / 200 < 0.8 && sumDeg / 200 < 1.2, `200 trials, 1 mm noise: mean ${(sumMM / 200).toFixed(2)} mm, ${(sumDeg / 200).toFixed(2)}°`);

// ---- 3. one bad dot shows as the worst
const Qbad = dotsQ(0.3); Qbad[3] = Qbad[3].map((x, k) => x + [0.004, 0, 0][k]);
f = M.fitRigid(dotsP, Qbad);
ok(f.worst === 3 && f.maxMM > 2.5, `a 4 mm slip on dot 4 is the worst dot (${f.maxMM.toFixed(1)} mm)`);

// ---- 4. refusals
ok(!M.fitRigid(dotsP.slice(0, 2), dotsQ(0).slice(0, 2)).ok, 'fewer than 3 dots refused');
const line = [[0, 0, 0], [0.03, 0.0005, 0], [0.06, 0, 0.0005], [0.09, 0, 0]];
ok(!M.fitRigid(line, line.map(p => M.apply(truth, p))).ok, 'dots in a line refused');

// ---- 5. scale check: room 2 % bigger than the scan
const Qs = dotsP.map(p => M.apply(truth, p.map(x => x * 1.02)));
f = M.fitRigid(dotsP, Qs);
const sc = M.scaleCheck(f.T, dotsP, Qs);
ok(Math.abs(sc - 1.02) < 0.002, `scale check finds 1.02 (${sc.toFixed(4)})`);

// ---- 6. surface refine (ICP) on a made-up bone: two balls + a shaft (no symmetry)
const shapes = [
  { type: 'ball', c: [0, 0, 0], r: 0.03 },
  { type: 'ball', c: [0.02, -0.055, 0.012], r: 0.024 },
  { type: 'shaft', c: [0.004, 0, 0.006], r: 0.014, y0: 0.025, y1: 0.1 },
];
const onShape = (s, p) => {
  if (s.type === 'ball') { const d = p.map((x, k) => x - s.c[k]), n = Math.hypot(...d) || 1; return s.c.map((x, k) => x + d[k] * s.r / n); }
  const y = Math.min(s.y1, Math.max(s.y0, p[1])), dx = p[0] - s.c[0], dz = p[2] - s.c[2], n = Math.hypot(dx, dz) || 1;
  return [s.c[0] + dx * s.r / n, y, s.c[2] + dz * s.r / n];
};
const closest = p => { let best = null, bd = Infinity; for (const s of shapes) { const c = onShape(s, p), d = dist(c, p); if (d < bd) { bd = d; best = c; } } return best; };
// surface points the user would touch: random points on the outer surface (front half)
const surfP = [];
while (surfP.length < 250) {
  const s = shapes[Math.floor(rnd() * 3)];
  const dir = unit([gauss(), gauss(), Math.abs(gauss())]);
  const p = s.type === 'ball' ? s.c.map((x, k) => x + dir[k] * s.r)
    : [s.c[0] + dir[0] * s.r / Math.hypot(dir[0], dir[2]), s.y0 + rnd() * (s.y1 - s.y0), s.c[2] + dir[2] * s.r / Math.hypot(dir[0], dir[2])];
  if (dist(closest(p), p) < 1e-6) surfP.push(p); // keep only points on the outside
}
const dotsOnBone = [[0, 0.03, 0.0], [0.004, 0.08, 0.02], [0.03, 0, 0], [-0.03, 0, 0], [0.044, -0.055, 0.012], [0.0, -0.055, 0.03], [0.02, -0.079, 0.012]];
const surfQ = surfP.map(p => noisy(M.apply(truth, p), 0.3));
// (a) start 3 mm / 2° wrong, dots almost exact -> back to the truth
const wrong = { R: M.quatToR(quat([1, 0.2, 0.5], 2)), t: [0.002, -0.002, 0.001] };
const start = compose(truth, wrong);
const offB = T => { const c = [0, 0, 0]; return { mm: dist(M.apply(T, c), M.apply(truth, c)) * 1000, deg: M.rotDiffDeg(T.R, truth.R) }; };
let r = M.icp(surfQ, closest, start, { P: dotsOnBone, Q: dotsOnBone.map(p => noisy(M.apply(truth, p), 0.3)) });
let a = offB(r.T), b = offB(start);
ok(r.ok && a.mm < 0.5 && a.deg < 0.5, `ICP from ${b.mm.toFixed(1)} mm / ${b.deg.toFixed(1)}° off -> ${a.mm.toFixed(2)} mm / ${a.deg.toFixed(2)}° (${r.rounds} rounds)`);
ok(r.afterMM < r.beforeMM && r.afterMM < 0.5, `surface error ${r.beforeMM.toFixed(2)} -> ${r.afterMM.toFixed(2)} mm, ${r.used}/${r.n} points used`);
// (b) noisy dots (2 mm, a real touch): refine beats the dots-only fit
let better = 0, sumDots = 0, sumIcp = 0;
for (let k = 0; k < 20; k++) {
  const Q = dotsOnBone.map(p => noisy(M.apply(truth, p), 2));
  const fd = M.fitRigid(dotsOnBone, Q);
  const ri = M.icp(surfQ, closest, fd.T, { P: dotsOnBone, Q });
  const e1 = offB(fd.T).mm, e2 = offB(ri.T).mm;
  sumDots += e1; sumIcp += e2; if (e2 < e1) better++;
}
ok(sumIcp < sumDots * 0.7 && better >= 15, `2 mm dot noise, 20 trials: dots-only ${(sumDots / 20).toFixed(2)} mm, refined ${(sumIcp / 20).toFixed(2)} mm (better in ${better}/20)`);
ok(!M.icp(surfQ.slice(0, 10), closest, start).ok, 'too few surface points refused');

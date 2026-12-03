// Node test: box mode step 4 maths (js/boxmath.js): depth stop along the rod line, push tracker (contact, hits), red edge, buzz.
// Run: node tests/boxstop.test.mjs
import { STOP, clearance, nearestPart, stopDepth, giveStop, PushTracker, pushPulse } from '../js/boxmath.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const mm = m => (m * 1000).toFixed(2);

// a made-up knee: floor (bone) at z = 0, a wall at x = 10 mm (bone), a meniscus slab 5 mm thick on the floor for x < -5 mm
const hard = (x, y, z) => Math.min(z, 0.01 - x);
const men = (x, y, z) => Math.max(z - 0.005, x + 0.005);   // inside where z < 5 mm and x < -5 mm
const none = () => Infinity;
const scopePts = [{ o: [0, 0, 0], r: STOP.scopeGapM, men: true }];
const down = [0, 0, -1], hole = [0, 0, 0.02];                 // hole 20 mm above the floor, rod straight down

// ---- 1. straight down onto the floor
let c = clearance(scopePts, hole, down, hard, none);
let r = stopDepth(c, null, 0.03);
ok(r.stopped && Math.abs(r.D - 0.0195) < 5e-5, `scope straight down: stops 0.5 mm off the floor (depth ${mm(r.D)} mm, want 30)`);
ok(Math.abs(r.push - 0.0105) < 5e-5, `push = hand depth - stop (${mm(r.push)} mm)`);
r = stopDepth(c, null, 0.01);
ok(!r.stopped && r.D === 0.01 && r.push === 0 && Math.abs(r.clear - 0.0095) < 1e-6, 'hand 10 mm in: free, drawn = hand depth');

// ---- 2. slanted 45°: hits the floor at depth (20 - 0.5) mm × √2
const d45 = [Math.SQRT1_2, 0, -Math.SQRT1_2], h2 = [-0.03, 0, 0.02];
r = stopDepth(clearance(scopePts, h2, d45, hard, none), null, 0.05);
ok(r.stopped && Math.abs(r.D - 0.0195 * Math.SQRT2) < 1e-4, `45° line: stops at ${mm(r.D)} mm (exact ${mm(0.0195 * Math.SQRT2)})`);

// ---- 3. never inside: every drawn depth along a hand path keeps the clearance >= 0
let prev = null, worst = Infinity;
c = clearance(scopePts, hole, down, hard, none);
for (let i = 0; i <= 200; i++) {
  const want = 0.04 * Math.abs(Math.sin(i / 15));          // the hand moves in and out, up to 20 mm past the floor
  r = stopDepth(c, prev, want); prev = r.D; worst = Math.min(worst, c(r.D));
}
ok(worst > -1e-9, `hand in and out 200 frames: drawn lens never closer than 0.5 mm (worst clearance ${mm(worst)} mm)`);

// ---- 4. the rod turns into the wall: slides back along the shaft
const hw = [0, 0, 0.03];
const tilt = a => [Math.sin(a), 0, -Math.cos(a)];
prev = null; worst = Infinity; let backs = 0;
for (let i = 0; i <= 60; i++) {                            // swing from straight down to 40° toward the wall, hand 40 mm in
  const d = tilt(i / 60 * 40 * Math.PI / 180), cc = clearance(scopePts, hw, d, hard, none);
  r = stopDepth(cc, prev, 0.04); if (prev !== null && r.D < prev - 1e-5) backs++; prev = r.D; worst = Math.min(worst, cc(r.D));
}
const dEnd = tilt(40 * Math.PI / 180), wallD = (0.01 - 0.0005) / dEnd[0];
ok(worst > -1e-6 && backs > 5, `turned into the wall: slides back (${backs} frames), never inside (worst ${mm(worst)} mm)`);
ok(Math.abs(prev - Math.min(wallD, (0.03 - 0.0005) / -dEnd[2])) < 1e-4, `ends on the wall: depth ${mm(prev)} mm (exact ${mm(Math.min(wallD, (0.03 - 0.0005) / -dEnd[2]))})`);

// ---- 5. flat angle along the floor: stops near the right place, never inside
const flat = [Math.cos(0.035), 0, -Math.sin(0.035)], hf = [-0.06, 0, 0.0015];   // 2° down, 1.5 mm above the floor
r = stopDepth(clearance(scopePts, hf, flat, hard, none), null, 0.05);
const exact = (0.0015 - 0.0005) / Math.sin(0.035);
ok(r.stopped && r.D <= exact + 1e-6 && exact - r.D < 0.003, `2° flat approach: stops at ${mm(r.D)} mm (exact ${mm(exact)}), not past it`);

// ---- 6. probe: hook sticking out sideways (5 mm along -x); the meniscus gives from where it was touched
const hookPts = [0, 0.25, 0.5, 0.75, 1].map(k => ({ o: [-0.005 * k, 0, 0], r: STOP.probeR, men: true }));
const grad = f => p => { const g = [0, 1, 2].map(a => { const q1 = [...p], q2 = [...p]; q1[a] += 1e-4; q2[a] -= 1e-4; return f(...q1) - f(...q2); }); const l = Math.hypot(...g); return g.map(x => x / l); };
const hp = [-0.006, 0, 0.03];                               // bend above x = -6 mm: the hook tip is over the meniscus (x = -11 mm)
let g = giveStop(hookPts, hp, down, hard, men, null, 0.05, 0, null, grad(men));
ok(g.r.stopped && !g.eng && Math.abs(g.r.D - (0.03 - 0.005 - 0.0007)) < 1e-4, `probe, give 0: hook tip stops on the meniscus top (depth ${mm(g.r.D)} mm)`);
let n = nearestPart(hookPts, hp, down, hard, men, g.r.D);
ok(n.field === 'men' && n.i >= 0, `the meniscus stopped it (hook point ${n.i})`);
g = giveStop(hookPts, hp, down, hard, men, null, 0.05, 0.003, null, grad(men));
ok(g.eng && g.r.stopped && Math.abs(g.r.D - (0.03 - 0.005 - 0.0007 + 0.003)) < 1e-4, `give 3 mm: engaged, the hook goes 3 mm in from the touch (depth ${mm(g.r.D)} mm)`);
ok(nearestPart(hookPts, hp, down, hard, men, g.r.D, g.eng).field === 'men', 'the give limit is what stops it (tissue = meniscus)');
// a THIN meniscus (1 mm, z 10..11 mm) over empty space: it cannot be pushed through (the give counts from the touch)
const thin = (x, y, z) => Math.max(Math.abs(z - 0.0105) - 0.0005, x + 0.005);
let pv = null, eng = null, dmax = 0;
for (let i = 0; i <= 50; i++) { const r2 = giveStop(hookPts, hp, down, hard, thin, pv, 0.012 + i * 0.0005, 0.003, eng, grad(thin)); pv = r2.r.D; eng = r2.eng; dmax = Math.max(dmax, pv); }
const entry = 0.03 - 0.011 - 0.0007;
ok(eng && Math.abs(pv - (entry + 0.003)) < 1e-4 && dmax < entry + 0.003 + 1e-6, `thin 1 mm meniscus, hand pushed 23 mm past it: hook only 3 mm past the touch (depth ${mm(pv)} mm, floor at ${mm(0.03 - 0.0007)})`);
let r3 = giveStop(hookPts, hp, down, hard, thin, pv, entry - 0.001, 0.003, eng, grad(thin));
ok(!r3.eng && Math.abs(r3.r.D - (entry - 0.001)) < 1e-9, 'hand back 1 mm above the touch: released, the hook follows the hand');
r3 = giveStop(hookPts, hp, down, hard, thin, r3.r.D, 0.05, 0, null, grad(thin));
ok(!r3.eng && Math.abs(r3.r.D - entry) < 1e-4, 'give 0: the thin meniscus is hard');
const hb = [0.004, 0, 0.03];                                // over bone only (x = -1 … 4 mm): the floor stops it
g = giveStop(hookPts, hb, down, hard, men, null, 0.05, 0.003, null, grad(men));
n = nearestPart(hookPts, hb, down, hard, men, g.r.D, g.eng);
ok(g.r.stopped && !g.eng && Math.abs(g.r.D - (0.03 - 0.0007)) < 1e-4 && n.field === 'hard', `over bone: the round tip stops on the floor (${mm(g.r.D)} mm, ${n.field}), no give`);

// ---- 7. push tracker: contact with hysteresis, one hit per contact, re-arm, end
const t = new PushTracker(), hit = 0.003, S = (push, clear = 0) => ({ push, stopped: push > 0, clear, tissue: 'cartilage' });
const evs = [];
const step = s => { const e = t.update(s, hit); evs.push(...e); return e; };
step(S(0.0003));
ok(!t.on && evs.length === 0, 'hand 0.3 mm past: no contact yet');
ok(step(S(0.0006)).some(e => e.kind === 'start') && t.on, 'hand 0.6 mm past: contact starts');
for (const p of [0.0002, 0, 0.0001]) step(S(p, 0.0003));   // tremor around the surface
ok(t.on && !evs.some(e => e.kind === 'end'), 'tremor 0–0.3 mm around the surface: contact stays (no on/off buzz)');
step(S(0.002));
ok(t.hits.cartilage === 0 && Math.abs(t.red(hit) - (0.3 + 0.7 * 2 / 3)) < 1e-9, `2 mm push: no hit; red edge ${t.red(hit).toFixed(2)}`);
ok(Math.abs(t.buzz(hit) - (0.1 + 0.4 * 0.5)) < 1e-9, `2 mm push: resistance buzz ${t.buzz(hit).toFixed(2)}`);
step(S(0.0031)); step(S(0.004)); step(S(0.0025));
ok(t.hits.cartilage === 1 && evs.filter(x => x.kind === 'hit').length === 1, `3 mm push: ONE cartilage hit (${t.hits.cartilage}), not more while pushing on`);
step(S(0.001)); step(S(0.0035));
ok(t.hits.cartilage === 2, 'push back under 1.5 mm, then 3 mm again: second hit');
const e = step(S(0, 0.0007));
ok(e.some(x => x.kind === 'end') && !t.on && t.red(hit) === 0, 'hand 0.7 mm back in front of the surface: contact ends, no red edge');
ok(Math.abs(t.maxPushM - 0.004) < 1e-12, 'deepest push kept (4.0 mm)');
step(S(0.0006)); step({ push: 0.004, stopped: true, clear: 0, tissue: 'bone' });
ok(t.hits.bone === 1 && t.hits.cartilage === 2, 'slid onto bone: hit counted for bone');
ok(step(null).some(x => x.kind === 'end') && !t.on, 'out of the hole: contact ends');
ok(pushPulse({ kind: 'hit', tissue: 'cartilage' })[0] === 1 && pushPulse({ kind: 'start', tissue: 'bone' })[0] > pushPulse({ kind: 'start', tissue: 'meniscus' })[0] && pushPulse({ kind: 'end' }) === null,
  'pulses: cartilage hit strongest; bone touch firmer than meniscus; none at the end');

console.log(fails ? `\n${fails} FAILED` : '\nAll box stop tests passed');
process.exit(fails ? 1 : 0);

// Node test: box mode maths (js/boxmath.js). Run: node tests/box.test.mjs
import { boxFrame, fulcrum, inHole, HoleLock, Sampler, distText, dist, segDist } from '../js/boxmath.js';
import { defaults } from '../js/settings.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const near = (a, b, t = 1e-6) => Math.abs(a - b) < t;

// AL, AM on the front wall (z = -0.5, user at z = +0.5); TOP 5 cm further on the top surface
const al = [0, 1.0, -0.5], am = [0.05, 0.95, -0.5], top = [0.02, 1.1, -0.45], eye = [0, 1.5, 0.5];
const f = boxFrame(al, am, top, eye);
ok(near(f.x[1], 0) && near(Math.hypot(...f.x), 1), 'x = AL->AM flattened (horizontal, unit)');
ok(near(f.holes.al.n[2], -1) && near(f.holes.al.n[1], 0), 'front inward = horizontal, away from the user');
ok(f.holes.top.n[1] === -1, 'TOP inward = down');
ok(near(f.alAmM, Math.hypot(0.05, 0.05)), 'AL–AM = 7.1 cm');
ok(boxFrame(al, am, [0.0, 1.0, -0.5 + 0.07], eye).warn === false, 'AL–TOP within 1 cm of AL–AM: no warning');
ok(f.warn === true && /WARNING/.test(distText(f)), 'distances differing > 1 cm: warning text');
ok(boxFrame(al, am, top, [0, 1.5, -1.5]).holes.al.n[2] === 1, 'user on the other side: front inward flips');

// fulcrum: handle 30 cm in front of the hole, rod 40 cm long -> depth 10 cm along the line handle->hole
const H = [0.01, 1.05, -0.2], hole = al, L = 0.4, r = fulcrum(H, L, hole);
ok(near(r.depth, L - dist(H, hole)), 'depth = L - |hole - H|');
ok(near(dist(r.tip, [H[0] + r.d[0] * L, H[1] + r.d[1] * L, H[2] + r.d[2] * L]), 0), 'tip = H + d·L');
ok(segDist(hole, H, r.tip) < 1e-9, 'rod passes exactly through the hole');
ok(fulcrum(H, 0.1, hole).depth === 0, 'rod too short: depth 0');

// lock: free rod aimed at AL, tip 3 cm past the wall -> in; pulled back to depth < 0.5 cm -> out
const lock = new HoleLock(), dir = [0, 0, -1], Hs = [0.003, 1.004, 0.1];
let s = lock.step(Hs, dir, 0.63, f, () => false);
ok(s.id === 'al' && s.changed && near(s.f.depth, 0.03, 1e-3), 'rod 3 cm past AL: locked in AL');
s = lock.step([0.05, 1.1, 0.2], dir, 0.9, f, () => false);
ok(s.id === 'al' && !s.changed, 'stays locked while the handle moves (even > 1 cm off the line)');
s = lock.step(Hs, dir, 0.603 - 0.003 + 0.0, f, () => false);  // 0.6 m = distance to the hole: depth ~0
ok(s.id === null && s.changed, 'depth 0.3 cm < 0.5 cm: leaves the hole');
ok(!inHole(Hs, [0.003, 1.004, -0.4999 + 0.0], hole, f.holes.al.n), 'tip not past the wall: not in');
ok(!inHole([0.2, 1.0, 0.1], [0.2, 1.0, -0.4], hole, f.holes.al.n), 'rod 20 cm away from the hole: not in');
const l2 = new HoleLock();
ok(l2.step(Hs, dir, 0.63, f, id => id === 'al').id !== 'al', 'one instrument per hole: AL taken -> not locked');

// sampler: still hand averages; shaky hand fails
const sm = new Sampler(0.5, 0.003); sm.start(0); let res = null;
for (let i = 0; i <= 60 && !res; i++) res = sm.add(i / 100, [1 + (i % 2) * 0.0005, 2, 3]);
ok(res && res.ok && near(res.mean[0], 1.00025, 1e-4), 'still samples: ok, mean');
sm.start(0); res = null;
for (let i = 0; i <= 60 && !res; i++) res = sm.add(i / 100, [1 + i * 0.001, 2, 3]);
ok(res && !res.ok, 'moving hand: not ok');

// settings defaults: box off (Sawbones default), saved calibration shape
const d = defaults();
ok(d.box.on === false && d.box.cal.has === false && d.box.cal.al.length === 3, 'settings.box default off');
console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);

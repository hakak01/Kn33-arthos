// Node test: box mode maths (js/boxmath.js). Run: node tests/box.test.mjs
import fs from 'fs';
import { boxFrame, fulcrum, inHole, HoleLock, Sampler, distText, dist, segDist, kneePlacement, tibiaFrame, tibPoint, PORTAL_DEFAULT_MM,
  toAnchor, fromAnchor, dirToAnchor, dirFromAnchor, linePivot, swingGrade, LineSampler, SWING } from '../js/boxmath.js';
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
ok(s.id === null && s.changed, 'depth ~0 (< 3 mm): leaves the hole');
ok(!inHole(Hs, [0.003, 1.004, -0.4999 + 0.0], hole, f.holes.al.n), 'tip not past the wall: not in');
ok(!inHole([0.2, 1.0, 0.1], [0.2, 1.0, -0.4], hole, f.holes.al.n), 'rod 20 cm away from the hole: not in');
const l2 = new HoleLock();
ok(l2.step(Hs, dir, 0.63, f, id => id === 'al').id !== 'al', 'one instrument per hole: AL taken -> not locked');

// v20.2: gap between "in" (tip 8 mm past the wall) and "out" (depth < 3 mm): hand tremor near the limit does not buzz on/off
const dH = dist(Hs, hole), l3 = new HoleLock();
ok(l3.step(Hs, dir, dH + 0.006, f, () => false).id === null, 'tip 6 mm past the wall: not in yet (enter at 8 mm)');
ok(l3.step(Hs, dir, dH + 0.009, f, () => false).id === 'al', 'tip 9 mm past: in');
ok(l3.step(Hs, dir, dH + 0.005, f, () => false).id === 'al', 'back to 5 mm: still in (no on/off buzz)');
ok(l3.step(Hs, dir, dH + 0.002, f, () => false).id === null, 'depth 2 mm: out');

// v20.2: anchor frame (column-major 4×4 like XRRigidTransform.matrix): turned 30° about y and moved
{
  const c = Math.cos(Math.PI / 6), sn = Math.sin(Math.PI / 6);
  const M = [c, 0, -sn, 0, 0, 1, 0, 0, sn, 0, c, 0, 0.3, -0.1, 0.7, 1];
  const p = [0.12, 1.03, -0.45], q = toAnchor(M, p), back = fromAnchor(M, q);
  ok(dist(back, p) < 1e-12, 'room -> anchor -> room: same point');
  ok(near(dist(q, [0, 0, 0]), dist(p, [0.3, -0.1, 0.7])), 'anchor frame keeps distances');
  const n = [0, 0, -1], m = dirFromAnchor(M, dirToAnchor(M, n));
  ok(dist(m, n) < 1e-12 && near(Math.hypot(...dirToAnchor(M, n)), 1), 'directions: rotation only, unit kept');
  // room moved between sessions: same anchor-frame points, new anchor pose -> holes move with the anchor
  const M2 = [...M]; M2[12] += 0.05;
  ok(near(fromAnchor(M2, q)[0] - p[0], 0.05), 'new session, anchor 5 cm away: the saved hole follows it');
}

// v21.0 swing calibration: rod lines through a hole point; the hole = point closest to all lines
{
  const P = [0.02, 1.1, -0.5], L = 0.30, inside = 0.03;           // rod 30 cm, tip 3 cm past the hole
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const cone = (deg, noiseM = 0, n = 40, planar = false) => Array.from({ length: n }, (_, k) => {
    const a = 2 * Math.PI * k / n, th = deg * Math.PI / 180;
    const d0 = planar ? [Math.sin(th * Math.cos(a)), 0, -Math.cos(th * Math.cos(a))] : [Math.sin(th) * Math.cos(a), Math.sin(th) * Math.sin(a), -Math.cos(th)];
    const H = [0, 1, 2].map(i => P[i] - d0[i] * (L - inside) + rnd() * 2 * noiseM);   // handle point
    return { a: H, d: d0 };
  });
  let r = linePivot(cone(10));
  ok(r && dist(r.p, P) < 1e-9 && near(r.spreadDeg, 10, 0.01) && r.rmsMM < 1e-6, `cone swing 10°: hole found exactly, swing ${r.spreadDeg.toFixed(1)}°`);
  ok(near(L - r.along, inside, 1e-9) && swingGrade(r, L).ok, 'tip 30 mm inside: grade ok (' + swingGrade(r, L).text + ')');
  r = linePivot(cone(8, 0.0005));
  ok(dist(r.p, P) * 1000 < 0.5 && r.rmsMM < 1, `hand noise 0.5 mm: hole within ${(dist(r.p, P) * 1000).toFixed(2)} mm, lines meet ${r.rmsMM.toFixed(2)} mm`);
  r = linePivot(cone(8, 0, 40, true));
  ok(r && dist(r.p, P) < 1e-6, 'side-to-side swing only (one plane): hole still found');
  // tip length error: the hole does not move (only the rod LINE is used)
  const long = cone(8).map(({ a, d }) => ({ a: a.map((x, i) => x - d[i] * 0.01), d }));   // handle point 10 mm further back
  ok(dist(linePivot(long).p, P) < 1e-9, 'rod 10 mm longer than calibrated: hole point unchanged');
  ok(!swingGrade(linePivot(cone(3)), L).ok && /too small/.test(swingGrade(linePivot(cone(3)), L).text), 'swing 3°: too small');
  ok(!swingGrade(linePivot(cone(8, 0.006)), L).ok && /do not meet/.test(swingGrade(linePivot(cone(8, 0.006)), L).text), 'box/rod slipping (6 mm): lines do not meet');
  ok(!swingGrade(linePivot(cone(8)), L - 0.028).ok, 'tip only 2 mm past the turning point: rejected');
  ok(linePivot(cone(0)) === null && !swingGrade(null, L).ok, 'no swing at all: no result');
  const ls = new LineSampler(); ls.start(0); let out = null;
  for (let i = 0; i <= 40 && !out; i++) out = ls.add(i * 0.1, [0, 1, 0], [0, 0, -2]);
  ok(out && out.length === 31 && near(out[0].d[2], -1), `line sampler: ${SWING.seconds} s recorded (31 lines), directions made unit`);
  ls.start(0); out = null; for (let i = 0; i <= 3 && !out; i++) out = ls.add(i * 1.0, [0, 1, 0], [0, 0, -1]);
  ok(Array.isArray(out) && out.length === 0, 'too few lines in 3 s (slow tracking): empty -> "too few"');
}

// sampler: still hand averages; shaky hand fails
const sm = new Sampler(0.5, 0.003); sm.start(0); let res = null;
for (let i = 0; i <= 60 && !res; i++) res = sm.add(i / 100, [1 + (i % 2) * 0.0005, 2, 3]);
ok(res && res.ok && near(res.mean[0], 1.00025, 1e-4), 'still samples: ok, mean');
sm.start(0); res = null;
for (let i = 0; i <= 60 && !res; i++) res = sm.add(i / 100, [1 + i * 0.001, 2, 3]);
ok(res && !res.ok, 'moving hand: not ok');

// ---------- step 2: knee placement ----------
{
  const man = JSON.parse(fs.readFileSync(new URL('../models/atlas/manifest.json', import.meta.url), 'utf8')).menisci;
  const tib = tibiaFrame(man.medial_meniscus.frame, man.lateral_meniscus.frame);
  // box seen from the front: user at z=+1 looking toward -z; AL left, AM right (x = AL->AM = +x), 48 mm apart, TOP 48 mm from AL
  const al = [0, 1, 0], am = [0.048, 1, 0], top = [0.0, 1.1, 0.0 + 0.048];
  const fb = boxFrame(al, am, top, [0.02, 1.3, 1.0]);
  const p = kneePlacement(fb, tib);
  ok(p && p.handedOK && !p.warn, 'knee placed (right knee, AL left of AM seen from the front)');
  // rotation is a proper rotation
  const R = p.R, det = R[0] * (R[4] * R[8] - R[5] * R[7]) - R[1] * (R[3] * R[8] - R[5] * R[6]) + R[2] * (R[3] * R[7] - R[4] * R[6]);
  ok(near(det, 1, 1e-6), 'rotation matrix has det +1');
  const ap = v => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2] + p.t[0], R[3] * v[0] + R[4] * v[1] + R[5] * v[2] + p.t[1], R[6] * v[0] + R[7] * v[1] + R[8] * v[2] + p.t[2]];
  const rot = v => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
  const pa = tibPoint(tib, PORTAL_DEFAULT_MM.al), pm = tibPoint(tib, PORTAL_DEFAULT_MM.am);
  ok(dist(ap(pa), al) * 1000 < 1 && dist(ap(pm), am) * 1000 < 1, 'portal points land on the AL / AM holes (< 1 mm, spacing 48 mm = knee 48 mm)');
  const up = rot(tib.u), ant = rot(tib.e1), med = rot(tib.e2);
  ok(near(up[1], 1, 1e-6), 'tibia proximal axis (plateau normal) points up');
  ok(near(ant[2], 1, 1e-6), 'front of the knee points toward the user (+z here)');
  ok(near(med[0], 1, 1e-6), 'medial direction = AL->AM');
  // spacing 60 mm: error shared, 6 mm each; > 8 mm: warning
  const f60 = boxFrame(al, [0.06, 1, 0], top, [0.02, 1.3, 1.0]), p60 = kneePlacement(f60, tib);
  ok(near(p60.errMM.al, 6, 0.2) && near(p60.errMM.am, 6, 0.2) && !p60.warn, '60 mm box spacing: 6 mm error each, shared, no warning');
  const f80 = boxFrame(al, [0.08, 1, 0], top, [0.02, 1.3, 1.0]);
  ok(kneePlacement(f80, tib).warn, '80 mm box spacing: warning');
  // AL and AM swapped (AM on the left): wrong sides for a right knee
  const fs_ = boxFrame([0.048, 1, 0], [0, 1, 0], top, [0.02, 1.3, 1.0]);
  ok(!kneePlacement(fs_, tib).handedOK && /wrong sides/.test(kneePlacement(fs_, tib).text), 'AL/AM swapped: handedness warning');
  ok(kneePlacement(null, tib) === null && kneePlacement(fb, null) === null, 'no frame / no atlas: null');
  // default portals sit outside the bones and menisci of the atlas SDF (clear entry)
}

// settings defaults: box off (Sawbones default), saved calibration shape
const d = defaults();
ok(d.box.portals.al.length === 3 && d.box.portals.am[0] === 24, 'settings.box.portals default');
ok(d.box.method === 'swing', 'settings.box.method default: swing');
ok(d.box.on === false && d.box.cal.has === false && d.box.cal.al.length === 3, 'settings.box default off');
console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);

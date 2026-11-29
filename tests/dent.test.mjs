// Node test: probe phase 5, meniscus dents and lifts (js/dentmath.js).   node tests/dent.test.mjs
// Part 1: a flat "meniscus" slab (top y = 0, base y = −6 mm). Part 2: the real atlas menisci (models/atlas/joint_sdf.bin).
import fs from 'fs';
import zlib from 'zlib';
import { DENT, DentTracker, deepest, dentMoveJS, dentWeight, freeOfVertices } from '../js/dentmath.js';
import { parseSDF, gradient } from '../js/sdf.js';

let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const mm = x => (x * 1000).toFixed(2);
const DT = 1 / 72, R = 0.0007;

// ---------- 1. flat slab ----------
const slab = (x, y, z) => Math.max(y, -0.006 - y);   // inside < 0
const men = [{ key: 'medial_meniscus', f: slab, grad: p => gradient(slab, p, 0.0004), up: [0, 1, 0] }];
// probe hook pointing down: corner 5 mm above the tip
const probeAt = tip => ({ tip, corner: [tip[0], tip[1] + 0.005, tip[2]] });

let T = new DentTracker();
ok(T.update(probeAt([0, 0.0012, 0]), men, DT) === null, 'tip 0.5 mm above the surface: no dent');
let s = T.update(probeAt([0, -0.0013, 0]), men, DT);
ok(s && s.mode === 'dent' && Math.abs(s.depthMM - 2) < 0.05, `pressed 2 mm in from above = dent ${s && s.depthMM.toFixed(2)} mm`);
ok(s && Math.abs(s.V[1] + 0.002) < 5e-5 && Math.abs(s.V[0]) < 1e-6, `tissue moved down 2 mm (V = ${s && s.V.map(mm)} mm)`);
const top = dentMoveJS([0, 0, 0], s, 1), base = dentMoveJS([0, -0.006, 0], s, 1), side = dentMoveJS([0.005, 0, 0], s, 1);
ok(Math.abs(top[1] + 0.002) < 5e-5, `top surface under the tip: down ${mm(-top[1])} mm (the tip sits in the dent)`);
ok(Math.abs(base[1] + 0.006) < 0.0002, `base on the tibia hardly moves: ${mm(-0.006 - base[1])} mm`);
ok(side[1] > -0.0005 && side[1] < -0.0001, `5 mm to the side: ${mm(-side[1])} mm (a smooth bowl)`);
ok(Math.abs(dentMoveJS([0, 0, 0], s, 0)[1] + 0.002) < 5e-5, 'a dent near the outer rim (free 0) is as deep (local compression)');
s = T.update(probeAt([0.002, -0.0013, 0]), men, DT);
ok(s && Math.abs(s.C[0] - 0.002) < 1e-6 && Math.abs(s.V[0] - 0.002 * DENT.dent.friction) < 1e-6, `slide 2 mm while pressing: the dent follows (centre ${mm(s.C[0])} mm), tissue dragged ${mm(s.V[0])} mm`);
s = T.update(probeAt([0.002, -0.0093, 0]), men, DT);
ok(s && Math.abs(Math.hypot(...s.V) - DENT.maxM) < 1e-6, `pressed 10 mm: tissue moves at most ${DENT.maxM * 1000} mm`);
// let go
s = T.update(probeAt([0.002, 0.003, 0]), men, DT);
ok(s && s.amount < 1 && s.amount > 0.8, `tip lifted off: springs back (amount ${s && s.amount.toFixed(2)} after 1 frame)`);
let t = 0;
while (s && t < 1) { s = T.update(probeAt([0.002, 0.003, 0]), men, DT); t += DT; }
ok(!s && t < 0.7, `back to its shape after ${t.toFixed(2)} s`);
// a tracking jump while pressing lets go
T = new DentTracker();
T.update(probeAt([0, -0.001, 0]), men, DT);
s = T.update(probeAt([0.03, 0.01, 0]), men, DT);
ok(s && s.amount < 1, 'probe jumps 30 mm away: lets go (springs back)');
T = new DentTracker();
T.update(probeAt([0, -0.001, 0]), men, DT);
s = T.update(null, men, DT);
ok(s && s.amount < 1 && !T.on, 'probe lost while pressing: lets go at once (springs back)');
s = T.update(probeAt([0, -0.001, 0]), men, DT);
ok(s && s.amount === 1 && Math.abs(s.depthMM - 1.7) < 0.05, 'probe back: a new dent from where it is now (no jump from the old one)');
ok(new DentTracker().update(null, men, DT) === null, 'probe not seen: nothing');

// lift: hook under the slab (from below), then raised
T = new DentTracker();
// hook pointing UP under the edge: corner below the tip
const hookUp = tip => ({ tip, corner: [tip[0], tip[1] - 0.005, tip[2]] });
ok(T.update(hookUp([0, -0.0072, 0]), men, DT) === null, 'hook tip 0.5 mm under the meniscus: nothing');
T.update(hookUp([0, -0.0072, 0]), men, DT);
s = T.update(hookUp([0, -0.0047, 0]), men, DT);
ok(s && s.mode === 'lift' && Math.abs(s.liftMM - 2) < 0.05, `entered from below + raised 2 mm = lift ${s && s.liftMM.toFixed(2)} mm`);
const topL = dentMoveJS([0, 0, 0], s, 1), farL = dentMoveJS([0.006, 0, 0], s, 1);
ok(topL[1] > 0.0016 && topL[1] < 0.0021, `the top surface above the hook lifts too: ${mm(topL[1])} mm (the whole rim moves)`);
ok(farL[1] > 0.0005, `6 mm along the rim it still lifts ${mm(farL[1])} mm (wide lift)`);
ok(dentWeight([0, -0.006, 0], s, 1) > 0.95, 'lift: weight ~1 at the hook');
ok(Math.abs(dentWeight([0, -0.006, 0], s, 0) - DENT.minFree) < 0.02, `lift: the outer rim (free 0) moves ${DENT.minFree * 100} % (held by the capsule)`);

// the hook leg (not the tip) in the tissue: deepest point on the leg
const g = { tip: [0.004, 0.002, 0], corner: [0, -0.001, 0] };
const d = deepest(slab, g, R);
ok(d.gapM < 0 && d.k < 0.1, `hook leg in the tissue, tip out: deepest point near the bend (k ${d.k.toFixed(2)}, ${mm(d.gapM)} mm)`);

// freeOfVertices: a flat ring 10–20 mm around the centre
const pos = [];
for (let a = 0; a < 360; a += 3) for (const r of [0.010, 0.015, 0.020]) pos.push(r * Math.cos(a * Math.PI / 180), 0, r * Math.sin(a * Math.PI / 180));
const fr = freeOfVertices(new Float32Array(pos), [0, 0, 0], [0, 1, 0]);
ok(Math.abs(fr[0] - 1) < 1e-6 && Math.abs(fr[1] - 0.5) < 0.01 && Math.abs(fr[2]) < 1e-6, `free: inner edge ${fr[0].toFixed(2)}, middle ${fr[1].toFixed(2)}, outer rim ${fr[2].toFixed(2)}`);

// ---------- 2. the real atlas menisci ----------
const file = new URL('../models/atlas/joint_sdf.bin', import.meta.url);
let buf = fs.readFileSync(file);
if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
const F = parseSDF(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)).fields;
const man = JSON.parse(fs.readFileSync(new URL('../models/atlas/manifest.json', import.meta.url)));
const hard = (x, y, z) => Math.min(F.bones.dist(x, y, z), F.patella.dist(x, y, z));
for (const [key, fk] of [['medial_meniscus', 'meniscus_m'], ['lateral_meniscus', 'meniscus_l']]) {
  const fr2 = man.menisci[key].frame, u = fr2.u, f = (x, y, z) => F[fk].dist(x, y, z);
  const M = [{ key, f, grad: p => gradient(f, p, 0.0004), up: u }];
  const at = (th, r, h) => [0, 1, 2].map(i => fr2.c[i] + r * (Math.cos(th) * fr2.e1[i] + Math.sin(th) * fr2.e2[i]) + h * u[i]);
  // top: a point inside the meniscus body, then up along u to the surface
  let topP = null, under = null;
  for (let th = 0; th < 2 * Math.PI && !(topP && under); th += Math.PI / 18) for (let r = 0.006; r < 0.025; r += 0.001) {
    for (let h = -0.006; h < 0.008; h += 0.0005) {
      const p = at(th, r, h);
      if (f(...p) > -0.0012) continue;
      // up to the top surface: room above for the probe?
      let q = p; while (f(...q) < 0) q = q.map((x, i) => x + u[i] * 0.0002);
      const g2 = gradient(f, q, 0.0004), upCos = g2[0] * u[0] + g2[1] * u[1] + g2[2] * u[2];
      if (!topP && upCos > 0.8 && hard(...q.map((x, i) => x + u[i] * 0.003)) > 0.003) topP = q;
      // down to the under surface, room below for the hook tip (between meniscus and tibia)?
      let b = p; while (f(...b) < 0) b = b.map((x, i) => x - u[i] * 0.0002);
      const gb = gradient(f, b, 0.0004), dnCos = -(gb[0] * u[0] + gb[1] * u[1] + gb[2] * u[2]);
      if (!under && dnCos > 0.5 && hard(...b.map((x, i) => x - u[i] * 0.0012)) > 0.0008) under = b;
      break;
    }
  }
  ok(!!topP, `${key}: a top-surface spot with room above found`);
  if (topP) {
    const Td = new DentTracker(), tipAt = depth => { const tp = topP.map((x, i) => x + u[i] * (R - depth)); return { tip: tp, corner: tp.map((x, i) => x + u[i] * 0.005) }; };
    ok(Td.update(tipAt(-0.0005), M, DT) === null, `${key}: tip 0.5 mm above the top: nothing`);
    const s2 = Td.update(tipAt(0.0015), M, DT);
    ok(s2 && s2.mode === 'dent' && Math.abs(s2.depthMM - 1.5) < 0.3, `${key}: pressed 1.5 mm = dent ${s2 && s2.depthMM.toFixed(2)} mm`);
  }
  if (under) {
    const Tl = new DentTracker(), hookAt = up => { const tp = under.map((x, i) => x + u[i] * (up - R - 0.0003)); return { tip: tp, corner: tp.map((x, i) => x - u[i] * 0.005) }; };
    let s3 = null;
    for (let up = 0; up <= 0.002 + 1e-9; up += 0.00025) s3 = Tl.update(hookAt(up), M, DT);   // raised slowly, 0.25 mm a frame
    ok(s3 && s3.mode === 'lift' && s3.liftMM > 1.2, `${key}: hook 1 mm under the free edge, raised 2 mm = lift ${s3 && s3.liftMM.toFixed(2)} mm`);
  } else console.log(`   ${key}: no under-surface spot with room for the hook (meniscus lies flat on the tibia)`);
}

console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);

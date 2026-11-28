// Phase 1 maths tests (Node): hole closing, SDF build + file round trip, stop rule pull-back, envelope gradient.
// Run: node tests/sdf.test.mjs   (needs tools/parts/node_modules: cd tools/parts && npm install)
import { closeHoles, volume, weld } from '../tools/parts/close.mjs';
import { makeDistance, buildField, packSDF } from '../tools/parts/sdfbuild.mjs';
import { parseSDF, pullBack, gradient } from '../js/sdf.js';

let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const R = 0.02;

/** UV sphere (radius R, metres), triangles facing out. keep(tri centre) decides which triangles stay. */
function sphere(keep = () => true, nLat = 40, nLon = 80) {
  const pos = [], idx = [];
  for (let i = 0; i <= nLat; i++) for (let j = 0; j < nLon; j++) {
    const th = Math.PI * i / nLat, ph = 2 * Math.PI * j / nLon;
    pos.push(R * Math.sin(th) * Math.cos(ph), R * Math.sin(th) * Math.sin(ph), R * Math.cos(th));
  }
  const v = (i, j) => i * nLon + (j % nLon);
  for (let i = 0; i < nLat; i++) for (let j = 0; j < nLon; j++) {
    for (const t of [[v(i, j), v(i + 1, j), v(i + 1, j + 1)], [v(i, j), v(i + 1, j + 1), v(i, j + 1)]]) {
      if (new Set(t).size < 3 && i !== 0 && i !== nLat - 1) continue;
      const c = [0, 1, 2].map(a => t.reduce((s, k) => s + pos[3 * k + a], 0) / 3);
      if (keep(c)) idx.push(...t);
    }
  }
  return { pos: Float32Array.from(pos), idx: Uint32Array.from(idx) };
}
const vol = (pos, idx) => { const { wid, P } = weld(pos), T = []; for (let t = 0; t < idx.length; t += 3) T.push([wid[idx[t]], wid[idx[t + 1]], wid[idx[t + 2]]]); return volume(P, T); };
const full = 4 / 3 * Math.PI * R ** 3, fullMesh = sphere(), meshVol = vol(fullMesh.pos, fullMesh.idx);

// ---------- 1. close a sphere with its top cap cut off (z > 10 mm) and a small hole on the side ----------
const cut = sphere(c => c[2] < 0.01 && !(c[0] > 0.017 && Math.abs(c[1]) < 0.002 && Math.abs(c[2]) < 0.002));
const r = closeHoles(cut.pos, cut.idx);
ok(r.loops.length === 2 && r.after.open === 0 && r.after.nonManifold === 0 && r.after.inconsistent === 0,
  `holes closed: ${r.loops.length} loops, open edges ${r.before.open} → ${r.after.open}, doubled ${r.after.nonManifold}`);
const vCut = vol(cut.pos, cut.idx), vClosed = vol(r.pos, r.idx), capV = Math.PI * 0.01 ** 2 * (3 * R - 0.01) / 3;
console.log(`   volume: sphere mesh ${(meshVol * 1e6).toFixed(2)} cm³, flat cut would lose ${(capV * 1e6).toFixed(2)} cm³, patched ${(vClosed * 1e6).toFixed(2)} cm³`);
ok(vClosed > meshVol - capV * 0.5 && vClosed < meshVol * 1.02, 'the patch bulges like the missing cap (keeps more than half of the cut-off volume)');
let out = 0, inn = 0;   // a patch inside the true surface is safe for the stop rule (the real bone stops the rod first)
for (let v = cut.pos.length / 3; v < r.pos.length / 3; v++) {
  const e = Math.hypot(r.pos[3 * v], r.pos[3 * v + 1], r.pos[3 * v + 2]) - R;
  out = Math.max(out, e); inn = Math.max(inn, -e);
}
ok(out < 0.0005 && inn < 0.005, `patch never outside the true sphere (max ${(out * 1000).toFixed(2)} mm out, ${(inn * 1000).toFixed(2)} mm in, hole 35 mm wide)`);
ok(r.capStart === cut.idx.length / 3 && !r.flipped, `scanned triangles kept first (${r.capStart}), patches after; not flipped`);
const inv = Uint32Array.from(cut.idx); for (let t = 0; t < inv.length; t += 3) [inv[t + 1], inv[t + 2]] = [inv[t + 2], inv[t + 1]];
const ri = closeHoles(cut.pos, inv);
ok(ri.flipped && vol(ri.pos, ri.idx) > 0, 'an inside-out scan is turned to face outward');

// ---------- 2. SDF of the full sphere: file round trip, accuracy, sign ----------
const D = makeDistance(fullMesh.pos, fullMesh.idx);
const box = { min: [-0.03, -0.03, -0.03], max: [0.03, 0.03, 0.03] };
const f = buildField([D], box);
const bytes = packSDF([{ key: 'ball', parts: ['ball'], ...f }]);
const sdf = parseSDF(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), F = sdf.fields.ball;
const rMesh = Math.cbrt(meshVol / full) * R;          // the mesh is a little smaller than R (flat triangles)
let seed = 1;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
let errMax = 0, signBad = 0, n = 0;
for (let i = 0; i < 3000; i++) {
  const u = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1], L = Math.hypot(...u), rr = rMesh + (rnd() * 2 - 1) * 0.003;
  const p = u.map(x => x / L * rr), exact = D(...p), got = F.dist(...p);
  errMax = Math.max(errMax, Math.abs(got - exact)); n++;
  if (Math.abs(exact) > 0.0002 && Math.sign(got) !== Math.sign(exact)) signBad++;
}
ok(errMax < 0.00008, `stored SDF within ${(errMax * 1000).toFixed(3)} mm of the exact distance (3000 points within 3 mm)`);
ok(signBad === 0, `inside/outside right at all points more than 0.2 mm from the surface (${signBad} wrong)`);
ok(Math.abs(F.dist(0, 0, 0) + rMesh) < 0.001 && Math.abs(F.dist(0.031, 0, 0) - F.dist(0.03, 0, 0) - 0.001) < 1e-6,
  `centre ${(F.dist(0, 0, 0) * 1000).toFixed(1)} mm (deep inside); 1 mm outside the box = box edge value + 1 mm`);
console.log(`   file: ${(bytes.length / 1e3).toFixed(0)} kB, ${f.nBricks} fine blocks`);

// ---------- 3. stop rule: pull back along the shaft to 0.5 mm outside ----------
const d1 = [0, 0, -1];                                   // scope pointing down, lens 2 mm inside the top of the ball
const s1 = pullBack(F.dist.bind(F), [0, 0, rMesh - 0.002], d1);
const lens1 = F.dist(0, 0, rMesh - 0.002 - s1 * d1[2]);
ok(lens1 >= 0.0005 && lens1 < 0.00056, `straight in, 2 mm deep: pulled back ${(s1 * 1000).toFixed(2)} mm, lens ${(lens1 * 1000).toFixed(3)} mm outside`);
const d2 = [Math.SQRT1_2, 0, -Math.SQRT1_2], p2 = [0, 0, rMesh - 0.001];
const s2 = pullBack(F.dist.bind(F), p2, d2), lens2 = F.dist(...p2.map((x, a) => x - s2 * d2[a]));
ok(lens2 >= 0.0005 && lens2 < 0.00056, `at 45°, 1 mm deep: pulled back ${(s2 * 1000).toFixed(2)} mm, lens ${(lens2 * 1000).toFixed(3)} mm outside`);
ok(pullBack(F.dist.bind(F), [0, 0, rMesh + 0.003], d1) === 0, 'lens 3 mm outside: not pulled back');
// envelope: the gradient points away from the bone
const g = gradient(F.dist.bind(F), [0.012, 0.012, 0.012]), gu = Math.hypot(0.012, 0.012, 0.012);
ok(g.every(x => Math.abs(x - 0.012 / gu) < 0.02), `distance grows away from the bone: gradient ${g.map(x => x.toFixed(3)).join(', ')}`);

// ---------- 4. thin shell (open sheet, like the scanned top of a meniscus) ----------
const half = sphere(c => c[2] > 0);
const Ds = makeDistance(half.pos, half.idx, { shellM: 0.0005 });
const ds = Ds(0, 0, rMesh + 0.002), dIn = Ds(0, 0, rMesh - 0.002);
ok(Math.abs(ds - 0.0015) < 0.0002 && Math.abs(dIn - 0.0015) < 0.0002 && Ds(0, 0, rMesh) < 0, 'shell: 2 mm either side reads 1.5 mm; on the sheet it is negative');

console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);

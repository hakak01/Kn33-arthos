// Node test: DISEASE PLAN phase 3, the probe as a shaver (js/shavermath.js + Tear.tissueAt in js/tearmath.js).
//   node tests/shaver.test.mjs
// Uses the real atlas medial meniscus field (models/atlas/joint_sdf.bin) and its polar frame + profile (manifest.json).
import fs from 'fs';
import zlib from 'zlib';
import { parseSDF } from '../js/sdf.js';
import { SHAVER, RIM, shaverFrame, biteDepth, biteSphere, CutGrid, wallMesh, rimOf, rimText, decodeByte, chunksOf, chunkCells } from '../js/shavermath.js';
import { hookFrame } from '../js/probemath.js';
import { TEAR_GEOS, Tear, caseById } from '../js/tearmath.js';
import { profileSampler, fromPolar } from '../js/menwarp.js';

let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const D2R = Math.PI / 180, mm = x => (x * 1000).toFixed(2);
const add = (a, b) => a.map((x, i) => x + b[i]), sub = (a, b) => a.map((x, i) => x - b[i]), mul = (a, k) => a.map(x => x * k);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(...a);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const buf = zlib.gunzipSync(fs.readFileSync(new URL('../models/atlas/joint_sdf.bin', import.meta.url)));
const F = parseSDF(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)).fields;
const man = JSON.parse(fs.readFileSync(new URL('../models/atlas/manifest.json', import.meta.url)));
const info = JSON.parse(fs.readFileSync(new URL('../models/atlas/tears/tears.json', import.meta.url)));
const KEY = 'medial_meniscus', men = F.meniscus_m, Fr = man.menisci[KEY].frame, prof = profileSampler(man.menisci[KEY].profile);
const P = (thDeg, s, t = 0.5) => {   // built point at angle, width fraction s (0 free edge … 1 rim), height fraction t
  const th = thDeg * D2R, q = prof(th), r = q.rin + s * (q.rout - q.rin), top = q.hin + (q.hout - q.hin) * s;
  return fromPolar(Fr, [th, r, q.hb + t * (top - q.hb)]);
};

// ---------- 1. the shaver drawn on the probe ----------
{
  const f = hookFrame([0, -0.005, -0.2], 0, undefined, [0, 0, -1]), S = shaverFrame(f, 0.15);
  const axisDist = p => { const w = sub(p, f.corner), k = dot(w, S.d); return len(sub(w, mul(S.d, k))); };
  ok(Math.abs(len(sub(S.end, f.corner)) - SHAVER.endM) < 1e-9 && Math.abs(len(sub(S.end, S.dome)) - SHAVER.R) < 1e-9,
    `round end ${mm(SHAVER.endM)} mm past the bend, dome radius ${mm(SHAVER.R)} mm (4.5 mm shaver)`);
  ok(dot(S.n, f.h) < -0.999 && Math.abs(axisDist(S.win) - SHAVER.R) < 1e-9 && Math.abs(dot(S.n, S.d)) < 1e-9,
    'window: opposite the hook (180°), on the tube surface, square to the shaft');
  const S90 = shaverFrame(f, 0.15, 90);
  ok(Math.abs(dot(S90.n, f.h)) < 1e-9 && Math.abs(dot(S90.n, cross(S.d, f.h)) - 1) < 1e-9, 'window turned 90° about the shaft (hand roll / setting)');
  ok(len(sub(S.base, f.corner)) > 0.149 && axisDist(S.base) < 1e-9, 'shaft on the real probe line (clamp end -> bend)');
}

// ---------- 2. cut depth ----------
{
  let d = 0;
  for (let i = 0; i < 36; i++) d = biteDepth(d, 1 / 72, true, true, false);
  const half = d;
  for (let i = 0; i < 72; i++) d = biteDepth(d, 1 / 72, true, true, false);
  let t = 0;
  for (let i = 0; i < 36; i++) t = biteDepth(t, 1 / 72, true, true, true);
  ok(Math.abs(half - 0.002) < 1e-9 && d === SHAVER.depthM && t > half && biteDepth(d, 0.01, false, true, false) === 0 && biteDepth(d, 0.01, true, false, false) === 0,
    `cut depth: ${mm(half)} mm after 0.5 s (most ${mm(SHAVER.depthM)} mm), torn piece ${mm(t)} mm; 0 when stopped or off the tissue`);
  let w = SHAVER.depthM;
  for (let i = 0; i < 144; i++) w = biteDepth(w, 1 / 72, true, true, false, true);
  ok(Math.abs(w - 0.005) < 1e-6 && biteDepth(0.005, 0.01, true, true, false, false) === SHAVER.depthM && biteDepth(SHAVER.deepMaxM, 1, true, true, false, true) === SHAVER.deepMaxM,
    `window held still: the cut goes on deeper (${mm(w)} mm after 2 s more, most ${mm(SHAVER.deepMaxM)} mm); moving on = one pass deep again`);
  const b = biteSphere([0, 0, 0], [0, 0, 1], 0.002);
  ok(Math.abs(b.c[2] + b.r - 0.002) < 1e-12 && b.c[2] - b.r < -0.002, 'bite sphere: front 2 mm past the window, back inside the tube');
}

// ---------- 3. cut grid on the medial meniscus ----------
const lo = [1, 1, 1], hi = [-1, -1, -1];
for (let x = -0.01; x < 0.04; x += 0.001) for (let y = -0.07; y < -0.04; y += 0.001) for (let z = -0.02; z < 0.04; z += 0.001)
  if (men.dist(x, y, z) < 0) for (const [a, v] of [x, y, z].entries()) { lo[a] = Math.min(lo[a], v); hi[a] = Math.max(hi[a], v); }
const G = new CutGrid(lo.map(v => v - SHAVER.marginM), hi.map(v => v + SHAVER.marginM));
let t0 = performance.now();
G.setMen((x, y, z) => men.dist(x, y, z));
const setMs = performance.now() - t0, volMM3 = G.menCells * (G.h * 1000) ** 3;
ok(volMM3 > 2300 && volMM3 < 2900 && G.N < 700000, `grid ${G.n.join(' × ')} (${(G.N / 1000).toFixed(0)}k samples, 0.5 mm), meniscus ${volMM3.toFixed(0)} mm³, filled in ${setMs.toFixed(0)} ms`);
const cut = (x, y, z) => Math.max(men.dist(x, y, z), -G.dist(x, y, z));   // the meniscus after shaving (as js/parts.js)
const edge = P(150, 0.2);
ok(G.dist(...edge) === SHAVER.capM && cut(...edge) < 0, 'before: nothing removed (cap), the free edge is meniscus');
t0 = performance.now();
const got = G.bite(edge, SHAVER.biteR);
const biteMs = performance.now() - t0;
ok(got > 0 && G.dist(...edge) < -0.0015 && cut(...edge) > 0.0015 && G.dist(...P(150, 0.9)) > 0 && Math.abs(cut(...P(150, 0.9)) - men.dist(...P(150, 0.9))) < 1e-12,
  `one bite at the free edge: ${G.removedMM3().toFixed(1)} mm³ removed (${biteMs.toFixed(2)} ms); inside it is no longer meniscus; the rim is untouched`);
const bytes = G.bytes();
let worst = 0;
for (let q = 0; q < G.N; q += 97) worst = Math.max(worst, Math.abs(decodeByte(bytes[2 * q]) - Math.max(-SHAVER.capM, Math.min(SHAVER.capM, G.R[q]))));
ok(worst <= SHAVER.capM / 255 + 1e-9, `shader bytes: cut value within ${mm(worst)} mm (±${mm(SHAVER.capM)} mm range)`);

// ---------- 4. a sweep along the free edge: rim kept ----------
t0 = performance.now();
for (let th = 120; th <= 190; th += 0.5) G.bite(P(th, 0.2), SHAVER.biteR);
const sweepMs = performance.now() - t0;
const toXYZ = (th, r, h) => fromPolar(Fr, [th, r, h]);
let rim = rimOf(G, prof, toXYZ);
ok(rim.status === 'kept' && rim.narrowMM > 3 && rim.n >= 15 && rim.mostPct > 20 && rim.mostPct < 75,
  `sweep 120–190° along the free edge (${sweepMs.toFixed(0)} ms): ${rimText(rim)}`);
t0 = performance.now();
const W = wallMesh(G);
const wallMs = performance.now() - t0;
// every wall vertex lies on R = 0 and near the meniscus; faces point into the removed tissue (−∇R)
let onSurf = 0, near = 0, good = 0;
const grad = p => [0, 1, 2].map(a => { const e = [0, 0, 0]; e[a] = 0.0002; return G.dist(...add(p, e)) - G.dist(...sub(p, e)); });
for (let i = 0; i < W.n; i++) {
  const p = [W.pos[3 * i], W.pos[3 * i + 1], W.pos[3 * i + 2]];
  if (Math.abs(G.dist(...p)) < 0.15 * G.h) onSurf++;
  if (men.dist(...p) < 2 * G.h) near++;
}
for (let t = 0; t < W.index.length; t += 3) {
  const v = [0, 1, 2].map(k => [0, 1, 2].map(a => W.pos[3 * W.index[t + k] + a]));
  const n = cross(sub(v[1], v[0]), sub(v[2], v[0])), c = mul(add(add(v[0], v[1]), v[2]), 1 / 3);
  if (dot(n, grad(c)) < 0) good++;
}
const nT = W.index.length / 3;
ok(nT > 500 && onSurf / W.n > 0.9 && near / W.n > 0.97 && good / nT > 0.97,
  `cut wall: ${W.n} vertices, ${nT} triangles (${wallMs.toFixed(0)} ms), ${(100 * onSurf / W.n).toFixed(0)} % on the cut, ${(100 * near / W.n).toFixed(0)} % in the meniscus (±1 mm), ${(100 * good / nT).toFixed(1)} % facing the removed side`);
{ // the wall made in 16-cell blocks (only blocks a bite touched are rebuilt in the app) = the same wall, no gaps
  const B = G.box, ch = chunksOf(G, B.slice(0, 3), B.slice(3));
  let tris = 0, t1 = performance.now(), worstMs = 0;
  for (const c of ch) { const t = performance.now(); tris += wallMesh(G, chunkCells(G, c)).index.length / 3; worstMs = Math.max(worstMs, performance.now() - t); }
  ok(tris === nT, `wall in ${ch.length} blocks: ${tris} triangles (same as in one piece), slowest block ${worstMs.toFixed(1)} ms, all ${(performance.now() - t1).toFixed(0)} ms`);
}
ok(Math.abs(G.removedPct() - 100 * G.removedMM3() / volMM3) < 1e-6 && G.removedMM3() > 40,
  `removed ${G.removedMM3().toFixed(0)} mm³ = ${G.removedPct().toFixed(1)} % of the meniscus`);

// ---------- 5. too deep: thin rim, then cut through (segmental) ----------
for (let i = 0; i <= 12; i++) G.bite(P(160, 0.2 + 0.05 * i), SHAVER.biteR);   // up to s = 0.8: about 1.5 mm left
rim = rimOf(G, prof, toXYZ);
ok(rim.status === 'thin' && Math.abs(rim.thDeg - 160) <= 9, `shaved toward the rim at 160°: ${rimText(rim)}`);
for (let i = 0; i <= 6; i++) G.bite(P(160, 0.85 + 0.05 * i), SHAVER.biteR);
rim = rimOf(G, prof, toXYZ);
ok(rim.status === 'cut' && rim.narrowMM < RIM.cutMM && Math.abs(rim.thDeg - 160) <= 9, `through the rim: ${rimText(rim)}`);
G.reset();
ok(!G.any && G.removedMM3() === 0 && G.dist(...edge) === SHAVER.capM && rimOf(G, prof, toXYZ).status === 'none', 'reset: meniscus whole again');

// ---------- 6. torn pieces: which piece the window is on (displaced bucket handle) ----------
{
  const c = caseById('mm_bucket_disp'), Gt = { ...TEAR_GEOS[c.geo], hc: info.geos[c.geo].hc }, o = man.menisci.lateral_meniscus.frame;
  const field = b => Math.max(men.dist(b[0], b[1], b[2]), -G.dist(b[0], b[1], b[2]));   // as js/parts.js menDistCut
  const T = new Tear({ caseDef: c, geo: Gt, frame: Fr, profile: man.menisci[KEY].profile, field, notch: Fr.c.map((x, i) => (x + o.c[i]) / 2) });
  const mid = T.restMid(), now = T.movePoint(mid, T.weights(mid).slice());   // the middle of the displaced fragment, where it is now
  const a = T.tissueAt(now), rimPt = P(170, 0.9), b = T.tissueAt(rimPt);
  ok(a.frag && a.frag.id === 'inner' && len(sub(a.b, mid)) < 0.0005 && T.tornAt(a.b) && !b.frag && !T.tornAt(b.b) && T.dist(now) < 0,
    `displaced bucket handle: a point on it (moved ${(len(sub(now, mid)) * 1000).toFixed(1)} mm) maps back to the fragment as built (off ${mm(len(sub(a.b, mid)))} mm, torn); the rim part is not torn`);
  G.bite(a.b, SHAVER.biteR);   // shave the displaced fragment where it lies: the cut follows the fragment (built frame)
  ok(T.dist(now) > 0.001 && T.dist(rimPt) < 0, `a bite on the displaced fragment removes it there (now ${mm(T.dist(now))} mm outside); the rim stays`);
  G.reset();
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);

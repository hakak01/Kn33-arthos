// REALISM PLAN Phase 3: soft tissue with no real counterpart, made around the fitted atlas knee (models/atlas/atlas.glb).
// Dev tool, run in the container (never by the app). Prints numbers only.
//   cd tools/parts && node soft.mjs        (after atlas.mjs; ~1–2 min)
// Parts (all in the knee.glb scan frame, metres; +x medial, +y up the tibia, +z anterior; at 90° the femur shaft runs to -z):
//  1. SYNOVIUM = one surface: the joint capsule's synovial lining (inner wall), the suprapatellar pouch (above the
//     front of the femur) and the infrapatellar fat pad (bulging into the front of the joint). It is the border of the
//     joint cavity, an implicit solid: every bone "inflated" by a thickness h that falls to 0 where the capsule
//     attaches (tibia ~13 mm below the joint line, femur behind the posterior condyles / at the end of the pouch, the
//     patella's equator), joined by a smooth union, plus the front compartment, minus the fat pad (lobulated blob).
//     Cut out on a 1 mm grid (surface nets), smoothed, lightened (meshoptimizer). The parts lying inside bone are removed.
//  2. MEDIAL PLICA: a thin shelf of synovium from the medial wall of the pouch, around the front of the medial condyle,
//     down to the fat pad. 3. LIGAMENTUM MUCOSUM: a thin band from the front of the notch to the fat pad.
//  4. FRONDS: a few small floating synovial villi on the wall.
// Each vertex carries _SOFT (4 bytes): free (0 = fixed to bone / wall .. 1 = moves fully), fat (colour: synovium ->
// fat pad), phase (random, for the floating sway), sway (how much it floats). The app (js/soft.js) bends the
// vertices away from the scope in the vertex shader and lets them spring back.
// Output: models/atlas/soft.glb, soft_cavity.bin (cavity + fat pad fields on a 2 mm grid: the app tints the picture when
// the lens is in tissue) and soft.json (numbers). Same licence as the atlas (built on it): CC BY-SA 3.0.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Document, NodeIO } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { MeshoptSimplifier } from 'meshoptimizer';
import zlib from 'zlib';
import { makeDistance, packSDF } from './sdfbuild.mjs';
import { sampleGrid, surfaceNets, cleanMesh, taubin } from './isosurf.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), OUT = path.join(ROOT, 'models/atlas');
const log = (...a) => console.log(...a), t0 = Date.now(), r1 = x => +x.toFixed(1), r2 = x => +x.toFixed(2);
const MM = 0.001, MAXD = 0.02;                 // distances farther than 20 mm are not needed exactly

// ---------- small helpers (vectors in mm unless named …M) ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(...a);
const norm = a => mul(a, 1 / (len(a) || 1));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };   // smoothstep
const mix = (a, b, t) => a + (b - a) * t;
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k / 4; };   // smooth union
const smax = (a, b, k) => -smin(-a, -b, k);
let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
// smooth 3D value noise in [-1, 1] (lobules of the fat pad)
const hash = (i, j, k) => { let h = (i * 374761393 + j * 668265263 + k * 1274126177) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295 * 2 - 1; };
function noise(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = [x - i, y - j, z - k].map(t => t * t * (3 - 2 * t));
  let s = 0;
  for (let c = 0; c < 8; c++) { const a = c & 1, b = (c >> 1) & 1, d = c >> 2; s += hash(i + a, j + b, k + d) * (a ? u[0] : 1 - u[0]) * (b ? u[1] : 1 - u[1]) * (d ? u[2] : 1 - u[2]); }
  return s;
}

// ---------- 0. the fitted atlas (scan frame) ----------
const man = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
const io = new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
const A = {};
for (const node of (await io.read(path.join(OUT, man.file))).getRoot().listNodes()) {
  const prim = node.getMesh() && node.getMesh().listPrimitives()[0];
  if (prim) A[node.getName()] = { V: Float64Array.from(prim.getAttribute('POSITION').getArray()), T: Uint32Array.from(prim.getIndices().getArray()) };
}
const GROUPS = { fem: ['femur', 'femoral_cartilage'], tib: ['tibia', 'tibial_cartilage_m', 'tibial_cartilage_l'], pat: ['patella', 'patellar_cartilage'],
  men: ['medial_meniscus', 'lateral_meniscus'] };
const dist = {};
for (const k of [...Object.values(GROUPS).flat(), 'acl', 'pcl']) dist[k] = makeDistance(Float32Array.from(A[k].V), A[k].T);
/** Signed distance (mm) to a group of solids (union), capped at ±20 mm. */
const groupD = keys => (x, y, z) => {
  let best = Infinity;
  for (const k of keys) {
    const f = dist[k], u = f.unsigned(x, y, z, MAXD);
    const v = u === null ? f.sign(x, y, z, MAXD) * MAXD : f.sign(x, y, z, u) * u;
    if (v < best) best = v;
  }
  return best / MM;
};
const dF = groupD(GROUPS.fem), dT = groupD(GROUPS.tib), dP = groupD(GROUPS.pat), dM = groupD(GROUPS.men);
const meanOf = keys => { const s = [0, 0, 0]; let n = 0; for (const k of keys) { const V = A[k].V; for (let i = 0; i < V.length; i += 3) { s[0] += V[i]; s[1] += V[i + 1]; s[2] += V[i + 2]; n++; } } return mul(s, 1 / n / MM); };
const range = (keys, a) => { let lo = Infinity, hi = -Infinity; for (const k of keys) { const V = A[k].V; for (let i = a; i < V.length; i += 3) { lo = Math.min(lo, V[i] / MM); hi = Math.max(hi, V[i] / MM); } } return [lo, hi]; };

// anatomical reference numbers (mm), from the fitted atlas
const U = man.up;                                               // tibia axis (up the tibia)
const Pc = meanOf(['tibial_cartilage_m', 'tibial_cartilage_l']); // middle of the tibial plateau
const Cp = meanOf(['patella']), nP = norm(sub(Cp, meanOf(['patellar_cartilage'])));   // patella centre, its front direction
const shaftY = (() => { const V = A.femur.V; let s = 0, n = 0; for (let i = 0; i < V.length; i += 3) if (V[i + 2] < -0.06) { s += V[i + 1]; n++; } return s / n / MM; })();
const cartZ = range(['femoral_cartilage'], 2);                  // femoral cartilage from the posterior condyles (-z) to the trochlea (+z)
const xMid = (range(GROUPS.tib, 0)[0] + range(GROUPS.tib, 0)[1]) / 2;
const patY = range(['patella'], 1), plateauZ = range(['tibial_cartilage_m', 'tibial_cartilage_l'], 2), tibTop = range(['tibial_cartilage_m', 'tibial_cartilage_l'], 1)[1];
log(`atlas: plateau centre ${Pc.map(Math.round)} mm, femur shaft centre y ${r1(shaftY)} mm, femoral cartilage z ${cartZ.map(Math.round)} mm, ` +
  `patella y ${patY.map(Math.round)} mm, plateau front z ${Math.round(plateauZ[1])} mm, midline x ${r1(xMid)} mm`);

// ---------- 1. the joint cavity (negative inside) and the fat pad ----------
// h = how far the synovial wall stands off each bone (mm); below 0 = the capsule is attached (the wall sinks into bone)
const hFem = p => {
  const aw = ss(0, 14, p[1] - shaftY);                          // 0 = back/sides of the femur, 1 = its front (pouch side)
  const zA = mix(cartZ[0] - 6, cartZ[0] - 18, aw);              // attachment: just behind the posterior condyles; pouch end in front
  return mix(-2.5, mix(7, 9, aw), ss(zA, zA + 10, p[2]));
};
const hTib = p => {
  const t = dot(sub(p, Pc), U), aw = ss(plateauZ[1] - 20, plateauZ[1] - 8, p[2]);   // in front of the plateau: lower (fat pad, tendon)
  const tA = mix(-13, -22, aw);
  return mix(-2.5, 6, ss(tA, tA + 7, t));
};
const hPat = p => mix(6, -2.5, ss(-5, 3, dot(sub(p, Cp), nP)));   // attached around the patella's equator (front half outside)
const H_MEN = 3;
// front compartment (behind the fat pad, between the femur end, the patella's lower pole and the tibia)
const ANT = { c: [xMid, (patY[0] + tibTop) / 2, cartZ[1] - 6], r: [22, 11, 14] };
const ellD = (p, e) => { const q = [0, 1, 2].map(a => (p[a] - e.c[a]) / e.r[a]); return (len(q) - 1) * Math.min(...e.r); };
// fat pad: a lobulated blob in front, with two small wings (alar folds) along the sides of the patella's lower pole
const FAT = [{ c: [xMid, ANT.c[1] - 1, ANT.c[2] + 19], r: [21, 12, 14] },
  { c: [xMid - 16, patY[0] - 1, ANT.c[2] + 13], r: [6, 8, 7] }, { c: [xMid + 16, patY[0] - 1, ANT.c[2] + 13], r: [6, 8, 7] }];
// its back is a sloping plane (side view): from the patella's lower pole down to just in front of the plateau's front edge,
// so it fills the front of the notch above but stays in front of the ACL's tibial insertion below
const Y0 = patY[0], Z0 = cartZ[1] - 1, Y1 = tibTop - 2, Z1 = plateauZ[1] - 4;
const backD = p => { const zl = Z0 + (Z1 - Z0) * (p[1] - Y0) / (Y1 - Y0); return (zl - p[2]) / Math.hypot(1, (Z1 - Z0) / (Y1 - Y0)); };
const fatD = p => smax(smin(smin(ellD(p, FAT[0]), ellD(p, FAT[1]), 4), ellD(p, FAT[2]), 4), backD(p), 3) +
  0.8 * noise(p[0] / 4.5, p[1] / 4.5, p[2] / 4.5) + 0.3 * noise(p[0] / 2, p[1] / 2, p[2] / 2);
/** Everything at a point (p in mm): distances, the cavity value without / with the fat pad. */
function field(p) {
  const f = dF(...mul(p, MM)), t = dT(...mul(p, MM)), pa = dP(...mul(p, MM)), m = dM(...mul(p, MM));
  const cav = smin(smin(smin(smin(f - hFem(p), t - hTib(p), 3), pa - hPat(p), 3), m - H_MEN, 3), ellD(p, ANT), 4);
  const fat = fatD(p);
  return { f, t, pa, m, bone: Math.min(f, t, pa, m), cav, fat, G: smax(cav, -fat, 2) };
}
const G = (x, y, z) => field([x, y, z]).G;                      // mm, at mm
{ const V = A.acl.V; let n = 0; for (let i = 0; i < V.length; i += 3) if (fatD([V[i] / MM, V[i + 1] / MM, V[i + 2] / MM]) < 0) n++;
  log(`fat pad: back plane from (y ${Math.round(Y0)}, z ${Math.round(Z0)}) to (y ${Math.round(Y1)}, z ${Math.round(Z1)}) mm; ACL surface inside the fat pad: ${r1(100 * n / (V.length / 3))} %`); }

// ---------- 2. synovium surface ----------
const box = { min: [-62, -95, cartZ[0] - 30], max: [58, 28, 70] };   // mm
let t1 = Date.now();
const grid = sampleGrid((x, y, z) => G(x, y, z), box, 1, 3);
log(`grid ${grid.n.join(' × ')} at 1 mm: ${grid.exact} exact samples, ${((Date.now() - t1) / 1000).toFixed(0)} s`);
let cavityCells = 0;                                              // saline space: cavity minus bone, counted on a 3 mm sub-grid
{ const [nx, ny, nz] = grid.n; for (let k = 0; k < nz; k += 3) for (let j = 0; j < ny; j += 3) for (let i = 0; i < nx; i += 3) {
  if (grid.G[(k * ny + j) * nx + i] >= 0) continue;
  if (field([box.min[0] + i, box.min[1] + j, box.min[2] + k]).bone > 0) cavityCells += 27; } }
const nets = surfaceNets(grid);
const openOut = nets.openPts.filter(p => field(p).bone > 0.5).length;
log(`surface nets: ${nets.T.length / 3} triangles; cavity cut open by the box outside bone at ${openOut} grid points (0 = closed)`);
// smooth, then drop what lies inside bone (where the capsule is attached) and small loose bits
taubin(nets.V, nets.T, 6);
const vb = new Float32Array(nets.V.length / 3);
for (let i = 0; i < vb.length; i++) vb[i] = field([nets.V[3 * i], nets.V[3 * i + 1], nets.V[3 * i + 2]]).bone;
let syn = cleanMesh(nets.V, nets.T, t => Math.max(vb[nets.T[3 * t]], vb[nets.T[3 * t + 1]], vb[nets.T[3 * t + 2]]) > -0.4, 300);
log(`after the cut (inside bone) and small bits: ${syn.T.length / 3} triangles in ${syn.pieces} piece(s)`);
await MeshoptSimplifier.ready;
const SYN_TRIS = 40000;
{
  const I = MeshoptSimplifier.simplify(syn.T, Float32Array.from(syn.V), 3, SYN_TRIS * 3, 0.002, [])[0];
  syn = cleanMesh(syn.V, I, () => true, 0);
  log(`synovium lightened to ${syn.T.length / 3} triangles`);
}
// per vertex: free (stays on the bone where attached), fat (colour), phase
const meters = V => Float32Array.from(V, x => x * MM);
const SOFT = {};
{
  const nV = syn.V.length / 3, S = new Uint8Array(4 * nV);
  let fatN = 0, deep = 0;
  for (let i = 0; i < nV; i++) {
    const p = [syn.V[3 * i], syn.V[3 * i + 1], syn.V[3 * i + 2]], F = field(p);
    const fat = ss(-2.5, 2.5, -F.cav - F.fat), free = ss(0.3, 4, F.bone);
    S.set([free, fat, rnd(), 0].map(x => Math.round(255 * clamp(x, 0, 1))), 4 * i);
    if (fat > 0.5) fatN++;
    if (F.bone < -0.5) deep++;
  }
  SOFT.synovium = { V: meters(syn.V), T: syn.T, S };
  log(`synovium: ${nV} vertices, ${r1(100 * fatN / nV)} % fat pad, ${deep} vertices > 0.5 mm inside bone; ` +
    `joint space (saline, bones left out) ≈ ${Math.round(cavityCells / 1000)} ml`);
}

// ---------- shared helpers for the thin parts ----------
const gradG = (p, h = 0.3) => norm([0, 1, 2].map(a => { const q1 = [...p], q2 = [...p]; q1[a] += h; q2[a] -= h; return G(...q1) - G(...q2); }));
/** Walk from p along dir (unit) until test(p) is true; step mm, max mm. Returns the point or null. */
const march = (p, dir, test, step = 0.25, max = 40) => { for (let s = 0; s <= max; s += step) { const q = add(p, mul(dir, s)); if (test(q)) return q; } return null; };
/** Tube / flat band along a centre line: C[i] points (mm), frames { N, B } per point, half sizes a[i] (along N), b[i] (along B).
 *  Ends closed. free[i], sway per ring. Returns { V (mm), T, S }. */
function tube(C, Nn, Bn, a, b, free, sway, phase, K = 12) {
  const V = [], T = [], S = [];
  const pushS = (f, sw) => S.push(...[f, 0, phase, sw].map(x => Math.round(255 * clamp(x, 0, 1))));
  for (let i = 0; i < C.length; i++) for (let k = 0; k < K; k++) {
    const al = 2 * Math.PI * k / K;
    V.push(...add(C[i], add(mul(Nn[i], a[i] * Math.cos(al)), mul(Bn[i], b[i] * Math.sin(al)))));
    pushS(free[i], sway);
  }
  for (let i = 0; i < C.length - 1; i++) for (let k = 0; k < K; k++) {
    const p = i * K + k, q = i * K + (k + 1) % K;
    T.push(p, q, q + K, p, q + K, p + K);
  }
  for (const [i, s] of [[0, -1], [C.length - 1, 1]]) {       // end caps
    const c = V.length / 3; V.push(...C[i]); pushS(free[i], sway);
    for (let k = 0; k < K; k++) { const p = i * K + k, q = i * K + (k + 1) % K; if (s < 0) T.push(c, q, p); else T.push(c, p, q); }
  }
  return { V, T, S };
}
/** Smooth frames along a polyline (parallel transport), first N from n0. */
function frames(C, n0) {
  const Tg = C.map((_, i) => norm(sub(C[Math.min(i + 1, C.length - 1)], C[Math.max(i - 1, 0)])));
  let N = norm(sub(n0, mul(Tg[0], dot(n0, Tg[0])))); const Ns = [], Bs = [];
  for (let i = 0; i < C.length; i++) { N = norm(sub(N, mul(Tg[i], dot(N, Tg[i])))); Ns.push(N); Bs.push(cross(Tg[i], N)); }
  return { Tg, N: Ns, B: Bs };
}
const merge = parts => {
  const V = [], T = [], S = [];
  for (const m of parts) { const o = V.length / 3; V.push(...m.V); T.push(...m.T.map(i => i + o)); S.push(...m.S); }
  return { V: meters(V), T: Uint32Array.from(T), S: Uint8Array.from(S) };
};
const signedVol = m => { let s = 0; const V = m.V; for (let t = 0; t < m.T.length; t += 3) { const [a, b, c] = [m.T[t], m.T[t + 1], m.T[t + 2]].map(i => [V[3 * i], V[3 * i + 1], V[3 * i + 2]]); s += dot(a, cross(b, c)); } return s; };
const outward = m => { if (signedVol(m) < 0) for (let t = 0; t < m.T.length; t += 3) [m.T[t + 1], m.T[t + 2]] = [m.T[t + 2], m.T[t + 1]]; return m; };

// ---------- 3. medial plica: from the pouch, around the front of the medial condyle, to the fat pad ----------
{
  const NP = 44, rows = [];
  const fc = meanOf(['femoral_cartilage']), cy = fc[1], cz = fc[2] - 4;   // turning centre: middle of the distal femur (side view)
  for (let i = 0; i <= NP; i++) {
    const s = i / NP, phi = (100 - 150 * s) * Math.PI / 180;       // 100° (up, into the pouch) -> -50° (down to the fat pad)
    const x = mix(xMid + 30, xMid + 16, ss(0.45, 1, s));            // medial, coming toward the middle at the lower end
    const c = [x, cy, cz], dir = [0, Math.sin(phi), Math.cos(phi)];
    const out = march(c, dir, q => dF(...mul(q, MM)) > 0.3, 0.25, 50);       // leave the femur
    if (!out) continue;
    const wall = march(out, dir, q => G(...q) >= 0, 0.25, 30);            // reach the synovial wall (or the fat pad)
    if (!wall) continue;
    rows.push({ s, wall, inward: mul(dir, -1), gap: len(sub(wall, out)) });
  }
  // shelf: from the wall inward (toward the condyle), width ≤ gap - 2 mm, thin, rounded free edge
  const C = rows.map(r => r.wall), fr = frames(C, rows[0].inward);
  const parts = [], K = 18, V = [], T = [], S = [];
  const width = rows.map(r => clamp(Math.min(7 * Math.sin(Math.PI * r.s) ** 0.6, r.gap - 2), 0.4, 9));
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], into = norm(sub(r.inward, mul(fr.Tg[i], dot(r.inward, fr.Tg[i])))), nrm = cross(fr.Tg[i], into);
    const base = add(r.wall, mul(into, -1.2));                      // the base sinks 1.2 mm into the wall
    const w = width[i] + 1.2, thick = 0.75 * (0.35 + 0.65 * Math.sin(Math.PI * r.s) ** 0.5);
    for (let k = 0; k < K; k++) {
      const al = 2 * Math.PI * k / K, u = (1 - Math.cos(al)) / 2;   // u: 0 = base, 1 = free edge
      V.push(...add(add(base, mul(into, u * w)), mul(nrm, Math.sin(al) * thick * (1 - 0.6 * u))));
      S.push(...[ss(0.15, 1, u) ** 1.3, 0, rnd(), 0.35 * u].map(x => Math.round(255 * clamp(x, 0, 1))));
    }
  }
  for (let i = 0; i < rows.length - 1; i++) for (let k = 0; k < K; k++) { const p = i * K + k, q = i * K + (k + 1) % K; T.push(p, q, q + K, p, q + K, p + K); }
  for (const [i, sg] of [[0, -1], [rows.length - 1, 1]]) {
    const c = V.length / 3, ring = [...Array(K)].map((_, k) => [V[3 * (i * K + k)], V[3 * (i * K + k) + 1], V[3 * (i * K + k) + 2]]);
    V.push(...mul(ring.reduce((a, b) => add(a, b), [0, 0, 0]), 1 / K)); S.push(0, 0, 0, 0);
    for (let k = 0; k < K; k++) { const p = i * K + k, q = i * K + (k + 1) % K; if (sg < 0) T.push(c, q, p); else T.push(c, p, q); }
  }
  parts.push(outward({ V, T, S }));
  const m = merge(parts);
  let lenMM = 0; for (let i = 1; i < C.length; i++) lenMM += len(sub(C[i], C[i - 1]));
  let minGap = Infinity; for (let i = 0; i < rows.length; i++) minGap = Math.min(minGap, rows[i].gap - width[i]);
  SOFT.medial_plica = m;
  SOFT.info = { plica: { rows: rows.length, lengthMM: r1(lenMM), widthMaxMM: r1(Math.max(...width)), minClearFromCondyleMM: r1(minGap) } };
  log(`medial plica: ${rows.length} of ${NP + 1} sections found, ${r1(lenMM)} mm long, up to ${r1(Math.max(...width))} mm wide, ` +
    `free edge ≥ ${r1(minGap)} mm from the condyle, ${m.T.length / 3} triangles`);
}

// ---------- 4. ligamentum mucosum: front of the notch -> fat pad ----------
{
  const aclD = (x, y, z) => Math.min(dist.acl.unsigned(x * MM, y * MM, z * MM, MAXD) ?? MAXD, dist.pcl.unsigned(x * MM, y * MM, z * MM, MAXD) ?? MAXD) / MM;
  // femoral end: in the front of the notch, just above the ACL's femoral end (the ACL band's ring centres, 48 per ring)
  const ring = j => { const V = A.acl.V, c = [0, 0, 0]; for (let i = 0; i < 48; i++) for (let a = 0; a < 3; a++) c[a] += V[3 * (j * 48 + i) + a] / 48 / MM; return c; };
  const ends = [ring(0), ring(44)], aclFem = ends[0][1] > ends[1][1] ? ends[0] : ends[1];   // the femoral end is the higher one
  const start = [xMid, aclFem[1] + 5, cartZ[1] - 2];
  const A0 = march(start, norm([0, 0.15, -1]), q => dF(...mul(q, MM)) < 0, 0.25, 40);
  const B0 = A0 && march(add(A0, [0, -2, 2]), norm(sub(FAT[0].c, A0)), q => fatD(q) < -1.2, 0.25, 40);
  if (!A0 || !B0) { log('ligamentum mucosum: notch or fat pad not found, left out'); }
  else {
    const N = 30, C = [], sag = 2;
    let K = add(mul(add(A0, B0), 0.5), [0, -sag, 0]);
    // keep it clear of the ACL / PCL (≥ 1.5 mm): bend it forward if needed
    const at = t => add(add(mul(A0, (1 - t) ** 2), mul(K, 2 * t * (1 - t))), mul(B0, t * t));
    let clear = Infinity;
    for (let it = 0; it < 40; it++) {
      clear = Infinity; for (let t = 0.1; t <= 0.9; t += 0.05) clear = Math.min(clear, aclD(...at(t)));
      if (clear >= 3) break;
      K = add(K, [0, 0.4, 0.2]);                                 // up, away from the ACL below it
    }
    for (let i = 0; i <= N; i++) C.push(at(-0.06 + 1.12 * i / N));     // ends go on into bone / fat
    const fr = frames(C, [1, 0, 0]);
    const a = C.map((_, i) => 1.9 * (1 - 0.35 * Math.sin(Math.PI * i / N))), b = C.map((_, i) => 0.9 * (1 - 0.3 * Math.sin(Math.PI * i / N)));
    const free = C.map((_, i) => Math.sin(Math.PI * clamp(-0.06 + 1.12 * i / N, 0, 1)) ** 0.7);
    const m = merge([outward(tube(C, fr.N, fr.B, a, b, free, 0.25, rnd(), 12))]);
    SOFT.lig_mucosum = m;
    SOFT.info.mucosum = { lengthMM: r1(len(sub(B0, A0))), clearFromCruciatesMM: r1(clear) };
    log(`ligamentum mucosum: ${r1(len(sub(B0, A0)))} mm (ACL femoral end ${aclFem.map(Math.round)}; notch ${A0.map(Math.round)} -> fat pad ${B0.map(Math.round)} mm), ` +
      `≥ ${r1(clear)} mm from the ACL/PCL, ${m.T.length / 3} triangles`);
  }
}

// ---------- 5. fronds (floating synovial villi) on the wall ----------
{
  const V = SOFT.synovium.V, S = SOFT.synovium.S, picks = [], WANT = 18;
  for (let tries = 0; tries < 20000 && picks.length < WANT; tries++) {
    const i = Math.floor(rnd() * V.length / 3), p = [V[3 * i], V[3 * i + 1], V[3 * i + 2]].map(x => x / MM);
    if (S[4 * i] < 250 || S[4 * i + 1] > 60) continue;              // free wall, not the fat pad
    const F = field(p);
    if (F.bone < 5 || F.bone > 12) continue;                         // reachable: not too far from bone
    if (picks.some(q => len(sub(q, p)) < 7)) continue;
    picks.push(p);
  }
  const parts = [];
  let Lsum = 0;
  for (const p of picks) {
    const nIn = mul(gradG(p), -1);                                    // into the cavity
    const tilt = norm(add(nIn, mul(norm([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]), 0.7)));
    const L = 2.5 + 3.5 * rnd(), r0 = 0.55 + 0.35 * rnd(), bend = norm([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
    Lsum += L;
    const C = [], n = 9;
    for (let i = 0; i <= n; i++) { const s = i / n; C.push(add(add(p, mul(tilt, -0.8 + (L + 0.8) * s)), mul(bend, 0.9 * s * s))); }
    const fr = frames(C, cross(tilt, [0.3, 0.9, 0.2]));
    const r = C.map((_, i) => r0 * (1 - 0.65 * i / n) * (i === n ? 0.5 : 1));
    parts.push(outward(tube(C, fr.N, fr.B, r, r.map(x => x * (0.8 + 0.2 * rnd())), C.map((_, i) => (i / n) ** 1.3), 1, rnd(), 8)));
  }
  SOFT.fronds = merge(parts);
  SOFT.info.fronds = { count: picks.length, meanLengthMM: r1(Lsum / Math.max(1, picks.length)) };
  log(`fronds: ${picks.length}, mean ${r1(Lsum / Math.max(1, picks.length))} mm long, ${SOFT.fronds.T.length / 3} triangles`);
}

// ---------- 6. GLB (no Draco: it would drop the custom _SOFT attribute) + numbers ----------
const COLORS = { synovium: '#c97a70', medial_plica: '#d99a90', lig_mucosum: '#dcaea0', fronds: '#c46a62' };
const NAMES = { synovium: 'Synovium + fat pad', medial_plica: 'Medial plica', lig_mucosum: 'Ligamentum mucosum', fronds: 'Synovial fronds' };
const doc = new Document(), buf = doc.createBuffer(), scene = doc.createScene('soft');
let total = 0;
for (const k of Object.keys(COLORS)) {
  const m = SOFT[k]; if (!m) continue;
  const nV = m.V.length / 3, idx = nV < 65536 ? Uint16Array.from(m.T) : Uint32Array.from(m.T);
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(m.V).setBuffer(buf))
    .setAttribute('_SOFT', doc.createAccessor().setType('VEC4').setArray(m.S).setNormalized(true).setBuffer(buf))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(idx).setBuffer(buf));
  scene.addChild(doc.createNode(k).setMesh(doc.createMesh(k).addPrimitive(prim)));
  total += m.T.length / 3;
}
// cavity + fat pad fields (2 mm grid, KSDF format, js/sdf.js): the app tints the picture pink / yellow when the lens is
// in tissue (beyond the synovial wall, or in the fat pad) — a "red-out", as when a real scope is pushed into tissue
const CC = 2, F2 = { coarseCell: CC * MM, fineCell: 0.0005, qCoarse: 0.00025, qFine: 0.00004, fineSatM: 0.005, bandM: 0.003 };
const cfields = [];
{
  const dims = [0, 1, 2].map(a => Math.ceil((box.max[a] - box.min[a]) / CC) + 1), nC = dims[0] * dims[1] * dims[2];
  const cav = new Int8Array(nC), fat = new Int8Array(nC), q = v => Math.max(-127, Math.min(127, Math.round(v * MM / F2.qCoarse)));
  for (let k = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++) {
    const p = [box.min[0] + i * CC, box.min[1] + j * CC, box.min[2] + k * CC], F = field(p), c = (k * dims[1] + j) * dims[0] + i;
    cav[c] = q(F.G); fat[c] = q(F.fat);
  }
  const bdims = dims.map(n => Math.ceil((n - 1) / 2)), index = new Int32Array(bdims[0] * bdims[1] * bdims[2]).fill(-1);
  for (const [key, coarse] of [['cavity', cav], ['fat', fat]]) cfields.push({ key, parts: [key], origin: box.min.map(x => x * MM), dims, bdims, coarse, index, fine: new Int8Array(0), nBricks: 0 });
}
const craw = packSDF(cfields, { date: new Date().toISOString().slice(0, 10), source: 'soft tissue' }, F2), cgz = zlib.gzipSync(craw, { level: 9 });
fs.writeFileSync(path.join(OUT, 'soft_cavity.bin'), cgz);
log(`wrote soft_cavity.bin (cavity + fat pad, 2 mm grid): ${(cgz.length / 1e3).toFixed(0)} kB gzip`);
const outIO = new NodeIO();
await outIO.write(path.join(OUT, 'soft.glb'), doc);
const bytes = fs.statSync(path.join(OUT, 'soft.glb')).size;
const info = {
  version: 1, date: new Date().toISOString().slice(0, 10), file: 'soft.glb', bytes, triangles: total, cavity: 'soft_cavity.bin',
  source: 'made by tools/parts/soft.mjs around the fitted Open Knee(s) oks001 atlas (CC BY-SA 3.0, see CREDITS.md)',
  parts: Object.keys(COLORS).filter(k => SOFT[k]).map(k => ({ key: k, name: NAMES[k], color: COLORS[k], triangles: SOFT[k].T.length / 3 })),
  ...SOFT.info,
};
fs.writeFileSync(path.join(OUT, 'soft.json'), JSON.stringify(info, null, 2));
log(`wrote soft.glb: ${total} triangles, ${(bytes / 1e6).toFixed(2)} MB · done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

// REALISM PLAN Phase 2: atlas knee (Open Knee(s) specimen oks001, right knee) fitted to the Sawbones scan.
// Dev tool, run in the container (never by the app). Prints numbers only.
//   tools/atlas/fetch.sh            (once: downloads the oks001 STL files, CC BY-SA 3.0, see CREDITS.md)
//   cd tools/parts && node atlas.mjs  (after build.mjs + sdf.mjs; ~5–10 min)
// Steps:
//  1. read the atlas surfaces (mm, MRI frame), make them lighter (meshoptimizer), metres.
//  2. FEMUR group (bone + cartilage), TIBIA group (bone + 2 cartilages; menisci and ligament footprints ride along),
//     PATELLA group (bone + cartilage): rigid + size fit of the group's OUTER surface (cartilage outer surface, and bare
//     bone) onto the scanned Sawbones bone (models/parts, scanned triangles only, not the guessed patches), starting
//     from anatomical axes (medial / proximal / anterior); then a smooth non-rigid warp (warp.mjs) so the cartilage
//     outer surface lies ON the scan (KEY RULE: what I see = what I touch). Femoral parts follow the femur warp,
//     tibial parts the tibia warp. 90° flexion comes free: each bone is fitted where the Sawbones bone is.
//  3. MENISCI: each atlas meniscus (already moved with the tibia) is fitted onto the scanned silicone meniscus
//     (top surface only in the scan): rigid ICP, then a smooth warp of its top surface.
//  4. ACL, PCL: rebuilt as twisted fibre bands between the atlas footprints (where the atlas ligament touches bone),
//     which follow the femur / tibia warps. The path bends out of the bone if a straight line would cut through it.
//  5. Output models/atlas/atlas.glb (Draco, no textures yet), manifest.json (fit numbers), joint_sdf.bin (stop rule:
//     fields bones = femur + tibia + cartilages, patella, meniscus_m, meniscus_l — all closed solids now).
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { Document, NodeIO } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { MeshoptSimplifier } from 'meshoptimizer';
import { readScan } from './lib.mjs';
import { readSTL } from './stl.mjs';
import { trimmedICP, applyS, thin, centroidOf, mat3Mul, transpose } from './align.mjs';
import { makeTarget, vertexNormals, nonRigid, forwardStats, foldShare, makeGrid } from './warp.mjs';
import { makeDistance, buildField, packSDF, boxOf } from './sdfbuild.mjs';
import { mulMV } from '../../js/regmath.js';
import { makeFrame, toPolar, fromPolar, profileOfSurface, makeWarp } from '../../js/menwarp.js';
import { parseSDF } from '../../js/sdf.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(ROOT, 'tools/atlas/oks001'), PARTS = path.join(ROOT, 'models/parts');
const OUT = process.env.ATLAS_OUT ? path.resolve(process.env.ATLAS_OUT) : path.join(ROOT, 'models/atlas');   // ATLAS_OUT=dir: try a build elsewhere first
const log = (...a) => console.log(...a), t0 = Date.now(), r2 = x => +x.toFixed(2);
const QUICK = process.argv.includes('--quick');            // skip the SDF (slow); for trying fit settings
const STAGES = process.argv.includes('--stages') ? path.join(ROOT, 'tools/atlas/stages') : null;   // medial meniscus after each step (.obj, not committed)
const stage = (name, V, T) => {
  if (!STAGES) return;
  fs.mkdirSync(STAGES, { recursive: true });
  let s = ''; for (let i = 0; i < V.length; i += 3) s += `v ${V[i]} ${V[i + 1]} ${V[i + 2]}\n`;
  for (let t = 0; t < T.length; t += 3) s += `f ${T[t] + 1} ${T[t + 1] + 1} ${T[t + 2] + 1}\n`;
  fs.writeFileSync(path.join(STAGES, name + '.obj'), s);
};

// atlas file, triangles kept, colour, which bone it follows
const ATLAS = {
  femur:              { file: 'FMB_LVTIT_10',   tris: 20000, color: '#e8dcc4', rough: 0.6,  group: 'femur',   name: 'Femur' },
  femoral_cartilage:  { file: 'FMC_LVTIT_15',   tris: 32000, color: '#f1f0ea', rough: 0.25, group: 'femur',   name: 'Femoral cartilage' },
  tibia:              { file: 'TBB_LVTIT_10',   tris: 20000, color: '#e8dcc4', rough: 0.6,  group: 'tibia',   name: 'Tibia' },
  tibial_cartilage_m: { file: 'TBC-M_LVTIT_10', tris: 10000, color: '#f1f0ea', rough: 0.25, group: 'tibia',   name: 'Medial tibial cartilage' },
  tibial_cartilage_l: { file: 'TBC-L_LVTIT_10', tris: 10000, color: '#f1f0ea', rough: 0.25, group: 'tibia',   name: 'Lateral tibial cartilage' },
  medial_meniscus:    { file: 'MNS-M_LIT_08',   tris: 9000,  color: '#f5f2ea', rough: 0.35, group: 'tibia',   name: 'Medial meniscus' },
  lateral_meniscus:   { file: 'MNS-L_LIT_08',   tris: 9000,  color: '#f5f2ea', rough: 0.35, group: 'tibia',   name: 'Lateral meniscus' },
  patella:            { file: 'PTB_LVTIT_07',   tris: 8000,  color: '#e8dcc4', rough: 0.6,  group: 'patella', name: 'Patella' },
  patellar_cartilage: { file: 'PTC_LVTIT_10',   tris: 9000,  color: '#f1f0ea', rough: 0.25, group: 'patella', name: 'Patellar cartilage' },
  acl:                { file: 'ACL_LVTIT_04',   tris: 0,     color: '#eee3cc', rough: 0.45, group: 'band',    name: 'ACL' },
  pcl:                { file: 'PCL_LVTIT_04',   tris: 0,     color: '#eee3cc', rough: 0.45, group: 'band',    name: 'PCL' },
};
const BONE = { femur: ['femur', 'femoral_cartilage'], tibia: ['tibia', 'tibial_cartilage_m', 'tibial_cartilage_l'], patella: ['patella', 'patellar_cartilage'] };
const SCHEDULE = [   // non-rigid warp, coarse to fine (metres)
  { sigma: 0.016, iters: 3, maxD: 0.006 }, { sigma: 0.010, iters: 3, maxD: 0.004 }, { sigma: 0.006, iters: 3, maxD: 0.003 },
  { sigma: 0.004, iters: 3, maxD: 0.002 }, { sigma: 0.0025, iters: 3, maxD: 0.0015 },
];
const MEN_SCHEDULE = [{ sigma: 0.008, iters: 3, maxD: 0.004 }, { sigma: 0.005, iters: 3, maxD: 0.003 }, { sigma: 0.003, iters: 3, maxD: 0.002 }];

// ---------- small vector helpers ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => mul(a, 1 / (Math.hypot(...a) || 1));
const pts = V => { const P = []; for (let i = 0; i < V.length; i += 3) P.push([V[i], V[i + 1], V[i + 2]]); return P; };
const meanV = V => centroidOf(pts(V));
const rotAxis = (ax, deg) => {           // row-major rotation about a unit axis
  const [x, y, z] = ax, c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), C = 1 - c;
  return [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
};
const cols = (a, b, c) => [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]];   // matrix with these columns

// ---------- 1. read + simplify ----------
await MeshoptSimplifier.ready;
function simplify(pos, idx, nTri) {
  let I = idx;
  if (nTri && idx.length / 3 > nTri) I = MeshoptSimplifier.simplify(idx, pos, 3, nTri * 3, 0.004, [])[0];
  const map = new Int32Array(pos.length / 3).fill(-1), P = [], T = new Uint32Array(I.length);
  for (let i = 0; i < I.length; i++) {
    let m = map[I[i]];
    if (m < 0) { m = map[I[i]] = P.length / 3; P.push(pos[3 * I[i]] / 1000, pos[3 * I[i] + 1] / 1000, pos[3 * I[i] + 2] / 1000); }
    T[i] = m;
  }
  return { V: Float64Array.from(P), T };
}
if (!fs.existsSync(SRC)) { log('No atlas files: run tools/atlas/fetch.sh first'); process.exit(1); }
const A = {};
for (const [k, a] of Object.entries(ATLAS)) {
  const s = readSTL(path.join(SRC, a.file + '.stl'));
  A[k] = simplify(s.pos, s.idx, a.tris);
}
log(`atlas read: ${Object.entries(A).map(([k, m]) => `${k} ${m.T.length / 3}`).join(', ')} triangles`);

// atlas anatomical axes (MRI frame, knee straight): medial, proximal, anterior
const mAx = norm(sub(meanV(A.tibial_cartilage_m.V), meanV(A.tibial_cartilage_l.V)));
let pAx = sub(meanV(A.femur.V), meanV(A.tibia.V)); pAx = norm(sub(pAx, mul(mAx, dot(pAx, mAx))));
const aAx = cross(mAx, pAx);
const antCheck = dot(aAx, sub(meanV(A.patella.V), meanV(A.femur.V)));
log(`atlas axes: patella lies ${antCheck > 0 ? 'in front (right knee: OK)' : 'BEHIND (left knee?)'}`);
const AT = cols(mAx, pAx, aAx);

// ---------- scan targets (scanned triangles only) ----------
const man = JSON.parse(fs.readFileSync(path.join(PARTS, 'manifest.json'), 'utf8'));
const entry = k => man.parts.find(p => p.key === k);
async function target(key, n = 20000) {
  const s = await readScan(path.join(PARTS, entry(key).file)), e = entry(key);
  return { scan: s, tgt: makeTarget(s.pos, s.idx, e.closed ? e.capStart : s.nTri, n) };
}
const T = { femur: await target('femur'), tibia: await target('tibia'), patella: await target('patella', 8000),
  medial_meniscus: await target('medial_meniscus', 6000), lateral_meniscus: await target('lateral_meniscus', 6000) };
// Scan frame (knee.glb): +x medial, +y up the tibia, +z anterior (checked: fibula at -x, patella at +z).
// At 90° flexion the femur shaft runs to -z and its front faces +y. The patella sits on the distal femur facing +z.
const SCAN = { femur: cols([1, 0, 0], [0, 0, -1], [0, 1, 0]), tibia: cols([1, 0, 0], [0, 1, 0], [0, 0, 1]), patella: cols([1, 0, 0], [0, 1, 0], [0, 0, 1]) };

// ---------- group helpers ----------
function makeGroup(keys, extras = {}) {
  const list = [...keys.map(k => ({ key: k, V: A[k].V })), ...Object.entries(extras).map(([k, V]) => ({ key: k, V }))];
  let n = 0; const off = {};
  for (const m of list) { off[m.key] = n; n += m.V.length / 3; }
  const V = new Float64Array(3 * n);
  for (const m of list) V.set(m.V, 3 * off[m.key]);
  return { V, off, list, back() { for (const m of list) m.V.set(V.subarray(3 * off[m.key], 3 * off[m.key] + m.V.length)); } };
}
const applySim = (V, S) => { for (let i = 0; i < V.length; i += 3) V.set(applyS(S, [V[i], V[i + 1], V[i + 2]]), i); };
const closestOf = tgt => p => { const c = tgt.closest(p[0], p[1], p[2]); return { p: c.p, d: c.d }; };

/** Outer-surface samples of a bone group: bare bone + the outside of the cartilage (not the bone under it, not the
 *  cut end of the MRI's field of view). Returns ids into group V and their normals. */
function outerSamples(G, boneKey, cartKeys, axisFar) {
  const ids = [], N = [];
  const near = (Vq, keyOther) => {          // exact distance of each vertex of Vq to mesh keyOther (≤ 0.6 mm matters)
    const f = makeDistance(Float32Array.from(A[keyOther].V), A[keyOther].T), out = new Float64Array(Vq.length / 3);
    for (let i = 0; i < out.length; i++) { const u = f.unsigned(Vq[3 * i], Vq[3 * i + 1], Vq[3 * i + 2], 0.0006); out[i] = u === null ? 1 : u; }
    return out;
  };
  const far = !axisFar ? Infinity : (() => { const V = A[boneKey].V; let mx = -Infinity; for (let i = 0; i < V.length; i += 3) mx = Math.max(mx, dot([V[i], V[i + 1], V[i + 2]], axisFar)); return mx; })();
  for (const k of [boneKey, ...cartKeys]) {
    const V = A[k].V, Nk = vertexNormals(V, A[k].T), others = k === boneKey ? cartKeys : [boneKey];
    const d = others.map(o => near(V, o));
    for (let i = 0; i < V.length / 3; i++) {
      if (d.some(x => x[i] < 0.0006)) continue;                              // bone under cartilage / cartilage on bone
      if (k === boneKey && axisFar && dot([V[3 * i], V[3 * i + 1], V[3 * i + 2]], axisFar) > far - 0.008) continue;   // MRI cut end
      ids.push(G.off[k] + i); N.push(Nk[3 * i], Nk[3 * i + 1], Nk[3 * i + 2]);
    }
  }
  return { S: Int32Array.from(ids), NS: Float64Array.from(N) };
}

/** Similarity fit of a group (already in the atlas frame) to its scanned bone, from anatomical axes. */
function fitGroup(name, G, smp, tgt, slabAxisAtlas, slabAxisScan) {
  const R0 = mat3Mul(SCAN[name], transpose(AT));
  const P = thin(Array.from(smp.S, id => [G.V[3 * id], G.V[3 * id + 1], G.V[3 * id + 2]]), 3000);
  // start shift: match the joint ends (35 mm slab at the joint end of each bone), not the whole bone (shafts differ)
  const slab = (Q, ax) => { const m = Math.max(...Q.map(q => dot(q, ax))); return centroidOf(Q.filter(q => dot(q, ax) > m - 0.035)); };
  const cS = slab(pts(tgt.pts), slabAxisScan);
  const starts = [R0];
  for (const ax of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) for (const deg of [-30, -15, 15, 30]) starts.push(mat3Mul(rotAxis(ax, deg), R0));
  const closest = closestOf(tgt);
  const tried = starts.map(R => {
    const cA = slab(P.map(p => mulMV(R, p)), slabAxisScan);
    return trimmedICP(P, closest, { s: 1, R, t: sub(cS, cA) }, { iters: 50, keep: 0.7 });
  }).sort((a, b) => a.rmsMM - b.rmsMM);
  const rigid = tried[0], scaled = trimmedICP(P, closest, rigid.S, { iters: 60, keep: 0.7, withScale: true });
  const R = scaled.S.R, med = mulMV(R, mAx);
  log(`${name}: rigid ${r2(rigid.rmsMM)} mm (next start ${r2(tried.find(t => Math.abs(t.rmsMM - rigid.rmsMM) > 0.05)?.rmsMM || 0)} mm), ` +
    `+ size ×${scaled.S.s.toFixed(3)}: ${r2(scaled.rmsMM)} mm (best 70 %), median ${r2(scaled.medMM)} mm; medial side ${med[0] > 0.7 ? 'OK' : 'WRONG'}`);
  return { S: scaled.S, rigidMM: r2(rigid.rmsMM), scaledMM: r2(scaled.rmsMM), medMM: r2(scaled.medMM), scale: +scaled.S.s.toFixed(4), medialOK: med[0] > 0.7 };
}

/** Orient a target's normals like the samples' (scans may face either way). */
function orient(tgt, V, S, NS) {
  let pos = 0, neg = 0;
  for (let i = 0; i < S.length; i += 7) {
    const c = tgt.closest(V[3 * S[i]], V[3 * S[i] + 1], V[3 * S[i] + 2], 0.002);
    if (!c) continue;
    const d = NS[3 * i] * c.n[0] + NS[3 * i + 1] * c.n[1] + NS[3 * i + 2] * c.n[2];
    if (d > 0.5) pos++; else if (d < -0.5) neg++;
  }
  if (neg > pos) {
    const cl = tgt.closest;
    tgt.closest = (x, y, z, m) => { const c = cl(x, y, z, m); if (c) c.n = c.n.map(v => -v); return c; };
    for (let i = 0; i < tgt.nrm.length; i++) tgt.nrm[i] = -tgt.nrm[i];
  }
  return neg > pos;
}

/** Warp a bone group onto its scan; returns fit numbers. */
function fitBone(name, G, cartKeys, farAtlas, slabAtlas, slabScan, riders = {}) {
  const tgt = T[name].tgt, smp = outerSamples(G, name, cartKeys, farAtlas);
  const fit = fitGroup(name, G, smp, tgt, slabAtlas, slabScan);
  applySim(G.V, fit.S);
  const NS = new Float64Array(smp.NS.length);                       // turn the normals too
  for (let i = 0; i < NS.length; i += 3) NS.set(mulMV(fit.S.R, [smp.NS[i], smp.NS[i + 1], smp.NS[i + 2]]), i);
  const flipped = orient(tgt, G.V, smp.S, NS);
  const before = forwardStats(G.V, smp.S, NS, tgt), V0 = G.V.slice();
  const levels = nonRigid(G.V, smp.S, NS, tgt, SCHEDULE, riders);
  const after = levels[levels.length - 1];
  let folds = 0, nT = 0;
  for (const k of [name, ...cartKeys]) { const o = G.off[k], Tk = A[k].T.map(i => i + o); folds += foldShare(V0, G.V, Tk) * Tk.length / 3; nT += Tk.length / 3; }
  // shift size: how far the warp moved vertices beyond the similarity fit
  const mv = []; for (let i = 0; i < V0.length; i += 3) mv.push(Math.hypot(G.V[i] - V0[i], G.V[i + 1] - V0[i + 1], G.V[i + 2] - V0[i + 2]) * 1000);
  mv.sort((a, b) => a - b);
  const cover = coverage(tgt, G, [name, ...cartKeys]);
  log(`${name}: warp: surface to scan median ${before.medMM} → ${after.medMM} mm, 90 % within ${before.p90MM} → ${after.p90MM} mm ` +
    `(${after.pairs} points over scanned surface)${flipped ? ' [scan normals flipped]' : ''}; vertices moved median ${r2(mv[mv.length >> 1])}, ` +
    `max ${r2(mv[mv.length - 1])} mm; folded triangles ${(100 * folds / nT).toFixed(2)} %; scan within 1 mm of the atlas: ${cover} %`);
  return { ...fit, before, after, levels, movedMedMM: r2(mv[mv.length >> 1]), movedMaxMM: r2(mv[mv.length - 1]), foldPct: +(100 * folds / nT).toFixed(2), scanCoveredPct: cover };
}

/** Share (%) of the scanned surface samples within 1 mm of the atlas group's surface (what I touch is what I see). */
function coverage(tgt, G, keys) {
  const fns = keys.map(k => { const Tk = A[k].T; return makeDistance(Float32Array.from(G.V.subarray(3 * G.off[k], 3 * G.off[k] + A[k].V.length)), Tk); });
  let ok = 0;
  for (let i = 0; i < tgt.n; i += 4) if (fns.some(f => f.unsigned(tgt.pts[3 * i], tgt.pts[3 * i + 1], tgt.pts[3 * i + 2], 0.001) !== null)) ok++;
  return +(100 * ok / Math.ceil(tgt.n / 4)).toFixed(1);
}

// ---------- ligament footprints (atlas frame, before anything moves) ----------
function footprint(lig, keys) {
  const W = keys.map(k => A[k].V), V = A[lig].V;
  for (const thr of [0.0012, 0.002, 0.003]) {
    const out = [];
    for (let i = 0; i < V.length; i += 3) {
      const near = W.some(Wk => { for (let j = 0; j < Wk.length; j += 3) if ((Wk[j] - V[i]) ** 2 + (Wk[j + 1] - V[i + 1]) ** 2 + (Wk[j + 2] - V[i + 2]) ** 2 < thr * thr) return true; return false; });
      if (near) out.push(V[i], V[i + 1], V[i + 2]);
    }
    if (out.length >= 30) return Float64Array.from(out);
  }
  throw new Error(`${lig}: no footprint`);
}
const FP = {
  acl_f: footprint('acl', BONE.femur), acl_t: footprint('acl', BONE.tibia),
  pcl_f: footprint('pcl', BONE.femur), pcl_t: footprint('pcl', BONE.tibia),
};
log(`footprints (atlas points): ACL femur ${FP.acl_f.length / 3}, tibia ${FP.acl_t.length / 3}; PCL femur ${FP.pcl_f.length / 3}, tibia ${FP.pcl_t.length / 3}`);

// ---------- 2. bones ----------
const neg = v => mul(v, -1);
const Gf = makeGroup(BONE.femur, { acl_f: FP.acl_f, pcl_f: FP.pcl_f });
const fitF = fitBone('femur', Gf, ['femoral_cartilage'], pAx, neg(pAx), [0, 0, 1]);       // joint end: distal femur (+z in the scan)
Gf.back();
// menisci last: they ride on the tibia but follow only its smooth (σ ≥ 6 mm) warp, so they are not wrinkled
const Gt = makeGroup(BONE.tibia, { acl_t: FP.acl_t, pcl_t: FP.pcl_t, medial_meniscus: A.medial_meniscus.V, lateral_meniscus: A.lateral_meniscus.V });
STAGES && (() => { const G = makeGroup(['medial_meniscus']); applySim(G.V, { s: 1, R: mat3Mul(SCAN.tibia, transpose(AT)), t: [0, 0, 0] }); stage('0_atlas_turned', G.V, A.medial_meniscus.T); })();
const fitT = fitBone('tibia', Gt, ['tibial_cartilage_m', 'tibial_cartilage_l'], neg(pAx), pAx, [0, 1, 0], { riderStart: Gt.off.medial_meniscus, riderMinSigma: 0.006 });   // joint end: plateau (+y)
Gt.back();
stage('1_after_tibia_warp', A.medial_meniscus.V, A.medial_meniscus.T);
const Gp = makeGroup(BONE.patella);
const fitP = fitBone('patella', Gp, ['patellar_cartilage'], null, aAx, [0, 0, 1]);
Gp.back();
const up = norm(mulMV(fitT.S.R, pAx));        // tibia "up" in the scan frame

// ---------- 3. menisci onto the scanned silicone menisci ----------
// rigid ICP of the atlas top surface onto the scan, then the polar rim warp (js/menwarp.js, same as the trace mode)
const menFit = {}, menFrame = {}, menProfile = {};
for (const k of ['medial_meniscus', 'lateral_meniscus']) {
  const G = makeGroup([k]), Nk = vertexNormals(G.V, A[k].T), ids = [], N = [];
  for (let i = 0; i < G.V.length / 3; i++) if (dot([Nk[3 * i], Nk[3 * i + 1], Nk[3 * i + 2]], up) > 0.4) { ids.push(i); N.push(Nk[3 * i], Nk[3 * i + 1], Nk[3 * i + 2]); }
  const S = Int32Array.from(ids), NS = Float64Array.from(N), tgt = T[k].tgt;
  const flipped = orient(tgt, G.V, S, NS);
  const Ptop = thin(Array.from(S, i => [G.V[3 * i], G.V[3 * i + 1], G.V[3 * i + 2]]), 2000);
  const rig = trimmedICP(Ptop, closestOf(tgt), { s: 1, R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }, { iters: 40, keep: 0.7 });
  const moveMM = r2(Math.hypot(...sub(applyS(rig.S, meanV(G.V)), meanV(G.V))) * 1000);
  applySim(G.V, rig.S);
  if (k === 'medial_meniscus') stage('2_after_rigid', G.V, A[k].T);
  for (let i = 0; i < NS.length; i += 3) NS.set(mulMV(rig.S.R, [NS[i], NS[i + 1], NS[i + 2]]), i);
  const before = forwardStats(G.V, S, NS, tgt);
  // polar profiles: atlas (all vertices + top vertices) and scan (its top surface; loose sheets above/outside left out)
  const F = makeFrame(meanV(G.V), up, [0, 0, 1]);
  const all = pts(G.V).map(p => toPolar(F, p)), top = Array.from(S, i => toPolar(F, [G.V[3 * i], G.V[3 * i + 1], G.V[3 * i + 2]]));
  const src = profileOfSurface(all, top);
  const hiTop = Math.max(...src.hout.filter(x => x !== null), ...src.hin.filter(x => x !== null)), loBase = Math.min(...src.hb.filter(x => x !== null));
  const rMax = Math.max(...src.rout.filter(x => x !== null));
  const sc = pts(tgt.pts).map(p => toPolar(F, p)).filter(p => p[2] < hiTop + 0.004 && p[2] > loBase - 0.002 && p[1] < 1.4 * rMax);
  const dst = profileOfSurface(sc, sc);
  const W = makeWarp(F, src, dst, { maxShiftM: 0.003, passes: 4 });   // the scan has loose sheets: small changes only (the trace mode does the rest)
  for (let i = 0; i < G.V.length; i += 3) G.V.set(W.apply([G.V[i], G.V[i + 1], G.V[i + 2]]), i);
  if (k === 'medial_meniscus') stage('3_after_polar', G.V, A[k].T);
  const NS2 = vertexNormals(G.V, A[k].T), NSa = new Float64Array(NS.length);
  for (let i = 0; i < S.length; i++) for (let a = 0; a < 3; a++) NSa[3 * i + a] = NS2[3 * S[i] + a];
  const after = forwardStats(G.V, S, NSa, tgt);
  G.back();
  menFrame[k] = F;
  menFit[k] = { rigidMoveMM: moveMM, rimShiftMaxMM: r2(W.info.maxRimShiftMM), liftMaxMM: r2(W.info.maxLiftMM), before, after,
    scanCoveredPct: coverage({ ...tgt, n: tgt.n, pts: Float64Array.from(sc.flatMap(p => fromPolar(F, p))) , closest: tgt.closest }, G, [k]),
    scanPointsUsedPct: +(100 * sc.length / tgt.n).toFixed(1) };
  log(`${k}: moved ${moveMM} mm, rims stretched up to ${menFit[k].rimShiftMaxMM} mm, top raised up to ${menFit[k].liftMaxMM} mm; ` +
    `top surface to scan median ${before.medMM} → ${after.medMM} mm, 90 % within ${after.p90MM} mm${flipped ? ' [scan normals flipped]' : ''}; ` +
    `scan (${menFit[k].scanPointsUsedPct} % used, loose sheets left out) within 1 mm: ${menFit[k].scanCoveredPct} %`);
}

// ---------- distance functions of the warped solids (bands, checks, SDF) ----------
const dist = {};
for (const k of [...BONE.femur, ...BONE.tibia, ...BONE.patella, 'medial_meniscus', 'lateral_meniscus']) dist[k] = makeDistance(Float32Array.from(A[k].V), A[k].T);
const boneD = (x, y, z) => Math.min(...[...BONE.femur, ...BONE.tibia].map(k => dist[k](x, y, z)));
const tibD = (x, y, z) => Math.min(...BONE.tibia.map(b => dist[b](x, y, z)));
for (const k of ['medial_meniscus', 'lateral_meniscus']) {            // meniscus base sunk into the plateau? (hidden: report only)
  const V = A[k].V; let deep = 0;
  for (let i = 0; i < V.length; i += 3) if (tibD(V[i], V[i + 1], V[i + 2]) < -0.0005) deep++;
  if (k === 'medial_meniscus') stage('4_final', V, A[k].T);
  menFit[k].insidePlateauPct = +(100 * deep / (V.length / 3)).toFixed(1);
  log(`${k}: ${menFit[k].insidePlateauPct} % of its vertices are > 0.5 mm inside the tibial cartilage (its base: hidden)`);
  dist[k] = makeDistance(Float32Array.from(V), A[k].T);
  // profile of the final meniscus, for the trace mode (js/meniscus.js warps from this)
  const Nf = vertexNormals(V, A[k].T), F = menFrame[k], allP = pts(V).map(p => toPolar(F, p));
  menProfile[k] = profileOfSurface(allP, allP.filter((_, i) => dot([Nf[3 * i], Nf[3 * i + 1], Nf[3 * i + 2]], up) > 0.4));
}

// ---------- 4. ACL / PCL fibre bands ----------
function ellipse(fp, c, Tn) {           // footprint as an ellipse in the plane across the band
  const u0 = norm(cross(Tn, Math.abs(Tn[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), w0 = cross(Tn, u0);
  let a = 0, b = 0, ab = 0; const P = pts(fp);
  for (const p of P) { const d = sub(p, c), x = dot(d, u0), y = dot(d, w0); a += x * x; b += y * y; ab += x * y; }
  a /= P.length; b /= P.length; ab /= P.length;
  const tr = (a + b) / 2, det = Math.sqrt(((a - b) / 2) ** 2 + ab * ab), l1 = tr + det, l2 = Math.max(tr - det, 0);
  const ang = 0.5 * Math.atan2(2 * ab, a - b), U = norm(add(mul(u0, Math.cos(ang)), mul(w0, Math.sin(ang))));
  return { U, a: Math.max(0.0015, 2 * Math.sqrt(l1)), b: Math.max(0.0012, 2 * Math.sqrt(l2)), areaMM2: Math.PI * 4 * Math.sqrt(l1 * l2) * 1e6 };
}
function makeBand(fpA, fpB, { twistDeg, waist = 0.4, nAround = 48, nRings = 44, grooves = 14, depth = 0.05 }) {
  const cA = meanV(fpA), cB = meanV(fpB);
  let K = mul(add(cA, cB), 0.5);
  const at = (t, K) => add(add(mul(cA, (1 - t) ** 2), mul(K, 2 * t * (1 - t))), mul(cB, t * t));
  const tan = (t, K) => norm(add(mul(sub(K, cA), 2 * (1 - t)), mul(sub(cB, K), 2 * t)));
  let clear = 0;
  for (let it = 0; it < 60; it++) {                 // bend the path out of the bone (keep ≥ 1.5 mm clearance in the middle)
    let worst = Infinity, wt = 0.5;
    for (let t = 0.15; t <= 0.851; t += 0.05) { const d = boneD(...at(t, K)); if (d < worst) { worst = d; wt = t; } }
    clear = worst;
    if (worst >= 0.0015) break;
    const p = at(wt, K), h = 0.0005, g = norm([0, 1, 2].map(a => { const q1 = [...p], q2 = [...p]; q1[a] += h; q2[a] -= h; return boneD(...q1) - boneD(...q2); }));
    K = add(K, mul(g, Math.max(0.0005, 0.0015 - worst)));
  }
  const eA = ellipse(fpA, cA, tan(0, K)), eB = ellipse(fpB, cB, tan(1, K));
  if (dot(eA.U, eB.U) < 0) eB.U = mul(eB.U, -1);
  const pos = [], idx = [], tw = twistDeg * Math.PI / 180;
  for (let j = 0; j <= nRings; j++) {
    const s = -0.06 + 1.12 * j / nRings, tt = Math.min(1, Math.max(0, s)), c = at(s, K), Tn = tan(tt, K);
    let U = add(mul(eA.U, 1 - tt), mul(eB.U, tt)); U = norm(sub(U, mul(Tn, dot(U, Tn))));
    const W = cross(Tn, U), sh = 1 - waist * Math.sin(Math.PI * tt);
    let a = (eA.a * (1 - tt) + eB.a * tt) * sh, b = (eA.b * (1 - tt) + eB.b * tt) * sh;
    const round = 0.6 * Math.sin(Math.PI * tt), g = Math.sqrt(a * b);   // the middle is rounder than the flat footprints
    a = a + (g - a) * round; b = b + (g - b) * round;
    const endDir = s < 0 ? mul(Tn, -1) : s > 1 ? Tn : null;     // end rings: pushed on into the bone (no floating ends)
    for (let i = 0; i < nAround; i++) {
      const f = 2 * Math.PI * i / nAround, r = 1 + depth * Math.cos(grooves * (f - tw * tt));
      let p = add(c, add(mul(U, r * a * Math.cos(f)), mul(W, r * b * Math.sin(f))));
      if (endDir) for (let k = 0; k < 20 && boneD(...p) > -0.0007; k++) p = add(p, mul(endDir, 0.0005));
      pos.push(...p);
    }
  }
  for (let j = 0; j < nRings; j++) for (let i = 0; i < nAround; i++) {
    const a = j * nAround + i, b = j * nAround + (i + 1) % nAround, c = a + nAround, d = b + nAround;
    idx.push(a, b, d, a, d, c);
  }
  const c0 = pos.length / 3; pos.push(...at(-0.06, K)); const c1 = pos.length / 3; pos.push(...at(1.06, K));
  for (let i = 0; i < nAround; i++) { const n = (i + 1) % nAround; idx.push(c0, n, i, c1, nRings * nAround + i, nRings * nAround + n); }
  // outward faces
  const V = Float64Array.from(pos); let vol = 0;
  for (let t = 0; t < idx.length; t += 3) vol += dot(pts(V.subarray(3 * idx[t], 3 * idx[t] + 3))[0], cross(pts(V.subarray(3 * idx[t + 1], 3 * idx[t + 1] + 3))[0], pts(V.subarray(3 * idx[t + 2], 3 * idx[t + 2] + 3))[0]));
  if (vol < 0) for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
  const len = Math.hypot(...sub(cB, cA)) * 1000;
  return { V, T: Uint32Array.from(idx), info: { lengthMM: r2(len), footprintMM2: [Math.round(eA.areaMM2), Math.round(eB.areaMM2)], clearanceMM: r2(clear * 1000), bentMM: r2(Math.hypot(...sub(K, mul(add(cA, cB), 0.5))) * 1000), twistDeg } };
}
const off = (G, k) => G.V.subarray(3 * G.off[k], 3 * G.off[k] + FP[k].length);
// v24.0: the ACL's TIBIAL footprint slides back. On this tibia the atlas put it too far forward: centre at 34 % of the
// plateau's AP depth, front edge 7 mm behind the front of the plateau, so a scope from the AL portal could not pass in
// front of the ACL into the medial compartment. Published: front edge 12-15 mm behind the anterior tibial margin, centre
// ~43 % (Staubli & Rauschning 1994, KSSTA 2:138); centre 37 +/- 5 % (Werner 2016, Knee 23:478). Each footprint point moves
// ACL_TIB_BACK_M back along the tibia's AP axis, then along the tibia's up axis back onto the bone (same signed gap as before).
const ACL_TIB_BACK_M = 0.0045;
{
  const e1 = menFrame.medial_meniscus.e1, V = off(Gt, 'acl_t');
  let moved = 0;
  for (let i = 0; i < V.length; i += 3) {
    const p0 = [V[i], V[i + 1], V[i + 2]], d0 = tibD(...p0), p = sub(p0, mul(e1, ACL_TIB_BACK_M));
    const f = s => tibD(...add(p, mul(up, s))) - d0;
    let best = 0, fa = f(0);
    if (Math.abs(fa) > 1e-5) {
      for (let k = 1; k <= 80; k++) {                    // nearest sign change within ±8 mm (0.1 mm steps), then halve
        let hit = null;
        for (const s0 of [k * 1e-4, -k * 1e-4]) { const s1 = s0 - Math.sign(s0) * 1e-4; if (f(s0) * f(s1) <= 0) { hit = [s1, s0]; break; } }
        if (!hit) continue;
        let [lo, hi] = hit;
        for (let it = 0; it < 20; it++) { const m = (lo + hi) / 2; if (f(lo) * f(m) <= 0) hi = m; else lo = m; }
        best = (lo + hi) / 2; break;
      }
    }
    V.set(add(p, mul(up, best)), i); moved++;
  }
  log(`ACL tibial footprint: ${moved} points moved ${ACL_TIB_BACK_M * 1000} mm back (along the tibia's AP axis, back onto the bone)`);
}
const bands = {
  acl: makeBand(off(Gf, 'acl_f'), off(Gt, 'acl_t'), { twistDeg: 90 }),
  pcl: makeBand(off(Gf, 'pcl_f'), off(Gt, 'pcl_t'), { twistDeg: -60 }),
};
for (const [k, b] of Object.entries(bands)) {
  A[k] = { V: b.V, T: b.T };
  log(`${k}: band ${b.info.lengthMM} mm long, footprints femur ${b.info.footprintMM2[0]} / tibia ${b.info.footprintMM2[1]} mm², ` +
    `path bent ${b.info.bentMM} mm, clearance from bone ${b.info.clearanceMM} mm`);
}

// ---------- 5a. GLB (Draco) ----------
fs.mkdirSync(OUT, { recursive: true });
const io = new NodeIO().registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule(), 'draco3d.decoder': await draco3d.createDecoderModule() });
const doc = new Document(), buf = doc.createBuffer(), scene = doc.createScene('atlas');
let total = 0;
for (const [k, a] of Object.entries(ATLAS)) {
  const m = A[k], col = a.color.match(/\w\w/g).map(h => (parseInt(h, 16) / 255) ** 2.2);
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(Float32Array.from(m.V)).setBuffer(buf))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from(m.T)).setBuffer(buf))
    .setMaterial(doc.createMaterial(k).setBaseColorFactor([...col, 1]).setRoughnessFactor(a.rough).setMetallicFactor(0));
  scene.addChild(doc.createNode(k).setMesh(doc.createMesh(k).addPrimitive(prim)));
  total += m.T.length / 3;
}
await doc.transform(draco({ method: 'edgebreaker', quantizePosition: 16, encodeSpeed: 5, decodeSpeed: 5 }));
await io.write(path.join(OUT, 'atlas.glb'), doc);
const glbBytes = fs.statSync(path.join(OUT, 'atlas.glb')).size;
log(`wrote atlas.glb: ${total} triangles, ${(glbBytes / 1e6).toFixed(2)} MB (Draco)`);

if (QUICK) { log(`--quick: SDF and manifest not written · ${((Date.now() - t0) / 1000).toFixed(0)} s`); process.exit(0); }
// ---------- 5b. joint SDF from the atlas (closed solids: no guessed patches, menisci are solid) ----------
const has = k => man.parts.some(p => p.key === k);
const scanPos = async k => (await readScan(path.join(PARTS, entry(k).file))).pos;
const jointBox = boxOf([A.medial_meniscus.V, A.lateral_meniscus.V, A.acl.V, A.pcl.V, A.patella.V], 0.02);
const defs = [
  { key: 'bones', parts: [...BONE.femur, ...BONE.tibia], box: jointBox },
  { key: 'patella', parts: BONE.patella, box: boxOf([A.patella.V, A.patellar_cartilage.V], 0.02) },
  { key: 'meniscus_m', parts: ['medial_meniscus'], box: boxOf([A.medial_meniscus.V], 0.006) },
  { key: 'meniscus_l', parts: ['lateral_meniscus'], box: boxOf([A.lateral_meniscus.V], 0.006) },
];
const fields = [];
for (const d of defs) {
  const t = Date.now(), f = buildField(d.parts.map(k => dist[k]), d.box);
  fields.push({ ...d, ...f });
  log(`field ${d.key}: ${d.box.max.map((x, a) => Math.round((x - d.box.min[a]) * 1000)).join(' × ')} mm, ${f.nBricks} fine blocks, ${((Date.now() - t) / 1000).toFixed(0)} s`);
}
const raw = packSDF(fields, { date: new Date().toISOString().slice(0, 10), source: 'atlas' });
const sdf = parseSDF(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
// check: stored vs exact distance, and the side, at points 0.2–3 mm off the cartilage outer surfaces
let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const errs = []; let sideOK = 0, sideN = 0;
for (const k of ['femoral_cartilage', 'tibial_cartilage_m', 'tibial_cartilage_l']) {
  const V = A[k].V, N = vertexNormals(V, A[k].T);
  for (let n = 0; n < 1500; n++) {
    const i = Math.floor(rnd() * V.length / 3), off2 = (rnd() < 0.5 ? -1 : 1) * (0.0002 + rnd() * 0.0028);
    const p = [0, 1, 2].map(a => V[3 * i + a] + off2 * N[3 * i + a]);
    if (p.some((x, a) => x < jointBox.min[a] + 0.003 || x > jointBox.max[a] - 0.003)) continue;
    const ex = boneD(...p), st = sdf.fields.bones.dist(...p);
    errs.push(Math.abs(st - ex) * 1000);
    if (Math.abs(ex) > 0.0003) { sideN++; if (Math.sign(st) === Math.sign(ex)) sideOK++; }
  }
}
errs.sort((a, b) => a - b);
const meanErr = errs.reduce((s, x) => s + x, 0) / errs.length, p99 = errs[Math.floor(0.99 * errs.length)];
log(`SDF check: stored vs exact mean ${meanErr.toFixed(3)} mm, 99 % within ${p99.toFixed(3)} mm; side right ${(100 * sideOK / sideN).toFixed(2)} % of ${sideN} points`);
// lens test against the SCAN: how far is the atlas stop surface from the scanned surface you touch?
const scanD = [];
for (const k of ['femur', 'tibia']) { const tg = T[k].tgt; for (let i = 0; i < tg.n; i += 10) { const p = [tg.pts[3 * i], tg.pts[3 * i + 1], tg.pts[3 * i + 2]]; if (p.every((x, a) => x > jointBox.min[a] && x < jointBox.max[a])) scanD.push(sdf.fields.bones.dist(...p) * 1000); } }
scanD.sort((a, b) => a - b);
const onPct = +(100 * scanD.filter(x => Math.abs(x) < 1).length / scanD.length).toFixed(1);
log(`scanned bone in the joint box: ${onPct} % within 1 mm of the atlas surface`);
const q = f => r2(scanD[Math.floor(f * (scanD.length - 1))]);
log(`scanned bone surface in the joint box, atlas SDF there: median ${q(0.5)} mm, 5–95 % ${q(0.05)} … ${q(0.95)} mm (0 = atlas surface exactly on the scan)`);
const gz = zlib.gzipSync(raw, { level: 9 });
fs.writeFileSync(path.join(OUT, 'joint_sdf.bin'), gz);
log(`wrote joint_sdf.bin: ${(gz.length / 1e6).toFixed(2)} MB gzip`);

// ---------- manifest ----------
const r6 = a => a.map(x => (x === null ? null : +x.toFixed(6)));
const menInfo = k => ({ frame: Object.fromEntries(Object.entries(menFrame[k]).map(([n, v]) => [n, r6(v)])),
  profile: Object.fromEntries(Object.entries(menProfile[k]).map(([n, v]) => [n, r6(v)])) });
const manifest = {
  version: 1, date: new Date().toISOString().slice(0, 10),
  source: 'Open Knee(s) specimen oks001 (right knee, male 71 y), simtk.org/projects/openknee, CC BY-SA 3.0 (see CREDITS.md)',
  frame: 'knee.glb scan frame (metres), same as models/parts', file: 'atlas.glb', bytes: glbBytes, triangles: total,
  up: up.map(x => +x.toFixed(5)),
  parts: Object.entries(ATLAS).map(([k, a]) => ({ key: k, name: a.name, color: a.color, roughness: a.rough, follows: a.group, triangles: A[k].T.length / 3,
    hard: Object.values(BONE).flat().includes(k) })),
  fit: { femur: fitF, tibia: fitT, patella: fitP }, menisci: Object.fromEntries(Object.entries(menFit).map(([k, v]) => [k, { ...v, ...menInfo(k) }])),
  bands: Object.fromEntries(Object.entries(bands).map(([k, b]) => [k, k === 'acl' ? { ...b.info, tibialBackMM: ACL_TIB_BACK_M * 1000 } : b.info])),
  sdf: { file: 'joint_sdf.bin', bytes: gz.length, gapMM: 0.5, fields: fields.map(f => ({ key: f.key, parts: f.parts })),
    meanErrMM: +meanErr.toFixed(3), p99ErrMM: +p99.toFixed(3), sideRightPct: +(100 * sideOK / sideN).toFixed(2),
    scanSurfaceMedianMM: q(0.5), scanWithin1mmPct: onPct, scanSurface5to95MM: [q(0.05), q(0.95)] },
};
for (const f of Object.values(manifest.fit)) delete f.S, delete f.levels;
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

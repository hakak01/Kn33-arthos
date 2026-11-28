// Phase 1 stop rule, offline part (dev tool, run in the container, never by the app). Prints numbers only.
//   cd tools/parts && node sdf.mjs            (run again after every build.mjs)
// 1. CLOSE femur, tibia, patella, fibula: every hole gets a smooth patch (close.mjs); triangles face outward.
//    Rewrites models/parts/<bone>.glb: scanned triangles first, patch triangles from `capStart` on (manifest).
//    The menisci are NOT closed: each scan is only their top surface (a ring), so they become a thin shell.
// 2. SDF of the joint region (sdfbuild.mjs) -> models/parts/joint_sdf.bin (gzip). Fields:
//    "bones" = femur + tibia; "patella" (own box: it follows the patella sliders); "menisci" (0.5 mm shell).
// 3. CHECKS: inside/outside right at points of known side; stored SDF vs exact distance.
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { io, readScan } from './lib.mjs';
import { closeHoles } from './close.mjs';
import { makeDistance, buildField, packSDF, boxOf, SDF_FORMAT } from './sdfbuild.mjs';
import { parseSDF } from '../../js/sdf.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? path.resolve(process.argv[i + 1]) : null; };
const DIR = arg('--parts') || path.join(ROOT, 'models/parts');
const BONES = ['femur', 'tibia', 'patella', 'fibula'];
const JOINT = ['medial_meniscus', 'lateral_meniscus', 'acl', 'pcl', 'patella'];  // the joint box: these + 20 mm
const SHELL_M = 0.0005;
const log = (...a) => console.log(...a);
const t0 = Date.now();

const man = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
const has = k => man.parts.some(p => p.key === k);
const entry = k => man.parts.find(p => p.key === k);

// ---------- 1. close the bones ----------
const closed = {};
for (const k of BONES.filter(has)) {
  const file = path.join(DIR, entry(k).file), doc = await io.read(file);
  const node = doc.getRoot().listNodes().find(n => n.getMesh()), prim = node.getMesh().listPrimitives()[0];
  if (node.getWorldMatrix().some((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) > 1e-9)) throw new Error(`${k}: node is not at identity`);
  const pos = prim.getAttribute('POSITION').getArray(), idx = prim.getIndices().getArray();
  const r = closeHoles(pos, idx);
  const e = entry(k);
  if (r.loops.length) {
    const nOrig = pos.length / 3, uvA = prim.getAttribute('TEXCOORD_0');
    prim.getAttribute('POSITION').setArray(r.pos);
    if (uvA) {
      const old = uvA.getArray(), uv = new Float32Array((r.pos.length / 3) * 2);
      uv.set(old);
      r.newFrom.forEach((src, i) => { uv[2 * (nOrig + i)] = old[2 * src]; uv[2 * (nOrig + i) + 1] = old[2 * src + 1]; });
      uvA.setArray(uv);
    }
    if (prim.getAttribute('NORMAL')) prim.setAttribute('NORMAL', null);
    prim.getIndices().setArray(r.idx);
    await io.write(file, doc);
    const area = r.loops.reduce((s, l) => s + l.areaMM2, 0), big = [...r.loops].sort((a, b) => b.areaMM2 - a.areaMM2)[0];
    Object.assign(e, { closed: true, capStart: r.capStart, holes: r.loops.length, capAreaMM2: area });
    log(`${k}: closed ${r.loops.length} holes, patch area ${area} mm² (biggest ${big.areaMM2} mm², ${big.method}), ` +
      `${r.flipped ? 'turned inside out' : 'faces outward'}, open edges ${r.before.open} → ${r.after.open}, doubled edges ${r.after.nonManifold}`);
  } else if (e.closed) log(`${k}: already closed (patch area ${e.capAreaMM2} mm²)`);
  else { Object.assign(e, { closed: true, capStart: idx.length / 3, holes: 0, capAreaMM2: 0 }); log(`${k}: no holes`); }
  closed[k] = { pos: r.pos, idx: r.idx };
}

// ---------- 2. SDF fields ----------
const scans = {};
for (const k of [...JOINT, 'medial_meniscus', 'lateral_meniscus'].filter(has)) scans[k] = scans[k] || await readScan(path.join(DIR, entry(k).file));
const dist = {};
for (const k of ['femur', 'tibia', 'patella'].filter(has)) dist[k] = makeDistance(closed[k].pos, closed[k].idx, { capStart: entry(k).capStart });
for (const k of ['medial_meniscus', 'lateral_meniscus'].filter(has)) dist[k] = makeDistance(scans[k].pos, scans[k].idx, { shellM: SHELL_M });
const jointBox = boxOf(JOINT.filter(has).map(k => scans[k].pos), 0.02);
const defs = [
  { key: 'bones', parts: ['femur', 'tibia'], box: jointBox },
  { key: 'patella', parts: ['patella'], box: has('patella') ? boxOf([scans.patella.pos], 0.02) : null },
  { key: 'menisci', parts: ['medial_meniscus', 'lateral_meniscus'], shellM: SHELL_M, box: boxOf(['medial_meniscus', 'lateral_meniscus'].filter(has).map(k => scans[k].pos), 0.006) },
].filter(d => d.box && d.parts.every(has));
const fields = [];
for (const d of defs) {
  const t = Date.now(), f = buildField(d.parts.map(k => dist[k]), d.box);
  fields.push({ ...d, ...f });
  const size = d.box.max.map((x, a) => Math.round((x - d.box.min[a]) * 1000)).join(' × ');
  log(`field ${d.key}: ${size} mm, coarse ${f.dims.join('×')}, ${f.nBricks} fine blocks, ${((f.coarse.length + f.index.length * 4 + f.fine.length) / 1e6).toFixed(2)} MB, ${((Date.now() - t) / 1000).toFixed(0)} s`);
}

// ---------- 3. checks: points pushed 0.3–5 mm off a femur/tibia triangle along its normal (joint box only), kept
// only when that triangle is still their nearest surface (so the right answer is known) ----------
let seed = 3;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const raw = packSDF(fields, { date: new Date().toISOString().slice(0, 10) });
const sdf = parseSDF(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
const chk = { scanned: [0, 0], patch: [0, 0] }, errs = [];
for (const k of ['femur', 'tibia'].filter(has)) {
  const { pos, idx } = closed[k], cap = entry(k).capStart, nT = idx.length / 3, b = jointBox;
  for (let tries = 0, n = 0; n < 2000 && tries < 100000; tries++) {
    const scanned = rnd() < 0.7, t = scanned ? Math.floor(rnd() * cap) : cap + Math.floor(rnd() * (nT - cap));
    if (t >= nT) continue;
    const P = i => [pos[3 * idx[3 * t + i]], pos[3 * idx[3 * t + i] + 1], pos[3 * idx[3 * t + i] + 2]], [A, B, C] = [P(0), P(1), P(2)];
    const e1 = B.map((x, a) => x - A[a]), e2 = C.map((x, a) => x - A[a]);
    const nn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], L = Math.hypot(...nn);
    if (!L) continue;
    const off = (rnd() < 0.5 ? -1 : 1) * (0.0003 + rnd() * 0.0047);
    const p = A.map((x, a) => x + (e1[a] + e2[a]) / 3 + off * nn[a] / L);
    if (p.some((x, a) => x < b.min[a] + 0.003 || x > b.max[a] - 0.003)) continue;
    const own = dist[k](...p);
    if (Math.abs(Math.abs(own) - Math.abs(off)) > 0.05 * Math.abs(off)) continue;
    if (scanned && Math.abs(off) > 0.003) continue;            // the scan's own side rule covers 3 mm
    const exact = Math.min(dist.femur(...p), dist.tibia(...p));
    if (Math.abs(exact - own) > 1e-9) continue;                 // the other bone is nearer: skip
    n++;
    const c = chk[scanned ? 'scanned' : 'patch'];
    c[1]++; if (Math.sign(own) === Math.sign(off)) c[0]++;
    if (scanned && Math.abs(exact) < 0.003) errs.push(Math.abs(sdf.fields.bones.dist(...p) - exact) * 1000);
  }
}
errs.sort((a, b) => a - b);
const pct = c => +(100 * c[0] / (c[1] || 1)).toFixed(2), meanErr = errs.reduce((s, x) => s + x, 0) / errs.length, p99 = errs[Math.floor(errs.length * 0.99)];
log(`check: inside/outside right at ${pct(chk.scanned)} % of ${chk.scanned[1]} points within 3 mm of the scanned bone, ${pct(chk.patch)} % of ${chk.patch[1]} within 5 mm of the patches`);
log(`check: stored SDF vs exact (scanned bone, within 3 mm): mean ${meanErr.toFixed(3)} mm, 99 % within ${p99.toFixed(3)} mm, max ${errs[errs.length - 1].toFixed(2)} mm`);

// ---------- write ----------
const gz = zlib.gzipSync(raw, { level: 9 });
fs.writeFileSync(path.join(DIR, 'joint_sdf.bin'), gz);
man.sdf = { file: 'joint_sdf.bin', date: new Date().toISOString().slice(0, 10), bytes: gz.length, gapMM: 0.5,
  fields: fields.map(f => ({ key: f.key, parts: f.parts, shellMM: (f.shellM || 0) * 1000 })),
  signRightPct: pct(chk.scanned), signRightPatchPct: pct(chk.patch), meanErrMM: +meanErr.toFixed(3), p99ErrMM: +p99.toFixed(3) };
fs.writeFileSync(path.join(DIR, 'manifest.json'), JSON.stringify(man, null, 2));
log(`wrote joint_sdf.bin: ${(raw.length / 1e6).toFixed(2)} MB raw, ${(gz.length / 1e6).toFixed(2)} MB gzip · ${((Date.now() - t0) / 1000).toFixed(0)} s total`);

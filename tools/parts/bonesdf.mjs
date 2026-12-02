// Box mode step 3 (knee positions): separate signed distance fields for the FEMUR (+ femoral cartilage) and the TIBIA
// (+ both tibial cartilages) of the atlas knee, so the femur can move while the tibia stays (js/parts.js, js/scope.js hardDist).
// The joint SDF (joint_sdf.bin, field 'bones') has both bones in ONE field, which cannot move apart.
// Reads models/atlas/atlas.glb (Draco), writes models/atlas/bone_sdf.bin (gzip) + manifest.json "boneSdf". Prints numbers only.
// Run: cd tools/parts && npm install && node bonesdf.mjs   (~1–2 min)
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { NodeIO } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { makeDistance, buildField, packSDF, boxOf } from './sdfbuild.mjs';
import { parseSDF } from '../../js/sdf.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'models/atlas');
const GROUPS = { femur: ['femur', 'femoral_cartilage'], tibia: ['tibia', 'tibial_cartilage_m', 'tibial_cartilage_l'] };
const t0 = Date.now(), log = s => console.log(s);

// ---------- read the atlas meshes (positions + triangles per part) ----------
const io = new NodeIO().registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
const doc = await io.read(path.join(OUT, 'atlas.glb'));
const A = {};
for (const node of doc.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  const prim = mesh.listPrimitives()[0];
  A[node.getName()] = { V: Float32Array.from(prim.getAttribute('POSITION').getArray()), T: Uint32Array.from(prim.getIndices().getArray()) };
}
for (const k of [...GROUPS.femur, ...GROUPS.tibia]) if (!A[k]) throw new Error('atlas part missing: ' + k);

// ---------- fields ----------
const dist = {};
for (const k of [...GROUPS.femur, ...GROUPS.tibia]) dist[k] = makeDistance(A[k].V, A[k].T);
const fields = [];
for (const [key, parts] of Object.entries(GROUPS)) {
  const t = Date.now(), box = boxOf(parts.map(k => A[k].V), 0.01);   // whole bone + 10 mm (the femur turns: its shaft must be in)
  const f = buildField(parts.map(k => dist[k]), box);
  fields.push({ key, parts, box, ...f });
  log(`field ${key}: ${box.max.map((x, a) => Math.round((x - box.min[a]) * 1000)).join(' × ')} mm, ${f.nBricks} fine blocks, ${((Date.now() - t) / 1000).toFixed(0)} s`);
}
const raw = packSDF(fields, { date: new Date().toISOString().slice(0, 10), source: 'atlas bones split (bonesdf.mjs)' });
const sdf = parseSDF(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));

// ---------- check: stored vs exact distance near the cartilage surfaces (0.2–3 mm off), and the side ----------
let seed = 9; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const errs = []; let sideOK = 0, sideN = 0;
for (const [key, parts] of Object.entries(GROUPS)) {
  const exact = (x, y, z) => Math.min(...parts.map(k => dist[k](x, y, z)));
  for (const k of parts) {
    const V = A[k].V, n = V.length / 3;
    for (let s = 0; s < 600; s++) {
      const i = Math.floor(rnd() * n), off = (rnd() * 2 - 1) * 0.003;
      const p = [V[3 * i] + off * (rnd() - 0.5), V[3 * i + 1] + off * (rnd() - 0.5), V[3 * i + 2] + off];
      const ex = exact(...p), st = sdf.fields[key].dist(...p);
      errs.push(Math.abs(ex - st) * 1000);
      if (Math.abs(ex) > 0.0003) { sideN++; if (Math.sign(ex) === Math.sign(st)) sideOK++; }
    }
  }
}
errs.sort((a, b) => a - b);
const meanErr = errs.reduce((s, e) => s + e, 0) / errs.length, p99 = errs[Math.floor(errs.length * 0.99)];
log(`check: mean error ${meanErr.toFixed(3)} mm, 99 % ≤ ${p99.toFixed(3)} mm, side right ${(100 * sideOK / sideN).toFixed(1)} %`);

// ---------- write ----------
const gz = zlib.gzipSync(raw, { level: 9 });
fs.writeFileSync(path.join(OUT, 'bone_sdf.bin'), gz);
const manPath = path.join(OUT, 'manifest.json'), man = JSON.parse(fs.readFileSync(manPath, 'utf8'));
man.boneSdf = { file: 'bone_sdf.bin', bytes: gz.length, fields: fields.map(f => ({ key: f.key, parts: f.parts })),
  meanErrMM: +meanErr.toFixed(3), p99ErrMM: +p99.toFixed(3), sideRightPct: +(100 * sideOK / sideN).toFixed(1) };
fs.writeFileSync(manPath, JSON.stringify(man, null, 2));   // same format as atlas.mjs
log(`wrote bone_sdf.bin ${(gz.length / 1e6).toFixed(2)} MB · ${((Date.now() - t0) / 1000).toFixed(0)} s`);

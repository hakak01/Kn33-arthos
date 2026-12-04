// Anatomy check of the atlas knee (models/atlas/atlas.glb): prints NUMBERS ONLY (mm, degrees), never mesh contents.
// Tibia frame from the meniscus frames in models/atlas/manifest.json: J = joint centre, [medial, proximal, anterior] mm.
// Compares with published values (sources in the printed lines). Run: cd tools/parts && node anatomy.mjs
// Optional: --portal=-24,12,32  (AL portal, tibia frame mm) to test another portal point.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { NodeIO } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { makeDistance } from './sdfbuild.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.ATLAS_OUT ? path.resolve(process.env.ATLAS_OUT) : path.join(ROOT, 'models/atlas');   // ATLAS_OUT=dir: check a trial build
const arg = k => { const a = process.argv.find(s => s.startsWith(`--${k}=`)); return a ? a.split('=')[1].split(',').map(Number) : null; };
const f1 = x => (Number.isFinite(x) ? x.toFixed(1) : '-');
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = a => Math.hypot(...a);
const unit = a => mul(a, 1 / (len(a) || 1));

// ---------- load ----------
const io = new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
const doc = await io.read(path.join(OUT, 'atlas.glb'));
const M = {};
for (const node of doc.getRoot().listNodes()) {
  const mesh = node.getMesh(); if (!mesh) continue;
  const prim = mesh.listPrimitives()[0];
  M[node.getName()] = { V: Float64Array.from(prim.getAttribute('POSITION').getArray()), T: Uint32Array.from(prim.getIndices().getArray()) };
}
const man = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
const fm = man.menisci.medial_meniscus.frame, fl = man.menisci.lateral_meniscus.frame;
const J = mul(add(fm.c, fl.c), 0.5), E2 = fm.e2, U = fm.u, E1 = fm.e1;
const rel = p => { const q = sub(p, J); return [dot(q, E2) * 1000, dot(q, U) * 1000, dot(q, E1) * 1000]; };   // mm
const abs = r => add(J, add(add(mul(E2, r[0] / 1000), mul(U, r[1] / 1000)), mul(E1, r[2] / 1000)));
const pts = k => { const V = M[k].V, P = []; for (let i = 0; i < V.length; i += 3) P.push([V[i], V[i + 1], V[i + 2]]); return P; };
const R = k => pts(k).map(rel);
const D = {};
for (const k of Object.keys(M)) D[k] = makeDistance(Float32Array.from(M[k].V), M[k].T);
const dmin = (keys, p) => Math.min(...keys.map(k => D[k](p[0], p[1], p[2])));
const TIB = ['tibia', 'tibial_cartilage_m', 'tibial_cartilage_l'], FEM = ['femur', 'femoral_cartilage'], MEN = ['medial_meniscus', 'lateral_meniscus'];
const mean = P => mul(P.reduce(add, [0, 0, 0]), 1 / P.length);
const line = (...a) => console.log(...a);

// ---------- tibial plateau ----------
const tibTop = [...R('tibia'), ...R('tibial_cartilage_m'), ...R('tibial_cartilage_l')].filter(r => r[1] > -10);
const apMin = Math.min(...tibTop.map(r => r[2])), apMax = Math.max(...tibTop.map(r => r[2]));
const mlMin = Math.min(...tibTop.map(r => r[0])), mlMax = Math.max(...tibTop.map(r => r[0]));
const AP = apMax - apMin;
line(`TIBIAL PLATEAU (top 10 mm): AP depth ${f1(AP)} mm (front ${f1(apMax)}, back ${f1(apMin)}), ML width ${f1(mlMax - mlMin)} mm (medial ${f1(mlMax)}, lateral ${f1(mlMin)})`);
line(`  (adult male: ML ~75-80 mm, AP ~48-52 mm medial plateau)`);

// ---------- ligaments: footprints = band vertices sunk in / at the bone ----------
function lig(k) {
  const P = pts(k), onT = P.filter(p => dmin(TIB, p) < 0.0008), onF = P.filter(p => dmin(FEM, p) < 0.0008);
  const t = rel(mean(onT)), f = rel(mean(onF));
  return { t, f, onT: onT.map(rel), onF: onF.map(rel), lenMM: len(sub(abs(t), abs(f))) * 1000 };
}
const acl = lig('acl'), pcl = lig('pcl');
const pctFromFront = r => 100 * (apMax - r[2]) / AP;
line(`ACL tibial footprint centre: medial ${f1(acl.t[0])}, anterior ${f1(acl.t[2])} mm = ${f1(pctFromFront(acl.t))} % of the AP depth from the front`);
line(`  front edge of the footprint ${f1(Math.max(...acl.onT.map(r => r[2])))} mm, back edge ${f1(Math.min(...acl.onT.map(r => r[2])))} mm; ` +
  `${f1(apMax - acl.t[2])} mm behind the front of the plateau`);
line(`  (published: centre at 36-44 % of the AP depth from the front, e.g. Staubli & Rauschning 1994 KSSTA 43 %, Tsukada 2008 JOS 38 %;`);
line(`   ~15 mm behind the front edge of the plateau; in line with the back edge of the lateral meniscus anterior horn, Ferretti 2012 Arthroscopy)`);
line(`PCL tibial footprint centre: medial ${f1(pcl.t[0])}, anterior ${f1(pcl.t[2])} mm (${f1(pctFromFront(pcl.t))} % from the front)`);
line(`ACL femoral end: medial ${f1(acl.f[0])}, proximal ${f1(acl.f[1])}, anterior ${f1(acl.f[2])} mm; length ${f1(acl.lenMM)} mm (published 30-38 mm)`);
line(`ACL to PCL (tibial centres, AP): ${f1(acl.t[2] - pcl.t[2])} mm`);

// ---------- menisci: anterior horns ----------
for (const k of MEN) {
  const P = R(k), front = Math.max(...P.map(r => r[2]));
  // anterior horn = vertices in the front 8 mm of the meniscus; its back border = the least anterior of them nearest the midline
  const horn = P.filter(r => r[2] > front - 8), inner = horn.reduce((a, r) => (Math.abs(r[0]) < Math.abs(a[0]) ? r : a), horn[0]);
  line(`${k}: front ${f1(front)} mm, anterior horn root near the midline at medial ${f1(inner[0])}, anterior ${f1(inner[2])} mm`);
}

// ---------- gaps femur -> tibia / menisci, per side ----------
function gapsOf() {
  const out = { m: { tib: Infinity, men: Infinity }, l: { tib: Infinity, men: Infinity } };
  for (const p of pts('femoral_cartilage')) {
    const r = rel(p); if (Math.abs(r[0]) < 8 || len(sub(p, J)) > 0.045) continue;
    const s = r[0] > 0 ? 'm' : 'l';
    out[s].tib = Math.min(out[s].tib, dmin(TIB, p) * 1000);
    out[s].men = Math.min(out[s].men, D[s === 'm' ? 'medial_meniscus' : 'lateral_meniscus'](...p) * 1000);
  }
  return out;
}
const G = gapsOf();
line(`GAPS at 90° (femoral cartilage to): medial tibial cartilage ${f1(G.m.tib)} mm, medial meniscus ${f1(G.m.men)} mm; ` +
  `lateral tibial cartilage ${f1(G.l.tib)} mm, lateral meniscus ${f1(G.l.men)} mm`);
line(`  (unloaded real knee: cartilage on cartilage / meniscus, gap ~0; lateral compartment opens 3-7 mm only with varus / figure-of-4)`);
// clearance straight down under each condyle centre (where the scope looks along the compartment)
for (const s of ['m', 'l']) {
  const fr = s === 'm' ? fm : fl, c = rel(fr.c);
  let best = null;
  for (let a = -6; a <= 6; a += 1.5) {           // a few points across the compartment
    const top = abs([c[0], 30, c[2] + a]);
    let y0 = null, y1 = null;
    for (let y = 30; y > -15; y -= 0.25) {
      const p = abs([c[0], y, c[2] + a]);
      const inF = dmin(FEM, p) < 0, inT = dmin([...TIB, s === 'm' ? 'medial_meniscus' : 'lateral_meniscus'], p) < 0;
      if (inF) y0 = null; else if (y0 === null) y0 = y;
      if (inT) { y1 = y; break; }
    }
    if (y0 !== null && y1 !== null) { const h = y0 - y1; if (!best || h > best) best = h; }
    void top;
  }
  line(`  ${s === 'm' ? 'medial' : 'lateral'} compartment: largest vertical opening femur -> tibia/meniscus near its centre ${f1(best)} mm`);
}

// ---------- notch ----------
{
  const fc = R('femoral_cartilage').concat(R('femur')).filter(r => Math.abs(r[0]) < 20 && r[1] > 5 && r[1] < 25);
  void fc;
}

// ---------- portal paths ----------
const AL = arg('portal') || [-24, 12, 32];
const aclMid = rel(mean(pts('acl')));
function walk(from, to, keysHard) {      // first part hit along from -> to (1 mm steps), and the closest ACL distance
  const a = abs(from), b = abs(to), L = len(sub(b, a)) * 1000, d = unit(sub(b, a));
  let hit = null, aclMin = Infinity, aclAt = null;
  for (let s = 0; s <= L; s += 0.5) {
    const p = add(a, mul(d, s / 1000));
    const da = D.acl(...p) * 1000; if (da < aclMin) { aclMin = da; aclAt = s; }
    if (!hit) for (const k of keysHard) if (D[k](...p) < 0) { hit = { k, s }; break; }
  }
  return { L, hit, aclMin, aclAt };
}
const HARD = [...FEM, ...TIB, ...MEN, 'patella', 'patellar_cartilage'];
const angle = v => { const r = sub(v, AL); return Math.atan2(r[0], -r[2]) * 180 / Math.PI; };   // + = toward medial, 0 = straight back
line(`PORTAL AL at [${AL.join(', ')}] (medial, proximal, anterior mm). ACL middle at [${aclMid.map(f1).join(', ')}]: ` +
  `${f1(angle(aclMid))}° medial of straight back, ${f1(len(sub(aclMid, AL)))} mm away`);
const straight = walk(AL, add(AL, [0, -8, -60]), HARD);
line(`  straight back (slightly down): first hit ${straight.hit ? straight.hit.k + ' at ' + f1(straight.hit.s) + ' mm' : 'nothing'}; ACL closest ${f1(straight.aclMin)} mm`);
// to the medial compartment: just above the medial meniscus inner rim, middle of its body
const mc = rel(fm.c), target = [mc[0], mc[1] + 4, mc[2]];
const toMed = walk(AL, target, HARD);
line(`  AL -> medial compartment centre [${target.map(f1).join(', ')}]: ${f1(toMed.L)} mm, ${f1(angle(target))}° medial; first hard hit ` +
  `${toMed.hit ? toMed.hit.k + ' at ' + f1(toMed.hit.s) + ' mm' : 'none'}; passes ${toMed.aclMin <= 0 ? 'THROUGH the ACL' : f1(toMed.aclMin) + ' mm from the ACL'} (at ${f1(toMed.aclAt)} mm)`);
// a lower path: over the front of the medial meniscus anterior horn
const mh = R('medial_meniscus'), mfront = mh.reduce((a, r) => (r[2] > a[2] ? r : a), mh[0]);
const target2 = [mc[0] - 4, mc[1] + 3, mc[2] + 6];
const toMed2 = walk(AL, target2, HARD);
line(`  AL -> front of the medial compartment [${target2.map(f1).join(', ')}]: first hit ${toMed2.hit ? toMed2.hit.k + ' at ' + f1(toMed2.hit.s) + ' mm' : 'none'}; ` +
  `ACL ${toMed2.aclMin <= 0 ? 'passed THROUGH' : f1(toMed2.aclMin) + ' mm away'}; medial meniscus front at anterior ${f1(mfront[2])} mm`);

// ---------- opening profile along each compartment (vertical: lowest femur above, highest tibia / meniscus below) ----------
function column(ml, ap, menKey) {
  let top = null, bot = null;
  for (let y = 35; y > -20; y -= 0.25) {          // from above down: first tibia / meniscus surface
    const p = abs([ml, y, ap]);
    if (dmin([...TIB, menKey], p) < 0) { bot = y; break; }
  }
  if (bot === null) return null;
  for (let y = bot; y < 40; y += 0.25) {           // from that surface up: first femur surface
    const p = abs([ml, y, ap]);
    if (dmin(FEM, p) < 0) { top = y; break; }
  }
  return { bot, gap: top === null ? null : top - bot };
}
for (const [name, ml, mk] of [['medial', rel(fm.c)[0], 'medial_meniscus'], ['lateral', rel(fl.c)[0], 'lateral_meniscus']]) {
  const row = [];
  for (let ap = 22; ap >= -26; ap -= 4) {
    const c = column(ml, ap, mk);
    row.push(`${ap}:${c ? (c.gap === null ? 'open' : f1(c.gap)) : '-'}`);
  }
  line(`OPENING ${name} (ML ${f1(ml)} mm), anterior mm : femur-to-tibia/meniscus mm -> ${row.join('  ')}`);
}

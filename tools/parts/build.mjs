// Build the inside parts for the arthroscope view (dev tool, run in the container, never by the app).
//   cd tools/parts && npm install && node build.mjs
// 1. SPLIT   models/knee_open.glb by labels (models/knee_open_labels.json from label.html;
//            if missing: automatic colour guess, with the two biggest bone pieces taken as femur and tibia).
// 2. ALIGN   femur and tibia, each onto models/knee.glb (registered to the real knee), one shared size factor.
//            Menisci move with the tibia; ACL and PCL bend between the two (each point follows the nearer bone).
// 3. PATELLA from its pushed-aside place to where knee.glb shows its front surface.
// Writes models/parts/<part>.glb (in knee.glb's frame) + models/parts/manifest.json. Prints only numbers.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Document } from '@gltf-transform/core';
import * as THREE from 'three';
import { io, readScan, triangleColours, subGeometry, fullGeometry, makeClosest, samplePoints, area } from './lib.mjs';
import { alignBones, applyS, composeS, toMatrix4, missing, clusters, extentM, fitPatella, thin, centroidOf } from './align.mjs';
import { LABELS, L, neighbourFn, autoLabels, fromText, counts, pieces } from '../../js/partlabels.js';
import { rotDiffDeg } from '../../js/regmath.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OPEN = path.join(ROOT, 'models/knee_open.glb');
const KNEE = path.join(ROOT, 'models/knee.glb');
// options (for tests): --labels <file>  --out <folder>
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? path.resolve(process.argv[i + 1]) : null; };
const LABELS_JSON = arg('--labels') || path.join(ROOT, 'models/knee_open_labels.json');
const OUT = arg('--out') || path.join(ROOT, 'models/parts');
const PATELLA_OK = { rmsMM: 2, overlap: 0.6 };
// simple colours for now (realism is session 5b)
const COLOURS = { femur: '#e8dcc4', tibia: '#e8dcc4', patella: '#e8dcc4',
  medial_meniscus: '#f2efe6', lateral_meniscus: '#f2efe6', rubber: '#f2efe6', acl: '#f1c9c4', pcl: '#f1c9c4',
  patellar_tendon: '#efe6d4', mcl: '#ece2d0', lcl: '#ece2d0', capsule: '#e3a49a', fat_pad: '#f0cf6a' };
// the parts made from the user's labels (in this order)
const USER_PARTS = ['femur', 'tibia', 'patella', 'medial_meniscus', 'lateral_meniscus', 'acl', 'pcl',
  'patellar_tendon', 'mcl', 'lcl', 'capsule', 'fat_pad'];
const f1 = x => x.toFixed(1), f2 = x => x.toFixed(2);
const mat = S => new THREE.Matrix4().fromArray(toMatrix4(S));
const log = (...a) => console.log(...a);

/** Write one part as .glb. Bones keep the photo texture (for later); soft parts get a plain colour. */
async function writePart(file, geo, name, colour, jpeg) {
  const doc = new Document(), buf = doc.createBuffer();
  const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
  const c = new THREE.Color(colour);  // linear, as glTF wants
  const m = doc.createMaterial(name).setBaseColorFactor(jpeg ? [1, 1, 1, 1] : [c.r, c.g, c.b, 1])
    .setRoughnessFactor(1).setMetallicFactor(0).setDoubleSided(true);
  if (jpeg) m.setBaseColorTexture(doc.createTexture(name).setImage(jpeg).setMimeType('image/jpeg'));
  const prim = doc.createPrimitive().setMaterial(m)
    .setAttribute('POSITION', acc('VEC3', new Float32Array(geo.attributes.position.array)))
    .setIndices(acc('SCALAR', new Uint32Array(geo.index.array)));
  if (geo.attributes.uv) prim.setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(geo.attributes.uv.array)));
  doc.createScene().addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  await io.write(file, doc);
}

const fitText = r => `RMS ${f2(r.rmsMM)} mm (best 70 %), median ${f2(r.medMM)} mm, 90th pct ${f2(r.p90MM)} mm, within 2 mm ${Math.round(r.overlap * 100)} %`;
const fitJSON = r => ({ rmsMM: +f2(r.rmsMM), medianMM: +f2(r.medMM), p90MM: +f2(r.p90MM), within2mmPct: Math.round(r.overlap * 100) });

async function main() {
  const open = await readScan(OPEN, { image: true });
  const knee = await readScan(KNEE, { image: true });
  log(`knee_open.glb: ${open.nTri} triangles · knee.glb: ${knee.nTri} triangles`);

  // ---------- 1. labels ----------
  let labels, source = 'auto';
  const nbrOpen = neighbourFn(open.pos, open.idx);
  if (fs.existsSync(LABELS_JSON)) {
    const d = JSON.parse(fs.readFileSync(LABELS_JSON, 'utf8'));
    labels = d.triangles === open.nTri ? fromText(d.labels, open.nTri) : null;
    if (!labels) throw new Error(`${path.basename(LABELS_JSON)} does not match knee_open.glb (${d.triangles} vs ${open.nTri} triangles)`);
    source = 'user';
  } else {
    labels = autoLabels(triangleColours(open), nbrOpen, { bones: true });
    log('No knee_open_labels.json yet: AUTOMATIC guess (femur / tibia = two biggest bone pieces, all rubber together).');
  }
  // stray bits: a patella / meniscus / ligament is one piece; small separate bits (< 20 % of the main piece) -> Ignore
  if (source === 'user') {
    for (const k of ['patella', 'medial_meniscus', 'lateral_meniscus', 'acl', 'pcl', 'patellar_tendon', 'mcl', 'lcl']) {
      const ps = pieces(labels, nbrOpen, L[k]), stray = ps.slice(1).filter(p => p.length < 0.2 * ps[0].length);
      for (const p of stray) for (const t of p) labels[t] = L.ignore;
      const n = stray.reduce((x, p) => x + p.length, 0);
      if (n) log(`  ${LABELS[L[k]].name}: left out ${stray.length} small separate bit(s), ${n} triangles (main piece ${ps[0].length})`);
    }
  }
  const c = counts(labels);
  log(`Labels (${source}): ` + LABELS.map((l, i) => `${l.name} ${c[i]}`).filter(s => !/ 0$/.test(s)).join(', '));
  if (!c[L.femur] || !c[L.tibia]) throw new Error('Femur and tibia must both be labelled.');

  // ---------- 2. align femur and tibia (separately, one size factor) ----------
  const kneeGeo = fullGeometry(knee), kneeClosest = makeClosest(kneeGeo);
  // targets: knee.glb's two biggest pale (bone) pieces = femur and tibia, so rubber on the bone does not pull the fit
  const kneeLab = autoLabels(triangleColours(knee), neighbourFn(knee.pos, knee.idx), { bones: true });
  const kFem = subGeometry(knee, kneeLab, new Set([L.femur])), kTib = subGeometry(knee, kneeLab, new Set([L.tibia]));
  const femGeo = subGeometry(open, labels, new Set([L.femur])), tibGeo = subGeometry(open, labels, new Set([L.tibia]));
  log(`Align: open femur ${f1(area(femGeo) * 1e4)} cm² -> knee.glb femur ${f1(area(kFem) * 1e4)} cm²; ` +
    `open tibia ${f1(area(tibGeo) * 1e4)} cm² -> knee.glb tibia ${f1(area(kTib) * 1e4)} cm²`);
  const t0 = Date.now();
  const A = alignBones({ P: samplePoints(femGeo, 6000, 3), Ptgt: samplePoints(kFem, 6000, 4), closest: makeClosest(kFem) },
                       { P: samplePoints(tibGeo, 6000, 5), Ptgt: samplePoints(kTib, 6000, 6), closest: makeClosest(kTib) });
  const Sf = A.fem.S, St = A.tib.S;
  log(`  ${A.gf.tried} + ${A.gt.tried} starts, ${((Date.now() - t0) / 1000).toFixed(0)} s. ` +
    `Femur best start ${f2(A.gf.best.rmsMM)} mm (next ${A.gf.second ? f2(A.gf.second.rmsMM) : '—'}); tibia ${f2(A.gt.best.rmsMM)} mm (next ${A.gt.second ? f2(A.gt.second.rmsMM) : '—'})`);
  log(`  size: knee.glb / open scan = ${A.found.toFixed(4)} (${((A.found - 1) * 100).toFixed(1)} %) -> ${A.s !== 1 ? 'CORRECTED' : 'not needed (< 0.5 %)'}`);
  log(`  FEMUR: ${fitText(A.fem)}`);
  log(`  TIBIA: ${fitText(A.tib)}`);
  // how differently do the two bones sit in the two scans? (0 = the knee did not move)
  const tc = centroidOf(samplePoints(tibGeo, 2000, 7)), a = applyS(Sf, tc), b = applyS(St, tc);
  const relDeg = rotDiffDeg(Sf.R, St.R), relMM = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 1000;
  log(`  Femur-to-tibia position differs between the scans by ${f1(relDeg)}°, ${f1(relMM)} mm at the tibia` +
    (relDeg > 1 || relMM > 1 ? '  <- the knee moved between the scans: bones placed separately' : ''));
  const align = { method: 'femur and tibia separately, shared size', scale: +A.s.toFixed(4), scaleFound: +A.found.toFixed(4),
    femur: fitJSON(A.fem), tibia: fitJSON(A.tib), kneeMovedDeg: +f1(relDeg), kneeMovedMM: +f1(relMM) };

  // soft parts: menisci sit on the tibia; the other soft parts bend between the bones they join:
  // each point follows the bones' moves, weighted by 1 / its distance to each bone (nearer bone = more say).
  // Spat = the patella's move (aligned with the femur, then put back in place in step 3).
  let Spat = Sf;
  const patSrc = c[L.patella] ? subGeometry(open, labels, new Set([L.patella])) : null;
  const bones = { f: { near: makeClosest(femGeo), S: () => Sf }, t: { near: makeClosest(tibGeo), S: () => St },
    p: { near: patSrc && makeClosest(patSrc), S: () => Spat } };
  const blendOf = keys => v => {
    const p = v.toArray(), out = [0, 0, 0];
    let W = 0;
    for (const k of keys) {
      const b = bones[k];
      if (!b.near) continue;
      const w = 1 / (b.near(p).d + 1e-4), q = applyS(b.S(), p);
      out[0] += w * q[0]; out[1] += w * q[1]; out[2] += w * q[2]; W += w;
    }
    v.set(out[0] / W, out[1] / W, out[2] / W);
  };
  const ft = blendOf(['f', 't']);
  const moves = { femur: mat(Sf), tibia: mat(St), patella: mat(Sf), medial_meniscus: mat(St), lateral_meniscus: mat(St),
    acl: ft, pcl: ft, mcl: ft, lcl: ft, rubber: ft,
    patellar_tendon: blendOf(['p', 't']), capsule: blendOf(['f', 't', 'p']), fat_pad: blendOf(['f', 't', 'p']) };

  // ---------- 3. patella ----------
  let patella = { done: false, note: source === 'auto' ? 'no patella label yet (automatic labels)' : 'no patella label' };
  if (c[L.patella]) {
    // everything but the patella, moved onto knee.glb: knee.glb points far from it = where the patella's front was
    const restParts = ['femur', 'tibia', 'medial_meniscus', 'lateral_meniscus', 'acl', 'pcl', 'mcl', 'lcl'];
    const rest = restParts.filter(k => c[L[k]]).map(k => subGeometry(open, labels, new Set([L[k]]), moves[k]));
    const restClosest = p => rest.map(g => g.userData.cl || (g.userData.cl = makeClosest(g))).map(cl => cl(p)).reduce((x, y) => (x.d < y.d ? x : y));
    const gaps = missing(samplePoints(kneeGeo, 30000, 6), restClosest, 0.003);
    const patGeo = subGeometry(open, labels, new Set([L.patella]), moves.patella);
    const patPts = samplePoints(patGeo, 4000, 8), patSize = extentM(patPts), patClosest = makeClosest(patGeo);
    const femurNow = makeClosest(subGeometry(open, labels, new Set([L.femur]), moves.femur));
    // the patella's front lies within a few cm of the femur, but its gap area can join other missing areas:
    // so look at patella-sized windows around many points of the gaps near the femur
    const near = gaps.filter(p => femurNow(p).d < 0.035);
    const R = patSize * 0.55;
    const wins = thin(near, 60).map(c => near.filter(p => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) < R)).filter(w => w.length >= 80);
    log(`Patella: part ${f1(patSize * 1000)} mm across; ${gaps.length} knee.glb points lack open-scan surface, ` +
      `${near.length} of them within 35 mm of the femur -> ${wins.length} patella-sized windows`);
    // the back of a well-placed patella sits near the femur (trochlea); a flipped one sticks out
    const back = M => {
      const d = thin(patPts, 400).map(p => applyS(M, p)).filter(q => kneeClosest(q).d > 0.002).map(q => femurNow(q).d * 1000).sort((x, y) => x - y);
      return d.length ? d[Math.floor(d.length / 2)] : 0;
    };
    const cost = r => r.rmsMM + 0.2 * r.backGapMM;
    // quick look at every window, then a full fit of the 3 best
    const quick = wins.map(w => ({ w, r: fitPatella(w, patPts, patClosest, { backGap: back, nRandom: 12, iters: 25 }) }))
      .sort((a, b) => cost(a.r) - cost(b.r));
    let best = null;
    for (const { w } of quick.slice(0, 3)) {
      const r = fitPatella(w, patPts, patClosest, { backGap: back });
      log(`  window of ${w.length} pts: RMS ${f2(r.rmsMM)} mm, within 2 mm ${Math.round(r.overlap * 100)} %, back to femur ${f1(r.backGapMM)} mm`);
      if (!best || cost(r) < cost(best)) best = r;
    }
    if (best) {
      const ok = best.rmsMM <= PATELLA_OK.rmsMM && best.overlap >= PATELLA_OK.overlap;
      patella = { done: ok, rmsMM: +f2(best.rmsMM), p90MM: +f2(best.p90MM), within2mmPct: Math.round(best.overlap * 100),
        backGapMM: +f1(best.backGapMM), note: ok ? 'placed automatically' : 'automatic fit not good enough: place it with the MR sliders' };
      Spat = composeS(best.M, Sf);
      moves.patella = mat(Spat);
      log(`  RESULT: RMS ${f2(best.rmsMM)} mm, within 2 mm ${Math.round(best.overlap * 100)} % -> ${ok ? 'OK' : 'NOT GOOD ENOUGH (use the sliders in MR)'}`);
    } else {
      patella.note = 'no patella-sized area found: place it with the MR sliders';
      log('  RESULT: no patella-sized area found (use the sliders in MR)');
    }
  }

  // ---------- write the parts ----------
  const groups = (source === 'user' ? USER_PARTS : ['femur', 'tibia', 'rubber'])
    .map(k => ({ key: k, id: k === 'rubber' ? L.rubber_q : L[k] })).filter(g => c[g.id] > 0);
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.endsWith('.glb')) fs.unlinkSync(path.join(OUT, f));
  const jpeg = open.prim.getMaterial().getBaseColorTexture().getImage();
  const parts = [];
  for (const g of groups) {
    const geo = subGeometry(open, labels, new Set([g.id]), moves[g.key]);
    const bone = ['femur', 'tibia', 'patella'].includes(g.key), file = `${g.key}.glb`;
    await writePart(path.join(OUT, file), geo, g.key, COLOURS[g.key], bone ? jpeg : null);
    parts.push({ key: g.key, name: g.key === 'rubber' ? 'Rubber (auto)' : LABELS[g.id].name + (source === 'auto' ? ' (auto)' : ''),
      file, triangles: geo.index.count / 3, color: COLOURS[g.key], bone });
  }
  const manifest = { version: 1, date: new Date().toISOString().slice(0, 10), labels: source, frame: 'knee.glb scan frame (metres)',
    align, patella, parts };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  log(`Wrote ${parts.length} parts to ${path.relative(ROOT, OUT) || OUT}/: ${parts.map(p => `${p.file} (${p.triangles})`).join(', ')}`);
}

main().catch(e => { console.error('ERROR: ' + e.message); process.exit(1); });

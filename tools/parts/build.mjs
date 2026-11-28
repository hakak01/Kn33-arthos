// Build the inside parts for the arthroscope view (dev tool, run in the container, never by the app).
//   cd tools/parts && npm install && node build.mjs
// 1. SPLIT   models/knee_open.glb by labels (models/knee_open_labels.json from label.html;
//            if missing: automatic colour guess, with the two biggest bone pieces taken as femur and tibia).
// 2. ALIGN   femur and tibia, each onto models/knee.glb (registered to the real knee), one shared size factor.
//            Menisci move with the tibia; ACL and PCL bend between the two (each point follows the nearer bone).
// 3. PATELLA from its pushed-aside place to where knee.glb shows its front surface
//    (or straight onto the Patella label on knee.glb, if the user labelled knee.glb too).
// Optional models/knee_labels.json (label.html?scan=knee): labels on knee.glb (patella in place). Used as targets:
//    femur / tibia + fibula (fit), patella (placement), patellar tendon (anatomical position of the tendon).
// Writes models/parts/<part>.glb (in knee.glb's frame) + models/parts/manifest.json. Prints only numbers.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Document } from '@gltf-transform/core';
import * as THREE from 'three';
import { io, readScan, triangleColours, subGeometry, fullGeometry, makeClosest, samplePoints, area } from './lib.mjs';
import { alignBones, applyS, composeS, toMatrix4, missing, clusters, extentM, fitPatella, thin, centroidOf, trimmedICP, score } from './align.mjs';
import { LABELS, L, neighbourFn, autoLabels, fromText, counts, pieces } from '../../js/partlabels.js';
import { rotDiffDeg } from '../../js/regmath.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OPEN = path.join(ROOT, 'models/knee_open.glb');
const KNEE = path.join(ROOT, 'models/knee.glb');
// options (for tests): --labels <file>  --out <folder>
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? path.resolve(process.argv[i + 1]) : null; };
const LABELS_JSON = arg('--labels') || path.join(ROOT, 'models/knee_open_labels.json');
const KNEE_LABELS_JSON = arg('--knee-labels') || path.join(ROOT, 'models/knee_labels.json');
const OUT = arg('--out') || path.join(ROOT, 'models/parts');
const PATELLA_OK = { rmsMM: 2, overlap: 0.6 };
// simple colours for now (realism is session 5b)
const COLOURS = { femur: '#e8dcc4', tibia: '#e8dcc4', fibula: '#e8dcc4', patella: '#e8dcc4',
  medial_meniscus: '#f2efe6', lateral_meniscus: '#f2efe6', rubber: '#f2efe6', acl: '#f1c9c4', pcl: '#f1c9c4',
  patellar_tendon: '#efe6d4', mcl: '#ece2d0', lcl: '#ece2d0', capsule: '#e3a49a', fat_pad: '#f0cf6a' };
// the parts made from the user's labels (in this order)
const USER_PARTS = ['femur', 'tibia', 'fibula', 'patella', 'medial_meniscus', 'lateral_meniscus', 'acl', 'pcl',
  'patellar_tendon', 'mcl', 'lcl', 'capsule', 'fat_pad'];
const f1 = x => x.toFixed(1), f2 = x => x.toFixed(2);
const mat = S => new THREE.Matrix4().fromArray(toMatrix4(S));
const log = (...a) => console.log(...a);

/** Write one part as .glb with the scan's photo texture (the app shows it in the Photo view, else a plain colour). */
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

const labelFits = {};   // per part: how it was fitted onto the user's knee.glb label

/** Triangles of geometry g whose centre is within maxM of a surface (closest). */
function keepNear(g, closest, maxM) {
  const pos = g.attributes.position, ix = g.index.array, keep = [];
  for (let t = 0; t < ix.length; t += 3) {
    const c = [0, 1, 2].map(k => (pos.array[3 * ix[t] + k] + pos.array[3 * ix[t + 1] + k] + pos.array[3 * ix[t + 2] + k]) / 3);
    if (closest(c).d <= maxM) keep.push(ix[t], ix[t + 1], ix[t + 2]);
  }
  g.setIndex(keep);
  return g;
}

/**
 * The patellar tendon onto the user's Patellar tendon label on knee.glb (patella in place = anatomical position):
 * 1. keep the part of the (already bent) tendon within 15 mm of the label, 2. rigid trimmed ICP onto it (front matches,
 * back trimmed), 3. a smooth local nudge from the points that lie on the label (within 2.5 mm), shared by nearby points
 * (10 mm), so the tendon keeps its thickness, 4. keep what lies within 8 mm of the label.
 */
function fitToLabel(key, geo, target) {
  const n0 = geo.index.count / 3;
  keepNear(geo, target, 0.015);
  const P = samplePoints(geo, 3000, 12);
  const r = trimmedICP(P, target, { s: 1, R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }, { iters: 60, keep: 0.6 });
  const pos = geo.attributes.position.array, nV = pos.length / 3;
  for (let i = 0; i < nV; i++) { const q = applyS(r.S, [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]); pos.set(q, 3 * i); }
  const anchors = [];
  for (let i = 0; i < nV; i++) {
    const p = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], c = target(p);
    if (c.d < 0.0025) anchors.push({ p, o: [c.p[0] - p[0], c.p[1] - p[1], c.p[2] - p[2]] });
  }
  const moved = new Float32Array(pos);
  for (let i = 0; i < nV; i++) {
    const p = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], o = [0, 0, 0];
    let W = 0;
    for (const a of anchors) {
      const d = Math.hypot(a.p[0] - p[0], a.p[1] - p[1], a.p[2] - p[2]);
      if (d > 0.01) continue;
      const w = 1 / (d + 0.001) ** 2;
      o[0] += w * a.o[0]; o[1] += w * a.o[1]; o[2] += w * a.o[2]; W += w;
    }
    if (W) moved.set([p[0] + o[0] / W, p[1] + o[1] / W, p[2] + o[2] / W], 3 * i);
  }
  pos.set(moved);
  geo.attributes.position.needsUpdate = true;
  keepNear(geo, target, 0.008);
  const after = score(samplePoints(geo, 2000, 13), target, { s: 1, R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }, 0.6);
  labelFits[key] = { method: `your ${LABELS[L[key]].name} label on knee.glb`, rigidFitMM: +f2(r.rmsMM), afterMM: +f2(after.rmsMM),
    trianglesKept: geo.index.count / 3, trianglesFrom: n0 };
  log(`${LABELS[L[key]].name} -> your label on knee.glb: rigid fit ${f2(r.rmsMM)} mm, after the local nudge ${f2(after.rmsMM)} mm ` +
    `(best 60 %); kept ${geo.index.count / 3} of ${n0} triangles`);
  return geo;
}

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
  // stray bits: a patella / meniscus / ligament is one piece; separate bits that are small (< 20 % of the main piece,
  // under 15 mm across) AND more than 5 mm from the main piece -> Ignore. Close or long bits are kept (real part).
  if (source === 'user') {
    for (const k of ['patella', 'medial_meniscus', 'lateral_meniscus', 'acl', 'pcl', 'patellar_tendon', 'mcl', 'lcl']) {
      const ps = pieces(labels, nbrOpen, L[k]);
      if (!ps.length) continue;
      const mainMask = new Uint8Array(open.nTri);
      for (const t of ps[0]) mainMask[t] = 1;
      const nearMain = makeClosest(subGeometry(open, mainMask, new Set([1])));
      const far = p => {
        let best = Infinity;
        for (const t of p) for (let q = 0; q < 3; q++) { const i = open.idx[3 * t + q]; best = Math.min(best, nearMain([open.pos[3 * i], open.pos[3 * i + 1], open.pos[3 * i + 2]]).d); }
        return best > 0.005;
      };
      const small = p => p.length < 30 || extentM(samplePoints(subGeometry(open, Uint8Array.from({ length: open.nTri }, (_, t) => (p.includes(t) ? 1 : 0)), new Set([1])), 200, 1)) < 0.015;
      const stray = ps.slice(1).filter(p => p.length < 0.2 * ps[0].length && far(p) && small(p));
      for (const p of stray) for (const t of p) labels[t] = L.ignore;
      const n = stray.reduce((x, p) => x + p.length, 0);
      if (n) log(`  ${LABELS[L[k]].name}: left out ${stray.length} small separate bit(s), ${n} triangles (main piece ${ps[0].length})`);
    }
  }
  const c = counts(labels);
  log(`Labels (${source}): ` + LABELS.map((l, i) => `${l.name} ${c[i]}`).filter(s => !/ 0$/.test(s)).join(', '));
  if (!c[L.femur] || !c[L.tibia]) throw new Error('Femur and tibia must both be labelled.');

  // labels on knee.glb (optional): anatomical targets
  let kLab = null;
  if (fs.existsSync(KNEE_LABELS_JSON)) {
    const d = JSON.parse(fs.readFileSync(KNEE_LABELS_JSON, 'utf8'));
    kLab = d.triangles === knee.nTri ? fromText(d.labels, knee.nTri) : null;
    if (!kLab) throw new Error(`${path.basename(KNEE_LABELS_JSON)} does not match knee.glb (${d.triangles} vs ${knee.nTri} triangles)`);
  }
  const kc = kLab ? counts(kLab) : LABELS.map(() => 0);
  if (kLab) log('knee.glb labels: ' + LABELS.map((l, i) => `${l.name} ${kc[i]}`).filter(s => !/ 0$/.test(s) && !/^Ignore|\?/.test(s)).join(', '));

  // ---------- 2. align femur and tibia (separately, one size factor) ----------
  const kneeGeo = fullGeometry(knee), kneeClosest = makeClosest(kneeGeo);
  // targets: the user's Femur / Tibia (+ Fibula) labels on knee.glb if given, else knee.glb's two biggest pale (bone)
  // pieces. Only pale (bone-coloured) triangles are used on both sides, so rubber lying on a bone does not pull the fit.
  const kneePale = autoLabels(triangleColours(knee), neighbourFn(knee.pos, knee.idx), { bones: true });
  const useK = kc[L.femur] > 500 && kc[L.tibia] > 500;
  const withFib = useK && kc[L.fibula] > 50 && c[L.fibula] > 50;      // fibula on both scans: fit it with the tibia
  const kFitLab = useK ? kLab.map((x, t) => (kneePale[t] === L.bone_q || kneePale[t] === L.femur || kneePale[t] === L.tibia
    ? (x === L.fibula && withFib ? L.tibia : x) : L.ignore)) : kneePale;
  const kFem = subGeometry(knee, kFitLab, new Set([L.femur])), kTib = subGeometry(knee, kFitLab, new Set([L.tibia]));
  log(`Fit targets on knee.glb: ${useK ? `your labels (femur, tibia${withFib ? ' + fibula' : ''})` : 'the two biggest pale pieces (automatic)'}`);
  const femGeo = subGeometry(open, labels, new Set([L.femur])), tibGeo = subGeometry(open, labels, new Set([L.tibia]));
  const pale = autoLabels(triangleColours(open), nbrOpen);
  const tibIds = withFib ? [L.tibia, L.fibula] : [L.tibia];
  const fitLab = labels.map((x, t) => (pale[t] === L.bone_q && (x === L.femur || tibIds.includes(x)) ? (x === L.femur ? L.femur : L.tibia) : L.ignore));
  const femFit = source === 'user' ? subGeometry(open, fitLab, new Set([L.femur])) : femGeo;
  const tibFit = source === 'user' ? subGeometry(open, fitLab, new Set([L.tibia])) : tibGeo;
  log(`Align (bone-coloured areas only): open femur ${f1(area(femFit) * 1e4)} cm² -> knee.glb femur ${f1(area(kFem) * 1e4)} cm²; ` +
    `open tibia ${f1(area(tibFit) * 1e4)} cm² -> knee.glb tibia ${f1(area(kTib) * 1e4)} cm²`);
  const t0 = Date.now();
  const A = alignBones({ P: samplePoints(femFit, 6000, 3), Ptgt: samplePoints(kFem, 6000, 4), closest: makeClosest(kFem) },
                       { P: samplePoints(tibFit, 6000, 5), Ptgt: samplePoints(kTib, 6000, 6), closest: makeClosest(kTib) });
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
  const align = { method: 'femur and tibia separately, shared size', targets: useK ? (withFib ? 'user labels + fibula' : 'user labels') : 'automatic', scale: +A.s.toFixed(4), scaleFound: +A.found.toFixed(4),
    femur: fitJSON(A.fem), tibia: fitJSON(A.tib), kneeMovedDeg: +f1(relDeg), kneeMovedMM: +f1(relMM) };

  // soft parts: menisci sit on the tibia; the other soft parts bend between the bones they join:
  // each point follows the bones' moves, weighted by 1 / its distance to each bone (nearer bone = more say).
  // Spat = the patella's move (aligned with the femur, then put back in place in step 3).
  let Spat = Sf;
  const patSrc = c[L.patella] ? subGeometry(open, labels, new Set([L.patella])) : null;
  const bones = { f: { near: makeClosest(femGeo), S: () => Sf }, t: { near: makeClosest(tibGeo), S: () => St },
    p: { near: patSrc && makeClosest(patSrc), S: () => Spat } };
  // Distance from each point of a soft part to each bone is measured ALONG the part (Dijkstra over its surface,
  // starting where it touches the bone, < 3 mm), so e.g. the band beyond the patella follows the patella even if it
  // happens to lie near the tibia in the scan. Weight = 1 / distance² (nearer attachment = much more say).
  const key = (x, y, z) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
  const weightsOf = (id, keys) => {
    const wid = new Map(), P = [], adj = [];
    const W = i => { const k = key(open.pos[3 * i], open.pos[3 * i + 1], open.pos[3 * i + 2]);
      if (!wid.has(k)) { wid.set(k, P.length); P.push([open.pos[3 * i], open.pos[3 * i + 1], open.pos[3 * i + 2]]); adj.push([]); } return wid.get(k); };
    for (let t = 0; t < open.nTri; t++) {
      if (labels[t] !== id) continue;
      const v = [0, 1, 2].map(q => W(open.idx[3 * t + q]));
      for (let q = 0; q < 3; q++) {
        const a = v[q], b = v[(q + 1) % 3], d = Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1], P[a][2] - P[b][2]);
        adj[a].push([b, d]); adj[b].push([a, d]);
      }
    }
    const dist = {};
    for (const k of keys) {
      if (!bones[k].near) continue;
      const toBone = P.map(p => bones[k].near(p).d), D = new Float64Array(P.length).fill(Infinity);
      let seeds = 0;
      toBone.forEach((d, i) => { if (d < 0.003) { D[i] = d; seeds++; } });
      if (!seeds) { const m = toBone.indexOf(Math.min(...toBone)); D[m] = toBone[m]; }   // no contact: nearest point
      const done = new Uint8Array(P.length);
      for (;;) {                                  // simple Dijkstra (parts have a few thousand points)
        let u = -1, best = Infinity;
        for (let i = 0; i < P.length; i++) if (!done[i] && D[i] < best) { best = D[i]; u = i; }
        if (u < 0) break;
        done[u] = 1;
        for (const [w, d] of adj[u]) if (D[u] + d < D[w]) D[w] = D[u] + d;
      }
      P.forEach((p, i) => { if (D[i] === Infinity) D[i] = toBone[i] + 0.05; });   // a loose bit: straight line, less say
      dist[k] = D;
    }
    return { wid, dist };
  };
  const blendOf = (key2, keys) => {
    let g = null;
    return v => {
      if (!g) g = weightsOf(L[key2], keys);
      const i = g.wid.get(key(v.x, v.y, v.z)), p = v.toArray(), out = [0, 0, 0];
      let W = 0;
      for (const k of Object.keys(g.dist)) {
        const d = i === undefined ? bones[k].near(p).d : g.dist[k][i];
        const w = 1 / (d + 1e-4) ** 2, q = applyS(bones[k].S(), p);
        out[0] += w * q[0]; out[1] += w * q[1]; out[2] += w * q[2]; W += w;
      }
      v.set(out[0] / W, out[1] / W, out[2] / W);
    };
  };
  const ft = k => blendOf(k, ['f', 't']);
  const moves = { femur: mat(Sf), tibia: mat(St), fibula: mat(St), patella: mat(Sf), medial_meniscus: mat(St), lateral_meniscus: mat(St),
    acl: ft('acl'), pcl: ft('pcl'), mcl: ft('mcl'), lcl: ft('lcl'), rubber: blendOf('rubber_q', ['f', 't']),
    patellar_tendon: blendOf('patellar_tendon', ['p', 't']), capsule: blendOf('capsule', ['f', 't', 'p']),
    fat_pad: blendOf('fat_pad', ['f', 't', 'p']) };

  // ---------- 3. patella ----------
  let patella = { done: false, note: source === 'auto' ? 'no patella label yet (automatic labels)' : 'no patella label' };
  if (c[L.patella] && kc[L.patella] > 100) {
    // the user labelled the patella on knee.glb too: fit the patella part straight onto that area
    const patGeo = subGeometry(open, labels, new Set([L.patella]), moves.patella);
    const patPts = samplePoints(patGeo, 4000, 8), patClosest = makeClosest(patGeo);
    const femurNow = makeClosest(subGeometry(open, labels, new Set([L.femur]), moves.femur));
    const target = samplePoints(subGeometry(knee, kLab, new Set([L.patella])), 3000, 9);
    const back = M => {
      const d = thin(patPts, 400).map(p => applyS(M, p)).filter(q => kneeClosest(q).d > 0.002).map(q => femurNow(q).d * 1000).sort((x, y) => x - y);
      return d.length ? d[Math.floor(d.length / 2)] : 0;
    };
    const r = fitPatella(target, patPts, patClosest, { backGap: back });
    const ok = r.rmsMM <= PATELLA_OK.rmsMM && r.overlap >= PATELLA_OK.overlap;
    patella = { done: ok, method: 'your Patella label on knee.glb', rmsMM: +f2(r.rmsMM), p90MM: +f2(r.p90MM),
      within2mmPct: Math.round(r.overlap * 100), backGapMM: +f1(r.backGapMM),
      note: ok ? 'placed on your knee.glb label' : 'fit to your label not good enough: check the labels or use the MR sliders' };
    Spat = composeS(r.M, Sf);
    moves.patella = mat(Spat);
    log(`Patella -> your Patella label on knee.glb (${kc[L.patella]} triangles): RMS ${f2(r.rmsMM)} mm, within 2 mm ` +
      `${Math.round(r.overlap * 100)} %, back to femur ${f1(r.backGapMM)} mm -> ${ok ? 'OK' : 'NOT GOOD ENOUGH'}`);
  } else if (c[L.patella]) {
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
  // a part comes from the inside scan (moved into place); a soft part labelled ONLY on knee.glb (e.g. fat pad)
  // comes straight from knee.glb (already in place, with knee.glb's photo)
  const groups = (source === 'user' ? USER_PARTS : ['femur', 'tibia', 'rubber'])
    .map(k => ({ key: k, id: k === 'rubber' ? L.rubber_q : L[k] }))
    .map(g => ({ ...g, from: c[g.id] > 0 ? 'open' : kc[g.id] > 50 && !['femur', 'tibia'].includes(g.key) ? 'knee' : null }))
    .filter(g => g.from);
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.endsWith('.glb')) fs.unlinkSync(path.join(OUT, f));
  const jpeg = open.prim.getMaterial().getBaseColorTexture().getImage();
  const kneeJpeg = knee.prim.getMaterial().getBaseColorTexture().getImage();
  const OUTER = ['patellar_tendon', 'mcl', 'lcl'];   // outside structures: knee.glb shows where they really lie
  const parts = [];
  for (const g of groups) {
    let geo = g.from === 'knee' ? subGeometry(knee, kLab, new Set([g.id])) : subGeometry(open, labels, new Set([g.id]), moves[g.key]);
    if (g.from === 'knee') log(`${LABELS[g.id].name}: taken straight from your knee.glb label (${geo.index.count / 3} triangles)`);
    else if (OUTER.includes(g.key) && kc[g.id] > 100) {
      geo = fitToLabel(g.key, geo, makeClosest(subGeometry(knee, kLab, new Set([g.id]))));
    } else if (g.key === 'patellar_tendon') {
      // the tendon is an outside structure, so knee.glb shows where it lies: bits of the band that end up more than
      // 8 mm from knee.glb's surface (e.g. a loop that hung loose while the patella was pushed aside) are left out
      const pos = geo.attributes.position, ix = geo.index.array, keep = [];
      for (let t = 0; t < ix.length; t += 3) {
        const c = [0, 1, 2].map(a => (pos.getX(ix[t]) + pos.getX(ix[t + 1]) + pos.getX(ix[t + 2])) / 3 * (a === 0) +
          (pos.getY(ix[t]) + pos.getY(ix[t + 1]) + pos.getY(ix[t + 2])) / 3 * (a === 1) + (pos.getZ(ix[t]) + pos.getZ(ix[t + 1]) + pos.getZ(ix[t + 2])) / 3 * (a === 2));
        if (kneeClosest(c).d <= 0.008) keep.push(ix[t], ix[t + 1], ix[t + 2]);
      }
      log(`Patellar tendon: left out ${(ix.length - keep.length) / 3} of ${ix.length / 3} triangles that lie > 8 mm from knee.glb's surface`);
      geo.setIndex(keep);
    }
    const bone = ['femur', 'tibia', 'fibula', 'patella'].includes(g.key), file = `${g.key}.glb`;
    // every part keeps its scan's photo (Photo view); "photo" says which scan's picture it uses
    await writePart(path.join(OUT, file), geo, g.key, COLOURS[g.key], g.from === 'knee' ? kneeJpeg : jpeg);
    parts.push({ key: g.key, name: g.key === 'rubber' ? 'Rubber (auto)' : LABELS[g.id].name + (source === 'auto' ? ' (auto)' : ''),
      file, triangles: geo.index.count / 3, color: COLOURS[g.key], bone, photo: g.from });
  }
  const manifest = { version: 1, date: new Date().toISOString().slice(0, 10), labels: source, kneeLabels: kLab ? 'user' : 'none',
    frame: 'knee.glb scan frame (metres)', align, patella, labelFits, parts };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  log(`Wrote ${parts.length} parts to ${path.relative(ROOT, OUT) || OUT}/: ${parts.map(p => `${p.file} (${p.triangles})`).join(', ')}`);
}

main().catch(e => { console.error('ERROR: ' + e.message); process.exit(1); });

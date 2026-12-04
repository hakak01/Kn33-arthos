// DISEASE PLAN phase 1: torn menisci for the Disease tab (js/disease.js). Dev tool, run in the container (never by the app).
// Prints numbers only.   cd tools/parts && node tears.mjs [ids…]      (after atlas.mjs; ~1 min per tear)
// Each tear in js/tearmath.js TEAR_GEOS is a thin slit cut into one atlas meniscus (models/atlas/atlas.glb, as built):
//   field = max(meniscus, −slit)   (meniscus = exact signed distance to the atlas meniscus mesh, slit = tearmath cutDist)
// sampled on a 0.25 mm grid (exact inside the meniscus and within 1 mm of it, so the slit is never missed), cut out with
// surface nets, smoothed a little (Taubin), lightened (meshoptimizer). The app swaps it in for the intact meniscus mesh
// (same frame, same material, same trace warp). Horizontal tears: the slit height table (tearmath makeHcTable) is made
// here and stored in tears.json for the app.
// Output: models/atlas/tears/<id>.glb (Draco) + tears.json (files, triangles, cut sizes in mm, quality checks).
// Checks printed per tear: deviation from the intact atlas meniscus away from the cut (median / 95 % / max, mm), slit open
// (% of points in the middle of the cut that lie outside the new mesh = in the gap), triangles lying over the gap inside
// the meniscus and long enough to span it (the cut covered: should be 0), torn-piece vertices. Same licence as the atlas (built on it): CC BY-SA 3.0.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Document, NodeIO } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { MeshoptSimplifier } from 'meshoptimizer';
import { makeDistance } from './sdfbuild.mjs';
import { surfaceNets, cleanMesh, taubin, signedVolume } from './isosurf.mjs';
import { TEAR_GEOS, TEAR_CASES, cutDist, makeHcTable, Tear, flapTri } from '../../js/tearmath.js';
import { profileSampler, toPolar, fromPolar } from '../../js/menwarp.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ATLAS = path.join(ROOT, 'models/atlas'), OUT = process.env.TEARS_OUT ? path.resolve(process.env.TEARS_OUT) : path.join(ATLAS, 'tears');
const log = (...a) => console.log(...a), t0 = Date.now(), r1 = x => +x.toFixed(1), r2 = x => +x.toFixed(2);
const CELL = 0.00025, BAND = 0.001, FAR = 0.005, TRIS = +(process.env.TEARS_TRIS || 16000), D2R = Math.PI / 180;
const only = process.argv.slice(2).filter(a => !a.startsWith('-'));

// ---------- the atlas menisci (scan frame, metres) ----------
const io = new NodeIO().registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule(), 'draco3d.decoder': await draco3d.createDecoderModule() });
const man = JSON.parse(fs.readFileSync(path.join(ATLAS, 'manifest.json'), 'utf8'));
const A = {};
for (const node of (await io.read(path.join(ATLAS, man.file))).getRoot().listNodes()) {
  const prim = node.getMesh() && node.getMesh().listPrimitives()[0];
  if (prim && node.getName().endsWith('meniscus')) A[node.getName()] = { V: Float64Array.from(prim.getAttribute('POSITION').getArray()), T: Uint32Array.from(prim.getIndices().getArray()) };
}
/** Signed distance (m) to a closed mesh; farther than FAR = outside (a meniscus is never thicker than 2 × FAR). */
function signedField(V, T) {
  const f = makeDistance(Float32Array.from(V), T);
  return p => { const u = f.unsigned(p[0], p[1], p[2], FAR); return u === null ? FAR : f.sign(p[0], p[1], p[2], u) * u; };
}
const FIELD = {}, BOX = {};
for (const k of Object.keys(A)) {
  FIELD[k] = signedField(A[k].V, A[k].T);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], V = A[k].V;
  for (let i = 0; i < V.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], V[i + a]); hi[a] = Math.max(hi[a], V[i + a]); }
  BOX[k] = { min: lo.map(x => x - 0.0015), max: hi.map(x => x + 0.0015) };
}
log(`atlas menisci: ${Object.keys(A).map(k => `${k} ${A[k].T.length / 3} triangles`).join(', ')}`);

/** Grid of f: a coarse field-only pass (2 cells), then exact f wherever the meniscus is within BAND (inside included). */
function sample(field, f, box) {
  const o = box.min, n = [0, 1, 2].map(a => Math.ceil((box.max[a] - o[a]) / CELL) + 1);
  const m = n.map(k => Math.ceil((k - 1) / 2) + 1), C = new Float32Array(m[0] * m[1] * m[2]);
  for (let k = 0; k < m[2]; k++) for (let j = 0; j < m[1]; j++) for (let i = 0; i < m[0]; i++)
    C[(k * m[1] + j) * m[0] + i] = field([o[0] + 2 * i * CELL, o[1] + 2 * j * CELL, o[2] + 2 * k * CELL]);
  const G = new Float32Array(n[0] * n[1] * n[2]);
  let exact = 0;
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    const u = [i / 2, j / 2, k / 2], c0 = u.map((x, a) => Math.min(Math.floor(x), m[a] - 2)), t = u.map((x, a) => x - c0[a]);
    let s = 0, lo = Infinity;
    for (let c = 0; c < 8; c++) {
      const di = c & 1, dj = (c >> 1) & 1, dk = c >> 2, v = C[((c0[2] + dk) * m[1] + c0[1] + dj) * m[0] + c0[0] + di];
      s += v * (di ? t[0] : 1 - t[0]) * (dj ? t[1] : 1 - t[1]) * (dk ? t[2] : 1 - t[2]);
      lo = Math.min(lo, v);
    }
    const near = s < BAND || lo < BAND;
    G[(k * n[1] + j) * n[0] + i] = near ? f([o[0] + i * CELL, o[1] + j * CELL, o[2] + k * CELL]) : s;
    if (near) exact++;
  }
  return { o, n, cell: CELL, G, exact };
}

await MeshoptSimplifier.ready;
fs.mkdirSync(OUT, { recursive: true });
const jsonPath = path.join(OUT, 'tears.json');
const out = fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, 'utf8')) : { geos: {} };
const notch = man.menisci.medial_meniscus.frame.c.map((x, i) => (x + man.menisci.lateral_meniscus.frame.c[i]) / 2);

for (const [id, G0] of Object.entries(TEAR_GEOS)) {
  if (only.length && !only.includes(id)) continue;
  const t1 = Date.now(), G = { ...G0 }, key = G.key, F = man.menisci[key].frame, P = man.menisci[key].profile, prof = profileSampler(P);
  const field = FIELD[key];
  if (G.cut === 'horiz') G.hc = makeHcTable(G, F, prof, field);
  const f = p => Math.max(field(p), -cutDist(G, F, prof, p));
  // ---- cut out, smooth, lighten ----
  const grid = sample(field, f, BOX[key]);
  const nets = surfaceNets(grid);
  for (let t = 0; t < nets.T.length; t += 3) { const x = nets.T[t + 1]; nets.T[t + 1] = nets.T[t + 2]; nets.T[t + 2] = x; }   // nets face the negative side (inside): turn them outward
  let mesh = cleanMesh(nets.V, nets.T, () => true, 20);
  taubin(mesh.V, mesh.T, 3);
  const nRaw = mesh.T.length / 3;
  // lighten, but keep the cut sharp: vertices within 0.4 mm of the slit are locked (else the lips of the slit get joined by
  // long thin triangles), and the torn-piece weights are kept as attributes (their edge stays where it is)
  const tear = new Tear({ caseDef: TEAR_CASES.find(c => c.geo === id), geo: G, frame: F, profile: P, field, notch });
  {
    const n = mesh.V.length / 3, nf = tear.frags.length, lock = new Uint8Array(n), att = new Float32Array(n * nf);
    for (let i = 0; i < n; i++) {
      const p = [mesh.V[3 * i], mesh.V[3 * i + 1], mesh.V[3 * i + 2]];
      lock[i] = cutDist(G, F, prof, p) < 0.0004 ? 1 : 0;
      tear.weights(p).forEach((w, k) => { att[i * nf + k] = w; });
    }
    MeshoptSimplifier.useExperimentalFeatures = true;
    const I = TRIS * 3 >= mesh.T.length ? mesh.T
      : MeshoptSimplifier.simplifyWithAttributes(mesh.T, Float32Array.from(mesh.V), 3, att, nf, new Array(nf).fill(0.5), lock, TRIS * 3, 0.0015, [])[0];
    mesh = cleanMesh(mesh.V, I, () => true, 0);
  }
  const V = mesh.V, T = mesh.T, nV = V.length / 3;
  // ---- checks ----
  const newDist = makeDistance(Float32Array.from(V), T);
  const devs = [];                                          // atlas surface away from the cut -> new surface
  for (let i = 0; i < A[key].V.length; i += 3) {
    const p = [A[key].V[i], A[key].V[i + 1], A[key].V[i + 2]];
    if (cutDist(G, F, prof, p) > 0.0015) devs.push(newDist.unsigned(p[0], p[1], p[2], 0.01) ?? 0.01);
  }
  devs.sort((a, b) => a - b);
  const pc = q => devs[Math.min(devs.length - 1, Math.floor(q * devs.length))] * 1000;
  // slit open: points on the middle surface of the cut, well inside the meniscus, must be outside the new mesh
  let mid = 0, open = 0;
  const B = BOX[key];
  for (let k = 0; k < 400000; k++) {
    const p = [0, 1, 2].map(a => B.min[a] + Math.random() * (B.max[a] - B.min[a]));
    if (cutDist(G, F, prof, p) > -G.gapMM * 0.0003 || field(p) > -0.0004) continue;   // only the middle 40 % of the gap
    mid++;
    const u = newDist.unsigned(p[0], p[1], p[2], 0.01);
    if (u !== null && newDist.sign(p[0], p[1], p[2], u) > 0) open++;
  }
  // torn-piece vertices; triangles joining a moving vertex to a still one across the cut
  const W = [];
  for (let i = 0; i < nV; i++) W.push([...tear.weights([V[3 * i], V[3 * i + 1], V[3 * i + 2]])]);
  // torn-piece vertices; triangles lying over the gap (centre inside the slit: the lips joined = the cut covered)
  let moving = 0, bridges = 0;
  for (const w of W) if (Math.max(0, ...w) > 0.5) moving++;
  for (let t = 0; t < T.length; t += 3) {
    const c = [0, 1, 2].map(a => (V[3 * T[t] + a] + V[3 * T[t + 1] + a] + V[3 * T[t + 2] + a]) / 3);
    const edge = Math.max(...[0, 1, 2].map(k => Math.hypot(...[0, 1, 2].map(a => V[3 * T[t + k] + a] - V[3 * T[t + (k + 1) % 3] + a]))));
    if (edge > 1.2 * G.gapMM * 0.001 && cutDist(G, F, prof, c) < -0.3 * G.gapMM * 0.001 && field(c) < -0.0002) {   // long enough to span the gap
      bridges++;
      if (process.env.TEARS_DEBUG && bridges < 12) { const q = toPolar(F, c), pq = prof(q[0]);
        log(`  over the gap: θ ${(q[0] / D2R).toFixed(1)}° s ${((q[1] - pq.rin) / (pq.rout - pq.rin)).toFixed(2)} h ${(q[2] * 1000).toFixed(2)} mm, cut ${(cutDist(G, F, prof, c) * 1000).toFixed(2)}, field ${(field(c) * 1000).toFixed(2)}, edge ${(Math.max(...[0, 1, 2].map(k => Math.hypot(...[0, 1, 2].map(a => V[3 * T[t + k] + a] - V[3 * T[t + (k + 1) % 3] + a])))) * 1000).toFixed(2)} mm`); }
    }
  }
  // cut size in mm (along the meniscus, from the rim, depth)
  const size = {};
  const mmArc = (th1, th2, s) => { let L = 0, prev = null; for (let i = 0; i <= 40; i++) { const th = (th1 + (th2 - th1) * i / 40) * D2R, q = prof(th), x = fromPolar(F, [th, q.rin + s * (q.rout - q.rin), 0]); if (prev) L += Math.hypot(x[0] - prev[0], x[1] - prev[1], x[2] - prev[2]); prev = x; } return L * 1000; };
  if (G.cut === 'long' || G.cut === 'horiz') {
    const q = prof((G.th[0] + G.th[1]) / 2 * D2R);
    size.lengthMM = r1(mmArc(G.th[0], G.th[1], G.s));
    if (G.cut === 'long') { size.fromRimMM = r1((1 - G.s) * (q.rout - q.rin) * 1000); size.innerWidthMM = r1(G.s * (q.rout - q.rin) * 1000); }
    else size.depthMM = r1(G.s * (q.rout - q.rin) * 1000);
  } else if (G.cut === 'radial') {
    const q = prof(G.th0 * D2R);
    size.depthMM = r1(Math.min(1, G.s) * (q.rout - q.rin) * 1000); size.widthMM = r1((q.rout - q.rin) * 1000); size.complete = G.s > 1;
  } else {
    const L = flapTri(G, prof), q = prof(G.th0 * D2R);
    size.cutMM = G.lenMM; size.baseMM = r1(L.depth * 1000); size.alongEdgeMM = r1(Math.hypot(L.A[0] - L.Ce[0], L.A[1] - L.Ce[1]) * 1000);
    size.widthHereMM = r1((q.rout - q.rin) * 1000);
  }
  // ---- write ----
  const doc = new Document(), buf = doc.createBuffer(), scene = doc.createScene(id);
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(Float32Array.from(V)).setBuffer(buf))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from(T)).setBuffer(buf))
    .setMaterial(doc.createMaterial(id).setBaseColorFactor([0.91, 0.89, 0.84, 1]).setRoughnessFactor(0.35).setMetallicFactor(0));
  scene.addChild(doc.createNode(key).setMesh(doc.createMesh(id).addPrimitive(prim)));
  await doc.transform(draco({ method: 'edgebreaker', quantizePosition: 16, encodeSpeed: 5, decodeSpeed: 5 }));
  const file = `${id}.glb`;
  await io.write(path.join(OUT, file), doc);
  const bytes = fs.statSync(path.join(OUT, file)).size;
  const stats = { rawTris: nRaw, pieces: mesh.pieces, volumeCM3: r2(signedVolume(V, T) * 1e6), exactSamples: grid.exact, openFaces: nets.open,
    devMedMM: r2(pc(0.5)), dev95MM: r2(pc(0.95)), devMaxMM: r2(pc(1)), slitOpenPct: mid ? r1(100 * open / mid) : null, slitSamples: mid,
    movingVerts: moving, bridgeTris: bridges };
  out.geos[id] = { key, file, triangles: T.length / 3, bytes, cut: G.cut, size, ...(G.hc ? { hc: G.hc } : {}), stats };
  log(`${id}: ${T.length / 3} triangles (${nRaw} before lightening), ${mesh.pieces} piece(s), ${(bytes / 1024).toFixed(0)} KB · ` +
    `${Object.entries(size).map(([k, v]) => `${k} ${v}`).join(', ')} · away from the cut: median ${stats.devMedMM} / 95 % ${stats.dev95MM} / max ${stats.devMaxMM} mm · ` +
    `slit open ${stats.slitOpenPct} % of ${mid} · torn-piece vertices ${moving} · bridges ${bridges} · open box faces ${nets.open} · ${((Date.now() - t1) / 1000).toFixed(0)} s`);
}
Object.assign(out, { version: 1, date: new Date().toISOString().slice(0, 10), source: 'atlas menisci (models/atlas/atlas.glb) with tears cut by tools/parts/tears.mjs; CC BY-SA 3.0 (see CREDITS.md)',
  cellMM: CELL * 1000, geos: Object.fromEntries(Object.keys(TEAR_GEOS).filter(k => out.geos[k]).map(k => [k, out.geos[k]])) });
fs.writeFileSync(jsonPath, JSON.stringify(out));
log(`wrote ${path.relative(ROOT, jsonPath)} · ${((Date.now() - t0) / 1000).toFixed(0)} s`);

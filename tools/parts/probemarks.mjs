// Probe phase 2 (dev tool): find the 3 probe check landmarks on the ATLAS knee (models/atlas/atlas.glb), scan frame.
// Prints only a few numbers (bounding boxes and the chosen points, mm). Run from tools/parts:
//   node probemarks.mjs bbox | find | notch [1|-1] | reach '[x,y,z]' ['[[dx,dy,dz],…]'] | surf '[x,z]'
// Chosen (js/probemath.js PROBE_MARKS): trochlear groove (find), medial condyle front-most point (find),
// lateral notch wall (notch 1). The lateral plateau centre (find) was dropped: too little room to reach it at 90°.
import { NodeIO } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import fs from 'fs';
import zlib from 'zlib';
import { parseSDF } from '../../js/sdf.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const io = new NodeIO().registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
const doc = await io.read(ROOT + 'models/atlas/atlas.glb');
const P = {};
for (const n of doc.getRoot().listNodes()) if (n.getMesh()) P[n.getName()] = n.getMesh().listPrimitives()[0].getAttribute('POSITION').getArray();
const mm = x => +(x * 1000).toFixed(1);
const bbox = a => { const lo = [1, 1, 1], hi = [-1, -1, -1]; for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], a[i + k]); hi[k] = Math.max(hi[k], a[i + k]); } return [lo.map(mm), hi.map(mm)]; };
const mode = process.argv[2] || 'bbox';
if (mode === 'bbox') for (const k of Object.keys(P)) console.log(k, JSON.stringify(bbox(P[k])));

// ---------- helpers ----------
const I = {};
for (const n of doc.getRoot().listNodes()) if (n.getMesh()) I[n.getName()] = n.getMesh().listPrimitives()[0].getIndices().getArray();
/** Area-weighted vertex normals of part k. */
function normals(k) {
  const V = P[k], T = I[k], N = new Float32Array(V.length);
  for (let t = 0; t < T.length; t += 3) {
    const [a, b, c] = [T[t] * 3, T[t + 1] * 3, T[t + 2] * 3];
    const e1 = [0, 1, 2].map(i => V[b + i] - V[a + i]), e2 = [0, 1, 2].map(i => V[c + i] - V[a + i]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const v of [a, b, c]) for (let i = 0; i < 3; i++) N[v + i] += n[i];
  }
  for (let i = 0; i < N.length; i += 3) { const L = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= L; N[i + 1] /= L; N[i + 2] /= L; }
  return N;
}
const pts = k => { const V = P[k], out = []; for (let i = 0; i < V.length; i += 3) out.push([V[i], V[i + 1], V[i + 2], i / 3]); return out; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const nearest = (p, list) => list.reduce((m, q) => Math.min(m, dist(p, q)), Infinity);
const sdfBuf = zlib.gunzipSync(fs.readFileSync(ROOT + 'models/atlas/joint_sdf.bin'));
const SDF = parseSDF(sdfBuf.buffer.slice(sdfBuf.byteOffset, sdfBuf.byteOffset + sdfBuf.length));
const hard = p => SDF.fields.bones.dist(...p);
const show = (name, p, n) => console.log(name, JSON.stringify(p.slice(0, 3).map(mm)), 'normal', JSON.stringify(n.map(x => +x.toFixed(2))),
  'sdf', mm(hard(p)), 'mm');

if (mode === 'find') {
  // 1. Trochlear groove: femoral cartilage cross-section at z0 (scan), top surface y(x); groove = lowest top between the facets
  const z0 = -6.4 / 1000, NF = normals('femoral_cartilage');
  const top = {};
  for (const p of pts('femoral_cartilage')) {
    if (Math.abs(p[2] - z0) > 0.0015 || NF[p[3] * 3 + 1] < 0.3) continue;   // up-facing, near the cut
    const b = Math.round(p[0] * 1000);
    if (!top[b] || p[1] > top[b][1]) top[b] = p;
  }
  const xs = Object.keys(top).map(Number).sort((a, b) => a - b);
  console.log('trochlea cut x', xs[0], '..', xs[xs.length - 1], 'mm; top y per 4 mm:', xs.filter((x, i) => i % 4 === 0).map(x => mm(top[x][1])).join(' '));
  // groove = minimum of the top in the middle 60 % of the width
  const mid = xs.slice(Math.floor(xs.length * 0.2), Math.ceil(xs.length * 0.8));
  const g = mid.reduce((b, x) => (top[x][1] < top[b][1] ? x : b), mid[0]);
  show('L1 trochlear groove', top[g], [0, 1, 2].map(i => NF[top[g][3] * 3 + i]));
  // 2. Medial femoral condyle: distal-most point (max z) of the medial condyle, x = centre of the medial distal face
  const face = pts('femoral_cartilage').filter(p => NF[p[3] * 3 + 2] > 0.7 && p[0] > 0.004 && p[1] < -0.02);
  const xc = face.reduce((s, p) => s + p[0], 0) / face.length;
  const band = face.filter(p => Math.abs(p[0] - xc) < 0.002);
  const m = band.reduce((b, p) => (p[2] > b[2] ? p : b), band[0]);
  console.log('medial distal face: x centre', mm(xc), 'mm,', face.length, 'vertices');
  show('L2 medial femoral condyle', m, [0, 1, 2].map(i => NF[m[3] * 3 + i]));
  // 3. Lateral tibial plateau: the most open up-facing spot (farthest from femur and lateral meniscus)
  const NT = normals('tibial_cartilage_l'), fem = [...pts('femoral_cartilage'), ...pts('femur')].filter((p, i) => i % 3 === 0);
  const men = pts('lateral_meniscus').filter((p, i) => i % 2 === 0);
  // inside the meniscus ring: within 6 mm (side to side) of the plateau centre, ≥ 3 mm from the meniscus
  // the up-facing spot nearest the plateau centre that is ≥ 8 mm from the femur (room for the hook) and ≥ 3 mm from the meniscus
  const all = pts('tibial_cartilage_l'), c = [0, 2].map(k => all.reduce((s, p) => s + p[k], 0) / all.length);
  let best = null;
  for (const p of all) {
    if (NT[p[3] * 3 + 1] < 0.9 || nearest(p, men) < 0.003 || nearest(p, fem) < +(process.argv[3] || 8) / 1000) continue;
    const s = -Math.hypot(p[0] - c[0], p[2] - c[1]);
    if (!best || s > best.s) best = { p, s };
  }
  console.log('lateral plateau centre x, z', c.map(mm).join(', '), 'mm; chosen', mm(-best.s), 'mm from it');
  console.log('lateral plateau: femur', mm(nearest(best.p, fem)), 'mm, meniscus', mm(nearest(best.p, men)), 'mm away');
  show('L3 lateral tibial plateau', best.p, [0, 1, 2].map(i => NT[best.p[3] * 3 + i]));
}

if (mode === 'reach') {
  // can a 3 mm probe reach each point from the front / above? fewest mm of clearance along the approach (first 40 mm)
  const L = { trochlea: [-1.1, -7.3, -6.9], mfc: [18.2, -33.2, 14.1], ltp: JSON.parse(process.argv[3] || '[-23.7,-53.8,14.4]') };
  const pat = p => (SDF.fields.patella ? SDF.fields.patella.dist(...p) : 1);
  for (const [k, q] of Object.entries(L)) {
    const p = q.map(x => x / 1000), out = [];
    for (const d of (process.argv[4] ? JSON.parse(process.argv[4]) : [[0, 0, 1], [0, 0.5, 1], [0, 1, 1], [0, 1, 0.5], [0, 1, 0], [0.4, 1, 0.5], [-0.4, 1, 0.5]])) {
      const n = Math.hypot(...d); let min = 1;
      for (let s = 0.003; s < 0.04; s += 0.0005) { const x = p.map((v, i) => v + s * d[i] / n); min = Math.min(min, hard(x), pat(x)); }
      out.push(`${d.join(',')}: ${mm(min)}`);
    }
    console.log(k, out.join(' | '));
  }
}

if (mode === 'surf') {
  // top of the bone surface (SDF zero, from above) at x, z (mm)
  const [x, z] = JSON.parse(process.argv[3]).map(v => v / 1000);
  let y = 0;
  for (; y > -0.09; y -= 0.0002) if (hard([x, y, z]) < 0) break;
  const p = [x, y, z], h = 0.0005, n = [0, 1, 2].map(i => { const a = [...p], b = [...p]; a[i] += h; b[i] -= h; return hard(a) - hard(b); });
  const L = Math.hypot(...n);
  show('surface', p, n.map(v => v / L));
}

if (mode === 'notch') {
  // a spot that faces SIDEWAYS (so the check also sees side-to-side tip errors): wall of the intercondylar notch,
  // reachable straight from the front (+z) or front-above. side = +1: lateral wall (faces medial, +x), -1: medial wall.
  const side = +(process.argv[3] || 1);
  const cand = [];
  for (const k of ['femur', 'femoral_cartilage']) {
    const N = normals(k);
    for (const p of pts(k)) {
      const n = [0, 1, 2].map(i => N[p[3] * 3 + i]);
      if (n[0] * side < 0.85 || Math.abs(p[0]) > 0.015 || p[2] < -0.005 || Math.abs(hard(p)) > 0.0003) continue;
      let clear = 1;
      for (const d of [[0, 0, 1], [0, 0.4, 1]]) {
        let m = 1; const L = Math.hypot(...d);
        for (let s = 0.003; s < 0.04; s += 0.0005) m = Math.min(m, hard(p.map((v, i) => (i < 3 ? v + s * d[i] / L : v))));
        clear = Math.max(clear === 1 ? -1 : clear, m);
      }
      cand.push({ p, n, clear });
    }
  }
  cand.sort((a, b) => b.clear - a.clear);
  console.log(cand.length, 'candidates');
  for (const c of cand.slice(0, 4)) { show(`notch wall (clear ${mm(c.clear)} mm)`, c.p, c.n); }
}

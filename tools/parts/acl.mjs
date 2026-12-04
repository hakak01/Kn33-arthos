// DISEASE PLAN phase 2: the ACL and PCL bands of the atlas as numbers, for the ACL cases (js/aclmath.js, js/acl.js).
// Dev tool, run in the container (never by the app). Prints numbers only.   cd tools/parts && node acl.mjs   (after atlas.mjs, ~2 s)
// Reads models/atlas/atlas.glb (the 'acl' + 'pcl' fibre bands made by atlas.mjs) and bone_sdf.bin (femur, tibia as built).
// Each band is fitted as a centreline with an ellipse cross-section: the band's points are cut into slices along its main
// axis; per slice the centre and the spread across the band (ellipse axes a, b; the points lie on the outline, so
// a = √(2 × variance)). t = 0 where the centreline leaves the TIBIA, t = 1 where it enters the FEMUR (the footprints;
// the band's end rings lie inside the bone). Rings are stored every 1/20 of the length (t = 0 … 1).
// Output: models/atlas/acl.json { up, ant, med, acl: band, pcl: band, checks }   band = { tib, fem, lengthMM, rings: [{ t, c,
// U (unit, across the band), a, b }], femN / tibN (bone normals at the footprints) }. Metres, knee.glb scan frame.
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { NodeIO } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { parseSDF } from '../../js/sdf.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ATLAS = path.join(ROOT, 'models/atlas'), OUT = process.env.ACL_OUT ? path.resolve(process.env.ACL_OUT) : ATLAS;
const log = (...a) => console.log(...a), r6 = a => a.map(x => +x.toFixed(6)), r2 = x => +x.toFixed(2);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => a.map((x, i) => x - b[i]);
const add = (a, b) => a.map((x, i) => x + b[i]), mul = (a, k) => a.map(x => x * k), len = a => Math.hypot(...a), unit = a => mul(a, 1 / len(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k);

const man = JSON.parse(fs.readFileSync(path.join(ATLAS, 'manifest.json'), 'utf8'));
const io = new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
const A = {};
for (const node of (await io.read(path.join(ATLAS, man.file))).getRoot().listNodes()) {
  const prim = node.getMesh() && node.getMesh().listPrimitives()[0];
  if (prim && ['acl', 'pcl'].includes(node.getName())) A[node.getName()] = { V: Float64Array.from(prim.getAttribute('POSITION').getArray()), T: Uint32Array.from(prim.getIndices().getArray()) };
}
const gz = fs.readFileSync(path.join(ATLAS, man.boneSdf.file)), raw = zlib.gunzipSync(gz);
const B = parseSDF(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)).fields;
const tibD = p => B.tibia.dist(p[0], p[1], p[2]), femD = p => B.femur.dist(p[0], p[1], p[2]);
const grad = (f, p, h = 0.0004) => unit([0, 1, 2].map(k => { const q = [...p], r = [...p]; q[k] += h; r[k] -= h; return f(q) - f(r); }));
const F = man.menisci.medial_meniscus.frame, up = F.u, ant = F.e1, med = F.e2;

/** Main axis (power iteration) and mean of a point list. */
function axisOf(V) {
  const n = V.length / 3, c = [0, 0, 0];
  for (let i = 0; i < V.length; i += 3) for (let k = 0; k < 3; k++) c[k] += V[i + k] / n;
  const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < V.length; i += 3) { const d = [V[i] - c[0], V[i + 1] - c[1], V[i + 2] - c[2]]; for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) C[3 * r + k] += d[r] * d[k]; }
  let x = unit([1, 0.7, 0.3]);
  for (let it = 0; it < 60; it++) x = unit([C[0] * x[0] + C[1] * x[1] + C[2] * x[2], C[3] * x[0] + C[4] * x[1] + C[5] * x[2], C[6] * x[0] + C[7] * x[1] + C[8] * x[2]]);
  return { c, ax: x };
}

/** Rings of the tube by its mesh connections: the two end-cap centres are the only vertices joined to a whole ring;
 *  breadth-first layers from one cap centre are the rings in order. Returns [[vertex ids of ring 0], [ring 1], …]. */
function ringsOf(V, T) {
  const n = V.length / 3, nb = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < T.length; t += 3) for (const [i, j] of [[T[t], T[t + 1]], [T[t + 1], T[t + 2]], [T[t + 2], T[t]]]) { nb[i].add(j); nb[j].add(i); }
  const caps = [...nb.keys()].sort((i, j) => nb[j].size - nb[i].size).slice(0, 2);
  const layer = new Int32Array(n).fill(-1), rings = [[caps[0]]];
  layer[caps[0]] = 0;
  for (;;) {
    const next = [];
    for (const i of rings[rings.length - 1]) for (const j of nb[i]) if (layer[j] < 0) { layer[j] = rings.length; next.push(j); }
    if (!next.length) break;
    rings.push(next);
  }
  return { rings: rings.slice(1, -1), around: nb[caps[0]].size, capN: caps.map(c => nb[c].size), other: rings[rings.length - 1] };
}
const P3 = (V, i) => [V[3 * i], V[3 * i + 1], V[3 * i + 2]];
const resample = (L, n) => {   // polyline -> n + 1 points evenly spaced by arc length
  const s = [0]; for (let i = 1; i < L.length; i++) s.push(s[i - 1] + len(sub(L[i], L[i - 1])));
  const out = [];
  for (let j = 0, k = 0; j <= n; j++) {
    const x = s[s.length - 1] * j / n;
    while (k < L.length - 2 && s[k + 1] < x) k++;
    out.push({ p: lerp(L[k], L[k + 1], (x - s[k]) / Math.max(1e-12, s[k + 1] - s[k])), k, f: (x - s[k]) / Math.max(1e-12, s[k + 1] - s[k]) });
  }
  return out;
};

/** Fit one band from its tube rings: centre = mean of a ring, ellipse from the ring's spread (points on the outline:
 *  a = √(2 × variance)); footprints where the centreline leaves the tibia / enters the femur; 21 rings between them. */
function fitBand({ V, T }) {
  const R = ringsOf(V, T);
  let rings = R.rings.map(ids => {
    const P = ids.map(i => P3(V, i)), c = mul(P.reduce((q, x) => add(q, x), [0, 0, 0]), 1 / P.length);
    return { c, P };
  });
  if (tibD(rings[0].c) > tibD(rings[rings.length - 1].c)) rings = rings.reverse();   // tibia end first
  const C = rings.map(r => r.c), N = C.length;
  const along = (f, k0, k1) => {   // first place from ring k0 toward k1 where f turns > 0 (bisection): the footprint
    const st = k1 > k0 ? 1 : -1;
    for (let k = k0; k !== k1; k += st) {
      if (f(C[k]) <= 0 && f(C[k + st]) > 0) { let x = 0, y = 1; for (let i = 0; i < 30; i++) { const m = (x + y) / 2; if (f(lerp(C[k], C[k + st], m)) <= 0) x = m; else y = m; } return { k, st, f: (x + y) / 2, p: lerp(C[k], C[k + st], (x + y) / 2) }; }
    }
    return { k: k0, st, f: 0, p: C[k0] };
  };
  const a = along(tibD, 0, N - 1), b = along(femD, N - 1, 0);
  const ell = r => {               // ellipse across the ring's own plane
    const T0 = r.T, u0 = unit(cross(T0, Math.abs(T0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), w0 = cross(T0, u0);
    let xx = 0, yy = 0, xy = 0;
    for (const p of r.P) { const d = sub(p, r.c), x = dot(d, u0), y = dot(d, w0); xx += x * x; yy += y * y; xy += x * y; }
    xx /= r.P.length; yy /= r.P.length; xy /= r.P.length;
    const tr = (xx + yy) / 2, det = Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy), l1 = tr + det, l2 = Math.max(tr - det, 0);
    const ang = 0.5 * Math.atan2(2 * xy, xx - yy);
    return { U: unit(add(mul(u0, Math.cos(ang)), mul(w0, Math.sin(ang)))), a: Math.sqrt(2 * l1), b: Math.sqrt(2 * l2) };
  };
  rings.forEach((r, k) => { r.T = unit(sub(C[Math.min(N - 1, k + 1)], C[Math.max(0, k - 1)])); Object.assign(r, ell(r)); });
  for (let k = 1; k < N; k++) if (dot(rings[k].U, rings[k - 1].U) < 0) rings[k].U = mul(rings[k].U, -1);   // no flips
  // 21 rings evenly spaced between the footprints (ellipses interpolated between the tube's own rings)
  const L = [a.p, ...C.slice(a.k + 1, b.k + 1 - (b.f > 0.999 ? 1 : 0)), b.p].filter((p, i, arr) => i === 0 || len(sub(p, arr[i - 1])) > 1e-7);
  const ks = [a.k + a.f, ...C.slice(a.k + 1, b.k + 1 - (b.f > 0.999 ? 1 : 0)).map((_, i) => a.k + 1 + i), b.k - b.f];
  const S = resample(L, 20);
  const out = S.map((s, j) => {
    const kk = ks[s.k] + (ks[Math.min(ks.length - 1, s.k + 1)] - ks[s.k]) * s.f, k0 = Math.max(0, Math.min(N - 2, Math.floor(kk))), f = kk - k0;
    const r0 = rings[k0], r1 = rings[k0 + 1];
    return { t: j / 20, c: r6(s.p), U: r6(unit(lerp(r0.U, r1.U, f))), a: +(r0.a + (r1.a - r0.a) * f).toFixed(6), b: +(r0.b + (r1.b - r0.b) * f).toFixed(6) };
  });
  const lengthM = out.slice(1).reduce((s, r, j) => s + len(sub(r.c, out[j].c)), 0);
  return { tib: r6(a.p), fem: r6(b.p), lengthMM: r2(lengthM * 1000), tibN: r6(grad(tibD, a.p)), femN: r6(grad(femD, b.p)), rings: out,
    info: { tubeRings: N, around: R.around, caps: R.capN, ringSizes: [...new Set(R.rings.map(x => x.length))] } };
}

const acl = fitBand(A.acl), pcl = fitBand(A.pcl);
for (const [k, b] of [['ACL', acl], ['PCL', pcl]]) {
  const mid = b.rings[10], ab = b.rings.map(r => [r.a, r.b]);
  log(`${k}: ${b.lengthMM} mm between the footprints (${(len(sub(b.fem, b.tib)) * 1000).toFixed(1)} mm straight), ` +
    `middle ellipse ${(mid.a * 2000).toFixed(1)} × ${(mid.b * 2000).toFixed(1)} mm, ends ${(ab[0][0] * 2000).toFixed(1)} × ${(ab[0][1] * 2000).toFixed(1)} / ` +
    `${(ab[20][0] * 2000).toFixed(1)} × ${(ab[20][1] * 2000).toFixed(1)} mm, tube ${b.info.tubeRings} rings × ${b.info.around} (ring sizes ${b.info.ringSizes.join('/')})`);
  const cl = Math.min(...b.rings.slice(3, 18).map(r => Math.min(tibD(r.c), femD(r.c)))) * 1000;
  log(`  centreline clear of bone in the middle: ${cl.toFixed(1)} mm; footprints off the bone surface: tibia ${(tibD(b.tib) * 1000).toFixed(2)} mm, femur ${(femD(b.fem) * 1000).toFixed(2)} mm`);
}
// directions (anatomy check): ACL tibial footprint should be in front of the PCL's, femoral footprint lateral (−med)
const dAP = dot(sub(acl.tib, pcl.tib), ant) * 1000, dML = dot(sub(acl.fem, pcl.fem), med) * 1000;
log(`ACL vs PCL: tibial footprint ${dAP.toFixed(1)} mm in front; femoral footprint ${(-dML).toFixed(1)} mm more lateral`);
let gap = Infinity;
for (const r of acl.rings) for (const q of pcl.rings) gap = Math.min(gap, len(sub(r.c, q.c)) - (r.a + r.b) / 2 - (q.a + q.b) / 2);
log(`closest ACL–PCL surfaces (ellipse means): ${(gap * 1000).toFixed(1)} mm`);
delete acl.info; delete pcl.info;
const out = { version: 1, date: new Date().toISOString().slice(0, 10), frame: man.frame, source: 'models/atlas/atlas.glb acl + pcl bands (tools/parts/acl.mjs)',
  up: r6(up), ant: r6(ant), med: r6(med), acl, pcl, checks: { aclInFrontMM: r2(dAP), aclMoreLateralMM: r2(-dML), aclPclGapMM: r2(gap * 1000) } };
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'acl.json'), JSON.stringify(out));
log(`wrote ${path.join(path.relative(ROOT, OUT), 'acl.json')} (${(fs.statSync(path.join(OUT, 'acl.json')).size / 1024).toFixed(1)} KB)`);

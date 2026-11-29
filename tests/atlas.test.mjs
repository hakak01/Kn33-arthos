// Node test for Phase 2 maths: the smooth non-rigid warp (tools/parts/warp.mjs) and the meniscus polar warp
// (js/menwarp.js). Synthetic shapes with known answers. Run from the repo root: node tests/atlas.test.mjs
// (needs `npm install` in tools/parts once).
import * as THREE from '../tools/parts/node_modules/three/build/three.module.js';
import { makeTarget, vertexNormals, nonRigid, forwardStats, foldShare } from '../tools/parts/warp.mjs';
import { makeFrame, toPolar, fromPolar, profileOfSurface, profileOfRims, makeWarp, NBIN } from '../js/menwarp.js';

let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
/** Welded triangle mesh { V, T } of a (non-indexed) three.js geometry. */
function weldGeo(g) {
  const p = g.attributes.position.array, map = new Map(), P = [], I = [];
  for (let i = 0; i < p.length / 3; i++) {
    const k = `${Math.round(p[3 * i] * 1e7)},${Math.round(p[3 * i + 1] * 1e7)},${Math.round(p[3 * i + 2] * 1e7)}`;
    let id = map.get(k); if (id === undefined) { id = P.length / 3; map.set(k, id); P.push(p[3 * i], p[3 * i + 1], p[3 * i + 2]); }
    I.push(id);
  }
  return { V: Float64Array.from(P), T: Uint32Array.from(I) };
}

// ---------- 1. non-rigid warp: sphere (r 20 mm) onto an ellipsoid (22 × 18 × 20 mm), shifted 1 mm ----------
{
  const welded = weldGeo(new THREE.IcosahedronGeometry(0.02, 20));
  const { V, T } = welded, V0 = V.slice();
  const E = [0.022, 0.018, 0.020], sh = [0.001, 0, 0];
  const tp = new Float32Array(V.length);
  for (let i = 0; i < V.length; i += 3) for (let a = 0; a < 3; a++) tp[i + a] = V[i + a] / 0.02 * E[a] + sh[a];
  const tgt = makeTarget(tp, T, T.length / 3, 8000);
  const N = vertexNormals(V, T), S = Int32Array.from({ length: V.length / 3 }, (_, i) => i);
  const before = forwardStats(V, S, N, tgt, 0.01);
  nonRigid(V, S, N, tgt, [{ sigma: 0.012, iters: 3, maxD: 0.005 }, { sigma: 0.006, iters: 3, maxD: 0.003 }, { sigma: 0.003, iters: 3, maxD: 0.002 }]);
  const after = forwardStats(V, S, N, tgt, 0.01);
  const fold = foldShare(V0, V, T);
  console.log(`   sphere -> ellipsoid: median ${before.medMM} → ${after.medMM} mm, 90 % within ${after.p90MM} mm, folded ${(100 * fold).toFixed(2)} %`);
  ok(after.medMM < 0.1 && after.p90MM < 0.25 && fold === 0, 'smooth warp puts the surface on the target (median < 0.1 mm), no folds');
  // riders follow only the coarse levels
  const V2 = V0.slice(), extra = Float64Array.from([0, 0.03, 0]), all = new Float64Array(V2.length + 3);
  all.set(V2); all.set(extra, V2.length);
  nonRigid(all, S, N, tgt, [{ sigma: 0.012, iters: 2, maxD: 0.005 }, { sigma: 0.003, iters: 2, maxD: 0.002 }], { riderStart: V2.length / 3, riderMinSigma: 0.006 });
  ok(Math.hypot(all[V2.length] - 0, all[V2.length + 1] - 0.03, all[V2.length + 2]) < 0.006, 'a rider point (10 mm off the surface) moves with the coarse warp only');
}

// ---------- 2. meniscus polar warp ----------
{
  const F = makeFrame([0.01, -0.05, 0.002], [0, 1, 0], [0, 0, 1]);
  // a C-shaped ring: angles 30°..330°, rin 8 mm, rout 18 mm, base h 0, top: 1 mm at the inner rim … 6 mm at the outer rim
  const all = [], top = [];
  for (let th = 30; th <= 330; th += 1) for (let r = 0.008; r <= 0.018001; r += 0.0005) {
    const t = Math.PI * th / 180, s = (r - 0.008) / 0.01, h = 0.001 + 0.005 * s;
    top.push([t, r, h]); all.push([t, r, h], [t, r, 0]);
  }
  const src = profileOfSurface(all, top);
  const okBins = src.rin.filter(x => x !== null).length;
  ok(okBins >= 28 && okBins <= 31 && src.rin.every(x => x === null || Math.abs(x - 0.008) < 0.0006), `profile: ${okBins} of ${NBIN} bins (the open part of the C is empty), inner rim 8 mm`);
  // trace: inner rim 2 mm further in, outer rim 1 mm further out, top 1 mm higher at both rims, only from 90° to 270°
  const inner = [], outer = [];
  for (let th = 90; th <= 270; th += 2) { const t = Math.PI * th / 180; inner.push([t, 0.006, 0.002]); outer.push([t, 0.019, 0.007]); }
  const dst = profileOfRims(inner, outer);
  const w = makeWarp(F, src, dst);
  const at = (deg, r, h) => toPolar(F, w.apply(fromPolar(F, [Math.PI * deg / 180, r, h])));
  const b = 17, th = (b + 0.5) * 10;                      // bin centre 175°: the profile's own rim points move onto the trace
  const mid = at(th, src.rin[b], src.hin[b]), mo = at(th, src.rout[b], src.hout[b]), base = at(th, 0.018, 0);
  console.log(`   at ${th}°: inner rim ${(src.rin[b] * 1000).toFixed(2)} → ${(mid[1] * 1000).toFixed(2)} mm (h ${(src.hin[b] * 1000).toFixed(2)} → ${(mid[2] * 1000).toFixed(2)}), ` +
    `outer ${(src.rout[b] * 1000).toFixed(2)} → ${(mo[1] * 1000).toFixed(2)} mm (h ${(src.hout[b] * 1000).toFixed(2)} → ${(mo[2] * 1000).toFixed(2)}), base h ${(base[2] * 1000).toFixed(2)} mm`);
  ok(Math.abs(mid[1] - 0.006) < 0.0002 && Math.abs(mo[1] - 0.019) < 0.0002, 'traced rims: the ring is stretched onto them (within 0.2 mm)');
  ok(Math.abs(mid[2] - 0.002) < 0.0003 && Math.abs(mo[2] - 0.007) < 0.0003 && Math.abs(base[2]) < 1e-9, 'rim heights moved onto the trace, base stays on the plateau');
  const far = at(330, 0.008, 0.001);
  ok(Math.abs(far[1] - 0.008) < 0.0005, `angles not traced fade back to no change (330°: ${(far[1] * 1000).toFixed(2)} mm)`);
  // exact inverse (the stop rule looks up the field through it)
  let worst = 0, seed = 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 2000; i++) {
    const p = [0.01 + (rnd() - 0.5) * 0.05, -0.05 + (rnd() - 0.3) * 0.02, 0.002 + (rnd() - 0.5) * 0.05];
    const q = w.invert(w.apply(p));
    worst = Math.max(worst, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
  }
  ok(worst < 1e-9, `invert(apply(p)) = p for 2000 random points (worst ${(worst * 1e6).toExponential(1)} µm)`);
  const lim = makeWarp(F, src, profileOfRims(inner.map(p => [p[0], 0.002, p[2]]), []), { maxShiftM: 0.003 });
  ok(Math.abs(toPolar(F, lim.apply(fromPolar(F, [Math.PI, 0.008, 0.001])))[1] - 0.005) < 0.0002, 'maxShiftM limits a change to 3 mm');
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);

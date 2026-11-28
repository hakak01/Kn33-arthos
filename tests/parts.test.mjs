// Node test for tools/parts (session 5a): alignment and patella maths on knee.glb moved by KNOWN amounts.
// Run: (cd tools/parts && npm install) ; node tests/parts.test.mjs   (about 30 s)
// Prints numbers only (never mesh contents).
import path from 'path';
import { fileURLToPath } from 'url';
import { readScan, triangleColours, subGeometry, fullGeometry, makeClosest, samplePoints } from '../tools/parts/lib.mjs';
import { alignBones, applyS, invertS, missing, clusters, fitPatella, randomRots, thin } from '../tools/parts/align.mjs';
import { L, LABELS, neighbourFn, autoLabels, counts, toText, fromText } from '../js/partlabels.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
let seed = 9;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

const knee = await readScan(path.join(ROOT, 'models/knee.glb'), { image: true });
const lab = autoLabels(triangleColours(knee), neighbourFn(knee.pos, knee.idx), { bones: true });
const c = counts(lab);
ok(c[L.femur] > 3000 && c[L.tibia] > 3000, `auto labels find two big bone pieces (femur ${c[L.femur]}, tibia ${c[L.tibia]} triangles)`);

// ---------- split ----------
let total = 0;
for (const l of LABELS) total += c[l.id] ? subGeometry(knee, lab, new Set([l.id])).index.count / 3 : 0;
ok(total === knee.nTri, `split keeps every triangle once (${total} of ${knee.nTri})`);
ok(toText(fromText(toText(lab), knee.nTri)) === toText(lab), 'labels survive text -> labels -> text');

// ---------- 1. two bones moved differently, scan 3 % too small, 20 % cut away, 0.2 mm noise ----------
const fem = subGeometry(knee, lab, new Set([L.femur])), tib = subGeometry(knee, lab, new Set([L.tibia]));
const [R1, R2] = randomRots(2, 21);
const Xf = { s: 1 / 1.03, R: R1, t: [0.05, -0.02, 0.1] };            // true knee -> "open scan" (femur)
const Xt = { s: 1 / 1.03, R: R2, t: [0.04, 0.01, 0.08] };             // tibia: a different turn (knee moved)
const makeSource = (g, X) => samplePoints(g, 7000, 3)
  .filter(p => p[0] < 0.8 * Math.max(...[p[0]]) || rnd() > 0.2)        // drop ~20 % at random
  .filter((p, i) => i % 5 !== 0)
  .map(p => applyS(X, p).map(x => x + gauss() * 0.0002));
const Sfem = makeSource(fem, Xf), Stib = makeSource(tib, Xt);
const t0 = Date.now();
const A = alignBones({ P: Sfem, Ptgt: samplePoints(fem, 6000, 4), closest: makeClosest(fem) },
                     { P: Stib, Ptgt: samplePoints(tib, 6000, 6), closest: makeClosest(tib) });
const err = (S, X, P) => median(thin(P, 500).map(p => d3(applyS(S, p), applyS(invertS(X), p)) * 1000));
const ef = err(A.fem.S, Xf, Sfem), et = err(A.tib.S, Xt, Stib);
console.log(`   ${((Date.now() - t0) / 1000).toFixed(0)} s; size found ${A.found.toFixed(4)} (true 1.0300); femur ${ef.toFixed(2)} mm, tibia ${et.toFixed(2)} mm off the truth`);
ok(Math.abs(A.found - 1.03) < 0.004, `shared size factor found (${A.found.toFixed(4)} vs 1.0300)`);
ok(ef < 0.5 && et < 0.5, `femur and tibia each put back within 0.5 mm (${ef.toFixed(2)} / ${et.toFixed(2)} mm)`);

// ---------- 2. patella: a patch of the femur cut out and moved aside, then put back ----------
const all = fullGeometry(knee), femPts = samplePoints(fem, 4000, 11);
const centre = femPts[1234];
const inPatch = p => d3(p, centre) < 0.02;                            // 40 mm across, like a patella
const patchTris = new Uint8Array(knee.nTri);
for (let t = 0; t < knee.nTri; t++) {
  const i = knee.idx[3 * t];
  patchTris[t] = inPatch([knee.pos[3 * i], knee.pos[3 * i + 1], knee.pos[3 * i + 2]]) ? 1 : 2;
}
const rest = subGeometry(knee, patchTris, new Set([2]));
const Y = { s: 1, R: randomRots(3, 5)[2], t: [0.06, 0.03, -0.04] };   // pushed aside
const pat = subGeometry(knee, patchTris, new Set([1]), v => v.fromArray(applyS(Y, v.toArray())));
const gaps = missing(samplePoints(all, 30000, 6), makeClosest(rest), 0.003);
const cl = clusters(gaps, 0.003)[0];
const r = fitPatella(cl, samplePoints(pat, 3000, 8), makeClosest(pat));
const patBack = median(thin(samplePoints(pat, 3000, 9), 400).map(p => d3(applyS(r.M, p), applyS(invertS(Y), p)) * 1000));
console.log(`   gap area ${cl.length} pts; fit RMS ${r.rmsMM.toFixed(2)} mm, within 2 mm ${Math.round(r.overlap * 100)} %; patch ${patBack.toFixed(2)} mm from its true place`);
ok(patBack < 1, `pushed-aside patch put back within 1 mm (${patBack.toFixed(2)} mm)`);

console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);

// Node test for Phase 3 (soft tissue): surface nets on a sphere, mesh clean-up, and the built soft-tissue files.
// Run from the repo root: node tests/soft.test.mjs   (needs tools/parts: npm install there; prints numbers only)
import fs from 'fs';
import zlib from 'zlib';
import { sampleGrid, surfaceNets, cleanMesh, taubin, signedVolume } from '../tools/parts/isosurf.mjs';
import { parseSDF } from '../js/sdf.js';

let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };

// ---------- surface nets: sphere r = 10 mm on a 1 mm grid ----------
const r = 0.01, f = (x, y, z) => Math.hypot(x, y, z) - r;
const g = sampleGrid(f, { min: [-0.015, -0.015, -0.015], max: [0.015, 0.015, 0.015] }, 0.001, 0.003);
const m = surfaceNets(g);
const err = V => { let e = 0; for (let i = 0; i < V.length; i += 3) e = Math.max(e, Math.abs(Math.hypot(V[i], V[i + 1], V[i + 2]) - r)); return e * 1000; };
const vol = signedVolume(m.V, m.T) * 1e9, trueVol = 4 / 3 * Math.PI * 1000;
console.log(`   sphere: ${m.T.length / 3} triangles, volume ${vol.toFixed(0)} mm³ (true ${trueVol.toFixed(0)}), max error ${err(m.V).toFixed(3)} mm, exact samples ${g.exact} of ${g.G.length}`);
ok(m.open === 0 && m.T.length > 1000, 'closed inside the box (no open faces)');
ok(vol < 0 && Math.abs(-vol - trueVol) / trueVol < 0.02, 'triangles face the negative side (the inside), volume within 2 %');
ok(err(m.V) < 0.1, 'every vertex within 0.1 mm of the true sphere');
ok(g.exact < g.G.length / 2, 'two-pass sampling: exact values only near the surface');
taubin(m.V, m.T, 4);
ok(err(m.V) < 0.1, 'Taubin smoothing does not shrink it (still within 0.1 mm)');
const half = cleanMesh(m.V, m.T, t => m.V[3 * m.T[3 * t] + 2] > 0, 10);
ok(half.pieces === 1 && half.T.length / 3 < m.T.length / 3 * 0.6 && half.V.length < m.V.length, `clean-up keeps the upper half only (${half.T.length / 3} triangles, unused vertices dropped)`);

// ---------- the built files (models/atlas: soft.json, soft.glb, soft_cavity.bin) ----------
const dir = 'models/atlas/';
if (!fs.existsSync(dir + 'soft.json')) { console.log('no soft tissue built yet (run tools/parts/soft.mjs)'); process.exit(fails ? 1 : 0); }
const info = JSON.parse(fs.readFileSync(dir + 'soft.json', 'utf8'));
ok(info.parts.map(p => p.key).join() === 'synovium,medial_plica,lig_mucosum,fronds' && info.triangles < 80000 && fs.statSync(dir + info.file).size === info.bytes,
  `soft.json: 4 parts, ${info.triangles} triangles, ${(info.bytes / 1e6).toFixed(2)} MB`);
ok(info.plica.lengthMM > 40 && info.plica.minClearFromCondyleMM >= 1.5, `medial plica ${info.plica.lengthMM} mm long, ≥ ${info.plica.minClearFromCondyleMM} mm from the condyle`);
ok(info.mucosum.clearFromCruciatesMM >= 1.5, `ligamentum mucosum ${info.mucosum.lengthMM} mm, ≥ ${info.mucosum.clearFromCruciatesMM} mm from the ACL/PCL`);
const raw = zlib.gunzipSync(fs.readFileSync(dir + info.cavity));
const C = parseSDF(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)).fields;
const S = (() => { const b = zlib.gunzipSync(fs.readFileSync(dir + 'joint_sdf.bin')); return parseSDF(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)).fields; })();
// joint space: points 2–4 mm off the femoral / tibial cartilage in the middle of each compartment should be in the cavity
const man = JSON.parse(fs.readFileSync(dir + 'manifest.json', 'utf8'));
let inCav = 0, n = 0;
for (let x = -0.03; x <= 0.03; x += 0.004) for (let z = -0.01; z <= 0.03; z += 0.004) {
  let y = -0.03; while (y > -0.07 && S.bones.dist(x, y, z) > 0.003) y -= 0.0005;   // 3 mm above the plateau, going down
  if (y <= -0.07 || S.bones.dist(x, y, z) < 0.002) continue;
  n++; if (C.cavity.dist(x, y, z) < 0) inCav++;
}
console.log(`   joint space check: ${inCav} of ${n} points 2–3 mm off the bone between the condyles and the plateau lie inside the cavity`);
ok(n > 20 && inCav / n > 0.9, 'the cavity field holds the joint space (> 90 %)');
ok(C.cavity.dist(0, 0.2, 0) > 0.02 && C.fat.dist(0, 0.2, 0) > 0.02, 'far away: outside the cavity and the fat pad');
ok(man.up.length === 3, 'atlas manifest read (soft tissue is built around the atlas)');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);

// Node test: box mode step 3, knee positions (js/posemath.js) + the figure-of-4 turn (js/boxmath.js turnPlacement).
// A made-up knee with known answers: two spherical condyles (r 20 mm) 0.5 mm above a flat tibia, femoral shaft going
// back (90° flexion), a spherical patella in front, a tubercle. Run: node tests/pose.test.mjs
import { buildPoseModel, solvePose, poseParams, lerpParams, POSE_DEFAULTS, POSE_IDS, I4, mul4, invRigid, apply4, rotLine, isI4,
  fitCircle2, femurWeight, blendPoint, partialPose, partialTable, shift4 } from '../js/posemath.js';
import { boxFrame, kneePlacement, turnPlacement, dist } from '../js/boxmath.js';
import { defaults } from '../js/settings.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const near = (a, b, t) => Math.abs(a - b) <= t;

// ---------- helpers ----------
const M = rotLine([0.01, 0.02, 0.03], [0, 0.6, 0.8], 0.7);
ok(isI4(mul4(invRigid(M), M).map(v => Math.round(v * 1e9) / 1e9)), 'invRigid × M = identity');
ok(dist(apply4(M, [0.01, 0.02 + 0.6, 0.03 + 0.8]), [0.01, 0.62, 0.83]) < 1e-12, 'rotLine keeps points on its axis');
const circ = fitCircle2(Array.from({ length: 40 }, (_, i) => [0.05 + 0.02 * Math.cos(i), -0.01 + 0.02 * Math.sin(i)]));
ok(circ && near(circ.cx, 0.05, 1e-9) && near(circ.r, 0.02, 1e-9), 'circle fit: centre and radius exact');
ok(femurWeight(0, 0.01) === 0 && femurWeight(0.01, -0.001) === 1 && near(femurWeight(0.01, 0.01), 0.5, 1e-9), 'femur weight: on tibia 0, in femur 1, half way 0.5');
{ // tissue between the bones: a part turn about the pivot (not a straight blend that would cut through the joint)
  const Fq = mul4(shift4([0.004, 0, 0]), rotLine([0, 0.02, 0], [1, 0, 0], Math.PI / 2)), piv = [0, 0.02, 0];
  ok(isI4(partialPose(Fq, piv, 0)) && partialPose(Fq, piv, 1).every((v, i) => Math.abs(v - Fq[i]) < 1e-12), 'part move: weight 0 = as built, 1 = the femur move');
  const h = apply4(partialPose(Fq, piv, 0.5), [0, 0.03, 0]);   // 10 mm above the pivot: turned 45°, shifted 2 mm
  ok(dist(h, [0.002, 0.02 + 0.01 * Math.SQRT1_2, 0.01 * Math.SQRT1_2]) < 1e-12, 'part move 0.5: half the turn about the pivot, half the shift');
  ok(dist(blendPoint(Fq, [0, 0.03, 0], 0.5, piv), h) < 1e-12 && partialTable(Fq, piv, 4).length === 5, 'blend point and table use the same part move');
}
const L = lerpParams({ flex: 90, open: 0, turn: 0 }, { flex: 0, open: 4, turn: 1 }, 0.5);
ok(L.flex === 45 && L.open === 2 && L.turn === 0.5 && lerpParams({ flex: 1, open: 0, turn: 0 }, { flex: 5, open: 0, turn: 0 }, 2).flex === 5, 'animation: half way at 0.5, end at ≥ 1');
ok(POSE_IDS.join() === 'flex90,ext,valgus,fig4' && poseParams('fig4', POSE_DEFAULTS, 84).open === -4 && poseParams('valgus', POSE_DEFAULTS, 84).flex === 25, 'positions: ids and targets');

// ---------- the made-up knee (scan frame = tibia frame: x medial, y proximal, z anterior; metres) ----------
const R = 0.02, GAP = 0.0005, cm = [0.02, R + GAP, 0], cl = [-0.02, R + GAP, 0], C0 = [0, R + GAP, 0];
const sph = (c, r) => (x, y, z) => Math.hypot(x - c[0], y - c[1], z - c[2]) - r;
const shaft = (x, y, z) => { const t = Math.max(-0.1, Math.min(0, z)); return Math.hypot(x, y - C0[1], z - t) - 0.012; };   // toward -z (back)
const femDist = (x, y, z) => Math.min(sph(cm, R)(x, y, z), sph(cl, R)(x, y, z), shaft(x, y, z));
const tibDist = (x, y, z) => y;   // flat plateau at y = 0
const cartV = [], cartN = [], femV = [];
for (const c of [cm, cl]) for (let i = 0; i < 400; i++) {
  const th = Math.acos(1 - 2 * (i + 0.5) / 400), ph = i * 2.39996, n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
  cartV.push(c[0] + R * n[0], c[1] + R * n[1], c[2] + R * n[2]); cartN.push(...n); femV.push(c[0] + R * n[0], c[1] + R * n[1], c[2] + R * n[2]);
}
for (let k = 0; k < 200; k++) { const a = k * 0.7, z = -0.1 * (k % 50) / 49; femV.push(0.012 * Math.cos(a), C0[1] + 0.012 * Math.sin(a), z); }
const Pc = [0, C0[1] + 0.032 * Math.SQRT1_2, 0.032 * Math.SQRT1_2], patV = [];
for (let i = 0; i < 200; i++) { const th = Math.acos(1 - 2 * (i + 0.5) / 200), ph = i * 2.39996; patV.push(Pc[0] + 0.01 * Math.sin(th) * Math.cos(ph), Pc[1] + 0.01 * Math.cos(th), Pc[2] + 0.01 * Math.sin(th) * Math.sin(ph)); }
const tibV = [0, -0.03, 0.03, 0.01, -0.02, 0.01, -0.02, -0.01, 0, 0.005, -0.04, 0.02];
const m = buildPoseModel({ tib: { J: [0, 0, 0], e2: [1, 0, 0], u: [0, 1, 0], e1: [0, 0, 1] }, cartV: Float32Array.from(cartV), cartN: Float32Array.from(cartN),
  femV: Float32Array.from(femV), tibV: Float32Array.from(tibV), patV: Float32Array.from(patV), patCartV: Float32Array.from(patV), tibDist, femDist });
ok(!m.error, 'model built' + (m.error ? ': ' + m.error : ''));
ok(near(m.centre.m.r, R, 0.0005) && near(m.centre.l.r, R, 0.0005), `condyle circles r = 20 mm (${(m.centre.m.r * 1000).toFixed(2)}, ${(m.centre.l.r * 1000).toFixed(2)})`);
ok(dist(m.axis.p, C0) < 0.0005 && near(m.axis.d[0], 1, 1e-3), 'flexion axis through both condyle centres, medial–lateral');
ok(near(m.restFlex, 90, 0.5), `rest flexion 90° (${m.restFlex.toFixed(2)}°)`);
ok(near(m.g0.med * 1000, 0.5, 0.05) && near(m.g0.lat * 1000, 0.5, 0.05), 'rest gaps 0.5 mm both sides');
ok(m.pat && dist(m.pat.T, [0, -0.03, 0.03]) < 1e-9, 'tibial tubercle found');

const patGapNow = r => { const Q = mul4(invRigid(r.F), r.P); let g = Infinity; for (let i = 0; i < patV.length; i += 3) { const q = apply4(Q, [patV[i], patV[i + 1], patV[i + 2]]); g = Math.min(g, femDist(...q)); } return g; };
const g0p = patGapNow({ F: I4(), P: I4() });
const solve = id => solvePose(m, poseParams(id, POSE_DEFAULTS, m.restFlex));
let r = solve('flex90');
ok(isI4(r.F.map(v => Math.round(v * 1e7) / 1e7)) && Math.abs(r.phiDeg) < 0.1, '90° = the scan: femur and patella do not move');
r = solve('ext');
ok(near(r.flexDeg, 0, 0.3), `extension: flexion ${r.flexDeg.toFixed(2)}°`);
ok(near(r.gapMM.med, m.g0.med * 1000, 0.05) && near(r.gapMM.lat, m.g0.lat * 1000, 0.05), `extension: both compartments in contact like the scan (${r.gapMM.med.toFixed(2)} / ${r.gapMM.lat.toFixed(2)} mm)`);
ok(Math.abs(r.tendonErrMM) < 0.3 && near(patGapNow(r), g0p, 0.0005), `extension: patellar tendon length kept (${r.tendonErrMM.toFixed(2)} mm), patella–femur gap ${(patGapNow(r) * 1000).toFixed(2)} mm (scan ${(g0p * 1000).toFixed(2)})`);
ok(r.phiDeg < -20, `extension: the patella turns back on the femur (${r.phiDeg.toFixed(0)}°)`);
r = solve('valgus');
ok(near(r.flexDeg, 25, 0.5) && near(r.openMM, 4, 0.05) && near(r.gapMM.lat, m.g0.lat * 1000, 0.05) && near(r.gapMM.med, m.g0.med * 1000 + 4, 0.1),
  `valgus 25°: medial opens 4 mm, lateral stays in contact (${r.gapMM.med.toFixed(2)} / ${r.gapMM.lat.toFixed(2)} mm)`);
r = solve('fig4');
ok(near(r.flexDeg, 90, 0.5) && near(r.openMM, -4, 0.05) && near(r.gapMM.med, m.g0.med * 1000, 0.05) && near(r.gapMM.lat, m.g0.lat * 1000 + 4, 0.1),
  `figure-of-4: lateral opens 4 mm, medial stays (${r.gapMM.med.toFixed(2)} / ${r.gapMM.lat.toFixed(2)} mm)`);
const rf = solvePose(m, poseParams('ext', POSE_DEFAULTS, m.restFlex), { fast: true });
ok(near(rf.flexDeg, 0, 0.3) && near(rf.gapMM.med, m.g0.med * 1000, 0.15), 'fast solve (during the animation) gives the same position');
const half = solvePose(m, lerpParams(poseParams('flex90', POSE_DEFAULTS, 90), poseParams('ext', POSE_DEFAULTS, 90), 0.5), { prevPhi: 0 });
ok(near(half.flexDeg, 45, 0.5), `half way: flexion ${half.flexDeg.toFixed(1)}°`);

// ---------- figure-of-4 turn of the whole knee in the box ----------
const al = [-0.024, 1.2, -0.5], am = [0.024, 1.2, -0.5], top = [-0.02, 1.248, -0.48];
const f = boxFrame(al, am, top, [0, 1.5, 0]);
const tibF = { J: [0, 0, 0], e2: [1, 0, 0], u: [0, 1, 0], e1: [0, 0, 1] };
const place = kneePlacement(f, tibF);
ok(turnPlacement(place, f, 0) === place, 'turn 0: placement unchanged');
const t1 = turnPlacement(place, f, 1);
const dirAM = t1.portals.am.map((x, i) => x - t1.portals.al[i]), dirTop = top.map((x, i) => x - t1.portals.al[i]);
const cosA = (dirAM[0] * dirTop[0] + dirAM[1] * dirTop[1] + dirAM[2] * dirTop[2]) / (Math.hypot(...dirAM) * Math.hypot(...dirTop));
ok(dist(t1.portals.al, place.portals.al) < 1e-12 && cosA > 0.99999, `full turn: AL portal stays, AM portal points at the TOP hole (${t1.turnDeg.toFixed(0)}°, ${t1.topErrMM.toFixed(2)} mm off its line)`);
const Rm = t1.R, det = Rm[0] * (Rm[4] * Rm[8] - Rm[5] * Rm[7]) - Rm[1] * (Rm[3] * Rm[8] - Rm[5] * Rm[6]) + Rm[2] * (Rm[3] * Rm[7] - Rm[4] * Rm[6]);
ok(near(det, 1, 1e-9), 'turned knee pose is a rotation (det +1)');
const h = turnPlacement(place, f, 0.5);
ok(near(h.turnDeg, t1.turnDeg / 2, 1e-9), 'half turn at 0.5 (animation)');
ok(t1.portals.am[1] > place.portals.am[1] + 0.03, 'figure-of-4: the medial (AM) side goes up');

// settings
const d = defaults();
ok(d.box.pose.id === 'flex90' && d.box.pose.valgusMM === 4 && d.box.pose.varusMM === 4 && d.box.pose.valgusFlexDeg === 25, 'settings.box.pose defaults');
console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);

// Node test (v24.0): condyles LEVEL in box mode (js/posemath.js inp.level) and the figure-of-4 "lying on its side" check
// (js/boxmath.js sideOf). Made-up knee: two spherical condyles (r 20 mm) on a flat tibia, the LATERAL one lifted 5 mm
// (like the Sawbones scan), femoral shaft going back (90° flexion). Run: node tests/levelpose.test.mjs
import { buildPoseModel, solvePose, poseParams, POSE_DEFAULTS, apply4 } from '../js/posemath.js';
import { boxFrame, kneePlacement, turnPlacement, sideOf } from '../js/boxmath.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const near = (a, b, t) => Math.abs(a - b) <= t;

const R = 0.02, cm = [0.02, R + 0.0005, 0], cl = [-0.02, R + 0.0055, 0];      // lateral condyle 5 mm higher (gap 5.5 mm)
const sph = (c, r) => (x, y, z) => Math.hypot(x - c[0], y - c[1], z - c[2]) - r;
const C0 = [0, R + 0.003, 0];
const shaft = (x, y, z) => { const t = Math.max(-0.1, Math.min(0, z)); return Math.hypot(x, y - C0[1], z - t) - 0.012; };
const femDist = (x, y, z) => Math.min(sph(cm, R)(x, y, z), sph(cl, R)(x, y, z), shaft(x, y, z));
const tibDist = (x, y, z) => y;
const cartV = [], cartN = [], femV = [];
for (const c of [cm, cl]) for (let i = 0; i < 600; i++) {
  const th = Math.acos(1 - 2 * (i + 0.5) / 600), ph = i * 2.39996, n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
  cartV.push(c[0] + R * n[0], c[1] + R * n[1], c[2] + R * n[2]); cartN.push(...n); femV.push(c[0] + R * n[0], c[1] + R * n[1], c[2] + R * n[2]);
}
for (let k = 0; k < 200; k++) { const a = k * 0.7, z = -0.1 * (k % 50) / 49; femV.push(0.012 * Math.cos(a), C0[1] + 0.012 * Math.sin(a), z); }
const inp = { tib: { J: [0, 0, 0], e2: [1, 0, 0], u: [0, 1, 0], e1: [0, 0, 1] }, cartV: Float32Array.from(cartV), cartN: Float32Array.from(cartN),
  femV: Float32Array.from(femV), tibV: Float32Array.from([0, -0.03, 0.03]), tibDist, femDist };
const old = buildPoseModel(inp), lvl = buildPoseModel({ ...inp, level: true });
ok(!old.error && !lvl.error, 'both models built');
ok(near(old.g0.lat - old.g0.med, 0.005, 0.0003), `scan: lateral 5 mm more open than medial (${((old.g0.lat - old.g0.med) * 1000).toFixed(2)} mm)`);
ok(lvl.level && near(lvl.g0.med, lvl.g0.lat, 1e-12) && near(lvl.g0.med, old.g0.med, 1e-9), 'level: both sides target the closer (medial) gap');
const gapsOf = F => { let m = Infinity, l = Infinity; for (let i = 0; i < cartV.length; i += 3) { const q = apply4(F, [cartV[i], cartV[i + 1], cartV[i + 2]]); if (cartV[i] > 0) m = Math.min(m, q[1]); else l = Math.min(l, q[1]); } return { m: m * 1000, l: l * 1000 }; };
let r = solvePose(old, poseParams('flex90', POSE_DEFAULTS, old.restFlex));
let g = gapsOf(r.F);
ok(near(g.l - g.m, 5, 0.1), `as scanned at 90°: lateral still 5 mm open (${g.m.toFixed(2)} / ${g.l.toFixed(2)} mm)`);
r = solvePose(lvl, poseParams('flex90', POSE_DEFAULTS, lvl.restFlex));
g = gapsOf(r.F);
ok(near(g.m, 0.5, 0.1) && near(g.l, 0.5, 0.1), `LEVEL at 90°: both condyles 0.5 mm above the tibia (${g.m.toFixed(2)} / ${g.l.toFixed(2)} mm)`);
ok(near(r.flexDeg, lvl.restFlex, 2), `LEVEL at 90°: flexion kept (${r.flexDeg.toFixed(1)}°)`);
r = solvePose(lvl, poseParams('ext', POSE_DEFAULTS, lvl.restFlex));
g = gapsOf(r.F);
ok(near(r.flexDeg, 0, 0.5) && near(g.m, g.l, 0.15), `LEVEL extension: both sides alike (${g.m.toFixed(2)} / ${g.l.toFixed(2)} mm)`);
r = solvePose(lvl, poseParams('fig4', POSE_DEFAULTS, lvl.restFlex));
g = gapsOf(r.F);
ok(near(g.l - g.m, POSE_DEFAULTS.varusMM, 0.2), `LEVEL figure-of-4: lateral opens ${POSE_DEFAULTS.varusMM} mm from level (${(g.l - g.m).toFixed(2)} mm)`);
r = solvePose(lvl, poseParams('valgus', POSE_DEFAULTS, lvl.restFlex));
g = gapsOf(r.F);
ok(near(g.m - g.l, POSE_DEFAULTS.valgusMM, 0.2), `LEVEL valgus: medial opens ${POSE_DEFAULTS.valgusMM} mm (${(g.m - g.l).toFixed(2)} mm)`);

// ---------- figure-of-4: lying on its side needs the TOP hole straight above AL ----------
const tib = { J: [0, 0, 0], e2: [1, 0, 0], u: [0, 1, 0], e1: [0, 0, 1] };
const eye = [0, 1.6, 1];
for (const [name, top, lying] of [['TOP straight above AL', [-0.024, 0.048, 0.5], true], ['TOP beside AL on the top surface', [0.02, 0.015, 0.47], false]]) {
  const frame = boxFrame([-0.024, 0, 0.5], [0.024, 0, 0.5], top, eye);
  const place = kneePlacement(frame, tib, { al: [-24, 0, 0], am: [24, 0, 0] });
  const s0 = sideOf(place, frame), f4 = turnPlacement(place, frame, 1);
  ok(near(s0.sideDeg, 90, 0.5), `${name}: at 90° the knee is upright (${s0.sideDeg.toFixed(1)}°)`);
  ok(lying ? f4.sideDeg < 2 && f4.topIdealMM < 1 : f4.sideDeg > 45 && f4.topIdealMM > 20,
    `${name}: figure-of-4 ${lying ? 'lies on its lateral side' : 'stays mostly upright'} (${f4.sideDeg.toFixed(1)}° off lying, TOP ${f4.topIdealMM.toFixed(0)} mm from the ideal spot)`);
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);

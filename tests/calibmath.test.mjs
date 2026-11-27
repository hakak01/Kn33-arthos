// Synthetic tests for js/calibmath.js. Usage: node math.test.mjs <path to calibmath.js>
// Run: node tests/calibmath.test.mjs "$PWD/js/calibmath.js"
const M = await import(process.argv[2]);
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const unit = a => { const n = Math.hypot(...a); return a.map(x => x / n); };
// rotation matrix (row-major) from axis-angle
function rot(ax, ang) { const [x, y, z] = unit(ax), c = Math.cos(ang), s = Math.sin(ang), C = 1 - c;
  return [c + x*x*C, x*y*C - z*s, x*z*C + y*s, y*x*C + z*s, c + y*y*C, y*z*C - x*s, z*x*C - y*s, z*y*C + x*s, c + z*z*C]; }
const mul = (A, B) => { const r = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let s = 0; for (let k = 0; k < 3; k++) s += A[i*3+k]*B[k*3+j]; r.push(s); } return r; };
const mv = (A, v) => [0,1,2].map(i => A[i*3]*v[0] + A[i*3+1]*v[1] + A[i*3+2]*v[2]);
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) process.exitCode = 1; };

const tipTrue = [0.03, -0.05, -0.15];            // oblique rod tip in grip frame (m)
const pivot = [0.2, 0.9, -0.4];                   // bottle cap in the room
const base = rot([0.3, 1, 0.2], 0.7);            // some starting hand pose
function pivotSamples(coneDeg, noiseMM, n = 800, twistDeg = 20) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const ph = 2 * Math.PI * i / 200;              // 4 laps of the cone
    const tilt = rot([Math.cos(ph), Math.sin(ph), 0], coneDeg * Math.PI / 180);
    const tw = rot([0, 0, 1], twistDeg * Math.PI / 180 * Math.sin(ph * 0.37));
    const R = mul(mul(tilt, base), tw);
    const t = pivot.map((p, k) => p - mv(R, tipTrue)[k] + gauss() * noiseMM / 1000);
    out.push({ R, t });
  }
  return out;
}
let r = M.solvePivot(pivotSamples(25, 0.3));
const errMM = Math.hypot(...r.tip.map((x, k) => x - tipTrue[k])) * 1000;
console.log(`  cone 25°: tip err ${errMM.toFixed(3)} mm, rms ${r.rmsMM.toFixed(2)} mm, swing ${r.swingDeg.toFixed(1)}°, n ${r.n}/${r.nTotal}`);
ok(r.ok && errMM < 0.3, 'pivot: tip found within 0.3 mm');
ok(Math.abs(r.swingDeg - 25) < 6, 'pivot: swing angle close to the cone half-angle');
r = M.solvePivot(pivotSamples(5, 0.3)); console.log('  ' + r.reason);
ok(!r.ok && /Swing wider/.test(r.reason), 'pivot: small cone rejected');
const slip = pivotSamples(25, 0.3); for (let i = 300; i < 340; i++) slip[i].t = slip[i].t.map(x => x + 0.02);
r = M.solvePivot(slip);
const e2 = Math.hypot(...r.tip.map((x, k) => x - tipTrue[k])) * 1000;
console.log(`  with 40 slipped samples: tip err ${e2.toFixed(3)} mm, used ${r.n}/${r.nTotal}`);
ok(r.ok && e2 < 0.5 && r.n < r.nTotal, 'pivot: outliers dropped');

// axis: rod (oblique in grip frame) twisted about its own axis inside a still tube
const axisTrue = unit(tipTrue);
function axisSamples(twistDeg, wobbleDeg, n = 800) {
  const out = []; const roomDir = unit([0.2, -0.8, -0.5]);
  // align grip axis to roomDir: rotation taking axisTrue to roomDir
  const c = [axisTrue[1]*roomDir[2]-axisTrue[2]*roomDir[1], axisTrue[2]*roomDir[0]-axisTrue[0]*roomDir[2], axisTrue[0]*roomDir[1]-axisTrue[1]*roomDir[0]];
  const A0 = rot(c, Math.acos(axisTrue.reduce((s, x, k) => s + x * roomDir[k], 0)));
  for (let i = 0; i < n; i++) {
    const ang = twistDeg / 2 * Math.PI / 180 * Math.sin(2 * Math.PI * i / 250);
    const wob = rot([gauss(), gauss(), gauss()], wobbleDeg * Math.PI / 180 * gauss());
    const R = mul(wob, mul(rot(roomDir, ang), A0));
    const t = [0.1, 1.0, -0.3].map((p, k) => p - mv(R, tipTrue)[k] + gauss() * 0.0003);
    out.push({ R, t });
  }
  return out;
}
r = M.solveAxis(axisSamples(120, 0.2), tipTrue);
const aerr = M.angleDeg(r.axis, axisTrue);
console.log(`  twist 120°: axis err ${aerr.toFixed(3)}°, reported ${r.errDeg.toFixed(2)}°, twist ${r.twistDeg.toFixed(0)}°, off-axis ${r.offAxisMM.toFixed(2)} mm, ratio ${r.ratio.toFixed(0)}`);
ok(r.ok && aerr < 0.5, 'axis: direction within 0.5°');
ok(Math.abs(r.twistDeg - 120) < 5, 'axis: twist range measured');
r = M.solveAxis(axisSamples(30, 0.2), tipTrue); console.log('  ' + r.reason);
ok(!r.ok && /Twist more/.test(r.reason), 'axis: small twist rejected');
r = M.solveAxis(pivotSamples(25, 0.3), tipTrue); console.log('  cone instead of twist: ' + r.reason);
ok(!r.ok, 'axis: cone motion rejected');
// eigen check
const E = M.eigSym3([4, 1, 2, 1, 3, 0.5, 2, 0.5, 5]);
const resid = E.map(e => { const Av = [4*e.vector[0]+1*e.vector[1]+2*e.vector[2], 1*e.vector[0]+3*e.vector[1]+0.5*e.vector[2], 2*e.vector[0]+0.5*e.vector[1]+5*e.vector[2]]; return Math.hypot(...Av.map((x, k) => x - e.value * e.vector[k])); });
ok(Math.max(...resid) < 1e-9 && E[0].value <= E[1].value, 'eigen solver');

// Node test: hand swap (js/hands.js): each controller keeps its rod calibration, panel words. Run: node tests/hands.test.mjs
import { swapHands, swapWords, handWords, scopeFromProbe, probeFromScope } from '../js/hands.js';
import { defaults } from '../js/settings.js';
import { effective } from '../js/probemath.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const same = (a, b, tol = 1e-9) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < tol);

// a calibrated setup: scope rod on the RIGHT controller, probe rod on the LEFT one
const s = defaults();
Object.assign(s.calib, { hasTip: true, tipM: [0.01, -0.02, -0.21], hasAxis: true, axis: [0, -0.2, -0.98], tipRmsMM: 0.4, date: 'R scope' });
Object.assign(s.probe, { hasTip: true, tipM: [-0.01, -0.03, -0.18], hasAxis: true, axis: [0.1, -0.1, -0.99], lenM: 0.17, hookDeg: 90,
  tipRmsMM: 0.5, adjDeg: [0, 0], adjMM: [0, 0, 0], date: 'L probe', on: true, inScope: false });
const R0 = JSON.parse(JSON.stringify(s.calib)), L0 = JSON.parse(JSON.stringify(s.probe));

// 1st swap: nothing parked -> each controller keeps its rod tip + direction under its new job
ok(swapHands(s) === 'copied' && s.hands.swap === true, '1st swap: copied, swapped');
const nL = Math.hypot(...L0.axis);
ok(same(s.calib.tipM, L0.tipM, 1e-6) && same(s.calib.axis, L0.axis.map(x => x / nL), 1e-6) && s.calib.hasTip && s.calib.hasAxis, 'scope (now LEFT controller) = the left rod tip + direction');
ok(same(s.probe.tipM, R0.tipM) && same(s.probe.axis, R0.axis) && s.probe.hasTip, 'probe (now RIGHT controller) = the right rod tip + direction');
ok(s.probe.hookDeg === 90 && s.probe.inScope === false && s.probe.on === true, 'probe choices (hook turn, in scope, on) kept');
ok(Math.abs(s.probe.lenM - (R0.axis[1] * R0.tipM[1] + R0.axis[2] * R0.tipM[2])) < 1e-4, 'probe shaft length = tip along the axis');
ok(s.calib.use === true, 'scope "use calibration" kept');

// recalibrate in the swapped setup (pretend), then swap back: the normal setup's own calibrations come back
s.calib.tipM = [-0.011, -0.031, -0.181]; s.probe.tipM = [0.012, -0.021, -0.212]; s.probe.date = 'R probe';
const RS = [...s.probe.tipM], LS = [...s.calib.tipM];
ok(swapHands(s) === 'restored' && s.hands.swap === false, 'swap back: restored');
ok(same(s.calib.tipM, R0.tipM) && same(s.probe.tipM, L0.tipM) && s.probe.date === 'L probe', 'normal setup: the original calibrations exactly');
ok(swapHands(s) === 'restored' && same(s.probe.tipM, RS) && same(s.calib.tipM, LS), 'swap again: the swapped-setup calibrations exactly');

// fine adjust of the probe is baked into the scope tip when copied
const p = { ...defaults().probe, hasTip: true, tipM: [0, 0, -0.2], hasAxis: true, axis: [0, 0, -1], lenM: 0.2, adjMM: [1, 0, 0], adjDeg: [2, 0] };
const c = scopeFromProbe(p), e = effective(p);
ok(same(c.tipM, e.tip, 1e-6) && same(c.axis, e.axis, 1e-6), 'probe fine adjust baked into the copied scope calibration');
ok(!probeFromScope({ ...defaults().calib }).hasTip, 'an uncalibrated scope gives an uncalibrated probe');

// survives a save + load (settings merge keeps hands.other)
const d = defaults();
ok(d.hands.other && d.hands.other.has === false && Array.isArray(d.hands.other.calib.tipM), 'defaults have an empty parked set');

// panel words
const w = swapWords;
ok(w('Hold still and press the RIGHT TRIGGER.') === 'Hold still and press the LEFT TRIGGER.', 'RIGHT TRIGGER -> LEFT TRIGGER');
ok(w('Probe = LEFT trigger · A = next') === 'Probe = RIGHT trigger · X = next', 'probe trigger + A = next');
ok(w('R trigger = record/start · A = next · X = panel here · hold B = exit') === 'L trigger = record/start · X = next · A = panel here · hold B = exit', 'bottom help line');
ok(w('Next step (A)') === 'Next step (X)' && w('Back (A)') === 'Back (X)', '(A) -> (X)');
ok(w('Press A for the result.') === 'Press X for the result.', 'Press A -> Press X');
ok(w('Right thumbstick left/right = turn the light post. Move the monitor: point the left laser at it, hold the LEFT grip button') ===
  'Left thumbstick left/right = turn the light post. Move the monitor: point the right laser at it, hold the RIGHT grip button', 'thumbstick, laser, grip');
ok(w('A touch of bone or cartilage with the tip = a hit.') === 'A touch of bone or cartilage with the tip = a hit.', 'English "A" stays');
ok(w('Tip X (right +)') === 'Tip X (right +)' && w('Turn (right +)') === 'Turn (right +)', 'directions on the Adjust page stay');
ok(w(w('Probe = LEFT trigger · A = next')) === 'Probe = LEFT trigger · A = next', 'twice = back to the start');
ok(handWords({ hands: { swap: false } })('RIGHT TRIGGER') === 'RIGHT TRIGGER', 'not swapped: text unchanged');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);

// Node test (v25.0): optional LOW / TOP-AM holes and the hole pair ("site") each knee position lies on (js/boxmath.js).
// Extension / valgus lie on their back on TOP (AL portal) + TOP-AM (AM portal); figure-of-4 lies on its lateral side on
// LOW (AL portal) + AL (AM portal). Run: node tests/boxsites.test.mjs
import fs from 'fs';
import { boxFrame, toBox, fromBox, siteFor, sitePair, kneePlacement, blendPlacement, sideOf, quatOf, matOf, dirWords, distText,
  depthText, HoleLock, tibiaFrame, tibPoint, PORTAL_DEFAULT_MM, dist, HOLE_IDS } from '../js/boxmath.js';
import { defaults } from '../js/settings.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const near = (a, b, t) => Math.abs(a - b) <= t;
const mmOf = (a, b) => dist(a, b) * 1000;
const rot = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
const det = R => R[0] * (R[4] * R[8] - R[5] * R[7]) - R[1] * (R[3] * R[8] - R[5] * R[6]) + R[2] * (R[3] * R[7] - R[4] * R[6]);
const room = (p, v) => rot(p.R, v).map((x, i) => x + p.t[i]);

const man = JSON.parse(fs.readFileSync(new URL('../models/atlas/manifest.json', import.meta.url), 'utf8')).menisci;
const tib = tibiaFrame(man.medial_meniscus.frame, man.lateral_meniscus.frame);
const sp = mmOf(tibPoint(tib, PORTAL_DEFAULT_MM.al), tibPoint(tib, PORTAL_DEFAULT_MM.am)) / 1000;   // knee portal spacing (48 mm)

// Box seen from the front: user at z = +1 looking toward -z; AL left, AM right (x = +x = your right), AL–AM = knee spacing.
// TOP on the top surface 3 cm up and 4 cm back; TOP-AM beside it, parallel to AL->AM; LOW straight below AL.
const eye = [0.02, 1.3, 1.0];
const AL = [0, 1, 0], AM = [sp, 1, 0], TOP = [0, 1.03, -0.04];
const f0 = boxFrame(AL, AM, TOP, eye);
const TAM = [sp, 1.03, -0.04], LOW = [0, 1 - sp, 0];
const extra = { low: toBox(f0, LOW), tam: toBox(f0, TAM) };
const f = boxFrame(AL, AM, TOP, eye, extra);

// ---------- frame with optional holes ----------
ok(!f0.holes.low && !f0.holes.tam && HOLE_IDS.length === 5, 'no extra holes unless given; 5 hole ids');
ok(mmOf(f.holes.low.p, LOW) < 1e-6 && mmOf(f.holes.tam.p, TAM) < 1e-6, 'LOW / TOP-AM come back from box coordinates exactly');
ok(f.holes.low.n.every((v, i) => near(v, f.holes.al.n[i], 1e-12)) && f.holes.tam.n[1] === -1, 'LOW faces like the front wall; TOP-AM points down');
ok(!f.warn && f.pairs.map(q => q.name).join() === 'TOP–TOP-AM,LOW–AL', `pairs checked: ${f.pairs.map(q => q.name).join(', ')} (AL–TOP no longer, LOW exists)`);
ok(/TOP–TOP-AM 4\.\d cm · LOW–AL 4\.\d cm/.test(distText(f)) && /match/.test(distText(f)), 'distance text: ' + distText(f).replace('\n', ' / '));
ok(/no LOW \/ TOP-AM hole/.test(distText(f0)) && /AL–TOP/.test(distText(f0)), 'no extra holes: text says so, AL–TOP still checked (old figure-of-4)');
const fFar = boxFrame(AL, AM, TOP, eye, { ...extra, tam: toBox(f0, [sp + 0.02, 1.03, -0.04]) });
ok(fFar.warn && /WARNING: TOP–TOP-AM differs/.test(distText(fFar)), 'TOP-AM 2 cm too far: warning names that pair');

// The whole box turned 30° about up and moved (a new room / Quest anchor): the same box coordinates give the moved holes
{
  const a = Math.PI / 6, c = Math.cos(a), s = Math.sin(a), T = [0.3, -0.1, 0.2];
  const mv = p => [c * p[0] + s * p[2] + T[0], p[1] + T[1], -s * p[0] + c * p[2] + T[2]];
  const g = boxFrame(mv(AL), mv(AM), mv(TOP), mv(eye), extra);
  ok(mmOf(g.holes.low.p, mv(LOW)) < 1e-6 && mmOf(g.holes.tam.p, mv(TAM)) < 1e-6, 'box moved + turned 30°: LOW / TOP-AM move with it (box coordinates)');
}

// ---------- which hole pair each position uses ----------
ok(['flex90', 'ext', 'valgus', 'fig4'].every(id => siteFor(id, f0) === 'front'), 'no extra holes: every position on AL + AM (as v24)');
ok(siteFor('flex90', f) === 'front' && siteFor('ext', f) === 'top' && siteFor('valgus', f) === 'top' && siteFor('fig4', f) === 'low',
  'with LOW + TOP-AM: 90° front, extension + valgus TOP, figure-of-4 LOW');
ok(siteFor('ext', boxFrame(AL, AM, TOP, eye, { low: extra.low })) === 'front' && siteFor('fig4', boxFrame(AL, AM, TOP, eye, { tam: extra.tam })) === 'front',
  'a position needs BOTH holes of its pair');
ok(sitePair(f, 'low').al === f.holes.low.p && sitePair(f, 'low').am === f.holes.al.p && sitePair(f0, 'top') === null, 'LOW pair: LOW = AL portal, AL = AM portal');

// ---------- placements ----------
const pF = kneePlacement(f, tib), pT = kneePlacement(f, tib, PORTAL_DEFAULT_MM, 'top'), pL = kneePlacement(f, tib, PORTAL_DEFAULT_MM, 'low');
ok(pF.site === 'front' && pF.handedOK && mmOf(pF.portals.al, AL) < 1 && mmOf(pF.portals.am, AM) < 1, 'front: portals on AL / AM (as v24)');
for (const [n, p] of [['front', pF], ['top', pT], ['low', pL]]) ok(near(det(p.R), 1, 1e-5), `${n}: proper rotation (det ${det(p.R).toFixed(6)})`);
// supine: front of the knee up, AL portal in TOP, AM portal in TOP-AM, leg level, femur away from you (foot toward you)
ok(mmOf(pT.portals.al, TOP) < 1 && mmOf(pT.portals.am, TAM) < 1 && !pT.warn, `top: AL portal in TOP (${pT.errMM.al.toFixed(2)} mm), AM portal in TOP-AM (${pT.errMM.am.toFixed(2)} mm)`);
const antT = rot(pT.R, tib.e1), upT = rot(pT.R, tib.u), medT = rot(pT.R, tib.e2);
ok(near(antT[1], 1, 1e-5), 'top: front of the knee points UP (lying on its back)');
ok(near(upT[1], 0, 1e-5) && near(upT[2], -1, 1e-5), 'top: tibia level, its proximal end away from you (femur goes into the box)');
ok(near(medT[0], 1, 1e-5), 'top: medial = TOP -> TOP-AM (same side as AM)');
ok(dirWords(f, upT.map(v => -v)) === 'toward you', 'top: "foot points toward you"');
ok(/lying on its back/.test(pT.text) && /AL portal in TOP, AM portal in TOP-AM/.test(pT.text), 'top text: ' + pT.text);
// figure-of-4: front of the knee toward you, medial UP (lateral side down), AL portal in LOW, AM portal in AL
ok(mmOf(pL.portals.al, LOW) < 1 && mmOf(pL.portals.am, AL) < 1, `low: AL portal in LOW (${pL.errMM.al.toFixed(2)} mm), AM portal in AL (${pL.errMM.am.toFixed(2)} mm)`);
const antL = rot(pL.R, tib.e1), medL = rot(pL.R, tib.e2), upL = rot(pL.R, tib.u);
ok(near(antL[2], 1, 1e-5) && near(medL[1], 1, 1e-5), 'low: front of the knee toward you, medial straight up = lying on its lateral side');
ok(dirWords(f, upL.map(v => -v)) === 'to your right', 'low: foot points toward the AM side (to your right), as the shin crosses in figure-of-4');
const sL = sideOf(pL, f);
ok(sL.sideDeg < 0.01 && sL.lowIdealMM < 0.01, `low: ${sL.sideDeg.toFixed(2)}° off lying on its side, LOW ${sL.lowIdealMM.toFixed(2)} mm from straight below AL`);
// LOW cut 20° off (swung toward the AM side): the knee follows the holes, 20° off lying
{
  const a = 20 * Math.PI / 180, low2 = [sp * Math.sin(a), 1 - sp * Math.cos(a), 0];
  const f2 = boxFrame(AL, AM, TOP, eye, { low: toBox(f0, low2) }), p2 = kneePlacement(f2, tib, PORTAL_DEFAULT_MM, 'low'), s2 = sideOf(p2, f2);
  ok(near(s2.sideDeg, 20, 0.2) && s2.lowIdealMM > 15, `LOW 20° off straight below: knee ${s2.sideDeg.toFixed(1)}° off lying, LOW ${s2.lowIdealMM.toFixed(0)} mm from the ideal spot`);
}
// TOP-AM cut BEHIND TOP instead (leg runs left-right): still a valid supine knee, foot to your left
{
  const f3 = boxFrame(AL, AM, TOP, eye, { tam: toBox(f0, [0, 1.03, -0.04 - sp]) }), p3 = kneePlacement(f3, tib, PORTAL_DEFAULT_MM, 'top');
  const foot = rot(p3.R, tib.u).map(v => -v);
  // right knee, you on its lateral side (AL nearer you): the head is to your left, the foot to your right
  ok(near(rot(p3.R, tib.e1)[1], 1, 1e-5) && mmOf(p3.portals.am, f3.holes.tam.p) < 1 && dirWords(f3, foot) === 'to your right',
    `TOP-AM behind TOP (you stand on the lateral side): lying on its back, foot ${dirWords(f3, foot)}`);
}

// ---------- moving between hole pairs ----------
{
  const b0 = blendPlacement(pF, pT, 0), b1 = blendPlacement(pF, pT, 1), bh = blendPlacement(pF, pT, 0.5);
  ok(b0.R === pF.R && b1 === pT, 'blend: k = 0 is where it was, k = 1 is the new place');
  const mid = p => p.portals.al.map((v, i) => (v + p.portals.am[i]) / 2);
  const want = mid(pF).map((v, i) => (v + mid(pT)[i]) / 2);
  ok(near(det(bh.R), 1, 1e-5) && mmOf(mid(bh), want) < 1e-6, 'blend half way: proper rotation, portal midpoint half way along a straight line');
  ok(near(mmOf(bh.portals.al, bh.portals.am), sp * 1000, 1e-3) && mmOf(room(bh, bh.scan.al), bh.portals.al) < 1e-9, 'blend keeps the knee rigid (portal spacing unchanged)');
  let maxStep = 0, prev = pF;
  for (let k = 0.05; k <= 1.0001; k += 0.05) { const b = blendPlacement(pF, pL, k); maxStep = Math.max(maxStep, mmOf(b.portals.al, prev.portals.al)); prev = b; }
  ok(maxStep < 12, `front -> low in 20 steps: AL portal moves at most ${maxStep.toFixed(1)} mm per step (smooth, no jump)`);
}
for (const R of [pF.R, pT.R, pL.R, [-1, 0, 0, 0, -1, 0, 0, 0, 1], [1, 0, 0, 0, -1, 0, 0, 0, -1]]) {
  const back = matOf(quatOf(R));
  ok(back.every((v, i) => near(v, R[i], 1e-5)), 'quaternion round trip ' + R.map(v => v.toFixed(2)).join(','));
}

// ---------- fulcrum lock finds the new holes ----------
{
  const lock = new HoleLock(), d = [0, 0, -1], H = [LOW[0], LOW[1], LOW[2] + 0.2];
  const r = lock.step(H, d, 0.23, f, () => false);
  ok(r.id === 'low' && near(r.f.depth, 0.03, 1e-9), 'rod straight into LOW: locked, depth 30 mm');
  const lk2 = new HoleLock(), r2 = lk2.step([TAM[0], TAM[1] + 0.2, TAM[2]], [0, -1, 0], 0.22, f, () => false);
  ok(r2.id === 'tam', 'rod straight down into TOP-AM: locked');
  ok(new HoleLock().step(H, d, 0.23, f0, () => false).id === null, 'no LOW hole calibrated: nothing to lock into there');
  ok(lock.step(H, d, 0.23, f0, () => false).id === null, 'instrument in LOW, then LOW forgotten: it simply leaves the hole (no crash)');
  ok(depthText('low', r.f, 'AL portal') === 'in LOW (AL portal), depth 3.0 cm (30 mm)', 'depth line names the portal: ' + depthText('low', r.f, 'AL portal'));
}

// ---------- settings ----------
const D = defaults().box.cal.extra;
ok(D.lowHas === false && D.tamHas === false && D.low.length === 3 && D.tam.length === 3, 'settings.box.cal.extra default: no LOW / TOP-AM');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);

// Node test: DISEASE PLAN phase 2, ACL pathology (js/aclmath.js) on the real atlas bands.   node tests/acl.test.mjs
// Reads models/atlas/acl.json (bands fitted by tools/parts/acl.mjs) and bone_sdf.bin (femur, tibia as built). The probe
// hook is driven by hand: its leg across the band, moved toward it in 0.3 mm steps.
import fs from 'fs';
import zlib from 'zlib';
import { parseSDF } from '../js/sdf.js';
import { ACL_CASES, ACL_TRACK, AclModel, Band, buildAcl, aclCaseById, blendPt, blendDir, unblendDir, tentShape } from '../js/aclmath.js';

let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const DT = 1 / 72;
const add = (a, b) => a.map((x, i) => x + b[i]), sub = (a, b) => a.map((x, i) => x - b[i]), mul = (a, k) => a.map(x => x * k);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(...a), unit = a => mul(a, 1 / len(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const perp = (v, T) => sub(v, mul(T, dot(v, T)));
const mm = x => (x * 1000).toFixed(1);

const info = JSON.parse(fs.readFileSync(new URL('../models/atlas/acl.json', import.meta.url)));
const raw = zlib.gunzipSync(fs.readFileSync(new URL('../models/atlas/bone_sdf.bin', import.meta.url)));
const BF = parseSDF(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)).fields;
const hard = p => Math.min(BF.tibia.dist(p[0], p[1], p[2]), BF.femur.dist(p[0], p[1], p[2]));
const { up, ant, med } = info;

// ---------- 1. the fitted bands ----------
const A = new Band(info.acl), P = new Band(info.pcl);
ok(info.acl.rings.length === 21 && A.L > 0.018 && A.L < 0.04 && P.L > A.L,
  `bands: ACL ${mm(A.L)} mm, PCL ${mm(P.L)} mm (21 rings each)`);
const mid = A.at(0.5);
ok(mid.a * 2 > 0.007 && mid.a * 2 < 0.013 && mid.b * 2 > 0.003 && mid.b * 2 < 0.008, `ACL middle ${mm(2 * mid.a)} × ${mm(2 * mid.b)} mm (real ACL about 10 × 5 mm)`);
ok(Math.abs(hard(info.acl.tib)) < 0.0003 && Math.abs(hard(info.acl.fem)) < 0.0003 && hard(A.at(0.5).c) > 0.002,
  `footprints on the bone (${mm(hard(info.acl.tib))} / ${mm(hard(info.acl.fem))} mm), middle clear (${mm(hard(A.at(0.5).c))} mm)`);
ok(info.checks.aclInFrontMM > 15 && info.checks.aclMoreLateralMM > 5, `ACL tibial footprint ${info.checks.aclInFrontMM} mm in front of the PCL's, femoral ${info.checks.aclMoreLateralMM} mm more lateral`);
ok(Math.abs(A.paramOf(A.at(0.3).c) - 0.3) < 0.01 && A.paramOf(add(A.at(0).c, mul(A.at(0).T, -0.002))) < 0, 'paramOf finds t (and runs on past the ends)');

// ---------- 2. built cases ----------
const built = {};
for (const c of ACL_CASES) built[c.id] = buildAcl(c, info, { hard });
ok(ACL_CASES.length === 5 && aclCaseById('nope').id === 'intact' && built.intact.geo === null && built.intact.pieces[0].kind === 'tent',
  `${ACL_CASES.length} cases; intact = the atlas band itself (one taut piece)`);
const volOf = g => { let v = 0; const Q = g.pos, I = g.idx; for (let t = 0; t < I.length; t += 3) { const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
  v += Q[a] * (Q[b + 1] * Q[c + 2] - Q[b + 2] * Q[c + 1]) - Q[a + 1] * (Q[b] * Q[c + 2] - Q[b + 2] * Q[c]) + Q[a + 2] * (Q[b] * Q[c + 1] - Q[b + 1] * Q[c]); } return v / 6; };
for (const id of ['acl_mid', 'acl_fem', 'acl_partial', 'acl_chronic']) {
  const b = built[id], g = b.geo, n = g.pos.length / 3;
  let bad = 0, inBone = 0;
  for (let i = 0; i < g.idx.length; i++) if (g.idx[i] >= n) bad++;
  for (let i = 0; i < n; i++) { const pc = b.pieces[g.piece[i]]; if (pc.kind === 'hinge' && g.u[i] > 0.15 && hard([g.pos[3 * i], g.pos[3 * i + 1], g.pos[3 * i + 2]]) < 0) inBone++; }
  const vol = volOf(g) * 1e9;
  ok(n < 6000 && !bad && vol > 300 && inBone === 0 && g.col.every(x => x >= 0 && x <= 1),
    `${id}: ${n} vertices, ${g.idx.length / 3} triangles, faces outward (${vol.toFixed(0)} mm³), turned stumps out of bone`);
}
{
  const b = built.acl_mid, [t, f] = b.pieces;
  const gap = len(sub(t.free, f.free));
  ok(t.kind === 'hinge' && f.kind === 'hinge' && t.fw === 0 && f.fw === 1 && gap > 0.004,
    `midsubstance: tibial stump ${mm(len(sub(t.free, t.A)))} mm, femoral stump ${mm(len(sub(f.free, f.A)))} mm, ends ${mm(gap)} mm apart`);
  const fallFwd = dot(sub(t.free, A.at(0.53).c), ant), fallDown = dot(sub(f.free, A.at(0.68).c), up);
  ok(fallFwd > 0.002 && fallDown < -0.0015, `tibial stump fell ${mm(fallFwd)} mm forward, femoral stump hangs ${mm(-fallDown)} mm down`);
  const red = i => b.geo.col[3 * i + 1] < 0.8;
  let endRed = 0, endN = 0, baseRed = 0, baseN = 0;
  for (let i = 0; i < b.geo.u.length; i++) { if (b.geo.u[i] > 0.9) { endN++; if (red(i)) endRed++; } else if (b.geo.u[i] < 0.3 && b.geo.u[i] >= 0) { baseN++; if (red(i)) baseRed++; } }
  ok(endRed / endN > 0.5 && baseRed / baseN < 0.3, `acute: torn ends bloody (${(100 * endRed / endN).toFixed(0)} % red), attached parts mostly white (${(100 * baseRed / baseN).toFixed(0)} %)`);
}
{
  const b = built.acl_fem, p = b.pieces[0], wall = info.acl.fem, Pc = P.at(p.onPcl.t);
  const off = len(perp(sub(p.free, Pc.c), Pc.T)) - Math.max(Pc.a, Pc.b);
  ok(p.kind === 'hinge' && len(sub(p.free, wall)) > 0.006 && off < 0.003, `femoral avulsion: free end ${mm(len(sub(p.free, wall)))} mm from its wall, lies on the PCL (${mm(off)} mm off its surface)`);
  let wisps = 0, other = 0;
  for (let i = 0; i < b.geo.u.length; i++) {
    const q = [b.geo.pos[3 * i], b.geo.pos[3 * i + 1], b.geo.pos[3 * i + 2]];
    if (len(sub(q, wall)) < 0.003) { if (b.pieces[b.geo.piece[i]].id === 'wall') wisps++; else other++; }
  }
  ok(wisps > 50 && other === 0, `empty lateral wall: only ${wisps} wisp vertices within 3 mm of the femoral footprint, no ligament`);
}
{
  const b = built.acl_chronic, p = b.pieces[0], Q = p.onPcl.Q, Pc = P.at(p.onPcl.t);
  let near = 0;
  for (let i = 0; i < b.geo.u.length; i++) if (len(sub([b.geo.pos[3 * i], b.geo.pos[3 * i + 1], b.geo.pos[3 * i + 2]], info.acl.fem)) < 0.004) near++;
  ok(p.kind === 'tent' && len(perp(sub(Q, Pc.c), Pc.T)) < Math.max(Pc.a, Pc.b) && near === 0 && p.fwQ > 0.3 && p.fwQ < 0.95,
    `chronic: remnant ends on the PCL (t ${p.onPcl.t.toFixed(2)}), lateral wall empty, PCL end follows the femur ${(100 * p.fwQ).toFixed(0)} %`);
  ok(b.geo.col[0] > 0.9 && b.geo.col[2] < b.geo.col[0], 'chronic: pale (no fresh blood)');
}
{
  const b = built.acl_partial, ids = b.pieces.map(p => `${p.id}:${p.kind}`).join(' ');
  ok(ids === 'pl:tent amT:hinge amF:hinge', `partial tear pieces: ${ids}`);
  const pl = b.pieces[0].line[10].c, am = b.pieces[1].line[0].c;
  ok(dot(sub(b.pieces[1].line[3].c, b.pieces[0].line[3].c), ant) > 0.001, 'AM bundle lies in front of the PL bundle (at the tibia)');
}

// ---------- 3. probing ----------
/** Hook leg 4 mm across the line at X (lateral = T × n), `gap` before the surface on the −n side. */
function hookAcross(X, T, n, r, gap = 0.001) {
  const lat = unit(cross(T, n)), c = sub(X, mul(n, r + ACL_TRACK.rHook + gap));
  return { corner: sub(c, mul(lat, 0.002)), tip: add(c, mul(lat, 0.002)) };
}
/** Move the hook by d (m) in 0.3 mm steps; events. F = femur move (or null). */
function drag(M, g, d, F = null, ev = []) {
  const n = Math.max(1, Math.ceil(len(d) / 0.0003)), st = mul(d, 1 / n);
  for (let i = 0; i < n; i++) { g = { tip: add(g.tip, st), corner: add(g.corner, st) }; ev.push(...M.update(g, DT, F)); }
  return { g, ev };
}
const wait = (M, g, secs, F = null) => { const ev = []; for (let t = 0; t < secs; t += DT) ev.push(...M.update(g, DT, F)); return ev; };
const kinds = ev => ev.map(e => e.kind).join(',');
const rOf = (f, n) => 1 / Math.hypot(dot(n, f.U) / f.a, dot(n, f.W) / f.b);

// intact: hook behind the middle, pull forward
{
  const M = new AclModel(aclCaseById('intact'), built.intact), f = A.at(0.5), n = unit(perp(ant, f.T));
  let g = hookAcross(f.c, f.T, n, rOf(f, n));
  ok(!M.update(g, DT).length && !M.holding(), 'intact: hook 1 mm behind the ACL: no touch yet');
  let r = drag(M, g, mul(n, 0.0025));
  ok(kinds(r.ev).startsWith('hook') && M.holding() && M.pieces[0].maxMM > 0.8, `intact: hooked, pulled forward: moves ${M.pieces[0].maxMM.toFixed(1)} mm`);
  r = drag(M, r.g, mul(n, 0.002), null, r.ev);
  const e = r.ev.find(x => x.kind === 'end');
  ok(e && e.end === 'firm' && M.taut === 2.5 && M.pieces[0].maxMM <= 2.51, `intact: TAUT, firm end point at ${M.pieces[0].maxMM.toFixed(2)} mm (events ${kinds(r.ev)})`);
  r = drag(M, r.g, mul(n, 0.004), null, r.ev);
  ok(kinds(r.ev).includes('slip') && !M.holding(), 'intact: pulled 3 mm past the end point: the hook slips off');
  wait(M, r.g, 0.4);
  ok(len(M.pieces[0].D) < 0.0001, `intact: springs back (${mm(len(M.pieces[0].D))} mm after 0.4 s)`);
  // pushed from the front: it moves backward (one-sided contact: the side the hook came from)
  M.reset();
  const n2 = mul(n, -1);
  let g2 = hookAcross(f.c, f.T, n2, rOf(f, n2));
  const r2 = drag(M, g2, mul(n2, 0.003));
  ok(M.holding() && dot(M.pieces[0].D, n2) > 0.0015, `intact: pushed from the front it gives backward (${mm(dot(M.pieces[0].D, n2))} mm)`);
  const r3 = drag(M, r2.g, mul(n2, -0.004), null, r2.ev);
  ok(kinds(r3.ev).endsWith('release') && !M.holding(), 'intact: hook backed off = let go');
  // hook beside the band (lateral miss): no touch
  M.reset();
  const lat = unit(cross(f.T, n)), g4 = hookAcross(add(f.c, mul(lat, f.a + 0.004)), f.T, n, rOf(f, n));
  const r4 = drag(M, g4, mul(n, 0.004));
  ok(!r4.ev.length && !M.holding(), 'intact: hook passing beside the band: no touch');
}

// midsubstance: hook the tibial stump, push it 8 mm: LAX, no end point; it stays; settles back slowly
{
  const b = built.acl_mid, M = new AclModel(aclCaseById('acl_mid'), b), p = M.pieces[0], s = p.line[7];
  const n = unit(perp(mul(ant, -1), s.T));      // from the front: push the fallen stump back up
  const r = drag(M, hookAcross(s.c, s.T, n, rOf(s, n)), mul(n, 0.003));
  ok(kinds(r.ev).startsWith('hook') && r.ev.some(e => e.kind === 'lax') && !r.ev.some(e => e.kind === 'end' || e.kind === 'slip'),
    `midsubstance: tibial stump hooked and pushed: LAX, no end point (moved ${M.movedMM(p).toFixed(1)} mm, events ${kinds(r.ev)})`);
  ok(M.movedMM(p) > 6 && M.pieces[1].ang === 0, `midsubstance: the tibial stump's end moved ${M.movedMM(p).toFixed(1)} mm; the femoral stump stays`);
  const r2 = drag(M, r.g, mul(n, -0.004)); const after = M.movedMM(p);
  ok(kinds(r2.ev).includes('release') && after > 0.5 * p.maxMM, `midsubstance: let go: it stays nearly where left (${after.toFixed(1)} mm)`);
  wait(M, null, 4);
  ok(M.movedMM(p) < 0.5, `midsubstance: settles back to where it lay (${M.movedMM(p).toFixed(2)} mm after 4 s)`);
  // the femoral stump: pushed from below it lifts (the hook reaches it)
  const q = M.pieces[1], sq = q.line[8], nq = unit(perp(up, sq.T));
  const r3 = drag(M, hookAcross(sq.c, sq.T, nq, rOf(sq, nq)), mul(nq, 0.002));
  ok(r3.ev[0] && r3.ev[0].piece === 'fem' && M.holding() === q && M.movedMM(q) > 2.5, `midsubstance: femoral stump lifted ${M.movedMM(q).toFixed(1)} mm (${kinds(r3.ev)})`);
}

// femoral avulsion: lift the stump back to its wall (the hand steers toward the wall as the stump turns)
{
  const b = built.acl_fem, M = new AclModel(aclCaseById('acl_fem'), b), p = M.pieces[0], s = p.line[9];
  let n = unit(perp(sub(p.wall, p.free), s.T)), g = hookAcross(s.c, s.T, n, rOf(s, n));
  const ev = [];
  for (let i = 0; i < 60 && !p.reached; i++) {
    const end = M.movePt(p, p.free, 1);
    n = unit(sub(p.wall, end));
    g = { tip: add(g.tip, mul(n, 0.0003)), corner: add(g.corner, mul(n, 0.0003)) };
    ev.push(...M.update(g, DT));
  }
  const w = ev.find(e => e.kind === 'wall');
  ok(w && p.reached && w.mm <= ACL_TRACK.wallMM, `femoral avulsion: lifted ${M.movedMM(p).toFixed(1)} mm: the end reaches the wall (${w ? w.mm.toFixed(1) : '?'} mm off) (events ${kinds(ev)})`);
  ok(ev.some(e => e.kind === 'lax'), 'femoral avulsion: LAX');
  ev.push(...wait(M, null, 0.2));
  ok(kinds(ev).endsWith('release') && M.movedMM(p) > 0.7 * p.maxMM, 'femoral avulsion: let go, it stays up for a moment (then falls back slowly)');
}

// partial: the PL bundle has a soft end point at 5 mm; the AM stumps move freely
{
  const b = built.acl_partial, M = new AclModel(aclCaseById('acl_partial'), b), pl = M.pieces[0], s = pl.line[10];
  const n = unit(perp(mul(ant, -1), s.T));     // from the front (the AM stumps lie in front): push the PL bundle back
  // the hook comes from behind (posterior) so it meets the PL bundle, not the AM stumps in front of it
  const nb = mul(n, -1);
  const r = drag(M, hookAcross(s.c, s.T, nb, rOf(s, nb)), mul(nb, 0.008));
  const e = r.ev.find(x => x.kind === 'end');
  ok(M.on === null || M.on.p === pl, `partial: the hook from behind meets the PL bundle (${kinds(r.ev)})`);
  ok(e && e.end === 'soft' && pl.maxMM >= 4.9 && pl.maxMM <= 5.01 && r.ev.some(x => x.kind === 'lax'),
    `partial: PL bundle LAX, soft end point at ${pl.maxMM.toFixed(1)} mm`);
}

// chronic: lax, soft end point at 6 mm
{
  const b = built.acl_chronic, M = new AclModel(aclCaseById('acl_chronic'), b), p = M.pieces[0], s = p.line[8];
  const n = unit(perp(ant, s.T));
  const r = drag(M, hookAcross(s.c, s.T, n, rOf(s, n)), mul(n, 0.01));
  const e = r.ev.find(x => x.kind === 'end');
  ok(e && e.end === 'soft' && p.maxMM > 5.9 && r.ev.some(x => x.kind === 'lax'), `chronic: LAX (false continuity), soft end point at ${p.maxMM.toFixed(1)} mm`);
}

// ---------- 4. knee positions (box mode): the femur moved, the hook in the moved frame ----------
{
  const ax = unit([0.2, 0.1, 1]), ang = 0.5, c = Math.cos(ang), s = Math.sin(ang), k = ax;
  const R = [[c + k[0] * k[0] * (1 - c), k[0] * k[1] * (1 - c) - k[2] * s, k[0] * k[2] * (1 - c) + k[1] * s],
    [k[1] * k[0] * (1 - c) + k[2] * s, c + k[1] * k[1] * (1 - c), k[1] * k[2] * (1 - c) - k[0] * s],
    [k[2] * k[0] * (1 - c) - k[1] * s, k[2] * k[1] * (1 - c) + k[0] * s, c + k[2] * k[2] * (1 - c)]];
  const piv = info.acl.fem, tr = sub(piv, [0, 1, 2].map(r => dot(R[r], piv)));
  const F = [R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, tr[0], tr[1], tr[2], 1];
  const v = [0.3, -0.2, 0.9], back = unblendDir(F, blendDir(F, v, 0.4), 0.4);
  ok(len(sub(back, v)) < 1e-9 && len(sub(blendPt(F, piv, 1), piv)) < 1e-9, 'blend: direction undone exactly; the pivot stays');
  const M = new AclModel(aclCaseById('intact'), built.intact), L = M.lineNow(M.pieces[0], F), f = L[10];
  const n = unit(perp(ant, f.T));
  const r = drag(M, hookAcross(f.c, f.T, n, rOf(f, n)), mul(n, 0.004), F);
  ok(r.ev.some(e => e.kind === 'end') && M.pieces[0].maxMM <= 2.51 && dot(blendDir(F, M.pieces[0].D, 0.5), n) > 0.0015,
    `knee moved (femur turned ${(ang * 180 / Math.PI).toFixed(0)}°): hooked in the moved knee, taut at ${M.pieces[0].maxMM.toFixed(1)} mm, moves the way it is pulled`);
}
ok(tentShape(0.5, 0.5) === 1 && tentShape(0, 0.5) === 0 && tentShape(1.2, 0.5) === 0 && tentShape(0.25, 0.5) > 0.5, 'tent shape: 1 where held, 0 at the footprints');

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);

// Node test: DISEASE PLAN phase 1, meniscal tears (js/tearmath.js) on the real atlas menisci.   node tests/tear.test.mjs
// Reads models/atlas/joint_sdf.bin (meniscus fields), manifest.json (polar frames + profiles) and tears/tears.json
// (what the builder made). The probe hook is driven by hand: tip pressed into a torn piece, then moved.
import fs from 'fs';
import zlib from 'zlib';
import { parseSDF } from '../js/sdf.js';
import { TEAR_GEOS, TEAR_CASES, TEAR_TRACK, Tear, caseById, cutDist, fragmentsOf } from '../js/tearmath.js';
import { profileSampler, toPolar, fromPolar } from '../js/menwarp.js';

let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const f1 = x => (x * 1000).toFixed(1);
const DT = 1 / 72, D2R = Math.PI / 180;
const add = (a, b) => a.map((x, i) => x + b[i]), sub = (a, b) => a.map((x, i) => x - b[i]), mul = (a, k) => a.map(x => x * k);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(...a), unit = a => mul(a, 1 / len(a));

const buf = zlib.gunzipSync(fs.readFileSync(new URL('../models/atlas/joint_sdf.bin', import.meta.url)));
const F = parseSDF(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)).fields;
const man = JSON.parse(fs.readFileSync(new URL('../models/atlas/manifest.json', import.meta.url)));
const info = JSON.parse(fs.readFileSync(new URL('../models/atlas/tears/tears.json', import.meta.url)));
const FIELD = { medial_meniscus: F.meniscus_m, lateral_meniscus: F.meniscus_l };

// ---------- 1. what the builder made ----------
for (const id of Object.keys(TEAR_GEOS)) {
  const g = info.geos[id], file = new URL('../models/atlas/tears/' + (g ? g.file : 'x'), import.meta.url);
  ok(g && fs.existsSync(file) && fs.statSync(file).size === g.bytes && g.stats.bridgeTris === 0 && g.stats.slitOpenPct >= 95 &&
    g.stats.devMedMM <= 0.05 && g.triangles <= 30000,
  `${id}: built (${g && g.triangles} triangles, ${g && (g.bytes / 1024).toFixed(0)} KB, slit open ${g && g.stats.slitOpenPct} %, ` +
    `shape off ${g && g.stats.devMedMM} mm median away from the cut)`);
}
ok(TEAR_CASES.every(c => !c.geo || TEAR_GEOS[c.geo]) && caseById('nope').id === 'none', `${TEAR_CASES.length} cases, each on a built tear`);
const s1 = info.geos.mm_bucket.size, s2 = info.geos.mm_long.size;
ok(s1.lengthMM > 30 && s1.lengthMM < 50 && s2.lengthMM > 8 && s2.lengthMM < 16 && s2.fromRimMM <= 5,
  `sizes: bucket handle ${s1.lengthMM} mm long, stable longitudinal ${s2.lengthMM} mm (${s2.fromRimMM} mm from the rim)`);

/** A Tear for a case, like js/disease.js makes it. */
function tearOf(caseId, warp = null) {
  const c = caseById(caseId), G = { ...TEAR_GEOS[c.geo], hc: info.geos[c.geo].hc }, M = man.menisci, fr = M[G.key].frame;
  const o = M[G.key === 'medial_meniscus' ? 'lateral_meniscus' : 'medial_meniscus'].frame;
  const field = b => FIELD[G.key].dist(b[0], b[1], b[2]);
  return new Tear({ caseDef: c, geo: G, frame: fr, profile: M[G.key].profile, field, warp: () => warp, notch: fr.c.map((x, i) => (x + o.c[i]) / 2) });
}
/** From an inside point, along dir until out of the meniscus: the surface point. */
function surface(T, p, dir) {
  let q = p;
  for (let i = 0; i < 400 && T.dist(q) < 0; i++) q = add(q, mul(dir, 0.0001));
  return q;
}
/** Hook pressed `depth` into the surface point S (normal n): tip inside, bend 5 mm out along n. */
const hook = (S, n, depth = 0.001) => ({ tip: sub(S, mul(n, depth)), corner: add(S, mul(n, 0.005)) });
/** Move the hook by d (m) in steps of 0.3 mm, collecting events. */
function drag(T, g, d, ev = []) {
  const n = Math.ceil(len(d) / 0.0003), st = mul(d, 1 / n);
  for (let i = 0; i < n; i++) { g = { tip: add(g.tip, st), corner: add(g.corner, st) }; ev.push(...T.update(g, DT)); }
  return { g, ev };
}
const kinds = ev => ev.map(e => e.kind).join(',');

// ---------- 2. cut and weights (bucket handle) ----------
let T = tearOf('mm_bucket');
const G = T.G, Fr = T.F, prof = profileSampler(man.menisci.medial_meniscus.profile);
{
  const th = 170 * D2R, q = prof(th), r = q.rin + G.s * (q.rout - q.rin), h = q.hb + 0.5 * ((q.hin + q.hout) / 2 - q.hb);
  const inCut = fromPolar(Fr, [th, r, h]), rim = fromPolar(Fr, [th, r + 0.002, h]), inner = fromPolar(Fr, [th, r - 0.003, h]);
  ok(cutDist(G, Fr, prof, inCut) < 0 && cutDist(G, Fr, prof, rim) > 0 && cutDist(G, Fr, prof, inner) > 0,
    'cut: the slit is at s = 0.72 (inside it < 0, 2 mm toward the rim and 3 mm inward > 0)');
  ok(Math.abs(T.weights(inner)[0] - 1) < 1e-9 && T.weights(rim)[0] === 0, 'weights: inner fragment 1, rim 0');
  const te = (G.th[0] + 8) * D2R, qe = prof(te), end = fromPolar(Fr, [te, qe.rin + 0.3 * (qe.rout - qe.rin), h]);
  ok(T.weights(end)[0] > 0 && T.weights(end)[0] < 0.5, `weights fade at the ends (held there): ${T.weights(end)[0].toFixed(2)} at 8° from the end`);
  ok(fragmentsOf(caseById('lm_radial'), TEAR_GEOS.lm_radial).length === 2 && fragmentsOf(caseById('mm_root'), TEAR_GEOS.mm_root).length === 1,
    'pieces: radial tear 2 edges, root tear 1 free end');
}

// ---------- 3. bucket handle: hook it, pull it into the notch, it stays; push it back = reduced ----------
const mid = T.restMid(), up = Fr.u;
let S = surface(T, mid, up), g = hook(S, up);
let ev = T.update(g, DT);
ok(kinds(ev) === 'grab' && T.holding() && T.holding().id === 'inner', `hook pressed 1 mm into the top of the inner fragment: ${kinds(ev)}`);
const toNotch = unit((v => sub(v, mul(up, dot(v, up))))(sub(T.notch, mid)));
let r = drag(T, g, mul(toNotch, 0.010));
g = r.g; ev = r.ev;
let st = T.status();
ok(st.mm > 6 && st.mm < 10 && /unstable/.test(kinds(ev)), `pulled 10 mm toward the notch: fragment moved ${st.mm.toFixed(1)} mm (friction 0.85), events ${kinds(ev)}`);
/** A point of the inner fragment near the cut (s = 0.65), mid height: after a big pull its place is empty. */
const nearCut = Tr => { const th = Tr.polar(Tr.restMid()).th, q = prof(th); return fromPolar(Fr, [th, q.rin + (G.s - 0.17) * (q.rout - q.rin), Tr.polar(Tr.restMid()).h]); };
const p0 = T.movePoint(mid, T.weights(mid, [])), dMoved = T.dist(p0), dEmpty = T.dist(nearCut(T));
ok(T.field(nearCut(T)) < 0 && dMoved < -0.0005 && dEmpty > 0.0015, `stop rule sees the moved piece (${f1(dMoved)} mm inside) and its empty place near the cut (${f1(dEmpty)} mm)`);
{ // the rim wall next to the empty place: a point 0.5 mm in front of the rim (s just below the cut) is near a surface
  const th = 170 * D2R, q = prof(th), rr = q.rin + (G.s - 0.05) * (q.rout - q.rin), h = q.hb + 0.5 * ((q.hin + q.hout) / 2 - q.hb);
  const p = fromPolar(Fr, [th, rr, h]), d = T.dist(p);
  ok(d > 0 && d < 0.0015, `in the empty place, ${f1(0.05 * (q.rout - q.rin))} mm from the rim wall: distance ${f1(d)} mm (the rim is there)`);
}
const held = T.holding();
ok(T.dist(p0, held) > 0.001, `box mode leaves the held piece out (distance there ${f1(T.dist(p0, held))} mm)`);
r = drag(T, g, mul(up, 0.002)); g = r.g;
ok(/release/.test(kinds(r.ev)) && !T.holding(), 'hook lifted 2 mm: let go');
const before = T.status().mm;
for (let i = 0; i < 72; i++) T.update(null, DT);
ok(Math.abs(T.status().mm - before) < 1e-6, `bucket handle STAYS where it was left (${T.status().mm.toFixed(1)} mm after 1 s)`);
// push it back: hook the top of the moved fragment again and slide toward the rim
S = surface(T, p0, up); g = hook(S, up);
ev = T.update(g, DT);
ok(/grab/.test(kinds(ev)), 'hooked the displaced fragment again');
r = drag(T, g, mul(toNotch, -T.status().mm / 1000 / 0.85));
ok(/reduced/.test(kinds(r.ev)) && T.status().mm < TEAR_TRACK.reducedMM, `pushed back: ${kinds(r.ev)} (${T.status().mm.toFixed(1)} mm from its place)`);
ok(T.grabs >= 2 && T.frags[0].maxMM > 6, `grabs ${T.grabs}, most moved ${T.frags[0].maxMM.toFixed(1)} mm`);

// ---------- 4. displaced bucket handle at the start ----------
T = tearOf('mm_bucket_disp');
st = T.status();
ok(st.mm > 8 && st.mm < 10 && T.wasDisplaced, `displaced case starts flipped toward the notch: ${st.mm.toFixed(1)} mm`);
ok(T.dist(nearCut(T)) > 0.0015, `its place is empty at the start (${f1(T.dist(nearCut(T)))} mm near the cut)`);
T.frags[0].D = [0, 0, 0]; T.changed(); T.reset();
ok(Math.abs(T.status().mm - st.mm) < 1e-9, 'Reset puts it back where the case starts');

// ---------- 5. stable longitudinal tear: moves < 3 mm, the hook slips off, it springs back ----------
T = tearOf('mm_long');
S = surface(T, T.restMid(), up); g = hook(S, up);
ev = T.update(g, DT);
r = drag(T, g, mul(unit(sub(T.notch, T.restMid())), 0.008));
ok(/grab/.test(kinds(ev)) && /slip/.test(kinds(r.ev)) && !/unstable/.test(kinds(r.ev)) && T.frags[0].maxMM <= 2.21,
  `stable tear: pulled 8 mm, moved at most ${T.frags[0].maxMM.toFixed(1)} mm, then the hook slipped off (${kinds(r.ev)})`);
for (let i = 0; i < 72; i++) T.update(null, DT);
ok(T.status().mm < 0.05 && !T.moved(), `springs back after 1 s (${T.status().mm.toFixed(2)} mm)`);
ok(T.dist(T.restMid()) < -0.001, 'back in place: the stop rule sees it as before');

// ---------- 6. constraints: a longitudinal piece cannot be pushed into the rim ----------
T = tearOf('mm_bucket');
S = surface(T, T.restMid(), up); g = hook(S, up); T.update(g, DT);
r = drag(T, g, mul(toNotch, -0.006));
{ const D = T.frags[0].D, rho = T.dirs(T.polar(T.restMid()).th).rho;
  ok(dot(D, rho) <= 0.0003 + 1e-8, `pushed 6 mm toward the rim: at most 0.3 mm (${(dot(D, rho) * 1000).toFixed(6)} mm, events ${kinds(r.ev)})`); }

// ---------- 7. flap tear: hook the tip, flip it out; it stays ----------
T = tearOf('mm_flap');
// the flap is thin near its free tip: take the point of the flap farthest from its hinge that is ≥ 0.6 mm deep, weight ≥ 0.9
let tip = null, tipD = 0, tipR = 0;
for (let dth = -10; dth <= 20; dth += 0.5) for (let dr = 0; dr <= 8; dr += 0.25) for (let h = -4; h <= 4; h += 0.25) {
  const th = (T.G.th0 + dth) * D2R, q = prof(th), b = fromPolar(Fr, [th, q.rin + dr / 1000, h / 1000]), d = T.field(b), rh = len(sub(b, T.flap.H));
  if (d < -0.0006 && T.weights(b)[0] >= 0.9 && rh > tipR) { tip = b; tipD = d; tipR = rh; }
}
ok(!!tip && tipR > 0.003, `the flap has body: a point ${f1(-tipD)} mm deep, ${f1(tipR)} mm from its hinge, weight ≥ 0.9`);
// hook it from below (the hook slipped under the thin free edge) and lift it up and toward the centre: it turns about its base
S = surface(T, tip, mul(up, -1)); g = hook(S, mul(up, -1));
ev = T.update(g, DT);
ok(/grab/.test(kinds(ev)) && T.holding().kind === 'hinge', `hooked the flap from below (${kinds(ev)})`);
const inward = unit((v => sub(v, mul(up, dot(v, up))))(sub(Fr.c, tip)));
r = drag(T, g, add(mul(up, 0.005), mul(inward, 0.002)));
const ang = T.frags[0].ang / D2R, fmm = T.status().mm;
ok(ang > 20 && fmm > 2, `flap turned ${ang.toFixed(0)}° about its base, tip moved ${fmm.toFixed(1)} mm`);
{ const tNow = T.movePoint(tip, T.weights(tip, []));
  ok(T.dist(tNow) < 0 && T.dist(tip) > 0, `the flap point is where the hook took it (${f1(T.dist(tNow))} mm), its old place empty (${f1(T.dist(tip))} mm)`); }
r = drag(T, r.g, mul(up, -0.002));   // hooked from below: let go = move the hook down, out of it
const angLet = T.frags[0].ang / D2R;
for (let i = 0; i < 72; i++) T.update(null, DT);
ok(!T.holding() && /release/.test(kinds(r.ev)) && angLet > 20 && Math.abs(T.frags[0].ang / D2R - angLet) < 0.01, `let go: the flap stays flipped (${angLet.toFixed(0)}°)`);

// ---------- 8. horizontal cleavage: hook between the leaves, lift the upper leaf (a local bump) ----------
T = tearOf('mm_horiz');
{
  const th = 160 * D2R, q = prof(th), hc = T.G.hc, P = T.polar(fromPolar(Fr, [th, q.rin + 0.001, 0]));
  // slit height at this angle, 1 mm in from the free edge: search the leaf (weight > 0) just above it
  let b = null;
  for (let h = -0.006; h < 0.006; h += 0.0001) { const x = fromPolar(Fr, [th, q.rin + 0.0012, h]); if (T.dist(x) < -0.0003 && T.weights(x)[0] > 0.3) { b = x; break; } }
  ok(!!b && hc && P, `found the upper leaf just above the cleavage at 160° (${b ? 'yes' : 'no'})`);
  if (b) {
    const n = unit(sub(fromPolar(Fr, [th, q.rin - 0.003, toPolar(Fr, b)[2]]), b));   // out through the free edge
    g = { tip: b, corner: add(b, mul(n, 0.005)) };
    ev = T.update(g, DT);
    r = drag(T, g, mul(up, 0.002));
    // the bump: same depth (s = 0.4) at the held angle and 35° away (about 9 mm along the meniscus there)
    const f = T.frags[0], at = t => { const qq = prof(t); return T.polar(fromPolar(Fr, [t, qq.rin + 0.4 * (qq.rout - qq.rin), toPolar(Fr, b)[2]])); };
    const wHere = T.weightOf(f, at(th)) / T.weightOf(f, at(th), null), wFar = T.weightOf(f, at(th - 35 * D2R)) / T.weightOf(f, at(th - 35 * D2R), null);
    ok(/grab/.test(kinds(ev)) && dot(f.D, up) > 0.0008, `lifted the upper leaf ${f1(dot(f.D, up))} mm (${kinds(ev)}${r.ev.length ? ',' + kinds(r.ev) : ''})`);
    ok(wHere > 0.99 && wFar < 0.5, `lift is a bump where it is held (bump ${wHere.toFixed(2)} there, ${wFar.toFixed(2)} 35° away)`);
    r = drag(T, r.g, mul(up, -0.006));
    ok(dot(T.frags[0].D, up) >= -1e-8, 'the leaf is not pushed down into the lower leaf');
  }
}

// ---------- 9. radial tear: pull one edge away = the gap opens; it springs back ----------
T = tearOf('lm_radial');
{
  const Fl = T.F, pl = profileSampler(man.menisci.lateral_meniscus.profile), th = (T.G.th0 - 4) * D2R, q = pl(th);
  const b = fromPolar(Fl, [th, q.rin + 0.0015, q.hb + 0.6 * (q.hin - q.hb)]), w = T.weights(b, []);
  ok(w[0] > 0.2 && w[1] === 0, `edge on the body side: weight ${w[0].toFixed(2)} (other edge 0)`);
  S = surface(T, b, Fl.u); g = hook(S, Fl.u);
  ev = T.update(g, DT);
  const tau = T.dirs(T.G.th0 * D2R).tau;   // the limits work across the cut
  r = drag(T, g, mul(tau, -0.003));
  const D = T.frags[0].D;
  ok(/grab/.test(kinds(ev)) && !/unstable/.test(kinds(r.ev)) && dot(D, tau) < -0.001, `pulled 3 mm away from the cut: edge moved ${f1(-dot(D, tau))} mm (the gap opens)`);
  r = drag(T, r.g, mul(tau, 0.008));
  ok(dot(T.frags[0].D, tau) <= T.G.gapMM / 2000 + 1e-8, `pushed toward the cut: it stops at the other edge (${(dot(T.frags[0].D, tau) * 1000).toFixed(2)} mm)`);
  r = drag(T, r.g, mul(Fl.u, 0.002));
  for (let i = 0; i < 72; i++) T.update(null, DT);
  ok(!T.moved(), 'let go: springs back');
}

// ---------- 10. the trace warp: pieces follow the warped meniscus ----------
{
  const shift = [0.001, 0, 0.0005], W = { apply: p => add(p, shift), invert: p => sub(p, shift) };
  const A = tearOf('mm_long', W), B = tearOf('mm_long');
  const p = B.restMid(), d1 = B.dist(p), d2 = A.dist(add(p, shift));
  ok(Math.abs(d1 - d2) < 1e-9, 'with a trace warp the tear moves with the meniscus');
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);

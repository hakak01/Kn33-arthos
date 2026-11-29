// Node test: probe phase 4 contact maths (js/contactmath.js). Run: node tests/contact.test.mjs
// Part 1 uses a flat "cartilage" floor (z = 0), part 2 the real atlas joint SDF (models/atlas/joint_sdf.bin).
import fs from 'fs';
import zlib from 'zlib';
import { CONTACT, segmentGap, probeGaps, slideSpeed, ContactTracker, pulseFor } from '../js/contactmath.js';
import { parseSDF } from '../js/sdf.js';
import { PROBE_MARKS } from '../js/probemath.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const DT = 1 / 72;

// ---------- 1. a floor at z = 0 ----------
const floor = (x, y, z) => z;
// probe pointing straight down: tip at height h (centre), hook leg 5 mm "up-sideways", shaft going up 150 mm
const down = (h, x = 0) => ({ tip: [x, 0, h], corner: [x - 0.005, 0, h], base: [x - 0.005, 0, h + 0.15] });
let g = probeGaps(floor, down(0.0007));
ok(Math.abs(g.tip.gapM) < 1e-9, `tip resting on the floor: tip gap ${(g.tip.gapM * 1000).toFixed(2)} mm`);
ok(Math.abs(g.hook.gapM) < 1e-6, `hook leg lies flat at the tip height: hook gap ${(g.hook.gapM * 1000).toFixed(2)} mm`);
// hook pointing straight down (tip touching): the hook leg must not touch too
const hookDown = h => ({ tip: [0, 0, h], corner: [0, 0, h + 0.005], base: [0.15, 0, h + 0.005] });
g = probeGaps(floor, hookDown(0.0007));
ok(Math.abs(g.tip.gapM) < 1e-9 && g.hook.gapM * 1000 > 2.4, `hook pointing down onto the floor: tip gap 0, hook gap ${(g.hook.gapM * 1000).toFixed(2)} mm (no hook touch)`);
ok(g.shaft.gapM * 1000 > 0.7 + 2 - 1.5 - 0.01, `shaft goes up from 2 mm above the bend: shaft gap ${(g.shaft.gapM * 1000).toFixed(2)} mm`);
// shaft lying flat on the floor (probe held flat)
const flat = h => ({ tip: [0, 0.005, h], corner: [0, 0, h], base: [0.15, 0, h] });
g = probeGaps(floor, flat(0.0015));
ok(Math.abs(g.shaft.gapM) < 1e-6, `shaft flat on the floor: shaft gap ${(g.shaft.gapM * 1000).toFixed(2)} mm`);

// segmentGap never skips a near point: a bump in the middle of a long segment
const bump = (x, y, z) => Math.hypot(x - 0.0731, y, z - 0.0015) - 0.002;   // 2 mm ball, its top 1.5 mm below the line
const sg = segmentGap(bump, [0, 0, 0.005], [0.15, 0, 0.005], 0);
ok(Math.abs(sg.gapM * 1000 - 1.5) < 0.3 && Math.abs(sg.p[0] - 0.0731) < 0.002, `long segment over a small ball: gap ${(sg.gapM * 1000).toFixed(2)} mm found at x = ${(sg.p[0] * 1000).toFixed(1)} mm`);

ok(Math.abs(slideSpeed([0.03, 0.04, 0.5], [0, 0, 1]) - 0.05) < 1e-12, 'slide speed = the part along the surface only');

// ---------- tracker ----------
const tr = new ContactTracker();
const frame = (tip, shaft, tissue = 'cartilage', slide = 0, hook = 9) => tr.update({
  tip: { gapMM: tip, tissue: tip < 2 ? tissue : '', slideMMs: slide }, hook: { gapMM: hook, tissue: '' }, shaft: { gapMM: shaft, tissue: shaft < 2 ? tissue : '' } }, DT, 1);
let ev = frame(5, 9);
ok(ev.length === 0, 'free: no events');
ev = frame(0.2, 9);
ok(ev.length === 1 && ev[0].kind === 'touch' && ev[0].part === 'tip' && tr.touches.tip.cartilage === 1, 'tip on cartilage: one touch (not a scuff)');
for (let i = 0; i < 30; i++) ev = frame(0.1 + 0.05 * Math.sin(i), 9);
ok(tr.touches.tip.cartilage === 1 && tr.scuffN === 0, 'held there (jitter): still one touch');
frame(1.6, 9); frame(0.3, 9);
ok(tr.touches.tip.cartilage === 1, 'lifted only 1.6 mm (< touch + 1 mm): no new touch');
frame(2.5, 9); frame(0.3, 9);
ok(tr.touches.tip.cartilage === 2, 'lifted 2.5 mm and back: second touch');
// fast drag: 80 mm/s along the cartilage for 0.2 s
let drag = [];
for (let i = 0; i < 15; i++) drag.push(...frame(0.3, 9, 'cartilage', 80));
ok(tr.scuffs.drag === 1 && drag.some(e => e.kind === 'scuff' && e.why === 'drag'), 'tip dragged 80 mm/s for 0.2 s: one "fast drag" scuff');
for (let i = 0; i < 30; i++) frame(0.3, 9, 'cartilage', 80);
ok(tr.scuffs.drag === 1, 'same touch keeps dragging: still one scuff');
frame(3, 9);
for (let i = 0; i < 16; i++) frame(0.3, 9, 'cartilage', i % 2 ? 160 : 0);
ok(tr.scuffs.drag === 2, 'uneven frames (0, 160, 0, 160 mm/s = 80 average) for 0.2 s: a scuff');
frame(3, 9);
for (let i = 0; i < 16; i++) frame(0.3, 9, 'cartilage', i === 3 ? 9000 : 10);
ok(tr.scuffs.drag === 2, 'one tracking jump (9000 mm/s) while still: no scuff');
frame(3, 9);
for (let i = 0; i < 8; i++) frame(0.3, 9, 'cartilage', 80);   // 0.11 s only
ok(tr.scuffs.drag === 2, 'a short fast flick (0.11 s): no scuff');
frame(3, 9);
for (let i = 0; i < 40; i++) frame(0.3, 9, 'cartilage', 30);
ok(tr.scuffs.drag === 2, 'slow sliding (30 mm/s): no scuff');
frame(3, 9);
for (let i = 0; i < 15; i++) frame(0.3, 9, 'bone', 80);
ok(tr.scuffs.drag === 2, 'fast over BONE: no cartilage scuff');
frame(3, 9);
// shaft on cartilage = scuff; on meniscus = no
ev = frame(3, 0.4);
ok(tr.scuffs.shaft === 1 && ev.some(e => e.kind === 'scuff' && e.why === 'shaft') && ev.some(e => e.kind === 'touch' && e.part === 'shaft'), 'shaft on cartilage: touch + "shaft" scuff');
frame(3, 0.2); frame(3, 0.5);
ok(tr.scuffs.shaft === 1, 'shaft stays on: counted once');
frame(3, 5); frame(3, 0.3, 'meniscus');
ok(tr.scuffs.shaft === 1 && tr.touches.shaft.meniscus === 1, 'shaft on a meniscus: a touch, no scuff');
frame(3, 0.3, 'cartilage');
ok(tr.scuffs.shaft === 2, 'the shaft slides from the meniscus onto cartilage: scuff');
ev = tr.update({}, DT, 1);
ok(ev.length === 0 && !tr.on.tip && !tr.on.shaft, 'probe not seen: touches end, no events');
ok(tr.scuffN === 4, `probe scuffs total 4 (have ${tr.scuffN})`);
// scope: any sheath contact with cartilage = scuff
const sc = new ContactTracker({ scope: true });
let se = sc.update({ tip: { gapMM: 0.5, tissue: 'bone' } }, DT, 1);
ok(sc.scuffN === 0 && se.length === 1, 'scope sheath on bone: touch, no scuff');
sc.update({ tip: { gapMM: 3, tissue: '' } }, DT, 1);
se = sc.update({ tip: { gapMM: 0.5, tissue: 'cartilage' } }, DT, 1);
ok(sc.scuffs.scope === 1 && se.some(e => e.why === 'scope'), 'scope sheath on cartilage: "scope" scuff');
ok(pulseFor({ kind: 'scuff' })[0] === 1 && pulseFor({ kind: 'touch', tissue: 'bone' })[0] > pulseFor({ kind: 'touch', tissue: 'cartilage' })[0], 'buzz: scuff strongest, bone firmer than cartilage');
const t2 = new ContactTracker();
t2.update({ tip: { gapMM: 0.6, tissue: 'cartilage' } }, DT, 0.5);
ok(t2.touchN('tip') === 0, 'touch distance 0.5 mm: a tip 0.6 mm away is not touching');
t2.update({ tip: { gapMM: 0.6, tissue: 'cartilage' } }, DT, 1);
ok(t2.touchN('tip') === 1, 'touch distance 1 mm: it is');

// ---------- 2. the real atlas SDF ----------
const file = new URL('../models/atlas/joint_sdf.bin', import.meta.url);
let buf = fs.readFileSync(file);
if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
const sdf = parseSDF(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
const F = sdf.fields;
const hard = (x, y, z) => Math.min(F.bones.dist(x, y, z), F.patella.dist(x, y, z), F.meniscus_m.dist(x, y, z), F.meniscus_l.dist(x, y, z));
for (const m of PROBE_MARKS) {
  const n = m.n.map(x => x / Math.hypot(...m.n)), tip = m.p.map((x, i) => x / 1000 + n[i] * 0.0007);
  // probe coming in along the normal (hook sideways), shaft 150 mm back out
  const side = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const k = side[0] * n[0] + side[1] * n[1] + side[2] * n[2], h = side.map((x, i) => x - k * n[i]), hl = Math.hypot(...h);
  const corner = tip.map((x, i) => x - 0.005 * h[i] / hl), base = corner.map((x, i) => x + 0.15 * n[i]);
  const r = probeGaps(hard, { tip, corner, base });
  ok(Math.abs(r.tip.gapM * 1000) < 0.2, `${m.short}: probe tip resting on the atlas surface: gap ${(r.tip.gapM * 1000).toFixed(2)} mm`);
}
// sphere tracing finds the same smallest gap as a dense 0.1 mm walk, on random segments through the joint
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
let worst = 0, n10 = 0, steps = 0;
for (let i = 0; i < 200; i++) {
  const a = [(rnd() - 0.5) * 0.08, -0.03 - rnd() * 0.04, (rnd() - 0.5) * 0.06], d = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5];
  const L = 0.03 + rnd() * 0.12, dl = Math.hypot(...d), b = a.map((x, j) => x + d[j] / dl * L);
  let calls = 0;
  const f = (x, y, z) => { calls++; return hard(x, y, z); };
  const s = segmentGap(f, a, b, 0.0015, 0.0025);
  steps += calls;
  let best = Infinity;
  for (let t = 0; t <= 1; t += 0.0001 / L) best = Math.min(best, hard(...a.map((x, j) => x + (b[j] - x) * t)) - 0.0015);
  if (best < 0.002) { n10++; worst = Math.max(worst, Math.abs(s.gapM - best)); }
}
ok(n10 > 20 && worst < 0.0003, `random shafts near the bones (${n10} of 200): walk vs dense gap differ at most ${(worst * 1000).toFixed(3)} mm`);
ok(steps / 200 < 120, `walk cost: ${Math.round(steps / 200)} SDF lookups per shaft (dense 0.1 mm walk ~ 900)`);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);

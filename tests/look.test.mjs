// Node test for Phase 5 js/look.js: white balance maths, circle finder, picture stats, match steps, presets.
// Run: node tests/look.test.mjs
import { camGains, warmTintOf, fitCircle, circleStats, matchStep, BUILTIN, builtinPreset, presetOf, isPreset, PRESET_OPTICS, PRESET_SCOPE } from '../js/look.js';
import * as S from '../js/settings.js';

globalThis.localStorage = { getItem: () => null, setItem() {} };   // settings.js saves here (no browser in Node)
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const LUM = [0.2126, 0.7152, 0.0722];
const toByte = v => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));

// ---------- white balance ----------
const g0 = camGains(0, 0);
ok(g0.every(x => Math.abs(x - 1) < 1e-12), 'neutral camera = gains 1, 1, 1');
const g = camGains(40, 52), lum = g.reduce((s, x, i) => s + x * LUM[i], 0);
ok(Math.abs(lum - 1) < 1e-12, `gains keep the brightness (warm 40, green 52: ${g.map(x => x.toFixed(2)).join(' ')})`);
ok(g[0] > g[2] && g[1] > g[2], 'warm + green = less blue (olive)');
const wt = warmTintOf(Math.log(g[0] / g[1]), Math.log(g[2] / g[1]));
ok(Math.abs(wt.warm - 40) < 1e-9 && Math.abs(wt.tint - 52) < 1e-9, 'warm/green from the colour ratios (exact inverse)');

// ---------- a synthetic screenshot: white page, black frame, olive round picture cut off at the top ----------
const W = 600, H = 900, CX = 302.5, CY = 430.25, R = 300.4, img = new Uint8ClampedArray(W * H * 4);
const olive = [0.16, 0.15, 0.08];
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4, inFrame = y >= 150 && y < 760 && x >= 4 && x < W - 4, r = Math.hypot(x - CX, y - CY) / R;
  let c = [1, 1, 1];
  if (inFrame) c = r < 1 ? olive.map(v => v * (1 - 0.35 * r * r)) : [0.005, 0.005, 0.005];
  if (inFrame && r < 0.5 && Math.abs(x - 330) < 6 && Math.abs(y - 420) < 40) c = [0.002, 0.002, 0.002];   // a letter "I"
  if (y > 800 && y < 812 && x > 30 && x < 300 && (x % 9) < 4) c = [0, 0, 0];                            // text under it
  img.set([...c.map(toByte), 255], i);
}
const f = fitCircle(img, W, H);
ok(!!f && Math.abs(f.cx - CX) < 1.5 && Math.abs(f.cy - CY) < 1.5 && Math.abs(f.R - R) < 1.5,
  `circle found: centre ${f && f.cx.toFixed(1)}, ${f && f.cy.toFixed(1)} (true ${CX}, ${CY}), radius ${f && f.R.toFixed(1)} (true ${R})`);
ok(f && f.y0 <= 152 && f.y0 >= 140 && f.y1 >= 728 && f.y1 <= 735, `picture rows inside the frame ${f && f.y0}–${f && f.y1} (cut off by the frame at the top)`);
ok(fitCircle(new Uint8ClampedArray(W * H * 4).fill(255), W, H) === null, 'no round picture in a white page: null');

// ---------- stats of a round picture ----------
const N = 200, one = (c, vig = 0) => {
  const b = new Uint8ClampedArray(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const r = Math.hypot(x - N / 2, y - N / 2) / (0.98 * N / 2);
    b.set([...c.map(v => toByte(v * (1 - vig * r * r))), 255], (y * N + x) * 4);
  }
  return b;
};
const st = circleStats(one(olive), N, N, N / 2, N / 2, 0.98 * N / 2);
ok(st.mean.every((v, i) => Math.abs(v / olive[i] - 1) < 0.03), `mean colour back in linear light (${st.mean.map(v => v.toFixed(3)).join(' ')})`);
ok(st.sat < 0.02 && st.logStd < 0.02, `one flat colour: saturation ${st.sat.toFixed(3)} (the cast does not count), contrast ${st.logStd.toFixed(3)}`);
const sv = circleStats(one(olive, 0.5), N, N, N / 2, N / 2, 0.98 * N / 2);
ok(sv.ring < sv.centre * 0.8, `darker edge measured: edge / centre ${(sv.ring / sv.centre).toFixed(2)}`);

// ---------- match steps: a pretend camera (tissue colour × gains, × brightness) moves toward a screenshot ----------
const tissue = [0.5, 0.48, 0.45];          // neutral-ish scene
const ref = { mean: [0.16, 0.15, 0.08], lum: 0.146, sat: 0.2, logStd: 0.8 };
let cur = { warm: 0, tint: 0, satPct: 100, contrastPct: 100, lightPct: 100 };
const camera = c => {
  const gg = camGains(c.warm, c.tint), k = 0.3 * c.lightPct / 100, mean = tissue.map((v, i) => v * gg[i] * k);
  return { mean, lum: mean.reduce((s, v, i) => s + v * LUM[i], 0), sat: 0.1 * c.satPct / 100, logStd: 0.5 * c.contrastPct / 100 };
};
for (let i = 0; i < 6; i++) cur = matchStep(cur, ref, camera(cur));
const fin = camera(cur), rr = (a, b) => Math.abs(a / b - 1);
ok(rr(fin.mean[0] / fin.mean[1], ref.mean[0] / ref.mean[1]) < 0.03 && rr(fin.mean[2] / fin.mean[1], ref.mean[2] / ref.mean[1]) < 0.03,
  `6 match steps: colour ratios R/G ${(fin.mean[0] / fin.mean[1]).toFixed(2)} (want ${(ref.mean[0] / ref.mean[1]).toFixed(2)}), B/G ${(fin.mean[2] / fin.mean[1]).toFixed(2)} (want ${(ref.mean[2] / ref.mean[1]).toFixed(2)})`);
ok(rr(fin.lum, ref.lum) < 0.05 && rr(fin.logStd, ref.logStd) < 0.05 && cur.satPct === 160,
  `brightness ${fin.lum.toFixed(3)} (want ${ref.lum}), contrast ${fin.logStd.toFixed(2)} (want ${ref.logStd}), saturation capped at 160 % (${cur.satPct})`);
ok(cur.warm > 0 && cur.tint > 0, `olive screenshot -> warm ${cur.warm}, green ${cur.tint}`);

// ---------- presets ----------
const d = S.defaults();
let keysOk = true;
for (const [name, ch] of Object.entries(BUILTIN)) {
  for (const k of Object.keys(ch)) if (!(k in d.look) && !PRESET_OPTICS.includes(k) && !PRESET_SCOPE.includes(k)) keysOk = false;
  const p = builtinPreset(name, d);
  if (!isPreset(p) || p.look.name !== name || Object.keys(p).some(k => !['kind', 'version', 'look', 'optics', 'scope'].includes(k))) keysOk = false;
}
ok(keysOk, `built-in looks (${Object.keys(BUILTIN).join(', ')}) use known keys only, no calibration`);
ok(JSON.stringify(builtinPreset('Default (v9.0)', d).look) === JSON.stringify({ ...d.look, name: 'Default (v9.0)' }), 'the default look = the v9.0 settings');

// importing a preset (main page "Import JSON") changes only the look, never the calibration
Object.assign(S.settings.calib, { hasTip: true, tipM: [0.01, 0.02, -0.15], tipRmsMM: 0.7 });
S.settings.scope.lensDeg = 30;
const preset = builtinPreset('HD camera, pink', d);
const got = await S.importJSON({ text: async () => JSON.stringify(preset) });
ok(got.kind === 'knee-scope-look' && S.settings.look.name === 'HD camera, pink' && S.settings.look.warm === -32 && S.settings.scope.lightPct === 76,
  'Import JSON of a preset: look, brightness set');
ok(S.settings.calib.hasTip && S.settings.calib.tipM[2] === -0.15 && S.settings.scope.lensDeg === 30, 'calibration and lens angle unchanged');
ok(presetOf(S.settings, 'x').look.name === 'x' && !('calib' in presetOf(S.settings, 'x')), 'a saved preset holds only look keys');

console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
setTimeout(() => process.exit(fails ? 1 : 0), 400);

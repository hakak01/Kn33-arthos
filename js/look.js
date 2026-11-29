// REALISM PLAN Phase 5: the scope LOOK (shared by the app and tune.html). Plain JS, no three.js (tested in Node).
// - Camera colour: white balance (warm/cool, green/pink) as R, G, B gains, saturation, contrast (js/scope.js monitor).
// - Screenshot tools: find the round arthroscope picture in a screenshot (circle fit to its dark-to-bright edge),
//   measure a round picture (mean colour, brightness, saturation, contrast, centre vs edge), and one "match" step
//   that moves the camera colour, Light %, saturation and contrast toward a screenshot.
// - Presets: built-in starting looks (from the user's screenshots) and the keys a preset file holds.
// Colours: "linear" = light amounts (what the renderer adds up); screenshots are sRGB and are converted first.

const LUM = [0.2126, 0.7152, 0.0722];
const K_WB = 0.4;        // white balance: ±100 % = e^±0.4 per step (red/blue ratio up to 2.2×)
const lin = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const LIN8 = Float32Array.from({ length: 256 }, (_, i) => lin(i / 255));   // sRGB byte -> linear
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const VOID = 12;         // pixels this dark (sRGB byte, all 3 colours) = nothing there (cut-off part, empty space): not measured

/** Camera gains [r, g, b] from warm (-100..100) and tint (-100 pink .. 100 green); same overall brightness. */
export function camGains(warm, tint) {
  const w = warm / 100, t = tint / 100;
  const g = [Math.exp(K_WB * w - K_WB / 2 * t), Math.exp(K_WB * t), Math.exp(-K_WB * w - K_WB / 2 * t)];
  const l = g[0] * LUM[0] + g[1] * LUM[1] + g[2] * LUM[2];
  return g.map(x => x / l);
}

/** Inverse of camGains: warm + tint giving the colour ratios ln(R/G) = aR and ln(B/G) = aB. */
export function warmTintOf(aR, aB) {
  return { warm: (aR - aB) / (2 * K_WB) * 100, tint: -(aR + aB) / (3 * K_WB) * 100 };
}

/**
 * Find the round arthroscope picture in a screenshot. rgba = bytes (top row first), W × H.
 * Returns { cx, cy, R, n, y0, y1 } (y0..y1 = rows of the picture inside the frame) or null.
 * Each row inside the black frame: from the frame's left (and right) side, the first bright pixel = circle edge.
 * A least-squares circle through those edge points, outliers dropped (4 rounds). Returns { cx, cy, R, n } or null.
 */
export function fitCircle(rgba, W, H) {
  const L = i => (LUM[0] * rgba[i] + LUM[1] * rgba[i + 1] + LUM[2] * rgba[i + 2]) / 255;
  const DARK = 0.07, BRIGHT = 0.1, m = Math.max(4, Math.floor(W * 0.05));
  let P = [];
  for (let y = 0; y < H; y += 2) {
    for (const side of [1, -1]) {
      const X = k => (side > 0 ? k : W - 1 - k), at = k => L((y * W + X(k)) * 4);
      let s = -1;
      for (let k = 0; k < m; k++) if (at(k) < DARK) { s = k; break; }            // the black frame starts here
      if (s < 0 || [1, 2, 3].some(j => at(s + j) >= DARK)) continue;
      let x = -1;
      for (let k = s; k < W / 2; k++) if (at(k) >= DARK) { x = k; break; }       // first bright pixel = the edge
      if (x < 0 || at(Math.min(W - 1, x + 3)) <= BRIGHT) continue;
      P.push([X(x), y]);
    }
  }
  if (P.length < 12) return null;
  let c = null;
  for (let it = 0; it < 4 && P.length >= 12; it++) {
    c = circleLSQ(P);
    if (!c) return null;
    const e = P.map(([x, y]) => Math.abs(Math.hypot(x - c.cx, y - c.cy) - c.R)), med = [...e].sort((a, b) => a - b)[e.length >> 1];
    P = P.filter((_, i) => e[i] < Math.max(3, 2.5 * med));
  }
  if (!c || c.R <= 10) return null;
  // the picture's top / bottom inside the black frame (a big circle can be cut off by the frame: keep the page out)
  const ys = P.map(p => p[1]);
  return { ...c, n: P.length, y0: Math.min(...ys) - 2, y1: Math.max(...ys) + 2 };
}

/** Least-squares circle (Kåsa): x² + y² = 2a·x + 2b·y + c. */
function circleLSQ(P) {
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], B = [0, 0, 0];
  for (const [x, y] of P) {
    const r = [2 * x, 2 * y, 1], z = x * x + y * y;
    for (let i = 0; i < 3; i++) { B[i] += r[i] * z; for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; }
  }
  const s = solve3(A, B);
  if (!s) return null;
  const R2 = s[2] + s[0] * s[0] + s[1] * s[1];
  return R2 > 0 ? { cx: s[0], cy: s[1], R: Math.sqrt(R2) } : null;
}
function solve3(A, b) {
  const det = M => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  const d = det(A);
  if (Math.abs(d) < 1e-12) return null;
  return [0, 1, 2].map(k => det(A.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)))) / d);
}

/**
 * Measure a round picture. rgba bytes (sRGB), W × H, circle centre (cx, cy) and radius R in pixels.
 * Uses the inside (r < 0.9 R: no rim, no notch), near-black pixels left out (cut-off parts, empty space). Returns linear values:
 * { mean: [r, g, b], lum, sat, logStd (contrast), centre (r < 0.3) / ring (0.6–0.9) brightness, n }.
 * sat = colour variety: mean (max−min)/max of each pixel after dividing by the picture's mean colour (so a colour cast of
 * the whole picture, which white balance fixes, does not count as saturation).
 */
export function circleStats(rgba, W, H, cx, cy, R) {
  const m0 = meanColour(rgba, W, H, cx, cy, R);
  if (!m0) return null;
  const k = [m0[1] / Math.max(m0[0], 1e-5), 1, m0[1] / Math.max(m0[2], 1e-5)];
  const step = Math.max(1, Math.floor(R / 120));
  let n = 0, sr = 0, sg = 0, sb = 0, sl = 0, ss = 0, sLog = 0, sLog2 = 0, c = 0, nc = 0, ring = 0, nr = 0;
  for (let y = Math.max(0, Math.floor(cy - R)); y < Math.min(H, cy + R); y += step) {
    for (let x = Math.max(0, Math.floor(cx - R)); x < Math.min(W, cx + R); x += step) {
      const rr = Math.hypot(x - cx, y - cy) / R;
      if (rr >= 0.9) continue;
      const i = (y * W + x) * 4;
      if (rgba[i] <= VOID && rgba[i + 1] <= VOID && rgba[i + 2] <= VOID) continue;
      const r = LIN8[rgba[i]], g = LIN8[rgba[i + 1]], b = LIN8[rgba[i + 2]];
      const l = LUM[0] * r + LUM[1] * g + LUM[2] * b, lg = Math.log(l + 1e-3);
      const qr = r * k[0], qb = b * k[2], mx = Math.max(qr, g, qb);         // colour with the picture's cast taken out
      sr += r; sg += g; sb += b; sl += l; ss += mx > 1e-4 ? (mx - Math.min(qr, g, qb)) / mx : 0; sLog += lg; sLog2 += lg * lg; n++;
      if (rr < 0.3) { c += l; nc++; } else if (rr > 0.6) { ring += l; nr++; }
    }
  }
  if (!n) return null;
  const mLog = sLog / n;
  return { mean: [sr / n, sg / n, sb / n], lum: sl / n, sat: ss / n, logStd: Math.sqrt(Math.max(0, sLog2 / n - mLog * mLog)),
    centre: nc ? c / nc : 0, ring: nr ? ring / nr : 0, n };
}

/**
 * One step toward a screenshot. cur = { warm, tint, satPct, contrastPct, lightPct }; ref, sim = circleStats().
 * Colour ratios R/G and B/G, brightness (Light %, the auto-exposure target), saturation and contrast are each moved
 * by their measured ratio (damped, so it does not overshoot). Call again after the picture has updated (3–5 steps
 * settle it). Returns new values.
 */
export function matchStep(cur, ref, sim) {
  const lr = (a, b) => Math.log(Math.max(a, 1e-5) / Math.max(b, 1e-5));
  const g = camGains(cur.warm, cur.tint);
  const aR = Math.log(g[0] / g[1]) + 0.8 * lr(ref.mean[0] / ref.mean[1], sim.mean[0] / sim.mean[1]);
  const aB = Math.log(g[2] / g[1]) + 0.8 * lr(ref.mean[2] / ref.mean[1], sim.mean[2] / sim.mean[1]);
  const wt = warmTintOf(aR, aB);
  return {
    warm: Math.round(clamp(wt.warm, -100, 100)),
    tint: Math.round(clamp(wt.tint, -100, 100)),
    lightPct: Math.round(clamp(cur.lightPct * (ref.lum / Math.max(sim.lum, 1e-4)) ** 0.8, 20, 300)),
    satPct: Math.round(clamp(cur.satPct * (ref.sat / Math.max(sim.sat, 1e-4)) ** 0.7, 0, 160)),
    contrastPct: Math.round(clamp(cur.contrastPct * (ref.logStd / Math.max(sim.logStd, 1e-4)) ** 0.7, 50, 200)),
  };
}

/** Mean linear colour inside 0.9 R (near-black left out). */
function meanColour(rgba, W, H, cx, cy, R) {
  const step = Math.max(1, Math.floor(R / 60));
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Math.max(0, Math.floor(cy - R)); y < Math.min(H, cy + R); y += step) {
    for (let x = Math.max(0, Math.floor(cx - R)); x < Math.min(W, cx + R); x += step) {
      if (Math.hypot(x - cx, y - cy) >= 0.9 * R) continue;
      const i = (y * W + x) * 4;
      if (rgba[i] <= VOID && rgba[i + 1] <= VOID && rgba[i + 2] <= VOID) continue;
      r += LIN8[rgba[i]]; g += LIN8[rgba[i + 1]]; b += LIN8[rgba[i + 2]]; n++;
    }
  }
  return n ? [r / n, g / n, b / n] : null;
}

// ---------- presets ----------
/** What a preset file holds (besides settings.look): these optics and scope keys. Never calibration or registration. */
export const PRESET_OPTICS = ['autoExp', 'wet', 'distortPct', 'hazePct', 'saline', 'camera'];
export const PRESET_SCOPE = ['fovDeg', 'lightPct'];

/** A preset object from the live settings (to save as a JSON file). */
export function presetOf(s, name) {
  const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));
  return { kind: 'knee-scope-look', version: 1, look: { ...s.look, name: name || s.look.name },
    optics: pick(s.optics, PRESET_OPTICS), scope: pick(s.scope, PRESET_SCOPE) };
}

/** Is this object a look preset (and not a full settings file)? */
export function isPreset(o) { return !!(o && o.kind === 'knee-scope-look' && o.look); }

/**
 * Built-in starting looks. "Default" = v9.0 (camera neutral). The others are the user's screenshots (29 Nov 2026),
 * matched on tune.html from the default look at the same views ("Match colours", fill light 35 %), rounded; saturation
 * kept ≤ 150 % (more looked garish). Only camera colour, brightness and fill change: tissue colours stay as built.
 *  - "SD camera, olive": older camera, medial + lateral compartment pictures (olive-yellow, little blue).
 *  - "SD camera, cream": the same older camera in the notch (ACL + PCL: cream-white, low contrast).
 *  - "HD camera, pink": newer camera, ACL in the notch (pink-red, gentle contrast).
 */
export const BUILTIN = {
  'Default (v9.0)': {},
  'SD camera, olive': { warm: 40, tint: 52, satPct: 150, contrastPct: 70, lightPct: 80, fillPct: 35 },
  'SD camera, cream': { warm: -13, tint: 10, satPct: 140, contrastPct: 55, lightPct: 145, fillPct: 35 },
  'HD camera, pink': { warm: -32, tint: -39, satPct: 150, contrastPct: 60, lightPct: 76, fillPct: 35 },
};

/** The full preset object of a built-in look (defaults + its changes). d = settings defaults(). */
export function builtinPreset(name, d) {
  const ch = BUILTIN[name] || {}, p = presetOf(d, name);
  for (const [k, v] of Object.entries(ch)) {
    if (k in p.look) p.look[k] = v; else if (k in p.optics) p.optics[k] = v; else if (k in p.scope) p.scope[k] = v;
  }
  return p;
}

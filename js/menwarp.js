// Phase 2: meniscus warp in "polar" form (plain JS, no three.js: used offline by tools/parts/atlas.mjs AND by the
// app's meniscus trace mode, js/meniscus.js).
// Each meniscus is described around its own centre on the plateau: angle θ, distance r from the centre, height h
// (along the tibia's up axis). Per 10° of angle a PROFILE stores the inner rim distance (rin), outer rim distance
// (rout), and the top-surface height at the inner and outer rim (hin, hout).
// A warp maps one profile (src: the atlas meniscus) onto another (dst: the scanned or traced silicone meniscus):
//   r' = rin' + (r − rin)·(rout' − rin')/(rout − rin)    (the ring is stretched between its rims, angle kept;
//        inside the inner rim scaled towards the centre, outside the outer rim shifted)
//   h' = h + w·Δh, Δh blended from the inner to the outer rim, w = 0 at the meniscus base … 1 at its top surface
// so the base stays on the plateau and the top moves onto the target. Angles with no target data fade back to
// "no change" over ~30°. Options: maxShiftM (limit each change), passes (smoothing around the ring). The map is exactly invertible (used for the stop rule's meniscus distance lookups).
// Units: metres.

export const NBIN = 36;                      // 10° bins
const TAU = 2 * Math.PI;

/** Frame on the plateau: centre c, unit up u; e1 = `fwd` flattened onto the plateau, e2 = u × e1. */
export function makeFrame(c, u, fwd = [0, 0, 1]) {
  const d = fwd[0] * u[0] + fwd[1] * u[1] + fwd[2] * u[2];
  let e1 = [fwd[0] - d * u[0], fwd[1] - d * u[1], fwd[2] - d * u[2]];
  const L = Math.hypot(...e1); e1 = e1.map(x => x / L);
  const e2 = [u[1] * e1[2] - u[2] * e1[1], u[2] * e1[0] - u[0] * e1[2], u[0] * e1[1] - u[1] * e1[0]];
  return { c, u, e1, e2 };
}
/** [x,y,z] -> [θ (0..2π), r, h] */
export function toPolar(F, p) {
  const d = [p[0] - F.c[0], p[1] - F.c[1], p[2] - F.c[2]];
  const a = d[0] * F.e1[0] + d[1] * F.e1[1] + d[2] * F.e1[2], b = d[0] * F.e2[0] + d[1] * F.e2[1] + d[2] * F.e2[2];
  const th = Math.atan2(b, a);
  return [th < 0 ? th + TAU : th, Math.hypot(a, b), d[0] * F.u[0] + d[1] * F.u[1] + d[2] * F.u[2]];
}
export function fromPolar(F, [th, r, h]) {
  const a = r * Math.cos(th), b = r * Math.sin(th);
  return [0, 1, 2].map(k => F.c[k] + a * F.e1[k] + b * F.e2[k] + h * F.u[k]);
}
const binOf = th => Math.min(NBIN - 1, Math.floor(th / TAU * NBIN));
const pct = (a, q) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

/**
 * Profile of a meniscus SURFACE: all = every point (for the rims), top = top-surface points (for the outer rim height).
 * Points in polar form. The rims are found every 1° (innermost / outermost point), then the median per 10° bin, the
 * same statistic as for traced rims. Bins with < minSub filled 1° steps are null.
 */
export function profileOfSurface(all, top, { minSub = 3, edgeM = 0.0006, wallM = 0.001 } = {}) {
  const SUB = 360, per = SUB / NBIN, sub = Array.from({ length: SUB }, () => []), subT = Array.from({ length: SUB }, () => []);
  const sb = th => Math.min(SUB - 1, Math.floor(th / TAU * SUB));
  for (const p of all) sub[sb(p[0])].push(p);
  for (const p of top) subT[sb(p[0])].push(p);
  const P = { rin: [], rout: [], hin: [], hout: [], hb: [] };
  for (let i = 0; i < NBIN; i++) {
    const rin = [], rout = [], hin = [], hout = [], hb = [];
    for (let j = i * per; j < (i + 1) * per; j++) {
      const L = sub[j];
      if (L.length < 2) continue;
      let lo = Infinity, hi = -Infinity;
      for (const p of L) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
      rin.push(lo); rout.push(hi);
      hin.push(pct(L.filter(p => p[1] < lo + edgeM).map(p => p[2]), 0.5));          // the thin free edge: top and base meet
      const wall = subT[j].filter(p => p[1] > hi - wallM).map(p => p[2]);            // top of the outer wall
      hout.push(wall.length ? pct(wall, 0.9) : pct(L.filter(p => p[1] > hi - wallM).map(p => p[2]), 0.9));
      hb.push(pct(L.map(p => p[2]), 0.03));
    }
    const ok = rin.length >= minSub, med = a => pct(a.filter(x => x !== null), 0.5);
    P.rin.push(ok ? med(rin) : null); P.rout.push(ok ? Math.max(med(rout), med(rin) + 0.002) : null);
    P.hin.push(ok ? med(hin) : null); P.hout.push(ok ? med(hout) : null); P.hb.push(ok ? med(hb) : null);
  }
  return P;
}

/** Profile from TRACED rims (polar points along the inner rim and along the outer rim). Bins with < minN: null.
 *  One point is enough: stray points are removed before (js/meniscus.js). */
export function profileOfRims(inner, outer, { minN = 1 } = {}) {
  const P = { rin: [], rout: [], hin: [], hout: [] };
  const B = L => { const b = Array.from({ length: NBIN }, () => []); for (const p of L) b[binOf(p[0])].push(p); return b; };
  const I = B(inner), O = B(outer);
  for (let i = 0; i < NBIN; i++) {
    const okI = I[i].length >= minN, okO = O[i].length >= minN;
    P.rin.push(okI ? pct(I[i].map(p => p[1]), 0.5) : null); P.hin.push(okI ? pct(I[i].map(p => p[2]), 0.5) : null);
    P.rout.push(okO ? pct(O[i].map(p => p[1]), 0.5) : null); P.hout.push(okO ? pct(O[i].map(p => p[2]), 0.5) : null);
  }
  return P;
}

/** Per-bin change dst − src, missing bins filled from the nearest known bins, fading to 0 over `fadeBins`. */
function shifts(src, dst, key, fadeBins = 3, maxShiftM = Infinity, passes = 2) {
  const d = Array.from({ length: NBIN }, (_, i) => (src[key][i] !== null && dst[key][i] !== null ? Math.max(-maxShiftM, Math.min(maxShiftM, dst[key][i] - src[key][i])) : null));
  const known = d.map((x, i) => (x === null ? -1 : i)).filter(i => i >= 0);
  const out = d.map((x, i) => {
    if (x !== null || !known.length) return x || 0;
    let best = null, bd = Infinity;
    for (const j of known) { const dd = Math.min(Math.abs(i - j), NBIN - Math.abs(i - j)); if (dd < bd) { bd = dd; best = j; } }
    return d[best] * Math.exp(-bd / fadeBins);
  });
  for (let pass = 0; pass < passes; pass++) {                 // smooth around the ring
    const c = [...out];
    for (let i = 0; i < NBIN; i++) out[i] = (c[(i + NBIN - 1) % NBIN] + 2 * c[i] + c[(i + 1) % NBIN]) / 4;
  }
  return out;
}
/** Source profile with gaps filled (bins where the atlas meniscus has nothing, e.g. the open part of the C). */
function filled(src, key) {
  const v = src[key], known = v.map((x, i) => (x === null ? -1 : i)).filter(i => i >= 0);
  return v.map((x, i) => {
    if (x !== null || !known.length) return x || 0;
    let a = null, b = null, da = Infinity, db = Infinity;     // nearest known bins on each side: linear blend
    for (const j of known) {
      const up = (j - i + NBIN) % NBIN, dn = (i - j + NBIN) % NBIN;
      if (up < da) { da = up; a = j; } if (dn < db) { db = dn; b = j; }
    }
    return (v[a] * db + v[b] * da) / (da + db);
  });
}

/** Disease phase 1 (js/tearmath.js): a profile as a function of angle, th -> { rin, rout, hin, hout, hb } (metres),
 *  gaps filled and linear between bin centres around the ring (the same interpolation as makeWarp). */
export function profileSampler(P) {
  const S = {};
  for (const k of ['rin', 'rout', 'hin', 'hout', 'hb']) if (P[k]) S[k] = filled(P, k);
  if (!S.hb) S.hb = S.hin.map((x, i) => Math.min(x, S.hout[i]) - 0.006);
  return th => {
    const x = th / TAU * NBIN - 0.5, i0 = Math.floor(x), t = x - i0, i = ((i0 % NBIN) + NBIN) % NBIN, j = (i + 1) % NBIN;
    const at = a => a[i] * (1 - t) + a[j] * t, rin = at(S.rin);
    return { rin, rout: Math.max(at(S.rout), rin + 0.002), hin: at(S.hin), hout: at(S.hout), hb: at(S.hb) };
  };
}

/** Radius map, piecewise linear and increasing: 0 -> 0, a1 -> b1 (inner rim), a2 -> b2 (outer rim), then a constant
 *  shift. rmap(rmap(r, a1, a2, b1, b2), b1, b2, a1, a2) = r (exact inverse). */
function rmap(r, a1, a2, b1, b2) {
  if (r <= a1) return r * b1 / a1;
  if (r <= a2) return b1 + (r - a1) * (b2 - b1) / (a2 - a1);
  return r + b2 - a2;
}

/**
 * Warp src profile -> dst profile in frame F. Returns { apply(p), invert(p), info } on [x,y,z] points.
 * dst bins may be null (no data there): those angles fade back to no change.
 */
export function makeWarp(F, src, dst, { fadeBins = 3, maxShiftM = Infinity, passes = 2 } = {}) {
  const S = {}, D = {};
  for (const k of ['rin', 'rout', 'hin', 'hout', 'hb']) if (src[k]) S[k] = filled(src, k);
  for (const k of ['rin', 'rout', 'hin', 'hout']) D[k] = shifts(src, dst, k, fadeBins, maxShiftM, passes);
  if (!S.hb) S.hb = S.hin.map((x, i) => Math.min(x, S.hout[i]) - 0.006);
  const at = (arr, th) => {                                   // linear between bin centres, around the ring
    const x = th / TAU * NBIN - 0.5, i0 = Math.floor(x), t = x - i0, i = (i0 + NBIN) % NBIN, j = (i0 + 1) % NBIN;
    return arr[i] * (1 - t) + arr[j] * t;
  };
  const params = th => {
    const rin = at(S.rin, th), rout = Math.max(at(S.rout, th), rin + 0.002);
    const rin2 = Math.max(0.0005, rin + at(D.rin, th)), rout2 = Math.max(rout + at(D.rout, th), rin2 + 0.002);
    const hin = at(S.hin, th), hout = at(S.hout, th), hb = at(S.hb, th);
    return { rin, rout, rin2, rout2, hin, hout, hb, dhin: at(D.hin, th), dhout: at(D.hout, th) };
  };
  const vert = (q, s) => {                                    // base height, top height and height change at s
    const sc = Math.min(1, Math.max(0, s)), top = q.hin + (q.hout - q.hin) * sc;
    const T = Math.max(top, q.hb + 0.0005);
    return { hb: q.hb, top: T, dh: Math.max(q.dhin + (q.dhout - q.dhin) * sc, -0.8 * (T - q.hb)) };   // never flatten fully
  };
  return {
    apply(p) {
      const [th, r, h] = toPolar(F, p), q = params(th), s = (r - q.rin) / (q.rout - q.rin);
      const r2 = rmap(r, q.rin, q.rout, q.rin2, q.rout2), v = vert(q, s);
      const w = Math.min(1, Math.max(0, (h - v.hb) / (v.top - v.hb)));
      return fromPolar(F, [th, r2, h + w * v.dh]);
    },
    invert(p) {
      const [th, r2, h2] = toPolar(F, p), q = params(th), s = (r2 - q.rin2) / (q.rout2 - q.rin2);
      const r = rmap(r2, q.rin2, q.rout2, q.rin, q.rout), v = vert(q, s), H = v.top - v.hb, a = v.dh / H;
      let h;
      if (h2 <= v.hb) h = h2;
      else if (h2 >= v.top + v.dh) h = h2 - v.dh;
      else h = v.hb + (h2 - v.hb) / (1 + a);
      return fromPolar(F, [th, r, h]);
    },
    info: { maxRimShiftMM: Math.max(...[...D.rin, ...D.rout].map(Math.abs)) * 1000, maxLiftMM: Math.max(...[...D.hin, ...D.hout].map(Math.abs)) * 1000 },
  };
}

// Probe phase 4: contact of the instruments with the hard parts of the knee (plain JS, no three.js; Node tests).
// Metres in code; the user sees mm.
//  - The probe is three parts: the round TIP, the HOOK leg (the bent 5 mm) and the SHAFT (from 2 mm behind the bend
//    back to the clamp). The scope is one part: the last 20 mm of its 4 mm sheath ("tip").
//  - Gap of a part = signed distance from its surface to the nearest bone / cartilage / meniscus (SDF minus its radius):
//    + = free, − = inside the virtual surface. Found by walking along each segment (sphere tracing, never skipping a
//    point closer than `near`).
//  - A TOUCH starts when a part's gap < touchMM and ends when it is > touchMM + REARM (so one touch counts once).
//  - A cartilage SCUFF (iatrogenic cartilage damage, the "cartilage damage" score of VR arthroscopy simulators) is:
//    the probe SHAFT on cartilage, the probe tip DRAGGED fast across cartilage (> 50 mm/s average over 0.15–0.2 s), or the SCOPE
//    sheath on cartilage. Probing cartilage with the round tip, and the hook on a meniscus, are normal: touches only.

export const CONTACT = {
  rearmMM: 1,          // a touch ends when the gap is this much above the touch distance
  dragMMs: 50,         // tip sliding faster than this on average (along the surface) on cartilage...
  dragS: 0.15,         // ...over at least this long (window up to dragWinS) = a "fast drag" scuff (once per touch)
  dragWinS: 0.2,       // averaging window, so one uneven frame does not reset it
  maxSlideMMs: 2000,   // faster than this = a tracking jump, not a slide (ignored)
  minStepM: 0.0005,    // walking step near a surface (gap accuracy ~0.25 mm)
  tipR: 0.0007,        // probe tip radius (= TIP_R_M in js/probemath.js)
  hookR: 0.0007,       // hook leg radius (as thin as its round tip)
  shaftR: 0.0015,      // probe shaft radius (3 mm shaft)
  elbowM: 0.002,       // the shaft is checked from this far behind the bend (the bend itself belongs to the hook)
  tipSkipM: 0.0025,    // the last 2.5 mm of the hook leg count as the tip (a tip touch must not also be a hook touch)
  scopeR: 0.002,       // scope sheath radius (4 mm)
  scopeLenM: 0.02,     // scope: last 20 mm of the sheath
};
export const PARTS = ['tip', 'hook', 'shaft'];
export const TISSUES = ['cartilage', 'bone', 'meniscus'];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = a => Math.hypot(a[0], a[1], a[2]);

/**
 * Smallest gap along the segment a -> b for a cylinder of radius r: { gapM, p (closest point on the axis), t (0..1) }.
 * f(x,y,z) = signed distance (m). Steps are never so long that a point with gap < near is skipped (f changes at most
 * 1 m per m), so every near contact is found; far from the bone the steps are long (cheap).
 */
export function segmentGap(f, a, b, r, near = 0.003, minStep = CONTACT.minStepM) {
  const d = sub(b, a), L = len(d);
  let s = 0, best = { gapM: Infinity, p: [...a], t: 0 };
  for (let i = 0; i < 500; i++) {
    const t = L > 0 ? s / L : 0, p = [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
    const g = f(p[0], p[1], p[2]) - r;
    if (g < best.gapM) best = { gapM: g, p, t };
    if (s >= L) break;
    s = Math.min(L, s + Math.max(g - near, minStep));
  }
  return best;
}

/**
 * Gaps of the 3 probe parts. g = { tip, corner (where the shaft bends), base (clamp end of the shaft) }, scan frame.
 * Returns { tip, hook, shaft }: each { gapM, p }.
 */
export function probeGaps(f, g, near) {
  const C = CONTACT, tip = { gapM: f(g.tip[0], g.tip[1], g.tip[2]) - C.tipR, p: [...g.tip] };
  const h = sub(g.tip, g.corner), hl = len(h) || 1, sd = sub(g.corner, g.base), sl = len(sd) || 1;
  const hookEnd = g.corner.map((x, i) => x + h[i] * Math.max(0, 1 - C.tipSkipM / hl));
  const shaftStart = g.corner.map((x, i) => x - sd[i] / sl * C.elbowM);
  return { tip, hook: segmentGap(f, g.corner, hookEnd, C.hookR, near), shaft: segmentGap(f, shaftStart, g.base, C.shaftR, near) };
}

/** Disease phase 3: gaps of the SHAVER (a 4.5 mm tube, radius R). g = { dome (centre of its round end), d (shaft direction,
 *  unit), base }, scan frame. tip = the round end + window part (5 mm), shaft = from 7 mm behind the end to the clamp; no hook. */
export function shaverGaps(f, g, R, near) {
  const back = (k) => g.dome.map((x, i) => x - g.d[i] * k);
  const tip = segmentGap(f, g.dome, back(0.005), R, near);
  return { tip, hook: { gapM: 1, p: [...g.dome] }, shaft: segmentGap(f, back(0.007), g.base, R, near) };
}

/** Speed (m/s) of the tip ALONG the surface: velocity v minus its part along the surface normal n (unit). */
export function slideSpeed(v, n) {
  const k = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
  return len([v[0] - k * n[0], v[1] - k * n[1], v[2] - k * n[2]]);
}

const zero = () => ({ cartilage: 0, bone: 0, meniscus: 0 });

/** Touches and scuffs of ONE instrument, with hysteresis. o.scope = true: any contact with cartilage is a scuff. */
export class ContactTracker {
  constructor(o = {}) { this.scope = !!o.scope; this.reset(); }

  reset() {
    this.touches = { tip: zero(), hook: zero(), shaft: zero() };   // touches per part and tissue
    this.scuffs = { shaft: 0, drag: 0, scope: 0 };                 // cartilage scuffs by kind
    this.on = { tip: null, hook: null, shaft: null };              // tissue each part touches now, or null
    this.scuffed = { tip: false, hook: false, shaft: false };      // this touch was already counted as a scuff
    this.win = [];   // recent [dt, slid mm] of the tip on cartilage (fast drag)
  }

  get scuffN() { return this.scuffs.shaft + this.scuffs.drag + this.scuffs.scope; }
  touchN(part) { const t = this.touches[part]; return t.cartilage + t.bone + t.meniscus; }

  /**
   * One frame. c = { tip: { gapMM, tissue, slideMMs }, hook: {...}, shaft: {...} } (a missing part = not seen: its touch
   * ends). dt = seconds. Returns the new events: [{ kind: 'touch' | 'scuff', part, tissue, why }]
   * why: '' | 'shaft' (shaft on cartilage) | 'drag' (tip dragged fast) | 'scope' (scope sheath on cartilage).
   */
  update(c, dt, touchMM) {
    const ev = [], end = touchMM + CONTACT.rearmMM;
    for (const k of PARTS) {
      const x = c[k];
      if (!x || !Number.isFinite(x.gapMM)) { this.on[k] = null; continue; }
      const was = this.on[k];
      if (!was && x.gapMM < touchMM) {                        // a new touch
        this.on[k] = x.tissue; this.scuffed[k] = false;
        if (k === 'tip') this.win = [];
        if (TISSUES.includes(x.tissue)) this.touches[k][x.tissue]++;
        ev.push({ kind: 'touch', part: k, tissue: x.tissue, why: '' });
      } else if (was && x.gapMM > end) { this.on[k] = null; continue; }
      else if (was && x.gapMM < touchMM && x.tissue !== was) this.on[k] = x.tissue;   // slid onto another tissue
      if (!this.on[k] || this.on[k] !== 'cartilage' || this.scuffed[k]) continue;
      // scuffs
      const why = this.scope && k === 'tip' ? 'scope' : !this.scope && k === 'shaft' ? 'shaft' : '';
      if (why) { this.scuffed[k] = true; this.scuffs[why]++; ev.push({ kind: 'scuff', part: k, tissue: 'cartilage', why }); }
      else if (!this.scope && k === 'tip' && x.gapMM < touchMM) {   // fast drag across cartilage
        const v = x.slideMMs || 0;
        this.win.push([dt, v > CONTACT.maxSlideMMs ? 0 : v * dt]);
        let T = 0, D = 0;
        for (const w of this.win) { T += w[0]; D += w[1]; }
        while (this.win.length > 1 && T - this.win[0][0] >= CONTACT.dragWinS) { T -= this.win[0][0]; D -= this.win.shift()[1]; }
        if (T >= CONTACT.dragS - 1e-9 && D / T > CONTACT.dragMMs) { this.scuffed[k] = true; this.scuffs.drag++; ev.push({ kind: 'scuff', part: k, tissue: 'cartilage', why: 'drag' }); }
      }
    }
    return ev;
  }
}

/** Haptic pulse for an event: [intensity 0..1, ms]. Scuffs firm; touches by tissue (bone firmest, meniscus softest). */
export function pulseFor(e) {
  if (e.kind === 'scuff') return [1, 90];
  return { bone: [0.55, 30], cartilage: [0.3, 20], meniscus: [0.18, 15] }[e.tissue] || [0.3, 20];
}

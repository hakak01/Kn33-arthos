// Probe phase 5: the meniscus gives way under the probe (plain JS, no three.js; Node tests). Metres, scan frame.
// The real silicone meniscus dents when the hook presses on it and lifts when the hook pulls up under its free edge.
// The virtual one does the same (what you see = what you touch):
//  - ENGAGE: a probe point (round tip or hook leg) reaches the virtual meniscus surface (gap < 0). We remember that
//    point ON THE PROBE (hook parameter), where it was (E) and the surface normal there (n0, pointing out of the meniscus).
//  - Each frame: the same probe point is at P. Its move since engaging, D = P − E, is split along n0:
//      dn = D·n0 (negative = pushed into the meniscus) and the slide along the surface Dt = D − n0·dn.
//    The tissue is moved by V = n0·dn + Dt·friction, at most MAX_M. The centre of the bulge C = the surface point
//    touched (E − n0·r), moved along the surface with the probe: C + Dt.
//  - Mode: entered from ABOVE or the side (n0 not pointing down) = DENT (small; the top gives way more than the base;
//    the tissue follows a slide only a little, friction 0.3); entered from BELOW (n0 points down: hook under the free
//    edge) = LIFT (wide; the whole thickness of the rim moves; HOOKED: it follows the hook fully, friction 1).
//  - Each vertex (rest position x, d = x − C, a = d·n0) moves by V · w,
//    w = exp(−|d − n0·a|² / R²) · exp(−max(0, −a) / T) · hold(x): R across the surface, T into the tissue.
//    hold: a DENT is local (pressing compresses the tissue wherever you press): 1. A LIFT moves the rim as a whole and the
//    outer rim is held by the capsule: 1 at the inner free edge … 0.35 at the outer rim (free(x) = 1 … 0).
//  - RELEASE: the probe point is back out of the surface (dn > 0.3 mm), or not seen, or too far (> 15 mm): the tissue
//    springs back over SPRING_S. The shader (js/dent.js) and dentMoveJS below use the same maths.

export const DENT = {
  maxM: 0.005,       // never moved more than 5 mm (the silicone resists; beyond this the drawn tip goes in)
  releaseM: 0.0003,  // probe point back 0.3 mm out of where it engaged = let go
  farM: 0.015,       // probe point more than 15 mm from where it engaged = let go (a slip / tracking jump)
  springS: 0.12,     // spring back time constant (s)
  // R = radius across the surface, T = fade into the tissue, friction = how much of a slide along the surface it follows
  // F = 1: the outer rim is held (lift), 0: not (dent)
  dent: { R: 0.0035, T: 0.0025, friction: 0.3, F: 0 },   // dent: 3.5 mm bowl, the base on the tibia hardly moves
  lift: { R: 0.007, T: 0.03, friction: 1, F: 1 },        // lift: 7 mm of rim, the whole thickness, held by the hook
  liftCos: -0.3,     // n0 · up below this = entered from below = lift
  minFree: 0.35,     // outer rim moves this much of the inner edge's move
};

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = a => Math.hypot(a[0], a[1], a[2]);

/** Point on the hook at parameter k: 0 = corner (bend) … 1 = tip centre. g = { tip, corner } (scan frame). */
export function hookPoint(g, k) { return g.corner.map((x, i) => x + (g.tip[i] - x) * k); }

/**
 * Deepest probe point in the meniscus: the round tip and the hook leg (from the bend to the tip), radius r.
 * f(x,y,z) = signed distance to the meniscus (m). Returns { gapM, k (hook parameter), p }.
 */
export function deepest(f, g, r = 0.0007, steps = 12) {
  let best = { gapM: Infinity, k: 1, p: g.tip };
  for (let i = steps; i >= 0; i--) {                      // tip first: on a tie the tip wins
    const k = i / steps, p = hookPoint(g, k), gap = f(p[0], p[1], p[2]) - r;
    if (gap < best.gapM - 1e-6) best = { gapM: gap, k, p };
  }
  return best;
}

/** Bulge weight of a vertex at rest position x (see the top). s = state (C, n0, R, T, F), free = 0..1. */
export function dentWeight(x, s, free = 1) {
  const d = sub(x, s.C), a = dot(d, s.n0), r2 = dot(d, d) - a * a, hold = 1 - s.F * (1 - DENT.minFree) * (1 - free);
  return Math.exp(-Math.max(0, r2) / (s.R * s.R)) * Math.exp(-Math.max(0, -a) / s.T) * hold;
}

/** Moved position of a vertex (same maths as the shader). s = DentTracker.state(), or null. */
export function dentMoveJS(x, s, free = 1) {
  if (!s || s.amount <= 0) return [...x];
  const w = dentWeight(x, s, free) * s.amount;
  return x.map((v, i) => v + s.V[i] * w);
}

/** One meniscus contact at a time (there is one probe). */
export class DentTracker {
  constructor() { this.reset(); }

  reset() { this.on = null; this.last = null; this.amount = 0; }

  /**
   * One frame. g = { tip, corner } of the probe (scan frame) or null (probe not seen / dents off).
   * menisci = [{ key, f (signed distance, m), grad(p) -> outward unit normal, up (unit, tibia up) }].
   * Returns the state for the shader: { key, C, n0, V, R, T, amount, mode, depthMM, liftMM } or null.
   */
  update(g, menisci, dt, r = 0.0007) {
    const D = DENT;
    if (!g) this.on = null;                               // probe not seen / frozen: let go (springs back below)
    if (this.on && g) {                                   // engaged: follow the same probe point
      const m = menisci.find(x => x.key === this.on.key), P = hookPoint(g, this.on.k), Dv = sub(P, this.on.E);
      const dn = dot(Dv, this.on.n0);
      if (!m || dn > D.releaseM || len(Dv) > D.farM) this.on = null;
      else {
        const n0 = this.on.n0, Dt = Dv.map((x, i) => x - n0[i] * dn), p = D[this.on.mode];
        let V = n0.map((x, i) => x * Math.min(0, dn) + Dt[i] * p.friction);
        const L = len(V);
        if (L > D.maxM) V = V.map(x => x * D.maxM / L);
        this.last = { key: this.on.key, C: this.on.E.map((x, i) => x - n0[i] * r + Dt[i]), n0, V, R: p.R, T: p.T, F: p.F, mode: this.on.mode,
          depthMM: Math.max(0, -dn) * 1000, liftMM: Math.max(0, dot(V, m.up)) * 1000 };
        this.amount = 1;
        return { ...this.last, amount: 1 };
      }
    }
    if (!this.on && g) {                                  // a new contact?
      let hit = null;
      for (const m of menisci) {
        const b = deepest(m.f, g, r);
        if (b.gapM < 0 && (!hit || b.gapM < hit.b.gapM)) hit = { m, b };
      }
      if (hit) {
        const n0 = hit.m.grad(hit.b.p), mode = dot(n0, hit.m.up) < D.liftCos ? 'lift' : 'dent';
        // E = where the probe point would be just touching (back along n0 by the depth it already has)
        const E = hit.b.p.map((x, i) => x - n0[i] * hit.b.gapM);
        this.on = { key: hit.m.key, k: hit.b.k, E, n0, mode };
        return this.update(g, menisci, 0, r);
      }
    }
    if (!this.last) return null;                          // released: spring back
    this.amount *= Math.exp(-dt / D.springS);
    if (this.amount < 0.01) { this.amount = 0; this.last = null; return null; }
    return { ...this.last, amount: this.amount, depthMM: this.last.depthMM * this.amount, liftMM: this.last.liftMM * this.amount };
  }
}

/** "Free" of each vertex of a meniscus: 1 at its inner (free) edge … 0 at its outer rim, from its own polar layout
 *  (per 10° of angle around the frame centre c, up u). pos = flat [x,y,z,…]. Returns Float32Array. */
export function freeOfVertices(pos, c, u) {
  const n = pos.length / 3, NB = 36, lo = new Array(NB).fill(Infinity), hi = new Array(NB).fill(-Infinity);
  const ref = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], k = dot(ref, u);
  const e1 = ref.map((x, i) => x - k * u[i]), l1 = len(e1), a = e1.map(x => x / l1);
  const b = [u[1] * a[2] - u[2] * a[1], u[2] * a[0] - u[0] * a[2], u[0] * a[1] - u[1] * a[0]];
  const bin = new Int16Array(n), rad = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const d = [pos[3 * i] - c[0], pos[3 * i + 1] - c[1], pos[3 * i + 2] - c[2]], x = dot(d, a), y = dot(d, b);
    const th = Math.atan2(y, x) + Math.PI;
    bin[i] = Math.min(NB - 1, Math.floor(th / (2 * Math.PI) * NB)); rad[i] = Math.hypot(x, y);
    lo[bin[i]] = Math.min(lo[bin[i]], rad[i]); hi[bin[i]] = Math.max(hi[bin[i]], rad[i]);
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const w = hi[bin[i]] - lo[bin[i]];
    out[i] = w > 1e-4 ? 1 - Math.min(1, Math.max(0, (rad[i] - lo[bin[i]]) / w)) : 1;
  }
  return out;
}

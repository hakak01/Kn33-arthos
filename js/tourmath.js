// Phase 6 diagnostic tour: the stops and the pure maths (plain JS, no three.js; shared with tests/tour.test.mjs).
// Scan frame, metres in code; the user sees mm, degrees and seconds.

// scan frame mm (atlas as built). follows: what moves the point (patella sliders, meniscus trace warp, or nothing)
export const STOPS = [
  { name: 'Patellofemoral joint', short: 'PF joint', hint: 'Under the patella: look up at its cartilage.',
    pts: [{ p: [1.6, -13.6, 7.9], follows: 'patella' }] },
  { name: 'Trochlea', short: 'Trochlea', hint: 'The groove at the front of the femur, above the patella.',
    pts: [{ p: [-2.5, -7.6, -6.4] }] },
  { name: 'Notch with ACL', short: 'Notch + ACL', hint: 'Into the notch: the ACL runs from the tibia up to the lateral wall.',
    pts: [{ p: [-5.7, -42.0, 20.1] }] },   // v24.0: on the ACL after its tibial end moved back
  { name: 'PCL', short: 'PCL', hint: 'Behind and medial to the ACL, on the medial wall of the notch.',
    pts: [{ p: [-0.3, -36.8, 3.4] }] },
  { name: 'Medial condyle and plateau', short: 'Medial comp.', hint: 'Medial compartment: condyle above, plateau below.',
    pts: [{ p: [17.1, -55.1, 14.4] }] },
  { name: 'Medial meniscus horns', short: 'MM horns', hint: 'Medial meniscus: anterior horn, then posterior horn.',
    pts: [{ p: [9.7, -44.5, 29.4], follows: 'medial_meniscus', label: 'anterior horn', tag: 'ant.' },
      { p: [20.1, -58.3, -10.4], follows: 'medial_meniscus', label: 'posterior horn', tag: 'post.' }] },
  { name: 'Lateral compartment', short: 'Lateral comp.', hint: 'Lateral compartment: condyle above, plateau below.',
    pts: [{ p: [-21.7, -45.4, 21.8] }] },
  { name: 'Lateral meniscus', short: 'Lat. meniscus', hint: 'Body of the lateral meniscus (its outer part).',
    pts: [{ p: [-32.5, -46.8, 14.8], follows: 'lateral_meniscus' }] },
  { name: 'Popliteus hiatus', short: 'Popl. hiatus', hint: 'Back-outer corner of the lateral meniscus (posterolateral).',
    pts: [{ p: [-33.2, -49.1, 2.4], follows: 'lateral_meniscus' }] },
];

const HIT_MM = 0.5, REARM_MM = 1.5;
const D2R = Math.PI / 180;

// ---------- pure maths (plain arrays, metres; also used by tests/tour.test.mjs) ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = a => Math.hypot(a[0], a[1], a[2]);

/** Is target t in view from lens L looking along unit dir v? clearDist(x,y,z) = distance (m) to what blocks the view.
 *  Returns { ok, why, mm, deg }: why = '' | 'far' | 'close' | 'off centre' | 'blocked'. */
export function viewCheck(L, v, t, o, clearDist) {
  const d = sub(t, L), dist = len(d), mm = dist * 1000;
  const deg = Math.acos(Math.max(-1, Math.min(1, (d[0] * v[0] + d[1] * v[1] + d[2] * v[2]) / Math.max(dist, 1e-9)))) / D2R;
  let why = '';
  if (mm > o.maxMM) why = 'far';
  else if (mm < o.minMM) why = 'close';
  else if (deg > o.coneDeg) why = 'off centre';
  else if (clearDist) {
    // march from the lens to 1.5 mm before the target (the target itself lies on a surface)
    const n = Math.max(2, Math.ceil(mm));
    for (let i = 1; i < n; i++) {
      const f = i / n;
      if ((1 - f) * dist < 0.0015) break;
      if (clearDist(L[0] + d[0] * f, L[1] + d[1] * f, L[2] + d[2] * f) < 0.0002) { why = 'blocked'; break; }
    }
  }
  return { ok: !why, why, mm, deg };
}

/** Hit counter with hysteresis: a touch (< HIT_MM) counts once, then again only after the tip was > REARM_MM away. */
export class HitCounter {
  constructor() { this.n = 0; this.armed = true; }
  update(mm) {
    if (mm === null || !Number.isFinite(mm)) return false;
    if (this.armed && mm < HIT_MM) { this.n++; this.armed = false; return true; }
    if (mm > REARM_MM) this.armed = true;
    return false;
  }
}

/** m:ss from seconds. */
export const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

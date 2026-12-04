// DISEASE PLAN phase 3: the probe hand as a SHAVER (plain JS, no three.js: Node tests + the app, js/shaver.js).
// The same real instrument (the probe rod) is drawn as a 4.5 mm motorised shaver: a straight tube on the real shaft line,
// round end at the real probe's bend, a side WINDOW near the end. The window turns with the hand (roll), default opposite
// the hook (the back of the real probe is what touches the tissue there). Trigger = run.
// Removal: each meniscus has a CUT GRID in its BUILT frame (as built, before the trace warp / squash / torn-piece moves,
// so the cut stays with the tissue): R = signed distance (m) to the removed tissue (union of bite spheres, < 0 = removed).
// The meniscus is then max(meniscus distance, −R) (stop rule, contact, box mode). The picture: the old surface is hidden
// where R < 0 (shader) and a new surface (the cut wall, R = 0 inside the meniscus) is made by surface nets (wallMesh).
// Rim: the remaining peripheral rim width at half height along the meniscus (rimOf): a cut through the rim (segmental) loses
// the hoop function = like a total meniscectomy in load bearing (Lee et al. 2006, Am J Sports Med 34:1334, doi 10.1177/0363546506286786).
// Metres, scan (knee.glb) frame.

export const SHAVER = {
  R: 0.00225,            // outer tube radius: 4.5 mm shaver
  endM: 0.0015,          // the round end is this far past the probe's bend (where the real probe's metal ends)
  winFromEndM: 0.0024,   // the window starts just behind the round end (2.4 mm from the tip) ...
  winLenM: 0.0045,       // ... and is 4.5 mm long
  winHalfDeg: 50,        // ... and ±50° wide around its direction
  winDeg: 180,           // window direction, turned about the shaft from the hook direction (180 = opposite the hook)
  viewM: 0.03,           // the detailed part (window, blade) the scope sees: the last 30 mm
  reachM: 0.001,         // the window bites tissue this close to it ...
  faceCos: 0.5,          // ... when it faces the tissue within 60°
  biteR: 0.0022,         // bite sphere radius (about half the window length)
  depthM: 0.002,         // how deep one pass cuts: suction pulls the tissue into the window
  depthTornM: 0.003,     // a torn (loose) piece is pulled in further ...
  rateMs: 0.004,         // ... the cut deepens at this speed (m/s) while the window stays on the tissue
  rateTornMs: 0.01,      // ... and faster in a torn piece (torn pieces go first)
  deepMaxM: 0.006,       // window HELD STILL on the spot: the cut goes on deeper, up to this (the real silicone meniscus
  deepRateMs: 0.0015,    // stops the hand, so the hand cannot follow the cut in), at this slower speed
  dwellM: 0.0015,        // "held still" = the window stays within this of where it stopped
  cellM: 0.0005,         // cut grid cell
  capM: 0.003,           // cut grid values are stored up to this distance
  marginM: 0.003,        // grid margin around the meniscus
};
// Rim result: narrowest rim ≥ minMM = kept; < cutMM = cut through (segmental); between = thin. Measured every stepDeg.
export const RIM = { minMM: 2, cutMM: 0.5, stepDeg: 3, stepM: 0.00025 };

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const n = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
const along = (p, d, s) => [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s];

/**
 * Shaver points in the grip frame from the probe's hook frame (js/probemath.js hookFrame: d shaft dir, h hook dir, corner).
 * lenM = shaft length (clamp -> bend). winDeg = window turn about the shaft from the hook direction.
 * Returns { d, n (window direction), end (round end), dome (centre of the round end), win (window centre, on the tube),
 *   back (window's back end on the axis), base (clamp end) }.
 */
export function shaverFrame(f, lenM, winDeg = SHAVER.winDeg) {
  const d = unit(f.d), a = winDeg * Math.PI / 180, c = cross(d, f.h);
  const n = unit(f.h.map((x, i) => x * Math.cos(a) + c[i] * Math.sin(a)));
  const end = along(f.corner, d, SHAVER.endM), dome = along(end, d, -SHAVER.R);
  const mid = along(end, d, -(SHAVER.winFromEndM + SHAVER.winLenM / 2));
  return { d, n, end, dome, win: along(mid, n, SHAVER.R), mid, base: along(f.corner, d, -lenM) };
}

/** Cut depth (m) after dt: grows while the shaver runs with its window on tissue, else 0. One pass (sweeping) cuts up to
 *  depthM (torn piece depthTornM); held still (dwell) it goes on deeper, slower, up to deepMaxM. */
export function biteDepth(prev, dt, running, touching, torn, dwell = false) {
  if (!running || !touching) return 0;
  const pass = torn ? SHAVER.depthTornM : SHAVER.depthM;
  if (prev < pass) return Math.min(pass, prev + (torn ? SHAVER.rateTornMs : SHAVER.rateMs) * dt);
  return dwell ? Math.min(SHAVER.deepMaxM, prev + SHAVER.deepRateMs * dt) : pass;
}

/** The bite sphere for window centre w, window direction n (unit, towards the tissue), depth: { c, r }. Its front reaches
 *  `depth` past the window; its back stays inside the shaver tube. */
export function biteSphere(w, n, depth) {
  return { c: along(w, n, depth - SHAVER.biteR), r: SHAVER.biteR };
}

/** Cut grid over one meniscus (built frame): samples at lo + cell·(i, j, k). R = distance to the removed tissue (capped). */
export class CutGrid {
  /** lo, hi = box corners (m). */
  constructor(lo, hi, cell = SHAVER.cellM, cap = SHAVER.capM) {
    this.h = cell; this.cap = cap; this.o = [...lo];
    this.n = [0, 1, 2].map(a => Math.max(2, Math.ceil((hi[a] - lo[a]) / cell) + 1));
    this.N = this.n[0] * this.n[1] * this.n[2];
    this.R = new Float32Array(this.N).fill(cap);
    this.men = null;            // meniscus signed distance at each sample (setMen)
    this.menCells = 0;          // samples inside the meniscus
    this.reset();
  }

  /** Nothing removed. */
  reset() {
    this.R.fill(this.cap);
    this.removed = 0;           // samples inside the meniscus that are removed
    this.box = null;            // [i0, j0, k0, i1, j1, k1] samples touched by bites (inclusive), or null
    this.version = 0;
  }

  get any() { return !!this.box; }
  id(i, j, k) { return i + this.n[0] * (j + this.n[1] * k); }
  at(i, j, k) { return [this.o[0] + i * this.h, this.o[1] + j * this.h, this.o[2] + k * this.h]; }

  /** Fill the meniscus field from f(x, y, z) (signed distance, built frame). */
  setMen(f) {
    const [nx, ny, nz] = this.n, m = this.men = new Float32Array(this.N);
    let c = 0;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const p = this.at(i, j, k), v = f(p[0], p[1], p[2]);
      m[this.id(i, j, k)] = v;
      if (v < 0) c++;
    }
    this.menCells = c;
  }

  /** Remove a sphere (centre c, radius r, built frame). Returns how many meniscus samples it removed now. */
  bite(c, r) {
    const h = this.h, o = this.o, [nx, ny, nz] = this.n, reach = r + this.cap;
    const lo = [0, 1, 2].map(a => Math.max(0, Math.floor((c[a] - reach - o[a]) / h)));
    const hi = [0, 1, 2].map(a => Math.min(this.n[a] - 1, Math.ceil((c[a] + reach - o[a]) / h)));
    if (lo[0] > hi[0] || lo[1] > hi[1] || lo[2] > hi[2]) return 0;
    let got = 0, touched = false;
    for (let k = lo[2]; k <= hi[2]; k++) {
      const z = o[2] + k * h - c[2];
      for (let j = lo[1]; j <= hi[1]; j++) {
        const y = o[1] + j * h - c[1];
        let q = this.id(lo[0], j, k);
        for (let i = lo[0]; i <= hi[0]; i++, q++) {
          const x = o[0] + i * h - c[0], v = Math.sqrt(x * x + y * y + z * z) - r;
          if (v >= this.R[q]) continue;
          if (this.R[q] >= 0 && v < 0 && this.men && this.men[q] < 0) got++;
          this.R[q] = v; touched = true;
        }
      }
    }
    if (!touched) return 0;
    const b = this.box;
    this.box = b ? [Math.min(b[0], lo[0]), Math.min(b[1], lo[1]), Math.min(b[2], lo[2]), Math.max(b[3], hi[0]), Math.max(b[4], hi[1]), Math.max(b[5], hi[2])]
      : [lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]];
    this.removed += got;
    this.version++;
    return got;
  }

  /** Trilinear value of array a (R or men) at built point p; outside the grid: `out`. */
  sample(a, x, y, z, out) {
    const h = this.h, u = (x - this.o[0]) / h, v = (y - this.o[1]) / h, w = (z - this.o[2]) / h, [nx, ny, nz] = this.n;
    if (!(u >= 0 && v >= 0 && w >= 0 && u <= nx - 1 && v <= ny - 1 && w <= nz - 1)) return out;
    const i = Math.min(nx - 2, Math.floor(u)), j = Math.min(ny - 2, Math.floor(v)), k = Math.min(nz - 2, Math.floor(w));
    const tx = u - i, ty = v - j, tz = w - k, sx = 1, sy = nx, sz = nx * ny, p = this.id(i, j, k);
    const c00 = a[p] + (a[p + sx] - a[p]) * tx, c10 = a[p + sy] + (a[p + sy + sx] - a[p + sy]) * tx;
    const c01 = a[p + sz] + (a[p + sz + sx] - a[p + sz]) * tx, c11 = a[p + sz + sy] + (a[p + sz + sy + sx] - a[p + sz + sy]) * tx;
    const c0 = c00 + (c10 - c00) * ty, c1 = c01 + (c11 - c01) * ty;
    return c0 + (c1 - c0) * tz;
  }

  /** Distance (m) to the removed tissue at built point p (cap when nothing removed near). Fast when far from any cut. */
  dist(x, y, z) {
    const b = this.box;
    if (!b) return this.cap;
    const h = this.h, o = this.o;
    if (x < o[0] + b[0] * h || y < o[1] + b[1] * h || z < o[2] + b[2] * h || x > o[0] + b[3] * h || y > o[1] + b[4] * h || z > o[2] + b[5] * h) return this.cap;
    return this.sample(this.R, x, y, z, this.cap);
  }

  /** Meniscus distance from the grid (m), built frame; `out` outside the grid. */
  menAt(x, y, z, out = 1) { return this.men ? this.sample(this.men, x, y, z, out) : out; }

  /** Removed meniscus volume (mm³) and the share of the whole meniscus (%). */
  removedMM3() { return this.removed * (this.h * 1000) ** 3; }
  removedPct() { return this.menCells ? 100 * this.removed / this.menCells : 0; }

  /** Bytes for the shader (2 per sample: cut, meniscus; value v -> 0..255 over ±cap). box = samples to write (all if null). */
  bytes(out = new Uint8Array(2 * this.N), box = null) {
    const [nx, ny, nz] = this.n, cap = this.cap, men = this.men;
    const b = box || [0, 0, 0, nx - 1, ny - 1, nz - 1];
    const enc = v => Math.max(0, Math.min(255, Math.round((v / cap * 0.5 + 0.5) * 255)));
    for (let k = b[2]; k <= b[5]; k++) for (let j = b[1]; j <= b[4]; j++) {
      let q = this.id(b[0], j, k);
      for (let i = b[0]; i <= b[3]; i++, q++) { out[2 * q] = enc(this.R[q]); out[2 * q + 1] = men ? enc(men[q]) : 0; }
    }
    return out;
  }
}

/** Shader decode of one byte (0..255) back to metres: the same as the GLSL in js/shaver.js. */
export const decodeByte = (b, cap = SHAVER.capM) => (b / 255 - 0.5) * 2 * cap;

/** Wall chunks: the cut wall is made in blocks of CHUNK × CHUNK × CHUNK cells, so a bite rebuilds only the blocks it touched. */
export const CHUNK = 16;

/** Cell range [x0, y0, z0, x1, y1, z1) (upper end not included) of chunk (cx, cy, cz). */
export function chunkCells(G, c) {
  return [0, 1, 2].map(a => c[a] * CHUNK).concat([0, 1, 2].map(a => Math.min(G.n[a] - 1, (c[a] + 1) * CHUNK)));
}

/** Chunks (as [cx, cy, cz]) whose wall can change when samples lo..hi (inclusive) change. */
export function chunksOf(G, lo, hi) {
  const out = [], a = [0, 1, 2].map(i => Math.max(0, Math.floor((lo[i] - 1) / CHUNK))), b = [0, 1, 2].map(i => Math.floor(Math.min(G.n[i] - 2, hi[i]) / CHUNK));
  for (let z = a[2]; z <= b[2]; z++) for (let y = a[1]; y <= b[1]; y++) for (let x = a[0]; x <= b[0]; x++) out.push([x, y, z]);
  return out;
}

/**
 * The cut wall (surface nets on R = 0), built frame, for the cells in cb = [x0, y0, z0, x1, y1, z1) (default: all touched
 * cells). Each grid edge belongs to the block holding its start sample, so blocks join without gaps (their shared vertices
 * are made the same way in both). Only cells near the meniscus (meniscus distance < one cell at a corner) get a vertex, so
 * the wall outside the meniscus is not made (the shader hides what is left). Faces point INTO the removed tissue (out of
 * what remains). Returns { pos, normal (−∇R, unit), index, n (vertices) }.
 */
export function wallMesh(G, cb = null) {
  const empty = { pos: new Float32Array(0), normal: new Float32Array(0), index: new Uint32Array(0), n: 0 };
  if (!G.box) return empty;
  if (!cb) cb = [G.box[0], G.box[1], G.box[2], Math.min(G.n[0] - 1, G.box[3]), Math.min(G.n[1] - 1, G.box[4]), Math.min(G.n[2] - 1, G.box[5])];
  const R = G.R, M = G.men, h = G.h, o = G.o;
  const I0 = Math.max(0, cb[0] - 1), J0 = Math.max(0, cb[1] - 1), K0 = Math.max(0, cb[2] - 1);   // vertex cells: one more layer below
  const I1 = Math.min(G.n[0] - 1, cb[3]), J1 = Math.min(G.n[1] - 1, cb[4]), K1 = Math.min(G.n[2] - 1, cb[5]);
  const cx = I1 - I0, cy = J1 - J0, cz = K1 - K0;              // cells
  if (cx < 1 || cy < 1 || cz < 1) return empty;
  const cid = (i, j, k) => (i - I0) + cx * ((j - J0) + cy * (k - K0));
  const vIndex = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [];
  const C = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const val = new Float64Array(8);
  for (let k = K0; k < K1; k++) for (let j = J0; j < J1; j++) for (let i = I0; i < I1; i++) {
    let neg = 0, menMin = Infinity;
    for (let c = 0; c < 8; c++) {
      const q = G.id(i + C[c][0], j + C[c][1], k + C[c][2]);
      val[c] = R[q]; if (R[q] < 0) neg++;
      if (M && M[q] < menMin) menMin = M[q];
    }
    if (neg === 0 || neg === 8 || (M && menMin > h)) continue;
    let sx = 0, sy = 0, sz = 0, m = 0;
    for (const [a, b] of E) {
      if ((val[a] < 0) === (val[b] < 0)) continue;
      const t = val[a] / (val[a] - val[b]);
      sx += C[a][0] + (C[b][0] - C[a][0]) * t; sy += C[a][1] + (C[b][1] - C[a][1]) * t; sz += C[a][2] + (C[b][2] - C[a][2]) * t; m++;
    }
    vIndex[cid(i, j, k)] = pos.length / 3;
    pos.push(o[0] + (i + sx / m) * h, o[1] + (j + sy / m) * h, o[2] + (k + sz / m) * h);
  }
  // quads: one per grid edge with a sign change, joining the 4 cells around it (normal towards the removed side).
  // Edge = start sample s (in the block's cells cb) + axis a; it needs cells s − e_u, s − e_v (vertex cells start one lower).
  const idx = [], vlo = [I0, J0, K0], hi = [I1, J1, K1], s = [0, 0, 0], e0 = [cb[0], cb[1], cb[2]];
  for (let a = 0; a < 3; a++) {
    const u = (a + 1) % 3, v = (a + 2) % 3;
    for (s[2] = e0[2]; s[2] < hi[2]; s[2]++) for (s[1] = e0[1]; s[1] < hi[1]; s[1]++) for (s[0] = e0[0]; s[0] < hi[0]; s[0]++) {
      if (s[a] + 1 > G.n[a] - 1 || s[u] - 1 < vlo[u] || s[v] - 1 < vlo[v]) continue;
      const q0 = G.id(s[0], s[1], s[2]), q1 = q0 + (a === 0 ? 1 : a === 1 ? G.n[0] : G.n[0] * G.n[1]);
      const in0 = R[q0] < 0, in1 = R[q1] < 0;
      if (in0 === in1) continue;
      const cell = (du, dv) => { const c = [s[0], s[1], s[2]]; c[u] += du; c[v] += dv; return vIndex[cid(c[0], c[1], c[2])]; };
      const v0 = cell(-1, -1), v1 = cell(0, -1), v2 = cell(0, 0), v3 = cell(-1, 0);
      if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) continue;
      if (in1) idx.push(v0, v1, v2, v0, v2, v3); else idx.push(v0, v2, v1, v0, v3, v2);
    }
  }
  // normals: −∇R (the same in every block, so the joins do not show)
  const n = pos.length / 3, nor = new Float32Array(pos.length), e = 0.3 * h;
  for (let i = 0; i < n; i++) {
    const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2], f = (X, Y, Z) => G.sample(R, X, Y, Z, G.cap);
    const g = unit([f(x - e, y, z) - f(x + e, y, z), f(x, y - e, z) - f(x, y + e, z), f(x, y, z - e) - f(x, y, z + e)]);
    nor[3 * i] = g[0]; nor[3 * i + 1] = g[1]; nor[3 * i + 2] = g[2];
  }
  return { pos: Float32Array.from(pos), normal: nor, index: Uint32Array.from(idx), n };
}

/**
 * Rim left after the shaving: at every stepDeg around the meniscus, walk in from the outer rim at half height until the
 * first removed point. F = polar frame, prof(th) = { rin, rout, hin, hout, hb } (js/menwarp.js profileSampler),
 * toXYZ(th, r, h) = built point (js/menwarp.js fromPolar). Returns { status: 'none' | 'kept' | 'thin' | 'cut',
 *   narrowMM (narrowest rim), thDeg (where), widthMM (meniscus width there), mostPct (most of the width removed), n (angles shaved) }.
 */
export function rimOf(G, prof, toXYZ) {
  const out = { status: 'none', narrowMM: null, thDeg: null, widthMM: null, mostPct: 0, n: 0 };
  if (!G.any) return out;
  for (let deg = 0; deg < 360; deg += RIM.stepDeg) {
    const th = deg * Math.PI / 180, q = prof(th), w = q.rout - q.rin;
    for (let r = q.rout - RIM.stepM; r > q.rin; r -= RIM.stepM) {
      const s = (r - q.rin) / w, top = q.hin + (q.hout - q.hin) * s, p = toXYZ(th, r, q.hb + 0.5 * (top - q.hb));
      if (!(G.menAt(p[0], p[1], p[2]) < 0)) continue;             // not meniscus here (gap between the horns, etc.)
      if (!(G.dist(p[0], p[1], p[2]) < 0)) continue;
      const rimMM = Math.max(0, (q.rout - r) * 1000), pct = 100 * (r - q.rin) / w;
      out.n++;
      if (out.narrowMM === null || rimMM < out.narrowMM) Object.assign(out, { narrowMM: rimMM, thDeg: deg, widthMM: w * 1000 });
      out.mostPct = Math.max(out.mostPct, pct);
      break;
    }
  }
  if (out.narrowMM !== null) out.status = out.narrowMM < RIM.cutMM ? 'cut' : out.narrowMM < RIM.minMM ? 'thin' : 'kept';
  return out;
}

/** One line for the panel, e.g. "Rim KEPT: narrowest 4.2 mm (at 150°), most 55 % of the width removed". */
export function rimText(r) {
  if (!r || r.status === 'none') return 'Rim: nothing removed at half height';
  const head = { kept: 'Rim KEPT', thin: 'Rim THIN', cut: 'Rim CUT THROUGH (hoop fibres lost)' }[r.status];
  return `${head}: narrowest ${r.narrowMM.toFixed(1)} mm (at ${r.thDeg}°), most ${r.mostPct.toFixed(0)} % of the width removed`;
}

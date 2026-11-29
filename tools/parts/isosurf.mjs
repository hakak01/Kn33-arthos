// Phase 3 helpers (Node, dev tool): sample a field on a grid, cut out its zero surface, smooth it.
// Surface nets (Gibson 1998, "Constrained elastic surface nets"): one vertex per grid cell the surface passes through,
// placed at the mean of the edge crossings; one quad per grid edge that changes sign. Prints nothing.

/**
 * Sample f(x, y, z) on a grid (cell metres) over box { min, max }. Two passes: a coarse grid (2 cells), then the fine
 * grid, exact only where the coarse value is within `band` metres of zero (elsewhere the coarse value, interpolated).
 * Returns { o, n: [nx, ny, nz], cell, G: Float32Array, exact: number of exact samples }.
 */
export function sampleGrid(f, box, cell, band) {
  const o = box.min, n = [0, 1, 2].map(a => Math.ceil((box.max[a] - o[a]) / cell) + 1);
  const m = n.map(k => Math.ceil((k - 1) / 2) + 1), C = new Float32Array(m[0] * m[1] * m[2]);
  for (let k = 0; k < m[2]; k++) for (let j = 0; j < m[1]; j++) for (let i = 0; i < m[0]; i++)
    C[(k * m[1] + j) * m[0] + i] = f(o[0] + 2 * i * cell, o[1] + 2 * j * cell, o[2] + 2 * k * cell);
  const G = new Float32Array(n[0] * n[1] * n[2]);
  let exact = 0;
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    const u = [i / 2, j / 2, k / 2], c0 = u.map((x, a) => Math.min(Math.floor(x), m[a] - 2)), t = u.map((x, a) => x - c0[a]);
    let s = 0, lo = Infinity, hi = -Infinity;
    for (let c = 0; c < 8; c++) {
      const di = c & 1, dj = (c >> 1) & 1, dk = c >> 2;
      const v = C[((c0[2] + dk) * m[1] + c0[1] + dj) * m[0] + c0[0] + di];
      s += v * (di ? t[0] : 1 - t[0]) * (dj ? t[1] : 1 - t[1]) * (dk ? t[2] : 1 - t[2]);
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
    const near = Math.abs(s) < band || (lo < band && hi > -band);
    G[(k * n[1] + j) * n[0] + i] = near ? f(o[0] + i * cell, o[1] + j * cell, o[2] + k * cell) : s;
    if (near) exact++;
  }
  return { o, n, cell, G, exact };
}

/**
 * Zero surface of a sampled grid. Triangles face the NEGATIVE side (normal = direction in which the value falls).
 * Returns { V: Float64Array xyz, T: Uint32Array, open: number of sign changes / negative samples on the box faces,
 *   openPts: the negative box-face samples (x, y, z) }.
 */
export function surfaceNets({ o, n, cell, G }) {
  const [nx, ny, nz] = n, at = (i, j, k) => G[(k * ny + j) * nx + i];
  const vid = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1), cid = (i, j, k) => (k * (ny - 1) + j) * (nx - 1) + i;
  const V = [];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let neg = 0;
    const g = [];
    for (let c = 0; c < 8; c++) { const v = at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2)); g.push(v); if (v < 0) neg++; }
    if (neg === 0 || neg === 8) continue;
    const s = [0, 0, 0];
    let m = 0;
    for (let c = 0; c < 8; c++) for (const a of [0, 1, 2]) {        // the 12 cell edges (each once: from the corner with bit a = 0)
      if (c & (1 << a)) continue;
      const d = c | (1 << a), g0 = g[c], g1 = g[d];
      if ((g0 < 0) === (g1 < 0)) continue;
      const t = g0 / (g0 - g1);
      for (const b of [0, 1, 2]) s[b] += ((c >> b) & 1) + (b === a ? t : 0);
      m++;
    }
    vid[cid(i, j, k)] = V.length / 3;
    V.push(o[0] + (i + s[0] / m) * cell, o[1] + (j + s[1] / m) * cell, o[2] + (k + s[2] / m) * cell);
  }
  const T = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) [b, d] = [d, b];
    // split along the shorter diagonal
    const l = (p, q) => (V[3 * p] - V[3 * q]) ** 2 + (V[3 * p + 1] - V[3 * q + 1]) ** 2 + (V[3 * p + 2] - V[3 * q + 2]) ** 2;
    if (l(a, c) <= l(b, d)) T.push(a, b, c, a, c, d); else T.push(a, b, d, b, c, d);
  };
  let open = 0;
  const openPts = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const g0 = at(i, j, k);
    // edge along x: cells (i, j-1..j, k-1..k); quad (y,z) counter-clockwise = normal +x; we want -grad: flip if g0 < 0
    if (i < nx - 1 && (g0 < 0) !== (at(i + 1, j, k) < 0)) {
      if (j === 0 || k === 0 || j === ny - 1 || k === nz - 1) open++;
      else quad(vid[cid(i, j - 1, k - 1)], vid[cid(i, j, k - 1)], vid[cid(i, j, k)], vid[cid(i, j - 1, k)], g0 < 0);
    }
    if (j < ny - 1 && (g0 < 0) !== (at(i, j + 1, k) < 0)) {
      if (i === 0 || k === 0 || i === nx - 1 || k === nz - 1) open++;
      else quad(vid[cid(i - 1, j, k - 1)], vid[cid(i - 1, j, k)], vid[cid(i, j, k)], vid[cid(i, j, k - 1)], g0 < 0);
    }
    if (k < nz - 1 && (g0 < 0) !== (at(i, j, k + 1) < 0)) {
      if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) open++;
      else quad(vid[cid(i - 1, j - 1, k)], vid[cid(i, j - 1, k)], vid[cid(i, j, k)], vid[cid(i - 1, j, k)], g0 < 0);
    }
    // box faces: a negative sample on the box edge means the surface would be cut open there
    if (g0 < 0 && (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1)) { open++; openPts.push([o[0] + i * cell, o[1] + j * cell, o[2] + k * cell]); }
  }
  return { V: Float64Array.from(V), T: Uint32Array.from(T), open, openPts };
}

/** Keep only triangles where keep(t) is true, and connected pieces with at least minTri triangles; drop unused vertices. */
export function cleanMesh(V, T, keep = () => true, minTri = 0) {
  const nT = T.length / 3, ok = new Uint8Array(nT);
  for (let t = 0; t < nT; t++) ok[t] = keep(t) ? 1 : 0;
  // connected pieces (through shared vertices), union-find
  const par = Int32Array.from({ length: V.length / 3 }, (_, i) => i);
  const find = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < nT; t++) if (ok[t]) { const a = find(T[3 * t]); par[find(T[3 * t + 1])] = a; par[find(T[3 * t + 2])] = a; }
  const size = new Map();
  for (let t = 0; t < nT; t++) if (ok[t]) { const r = find(T[3 * t]); size.set(r, (size.get(r) || 0) + 1); }
  const map = new Int32Array(V.length / 3).fill(-1), P = [], out = [];
  for (let t = 0; t < nT; t++) {
    if (!ok[t] || size.get(find(T[3 * t])) < minTri) continue;
    for (let c = 0; c < 3; c++) {
      const v = T[3 * t + c];
      if (map[v] < 0) { map[v] = P.length / 3; P.push(V[3 * v], V[3 * v + 1], V[3 * v + 2]); }
      out.push(map[v]);
    }
  }
  return { V: Float64Array.from(P), T: Uint32Array.from(out), pieces: [...size.values()].filter(s => s >= minTri).length };
}

/** Taubin smoothing (λ|μ, no shrinking), `iters` rounds; vertices with fixed[i] = 1 stay. In place. */
export function taubin(V, T, iters = 4, lambda = 0.5, mu = -0.53, fixed = null) {
  const nV = V.length / 3, nb = Array.from({ length: nV }, () => new Set());
  for (let t = 0; t < T.length; t += 3) for (let c = 0; c < 3; c++) { const a = T[t + c], b = T[t + (c + 1) % 3]; nb[a].add(b); nb[b].add(a); }
  const L = nb.map(s => [...s]), D = new Float64Array(V.length);
  const step = f => {
    for (let i = 0; i < nV; i++) {
      const l = L[i];
      if (!l.length || (fixed && fixed[i])) { D[3 * i] = D[3 * i + 1] = D[3 * i + 2] = 0; continue; }
      for (let a = 0; a < 3; a++) { let s = 0; for (const j of l) s += V[3 * j + a]; D[3 * i + a] = f * (s / l.length - V[3 * i + a]); }
    }
    for (let i = 0; i < V.length; i++) V[i] += D[i];
  };
  for (let it = 0; it < iters; it++) { step(lambda); step(mu); }
}

/** Signed volume of a closed mesh (positive when the triangles face outward). */
export function signedVolume(V, T) {
  let s = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = 3 * T[t], b = 3 * T[t + 1], c = 3 * T[t + 2];
    s += V[a] * (V[b + 1] * V[c + 2] - V[b + 2] * V[c + 1]) - V[a + 1] * (V[b] * V[c + 2] - V[b + 2] * V[c]) + V[a + 2] * (V[b] * V[c + 1] - V[b + 1] * V[c]);
  }
  return s / 6;
}

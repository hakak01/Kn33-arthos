// Smooth non-rigid warp (Phase 2, dev tool, Node). Plain arrays, metres. Prints nothing.
// Moves a set of meshes (all their vertices V) so that some of their vertices ("samples", e.g. the cartilage outer
// surface) land on a target surface (the scanned Sawbones bone). Coarse to fine, like non-rigid ICP:
//   each round: sample -> nearest target point (forward) and target point -> nearest sample (backward), only pairs
//   closer than maxD with matching normals; the pair shifts are averaged into control points (cells of σ/2), and a
//   Gaussian-weighted average of them (width σ) moves EVERY vertex. Large σ first (whole-bone bends), small σ last.
//   Where the target has no surface (scan holes), the field carries the neighbours' shift (smooth fill).
// Same idea as a Gaussian motion-coherence field (Myronenko & Song 2010, "Point set registration: Coherent Point
// Drift", IEEE TPAMI 32:2262) and non-rigid ICP (Amberg et al. 2007, CVPR).
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

/** Spatial hash of points (Float64Array xyz) for neighbour searches within `cell`. */
export function makeGrid(P, ids, cell) {
  const m = new Map(), K = (i, j, k) => ((i + 2048) * 4096 + (j + 2048)) * 4096 + (k + 2048);
  for (const id of ids) {
    const k = K(Math.floor(P[3 * id] / cell), Math.floor(P[3 * id + 1] / cell), Math.floor(P[3 * id + 2] / cell));
    let a = m.get(k); if (!a) m.set(k, a = []); a.push(id);
  }
  return {
    /** Calls fn(id) for every point in the 27 cells around (x,y,z). */
    near(x, y, z, fn) {
      const i = Math.floor(x / cell), j = Math.floor(y / cell), k = Math.floor(z / cell);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
        const L = m.get(K(i + a, j + b, k + c));
        if (L) for (const id of L) fn(id);
      }
    },
  };
}

/**
 * Target surface: closest(x,y,z) -> { p:[3], d, n:[3] } (face normal), and pts/nrm = area-weighted samples on it.
 * pos/idx: the target mesh (metres); only triangles [0, nTri) are used (e.g. the scanned part, not the patches).
 */
export function makeTarget(pos, idx, nTri, nSamples = 20000) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(pos), 3));
  g.setIndex(new THREE.BufferAttribute(Uint32Array.from(idx.slice(0, 3 * nTri)), 1));
  const I = g.index.array.slice(), P = g.attributes.position.array;   // copy: the BVH re-orders the index
  const nrmOf = t => {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], L = Math.hypot(...n) || 1;
    return { n: n.map(x => x / L), area: L / 2, a, b, c };
  };
  const bvh = new MeshBVH(g), gi = g.index.array;
  const v = new THREE.Vector3(), hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  const faceN = t => {                         // normal of BVH face t (BVH index order)
    const a = 3 * gi[3 * t], b = 3 * gi[3 * t + 1], c = 3 * gi[3 * t + 2];
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], L = Math.hypot(...n) || 1;
    return n.map(x => x / L);
  };
  const closest = (x, y, z, maxM = Infinity) => {
    v.set(x, y, z);
    if (!bvh.closestPointToPoint(v, hit, 0, maxM)) return null;
    return { p: hit.point.toArray(), d: hit.distance, n: faceN(hit.faceIndex) };
  };
  // samples (fixed seed)
  const nT = I.length / 3, cum = new Float64Array(nT);
  let tot = 0;
  for (let t = 0; t < nT; t++) { tot += nrmOf(t).area; cum[t] = tot; }
  let s = 11;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const pts = new Float64Array(3 * nSamples), nrm = new Float64Array(3 * nSamples);
  for (let k = 0; k < nSamples; k++) {
    const r = rnd() * tot;
    let lo = 0, hi = nT - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
    const f = nrmOf(lo);
    let u = rnd(), w = rnd();
    if (u + w > 1) { u = 1 - u; w = 1 - w; }
    for (let a = 0; a < 3; a++) {
      pts[3 * k + a] = P[f.a + a] + u * (P[f.b + a] - P[f.a + a]) + w * (P[f.c + a] - P[f.a + a]);
      nrm[3 * k + a] = f.n[a];
    }
  }
  return { closest, pts, nrm, n: nSamples };
}

/** Vertex normals (area weighted) of a triangle mesh: Float64Array xyz. */
export function vertexNormals(V, T) {
  const N = new Float64Array(V.length);
  for (let t = 0; t < T.length; t += 3) {
    const a = 3 * T[t], b = 3 * T[t + 1], c = 3 * T[t + 2];
    const e1 = [V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]], e2 = [V[c] - V[a], V[c + 1] - V[a + 1], V[c + 2] - V[a + 2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) N[i + k] += n[k];
  }
  for (let i = 0; i < N.length; i += 3) { const L = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= L; N[i + 1] /= L; N[i + 2] /= L; }
  return N;
}

/**
 * Warp in place. V: Float64Array (all vertices that move), S: sample vertex ids, NS: their unit normals (Float64Array
 * 3·S.length, kept fixed: the bends are small), tgt: makeTarget(). schedule: [{ sigma, iters, maxD }] (metres).
 * Returns per level { sigma, medMM, p90MM, pairs } of the forward distances after the level.
 */
export function nonRigid(V, S, NS, tgt, schedule, { minDot = 0.5, eps = 0.5, backward = true, riderStart = Infinity, riderMinSigma = 0 } = {}) {
  // riders: vertices from riderStart on (e.g. menisci resting on the tibia) follow only the coarse levels (σ ≥ riderMinSigma)
  const nS = S.length, report = [];
  const allIds = Array.from({ length: V.length / 3 }, (_, i) => i);
  for (const L of schedule) {
    for (let it = 0; it < L.iters; it++) {
      const acc = new Float64Array(3 * nS), w = new Float64Array(nS);
      for (let i = 0; i < nS; i++) {                                   // forward pairs
        const j = 3 * S[i], c = tgt.closest(V[j], V[j + 1], V[j + 2], L.maxD);
        if (!c || NS[3 * i] * c.n[0] + NS[3 * i + 1] * c.n[1] + NS[3 * i + 2] * c.n[2] < minDot) continue;
        for (let a = 0; a < 3; a++) acc[3 * i + a] += c.p[a] - V[j + a];
        w[i]++;
      }
      if (backward) {                                                  // backward pairs
        const pos = new Float64Array(3 * nS);
        for (let i = 0; i < nS; i++) for (let a = 0; a < 3; a++) pos[3 * i + a] = V[3 * S[i] + a];
        const grid = makeGrid(pos, Array.from({ length: nS }, (_, i) => i), L.maxD);
        for (let k = 0; k < tgt.n; k++) {
          const x = tgt.pts[3 * k], y = tgt.pts[3 * k + 1], z = tgt.pts[3 * k + 2];
          const n = [tgt.nrm[3 * k], tgt.nrm[3 * k + 1], tgt.nrm[3 * k + 2]];
          let best = -1, bd = L.maxD * L.maxD;
          grid.near(x, y, z, i => {
            const d2 = (pos[3 * i] - x) ** 2 + (pos[3 * i + 1] - y) ** 2 + (pos[3 * i + 2] - z) ** 2;
            if (d2 < bd && NS[3 * i] * n[0] + NS[3 * i + 1] * n[1] + NS[3 * i + 2] * n[2] >= minDot) { bd = d2; best = i; }
          });
          if (best < 0) continue;
          const d = [x - pos[3 * best], y - pos[3 * best + 1], z - pos[3 * best + 2]], dl = Math.hypot(...d);
          if (Math.abs(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) < 0.5 * dl) continue;   // mostly sideways: skip
          for (let a = 0; a < 3; a++) acc[3 * best + a] += d[a];
          w[best]++;
        }
      }
      // control points: average position + shift per cell of σ/2
      const cell = L.sigma / 2, cells = new Map();
      for (let i = 0; i < nS; i++) {
        if (!w[i]) continue;
        const j = 3 * S[i], key = `${Math.floor(V[j] / cell)},${Math.floor(V[j + 1] / cell)},${Math.floor(V[j + 2] / cell)}`;
        let c = cells.get(key); if (!c) cells.set(key, c = [0, 0, 0, 0, 0, 0, 0]);
        for (let a = 0; a < 3; a++) { c[a] += V[j + a]; c[3 + a] += acc[3 * i + a] / w[i]; }
        c[6]++;
      }
      const nC = cells.size, C = new Float64Array(3 * nC), D = new Float64Array(3 * nC);
      let q = 0;
      for (const c of cells.values()) { for (let a = 0; a < 3; a++) { C[3 * q + a] = c[a] / c[6]; D[3 * q + a] = c[3 + a] / c[6]; } q++; }
      // Gaussian field moves every vertex
      const R = 3 * L.sigma, g = makeGrid(C, Array.from({ length: nC }, (_, i) => i), R), k2 = 1 / (2 * L.sigma * L.sigma);
      for (const v of allIds) {
        if (v >= riderStart && L.sigma < riderMinSigma) break;
        const x = V[3 * v], y = V[3 * v + 1], z = V[3 * v + 2];
        let den = eps, nx = 0, ny = 0, nz = 0;
        g.near(x, y, z, c => {
          const r2 = (C[3 * c] - x) ** 2 + (C[3 * c + 1] - y) ** 2 + (C[3 * c + 2] - z) ** 2;
          if (r2 > R * R) return;
          const K = Math.exp(-r2 * k2);
          den += K; nx += K * D[3 * c]; ny += K * D[3 * c + 1]; nz += K * D[3 * c + 2];
        });
        V[3 * v] += nx / den; V[3 * v + 1] += ny / den; V[3 * v + 2] += nz / den;
      }
    }
    report.push({ sigmaMM: L.sigma * 1000, ...forwardStats(V, S, NS, tgt, 0.003, minDot) });
  }
  return report;
}

/** Forward distances (mm) of samples to the target, only where the target is within maxD with matching normals. */
export function forwardStats(V, S, NS, tgt, maxD = 0.003, minDot = 0.5) {
  const d = [];
  for (let i = 0; i < S.length; i++) {
    const j = 3 * S[i], c = tgt.closest(V[j], V[j + 1], V[j + 2], maxD);
    if (c && NS[3 * i] * c.n[0] + NS[3 * i + 1] * c.n[1] + NS[3 * i + 2] * c.n[2] >= minDot) d.push(c.d * 1000);
  }
  d.sort((a, b) => a - b);
  const at = q => +(d[Math.min(d.length - 1, Math.floor(q * d.length))] || 0).toFixed(2);
  return { pairs: d.length, medMM: at(0.5), p90MM: at(0.9), p99MM: at(0.99) };
}

/** Share (0–1) of triangles whose normal turned more than 90° between V0 and V1 (folds). */
export function foldShare(V0, V1, T) {
  let bad = 0;
  const n = (V, t) => {
    const a = 3 * T[t], b = 3 * T[t + 1], c = 3 * T[t + 2];
    const e1 = [V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]], e2 = [V[c] - V[a], V[c + 1] - V[a + 1], V[c + 2] - V[a + 2]];
    return [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  };
  for (let t = 0; t < T.length; t += 3) { const a = n(V0, t), b = n(V1, t); if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < 0) bad++; }
  return bad / (T.length / 3);
}

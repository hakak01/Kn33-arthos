// Close the holes of a scanned surface (dev tool, Node; Phase 1 of the realism plan).
// Each hole (a loop of border edges) gets a patch:
//  1. triangulate: ear clipping in the hole's best-fit plane, or a fan from the hole's centre if that fails;
//  2. split long patch edges until all are ≤ 3 mm, with Delaunay edge flips (the hole's own border edges are never split);
//  3. fair the patch: minimise the bi-Laplacian (Liepa 2003, "Filling holes in meshes"), with the border and the
//     ring of scanned vertices around it fixed, so the patch continues the curve of the surface around it.
// Then all triangles are turned to face outward (positive volume). Plain arrays, metres. Prints nothing.
import { eigSym } from '../../js/regmath.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Merge vertices at the same place (texture seams). Returns { wid (orig -> welded), P (welded xyz), rep (welded -> one orig) }. */
export function weld(pos, tolM = 1e-5) {
  const map = new Map(), n = pos.length / 3, wid = new Uint32Array(n), P = [], rep = [];
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(pos[3 * i] / tolM)},${Math.round(pos[3 * i + 1] / tolM)},${Math.round(pos[3 * i + 2] / tolM)}`;
    let id = map.get(key);
    if (id === undefined) { id = rep.length; map.set(key, id); rep.push(i); P.push([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]); }
    wid[i] = id;
  }
  return { wid, P, rep };
}

/** Edge use counts on welded triangles: { open (used once), nonManifold (> 2), inconsistent (same direction twice) }. */
export function edgeStats(T) {
  const und = new Map(), dir = new Set();
  let inconsistent = 0;
  for (const [a, b, c] of T) for (const [u, v] of [[a, b], [b, c], [c, a]]) {
    const k = u < v ? `${u},${v}` : `${v},${u}`;
    und.set(k, (und.get(k) || 0) + 1);
    if (dir.has(`${u},${v}`)) inconsistent++; else dir.add(`${u},${v}`);
  }
  let open = 0, nonManifold = 0;
  for (const n of und.values()) { if (n === 1) open++; else if (n > 2) nonManifold++; }
  return { open, nonManifold, inconsistent };
}

/** Signed volume (m³) of welded triangles: > 0 = they face outward. */
export function volume(P, T) {
  let v = 0;
  for (const [a, b, c] of T) v += dot(P[a], cross(P[b], P[c])) / 6;
  return v;
}

/** A loop that passes a vertex twice (figure 8) -> simple loops (each ≥ 3 vertices). */
function splitLoop(loop) {
  const seen = new Map();
  for (let j = 0; j < loop.length; j++) {
    const i = seen.get(loop[j]);
    if (i !== undefined) return [...splitLoop(loop.slice(i, j)), ...splitLoop([...loop.slice(0, i), ...loop.slice(j)])];
    seen.set(loop[j], j);
  }
  return loop.length >= 3 ? [loop] : [];
}

/** Hole loops, in the order a patch must follow (opposite to the border edge in its triangle). */
function holeLoops(T) {
  const und = new Map();
  for (const [a, b, c] of T) for (const [u, v] of [[a, b], [b, c], [c, a]]) {
    const k = u < v ? `${u},${v}` : `${v},${u}`;
    const e = und.get(k);
    if (e) e.n++; else und.set(k, { n: 1, u, v });
  }
  const out = new Map();                       // patch edge v -> u for each border edge u -> v
  for (const e of und.values()) if (e.n === 1) { if (!out.has(e.v)) out.set(e.v, []); out.get(e.v).push(e.u); }
  const loops = [];
  for (const start of [...out.keys()]) {
    while (out.get(start).length) {
      const loop = [start];
      let cur = start, ok = false;
      for (let guard = 0; guard < 100000; guard++) {
        const nx = out.get(cur);
        if (!nx || !nx.length) break;          // open chain: give up on it
        const v = nx.pop();
        if (v === start) { ok = true; break; }
        loop.push(v); cur = v;
      }
      if (ok) loops.push(...splitLoop(loop));
    }
  }
  return loops;
}

/** Ear clipping of the loop projected on its best-fit plane. Returns triangles (welded ids) or null if it fails. */
function earClip(P, loop, meshEdges) {
  const n = loop.length, c = [0, 1, 2].map(j => loop.reduce((s, i) => s + P[i][j], 0) / n);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const i of loop) { const d = sub(P[i], c); for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += d[a] * d[b]; }
  const e = eigSym(C), e1 = e[2].vector, e2 = e[1].vector;
  const q = loop.map(i => { const d = sub(P[i], c); return [dot(d, e1), dot(d, e2)]; });
  // the projected outline must not cross itself
  const segX = (a, b, c2, d) => {
    const o = (p, r, s) => Math.sign((r[0] - p[0]) * (s[1] - p[1]) - (r[1] - p[1]) * (s[0] - p[0]));
    return o(a, b, c2) * o(a, b, d) < 0 && o(c2, d, a) * o(c2, d, b) < 0;
  };
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (segX(q[i], q[(i + 1) % n], q[j], q[(j + 1) % n])) return null;
  }
  let area = 0;
  for (let i = 0; i < n; i++) { const a = q[i], b = q[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const s = Math.sign(area) || 1, cr = (a, b, c2) => ((b[0] - a[0]) * (c2[1] - a[1]) - (b[1] - a[1]) * (c2[0] - a[0])) * s;
  const inside = (p, a, b, c2) => cr(a, b, p) >= 0 && cr(b, c2, p) >= 0 && cr(c2, a, p) >= 0;
  const idx = [...Array(n).keys()], tris = [];
  while (idx.length > 3) {
    let found = false;
    // prefer an ear whose new edge is not in the mesh yet; else take any ear (rare: a few doubled edges)
    for (const strict of [true, false]) {
      for (let k = 0; k < idx.length && !found; k++) {
        const ia = idx[(k + idx.length - 1) % idx.length], ib = idx[k], ic = idx[(k + 1) % idx.length];
        if (cr(q[ia], q[ib], q[ic]) <= 1e-14) continue;              // not convex here
        if (idx.some(m => m !== ia && m !== ib && m !== ic && inside(q[m], q[ia], q[ib], q[ic]))) continue;
        const u = loop[ia], w = loop[ic], key = u < w ? `${u},${w}` : `${w},${u}`;
        if (strict && meshEdges.has(key)) continue;                   // that edge exists already
        meshEdges.add(key);
        tris.push([loop[ia], loop[ib], loop[ic]]);
        idx.splice(k, 1); found = true;
      }
      if (found) break;
    }
    if (!found) return null;
  }
  tris.push(idx.map(i => loop[i]));
  return tris;
}

/** Patch edges shared by two patch triangles: Map "u,v" -> [triangle numbers]. */
function patchEdges(tris) {
  const edges = new Map();
  tris.forEach((t, ti) => { for (let k = 0; k < 3; k++) {
    const u = t[k], v = t[(k + 1) % 3], key = u < v ? `${u},${v}` : `${v},${u}`;
    if (!edges.has(key)) edges.set(key, []);
    edges.get(key).push(ti);
  } });
  return edges;
}

const angle = (P, a, u, v) => { const x = sub(P[u], P[a]), y = sub(P[v], P[a]); return Math.acos(Math.max(-1, Math.min(1, dot(x, y) / (Math.hypot(...x) * Math.hypot(...y) || 1)))); };

/** Delaunay flips inside the patch: well-shaped triangles, fewer splits. */
function flips(P, tris, meshEdges) {
  for (let pass = 0; pass < 20; pass++) {
    const edges = patchEdges(tris), touched = new Set();
    let n = 0;
    for (const [key, ts] of edges) {
      if (ts.length !== 2 || ts.some(t => touched.has(t))) continue;
      const [u0, v0] = key.split(',').map(Number);
      const t1 = tris[ts[0]], k = t1.findIndex((x, i) => x === u0 && t1[(i + 1) % 3] === v0) >= 0 ? 0 : 1;
      const [ti1, ti2] = k === 0 ? ts : [ts[1], ts[0]];          // ti1 has u0 -> v0
      const A = tris[ti1], B = tris[ti2];
      const ka = A.findIndex((x, i) => x === u0 && A[(i + 1) % 3] === v0);
      if (ka < 0) continue;
      const a = A[(ka + 2) % 3], b = B.find(x => x !== u0 && x !== v0);
      const kab = a < b ? `${a},${b}` : `${b},${a}`;
      if (a === b || edges.has(kab) || meshEdges.has(kab)) continue;
      if (angle(P, a, u0, v0) + angle(P, b, u0, v0) <= Math.PI + 1e-9) continue;
      tris[ti1] = [u0, b, a]; tris[ti2] = [b, v0, a];
      touched.add(ti1); touched.add(ti2); n++;
    }
    if (!n) return;
  }
}

/** Split patch edges (shared by two patch triangles) longer than maxM; adds vertices to P. */
function refine(P, tris, maxM, meshEdges) {
  flips(P, tris, meshEdges);
  for (let pass = 0; pass < 40; pass++) {
    const long = [];
    for (const [key, ts] of patchEdges(tris)) {
      if (ts.length !== 2) continue;
      const [u, v] = key.split(',').map(Number), L = Math.hypot(...sub(P[u], P[v]));
      if (L > maxM) long.push({ u, v, L, ts });
    }
    if (!long.length) return;
    long.sort((a, b) => b.L - a.L);
    const used = new Set();
    for (const { u, v, ts } of long) {
      if (ts.some(t => used.has(t))) continue;   // a triangle already split in this pass: next pass
      const m = P.length;
      P.push([0, 1, 2].map(j => (P[u][j] + P[v][j]) / 2));
      for (const ti of ts) {
        const t = tris[ti], k = t.findIndex((x, i) => (x === u && t[(i + 1) % 3] === v) || (x === v && t[(i + 1) % 3] === u));
        const a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3];
        tris[ti] = [a, m, c];
        tris.push([m, b, c]);
        used.add(ti); used.add(tris.length - 1);
      }
    }
    flips(P, tris, meshEdges);
  }
}

/** Fair the free vertices: minimise Σ |uniform Laplacian|² over them and their neighbours (conjugate gradient). */
function fair(P, allTris, free) {
  if (!free.length) return;
  const nb = new Map(), add = (a, b) => { if (!nb.has(a)) nb.set(a, new Set()); nb.get(a).add(b); };
  for (const [a, b, c] of allTris) { add(a, b); add(b, a); add(b, c); add(c, b); add(c, a); add(a, c); }
  const nF = free.length, fIdx = new Map(free.map((v, i) => [v, i]));
  const Rset = new Set(free);                                 // rows: vertices whose Laplacian involves a free vertex
  for (const v of free) for (const w of nb.get(v)) Rset.add(w);
  const R = [...Rset], nR = R.length;
  // per row r: its own free index (or -1), 1/degree, free neighbour indices (CSR), fixed neighbour sum (per axis)
  const self = new Int32Array(nR), inv = new Float64Array(nR), off = new Int32Array(nR + 1), cols = [], fixedSum = new Float64Array(nR * 3);
  R.forEach((r, i) => {
    const ns = [...nb.get(r)];
    self[i] = fIdx.has(r) ? fIdx.get(r) : -1; inv[i] = 1 / ns.length;
    for (const w of ns) { if (fIdx.has(w)) cols.push(fIdx.get(w)); else for (let a = 0; a < 3; a++) fixedSum[3 * i + a] += P[w][a]; }
    off[i + 1] = cols.length;
  });
  const col = Int32Array.from(cols);
  const y = new Float64Array(nR);
  /** out (free) = Lᵀ L x (homogeneous part). */
  const A = (x, out) => {
    for (let i = 0; i < nR; i++) {
      let s = 0;
      for (let k = off[i]; k < off[i + 1]; k++) s += x[col[k]];
      y[i] = s * inv[i] - (self[i] >= 0 ? x[self[i]] : 0);
    }
    out.fill(0);
    for (let i = 0; i < nR; i++) {
      const k0 = y[i] * inv[i];
      for (let k = off[i]; k < off[i + 1]; k++) out[col[k]] += k0;
      if (self[i] >= 0) out[self[i]] -= y[i];
    }
  };
  const x = new Float64Array(nF), r = new Float64Array(nF), p = new Float64Array(nF), Ap = new Float64Array(nF), b = new Float64Array(nF);
  for (let ax = 0; ax < 3; ax++) {
    // right-hand side: -Lᵀ (L of the fixed part), with the fixed rows' constant term c_i = fixedSum/deg (- x_r if r fixed)
    const c = new Float64Array(nR);
    R.forEach((rv, i) => { c[i] = fixedSum[3 * i + ax] * inv[i] - (self[i] >= 0 ? 0 : P[rv][ax]); });
    b.fill(0);
    for (let i = 0; i < nR; i++) {
      const k0 = c[i] * inv[i];
      for (let k = off[i]; k < off[i + 1]; k++) b[col[k]] -= k0;
      if (self[i] >= 0) b[self[i]] += c[i];
    }
    free.forEach((v, i) => { x[i] = P[v][ax]; });
    A(x, Ap);
    let rr = 0;
    for (let i = 0; i < nF; i++) { r[i] = b[i] - Ap[i]; p[i] = r[i]; rr += r[i] * r[i]; }
    const stop = rr * 1e-16;
    for (let it = 0; it < 3000 && rr > stop && rr > 1e-36; it++) {
      A(p, Ap);
      let pAp = 0;
      for (let i = 0; i < nF; i++) pAp += p[i] * Ap[i];
      const a = rr / pAp;
      let rr2 = 0;
      for (let i = 0; i < nF; i++) { x[i] += a * p[i]; r[i] -= a * Ap[i]; rr2 += r[i] * r[i]; }
      for (let i = 0; i < nF; i++) p[i] = r[i] + (rr2 / rr) * p[i];
      rr = rr2;
    }
    free.forEach((v, i) => { P[v][ax] = x[i]; });
  }
}

/**
 * Close all holes of a triangle mesh (pos: Float32Array xyz, idx: triangle indices).
 * Returns { pos, idx, newFrom (for each added vertex: the original vertex to copy its UV from), capStart (first patch
 * triangle), loops: [{ n, perimMM, areaMM2, method }], flipped, before, after (edgeStats) }.
 * The original vertices keep their numbers; patch vertices are added at the end; patch triangles come last.
 */
export function closeHoles(pos, idx, { maxEdgeM = 0.003 } = {}) {
  const { wid, P, rep } = weld(pos);
  const T = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = wid[idx[t]], b = wid[idx[t + 1]], c = wid[idx[t + 2]];
    if (a !== b && b !== c && c !== a) T.push([a, b, c]);
  }
  const before = edgeStats(T), nW = P.length, loops = [], caps = [];
  const meshEdges = new Set();             // edges of the scanned mesh: a flip must not make one twice
  for (const [a, b, c] of T) for (const [u, v] of [[a, b], [b, c], [c, a]]) meshEdges.add(u < v ? `${u},${v}` : `${v},${u}`);
  for (const loop of holeLoops(T)) {
    let tris = earClip(P, loop, new Set(meshEdges)), method = 'ear';
    if (!tris) {                                           // fan from the centre (fairing moves the centre)
      method = 'fan';
      const c = P.length;
      P.push([0, 1, 2].map(j => loop.reduce((s, i) => s + P[i][j], 0) / loop.length));
      tris = loop.map((v, k) => [v, loop[(k + 1) % loop.length], c]);
    }
    const firstNew = P.length - (method === 'fan' ? 1 : 0);
    refine(P, tris, maxEdgeM, meshEdges);
    const free = [];
    for (let v = firstNew; v < P.length; v++) free.push(v);
    fair(P, [...T, ...caps, ...tris], free);
    let perim = 0, area = 0;
    loop.forEach((v, k) => { perim += Math.hypot(...sub(P[v], P[loop[(k + 1) % loop.length]])); });
    for (const [a, b, c] of tris) area += Math.hypot(...cross(sub(P[b], P[a]), sub(P[c], P[a]))) / 2;
    loops.push({ n: loop.length, perimMM: +(perim * 1000).toFixed(1), areaMM2: +(area * 1e6).toFixed(0), method, verts: free.length, rim: loop });
    caps.push(...tris);
  }
  const all = [...T, ...caps], flipped = volume(P, all) < 0;
  const after = edgeStats(all);
  // back to the file's vertex numbering: original vertices as they were, patch vertices added at the end
  const nOrig = pos.length / 3, newCount = P.length - nW;
  const out = new Float32Array((nOrig + newCount) * 3);
  out.set(pos);
  for (let v = nW; v < P.length; v++) out.set(P[v], (nOrig + v - nW) * 3);
  const vid = v => (v < nW ? rep[v] : nOrig + v - nW);
  // a patch vertex copies the UV of the nearest border vertex of its hole
  const newFrom = new Int32Array(newCount);
  let vStart = nW;
  for (const L of loops) {
    for (let v = vStart; v < vStart + L.verts; v++) {
      let best = L.rim[0], bd = Infinity;
      for (const r of L.rim) { const d = Math.hypot(...sub(P[v], P[r])); if (d < bd) { bd = d; best = r; } }
      newFrom[v - nW] = rep[best];
    }
    vStart += L.verts;
    delete L.rim;
  }
  const tri = (a, b, c) => (flipped ? [vid(a), vid(c), vid(b)] : [vid(a), vid(b), vid(c)]);
  const keep = [];
  for (let t = 0; t < idx.length; t += 3) keep.push(flipped ? [idx[t], idx[t + 2], idx[t + 1]] : [idx[t], idx[t + 1], idx[t + 2]]);
  const capTris = caps.map(([a, b, c]) => tri(a, b, c));
  return { pos: out, idx: Uint32Array.from([...keep, ...capTris].flat()), newFrom, capStart: keep.length, loops, flipped, before, after };
}

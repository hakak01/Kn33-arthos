// Build signed distance fields for js/sdf.js (dev tool, Node). Prints nothing.
// Size = exact distance to the nearest triangle (BVH). Inside/outside: near the scanned (real) surface, its own
// angle-weighted normals; elsewhere the generalized winding number > 0.5 (Jacobson et al. 2013, "Robust inside-outside
// segmentation using generalized winding numbers", ACM TOG 32:33; fast tree version: Barill et al. 2018, ACM TOG
// 37:43), which stays right where the guessed hole patches fold through the bone.
// Open sheets (the scanned top of a meniscus): a thin shell, distance minus shellM (negative only very near the sheet).
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { weld } from './close.mjs';

export const SDF_FORMAT = { coarseCell: 0.002, fineCell: 0.0005, qCoarse: 0.0004, qFine: 0.00004, fineSatM: 0.005, bandM: 0.003 };
const BETA = 2;              // winding tree: a group farther than 2× its size counts as one oriented area (dipole)

/** Winding number of a closed triangle mesh at p (≈1 inside, ≈0 outside). X: xyz, T: triangle indices. */
export function makeWinding(X, T) {
  const nT = T.length / 3, C = new Float64Array(nT * 3), A = new Float64Array(nT * 3);
  for (let t = 0; t < nT; t++) {
    const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
    const e1 = [X[b] - X[a], X[b + 1] - X[a + 1], X[b + 2] - X[a + 2]], e2 = [X[c] - X[a], X[c + 1] - X[a + 1], X[c + 2] - X[a + 2]];
    A[3 * t] = (e1[1] * e2[2] - e1[2] * e2[1]) / 2; A[3 * t + 1] = (e1[2] * e2[0] - e1[0] * e2[2]) / 2; A[3 * t + 2] = (e1[0] * e2[1] - e1[1] * e2[0]) / 2;
    for (let k = 0; k < 3; k++) C[3 * t + k] = (X[a + k] + X[b + k] + X[c + k]) / 3;
  }
  const order = Uint32Array.from({ length: nT }, (_, i) => i), nodes = [];
  const build = (lo, hi) => {
    const node = { lo, hi, c: [0, 0, 0], N: [0, 0, 0], r: 0, l: null, h: null };
    let w = 0;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = lo; i < hi; i++) {
      const t = order[i], area = Math.hypot(A[3 * t], A[3 * t + 1], A[3 * t + 2]) + 1e-30;
      for (let k = 0; k < 3; k++) { node.c[k] += C[3 * t + k] * area; node.N[k] += A[3 * t + k]; mn[k] = Math.min(mn[k], C[3 * t + k]); mx[k] = Math.max(mx[k], C[3 * t + k]); }
      w += area;
    }
    node.c = node.c.map(x => x / w);
    for (let i = lo; i < hi; i++) for (const v of [0, 1, 2]) {
      const j = 3 * T[3 * order[i] + v];
      node.r = Math.max(node.r, Math.hypot(X[j] - node.c[0], X[j + 1] - node.c[1], X[j + 2] - node.c[2]));
    }
    if (hi - lo > 8) {
      const ax = [0, 1, 2].reduce((m, k) => (mx[k] - mn[k] > mx[m] - mn[m] ? k : m), 0);
      const part = Array.from(order.subarray(lo, hi)).sort((p, q) => C[3 * p + ax] - C[3 * q + ax]);
      order.set(part, lo);
      const mid = (lo + hi) >> 1;
      node.l = build(lo, mid); node.h = build(mid, hi);
    }
    return node;
  };
  const root = nT ? build(0, nT) : null, stack = [];
  return (px, py, pz) => {
    if (!root) return 0;
    let w = 0;
    stack.length = 0; stack.push(root);
    while (stack.length) {
      const n = stack.pop(), dx = n.c[0] - px, dy = n.c[1] - py, dz = n.c[2] - pz, d = Math.hypot(dx, dy, dz);
      if (d > BETA * n.r) { w += (n.N[0] * dx + n.N[1] * dy + n.N[2] * dz) / (d * d * d); continue; }
      if (n.l) { stack.push(n.l, n.h); continue; }
      for (let i = n.lo; i < n.hi; i++) {             // exact solid angle of each triangle (Van Oosterom & Strackee 1983)
        const t = order[i], a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
        const ax = X[a] - px, ay = X[a + 1] - py, az = X[a + 2] - pz, bx = X[b] - px, by = X[b + 1] - py, bz = X[b + 2] - pz;
        const cx = X[c] - px, cy = X[c + 1] - py, cz = X[c + 2] - pz;
        const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz), lc = Math.hypot(cx, cy, cz);
        const det = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
        w += 2 * Math.atan2(det, la * lb * lc + (ax * bx + ay * by + az * bz) * lc + (bx * cx + by * cy + bz * cz) * la + (cx * ax + cy * ay + cz * az) * lb);
      }
    }
    return w / (4 * Math.PI);
  };
}

/** Nearest point on triangles X/T with the side by angle-weighted pseudo-normals (Bærentzen & Aanæs 2005, IEEE TVCG
 *  11:243): exact on a clean surface; used only within NEAR_M of the scanned surface. (x,y,z,maxM) -> {d, s} | null
 *  (null also when the nearest point is on the scan's open border, beside a patch: the winding number decides there). */
function makeSide(X, T) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(X), 3));
  g.setIndex(new THREE.BufferAttribute(T.slice(), 1));
  const bvh = new MeshBVH(g), I = g.index.array, nT = I.length / 3;   // the BVH re-orders the index: read it after
  const V = i => [X[3 * i], X[3 * i + 1], X[3 * i + 2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b) || 1))));
  const FN = new Float64Array(nT * 3), VN = new Float64Array(X.length), EN = new Map(), EC = new Map(), rimV = new Set();
  for (let t = 0; t < nT; t++) {
    const ids = [I[3 * t], I[3 * t + 1], I[3 * t + 2]], [A, B, C] = ids.map(V), e1 = sub(B, A), e2 = sub(C, A);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], L = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) FN[3 * t + k] = n[k] / L;
    const angles = [ang(sub(B, A), sub(C, A)), ang(sub(C, B), sub(A, B)), ang(sub(A, C), sub(B, C))];
    for (let k = 0; k < 3; k++) {
      for (let c = 0; c < 3; c++) VN[3 * ids[k] + c] += angles[k] * FN[3 * t + c];
      const u = ids[k], w = ids[(k + 1) % 3], key = u < w ? u * 1e6 + w : w * 1e6 + u, e = EN.get(key) || [0, 0, 0];
      for (let c = 0; c < 3; c++) e[c] += FN[3 * t + c];
      EN.set(key, e);
      EC.set(key, (EC.get(key) || 0) + 1);
    }
  }
  for (const [key, n] of EC) if (n === 1) { rimV.add(Math.floor(key / 1e6)); rimV.add(key % 1e6); }   // open border of the scan
  const v = new THREE.Vector3(), hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 }, TOL = 1e-9;
  return (x, y, z, maxM) => {
    v.set(x, y, z);
    if (!bvh.closestPointToPoint(v, hit, 0, maxM)) return null;
    const t = hit.faceIndex, ids = [I[3 * t], I[3 * t + 1], I[3 * t + 2]], C3 = ids.map(V), q = hit.point.toArray();
    const segD = (U, W) => {
      const e = sub(W, U), r = sub(q, U), k = Math.max(0, Math.min(1, (r[0] * e[0] + r[1] * e[1] + r[2] * e[2]) / (e[0] * e[0] + e[1] * e[1] + e[2] * e[2] || 1e-30)));
      return Math.hypot(r[0] - k * e[0], r[1] - k * e[1], r[2] - k * e[2]);
    };
    const k0 = [0, 1, 2].find(k => Math.hypot(...sub(q, C3[k])) < TOL), k1 = [0, 1, 2].find(k => segD(C3[k], C3[(k + 1) % 3]) < TOL);
    let n;
    if (k0 !== undefined) {
      if (rimV.has(ids[k0])) return null;                  // nearest point on the scan's open border: no answer here
      n = [VN[3 * ids[k0]], VN[3 * ids[k0] + 1], VN[3 * ids[k0] + 2]];
    } else if (k1 !== undefined) {
      const u = ids[k1], w = ids[(k1 + 1) % 3], key = u < w ? u * 1e6 + w : w * 1e6 + u;
      if (EC.get(key) === 1) return null;
      n = EN.get(key);
    } else n = [FN[3 * t], FN[3 * t + 1], FN[3 * t + 2]];
    return { d: hit.distance, s: (x - q[0]) * n[0] + (y - q[1]) * n[1] + (z - q[2]) * n[2] >= 0 ? 1 : -1 };
  };
}

const NEAR_M = 0.003;        // within 3 mm of the scanned (real) surface, its own normals decide the side

/**
 * Distance to one mesh: f(x, y, z, maxM) -> signed metres (negative inside), or null if farther than maxM.
 * Side: the scanned surface's pseudo-normals within 3 mm of it (where it is the nearest surface), else the winding
 * number of the closed mesh (the patches are guesses and may fold; far away the winding number is robust).
 * capStart = first patch triangle (scanned triangles come first). f.unsigned, f.sign(x,y,z,u) are used for unions.
 */
export function makeDistance(pos, idx, { shellM = 0, capStart = null } = {}) {
  const { wid, P } = weld(pos), nT = idx.length / 3, cap = capStart === null ? nT : capStart;
  const tris = (from, to) => {
    const T = [];
    for (let t = from; t < to; t++) {
      const a = wid[idx[3 * t]], b = wid[idx[3 * t + 1]], c = wid[idx[3 * t + 2]];
      if (a !== b && b !== c && c !== a) T.push(a, b, c);
    }
    return Uint32Array.from(T);
  };
  const X = Float64Array.from(P.flat()), Ti = tris(0, nT);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(X), 3));
  g.setIndex(new THREE.BufferAttribute(Ti.slice(), 1));
  const bvh = new MeshBVH(g);
  const v = new THREE.Vector3(), hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  const unsigned = (x, y, z, maxM = Infinity) => { v.set(x, y, z); return bvh.closestPointToPoint(v, hit, 0, maxM) ? hit.distance : null; };
  const winding = shellM ? null : makeWinding(X, Ti);
  const side = shellM ? null : makeSide(X, tris(0, cap));
  /** -1 inside, +1 outside, for a point at distance u from this mesh. */
  const sign = (x, y, z, u) => {
    const r = side(x, y, z, Math.min(NEAR_M, u + 1e-9) + 1e-12);
    if (r && r.d <= u + 1e-9) return r.s;             // the scanned surface is the nearest: trust its normals
    return winding(x, y, z) > 0.5 ? -1 : 1;
  };
  const f = (x, y, z, maxM = Infinity) => {
    const u = unsigned(x, y, z, maxM);
    if (u === null) return null;
    return shellM ? u - shellM : sign(x, y, z, u) * u;
  };
  Object.assign(f, { unsigned, sign: shellM ? null : sign, shellM });
  return f;
}

/** Box around point lists, grown by marginM: { min, max }. */
export function boxOf(posList, marginM) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const pos of posList) for (let i = 0; i < pos.length; i += 3) for (let a = 0; a < 3; a++) {
    min[a] = Math.min(min[a], pos[i + a] - marginM); max[a] = Math.max(max[a], pos[i + a] + marginM);
  }
  return { min, max };
}

const q8 = (v, q) => Math.max(-127, Math.min(127, Math.round(v / q)));

/**
 * One field = union (minimum) of the given distance functions over a box.
 * Returns { origin, dims, bdims, coarse: Int8Array, index: Int32Array, fine: Int8Array, nBricks }.
 */
export function buildField(dists, box, F = SDF_FORMAT) {
  const { coarseCell: CC, fineCell: FC, qCoarse, qFine, fineSatM, bandM } = F;
  const o = box.min, dims = [0, 1, 2].map(a => Math.ceil((box.max[a] - o[a]) / CC) + 1);
  const solids = dists.filter(f => f.sign), shells = dists.filter(f => !f.sign);
  const D = (x, y, z, maxM) => {           // union = minimum of the signed distances (outside: nearest surface; inside
    let best = null;                       // overlapping solids, e.g. cartilage on bone: the deeper one, not the border between them)
    for (const f of solids) {
      const d = f.unsigned(x, y, z, maxM);
      if (d === null) continue;
      const v = f.sign(x, y, z, d) * d;
      if (best === null || v < best) best = v;
    }
    for (const f of shells) { const d = f(x, y, z, maxM); if (d !== null && (best === null || d < best)) best = d; }
    return best;
  };
  const [nx, ny, nz] = dims, coarse = new Int8Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    coarse[(k * ny + j) * nx + i] = q8(D(o[0] + i * CC, o[1] + j * CC, o[2] + k * CC, Infinity), qCoarse);
  }
  const coarseAt = (x, y, z) => {           // trilinear in the coarse grid (metres)
    const u = [(x - o[0]) / CC, (y - o[1]) / CC, (z - o[2]) / CC].map((c, a) => Math.max(0, Math.min(dims[a] - 1.000001, c)));
    const [i, j, k] = u.map(Math.floor), [tx, ty, tz] = u.map((c, a) => c - [i, j, k][a]);
    const at = (a, b, c) => coarse[((k + c) * ny + j + b) * nx + i + a];
    let s = 0;
    for (const a of [0, 1]) for (const b of [0, 1]) for (const c of [0, 1]) s += at(a, b, c) * (a ? tx : 1 - tx) * (b ? ty : 1 - ty) * (c ? tz : 1 - tz);
    return s * qCoarse;
  };
  const bdims = dims.map(n => Math.ceil((n - 1) / 2)), [bx, by, bz] = bdims;
  const index = new Int32Array(bx * by * bz).fill(-1), fineList = [];
  const halfDiag = Math.sqrt(3) * 4 * FC;
  let nBricks = 0;
  for (let k = 0; k < bz; k++) for (let j = 0; j < by; j++) for (let i = 0; i < bx; i++) {
    const c = [o[0] + (8 * i + 4) * FC, o[1] + (8 * j + 4) * FC, o[2] + (8 * k + 4) * FC];
    const dc = D(...c, bandM + halfDiag + 0.001);
    if (dc === null || Math.abs(dc) > bandM + halfDiag) continue;
    const b = new Int8Array(729);
    for (let w = 0; w < 9; w++) for (let v = 0; v < 9; v++) for (let u = 0; u < 9; u++) {
      const x = o[0] + (8 * i + u) * FC, y = o[1] + (8 * j + v) * FC, z = o[2] + (8 * k + w) * FC;
      let d = D(x, y, z, fineSatM + 0.0005);
      if (d === null) d = Math.sign(coarseAt(x, y, z) || 1) * fineSatM;   // farther than 5.5 mm: side from the coarse grid
      b[(w * 9 + v) * 9 + u] = q8(d, qFine);
    }
    index[(k * by + j) * bx + i] = nBricks++;
    fineList.push(b);
  }
  const fine = new Int8Array(nBricks * 729);
  fineList.forEach((b, n) => fine.set(b, n * 729));
  return { origin: o, dims, bdims, coarse, index, fine, nBricks };
}

/** Pack fields into the KSDF file format (see js/sdf.js). fields: [{ key, parts, shellM, ...buildField() }]. */
export function packSDF(fields, extra = {}, F = SDF_FORMAT) {
  const blocks = [];
  let off = 0;
  const put = arr => { const o = off; blocks.push(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)); off += arr.byteLength; const pad = (4 - (off % 4)) % 4; if (pad) { blocks.push(new Uint8Array(pad)); off += pad; } return o; };
  const meta = fields.map(f => ({ key: f.key, parts: f.parts, shellM: f.shellM || 0, origin: f.origin.map(x => +x.toFixed(6)), dims: f.dims, bdims: f.bdims,
    nBricks: f.nBricks, coarseOffset: put(f.coarse), indexOffset: put(f.index), fineOffset: put(f.fine) }));
  const json = new TextEncoder().encode(JSON.stringify({ version: 1, ...F, ...extra, fields: meta }));
  const jl = Math.ceil(json.length / 4) * 4, head = new Uint8Array(12 + jl).fill(32);
  head.set([75, 83, 68, 70]);              // 'KSDF'
  const dv = new DataView(head.buffer);
  dv.setUint32(4, 1, true); dv.setUint32(8, json.length, true);
  head.set(json, 12);
  const out = new Uint8Array(head.length + off);
  out.set(head);
  let p = head.length;
  for (const b of blocks) { out.set(b, p); p += b.length; }
  return out;
}

// Scan-to-scan alignment maths (Node, dev tool). Plain arrays of [x,y,z] metres.
// A similarity S = { s, R: [9] row-major, t: [3] } maps p -> s·R·p + t.
//  trimmedICP : ICP that keeps only the closest share of point pairs (robust to parts missing in one scan).
//  globalAlign: tries 24 starting turns (PCA axes, every axis order/sign) so the scans' different axes do not matter.
//  missingClusters + fitPatella: find where knee.glb has surface that the open scan lacks (the patella's front),
//                                 and fit the patella part onto it from many starts.
import { fitRigid, scaleCheck, eigSym, mulMV, rotDiffDeg } from '../../js/regmath.js';

// ---------- small helpers ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export function mat3Mul(A, B) {
  const C = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[3 * i + j] += A[3 * i + k] * B[3 * k + j];
  return C;
}
export const transpose = A => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
export const applyS = (S, p) => { const r = mulMV(S.R, p); return [S.s * r[0] + S.t[0], S.s * r[1] + S.t[1], S.s * r[2] + S.t[2]]; };
/** A after B: p -> A(B(p)). */
export function composeS(A, B) {
  const Rt = mulMV(A.R, B.t);
  return { s: A.s * B.s, R: mat3Mul(A.R, B.R), t: [A.s * Rt[0] + A.t[0], A.s * Rt[1] + A.t[1], A.s * Rt[2] + A.t[2]] };
}
export function invertS(S) {
  const Rt = transpose(S.R), r = mulMV(Rt, S.t);
  return { s: 1 / S.s, R: Rt, t: [-r[0] / S.s, -r[1] / S.s, -r[2] / S.s] };
}
/** 4×4 column-major matrix (three.js Matrix4.elements order) of S. */
export function toMatrix4(S) {
  const R = S.R, s = S.s;
  return [s * R[0], s * R[3], s * R[6], 0, s * R[1], s * R[4], s * R[7], 0, s * R[2], s * R[5], s * R[8], 0, S.t[0], S.t[1], S.t[2], 1];
}
export function centroidOf(P) {
  const c = [0, 0, 0];
  for (const p of P) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
  return c.map(x => x / P.length);
}
/** Principal axes of a point cloud: centre c and V (row-major, columns = axes, small -> large spread), det +1. */
export function pcaFrame(P) {
  const c = centroidOf(P), C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of P) { const d = sub(p, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j]; }
  const e = eigSym(C).map(x => x.vector);
  const V = [e[0][0], e[1][0], e[2][0], e[0][1], e[1][1], e[2][1], e[0][2], e[1][2], e[2][2]];
  const det = V[0] * (V[4] * V[8] - V[5] * V[7]) - V[1] * (V[3] * V[8] - V[5] * V[6]) + V[2] * (V[3] * V[7] - V[4] * V[6]);
  if (det < 0) { V[2] = -V[2]; V[5] = -V[5]; V[8] = -V[8]; }
  return { c, V };
}
/** The 24 turns of a cube (signed axis permutations with det +1). */
export const CUBE_ROTS = (() => {
  const out = [], perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const p of perms) for (let sg = 0; sg < 8; sg++) {
    const M = new Array(9).fill(0);
    for (let i = 0; i < 3; i++) M[3 * i + p[i]] = (sg >> i) & 1 ? -1 : 1;
    const det = M[0] * (M[4] * M[8] - M[5] * M[7]) - M[1] * (M[3] * M[8] - M[5] * M[6]) + M[2] * (M[3] * M[7] - M[4] * M[6]);
    if (det > 0) out.push(M);
  }
  return out;
})();
/** Every k-th point, about n points. */
export const thin = (P, n) => (P.length <= n ? P : P.filter((_, i) => i % Math.ceil(P.length / n) === 0));
const pct = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] || 0;

// ---------- ICP ----------
/**
 * Trimmed ICP: move points P (source) onto a surface. closest(q) -> { p, d } nearest surface point.
 * keep: share of the closest pairs used each round. withScale: also fit a size factor.
 * Returns { S, rmsMM (kept pairs), medMM, p90MM, overlap (share within 2 mm), rounds }.
 */
export function trimmedICP(P, closest, S0, { iters = 40, keep = 0.8, withScale = false } = {}) {
  let S = S0, rounds = 0;
  for (; rounds < iters; rounds++) {
    const pairs = P.map(p => { const c = closest(applyS(S, p)); return { p, q: c.p, d: c.d }; }).sort((a, b) => a.d - b.d);
    const kept = pairs.slice(0, Math.max(10, Math.floor(keep * pairs.length)));
    const Pk = kept.map(x => x.p), Qk = kept.map(x => x.q);
    // size kept as it is (S.s) unless withScale: fit the turn + shift of the already-sized points
    const f = fitRigid(withScale ? Pk : Pk.map(p => [p[0] * S.s, p[1] * S.s, p[2] * S.s]), Qk);
    if (!f.ok) break;
    let s = S.s, t = f.T.t;
    if (withScale) {
      s = scaleCheck(f.T, Pk, Qk);
      const cp = centroidOf(Pk), cq = centroidOf(Qk), r = mulMV(f.T.R, cp);
      t = [cq[0] - s * r[0], cq[1] - s * r[1], cq[2] - s * r[2]];
    }
    const next = { s, R: f.T.R, t };
    const move = dist(next.t, S.t) + rotDiffDeg(next.R, S.R) * 0.0005 + Math.abs(next.s - S.s) * 0.1;
    S = next;
    if (move < 1e-6) { rounds++; break; }
  }
  return { S, rounds, ...score(P, closest, S, keep) };
}

/** Distances (mm) of P moved by S to the surface: RMS of the kept share, median, 90th percentile, overlap. */
export function score(P, closest, S, keep = 0.8) {
  const d = P.map(p => closest(applyS(S, p)).d * 1000).sort((a, b) => a - b);
  const k = d.slice(0, Math.max(1, Math.floor(keep * d.length)));
  return { rmsMM: Math.sqrt(k.reduce((s, x) => s + x * x, 0) / k.length), medMM: pct(d, 0.5), p90MM: pct(d, 0.9),
    overlap: d.filter(x => x < 2).length / d.length };
}

/**
 * Align source points P onto a target surface from scratch.
 * Ptgt: points of the target (for its principal axes). Returns { S (rigid), Ss (with scale), best, second, tried }.
 */
export function globalAlign(P, Ptgt, closest, { keep = 0.8, coarseN = 600, fineN = 4000 } = {}) {
  const A = pcaFrame(P), B = pcaFrame(Ptgt), coarse = thin(P, coarseN), fine = thin(P, fineN);
  const tried = CUBE_ROTS.map(D => {
    const R = mat3Mul(mat3Mul(B.V, D), transpose(A.V)), r = mulMV(R, A.c);
    return trimmedICP(coarse, closest, { s: 1, R, t: [B.c[0] - r[0], B.c[1] - r[1], B.c[2] - r[2]] }, { iters: 40, keep });
  }).sort((a, b) => a.rmsMM - b.rmsMM);
  const best = tried[0];
  const second = tried.find(r => rotDiffDeg(r.S.R, best.S.R) > 15 || dist(r.S.t, best.S.t) > 0.01) || null;
  const rigid = trimmedICP(fine, closest, best.S, { iters: 80, keep });
  const scaled = trimmedICP(fine, closest, rigid.S, { iters: 60, keep, withScale: true });
  return { S: rigid.S, rigid, Ss: scaled.S, scaled, best, second, tried: tried.length };
}

/**
 * Femur and tibia fitted separately (the knee may sit at a slightly different angle in the two scans),
 * with ONE shared size factor s (same scan, same size error), found by golden-section search.
 * fem, tib: { P: open-scan points, Ptgt: target points of the same bone, closest: target bone surface }.
 * Returns { s, found, fem, tib, gf, gt }.
 */
export function alignBones(fem, tib, { keep = 0.7, sMin = 0.94, sMax = 1.1, fixAbove = 0.005 } = {}) {
  const gf = globalAlign(fem.P, fem.Ptgt, fem.closest, { keep: 0.8 }), gt = globalAlign(tib.P, tib.Ptgt, tib.closest, { keep: 0.8 });
  const cf = thin(fem.P, 1500), ct = thin(tib.P, 1500), mf = centroidOf(fem.P), mt = centroidOf(tib.P);
  // a new size is applied about the bone's own centre, so ICP starts from the right place
  const resize = (S, s, m) => { const r = mulMV(S.R, m); return { s, R: S.R, t: S.t.map((x, i) => x + (S.s - s) * r[i]) }; };
  const cost = s => trimmedICP(cf, fem.closest, resize(gf.S, s, mf), { iters: 40, keep }).rmsMM
    + trimmedICP(ct, tib.closest, resize(gt.S, s, mt), { iters: 40, keep }).rmsMM;
  const G = (Math.sqrt(5) - 1) / 2;
  let a = sMin, b = sMax, c = b - G * (b - a), d = a + G * (b - a), fc = cost(c), fd = cost(d);
  for (let i = 0; i < 14; i++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - G * (b - a); fc = cost(c); }
    else { a = c; c = d; fc = fd; d = a + G * (b - a); fd = cost(d); }
  }
  const found = (a + b) / 2, s = Math.abs(found - 1) > fixAbove ? found : 1;
  const fine = (bone, S0, m) => trimmedICP(thin(bone.P, 5000), bone.closest, resize(S0, s, m), { iters: 80, keep });
  return { s, found, fem: fine(fem, gf.S, mf), tib: fine(tib, gt.S, mt), gf, gt };
}

// ---------- the patella's normal place ----------
/** Points of `pts` farther than gapM from the surface `closest` (knee.glb surface the open scan does not have). */
export const missing = (pts, closest, gapM = 0.003) => pts.filter(p => closest(p).d > gapM);

/** Group points into clusters (points closer than linkM are joined). Biggest first. */
export function clusters(pts, linkM = 0.003) {
  const key = p => p.map(x => Math.floor(x / linkM)).join(','), grid = new Map();
  pts.forEach((p, i) => { const k = key(p); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
  const seen = new Uint8Array(pts.length), out = [];
  for (let i = 0; i < pts.length; i++) {
    if (seen[i]) continue;
    const group = [], stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop(), p = pts[j], g = p.map(x => Math.floor(x / linkM));
      group.push(p);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
        for (const k of grid.get(`${g[0] + a},${g[1] + b},${g[2] + c}`) || []) if (!seen[k] && dist(pts[k], p) <= linkM) { seen[k] = 1; stack.push(k); }
      }
    }
    out.push(group);
  }
  return out.sort((a, b) => b.length - a.length);
}

/** Size of a point group: largest spread along its principal axes (m). */
export function extentM(P) {
  const { c, V } = pcaFrame(P);
  let mx = 0;
  for (let ax = 0; ax < 3; ax++) {
    let lo = Infinity, hi = -Infinity;
    for (const p of P) { const d = sub(p, c), v = d[0] * V[ax] + d[1] * V[3 + ax] + d[2] * V[6 + ax]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    mx = Math.max(mx, hi - lo);
  }
  return mx;
}

/** Fixed-seed random turns (uniform), as row-major matrices. */
export function randomRots(n, seed = 7) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return Array.from({ length: n }, () => {
    const u1 = rnd(), u2 = rnd(), u3 = rnd();
    const q = [Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2), Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2),
      Math.sqrt(u1) * Math.sin(2 * Math.PI * u3), Math.sqrt(u1) * Math.cos(2 * Math.PI * u3)];
    const [x, y, z, w] = q;
    return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z),
      2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
  });
}

/**
 * Put the patella back. front: knee.glb points where the patella's front was (knee frame).
 * patPts: points on the patella part (where it is now). closestPat: nearest point on the patella part (where it is now).
 * backGap(M): optional extra score (mm) for a placement M (now -> knee frame), e.g. how far its back is from the femur.
 * Returns { M (patella now -> its normal place), rmsMM, overlap, backGapMM, tried }.
 */
export function fitPatella(front, patPts, closestPat, { backGap = null, keep = 0.9, nRandom = 60, iters = 40 } = {}) {
  const pf = thin(front, 500), cf = centroidOf(pf), cp = centroidOf(patPts);
  const starts = [...CUBE_ROTS.map(D => { const A = pcaFrame(pf), B = pcaFrame(patPts); return mat3Mul(mat3Mul(B.V, D), transpose(A.V)); }), ...randomRots(nRandom)];
  const tried = starts.map(R => {
    const r = mulMV(R, cf);
    const fit = trimmedICP(pf, closestPat, { s: 1, R, t: [cp[0] - r[0], cp[1] - r[1], cp[2] - r[2]] }, { iters, keep });
    const M = invertS(fit.S);
    const gap = backGap ? backGap(M) : 0;
    return { ...fit, M, backGapMM: gap, cost: fit.rmsMM + 0.2 * gap };
  }).sort((a, b) => a.cost - b.cost);
  const best = tried[0];
  const fine = trimmedICP(thin(front, 3000), closestPat, best.S, { iters: 60, keep });
  const M = invertS(fine.S);
  return { M, rmsMM: fine.rmsMM, p90MM: fine.p90MM, overlap: fine.overlap, backGapMM: backGap ? backGap(M) : null, tried: tried.length,
    runnerUp: tried.find(r => rotDiffDeg(r.S.R, best.S.R) > 20) || null };
}

// Phase 1 stop rule: signed distance fields (SDF) of the hard parts of the knee, made offline by tools/parts/sdf.mjs.
// SDF = distance from a point to the nearest surface (metres), negative inside the bone.
// Each field: a coarse grid (2 mm) over its box, plus fine 0.5 mm blocks ("bricks", 8 cells = 4 mm) only near the
// surface. Values are 1-byte steps (fine 0.04 mm, coarse 0.4 mm). Plain JS (no three.js), so Node tests can use it.
// File: 'KSDF', u32 version, u32 JSON length, JSON (padded to 4 bytes), then the arrays (offsets in the JSON).
// The file may be gzip-compressed (detected by its first bytes).

/** Fetch + parse an SDF file. */
export async function loadSDF(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`SDF ${url}: ${res.status}`);
  let buf = await res.arrayBuffer();
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] === 0x1f && b[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return parseSDF(buf);
}

/** Parse the file contents (ArrayBuffer). Returns { info, fields: { key: Field } }. */
export function parseSDF(buf) {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== 'KSDF') throw new Error('not an SDF file');
  const n = dv.getUint32(8, true), info = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, n)));
  const data = 12 + Math.ceil(n / 4) * 4, fields = {};
  for (const f of info.fields) fields[f.key] = new Field(info, f, buf, data);
  return { info, fields };
}

export class Field {
  constructor(info, f, buf, data) {
    this.key = f.key;
    this.o = f.origin; this.n = f.dims; this.b = f.bdims;
    this.invC = 1 / info.coarseCell; this.invF = 1 / info.fineCell;
    this.qC = info.qCoarse; this.qF = info.qFine; this.sat = info.fineSatM;
    const [nx, ny, nz] = f.dims, [bx, by, bz] = f.bdims;
    this.coarse = new Int8Array(buf, data + f.coarseOffset, nx * ny * nz);
    this.index = new Int32Array(buf, data + f.indexOffset, bx * by * bz);
    this.fine = new Int8Array(buf, data + f.fineOffset, f.nBricks * 729);
  }

  /** Signed distance (metres) at a point in the scan frame. Outside the field's box: the value at the nearest box
   *  point plus the distance to the box (an upper bound, so the joint box edge is soft too). */
  dist(x, y, z) {
    const o = this.o;
    // fine block, if there is one here
    const fx = (x - o[0]) * this.invF, fy = (y - o[1]) * this.invF, fz = (z - o[2]) * this.invF;
    const bx = Math.floor(fx / 8), by = Math.floor(fy / 8), bz = Math.floor(fz / 8), B = this.b;
    if (bx >= 0 && by >= 0 && bz >= 0 && bx < B[0] && by < B[1] && bz < B[2]) {
      const k = this.index[(bz * B[1] + by) * B[0] + bx];
      if (k >= 0) {
        const v = tri(this.fine, k * 729, 9, 9, fx - 8 * bx, fy - 8 * by, fz - 8 * bz, 7) * this.qF;
        if (Math.abs(v) < this.sat) return v;
      }
    }
    const N = this.n, cx = (x - o[0]) * this.invC, cy = (y - o[1]) * this.invC, cz = (z - o[2]) * this.invC;
    const qx = Math.min(Math.max(cx, 0), N[0] - 1), qy = Math.min(Math.max(cy, 0), N[1] - 1), qz = Math.min(Math.max(cz, 0), N[2] - 1);
    const out = Math.hypot(cx - qx, cy - qy, cz - qz) / this.invC;
    return tri(this.coarse, 0, N[0], N[1], qx, qy, qz, null, N) * this.qC + out;
  }
}

/** Trilinear value in a grid (sx × sy × …) starting at base; u,v,w in cells. max = last cell index (or per axis from N). */
function tri(a, base, sx, sy, u, v, w, max, N) {
  const mx = N ? N[0] - 2 : max, my = N ? N[1] - 2 : max, mz = N ? N[2] - 2 : max;
  const i = Math.min(mx, Math.floor(u)), j = Math.min(my, Math.floor(v)), k = Math.min(mz, Math.floor(w));
  const tx = u - i, ty = v - j, tz = w - k, p = base + (k * sy + j) * sx + i, q = p + sx * sy;
  const c00 = a[p] + (a[p + 1] - a[p]) * tx, c10 = a[p + sx] + (a[p + sx + 1] - a[p + sx]) * tx;
  const c01 = a[q] + (a[q + 1] - a[q]) * tx, c11 = a[q + sx] + (a[q + sx + 1] - a[q + sx]) * tx;
  const c0 = c00 + (c10 - c00) * ty, c1 = c01 + (c11 - c01) * ty;
  return c0 + (c1 - c0) * tz;
}

/**
 * Stop rule: how far (metres) to pull the lens back along the shaft so it is at least `gap` outside every surface.
 * f(x,y,z) = signed distance; p = lens (scan frame); d = unit direction of the scope (towards the tip).
 * Steps are never longer than the distance can change, so the first free point is not skipped.
 */
export function pullBack(f, p, d, gap = 0.0005, maxM = 0.04) {
  let s = 0, v = f(p[0], p[1], p[2]);
  for (let i = 0; i < 300 && v < gap; i++) {
    s += Math.max(gap - v, 0.00005);
    if (s >= maxM) return maxM;
    v = f(p[0] - s * d[0], p[1] - s * d[1], p[2] - s * d[2]);
  }
  return s;
}

/** Direction in which the distance grows (unit), by central differences (h metres). */
export function gradient(f, p, h = 0.001) {
  const g = [0, 1, 2].map(a => {
    const q1 = [...p], q2 = [...p];
    q1[a] += h; q2[a] -= h;
    const d1 = f(...q1), d2 = f(...q2);
    return Number.isFinite(d1) && Number.isFinite(d2) ? d1 - d2 : 0;
  });
  const L = Math.hypot(...g);
  return L > 0 ? g.map(x => x / L) : [0, 0, 0];
}

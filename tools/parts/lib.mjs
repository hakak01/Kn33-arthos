// Shared helpers for the parts scripts (Node only, dev tool). They never print mesh contents.
import { NodeIO } from '@gltf-transform/core';
import jpeg from 'jpeg-js';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export const io = new NodeIO();

/**
 * Read a single-mesh scan (.glb) into plain arrays (file frame, metres; node transforms are applied).
 * Returns { doc, pos: Float32Array, uv: Float32Array|null, idx: Uint32Array, nTri, image: {w,h,data}|null }.
 */
export async function readScan(path, { image = false } = {}) {
  const doc = await io.read(path);
  const root = doc.getRoot();
  const node = root.listNodes().find(n => n.getMesh());
  const prim = node.getMesh().listPrimitives()[0];
  const M = new THREE.Matrix4().fromArray(node.getWorldMatrix());
  const src = prim.getAttribute('POSITION').getArray();
  const pos = new Float32Array(src.length);
  const v = new THREE.Vector3();
  for (let i = 0; i < src.length; i += 3) { v.set(src[i], src[i + 1], src[i + 2]).applyMatrix4(M); pos.set([v.x, v.y, v.z], i); }
  const uvA = prim.getAttribute('TEXCOORD_0');
  const ind = prim.getIndices();
  const idx = ind ? Uint32Array.from(ind.getArray()) : Uint32Array.from({ length: src.length / 3 }, (_, i) => i);
  let img = null;
  if (image) {
    const tex = prim.getMaterial() && prim.getMaterial().getBaseColorTexture();
    if (tex && tex.getMimeType() === 'image/jpeg') {
      const d = jpeg.decode(tex.getImage(), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
      img = { w: d.width, h: d.height, data: d.data };
    }
  }
  return { doc, prim, pos, uv: uvA ? uvA.getArray() : null, idx, nTri: idx.length / 3, image: img };
}

/** Photo colour (r,g,b 0–255) at the UV centre of every triangle. */
export function triangleColours(scan) {
  const { uv, idx, image } = scan, out = new Uint8Array(scan.nTri * 3);
  if (!uv || !image) return out;
  for (let t = 0; t < scan.nTri; t++) {
    let u = 0, w = 0;
    for (let k = 0; k < 3; k++) { const i = idx[3 * t + k]; u += uv[2 * i]; w += uv[2 * i + 1]; }
    u /= 3; w /= 3;
    const x = Math.min(image.w - 1, Math.max(0, Math.floor((u - Math.floor(u)) * image.w)));
    const y = Math.min(image.h - 1, Math.max(0, Math.floor((w - Math.floor(w)) * image.h))); // glTF UV: v=0 is the top row
    const p = (y * image.w + x) * 4;
    out[3 * t] = image.data[p]; out[3 * t + 1] = image.data[p + 1]; out[3 * t + 2] = image.data[p + 2];
  }
  return out;
}

/**
 * A three.js geometry of the triangles whose label is in `keep` (Set).
 * move (optional): a Matrix4, or a function(v: Vector3) that moves each corner in place.
 */
export function subGeometry(scan, labels, keep, move = null) {
  const M = move && move.isMatrix4 ? move : null, fn = typeof move === 'function' ? move : null;
  const tris = [];
  for (let t = 0; t < scan.nTri; t++) if (keep.has(labels[t])) tris.push(t);
  const map = new Map(), pos = [], uv = [], index = [];
  const v = new THREE.Vector3();
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const i = scan.idx[3 * t + k];
    if (!map.has(i)) {
      map.set(i, pos.length / 3);
      v.fromArray(scan.pos, 3 * i);
      if (M) v.applyMatrix4(M);
      if (fn) fn(v);
      pos.push(v.x, v.y, v.z);
      if (scan.uv) uv.push(scan.uv[2 * i], scan.uv[2 * i + 1]);
    }
    index.push(map.get(i));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (scan.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/** Whole scan as a three.js geometry (for nearest-surface searches). */
export function fullGeometry(scan) {
  const g = new THREE.BufferGeometry();
  // copies: building a BVH re-orders the index in place, which would scramble the triangle order that labels refer to
  g.setAttribute('position', new THREE.BufferAttribute(scan.pos.slice(), 3));
  g.setIndex(new THREE.BufferAttribute(scan.idx.slice(), 1));
  return g;
}

/** closest(p:[x,y,z]) -> { p: [x,y,z], d } on the geometry's surface (BVH). */
export function makeClosest(geometry) {
  const bvh = new MeshBVH(geometry);
  const v = new THREE.Vector3(), hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  return p => { v.fromArray(p); bvh.closestPointToPoint(v, hit); return { p: hit.point.toArray(), d: hit.distance }; };
}

/** Area-weighted random points on a geometry's surface (fixed seed: same answer every run). */
export function samplePoints(geometry, n, seed = 1) {
  const pos = geometry.attributes.position, ind = geometry.index.array, nT = ind.length / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const cum = new Float64Array(nT);
  let total = 0;
  for (let t = 0; t < nT; t++) {
    a.fromBufferAttribute(pos, ind[3 * t]); b.fromBufferAttribute(pos, ind[3 * t + 1]); c.fromBufferAttribute(pos, ind[3 * t + 2]);
    total += b.sub(a).cross(c.sub(a)).length() / 2;
    cum[t] = total;
  }
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const out = [];
  for (let k = 0; k < n && total > 0; k++) {
    const r = rnd() * total;
    let lo = 0, hi = nT - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; }
    let u = rnd(), w = rnd();
    if (u + w > 1) { u = 1 - u; w = 1 - w; }
    a.fromBufferAttribute(pos, ind[3 * lo]); b.fromBufferAttribute(pos, ind[3 * lo + 1]); c.fromBufferAttribute(pos, ind[3 * lo + 2]);
    out.push([a.x + u * (b.x - a.x) + w * (c.x - a.x), a.y + u * (b.y - a.y) + w * (c.y - a.y), a.z + u * (b.z - a.z) + w * (c.z - a.z)]);
  }
  return out;
}

/** Surface area of a geometry (m²). */
export function area(geometry) {
  const pos = geometry.attributes.position, ind = geometry.index.array;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let s = 0;
  for (let t = 0; t < ind.length; t += 3) {
    a.fromBufferAttribute(pos, ind[t]); b.fromBufferAttribute(pos, ind[t + 1]); c.fromBufferAttribute(pos, ind[t + 2]);
    s += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return s;
}

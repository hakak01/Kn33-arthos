// Session 5a: the scanned inside parts (femur, tibia, patella, menisci, ACL, PCL) from the second scan.
// Made by tools/parts/build.mjs into models/parts/*.glb + manifest.json, already in knee.glb's scan frame,
// so they follow the knee registration exactly like knee.glb does (they hang in the scope's kneeWrap).
// Two looks in the scope: plain colours, or "Photo" = the inside scan's own photo texture (realism is session 5b).
// Each part has a BVH so the scope tip can stop at its surface (js/scope.js). Each part can be hidden; the patella can be nudged by hand
// (offset saved in settings.parts.patella, in the scan frame; the sliders work in room axes).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { settings } from './settings.js';
import { SCOPE_LAYER } from './scope.js';

const BASE = 'models/parts/';
const v = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();

export class Parts {
  constructor() {
    this.group = new THREE.Group();     // in the knee.glb scan frame
    this.group.name = 'inside parts';
    this.manifest = null;
    this.meshes = {};                   // key -> mesh
    this.patCentre = new THREE.Vector3();
    this.photoMaps = {};                // one shared photo texture per scan ('open', 'knee')
  }

  /** Load manifest + part files. Resolves false if there are no parts (the scope then shows the plain bone). */
  async load(onProgress) {
    const res = await fetch(BASE + 'manifest.json', { cache: 'no-store' }).catch(() => null);
    if (!res || !res.ok) return false;
    this.manifest = await res.json();
    const loader = new GLTFLoader();
    let k = 0;
    for (const p of this.manifest.parts) {
      const gltf = await loader.loadAsync(BASE + p.file);
      let src = null;
      gltf.scene.traverse(o => { if (o.isMesh && !src) src = o; });
      const geo = src.geometry;
      geo.computeVertexNormals();                 // smooth shading (the scan has no normals)
      if (geo.computeBoundsTree) geo.computeBoundsTree();   // fast ray tests: the scope tip stops at the surface
      const colour = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.5, metalness: 0, side: THREE.DoubleSide });
      // all parts use the same inside-scan photo: keep ONE copy (11 copies would fill the Quest's memory)
      // (one per scan: parts made from knee.glb carry knee.glb's photo)
      let map = src.material.map || null;
      const scan = p.photo || 'open', shared = this.photoMaps[scan];
      if (map && shared) { map.dispose(); if (map.image && map.image.close) map.image.close(); map = shared; }
      else if (map) this.photoMaps[scan] = map;
      const photo = map ? new THREE.MeshStandardMaterial({ map, roughness: 0.45, metalness: 0, side: THREE.DoubleSide }) : colour;
      const mesh = new THREE.Mesh(geo, colour);
      mesh.userData.looks = { colour, photo };
      mesh.name = p.key;
      mesh.matrixAutoUpdate = false;
      this.meshes[p.key] = mesh;
      this.group.add(mesh);
      if (p.key === 'patella') { geo.computeBoundingBox(); geo.boundingBox.getCenter(this.patCentre); }
      if (onProgress) onProgress(++k / this.manifest.parts.length);
    }
    this.apply();
    return true;
  }

  /** Read settings.parts: which parts show, in the scope and/or the room view, patella offset. */
  apply() {
    const s = settings.parts;
    for (const [key, mesh] of Object.entries(this.meshes)) {
      const on = s.show[key] !== false;
      mesh.material = s.photo ? mesh.userData.looks.photo : mesh.userData.looks.colour;
      mesh.layers.mask = on ? ((s.useInScope ? 1 << SCOPE_LAYER : 0) | (s.room ? 1 : 0)) : 0;  // layer 0 = room view
    }
    const pat = this.meshes.patella;
    if (pat) {
      const c = this.patCentre, P = s.patella;
      // turn about the patella's centre, then shift
      pat.matrix.makeTranslation(-c.x, -c.y, -c.z)
        .premultiply(new THREE.Matrix4().makeRotationFromQuaternion(q.fromArray(P.q).normalize()))
        .premultiply(new THREE.Matrix4().makeTranslation(c.x + P.offM[0], c.y + P.offM[1], c.z + P.offM[2]));
      pat.matrixWorldNeedsUpdate = true;
    }
  }

  // ---------- patella by hand, in ROOM axes (X, Y = up, Z) ----------
  // kneeQ: rotation of the knee scan in the room (scan frame -> room), from knee.model.matrixWorld.
  /** Patella offset as seen in the room: { moveMM: [x,y,z], turnDeg: [x,y,z] }. */
  patellaRoom(kneeQ) {
    const P = settings.parts.patella;
    const off = v.fromArray(P.offM).applyQuaternion(kneeQ);
    const qr = kneeQ.clone().multiply(q.fromArray(P.q)).multiply(kneeQ.clone().invert());
    e.setFromQuaternion(qr, 'XYZ');
    return { moveMM: [off.x, off.y, off.z].map(x => x * 1000), turnDeg: [e.x, e.y, e.z].map(x => THREE.MathUtils.radToDeg(x)) };
  }

  /** Set one room-axis value: kind 'move' (mm) or 'turn' (degrees), axis 0..2. */
  setPatellaRoom(kneeQ, kind, axis, value) {
    const P = settings.parts.patella, now = this.patellaRoom(kneeQ), inv = kneeQ.clone().invert();
    if (kind === 'move') {
      const m = now.moveMM; m[axis] = value;
      P.offM = v.set(m[0], m[1], m[2]).multiplyScalar(0.001).applyQuaternion(inv).toArray().map(x => +x.toFixed(6));
    } else {
      const t = now.turnDeg; t[axis] = value;
      const qr = new THREE.Quaternion().setFromEuler(new THREE.Euler(...t.map(x => THREE.MathUtils.degToRad(x)), 'XYZ'));
      P.q = inv.clone().multiply(qr).multiply(kneeQ).toArray().map(x => +x.toFixed(6));
    }
  }

  /** One-line summary for the panel / debug box. */
  summary() {
    const m = this.manifest;
    if (!m) return 'Inside parts: none (plain bone in the scope)';
    const a = m.align || {}, f = a.femur, t = a.tibia;
    return `Parts: ${m.parts.length}, ${m.labels === 'user' ? 'your labels' : 'AUTO labels'}` +
      (f && t ? ` · fit femur ${f.medianMM} / tibia ${t.medianMM} mm` : '');
  }

  /** Patella status text. */
  patellaText() {
    const m = this.manifest;
    if (!m || !this.meshes.patella) return 'Patella: not labelled yet';
    const p = m.patella || {};
    return p.done ? `Patella: placed ${p.method ? 'on your knee.glb label' : 'automatically'} (${p.rmsMM} mm)` : 'Patella: place it with the sliders below';
  }
}

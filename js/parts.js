// Session 5a: the scanned inside parts (femur, tibia, patella, menisci, ACL, PCL) from the second scan.
// Made by tools/parts/build.mjs into models/parts/*.glb + manifest.json, already in knee.glb's scan frame,
// so they follow the knee registration exactly like knee.glb does (they hang in the scope's kneeWrap).
// Two looks in the scope: plain colours, or "Photo" = the inside scan's own photo texture (realism is session 5b).
// Phase 1: bones are closed meshes (tools/parts/sdf.mjs): front faces drawn normally, back faces (seen only from inside
// a bone) in flat opaque bone colour. The stop rule uses the joint SDF (js/sdf.js, loaded here). The point refine
// (js/registration.js) uses closestBone(): the scanned bone surfaces only, not the guessed hole patches.
// Each part can be hidden; the patella can be nudged by hand (offset saved in settings.parts.patella, in the scan frame;
// the sliders work in room axes; the patella's SDF field follows it through patInv).
// Phase 2: the ATLAS knee (Open Knee(s), fitted to the Sawbones offline by tools/parts/atlas.mjs: models/atlas/atlas.glb,
// Draco) replaces the scanned femur, tibia, patella, menisci, ACL, PCL in the scope when "Scope view: ATLAS" is on;
// it has cartilage, its own joint SDF (closed solids) and menisci that the trace mode can re-shape (js/meniscus.js).
// Phase 3: soft tissue around the atlas (js/soft.js, models/atlas/soft.glb): synovium + fat pad, medial plica,
// ligamentum mucosum, fronds. It bends away from the scope; in the ATLAS view it replaces the scanned capsule + fat pad.
// Phase 4: the atlas parts get wet tissue looks (js/optics.js): cartilage, bone, menisci (circumferential fibres),
// ACL/PCL (longitudinal fibres, sheath vessels); every scope material gets the tip-light fall-off and saline haze.
// Phase 5: setLook() applies settings.look (tuned on tune.html): colours, shine, detail, fall-off, haze colour.
// Probe phase 5: the atlas menisci dent / lift under the probe (js/dent.js shader patch + `_free` vertex attribute).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { settings } from './settings.js';
import { SCOPE_LAYER } from './scope.js';
import { loadSDF } from './sdf.js';
import { Soft, SOFT_KEYS, SOFT_SHORT } from './soft.js';
import { scopeLook, wetMaterial, mainAxis, applyLook, vesselTexture } from './optics.js';
import { dentUniforms, dentBefore } from './dent.js';
import { freeOfVertices } from './dentmath.js';

const BASE = 'models/parts/';
const ATLAS = 'models/atlas/';
const DRACO = 'https://cdn.jsdelivr.net/npm/three@0.176.0/examples/jsm/libs/draco/gltf/';   // same three version as the import map
// scanned parts the atlas replaces (hidden in the ATLAS view); the others (tendon, MCL, LCL, capsule, fat pad, fibula) stay
export const ATLAS_REPLACES = ['femur', 'tibia', 'patella', 'medial_meniscus', 'lateral_meniscus', 'acl', 'pcl'];
// scanned parts the Phase 3 soft tissue replaces (ATLAS view, when loaded). MCL + LCL lie outside the joint wall
// (synovium): hidden too (Phase 6 tour: the scanned LCL poked into the view at the popliteus hiatus).
const SOFT_REPLACES = ['capsule', 'fat_pad', 'mcl', 'lcl'];
const SHORT = { femoral_cartilage: 'Fem cart', tibial_cartilage_m: 'Tib cart M', tibial_cartilage_l: 'Tib cart L', patellar_cartilage: 'Pat cart',
  medial_meniscus: 'Med menisc', lateral_meniscus: 'Lat menisc', femur: 'Femur', tibia: 'Tibia', patella: 'Patella', acl: 'ACL', pcl: 'PCL' };
const MEN_FIELDS = [['meniscus_m', 'medial_meniscus'], ['meniscus_l', 'lateral_meniscus']];
const TOUCH = ['femur', 'tibia', 'patella'];   // bones the rod tip can touch (point refine)
const INSIDE = 0x9c8d70;                       // fail-safe colour of the inside of a bone
const v = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
const hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };

export class Parts {
  constructor() {
    this.group = new THREE.Group();     // in the knee.glb scan frame
    this.group.name = 'inside parts';
    this.manifest = null;
    this.meshes = {};                   // key -> mesh
    this.patCentre = new THREE.Vector3();
    this.photoMaps = {};                // one shared photo texture per scan ('open', 'knee')
    this.touch = {};                    // key -> geometry of the scanned bone surface only (with a BVH)
    this.scanSdf = null;                // joint SDF of the scanned parts (js/sdf.js), if the manifest has one
    this.patInv = new THREE.Matrix4();  // scan frame -> the patella's own (build) frame
    this.atlas = null;                  // atlas manifest (models/atlas/manifest.json)
    this.atlasMeshes = {};              // key -> mesh
    this.atlasSdf = null;               // joint SDF of the atlas (bones + cartilage, patella, each meniscus)
    this.menBase = {};                  // meniscus key -> its positions as built (the trace warp starts from these)
    this.menWarp = {};                  // meniscus key -> warp from the trace (js/menwarp.js), or none
    this.soft = new Soft();             // Phase 3 soft tissue (bends away from the scope)
    this.group.add(this.soft.group);
  }

  /** The ATLAS view is on (and loaded). */
  atlasOn() { return !!(this.atlas && settings.parts.atlas); }
  /** The joint SDF the stop rule uses: the atlas one in the ATLAS view, else the scanned parts' one. */
  get sdf() { return this.atlasOn() && this.atlasSdf ? this.atlasSdf : this.scanSdf; }

  /** Signed distance (m) to the nearest meniscus, scan frame. Atlas menisci follow the trace warp (looked up through
   *  its inverse: the field was built for the menisci as made offline). */
  menDist(x, y, z) {
    const F = this.sdf ? this.sdf.fields : {};
    if (F.menisci) return F.menisci.dist(x, y, z);
    let d = Infinity;
    for (const [fk, key] of MEN_FIELDS) {
      if (!F[fk]) continue;
      const w = this.menWarp[key], q = w ? w.invert([x, y, z]) : [x, y, z];
      d = Math.min(d, F[fk].dist(q[0], q[1], q[2]));
    }
    return d;
  }

  /** Probe phase 5: signed distance (m) to ONE meniscus (key), through its trace warp like menDist. Infinity without it. */
  menDistKey(key, x, y, z) {
    const m = MEN_FIELDS.find(f => f[1] === key), F = this.sdf ? this.sdf.fields : {};
    if (!m || !F[m[0]]) return Infinity;
    const w = this.menWarp[key], q = w ? w.invert([x, y, z]) : [x, y, z];
    return F[m[0]].dist(q[0], q[1], q[2]);
  }

  /** Signed distance (m) to one atlas meniscus AS BUILT (no trace warp), scan frame; Infinity without its field. */
  menDistBuilt(key, p) {
    const F = this.atlasSdf && this.atlasSdf.fields[MEN_FIELDS.find(m => m[1] === key)[0]];
    return F ? F.dist(p[0], p[1], p[2]) : Infinity;
  }

  /** Probe phase 4: distance (m) from scan point p to the nearest atlas CARTILAGE surface (the patellar cartilage follows
   *  the patella sliders); Infinity without the atlas. js/contact.js: a contact is on cartilage when this is about the
   *  same as the distance to the hard surface (the SDF has bone + cartilage as one solid). */
  cartilageDist(p) {
    let best = Infinity;
    for (const [key, mesh] of Object.entries(this.atlasMeshes)) {
      const bvh = key.includes('cartilage') && mesh.geometry.boundsTree;
      if (!bvh) continue;
      v.fromArray(p);
      if (key === 'patellar_cartilage') v.applyMatrix4(this.patInv);
      const h = bvh.closestPointToPoint(v, hit, 0, best);
      if (h && h.distance < best) best = h.distance;
    }
    return best;
  }

  /** Parts that can be switched on/off in the current view: [{ key, short }]. */
  list() {
    const scan = this.manifest ? this.manifest.parts.map(p => p.key) : [];
    if (!this.atlasOn()) return scan.map(key => ({ key, short: null }));
    return [...this.atlas.parts.map(p => ({ key: p.key, short: SHORT[p.key] || p.name })),
      ...scan.filter(k => !this.replaced(k)).map(key => ({ key, short: null })),
      ...SOFT_KEYS.filter(k => this.soft.meshes[k]).map(key => ({ key, short: SOFT_SHORT[key] }))];
  }

  /** Is this scanned part replaced by the atlas / soft tissue in the ATLAS view? */
  replaced(key) { return ATLAS_REPLACES.includes(key) || (this.soft.loaded && SOFT_REPLACES.includes(key)); }

  /** Load the atlas knee (Draco GLB) + its SDF. False if there is none. */
  async loadAtlas() {
    const res = await fetch(ATLAS + 'manifest.json', { cache: 'no-store' }).catch(() => null);
    if (!res || !res.ok) return false;
    const man = await res.json();
    const loader = new GLTFLoader(), draco = new DRACOLoader().setDecoderPath(DRACO);
    loader.setDRACOLoader(draco);
    const gltf = await loader.loadAsync(ATLAS + man.file);
    draco.dispose();
    for (const p of man.parts) {
      const src = gltf.scene.getObjectByName(p.key);
      if (!src || !src.isMesh) continue;
      const geo = src.geometry;
      geo.computeVertexNormals();
      const mat = this.atlasLook(p.key, geo, man);
      const mesh = new THREE.Mesh(geo, mat);
      if (mat.userData.dentU) mesh.userData.dentU = mat.userData.dentU;   // probe phase 5: meniscus dents
      if (p.hard) {                               // fail-safe: from inside bone/cartilage you see flat opaque bone colour
        const inside = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: INSIDE, side: THREE.BackSide }));
        inside.matrixAutoUpdate = false;
        mesh.add(inside);
        mesh.userData.inside = inside;
      }
      mesh.name = 'atlas ' + p.key;
      mesh.matrixAutoUpdate = false;
      this.atlasMeshes[p.key] = mesh;
      this.group.add(mesh);
      if (p.key.endsWith('meniscus')) {
        this.menBase[p.key] = geo.attributes.position.array.slice();
        // probe phase 5 (js/dent.js): how free each vertex is (inner edge 1 … outer rim 0) for dents and lifts
        const f = man.menisci && man.menisci[p.key] && man.menisci[p.key].frame;
        if (f) geo.setAttribute('_free', new THREE.BufferAttribute(freeOfVertices(geo.attributes.position.array, f.c, f.u), 1));
      }
      if (p.key.includes('cartilage') && geo.computeBoundsTree) geo.computeBoundsTree();   // probe phase 4: cartilage or bone?
    }
    this.atlasSdf = await loadSDF(ATLAS + man.sdf.file).catch(err => { console.warn('atlas SDF not loaded', err); return null; });
    await this.soft.load().catch(err => console.warn('soft tissue not loaded', err));
    this.atlas = man;
    this.apply();
    return true;
  }

  /** Phase 4 wet tissue material for an atlas part (js/optics.js). */
  atlasLook(key, geo, man) {
    vesselTexture();
    if (key.includes('cartilage')) return scopeLook(wetMaterial('cartilage'), 'cartilage');
    if (key.endsWith('meniscus')) {
      const f = man.menisci && man.menisci[key] && man.menisci[key].frame;
      const U = dentUniforms(), mat = scopeLook(wetMaterial('meniscus'), 'meniscus', { uMenC: { value: new THREE.Vector3(...(f ? f.c : [0, 0, 0])) },
        uMenU: { value: new THREE.Vector3(...(f ? f.u : man.up || [0, 1, 0])).normalize() } }, dentBefore(U));
      mat.userData.dentU = U;
      return mat;
    }
    if (key === 'acl' || key === 'pcl') {
      const { c, ax } = mainAxis(geo);
      return scopeLook(wetMaterial('ligament'), 'ligament', { uLigC: { value: c }, uLigAx: { value: ax } });
    }
    return scopeLook(wetMaterial('bone'), 'bone');
  }

  /** All materials the scope sees with a tissue look (for the wet look switch). */
  scopeMaterials() {
    return [...Object.values(this.atlasMeshes), ...Object.values(this.soft.meshes)].map(m => m.material);
  }

  /** Wet look on/off (clear coat) + the tuned look (settings.look, Phase 5). */
  setWet(on) { applyLook(this.scopeMaterials(), settings.look, on); this.soft.setLook(settings.look); }
  /** Apply settings.look + settings.optics.wet. */
  setLook() { this.setWet(settings.optics.wet); }

  /** Re-shape an atlas meniscus with a trace warp (js/menwarp.js), or back to as built (warp = null). */
  setMeniscusWarp(key, warp) {
    const mesh = this.atlasMeshes[key], base = this.menBase[key];
    if (!mesh || !base) return;
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < base.length; i += 3) {
      const q = warp ? warp.apply([base[i], base[i + 1], base[i + 2]]) : [base[i], base[i + 1], base[i + 2]];
      pos.array[i] = q[0]; pos.array[i + 1] = q[1]; pos.array[i + 2] = q[2];
    }
    pos.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingSphere();
    if (warp) this.menWarp[key] = warp; else delete this.menWarp[key];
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
      if (TOUCH.includes(p.key) && geo.index && geo.computeBoundsTree) {   // scanned triangles only (patches come last)
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', geo.attributes.position);
        g.setIndex(new THREE.BufferAttribute(geo.index.array.slice(0, (p.closed ? p.capStart : geo.index.count / 3) * 3), 1));
        g.computeBoundsTree();
        this.touch[p.key] = g;
      }
      const side = p.closed ? THREE.FrontSide : THREE.DoubleSide;   // closed bone: the inside is drawn separately
      const colour = scopeLook(new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.5, metalness: 0, side }), 'plain');
      // all parts use the same inside-scan photo: keep ONE copy (11 copies would fill the Quest's memory)
      // (one per scan: parts made from knee.glb carry knee.glb's photo)
      let map = src.material.map || null;
      const scan = p.photo || 'open', shared = this.photoMaps[scan];
      if (map && shared) { map.dispose(); if (map.image && map.image.close) map.image.close(); map = shared; }
      else if (map) this.photoMaps[scan] = map;
      const photo = map ? scopeLook(new THREE.MeshStandardMaterial({ map, roughness: 0.45, metalness: 0, side }), 'plain') : colour;
      const mesh = new THREE.Mesh(geo, colour);
      if (p.closed) {                             // fail-safe: from inside a bone you see flat opaque bone colour
        const inside = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: INSIDE, side: THREE.BackSide }));
        inside.matrixAutoUpdate = false;
        mesh.add(inside);
        mesh.userData.inside = inside;
      }
      mesh.userData.looks = { colour, photo };
      mesh.name = p.key;
      mesh.matrixAutoUpdate = false;
      this.meshes[p.key] = mesh;
      this.group.add(mesh);
      if (p.key === 'patella') { geo.computeBoundingBox(); geo.boundingBox.getCenter(this.patCentre); }
      if (onProgress) onProgress(++k / this.manifest.parts.length);
    }
    if (this.manifest.sdf) this.scanSdf = await loadSDF(BASE + this.manifest.sdf.file).catch(err => { console.warn('SDF not loaded', err); return null; });
    this.apply();
    await this.loadAtlas().catch(err => { console.warn('atlas not loaded', err); });
    return true;
  }

  /** Nearest point on the scanned bone surfaces (femur, tibia, patella) to scan point p: { p, d, key }, or null. */
  closestBone(p) {
    let best = null;
    for (const [key, g] of Object.entries(this.touch)) {
      v.fromArray(p);
      if (key === 'patella') v.applyMatrix4(this.patInv);
      g.boundsTree.closestPointToPoint(v, hit);
      if (best && hit.distance >= best.d) continue;
      const c = hit.point.clone();
      if (key === 'patella') c.applyMatrix4(this.meshes.patella.matrix);
      best = { p: c.toArray(), d: hit.distance, key };
    }
    return best;
  }

  /** Read settings.parts: which parts show, in the scope and/or the room view, patella offset. */
  apply() {
    const s = settings.parts, atlasOn = this.atlasOn();
    const mask = on => (on ? ((s.useInScope ? 1 << SCOPE_LAYER : 0) | (s.room || this.forceRoom ? 1 : 0)) : 0);   // layer 0 = room view (forceRoom: box mode shows the atlas knee in the room)
    for (const [key, mesh] of Object.entries(this.meshes)) {
      const on = s.show[key] !== false && !(atlasOn && this.replaced(key));
      mesh.material = s.photo ? mesh.userData.looks.photo : mesh.userData.looks.colour;
      mesh.layers.mask = mask(on);
      if (mesh.userData.inside) mesh.userData.inside.layers.mask = mesh.layers.mask;
    }
    for (const [key, mesh] of Object.entries(this.atlasMeshes)) {
      mesh.layers.mask = mask(atlasOn && s.show[key] !== false);
      if (mesh.userData.inside) mesh.userData.inside.layers.mask = mesh.layers.mask;
    }
    for (const [key, mesh] of Object.entries(this.soft.meshes)) mesh.layers.mask = mask(atlasOn && settings.soft.on && s.show[key] !== false);
    const pat = this.meshes.patella;
    if (pat) {
      const c = this.patCentre, P = s.patella;
      // turn about the patella's centre, then shift
      pat.matrix.makeTranslation(-c.x, -c.y, -c.z)
        .premultiply(new THREE.Matrix4().makeRotationFromQuaternion(q.fromArray(P.q).normalize()))
        .premultiply(new THREE.Matrix4().makeTranslation(c.x + P.offM[0], c.y + P.offM[1], c.z + P.offM[2]));
      pat.matrixWorldNeedsUpdate = true;
      this.patInv.copy(pat.matrix).invert();
      for (const k of ['patella', 'patellar_cartilage']) {           // the atlas patella moves with the sliders too
        const a = this.atlasMeshes[k];
        if (a) { a.matrix.copy(pat.matrix); a.matrixWorldNeedsUpdate = true; }
      }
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
    if (this.atlasOn()) {
      const f = this.atlas.fit;
      return `Atlas knee (Open Knee(s)) on your scan: femur ${f.femur.after.medMM} / tibia ${f.tibia.after.medMM} / patella ${f.patella.after.medMM} mm (median)`;
    }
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

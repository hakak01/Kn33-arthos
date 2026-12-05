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
// Disease phase 1 (js/disease.js): a torn meniscus mesh can replace an atlas meniscus (setMeniscusGeometry, same material,
// warp, squash, dents); tearHook = its distance with the torn pieces where the probe moved them (menDist / menDistKey).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { settings } from './settings.js';
import { SCOPE_LAYER } from './scope.js';
import { loadSDF } from './sdf.js';
import { Soft, SOFT_KEYS, SOFT_SHORT } from './soft.js';
import { scopeLook, wetMaterial, mainAxis, applyLook, vesselTexture } from './optics.js';
import { dentUniforms, dentBefore } from './dent.js';
import { shaveUniforms, shaveBefore, shaveAttr } from './shaver.js';
import { freeOfVertices } from './dentmath.js';
import { femurWeight, blendPoint, partialTable, invRigid, apply4 } from './posemath.js';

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
    // Box mode step 3 (knee positions, js/kneepose.js): the femur and patella move, the tibia stays. boneSdf = femur and
    // tibia fields apart (models/atlas/bone_sdf.bin); femMat = femur as built -> posed (scan frame), femInv its inverse;
    // patPose = patella as placed -> posed. All identity in the scanned (~90°) position, and always in Sawbones mode.
    this.boneSdf = null;
    this.femMat = new THREE.Matrix4(); this.femInv = new THREE.Matrix4(); this.patPose = new THREE.Matrix4();
    this.posed = false;
    this.pivot = [0, 0, 0];             // flexion axis point (tissue between the bones turns part way about it)
    this.table = null;                  // partialTable(F, pivot): femur move for weights 0 … 1 (and inverses)
    this.menBase = {};                  // meniscus key -> its positions as built (the trace warp starts from these)
    this.menWarp = {};                  // meniscus key -> warp from the trace (js/menwarp.js), or none
    this.menIntact = {};                // disease phase 1: meniscus key -> { geo, base } of the intact mesh while a torn one is shown
    this.tearHook = null;               // disease phase 1: { key, dist(p, box) } distance to the torn meniscus as it is now, or null
    this.menCut = {};                   // disease phase 3 (js/shaver.js): meniscus key -> CutGrid (built frame) of what the shaver removed
    this.menVersion = 0;                // +1 whenever the meniscus vertices are rewritten (trace warp, squash, new mesh)
    this.soft = new Soft();             // Phase 3 soft tissue (bends away from the scope)
    this.soft.restOf = p => this.restPoint(p[0], p[1], p[2]);
    this.group.add(this.soft.group);
  }

  /** The ATLAS view is on (and loaded). */
  atlasOn() { return !!(this.atlas && settings.parts.atlas); }
  /** The joint SDF the stop rule uses: the atlas one in the ATLAS view, else the scanned parts' one. */
  get sdf() { return this.atlasOn() && this.atlasSdf ? this.atlasSdf : this.scanSdf; }
  /** Femur and tibia fields apart (atlas view only), or null: then the joint SDF's 'bones' field is used. */
  boneFields() { return this.atlasOn() && this.boneSdf ? this.boneSdf.fields : null; }

  /** Signed distance (m) to the nearest meniscus, scan frame. Atlas menisci follow the trace warp (looked up through
   *  its inverse: the field was built for the menisci as made offline). */
  menDist(x, y, z, box = false) {
    const F = this.sdf ? this.sdf.fields : {};
    if (F.menisci) return F.menisci.dist(x, y, z);
    let d = Infinity;
    for (const [fk, key] of MEN_FIELDS) {
      if (!F[fk]) continue;
      const t = this.tearHook;
      if (t && t.key === key) { d = Math.min(d, t.dist([x, y, z], box)); continue; }   // torn: pieces where they are now
      const w = this.menWarp[key], q = w ? w.invert([x, y, z]) : [x, y, z];
      d = Math.min(d, this.cutOf(key, F[fk].dist(q[0], q[1], q[2]), q));
    }
    return d;
  }

  /** Disease phase 3: meniscus distance dm at built point q with the shaved-off tissue taken out (max(dm, −cut)). */
  cutOf(key, dm, q) {
    const G = this.menCut[key];
    return G && G.box ? Math.max(dm, -G.dist(q[0], q[1], q[2])) : dm;
  }

  /** Probe phase 5: signed distance (m) to ONE meniscus (key), through its trace warp like menDist. Infinity without it. */
  menDistKey(key, x, y, z) {
    const m = MEN_FIELDS.find(f => f[1] === key), F = this.sdf ? this.sdf.fields : {};
    if (!m || !F[m[0]]) return Infinity;
    if (this.tearHook && this.tearHook.key === key) return this.tearHook.dist([x, y, z], false);
    const w = this.menWarp[key], q = w ? w.invert([x, y, z]) : [x, y, z];
    return this.cutOf(key, F[m[0]].dist(q[0], q[1], q[2]), q);
  }

  /** Signed distance (m) to one atlas meniscus AS BUILT (no trace warp), scan frame; Infinity without its field. */
  menDistBuilt(key, p) {
    const F = this.atlasSdf && this.atlasSdf.fields[MEN_FIELDS.find(m => m[1] === key)[0]];
    return F ? F.dist(p[0], p[1], p[2]) : Infinity;
  }
  /** Disease phase 3: menDistBuilt with the shaved-off tissue taken out (the torn meniscus' field, js/disease.js). */
  menDistCut(key, p) { return this.cutOf(key, this.menDistBuilt(key, p), p); }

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
      else if (key === 'femoral_cartilage' && this.posed) v.applyMatrix4(this.femInv);   // knee positions: the femur moved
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
        shaveAttr(geo, this.menBase[p.key]);   // disease phase 3: built positions for the shaver's cut lookup
      }
      if (p.key.includes('cartilage') && geo.computeBoundsTree) geo.computeBoundsTree();   // probe phase 4: cartilage or bone?
    }
    this.atlasSdf = await loadSDF(ATLAS + man.sdf.file).catch(err => { console.warn('atlas SDF not loaded', err); return null; });
    if (man.boneSdf) this.boneSdf = await loadSDF(ATLAS + man.boneSdf.file).catch(err => { console.warn('bone SDF not loaded', err); return null; });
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
      const U = dentUniforms(), SU = shaveUniforms(), dentP = dentBefore(U), shaveP = shaveBefore(SU);
      const mat = scopeLook(wetMaterial('meniscus'), 'meniscus', { uMenC: { value: new THREE.Vector3(...(f ? f.c : [0, 0, 0])) },
        uMenU: { value: new THREE.Vector3(...(f ? f.u : man.up || [0, 1, 0])).normalize() } }, sh => { dentP(sh); shaveP(sh); });
      mat.userData.dentU = U;
      mat.userData.shaveU = SU;   // disease phase 3: shaved-off parts hidden, cut wall shown (js/shaver.js)
      return mat;
    }
    if (key === 'acl' || key === 'pcl') {
      const { c, ax } = mainAxis(geo), lig = { uLigC: { value: c }, uLigAx: { value: ax } };
      const mat = scopeLook(wetMaterial('ligament'), 'ligament', lig);
      mat.userData.lig = lig;   // knee positions: the fibre axis is updated when the ligament stretches
      return mat;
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
    this.menVersion++;
    if (this.menSquashed) this.squashMenisci();   // box mode: squash the new shape again under the femur
  }

  /** Disease phase 1: show a torn mesh (geo, built frame, from models/atlas/tears) instead of the atlas meniscus `key`, or
   *  the intact one again (geo = null). Same material (wet look, fibres, dents), trace warp and box-mode squash. */
  setMeniscusGeometry(key, geo) {
    const mesh = this.atlasMeshes[key], man = this.atlas;
    if (!mesh || !this.menBase[key]) return false;
    if (!this.menIntact[key]) this.menIntact[key] = { geo: mesh.geometry, base: this.menBase[key] };
    const I = this.menIntact[key], g = geo || I.geo;
    if (mesh.geometry === g) return true;
    if (geo && !geo.userData.base) geo.userData.base = geo.attributes.position.array.slice();   // as built (the array itself gets
    if (geo && !geo.attributes._free) {                                                          // warped, squashed, moved)
      const f = man.menisci && man.menisci[key] && man.menisci[key].frame;
      if (f) geo.setAttribute('_free', new THREE.BufferAttribute(freeOfVertices(geo.userData.base, f.c, f.u), 1));
    }
    if (geo && !geo.attributes._sb) shaveAttr(geo, geo.userData.base);   // disease phase 3 (js/shaver.js)
    mesh.geometry = g;
    this.menBase[key] = geo ? geo.userData.base : I.base;
    if (this._menShape) delete this._menShape[key];
    this.setMeniscusWarp(key, this.menWarp[key] || null);   // positions from the new base (+ squash), normals, version
    return true;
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
    this.placePatella();
  }

  /** Patella sliders (scanned patella) and, for the atlas patella, the knee position on top: atlas = patPose × sliders. */
  placePatella() {
    const pat = this.meshes.patella;
    if (pat) {
      const c = this.patCentre, P = settings.parts.patella;
      // turn about the patella's centre, then shift
      pat.matrix.makeTranslation(-c.x, -c.y, -c.z)
        .premultiply(new THREE.Matrix4().makeRotationFromQuaternion(q.fromArray(P.q).normalize()))
        .premultiply(new THREE.Matrix4().makeTranslation(c.x + P.offM[0], c.y + P.offM[1], c.z + P.offM[2]));
      pat.matrixWorldNeedsUpdate = true;
    }
    const placed = this.patSlider().premultiply(this.patPose);
    this.patInv.copy(placed).invert();
    for (const k of ['patella', 'patellar_cartilage']) {           // the atlas patella moves with the sliders too
      const a = this.atlasMeshes[k];
      if (a) { a.matrix.copy(placed); a.matrixWorldNeedsUpdate = true; }
    }
  }
  /** The patella sliders' matrix (scan frame), identity without a scanned patella. */
  patSlider() { return this.meshes.patella ? this.meshes.patella.matrix.clone() : new THREE.Matrix4(); }

  // ---------- box mode step 3: knee positions (js/kneepose.js, maths js/posemath.js) ----------
  /** Put the femur (F) and patella (P) in a position: column-major 4×4 arrays (scan frame), or null = as scanned.
   *  pivot = the flexion axis point (tissue between the bones turns part way about it). settle = also push tissue that ended
   *  inside bone back out (~80 ms: only when the knee has arrived, not on every frame of the move). */
  setPose(F, P, pivot = null, settle = true) {
    this.posed = !!F;
    if (pivot) this.pivot = pivot;
    this.table = F ? partialTable(F, this.pivot) : null;
    this.tableInv = this.table ? this.table.map(invRigid) : null;
    if (F) this.femMat.fromArray(F); else this.femMat.identity();
    this.femInv.copy(this.femMat).invert();
    if (P) this.patPose.fromArray(P); else this.patPose.identity();
    for (const k of ['femur', 'femoral_cartilage']) {
      const a = this.atlasMeshes[k];
      if (a) { a.matrix.copy(this.femMat); a.matrixWorldNeedsUpdate = true; }
    }
    this.placePatella();
    this.deform(F, settle);
    if (this.aclOwner) this.aclOwner.poseChanged();   // disease phase 2: js/acl.js moves the ACL with the femur itself
    this.squashMenisci();
  }

  /** v24.0: where the moved femur presses on a meniscus (box mode positions, condyles LEVEL), the meniscus vertices go down
   *  along the tibia's up axis to 0.3 mm under the femur, at most 5 mm (real menisci give and slide). Starts from the
   *  trace-warped shape each time; with the femur as scanned (not posed) the menisci are put back as they were. */
  squashMenisci() {
    const on = !!(this.posed && this.boneSdf && this.atlas && this.atlas.up);
    if (!on && !this.menSquashed) return;
    let moved = 0;
    for (const key of ['medial_meniscus', 'lateral_meniscus']) {
      const mesh = this.atlasMeshes[key], src = this.menShape(key);
      if (!mesh || !src) continue;
      const pos = mesh.geometry.attributes.position, a = pos.array;
      a.set(src);
      if (on) moved += this.squashPts(a);
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      if (mesh.geometry.boundsTree) mesh.geometry.boundsTree.refit();
    }
    this.menSquashed = on;
    this.menSquashCount = moved;   // vertices pushed down (tests, debug)
    this.menVersion++;
  }
  /** Squash points a (flat x,y,z array, scan frame) under the moved femur, in place (squashMenisci; disease phase 3: the
   *  shaver's cut wall, js/shaver.js). Returns how many were pushed. Does nothing unless the femur is posed. */
  squashPts(a) {
    const B = this.boneSdf && this.boneSdf.fields, up = this.atlas && this.atlas.up, f = this.femInv.elements;
    if (!(this.posed && B && up)) return 0;
    const GAP = 0.0003, MAX = 0.005, fd = (x, y, z) => B.femur.dist(f[0] * x + f[4] * y + f[8] * z + f[12], f[1] * x + f[5] * y + f[9] * z + f[13], f[2] * x + f[6] * y + f[10] * z + f[14]);
    let moved = 0;
    for (let i = 0; i < a.length; i += 3) {
      let tot = 0, pushed = false;
      for (let it = 0; it < 12; it++) {
        const x = a[i], y = a[i + 1], z = a[i + 2], d = fd(x, y, z);
        if (d >= GAP) break;
        pushed = true;
        if (tot < MAX - 1e-6) {                          // first down, under the femur (at most MAX)
          const st = Math.min(GAP - d + 0.0001, MAX - tot);
          a[i] -= up[0] * st; a[i + 1] -= up[1] * st; a[i + 2] -= up[2] * st; tot += st;
        } else {                                         // still inside (steep side of a condyle): out along the femur normal
          const h = 0.0004, gx = fd(x + h, y, z) - fd(x - h, y, z), gy = fd(x, y + h, z) - fd(x, y - h, z), gz = fd(x, y, z + h) - fd(x, y, z - h);
          const L = Math.hypot(gx, gy, gz); if (!(L > 0)) break;
          const k = (GAP - d + 0.0001) / L; a[i] += gx * k; a[i + 1] += gy * k; a[i + 2] += gz * k;
        }
      }
      if (pushed) moved++;
    }
    return moved;
  }
  /** Meniscus shape before any squash: as built, or through its trace warp (cached per warp). */
  menShape(key) {
    const base = this.menBase[key];
    if (!base) return null;
    const w = this.menWarp[key] || null, c = this._menShape || (this._menShape = {});
    if (!c[key] || c[key].w !== w) {
      const out = new Float32Array(base.length);
      for (let i = 0; i < base.length; i += 3) out.set(w ? w.apply([base[i], base[i + 1], base[i + 2]]) : [base[i], base[i + 1], base[i + 2]], i);
      c[key] = { w, out };
    }
    return c[key].out;
  }

  /** How much a scan point (as built) follows the femur: 0 tibia … 1 femur (js/posemath.js femurWeight). */
  femurW(x, y, z) {
    const B = this.boneSdf && this.boneSdf.fields;
    return B ? femurWeight(B.tibia.dist(x, y, z), B.femur.dist(x, y, z)) : 0;
  }

  /** Tissue between the bones follows the femur part way (weights: followWeights): synovium, plica and fronds turn part
   *  way about the flexion axis (js/posemath.js partialPose); cruciates and ligamentum mucosum are straight bands from the
   *  tibial end (stays) to the femoral end (moves); the scanned patellar tendon is a band from the tibia to the moved
   *  patella. F = femur matrix (array) or null = back to as built. Only when the position changes. */
  deform(F, settle = true) {
    const S = this.soft.meshes, A = this.atlasMeshes;
    // the ACL is moved by js/acl.js once it has taken it over (disease phase 2: probing, torn cases): parts.aclOwner
    const targets = [[S.synovium, 'smooth'], [S.medial_plica, 'raw'], [S.lig_mucosum, 'line'], [S.fronds, 'pieces'],
      [this.aclOwner ? null : A.acl, 'line'], [A.pcl, 'line'], [this.meshes.patellar_tendon, 'tendon']].filter(t => t[0]);
    const P = this.patPose.elements;
    for (const [mesh, mode] of targets) {
      const g = mesh.geometry;
      let d = mesh.userData.follow;
      if (!d) {
        if (!F) continue;                                  // never moved: nothing to put back
        // soft.glb stores positions INTERLEAVED with its other vertex data: make them a plain x,y,z array first
        if (g.attributes.position.isInterleavedBufferAttribute) g.setAttribute('position', g.attributes.position.clone());
        d = mesh.userData.follow = { base: g.attributes.position.array.slice(), w: this.followWeights(g, mode), line: mode === 'line' || mode === 'tendon', pat: mode === 'tendon' };
      }
      const pos = g.attributes.position, a = pos.array, b = d.base, w = d.w, tab = this.table, n = tab ? tab.length - 1 : 0, M = d.pat ? P : F;
      if (!tab) a.set(b);
      else if (d.line) for (let i = 0; i < w.length; i++) {   // straight blend between the place that stays and the moved place
        const k = w[i], x = b[3 * i], y = b[3 * i + 1], z = b[3 * i + 2];
        const qx = M[0] * x + M[4] * y + M[8] * z + M[12], qy = M[1] * x + M[5] * y + M[9] * z + M[13], qz = M[2] * x + M[6] * y + M[10] * z + M[14];
        a[3 * i] = x + (qx - x) * k; a[3 * i + 1] = y + (qy - y) * k; a[3 * i + 2] = z + (qz - z) * k;
      }
      else for (let i = 0; i < w.length; i++) {                // part turn about the flexion axis
        const T = tab[Math.round(w[i] * n)], x = b[3 * i], y = b[3 * i + 1], z = b[3 * i + 2];
        a[3 * i] = T[0] * x + T[4] * y + T[8] * z + T[12]; a[3 * i + 1] = T[1] * x + T[5] * y + T[9] * z + T[13]; a[3 * i + 2] = T[2] * x + T[6] * y + T[10] * z + T[14];
      }
      if (tab && settle && mode !== 'line' && mode !== 'tendon') this.outOfBone(a);   // lining / fronds caught by the turning femur: back out
      pos.needsUpdate = true;
      g.computeVertexNormals();
      if (g.boundsTree) g.boundsTree.refit();              // js/tri.js line-of-sight rays use it
      if (mode !== 'tendon' && mode !== 'raw') g.computeBoundingSphere();
      const lig = mesh.material && mesh.material.userData.lig;
      if (lig) { const { c, ax } = mainAxis(g); lig.uLigC.value.copy(c); lig.uLigAx.value.copy(ax); }
    }
  }

  /** Signed distance (m) to the moved bones: tibia, femur (femInv), patella (patInv). Needs the split bone fields. */
  boneDist(x, y, z) {
    const B = this.boneSdf.fields, f = this.femInv.elements, m = this.patInv.elements, Pf = this.atlasSdf && this.atlasSdf.fields.patella;
    let d = Math.min(B.tibia.dist(x, y, z), B.femur.dist(f[0] * x + f[4] * y + f[8] * z + f[12], f[1] * x + f[5] * y + f[9] * z + f[13], f[2] * x + f[6] * y + f[10] * z + f[14]));
    if (Pf) d = Math.min(d, Pf.dist(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]));
    return d;
  }
  /** Moved tissue vertices (flat x,y,z array) that ended inside bone go back out to 0.3 mm outside it (gradient steps). */
  outOfBone(a) {
    const GAP = 0.0003, h = 0.0005;
    for (let i = 0; i < a.length; i += 3) {
      for (let it = 0; it < 3; it++) {
        const x = a[i], y = a[i + 1], z = a[i + 2], d = this.boneDist(x, y, z);
        if (d >= GAP) break;
        let gx = this.boneDist(x + h, y, z) - this.boneDist(x - h, y, z), gy = this.boneDist(x, y + h, z) - this.boneDist(x, y - h, z), gz = this.boneDist(x, y, z + h) - this.boneDist(x, y, z - h);
        const L = Math.hypot(gx, gy, gz);
        if (!(L > 0)) break;
        const k = (GAP - d) / L; a[i] += gx * k; a[i + 1] += gy * k; a[i + 2] += gz * k;
      }
    }
  }

  /**
   * How much each vertex follows the femur (0 … 1), by tissue:
   * - 'raw': from its distances to the two bones (femurW); 'smooth': the same, then evened out over the sheet (80 rounds of
   *   neighbour averaging), so a wide sheet like the synovium bends evenly instead of folding behind the knee;
   * - 'pieces': one weight per separate piece (the fronds move whole); 'line': along the main axis, tibial end 0, femoral
   *   end 1 (cruciates, ligamentum mucosum: straight bands); 'tendon': along the axis, tibial end 0, patella end 1.
   */
  followWeights(g, mode) {
    const a = g.attributes.position.array, N = g.attributes.position.count, w = new Float32Array(N);
    if (mode === 'line' || mode === 'tendon') {
      const { c, ax } = mainAxis(g);
      const t = i => (a[3 * i] - c.x) * ax.x + (a[3 * i + 1] - c.y) * ax.y + (a[3 * i + 2] - c.z) * ax.z;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < N; i++) { lo = Math.min(lo, t(i)); hi = Math.max(hi, t(i)); }
      const pt = k => [c.x + ax.x * k, c.y + ax.y * k, c.z + ax.z * k];
      const near = mode === 'tendon'   // which end moves: the one nearer the femur (or, for the tendon, the patella)
        ? (p => -(this.boneSdf.fields.tibia.dist(...p)))
        : (p => this.femurW(...p));
      const flip = near(pt(lo)) > near(pt(hi));
      for (let i = 0; i < N; i++) { const s = (t(i) - lo) / Math.max(1e-9, hi - lo); w[i] = flip ? 1 - s : s; }
      return w;
    }
    for (let i = 0; i < N; i++) w[i] = this.femurW(a[3 * i], a[3 * i + 1], a[3 * i + 2]);
    if (mode === 'raw' || !g.index) return w;
    const idx = g.index.array, nb = Array.from({ length: N }, () => []);
    for (let t = 0; t < idx.length; t += 3) for (const [i, j] of [[idx[t], idx[t + 1]], [idx[t + 1], idx[t + 2]], [idx[t + 2], idx[t]]]) { nb[i].push(j); nb[j].push(i); }
    if (mode === 'pieces') {                               // connected pieces -> their mean weight
      const comp = new Int32Array(N).fill(-1);
      for (let s = 0, c = 0; s < N; s++) {
        if (comp[s] >= 0) continue;
        const stack = [s], members = []; comp[s] = c;
        while (stack.length) { const i = stack.pop(); members.push(i); for (const j of nb[i]) if (comp[j] < 0) { comp[j] = c; stack.push(j); } }
        const m = members.reduce((x, i) => x + w[i], 0) / members.length;
        for (const i of members) w[i] = m;
        c++;
      }
      return w;
    }
    let cur = w;                                           // 'smooth'
    for (let k = 0; k < 80; k++) {
      const o = new Float32Array(N);
      for (let i = 0; i < N; i++) { const L = nb[i]; let s2 = 0; for (const j of L) s2 += cur[j]; o[i] = L.length ? 0.5 * cur[i] + 0.5 * s2 / L.length : cur[i]; }
      cur = o;
    }
    return cur;
  }

  /** Posed scan point -> where it was as built (for the soft-tissue cavity / fat fields, built as the scan): the weight is
   *  guessed from the point's distance to the tibia and (moved back) to the femur, then that part move is undone. */
  restPoint(x, y, z) {
    if (!this.posed) return [x, y, z];
    const B = this.boneSdf.fields, f = v.set(x, y, z).applyMatrix4(this.femInv);
    const w = femurWeight(B.tibia.dist(x, y, z), B.femur.dist(f.x, f.y, f.z)), n = this.tableInv.length - 1;
    return apply4(this.tableInv[Math.round(w * n)], [x, y, z]);
  }

  /** Target point as built (scan frame, metres) -> where it is now. follows: 'patella', a meniscus key (trace warp),
   *  'femur', or nothing (then: weight by its distances to the bones, so femur spots follow the femur). */
  followPoint(p, follows) {
    if (follows === 'patella') { const m = this.atlasMeshes.patella; return m ? v.fromArray(p).applyMatrix4(m.matrix).toArray() : p; }
    if (follows && follows.endsWith('meniscus')) return this.menWarp[follows] ? this.menWarp[follows].apply(p) : p;
    if (!this.posed) return p;
    return blendPoint(this.femMat.elements, p, follows === 'femur' ? 1 : this.femurW(p[0], p[1], p[2]), this.pivot);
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

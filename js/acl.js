// DISEASE PLAN phase 2: ACL pathology you can see in the scope and probe with the hook (maths: js/aclmath.js).
// This module owns the atlas ACL mesh (parts.atlasMeshes.acl; js/parts.js deform() leaves it to us: parts.aclOwner):
// - intact ACL: the atlas band itself; the hook bends it a little (taut, firm end point);
// - a case (settings.disease.aclId, Disease tab, ACL page): the mesh's geometry is swapped for the torn ACL built by
//   aclmath.buildAcl (stumps, mop ends, wisps on the wall, the PL bundle, the scar on the PCL), same wet ligament material
//   (+ vertex colours: blood on acute torn ends, a pale old remnant).
// Every frame in MR the drawn probe hook (tip + leg) is given to the AclModel: it pushes / pulls the piece it meets. Vertices
// are moved here (CPU, only when something moved), then blended with the femur by their femur weight when box mode puts the
// knee in another position (as js/parts.js deform 'line' did for the ACL). The ACL never stops the scope or the probe
// (it is soft and has no real counterpart on the Sawbones): it only moves.
import * as THREE from 'three';
import { settings, changed as saveSettings } from './settings.js';
import { ACL_CASES, aclCaseById, buildAcl, AclModel, Band, blendPt, outOf, tentShape } from './aclmath.js';
import { mainAxis } from './optics.js';

const URL_ACL = 'models/atlas/acl.json';
const MM = 0.001;
// probe-hand buzz per event: [strength 0..1, ms]
const BUZZ = { hook: [0.35, 30], release: [0.15, 20], slip: [0.7, 60], firm: [0.95, 90], soft: [0.4, 70], lax: [0.5, 130], wall: [0.7, 160] };
const SAY = {
  hook: n => `Hook on the ${n}`,
  release: n => `Let go of the ${n}`,
  slip: n => `Hook slipped off the ${n}`,
  firm: (n, mm) => `TAUT: firm end point at ${mm.toFixed(1)} mm`,
  soft: (n, mm) => `Soft end point at ${mm.toFixed(1)} mm (${n})`,
  lax: (n, mm) => `LAX: the ${n} moves ${mm.toFixed(1)} mm`,
  wall: () => 'The torn end reaches the femoral wall: long enough to repair?',
};

export { ACL_CASES };

export class AclDisease {
  /** @param ctx { parts, probe, probeOK(), toScan() -> Matrix4 room->scan | null, haptic(role, k, ms), changed(), busy() } */
  constructor(ctx) {
    Object.assign(this, ctx);
    this.info = null;          // acl.json
    this.model = null;         // AclModel of the case shown
    this.built = {};           // case id -> buildAcl result (+ BufferGeometry)
    this.want = null;          // case asked for last (settings.disease.aclId changed elsewhere = show that one)
    this.status = '';          // 'loading' | 'error: …' | ''
    this.last = ''; this.lastT = 0;
    this.dirty = true;
    this.poseKey = '';
  }

  get caseDef() { return aclCaseById(settings.disease.aclId); }
  /** Is the probe holding an ACL piece now? */
  holding() { return !!(this.model && this.model.holding()); }

  /** After the atlas is loaded: read acl.json, take over the ACL mesh, show the saved case. */
  async load() {
    const P = this.parts, mesh = P.atlasMeshes && P.atlasMeshes.acl;
    if (!mesh) { this.status = 'error: atlas ACL not loaded'; return false; }
    try {
      const res = await fetch(URL_ACL, { cache: 'no-store' });
      if (!res.ok) throw new Error('acl.json ' + res.status);
      this.info = await res.json();
    } catch (err) { console.warn('acl: not loaded', err); this.status = 'error: ' + err.message; this.changed(); return false; }
    this.band = new Band(this.info.acl);
    this.mesh = mesh;
    const g = this.atlasGeo = mesh.geometry, n = g.attributes.position.count, fol = mesh.userData.follow;
    this.atlasBase = (fol ? fol.base : g.attributes.position.array).slice();   // as built (deform may have moved it already)
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(3 * n).fill(1), 3));   // white (torn cases: blood, scar)
    this.atlasU = new Float32Array(n);                                                        // band t of each vertex
    for (let i = 0; i < n; i++) this.atlasU[i] = this.band.paramOf([this.atlasBase[3 * i], this.atlasBase[3 * i + 1], this.atlasBase[3 * i + 2]]);
    this.atlasFW = fol ? fol.w : P.boneSdf ? P.followWeights(g, 'line') : new Float32Array(n);   // femur weight, as deform 'line'
    mesh.material.vertexColors = true; mesh.material.needsUpdate = true;
    P.aclOwner = this;                                                                        // parts.deform() leaves the ACL to us
    this.dirty = true;
    await this.setCase(settings.disease.aclId, false);
    return true;
  }

  /** Bone distance as built (femur + tibia, scan frame), for stumps pushed into bone. */
  hard = p => {
    const P = this.parts, B = P.boneSdf && P.boneSdf.fields;
    if (B) return Math.min(B.femur.dist(p[0], p[1], p[2]), B.tibia.dist(p[0], p[1], p[2]));
    const S = P.atlasSdf && P.atlasSdf.fields.bones;
    return S ? S.dist(p[0], p[1], p[2]) : 1;
  };

  /** Choose a case (ACL_CASES id): build it once, swap the mesh geometry. */
  async setCase(id, save = true) {
    const c = aclCaseById(id);
    settings.disease.aclId = this.want = c.id;
    if (save) saveSettings();
    this.last = '';
    if (!this.info || !this.mesh) { this.changed(); return false; }
    let b = this.built[c.id];
    if (!b) {
      b = buildAcl(c, this.info, { hard: this.hard });
      if (b.geo) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(b.geo.pos.slice(), 3));
        g.setAttribute('color', new THREE.BufferAttribute(b.geo.col, 3));
        g.setIndex(new THREE.BufferAttribute(b.geo.idx, 1));
        g.computeVertexNormals();
        b.three = g;
      }
      this.built[c.id] = b;
    }
    this.model = new AclModel(c, b);
    this.cur = b;
    const geo = b.three || this.atlasGeo;
    if (this.mesh.geometry !== geo) this.mesh.geometry = geo;
    const lig = this.mesh.material.userData.lig;                       // ligament fibre direction for the shader
    if (lig) { const { c: cc, ax } = mainAxis(geo); lig.uLigC.value.copy(cc); lig.uLigAx.value.copy(ax); }
    this.dirty = true;
    this.apply();
    this.changed();
    return true;
  }

  /** Back to the start of the case. */
  reset() { if (this.model) { this.model.reset(); this.last = ''; this.dirty = true; this.apply(); this.changed(); } }

  /** js/parts.js setPose: the femur moved (box-mode knee position). */
  poseChanged() { this.dirty = true; this.apply(); }

  /** Every frame in MR, after the instruments moved (before the scope picture). */
  update(dt) {
    if (!this.model) return;
    if (settings.disease.aclId !== this.want) this.setCase(settings.disease.aclId, false);   // e.g. Import JSON
    const P = this.parts, M = P.atlasOn() && P.sdf ? this.toScan() : null;
    let g = null;
    if (M && this.probeOK()) {
      const w = this.probe.pointsWorld();
      g = { tip: w.tip.applyMatrix4(M).toArray(), corner: w.corner.applyMatrix4(M).toArray() };
    }
    const before = this.model.sig(), F = this.femur();
    const ev = this.model.update(g, dt, F, this.busy());
    for (const e of ev) {
      const p = this.model.pieces.find(x => x.id === e.piece), name = p ? p.name : 'ACL', k = e.kind === 'end' ? e.end : e.kind;
      if (k !== 'release' || !/slipped|end point|REACH/.test(this.last)) { this.last = SAY[k](name, e.mm || 0); this.lastT = performance.now(); }
      if (settings.disease.buzz && BUZZ[k]) this.haptic('left', ...BUZZ[k]);
    }
    if (ev.length) this.changed();
    if (this.model.sig() !== before) this.dirty = true;
    this.apply();
  }

  /** Femur move of the box-mode knee position (column-major array) or null (as built). */
  femur() { const P = this.parts; return P.posed ? P.femMat.elements : null; }

  /** Write the vertices: the pieces' moves (as built), out of bone, then the knee position. Only when something changed. */
  apply() {
    const F = this.femur(), key = F ? Array.from(F, x => x.toFixed(5)).join(',') : '';
    if (key !== this.poseKey) { this.poseKey = key; this.dirty = true; }
    if (!this.dirty || !this.model || !this.mesh) return;
    this.dirty = false;
    const M = this.model, geo = this.mesh.geometry, pos = geo.attributes.position, a = pos.array;
    if (geo === this.atlasGeo) {                                       // intact: the atlas band, one taut piece
      const p = M.pieces[0], b = this.atlasBase, U = this.atlasU, W = this.atlasFW, D = p.D, moved = len3(D) > 1e-6;
      for (let i = 0; i < U.length; i++) {
        let q = [b[3 * i], b[3 * i + 1], b[3 * i + 2]];
        if (moved) { const k = tentShape(U[i], p.uh); if (k > 0) q = [q[0] + D[0] * k, q[1] + D[1] * k, q[2] + D[2] * k]; }
        q = blendPt(F, q, W[i]);
        a[3 * i] = q[0]; a[3 * i + 1] = q[1]; a[3 * i + 2] = q[2];
      }
    } else {                                                           // a torn case: each vertex moves with its piece
      const g = this.cur.geo, r = g.pos;
      for (let i = 0; i < g.u.length; i++) {
        const pc = M.pieces[g.piece[i]], q0 = [r[3 * i], r[3 * i + 1], r[3 * i + 2]];
        let q = M.movePt(pc, q0, g.u[i]);
        if (pc.kind === 'hinge' && Math.abs(q[0] - q0[0]) + Math.abs(q[1] - q0[1]) + Math.abs(q[2] - q0[2]) > 0.0002) q = outOf(this.hard, q);
        q = blendPt(F, q, g.fw[i]);
        a[3 * i] = q[0]; a[3 * i + 1] = q[1]; a[3 * i + 2] = q[2];
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.boundingSphere.radius += 0.015;                                // a moved stump stays inside the culling sphere
  }

  /** Panel view: { title, text, status, verdict, last, color }. */
  view() {
    const c = this.caseDef, M = this.model, v = { title: c.name, text: c.text, status: '', verdict: '', last: this.last, color: '#9fe0ff' };
    if (this.status.startsWith('error')) { v.status = 'Could not load: ' + this.status.slice(7); v.color = '#ff9b6b'; return v; }
    if (!M) { v.status = 'Loading the ACL…'; return v; }
    if (!this.parts.atlasOn()) { v.status = 'ATLAS view is off (Parts tab): the ACL case is not shown.'; v.color = '#ffc04d'; return v; }
    if (!settings.parts.show.acl) { v.status = 'ACL is hidden (Parts tab).'; v.color = '#ffc04d'; }
    if (!settings.probe.on && !v.status) { v.status = 'Probe is OFF (Probe tab): switch it on to probe the ACL.'; v.color = '#ffc04d'; }
    const s = M.status(), held = M.holding();
    if (s && !v.status) {
      v.status = held ? `HOOKED the ${held.name}: moved ${M.movedMM(held).toFixed(1)} mm` : `${cap(s.p.name)}: moved ${s.mm.toFixed(1)} mm (most ${s.maxMM.toFixed(1)} mm)`;
      v.color = held ? '#3fe07a' : '#9fe0ff';
    }
    v.verdict = this.verdict();
    return v;
  }

  /** Probing result so far (one line). */
  verdict() {
    const M = this.model;
    if (!M) return '';
    const most = Math.max(...M.pieces.map(p => p.maxMM || 0)), wall = M.pieces.find(p => p.wall);
    if (!M.touches) return 'Not probed yet.';
    if (M.taut) return `Probing: TAUT, firm end point (${M.taut.toFixed(1)} mm)`;
    if (M.laxSaid) return `Probing: LAX (moved ${most.toFixed(1)} mm)` + (wall ? (wall.reached ? ' · reaches the wall' : ` · ${wall.wallMM.toFixed(0)} mm from the wall`) : '');
    return `Probing: moved ${most.toFixed(1)} mm so far`;
  }

  /** Lines for the OR monitor (with the contact lines). */
  monitorLines() {
    const c = this.caseDef, M = this.model;
    if (!M) return [];
    const out = settings.disease.showName && c.id !== 'intact' ? [`ACL: ${c.short}`] : [];
    const held = M.holding();
    if (held) out.push(`Hooked ${held.name}: ${M.movedMM(held).toFixed(1)} mm`);
    return out;
  }
}

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const len3 = a => Math.hypot(a[0], a[1], a[2]);

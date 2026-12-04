// DISEASE PLAN phase 1: meniscal tears you can see in the scope and move with the hook probe (maths: js/tearmath.js).
// A case (settings.disease.caseId, Disease tab) swaps the atlas meniscus mesh for a TORN one (models/atlas/tears/<geo>.glb,
// built by tools/parts/tears.mjs: same shape, a thin slit cut in). Same material (wet look, fibres, dents), trace warp and
// box-mode squash (js/parts.js setMeniscusGeometry). Every frame in MR the drawn probe hook (tip + leg) is given to the
// Tear: pressing into a torn piece takes hold of it, the piece follows the hook (press + slide), within the case's limits.
// The vertices of the torn piece are moved here (on the CPU, only the piece's vertices); parts.tearHook gives the distance to
// the torn meniscus as it is NOW (moved pieces included) to the scope stop rule, the contact check and box mode
// (box mode leaves the held piece out, so the drawn probe can carry it).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { settings, changed as saveSettings } from './settings.js';
import { Tear, TEAR_CASES, TEAR_GEOS, caseById, angRel } from './tearmath.js';
import { toPolar } from './menwarp.js';

const DIR = 'models/atlas/tears/';
const DRACO = 'https://cdn.jsdelivr.net/npm/three@0.176.0/examples/jsm/libs/draco/gltf/';
const NAME = { medial_meniscus: 'Medial meniscus', lateral_meniscus: 'Lateral meniscus' };
const MM = 0.001;
// probe-hand buzz per event: [strength 0..1, ms]
const BUZZ = { grab: [0.45, 35], release: [0.2, 20], slip: [0.8, 70], unstable: [0.6, 140], reduced: [0.7, 160] };
const SAY = {
  grab: f => `Hooked: ${f}`,
  release: f => `Let go of the ${f}`,
  slip: f => `Hook slipped off the ${f} (it will not go further)`,
  unstable: f => `UNSTABLE: the ${f} moves more than 3 mm`,
  reduced: f => `REDUCED: the ${f} is back in place`,
};

export { TEAR_CASES };

export class Disease {
  /** @param ctx { parts, probe (js/probe.js), probeOK(), toScan() -> Matrix4 room->scan | null,
   *               hardDist(x,y,z) bone + cartilage (scan frame), haptic(role, k, ms), changed() (panel redraw) } */
  constructor(ctx) {
    Object.assign(this, ctx);
    this.info = null;          // tears.json
    this.geos = {};            // geo id -> BufferGeometry (built frame)
    this.tear = null;          // the Tear of the case shown, or null (normal knee)
    this.key = null;           // its meniscus key
    this.tok = 0;              // newest setCase call (an older one that finishes late does nothing)
    this.status = '';          // 'loading' | 'error: …' | ''
    this.last = '';            // last event, for the panel
    this.lastT = 0;
    this.want = 'none';        // the case asked for last (settings.disease.caseId changed elsewhere = load that one)
    this.rest = null;          // the meniscus vertices before the tear moves them (after trace warp + squash)
    this.restVer = -1;         // parts.menVersion of that copy
    this.dirty = false;        // the piece moved: rewrite its vertices
    this.resetN = 0;           // +1 on every new case / Reset (js/shaver.js starts with whole menisci again)
  }

  /** The case in use (TEAR_CASES entry). */
  get caseDef() { return caseById(settings.disease.caseId); }

  /** Read tears.json once. */
  async loadInfo() {
    if (this.info) return this.info;
    const res = await fetch(DIR + 'tears.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('tears.json ' + res.status);
    this.info = await res.json();
    return this.info;
  }

  /** The torn mesh of a geo id (Draco GLB), cached. */
  async geometry(id) {
    if (this.geos[id]) return this.geos[id];
    const info = await this.loadInfo(), g = info.geos[id];
    if (!g) throw new Error('no tear ' + id);
    const loader = new GLTFLoader(), draco = new DRACOLoader().setDecoderPath(DRACO);
    loader.setDRACOLoader(draco);
    const gltf = await loader.loadAsync(DIR + g.file);
    draco.dispose();
    let geo = null;
    gltf.scene.traverse(o => { if (!geo && o.isMesh) geo = o.geometry; });
    if (!geo) throw new Error('empty ' + g.file);
    geo.computeVertexNormals();
    return (this.geos[id] = geo);
  }

  /** Choose a case (id from TEAR_CASES). Loads its torn mesh, shows it, puts the other meniscus back intact. */
  async setCase(id, save = true) {
    const c = caseById(id), tok = ++this.tok, P = this.parts;
    this.resetN++;
    settings.disease.caseId = this.want = c.id;
    if (save) saveSettings();
    this.last = ''; this.status = '';
    if (!c.geo) { this.clear(); this.changed(); return true; }
    if (!P.atlas) { this.clear(); this.status = 'error: atlas knee not loaded'; this.changed(); return false; }
    this.status = 'loading'; this.changed();
    let geo;
    try { geo = await this.geometry(c.geo); } catch (err) {
      console.warn('disease: tear not loaded', err);
      if (tok === this.tok) { this.clear(); this.status = 'error: ' + err.message; this.changed(); }
      return false;
    }
    if (tok !== this.tok) return false;                     // another case was chosen meanwhile
    this.clear();
    const G = { ...TEAR_GEOS[c.geo], hc: this.info.geos[c.geo].hc }, key = G.key, man = P.atlas.menisci;
    const fr = man[key].frame, other = man[key === 'medial_meniscus' ? 'lateral_meniscus' : 'medial_meniscus'];
    const notch = other ? fr.c.map((x, i) => (x + other.frame.c[i]) / 2) : null;   // between the two menisci
    this.tear = new Tear({ caseDef: c, geo: G, frame: fr, profile: man[key].profile, notch,
      field: b => P.menDistCut(key, b), warp: () => P.menWarp[key] || null });   // phase 3: the shaver's cut taken out
    this.key = key;
    P.setMeniscusGeometry(key, geo);
    this.prepare(geo);
    P.tearHook = { key, dist: (p, box) => this.tear.dist(p, box ? this.tear.holding() : null) };
    this.status = '';
    this.restVer = -1;
    this.apply();
    this.changed();
    return true;
  }

  /** Back to the normal menisci (no tear). */
  clear() {
    const P = this.parts;
    if (this.key) P.setMeniscusGeometry(this.key, null);
    P.tearHook = null;
    this.tear = null; this.key = null; this.rest = null; this.cand = null;
  }

  /** Start the case again (a displaced piece is displaced again). */
  reset() {
    this.resetN++;
    if (!this.tear) return;
    this.tear.reset(); this.last = ''; this.dirty = true;
    this.apply(); this.changed();
  }

  /** Which vertices can move (any weight > 0) and their weights, from the mesh AS BUILT; the triangles whose normals change. */
  prepare(geo) {
    const T = this.tear, nf = T.frags.length, base = geo.userData.base || geo.attributes.position.array, F = T.F;
    const cand = [], wS = [], th = [], r = [];
    for (let i = 0; i < base.length / 3; i++) {
      const b = [base[3 * i], base[3 * i + 1], base[3 * i + 2]], P = T.polar(b);
      let any = false; const w = T.frags.map(f => { const x = T.weightOf(f, P, null); if (x > 0) any = true; return x; });
      if (!any) continue;
      cand.push(i); wS.push(...w);
      const pl = toPolar(F, b); th.push(pl[0]); r.push(pl[1]);
    }
    this.cand = Int32Array.from(cand); this.wS = Float32Array.from(wS); this.th = Float32Array.from(th); this.r = Float32Array.from(r);
    // normals: vertices of triangles touching a moving vertex (V1) get their normals from all triangles touching V1 (T2)
    const idx = geo.index ? geo.index.array : null, nt = idx ? idx.length / 3 : base.length / 9, vi = t => (idx ? idx[t] : t);
    const C = new Uint8Array(base.length / 3), V1 = new Uint8Array(base.length / 3);
    for (const i of cand) C[i] = 1;
    for (let t = 0; t < nt; t++) if (C[vi(3 * t)] || C[vi(3 * t + 1)] || C[vi(3 * t + 2)]) { V1[vi(3 * t)] = V1[vi(3 * t + 1)] = V1[vi(3 * t + 2)] = 1; }
    const T2 = [];
    for (let t = 0; t < nt; t++) if (V1[vi(3 * t)] || V1[vi(3 * t + 1)] || V1[vi(3 * t + 2)]) T2.push(vi(3 * t), vi(3 * t + 1), vi(3 * t + 2));
    this.V1 = Int32Array.from(V1.reduce((a, x, i) => (x && a.push(i), a), []));
    this.inV1 = V1;
    this.T2 = Int32Array.from(T2);
  }

  /** Weight of moving vertex j for fragment k now (a held horizontal leaf lifts as a bump around where it is held). */
  weightAt(j, k) {
    const T = this.tear, f = T.frags[k], w = this.wS[j * T.frags.length + k];
    if (!(w > 0) || !f.local || f.thg === null) return w;
    const e = angRel(this.th[j], f.thg) * this.r[j], s = T.mv.sigma * MM;
    return w * Math.exp(-(e * e) / (2 * s * s));
  }

  /** Is the probe holding a torn piece now? (the meniscus dent waits meanwhile) */
  holding() { return !!(this.tear && this.tear.holding()); }

  /** Every frame in MR, after the instruments moved (before the dent and the scope picture). */
  update(dt) {
    const P = this.parts;
    if (P.atlas && settings.disease.caseId !== this.want) this.setCase(settings.disease.caseId, false);   // e.g. Import JSON
    const T = this.tear;
    if (!T) return;
    const M = P.atlasOn() && P.sdf ? this.toScan() : null;
    let g = null;
    if (M && this.probeOK()) {
      const w = this.probe.pointsWorld();
      g = { tip: w.tip.applyMatrix4(M).toArray(), corner: w.corner.applyMatrix4(M).toArray() };
    }
    const before = this.sig();
    const ev = M ? T.update(g, dt) : (T.on ? T.update(null, dt) : []);
    for (const e of ev) {
      const f = T.frags.find(x => x.id === e.frag), name = f ? f.name : 'torn piece';
      if (e.kind !== 'release' || !this.last.startsWith('Hook slipped')) { this.last = SAY[e.kind](name); this.lastT = performance.now(); }
      if (settings.disease.buzz && BUZZ[e.kind]) this.haptic('left', ...BUZZ[e.kind]);
    }
    if (ev.length) this.changed();
    if (this.sig() !== before) this.dirty = true;
    this.apply();
  }

  /** A short fingerprint of the pieces' moves (to know when to rewrite the vertices). */
  sig() {
    const T = this.tear;
    return T ? T.frags.map(f => `${f.D.map(x => x.toFixed(6))}|${f.ang.toFixed(5)}|${f.k.map(x => x.toFixed(4))}|${f.thg}`).join(';') : '';
  }

  /** Move the torn piece's vertices to where the piece is now (from the rest copy), push them out of bone, fix normals. */
  apply() {
    const T = this.tear, P = this.parts, mesh = T && P.atlasMeshes[this.key];
    if (!mesh || !this.cand) return;
    const geo = mesh.geometry, pos = geo.attributes.position, a = pos.array;
    if (P.menVersion !== this.restVer || !this.rest || this.rest.length !== a.length) {   // trace warp / squash rewrote it
      this.rest = a.slice(); this.restVer = P.menVersion; this.dirty = true;
      geo.computeBoundingSphere(); geo.boundingSphere.radius += 0.015;   // a moved piece stays inside the culling sphere
    }
    if (!this.dirty) return;
    this.dirty = false;
    const R = this.rest, nf = T.frags.length, w = new Array(nf), moved = T.moved(), hard = P.sdf ? this.hardDist : null;
    for (let j = 0; j < this.cand.length; j++) {
      const i3 = 3 * this.cand[j], q = [R[i3], R[i3 + 1], R[i3 + 2]];
      let p = q;
      if (moved) {
        for (let k = 0; k < nf; k++) w[k] = this.weightAt(j, k);
        p = T.movePoint(q, w);
        if (hard && Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 0.0002) p = outOfBone(hard, p);
      }
      a[i3] = p[0]; a[i3 + 1] = p[1]; a[i3 + 2] = p[2];
    }
    pos.needsUpdate = true;
    this.normals(geo);
  }

  /** Vertex normals of the moving region only (V1 from the triangles T2: the rest of the mesh is unchanged). */
  normals(geo) {
    const a = geo.attributes.position.array, nA = geo.attributes.normal, n = nA.array, V = this.V1, T = this.T2;
    for (let j = 0; j < V.length; j++) { const i3 = 3 * V[j]; n[i3] = n[i3 + 1] = n[i3 + 2] = 0; }
    const M = this.inV1;   // 1 = vertex of V1
    for (let t = 0; t < T.length; t += 3) {
      const i = 3 * T[t], j = 3 * T[t + 1], k = 3 * T[t + 2];
      const ux = a[j] - a[i], uy = a[j + 1] - a[i + 1], uz = a[j + 2] - a[i + 2], vx = a[k] - a[i], vy = a[k + 1] - a[i + 1], vz = a[k + 2] - a[i + 2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      for (const v of [T[t], T[t + 1], T[t + 2]]) if (M[v]) { n[3 * v] += cx; n[3 * v + 1] += cy; n[3 * v + 2] += cz; }
    }
    for (let j = 0; j < V.length; j++) {
      const i3 = 3 * V[j], L = Math.hypot(n[i3], n[i3 + 1], n[i3 + 2]) || 1;
      n[i3] /= L; n[i3 + 1] /= L; n[i3 + 2] /= L;
    }
    nA.needsUpdate = true;
  }

  /** Panel view: { title, text, status, verdict, last }. */
  view() {
    const c = this.caseDef, T = this.tear;
    const v = { title: c.name, text: c.text, status: '', verdict: '', last: this.last, color: '#9fe0ff' };
    if (this.status === 'loading') { v.status = 'Loading the torn meniscus…'; return v; }
    if (this.status.startsWith('error')) { v.status = 'Could not load: ' + this.status.slice(7); v.color = '#ff9b6b'; return v; }
    if (!c.geo) { v.status = 'No tear: both menisci intact.'; return v; }
    if (!this.parts.atlasOn()) { v.status = 'ATLAS view is off (Parts tab): the tear is not shown.'; v.color = '#ffc04d'; return v; }
    if (!settings.probe.on) { v.status = 'Probe is OFF (Probe tab): switch it on to move the tear.'; v.color = '#ffc04d'; }
    const s = T && T.status(), held = T && T.holding();
    if (s && !v.status) {
      v.status = held ? `HOLDING the ${held.name}: moved ${s.mm.toFixed(1)} mm` : `${cap(s.f.name)}: moved ${s.mm.toFixed(1)} mm (most ${s.maxMM.toFixed(1)} mm)`;
      v.color = held ? '#3fe07a' : '#9fe0ff';
    }
    if (T) {
      const maxMM = Math.max(...T.frags.map(f => f.maxMM));
      v.verdict = !T.grabs && !c.start ? 'Not probed yet.' : !T.mv.judge ? `Most moved: ${maxMM.toFixed(1)} mm`
        : maxMM >= 3 ? `Probing: UNSTABLE (moved ${maxMM.toFixed(1)} mm, > 3 mm)` : `Probing: stable so far (most ${maxMM.toFixed(1)} mm, < 3 mm)`;
    }
    return v;
  }

  /** Lines for the OR monitor (with the contact lines). */
  monitorLines() {
    const T = this.tear, c = this.caseDef;
    if (!c.geo) return [];
    const out = settings.disease.showName ? [c.short] : [];
    const s = T && T.status(), held = T && T.holding();
    if (s && (held || s.mm >= 0.5)) out.push(`${held ? 'Hooked ' : ''}${s.f.name}: ${s.mm.toFixed(1)} mm`);
    return out;
  }
}

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** A moved vertex that ended inside bone / cartilage goes back out along the surface normal (0.3 mm clear). */
function outOfBone(hard, p) {
  for (let it = 0; it < 4; it++) {
    const d = hard(p[0], p[1], p[2]);
    if (!(d < 0.0003)) return p;
    const h = 0.0004, g = [hard(p[0] + h, p[1], p[2]) - hard(p[0] - h, p[1], p[2]), hard(p[0], p[1] + h, p[2]) - hard(p[0], p[1] - h, p[2]),
      hard(p[0], p[1], p[2] + h) - hard(p[0], p[1], p[2] - h)], L = Math.hypot(g[0], g[1], g[2]);
    if (!(L > 0)) return p;
    const k = (0.00035 - d) / L;                  // step along the unit normal g / L
    p = [p[0] + g[0] * k, p[1] + g[1] * k, p[2] + g[2] * k];
  }
  return p;
}

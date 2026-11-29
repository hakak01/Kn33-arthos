// Phase 2: meniscus trace mode (panel tab "Menisci").
// The atlas menisci were fitted offline to the scanned silicone menisci (tools/parts/atlas.mjs). Here you trace the
// real rims with the scope tip: pick a rim, HOLD the right trigger and slide the tip slowly along it, let go.
// Points (every 1 mm) are kept in the scan frame (so they survive a new registration) in settings.meniscus.
// Letting go fits the meniscus: its atlas profile (manifest) is stretched onto the traced rims (js/menwarp.js);
// angles you did not trace fade back to the offline fit. The stop rule follows the new shape (js/parts.js menDist).
import * as THREE from 'three';
import { settings, changed } from './settings.js';
import { toPolar, profileOfRims, profileOfSurface, makeWarp } from './menwarp.js';

export const RIMS = [
  { id: 'mi', men: 'medial_meniscus', name: 'Medial inner rim', color: 0x33ccff },
  { id: 'mo', men: 'medial_meniscus', name: 'Medial outer rim', color: 0x3366ff },
  { id: 'li', men: 'lateral_meniscus', name: 'Lateral inner rim', color: 0xffcc33 },
  { id: 'lo', men: 'lateral_meniscus', name: 'Lateral outer rim', color: 0xff8833 },
];
const STEP_M = 0.001, MAX_PTS = 600, MAX_SHIFT_M = 0.008, STRAY_M = 0.01;   // a point per mm; ≤ 600 per rim; changes ≤ 8 mm

export class MeniscusTrace {
  /** ctx: { parts (js/parts.js), tipScan() -> [x,y,z] real rod tip in the scan frame or null, haptic(k, ms) } */
  constructor(ctx) {
    this.ctx = ctx;
    this.cur = 'mi';          // rim being traced
    this.recording = false;
    this.fitText = {};        // meniscus key -> result line
    this.src = {};            // meniscus key -> profile of the atlas meniscus as built (from the loaded mesh)
    // traced points, drawn on the knee in the room view (not in the scope)
    this.dots = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 4, sizeAttenuation: false, vertexColors: true, depthTest: false }));
    this.dots.renderOrder = 8;
    this.dots.frustumCulled = false;
    this.dots.matrixAutoUpdate = false;
  }

  /** Add the dots to the parts group (scan frame) once the parts are loaded. */
  attach() { if (!this.dots.parent) this.ctx.parts.group.add(this.dots); this.refit(); }

  pts(id) { return settings.meniscus[id]; }
  count(id) { return this.pts(id).length / 3; }
  rim(id = this.cur) { return RIMS.find(r => r.id === id); }
  ready() { const p = this.ctx.parts; return !!(p.atlas && p.atlas.menisci); }

  /** Every frame: held = right trigger held on the Menisci tab. Records while held; fits on let-go. */
  update(held) {
    const tip = held && this.ready() ? this.ctx.tipScan() : null;
    if (held && tip && !this.recording) { this.recording = true; this.ctx.haptic(0.3, 30); }
    if (this.recording && tip) {
      const a = this.pts(this.cur), n = a.length;
      if (n < 3 * MAX_PTS && (!n || Math.hypot(tip[0] - a[n - 3], tip[1] - a[n - 2], tip[2] - a[n - 1]) >= STEP_M)) {
        a.push(...tip.map(x => +x.toFixed(5)));
        this.drawDots();
      }
    }
    if (!held && this.recording) {                 // let go: fit and save
      this.recording = false;
      settings.meniscus.date = new Date().toISOString().slice(0, 10);
      this.refit();
      this.ctx.haptic(0.6, 60);
      changed();
    }
  }

  /** A button: next rim. */
  next() { const i = RIMS.findIndex(r => r.id === this.cur); this.cur = RIMS[(i + 1) % RIMS.length].id; }
  select(id) { this.cur = id; }
  clear(id = this.cur) { settings.meniscus[id] = []; this.refit(); changed(); }
  clearAll() { for (const r of RIMS) settings.meniscus[r.id] = []; this.refit(); changed(); }
  toggleUse() { settings.meniscus.use = !settings.meniscus.use; this.refit(); changed(); }

  /** Re-shape both atlas menisci from the saved trace points (or back to the offline fit). */
  refit() {
    const parts = this.ctx.parts;
    this.drawDots();
    if (!this.ready()) return;
    for (const key of ['medial_meniscus', 'lateral_meniscus']) {
      const info = parts.atlas.menisci[key], [ri, ro] = RIMS.filter(r => r.men === key);
      const n = this.count(ri.id) + this.count(ro.id);
      if (!info || !info.frame || !settings.meniscus.use || !n) { parts.setMeniscusWarp(key, null); this.fitText[key] = n ? 'trace OFF' : 'not traced'; continue; }
      if (!this.src[key]) this.src[key] = this.profileOf(key, info.frame);
      // stray points (e.g. the trigger pressed before the tip reached the rim) are left out: > 10 mm from the meniscus as built
      let stray = 0;
      const F = info.frame, polar = id => {
        const a = this.pts(id), o = [];
        for (let i = 0; i < a.length; i += 3) {
          const p = [a[i], a[i + 1], a[i + 2]];
          if (Math.abs(parts.menDistBuilt(key, p)) > STRAY_M) { stray++; continue; }
          o.push(toPolar(F, p));
        }
        return o;
      };
      const before = this.meanGap([ri.id, ro.id]);
      const w = makeWarp(F, this.src[key], profileOfRims(polar(ri.id), polar(ro.id)), { maxShiftM: MAX_SHIFT_M });
      parts.setMeniscusWarp(key, w);
      const after = this.meanGap([ri.id, ro.id]);
      this.fitText[key] = `${n} points: rims moved ≤ ${w.info.maxRimShiftMM.toFixed(1)} mm, top ≤ ${w.info.maxLiftMM.toFixed(1)} mm; ` +
        `trace to meniscus ${before.toFixed(1)} → ${after.toFixed(1)} mm${stray ? ` (${stray} stray points left out)` : ''}`;
    }
  }

  /** Profile (rims + heights per 10°) of an atlas meniscus as built: its loaded vertices, top = normal up. */
  profileOf(key, F) {
    const base = this.ctx.parts.menBase[key], all = [], top = [];
    const n = this.ctx.parts.atlasMeshes[key].geometry.attributes.normal;   // normals of the as-built shape (before any warp)
    for (let i = 0; i < base.length; i += 3) {
      const q = toPolar(F, [base[i], base[i + 1], base[i + 2]]);
      all.push(q);
      if (n.getX(i / 3) * F.u[0] + n.getY(i / 3) * F.u[1] + n.getZ(i / 3) * F.u[2] > 0.4) top.push(q);
    }
    return profileOfSurface(all, top);
  }

  /** Mean distance (mm) of the traced points of these rims to the meniscus surface (unsigned). */
  meanGap(ids) {
    let s = 0, n = 0;
    for (const id of ids) { const a = this.pts(id); for (let i = 0; i < a.length; i += 3) { s += Math.abs(this.ctx.parts.menDist(a[i], a[i + 1], a[i + 2])); n++; } }
    return n ? (s / n) * 1000 : 0;
  }

  drawDots() {
    const pos = [], col = [], c = new THREE.Color();
    for (const r of RIMS) {
      c.setHex(r.color);
      const a = this.pts(r.id);
      for (let i = 0; i < a.length; i += 3) { pos.push(a[i], a[i + 1], a[i + 2]); col.push(c.r, c.g, c.b); }
    }
    const g = this.dots.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  }

  /** Texts for the panel. */
  view() {
    const tip = this.ctx.tipScan(), r = this.rim();
    const gap = tip && this.ready() ? this.ctx.parts.menDist(...tip) * 1000 : null;
    return {
      live: !this.ready() ? 'No atlas menisci loaded (models/atlas).' : !tip ? 'Register the knee first (tip not on the knee).'
        : this.recording ? `RECORDING ${r.name}: ${this.count(r.id)} points` : `Tip to meniscus: ${gap.toFixed(1)} mm · now: ${r.name}`,
      liveColor: this.recording ? '#ff7a7a' : '#7fd0ef',
      result: ['medial_meniscus', 'lateral_meniscus'].map(k => `${k.startsWith('medial') ? 'Medial' : 'Lateral'}: ${this.fitText[k] || '—'}`).join('\n'),
    };
  }
}

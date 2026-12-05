// Probe phase 4: the instruments against the hard parts of the ATLAS knee: touches, haptic pulses, cartilage-scuff count.
// Each frame (MR): the drawn probe (tip, hook leg, shaft) and the last 20 mm of the scope sheath are checked against the
// joint SDF (bone + cartilage, patella, both menisci; js/sdf.js) in the knee scan frame (maths: js/contactmath.js).
// Tissue at a contact: meniscus if its field is nearer than the bone's; else cartilage if an atlas cartilage surface is
// as near as the hard surface (js/parts.js cartilageDist, BVH), else bone.
// Feedback: a pulse on the probe hand for each new touch (bone firm, cartilage light, meniscus lightest); a strong pulse
// + "CARTILAGE SCUFF" on the OR monitor for a scuff (probe shaft on cartilage, tip dragged fast over cartilage, scope
// sheath on cartilage). Counts stay until "Reset counts" (Probe tab -> "Contact + scuffs…"); the tour saves its scuffs.
// The drawn probe is NOT moved: it must stay on the real probe (the real Sawbones stops the real one).
import * as THREE from 'three';
import { settings } from './settings.js';
import { gradient } from './sdf.js';
import { CONTACT, PARTS, probeGaps, shaverGaps, segmentGap, slideSpeed, ContactTracker, pulseFor } from './contactmath.js';
import { SHAVER } from './shavermath.js';

export const TOUCH_STEPS = [0.5, 1, 1.5, 2];   // "Touch distance" button (mm)
const FLASH_S = 1.5;                           // "CARTILAGE SCUFF" stays this long on the monitor
const WHY = { shaft: 'probe shaft on cartilage', drag: 'probe dragged fast over cartilage', scope: 'scope sheath on cartilage' };
const _a = new THREE.Vector3(), _b = new THREE.Vector3();

export class Contact {
  /**
   * @param ctx { parts, hardDist(x,y,z) (bone + cartilage + patella, scan frame), toScan() -> Matrix4 room->scan | null,
   *   probe (js/probe.js), probeOK() (seen, not frozen, ON), rod (js/rod.js), scopeOK(), haptic(role 'left'|'right', k, ms) }
   */
  constructor(ctx) {
    Object.assign(this, ctx);
    this.probeT = new ContactTracker();
    this.scopeT = new ContactTracker({ scope: true });
    this.live = null;        // probe parts this frame: { tip, hook, shaft: { gapMM, tissue, slideMMs } } or null
    this.scopeLive = null;   // scope sheath: { gapMM, tissue } or null
    this.flash = ''; this.flashT = 0; this.lastScuff = '';
    this.prevTip = null;
  }

  reset() { this.probeT.reset(); this.scopeT.reset(); this.flash = ''; this.flashT = 0; this.lastScuff = ''; }

  /** Why contact cannot be checked now ('' = it can). */
  notReady() {
    if (!this.parts.atlasOn() || !this.parts.sdf) return 'Needs the ATLAS view (Parts tab: Scope view ATLAS).';
    if (!this.toScan()) return 'Register the knee first (tab Register).';
    return '';
  }

  /** Signed distance (m) to anything hard: bone, cartilage, patella, menisci. Scan frame. */
  dist = (x, y, z) => Math.min(this.hardDist(x, y, z), this.parts.menDist(x, y, z));

  /** Tissue nearest to scan point p: 'meniscus' | 'cartilage' | 'bone'. */
  tissue(p) {
    const h = this.hardDist(p[0], p[1], p[2]), m = this.parts.menDist(p[0], p[1], p[2]);
    if (m < h) return 'meniscus';
    return this.parts.cartilageDist(p) <= Math.abs(h) + 0.0005 ? 'cartilage' : 'bone';
  }

  /** Total cartilage scuffs (probe + scope). */
  total() { return this.probeT.scuffN + this.scopeT.scuffN; }

  /** Every frame in MR (after the instruments moved). dt = seconds. */
  update(dt) {
    const s = settings.contact, touch = s.touchMM, endMM = touch + CONTACT.rearmMM;
    if ((this.flashT -= dt) <= 0) { this.flashT = 0; this.flash = ''; }
    const M = s.on && !this.notReady() ? this.toScan() : null;
    const near = endMM / 1000 + 0.0005;   // never skip a point this near when walking along a segment
    const parts = (r, gapOnly) => {       // gaps -> { gapMM, tissue } (tissue only near enough to matter)
      const c = {};
      for (const k of Object.keys(r)) { const gapMM = r[k].gapM * 1000; c[k] = { gapMM, tissue: gapMM < endMM && !gapOnly ? this.tissue(r[k].p) : '' }; }
      return c;
    };
    // ---- probe ----
    this.live = null;
    if (M && this.probeOK()) {
      const g = {};
      let c;
      if (this.probe.tool === 'shaver') {   // disease phase 3: the shaver (a thick tube, no hook)
        const s = this.probe.shaverWorld();
        g.tip = s.dome.applyMatrix4(M).toArray(); g.base = s.base.applyMatrix4(M).toArray(); g.d = s.d.transformDirection(M).toArray();
        c = parts(shaverGaps(this.dist, { dome: g.tip, d: g.d, base: g.base }, SHAVER.R, near));
      } else {
        const w = this.probe.pointsWorld();
        for (const k of ['tip', 'corner', 'base']) g[k] = w[k].applyMatrix4(M).toArray();
        c = parts(probeGaps(this.dist, g, near));
      }
      if (this.prevTip && this.prevNear && dt > 0 && c.tip.gapMM < endMM) {   // tip speed along the surface (fast drag)
        const v = g.tip.map((x, i) => (x - this.prevTip[i]) / dt);
        c.tip.slideMMs = slideSpeed(v, gradient(this.dist, g.tip, 0.0005)) * 1000;
      }
      this.prevTip = g.tip; this.prevNear = c.tip.gapMM < endMM;   // the frame the tip arrives has no slide speed
      this.live = c;
      this.fire(this.probeT.update(c, dt, touch), 'left');
    } else { this.prevTip = null; this.probeT.update({}, dt, touch); }
    // ---- scope sheath (last 20 mm) ----
    this.scopeLive = null;
    if (M && s.scope && this.scopeOK()) {
      const t = this.rod.tipWorld(_a).applyMatrix4(M), d = this.rod.dirWorld(_b).transformDirection(M);
      const a = t.toArray(), b = a.map((x, i) => x - d.getComponent(i) * CONTACT.scopeLenM);
      const c = parts({ tip: segmentGap(this.dist, a, b, CONTACT.scopeR, near) });
      this.scopeLive = c.tip;
      this.fire(this.scopeT.update(c, dt, touch).filter(e => e.kind === 'scuff'), 'right');   // scope touches: the stop rule buzzes already
    } else this.scopeT.update({}, dt, touch);
  }

  /** Buzz + monitor flash for new events. */
  fire(events, role) {
    for (const e of events) {
      if (settings.contact.buzz) this.haptic(role, ...pulseFor(e));
      if (e.kind === 'scuff') { this.flash = 'CARTILAGE SCUFF'; this.flashT = FLASH_S; this.lastScuff = WHY[e.why]; }
    }
  }

  // ---------- text ----------
  /** One part's live state, e.g. "cartilage +0.4 mm" / "free 6 mm" / "—". */
  partText(x) {
    if (!x) return '—';
    const mm = x.gapMM, on = mm < settings.contact.touchMM;
    if (mm >= 10) return 'free (more than 10 mm)';
    return `${on ? `ON ${x.tissue}` : x.tissue ? `near ${x.tissue}` : 'free'} ${mm >= 0 ? '+' : '−'}${Math.abs(mm).toFixed(1)} mm`;
  }

  /** Panel lines (Probe tab -> "Contact + scuffs…"). */
  view() {
    const s = settings.contact, P = this.probeT, T = P.touches, nr = this.notReady();
    const L = this.live;
    return {
      status: !s.on ? 'Contact check is OFF.' : nr || (L ? '' : 'Probe not seen (or frozen / OFF).'),
      lines: PARTS.map(k => `${{ tip: 'Tip', hook: 'Hook side', shaft: 'Shaft' }[k]}: ${this.partText(L && L[k])}`)
        .concat(`Scope sheath: ${s.scope ? this.partText(this.scopeLive) : 'not counted'}`),
      touches: `Touches: tip on cartilage ${T.tip.cartilage} · bone ${T.tip.bone} · meniscus ${T.tip.meniscus}; hook ${P.touchN('hook')} · shaft ${P.touchN('shaft')}`,
      scuffs: `Cartilage scuffs: ${this.total()} (shaft ${P.scuffs.shaft} · fast drag ${P.scuffs.drag} · scope ${this.scopeT.scuffs.scope})`,
      last: this.lastScuff ? `Last scuff: ${this.lastScuff}` : '',
    };
  }

  /** Lines for the OR monitor (top right, under the tip distance) + the flash (warnings corner). */
  monitorLines() {
    if (!settings.contact.on || this.notReady()) return [];
    const L = this.live, on = L && PARTS.find(k => L[k].gapMM < settings.contact.touchMM);
    return [...(on ? [`Probe ${on === 'tip' ? '' : on + ' '}on ${L[on].tissue}`] : []), `Scuffs ${this.total()}`];
  }
}

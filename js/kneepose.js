// Box mode step 3: knee positions (SPEC.md "Positions"). 90° flexion (as scanned), full extension, valgus at 20–30°
// flexion (medial opens), figure-of-4 (90° + varus, lateral opens). Where the knee lies in the box is js/boxmode.js kneeT():
// v25.0 extension / valgus on their back on TOP + TOP-AM, figure-of-4 on its lateral side on LOW + AL (if those holes are
// calibrated; else the front holes, figure-of-4 turned so its AM portal goes toward TOP: `turn` below, boxmath turnPlacement). Switched on the "Knee position" page or
// with the LEFT thumbstick press; each change is animated over ~1 s. The tibia stays; the femur and patella move
// (maths: js/posemath.js; drawing, stop rule, soft tissue: js/parts.js setPose). Only in box mode with the atlas view.
import * as S from './settings.js';
import { buildPoseModel, solvePose, poseParams, lerpParams, POSE_IDS, POSE_NAMES, ANIM_S } from './posemath.js';
import { tibiaFrame } from './boxmath.js';

const same = (a, b) => !!a && !!b && Math.abs(a.flex - b.flex) < 1e-6 && Math.abs(a.open - b.open) < 1e-6 && Math.abs(a.turn - b.turn) < 1e-6;

export class KneePose {
  constructor(parts) {
    this.parts = parts;
    this.model = null; this.err = '';
    this.cur = null;          // parameters now { flex, open, turn }
    this.anim = null;         // { from, to, t0 } while moving
    this.res = null;          // last solvePose result (null = as scanned)
    this.phi = null;          // patella turn of the last frame (keeps the same tendon solution)
    this.turn = 0;            // figure-of-4 turn of the whole knee in the box, 0..1
    this.t = 0;
  }

  get cfg() { return S.settings.box.pose; }
  /** Knee positions work: box mode on, atlas view, split bone fields loaded. */
  canPose() { const P = this.parts; return !!(S.settings.box.on && P.atlasOn() && P.boneSdf); }
  moving() { return !!this.anim; }

  /** The knee model (flexion axis, contact samples, patella tendon), built once from the atlas. */
  build() {
    if (this.model || this.err) return this.model;
    const P = this.parts, A = P.atlasMeshes, men = P.atlas && P.atlas.menisci, B = P.boneSdf && P.boneSdf.fields;
    if (!men || !A.femur || !A.femoral_cartilage || !A.tibia || !B) { this.err = 'atlas parts missing'; return null; }
    const tib = tibiaFrame(men.medial_meniscus.frame, men.lateral_meniscus.frame);
    const pos = k => (A[k] ? A[k].geometry.attributes.position.array : new Float32Array(0));
    const slider = P.patSlider().elements;   // the patella as placed by its sliders
    const placed = k => { const a = pos(k), o = new Float32Array(a.length);
      for (let i = 0; i < a.length; i += 3) { const x = a[i], y = a[i + 1], z = a[i + 2], m = slider;
        o[i] = m[0] * x + m[4] * y + m[8] * z + m[12]; o[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; o[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]; }
      return o; };
    const patCart = placed('patellar_cartilage'), pat = placed('patella'), patV = new Float32Array(pat.length + patCart.length);
    patV.set(pat); patV.set(patCart, pat.length);
    const level = this.cfg.level !== false;   // v24.0: both condyles sit on the tibia (lateral not lifted as in the scan)
    const m = buildPoseModel({ tib, cartV: pos('femoral_cartilage'), cartN: A.femoral_cartilage.geometry.attributes.normal.array,
      femV: pos('femur'), tibV: pos('tibia'), patV, patCartV: patCart, level,
      tibDist: level ? (x, y, z) => B.tibia.dist(x, y, z) : (x, y, z) => Math.min(B.tibia.dist(x, y, z), P.menDist(x, y, z)),
      femDist: (x, y, z) => B.femur.dist(x, y, z) });
    if (m.error) { this.err = m.error; console.warn('knee positions:', m.error); return null; }
    this.model = m;
    return m;
  }

  /** v24.0: condyles LEVEL (both sit on the tibia) or AS SCANNED (lateral lifted 5–7 mm). The knee model is rebuilt. */
  setLevel(on) { this.cfg.level = !!on; this.model = null; this.err = ''; this.cur = null; this.anim = null; S.changed(); }
  get level() { return this.cfg.level !== false; }

  /** Choose a position by id (POSE_IDS); saved. */
  set(id) { if (POSE_IDS.includes(id)) { this.cfg.id = id; S.changed(); } }
  /** Next position (left thumbstick press). */
  next() { this.set(POSE_IDS[(POSE_IDS.indexOf(this.cfg.id) + 1) % POSE_IDS.length]); }

  /** Every frame in MR (seconds), before the box knee placement. */
  update(t) {
    this.t = t;
    if (!this.canPose()) {                                 // Sawbones mode (or no atlas): the knee as scanned
      if (this.parts.posed || this.turn || this.cur) { this.parts.setPose(null); this.turn = 0; this.cur = null; this.anim = null; this.res = null; this.phi = null; }
      return;
    }
    const m = this.build();
    if (!m) return;
    const target = poseParams(this.cfg.id, this.cfg, m.restFlex);
    if (!this.cur) { this.cur = target; this.solve(target, false); return; }   // first frame: straight to the saved position
    if (!same(this.cur, target) && !(this.anim && same(this.anim.to, target))) this.anim = { from: { ...this.cur }, to: target, t0: t };
    if (!this.anim) return;
    const k = (t - this.anim.t0) / ANIM_S;
    if (k >= 1) { this.anim = null; this.cur = target; this.solve(target, false); }
    else { this.cur = lerpParams(this.anim.from, this.anim.to, k); this.solve(this.cur, true); }
  }

  solve(prm, fast) {
    const m = this.model;
    this.turn = prm.turn;
    if (!m.level && Math.abs(prm.flex - m.restFlex) < 1e-6 && Math.abs(prm.open) < 1e-6) {   // as scanned: no maths, exact
      this.res = null; this.phi = 0; this.parts.setPose(null); return;
    }
    const r = solvePose(m, prm, { fast, prevPhi: this.phi });
    this.phi = r.phi === undefined ? null : r.phi;
    this.res = r;
    this.parts.setPose(r.F, r.P, m.axis.p, !fast);   // push tissue out of bone only when the knee has arrived
  }

  /** Text for the panel: position, flexion, compartment gaps. */
  text() {
    if (!S.settings.box.on) return 'Knee positions work in box mode only.';
    if (!this.parts.atlasOn()) return 'Knee positions need the ATLAS view (Parts tab).';
    if (!this.parts.boneSdf) return 'Knee positions: models/atlas/bone_sdf.bin not loaded (run tools/parts/bonesdf.mjs).';
    if (this.err) return 'Knee positions not available: ' + this.err;
    const m = this.model;
    if (!m) return 'Knee positions: waiting for the atlas…';
    const r = this.res, flex = r ? r.flexDeg : m.restFlex, open = r ? r.openMM : 0;
    return `${POSE_NAMES[this.cfg.id]}${this.anim ? ' (moving…)' : ''}: flexion ${flex.toFixed(0)}°` +
      (Math.abs(open) > 0.3 ? ` · ${open > 0 ? 'medial' : 'lateral'} side open ${Math.abs(open).toFixed(1)} mm` : ' · both sides in contact') +
      (r && m.level ? ` · gaps med ${r.gapMM.med.toFixed(1)} / lat ${r.gapMM.lat.toFixed(1)} mm` : '');   // where it lies: box.placeText()
  }
}

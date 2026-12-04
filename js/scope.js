// Step 4: the arthroscope view on a virtual OR monitor.
// - A virtual camera sits at the rod tip and looks along the rod, tilted by the lens angle (30°).
// - Right thumbstick X turns the lens around the rod (the light post). By default the lens looks AWAY from the
//   light post (post up = looking down); scopes differ (e.g. "reverse light post" models), so it is a setting.
// - The image "up" stays with the controller (like the camera head), so turning the post sweeps the view.
// - The scope sees ONLY objects on SCOPE_LAYER: a solid copy of the knee scan (smooth normals, a little shine)
//   and its own light, a spot light from the tip. The room lights, rod, panel and monitor are not seen.
// - Phase 1 stop rule (updateTip, js/sdf.js): the lens never enters bone. Inside or closer than 0.5 mm to bone
//   (femur, tibia, patella) or a meniscus, the camera is pulled back along the shaft to 0.5 mm outside, smoothed.
//   The view stays inside the joint (envelope: within envelopeMM of bone, soft push back). Soft parts (ACL, PCL,
//   capsule, fat pad…) do not stop it: they have no real counterpart; Phase 3 bends them away (js/soft.js).
//   The drawn rod in the room still follows the real rod.
// - The picture is rendered to a texture, then shown on the monitor with a fisheye lens mapping (distortion setting:
//   none -> equidistant -> strong barrel), a round black mask, lens vignetting and a small notch at the light post side.
// - Phase 4 optics (js/optics.js): the only light is the spot at the lens, inverse-square fall-off (1 at 20 mm);
//   auto-exposure (the picture is measured on the GPU, the light is turned up/down to keep it equally bright);
//   saline haze by depth, floating particles, small rising bubbles; wet tissue looks; slight colour fringe at the
//   edge and light sensor noise (more when the exposure gain is high). Scope picture 1024/768/512 px.
// - Phase 5 camera colour (settings.look, js/look.js): white balance (warm/cool, green/pink), saturation, contrast,
//   vignette strength, on the monitor picture. The tuned tissue colours/shine are applied by js/parts.js setLook().
// - Phase 6 speed (js/perf.js): the picture size / smoothing / rate can be lowered by "Auto speed" (this.speed.caps());
//   prewarm() compiles the scope shaders before MR (no stall on the first scope frame). The tour (js/tour.js) reads
//   tipScan (real tip, scan frame) and hardTipMM (real tip to bone/cartilage) and puts its lines on the monitor.
// - Probe phase 5: the probe hook has a metal copy on SCOPE_LAYER (js/probe.js), so it shows in the picture at true
//   scale; it pushes soft tissue aside (probeScan -> js/soft.js); the menisci dent / lift under it (js/dent.js).
// Code in metres; the user sees mm and degrees.
import * as THREE from 'three';
import { settings } from './settings.js';
import { pullBack, gradient } from './sdf.js';
import { OPT_U, Saline, Meter, distortK, scopeLook, applyLook } from './optics.js';
import { camGains } from './look.js';

export const SCOPE_LAYER = 4;          // three.js uses layers 1 and 2 for the two eyes in XR
const POST_SPEED_DPS = 120;            // light post turn speed at full thumbstick (degrees per second)
const DEADZONE = 0.15;                 // thumbstick dead zone
const NEAR_M = 0.0005, FAR_M = 0.15;   // camera sees from 0.5 mm to 150 mm
const LIGHT_RANGE_M = 0.15;            // the tip light is cut off after 150 mm (inverse-square fall-off: js/optics.js)
const LIGHT_BASE = 0.6;                // spot light intensity at gain 1 (a white surface 10 mm away ≈ fully lit)
const AE_TARGET = 0.16;                // auto-exposure: centre-weighted mean (linear) at Light 100 %
const AE_MIN = 0.01, AE_MAX = 30;      // exposure gain limits
const TAU_AE = 0.25;                   // auto-exposure speed (s)
const BASE_W = 0.6;                    // monitor geometry is built 600 mm wide, then scaled
const ASPECT = 16 / 9;
const D2R = THREE.MathUtils.DEG2RAD;
const BLACK = new THREE.Color(0x000000);
const GAP_M = 0.0005;                  // stop rule: the lens stays 0.5 mm outside bone
const MAX_BACK_M = 0.04;               // never pulled back more than 40 mm
const TAU_IN = 0.04, TAU_OUT = 0.12;   // pull-back smoothing (s): fast when it must pull back, slow to let go
const TAU_ENV = 0.15;                  // envelope push smoothing (s): soft
const OUT_M = 0.02;                    // real tip > 20 mm beyond the envelope = the scope is outside the joint
const _t = new THREE.Vector3(), _d = new THREE.Vector3(), _v = new THREE.Vector3(), _m = new THREE.Matrix4();
const f1 = x => (x === null || !Number.isFinite(x) ? '—' : x.toFixed(1));

/** Light post angle (degrees, clockwise seen from behind the scope, 0 = up) as a clock hour, e.g. "3 o'clock". */
export function postClock(deg) {
  const h = Math.round((((deg % 360) + 360) % 360) / 30) % 12;
  return `${h === 0 ? 12 : h} o'clock`;
}

export class Scope {
  /** @param o { renderer, scene, rod } */
  constructor({ renderer, scene, rod }) {
    this.renderer = renderer;
    this.scene = scene;
    this.rod = rod;
    this.rodLost = false;     // right controller not tracked: picture dimmed, big warning
    this.lostText = '';       // big warning text instead of 'Rod not tracked' (probe phase 3: 'Scope tracking lost')
    // stop rule state (scan frame): smoothed pull-back along the shaft (m), smoothed envelope push
    this.backS = 0; this.push = new THREE.Vector3(); this.toScan = new THREE.Matrix4();
    this.clamped = false;     // the lens is being held 0.5 mm off a surface now ("TOUCHING")
    this.outside = false;     // the real tip is far outside the joint
    this.lensMM = this.tipMM = this.envMM = null;   // signed distances for the monitor / debug overlay
    this.lensScan = null; this.dirScan = null;     // lens + scope direction in the scan frame (Phase 3 soft tissue), or null
    this.tipScan = null; this.hardTipMM = null;    // real tip in the scan frame + its distance to bone/cartilage (Phase 6 tour)
    this.speed = null;        // Phase 6 auto speed (js/perf.js), set by main.js
    this.tourLines = [];      // Phase 6 tour lines for the monitor (bottom left)
    this.contactLines = [];   // probe phase 4: contact + scuff count lines (top right, js/contact.js)
    this.probePoints = null;  // probe phase 5: () -> probe { tip, corner, base } in the room, or null (set by main.js)
    this.frameN = 0;          // frame counter (picture every 2nd frame at the lowest speed step)
    this.tissue = null;       // lens in soft tissue: { mm, fat, amount } (js/soft.js tissueAt), or null
    this.onTouch = null;      // called when the lens starts touching (e.g. a short buzz)
    this.redEdge = 0;         // box mode step 4: red rim on the picture while an instrument pushes on the knee (0..1, set by main.js)
    this.warn = [];           // short warning lines for the monitor corner, e.g. ['Knee not', 'registered']
    this.boneMM = null;       // live tip-to-bone distance for the monitor (null = unknown)
    this.postMoved = false;   // light post turned since the last save
    this.gain = 1; this.logGain = 0;   // Phase 4 exposure gain (auto-exposure), 1 = normal
    this.meter = new Meter();          // measures the scope picture for the auto-exposure

    // head = rod tip, rod frame (-Z along the rod, Y = controller up); lens = turned by the post, tilted by the lens
    this.head = new THREE.Group();
    this.lens = new THREE.Group();
    rod.aim.add(this.head);
    this.head.add(this.lens);
    this.camera = new THREE.PerspectiveCamera(90, 1, NEAR_M, FAR_M);
    this.camera.layers.set(SCOPE_LAYER);
    this.lens.add(this.camera);

    // the only light: a spot at the lens, along the view (fall-off in js/optics.js); no fill light
    this.light = new THREE.SpotLight(0xfff1e0, 1, LIGHT_RANGE_M, 60 * D2R, 0.7, 2);
    this.light.layers.set(SCOPE_LAYER);
    this.light.position.set(0, 0, 0);            // three.js starts spot lights 1 m "up": put it on the tip
    this.light.target.position.set(0, 0, -1);
    this.lens.add(this.light, this.light.target);
    // saline: floating particles + rising bubbles (room-fixed, around the lens)
    this.saline = new Saline(SCOPE_LAYER);
    scene.add(this.saline.group);

    // sRGB render texture: no dark banding; 4× MSAA for smooth edges. Size: settings.optics.res
    const n = settings.optics.res;
    this.rt = new THREE.WebGLRenderTarget(n, n, { samples: 4, colorSpace: THREE.SRGBColorSpace });

    this.kneeWrap = null;     // follows the knee scan: the plain bone copy and/or the inside parts
    this.plain = null;        // solid copy of knee.glb, seen only by the scope
    this.parts = null;        // inside parts (js/parts.js); when used they replace the plain bone in the scope
    this.partsLine = '';      // e.g. "Parts: auto" for the monitor corner
    this.makeMonitor();
    this.applySettings();
  }

  // ---------- the knee as the scope sees it ----------
  /** Make a scope-only copy of the knee: same triangles, smooth normals, wet-looking lit material. */
  setKnee(knee) {
    this.knee = knee;
    this.kneeWrap = new THREE.Group();
    this.kneeWrap.matrixAutoUpdate = false;  // copied from the real knee model every frame
    this.plain = new THREE.Group();
    this.kneeWrap.add(this.plain);
    for (const { mesh, meshToModel } of knee.meshes) {
      const src = mesh.geometry, g = new THREE.BufferGeometry();
      g.setIndex(src.index);
      g.setAttribute('position', src.attributes.position);       // shared, no copy
      if (src.attributes.uv) g.setAttribute('uv', src.attributes.uv);
      g.computeVertexNormals();                                   // the scan has none: smooth shading
      const s = mesh.userData.solidMaterial;
      const mat = scopeLook(new THREE.MeshStandardMaterial({ map: s.map || null, color: s.color ? s.color.clone() : 0xffffff,
        roughness: 0.42, metalness: 0, side: THREE.DoubleSide }), 'plain');
      const m = new THREE.Mesh(g, mat);
      m.matrixAutoUpdate = false;
      m.matrix.copy(meshToModel);
      m.layers.set(SCOPE_LAYER);
      this.plain.add(m);
    }
    this.scene.add(this.kneeWrap);
  }

  /** Use the inside parts (same scan frame as knee.glb). The plain bone stays as the fallback. */
  setParts(parts) {
    this.parts = parts;
    this.kneeWrap.add(parts.group);
    this.usePlain();
    parts.setWet(settings.optics.wet);
  }

  /** Plain bone in the scope only when no parts are used there. */
  usePlain() {
    const plain = !(this.parts && settings.parts.useInScope);
    for (const m of this.plain.children) m.layers.mask = plain ? 1 << SCOPE_LAYER : 0;
  }

  /** Put the scope's knee where the drawn knee is (registered, floating, or viewer pose). */
  followKnee() {
    if (!this.kneeWrap) return;
    this.knee.group.updateMatrixWorld(true);
    this.kneeWrap.matrix.copy(this.knee.model.matrixWorld);
    this.kneeWrap.matrixWorldNeedsUpdate = true;
    this.kneeWrap.updateMatrixWorld(true);
  }

  /**
   * Phase 1 stop rule, in the knee scan frame (js/sdf.js):
   * 1. Envelope: real tip more than envelopeMM from bone (femur, tibia, patella), or out of the joint box -> pushed
   *    back towards the bone, softly (smoothed). More than 20 mm beyond it: "outside the joint" (no push, dimmed).
   * 2. Lens inside, or closer than 0.5 mm to, bone or a meniscus -> pulled back along the shaft to 0.5 mm outside.
   *    The pull-back is smoothed (fast in, slow out), so the view never jumps.
   * Without the SDF file (or with the plain bone view) the camera stays on the real tip.
   */
  updateTip(dt = 1 / 72) {
    const tracked = this.rod.group.parent && this.rod.group.parent.visible;
    const sdf = this.kneeWrap && this.parts && settings.parts.useInScope ? this.parts.sdf : null;
    const was = this.clamped;
    this.clamped = false; this.outside = false;
    this.head.position.set(0, 0, -this.rod.shaft.scale.z);   // on the real tip
    this.lensScan = this.dirScan = this.tipScan = this.hardTipMM = null;
    if (!tracked || !sdf) { this.backS = 0; this.push.set(0, 0, 0); this.lensMM = this.tipMM = this.envMM = null; return; }
    const s = settings.scope, hard = this.hardDist, stop = this.stopDist;
    this.toScan.copy(this.kneeWrap.matrixWorld).invert();
    const t = this.rod.tipWorld(_t).applyMatrix4(this.toScan), dv = this.rod.dirWorld(_d).transformDirection(this.toScan);
    const p = [t.x, t.y, t.z], d = [dv.x, dv.y, dv.z];
    this.tipMM = stop(...p) * 1000;
    // 1. joint envelope
    const env = s.envelopeMM / 1000, dh = hard(...p);
    this.tipScan = p; this.hardTipMM = dh * 1000;
    this.outside = dh - env > OUT_M;
    const g = dh > env && !this.outside ? gradient(hard, p) : [0, 0, 0];
    this.push.lerp(_v.set(...g).multiplyScalar(-Math.max(0, dh - env)), 1 - Math.exp(-dt / TAU_ENV));   // outside: fades to 0
    this.envMM = Math.max(0, dh - env) * 1000;
    const q = [p[0] + this.push.x, p[1] + this.push.y, p[2] + this.push.z];
    // 2. never inside bone: pull back along the shaft
    const back = pullBack(stop, q, d, GAP_M, MAX_BACK_M);
    this.backS += (back - this.backS) * (1 - Math.exp(-dt / (back > this.backS ? TAU_IN : TAU_OUT)));
    if (!back && this.backS < 1e-5) this.backS = 0;
    this.clamped = back > 0;
    const cam = q.map((x, a) => x - this.backS * d[a]);
    this.lensMM = stop(...cam) * 1000;
    this.lensScan = cam; this.dirScan = d;
    if (this.clamped && !was && this.onTouch) this.onTouch();
    _v.set(...cam).applyMatrix4(this.kneeWrap.matrixWorld);
    this.head.position.copy(this.rod.aim.worldToLocal(_v));
  }

  /** Probe phase 5: the probe hook in the scan frame ({ tip, corner, base } as [x,y,z]) for the soft tissue push, or null. */
  probeScan() {
    const w = this.probePoints && this.kneeWrap ? this.probePoints() : null;
    if (!w) return null;
    const M = _m.copy(this.kneeWrap.matrixWorld).invert(), out = {};
    for (const k of ['tip', 'corner', 'base']) out[k] = w[k].applyMatrix4(M).toArray();
    if (w.r) out.r = w.r;   // disease phase 3: the shaver pushes wider (its radius + 0.5 mm)
    return out;
  }

  /** Signed distance (m) to bone: femur, tibia, patella (its field follows the patella sliders). Scan frame.
   *  While the femur is moved (box mode knee positions) the split bone fields are used and the femur's follows it
   *  (parts.femInv); otherwise the joint SDF's 'bones' field exactly as before (its box also marks "outside the joint"). */
  hardDist = (x, y, z) => {
    const P = this.parts, F = P.sdf.fields, B = P.posed ? P.boneFields() : null, m = P.patInv.elements;
    let d;
    if (B) {
      const f = P.femInv.elements;
      d = Math.min(B.tibia.dist(x, y, z), B.femur.dist(f[0] * x + f[4] * y + f[8] * z + f[12], f[1] * x + f[5] * y + f[9] * z + f[13],
        f[2] * x + f[6] * y + f[10] * z + f[14]));
    } else d = F.bones ? F.bones.dist(x, y, z) : Infinity;
    return F.patella ? Math.min(d, F.patella.dist(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14])) : d;
  };

  /** Signed distance (m) to what stops the lens: bone, and the menisci if "Menisci stop lens" is on. Scan frame.
   *  (Atlas menisci: one field each, following the meniscus trace warp, js/parts.js menDist.) */
  stopDist = (x, y, z) => {
    const d = this.hardDist(x, y, z);
    return settings.scope.menisciStop ? Math.min(d, this.parts.menDist(x, y, z)) : d;
  };

  /** Is this room point in the joint fluid (not in bone, a meniscus or soft tissue)? For the bubbles. */
  isSaline = w => {
    if (!this.lensScan || !this.parts) return true;
    const p = w.clone().applyMatrix4(this.toScan), cav = this.parts.soft.cavity;
    const r = cav ? this.parts.restPoint(p.x, p.y, p.z) : null;   // the cavity field is as built (knee positions)
    return this.stopDist(p.x, p.y, p.z) > 0.001 && (!cav || cav.fields.cavity.dist(r[0], r[1], r[2]) < -0.0005);
  };

  // ---------- settings ----------
  /** Read settings.scope (lens angle, field of view, brightness, monitor size). */
  applySettings() {
    const s = settings.scope;
    const thetaMax = s.fovDeg / 2 * D2R;                          // lens half angle
    const renderHalf = Math.min(thetaMax + 3 * D2R, 80 * D2R);     // a little wider, so the edge is covered
    this.camera.fov = 2 * renderHalf / D2R;
    this.camera.updateProjectionMatrix();
    this.light.angle = Math.min(thetaMax + 10 * D2R, 85 * D2R);
    const u = this.screen.material.uniforms, o = settings.optics;
    u.thetaMax.value = thetaMax;
    u.tanHalf.value = Math.tan(renderHalf);
    u.kDist.value = distortK(o.distortPct, thetaMax);
    u.fringe.value = o.camera ? 0.008 : 0;
    this.meter.lensR = Math.tan(thetaMax) / Math.tan(renderHalf);   // lens circle in the scope texture
    const cap = this.speed ? this.speed.caps() : { res: Infinity, samples: 4 };   // Phase 6 auto speed limits
    const res = Math.min(o.res, cap.res);
    if (this.rt.samples !== cap.samples) { this.rt.samples = cap.samples; this.rt.dispose(); }   // re-made on the next use
    if (this.rt.width !== res) this.rt.setSize(res, res);
    this.saline.group.visible = o.saline;
    OPT_U.uHaze.value = o.hazePct / 100;
    if (this.parts) this.parts.setWet(o.wet); else applyLook([], settings.look);   // tuned look (Phase 5)
    const L = settings.look;
    u.wb.value.fromArray(camGains(L.warm, L.tint));
    u.sat.value = L.satPct / 100;
    u.contrast.value = L.contrastPct / 100;
    u.vig.value = L.vignettePct / 100;
    this.monitor.scale.setScalar(s.monitor.widthM / BASE_W);
    this.setLens();
  }

  /** Turn and tilt the lens from the light post angle and the lens angle. */
  setLens() {
    const s = settings.scope;
    const a = -s.postDeg * D2R;                    // clockwise seen from behind = negative about +Z
    const tilt = (s.lensAway ? -1 : 1) * s.lensDeg * D2R;
    const qa = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a);
    const qt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), tilt);
    // turn to the post, tilt, turn back: the view sweeps around the rod but the image stays upright
    this.lens.quaternion.copy(qa).multiply(qt).multiply(qa.clone().invert());
    this.screen.material.uniforms.notch.value = a;  // notch on the image at the light post side
  }

  /** Light post from the right thumbstick X (-1..1). Returns true when a turn has just ended (time to save). */
  turnPost(stickX, dt) {
    const s = settings.scope, ax = Math.abs(stickX);
    if (ax > DEADZONE) {
      const k = Math.sign(stickX) * (ax - DEADZONE) / (1 - DEADZONE);
      s.postDeg = ((s.postDeg + k * POST_SPEED_DPS * dt) % 360 + 360) % 360;   // stick right = clockwise
      this.postMoved = true;
      this.setLens();
      return false;
    }
    if (this.postMoved) { this.postMoved = false; return true; }
    return false;
  }

  /** View direction in the room (unit). */
  viewDirWorld(v = new THREE.Vector3()) { return this.camera.getWorldDirection(v); }

  // ---------- each frame ----------
  /** Render the scope picture into the texture. Call before the main render. */
  render(dt) {
    const s = settings.scope;
    this.followKnee();
    this.updateTip(dt);                // on the rod tip, or held off bone / inside the joint (stop rule)
    if (this.parts) this.parts.soft.update(dt, this.lensScan, this.dirScan, this.probeScan());   // soft tissue bends away (Phase 3; probe: probe phase 5)
    this.tissue = this.parts && this.parts.atlasOn() ? this.parts.soft.tissueAt(this.lensScan) : null;
    const tu = this.screen.material.uniforms.tissue.value, ti = this.tissue;
    const k = Math.min(2, s.lightPct / 100);                       // brighter light, brighter blur
    if (ti) tu.set((ti.fat ? 0.72 : 0.5) * k, (ti.fat ? 0.46 : 0.07) * k, (ti.fat ? 0.08 : 0.05) * k, ti.amount); else tu.set(0, 0, 0, 0);
    const u = this.screen.material.uniforms, o = settings.optics;
    u.live.value = this.rodLost || !s.on ? 0.2 : this.outside ? 0.35 : 1;
    u.red.value = this.redEdge;
    if (!s.on) return;
    // light: with auto-exposure the gain sets it (Light % = target brightness), else Light % does
    if (!o.autoExp) this.logGain = 0;
    this.gain = Math.exp(this.logGain);
    const kL = o.autoExp ? this.gain : s.lightPct / 100;
    this.light.intensity = LIGHT_BASE * kL;
    OPT_U.uLightK.value = kL;
    u.noise.value = o.camera ? 0.02 * Math.sqrt(Math.max(1, kL)) : 0;   // sensor noise grows with the gain
    u.time.value = performance.now() / 1000 % 1000;
    this.camera.updateWorldMatrix(true, false);   // parents too: the head was just moved by the stop rule
    if (o.saline) this.saline.update(dt, this.camera, this.isSaline, this.rt.width);
    const every = this.speed ? this.speed.caps().every : 1;
    if (++this.frameN % every) return;   // lowest speed step: the picture is drawn every 2nd frame (the stop rule runs every frame)
    const r = this.renderer, xrOn = r.xr.enabled, oldRT = r.getRenderTarget(), bg = this.scene.background;
    r.xr.enabled = false;              // a plain camera render, not the two headset eyes
    this.scene.background = BLACK;     // inside the joint: dark where the light does not reach
    OPT_U.uScope.value = 1;            // saline haze on (scope materials)
    r.setRenderTarget(this.rt);
    r.clear();
    if (this.speed) this.speed.beginGPU();
    r.render(this.scene, this.camera);
    if (this.speed) { this.speed.endGPU(); this.speed.tris = r.info.render.triangles; }
    OPT_U.uScope.value = 0;
    if (o.autoExp) this.meter.measure(r, this.rt.texture);   // non-blocking read-back (result a frame or two later)
    r.setRenderTarget(oldRT);
    r.xr.enabled = xrOn;
    this.scene.background = bg;
    // auto-exposure: move the gain (log steps, smoothed) so the measured mean reaches the target
    if (o.autoExp && this.meter.fresh) {
      this.meter.fresh = false;
      const err = Math.log(AE_TARGET * s.lightPct / 100 / Math.max(this.meter.mean, 1e-4));
      this.logGain = Math.min(Math.log(AE_MAX), Math.max(Math.log(AE_MIN), this.logGain + err * (1 - Math.exp(-Math.min(dt, 0.1) / TAU_AE))));
    }
  }

  /** Compile the scope's shaders now (before MR), with the scope's light and render target, so the first scope frame
   *  in the headset does not stall. Resolves when done. */
  prewarm() {
    const r = this.renderer, old = r.getRenderTarget(), xrOn = r.xr.enabled, shown = [];
    for (let o = this.light; o; o = o.parent) if (!o.visible) { shown.push(o); o.visible = true; }   // the rod is hidden outside MR
    r.xr.enabled = false;
    r.setRenderTarget(this.rt);
    const all = [this.kneeWrap, this.saline.group].filter(Boolean).map(g => r.compileAsync(g, this.camera, this.scene));
    this.meter.measure(r, this.rt.texture);   // the auto-exposure meter's small shader too
    r.setRenderTarget(old);
    r.xr.enabled = xrOn;
    shown.forEach(o => { o.visible = false; });
    return Promise.all(all);
  }

  /** The round monitor picture as RGBA bytes (sRGB, rows from the bottom), size × size. For tests / the tune page. */
  snapshot(size = 512) {
    const r = this.renderer, rt = new THREE.WebGLRenderTarget(size, size, { colorSpace: THREE.SRGBColorSpace });
    const H = BASE_W / ASPECT, h = 0.49 * H;                       // the round picture is 96 % of the height
    const cam = new THREE.OrthographicCamera(-h, h, h, -h, -1, 1), sc = new THREE.Scene();
    sc.add(new THREE.Mesh(this.screen.geometry, this.screen.material));
    const xrOn = r.xr.enabled, old = r.getRenderTarget(), buf = new Uint8Array(size * size * 4);
    r.xr.enabled = false;
    r.setRenderTarget(rt); r.clear(); r.render(sc, cam);
    r.readRenderTargetPixels(rt, 0, 0, size, size, buf);
    r.setRenderTarget(old); r.xr.enabled = xrOn;
    rt.dispose();
    return buf;
  }

  // ---------- the OR monitor ----------
  makeMonitor() {
    const W = BASE_W, H = W / ASPECT;
    this.monitor = new THREE.Group();
    this.monitor.name = 'OR monitor';
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(W + 0.03, H + 0.03, 0.03), new THREE.MeshBasicMaterial({ color: 0x1b2024 }));
    bezel.position.z = -0.0155;
    // info text (corners, outside the round picture), drawn on a canvas
    this.infoCanvas = document.createElement('canvas');
    this.infoCanvas.width = 1024; this.infoCanvas.height = 576;
    this.infoTex = new THREE.CanvasTexture(this.infoCanvas);
    this.infoTex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: this.rt.texture }, info: { value: this.infoTex }, aspect: { value: ASPECT },
        thetaMax: { value: 0.8 }, tanHalf: { value: 1 }, notch: { value: 0 }, live: { value: 1 },
        kDist: { value: 0 }, fringe: { value: 0 }, noise: { value: 0 }, time: { value: 0 },   // Phase 4 lens + camera
        tissue: { value: new THREE.Vector4(0, 0, 0, 0) },   // red-out: colour + amount (lens in soft tissue)
        red: { value: 0 },                                   // box mode step 4: red picture edge (contact / push), 0..1
        wb: { value: new THREE.Vector3(1, 1, 1) }, sat: { value: 1 }, contrast: { value: 1 }, vig: { value: 0.4 },   // Phase 5 camera colour
      },
      vertexShader: `varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D map, info; uniform float aspect, thetaMax, tanHalf, notch, live, kDist, fringe, noise, time, sat, contrast, vig, red;
        uniform vec4 tissue;
        uniform vec3 wb;
        varying vec2 vUv;
        vec2 lensUV(vec2 p) {     // picture point (radius 1 = edge) -> scope texture; same maths as lensTheta() in js/optics.js
          float r = length(p), th;
          if (kDist > 1e-4) th = asin(min(1.0, r * sin(kDist * thetaMax))) / kDist;          // strong barrel
          else if (kDist < -1e-4) th = atan(r * tan(-kDist * thetaMax)) / -kDist;           // toward no distortion
          else th = r * thetaMax;                                                           // equidistant fisheye
          vec2 d = r > 1e-5 ? p / r : vec2(0.0);
          return 0.5 + 0.5 * d * tan(th) / tanHalf;
        }
        void main() {
          vec2 p = (vUv - 0.5) * vec2(aspect, 1.0) * 2.0 / 0.96;   // round picture: radius 1 = 96 % of the height
          float r = length(p);
          vec3 col = vec3(0.0);
          if (r < 1.0) {
            // slight colour fringe: red a little further out, blue a little further in, more at the edge
            float f = fringe * r * r;
            col = vec3(texture2D(map, lensUV(p * (1.0 + f))).r, texture2D(map, lensUV(p)).g, texture2D(map, lensUV(p * (1.0 - f))).b) * live;
            // light sensor noise (per sensor pixel, changes every frame): more in the darks when the gain is high
            vec2 cell = floor(vUv * vec2(aspect, 1.0) * 540.0) + floor(mod(time * 60.0, 251.0)) * vec2(7.13, 3.71);
            float n = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
            col = max(col + n * noise * (0.15 + sqrt(col)), 0.0);
            col = mix(col, tissue.rgb * mix(1.0, 0.45, r) * live, tissue.a);   // lens in tissue: pink / yellow blur
            // camera colour (Phase 5): saturation, then white balance (so they do not fight), contrast (around mid-grey 0.18)
            float lu = dot(col, vec3(0.2126, 0.7152, 0.0722));
            col = max(vec3(lu) + (col - lu) * sat, 0.0) * wb;
            lu = dot(col, vec3(0.2126, 0.7152, 0.0722));
            if (lu > 1e-5) col *= pow(lu / 0.18, contrast - 1.0);
            col *= mix(1.0, 1.0 - vig, smoothstep(0.55, 1.0, r));  // lens vignetting
            col = mix(col, vec3(0.9, 0.04, 0.03), red * smoothstep(0.8 - 0.12 * red, 0.97, r));   // contact: red rim, wider when pushing
            col *= smoothstep(1.0, 0.985, r);                       // soft round edge
            vec2 nd = vec2(-sin(notch), cos(notch));                // light post side of the circle
            float along = dot(p, nd), across = abs(dot(p, vec2(nd.y, -nd.x)));
            if (along > 0.9 && across < (along - 0.9) * 0.7) col = vec3(0.0);   // small notch
          }
          vec4 t = texture2D(info, vUv);
          gl_FragColor = vec4(mix(col, t.rgb, t.a), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(W, H), mat);
    this.monitor.add(bezel, this.screen);
    this.monitor.visible = false;
    this.scene.add(this.monitor);
    this.grabMeshes = [this.screen, bezel];
    this.infoKey = '';
  }

  /** Redraw the corner text on the monitor if anything changed. */
  drawInfo() {
    const s = settings.scope;
    const left = [`${s.lensDeg}° scope`, `Post ${postClock(s.postDeg)}`, `FOV ${s.fovDeg}°`, this.partsLine].filter(Boolean);
    const tipMM = this.tipMM !== null ? this.tipMM : this.boneMM;   // stop-rule distance (signed), else the scan's
    const right = [...(tipMM === null ? [] : ['Tip → bone', tipMM < 50 ? `${tipMM.toFixed(1)} mm` : 'far']),
      ...(this.clamped ? ['TOUCHING'] : []), ...this.contactLines];
    const big = !s.on ? 'Scope view OFF' : this.rodLost ? this.lostText || 'Rod not tracked' : this.outside ? 'Scope outside the joint' : '';
    const rg = settings.reg, cb = settings.calib;
    const dbg = !s.debug ? [] : !this.parts || !this.parts.sdf ? ['Debug: no SDF file'] : [
      `Lens→surface ${f1(this.lensMM)} mm`, `Real tip ${f1(this.tipMM)} mm${this.tipMM < 0 ? ' IN' : ''}`,
      `Clamped ${this.clamped ? `YES ${f1(this.backS * 1000)} mm` : 'no'}`,
      `Envelope ${this.outside ? 'OUTSIDE' : this.push.length() > 1e-4 ? `push ${f1(this.push.length() * 1000)}` : 'in'}`,
      `Exposure ×${this.gain.toFixed(2)}${settings.optics.autoExp ? ' (auto)' : ' (fixed)'}`,
      ...(this.tissue ? [`Soft tissue ${this.tissue.mm > 0.05 ? `IN ${f1(this.tissue.mm)} mm${this.tissue.fat ? ' (fat pad)' : ''}` : 'clear'}`] : []),
      rg.has ? `Reg ${rg.rmsMM.toFixed(1)}${rg.surfN ? ` / ${rg.surfAfterMM.toFixed(1)}` : ''} mm` : 'Reg none',
      cb.hasTip ? `Calib ${cb.tipRmsMM.toFixed(2)} mm` : 'Calib none'];
    const tour = this.tourLines;
    const key = [...left, ...right, ...this.warn, big, ...dbg, ...tour].join('|');
    if (key === this.infoKey) return;
    this.infoKey = key;
    const c = this.infoCanvas.getContext('2d'), W = c.canvas.width, H = c.canvas.height;
    c.clearRect(0, 0, W, H);
    c.font = '600 30px system-ui, sans-serif';
    c.textBaseline = 'top';
    c.fillStyle = '#d8e6ea';
    c.textAlign = 'left';
    left.forEach((t, i) => c.fillText(t, 22, 22 + i * 40));
    c.textAlign = 'right';
    right.forEach((t, i) => c.fillText(t, W - 22, 22 + i * 40));
    c.fillStyle = '#ffb347';                       // warnings: bottom left, outside the picture
    c.textAlign = 'left';
    this.warn.forEach((t, i) => c.fillText(t, 22, H - 22 - (this.warn.length - i) * 40));
    if (tour.length) {                             // Phase 6 tour: above the warnings, bottom left
      c.font = '700 26px system-ui, sans-serif'; c.fillStyle = '#9fe0b0';
      tour.forEach((t, i) => c.fillText(t, 18, H - 22 - (this.warn.length * 40) - (tour.length - i) * 34));
    }
    if (dbg.length) {                              // debug overlay: bottom right, outside the picture
      c.font = '600 22px system-ui, sans-serif'; c.fillStyle = '#9fe0b0'; c.textAlign = 'right';
      dbg.forEach((t, i) => c.fillText(t, W - 16, H - 16 - (dbg.length - i) * 28));
    }
    if (big) { c.font = '700 44px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(big, W / 2, H / 2); }
    this.infoTex.needsUpdate = true;
  }
}

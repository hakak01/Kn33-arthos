// Step 4: the arthroscope view on a virtual OR monitor.
// - A virtual camera sits at the rod tip and looks along the rod, tilted by the lens angle (30°).
// - Right thumbstick X turns the lens around the rod (the light post). By default the lens looks AWAY from the
//   light post (post up = looking down); scopes differ (e.g. "reverse light post" models), so it is a setting.
// - The image "up" stays with the controller (like the camera head), so turning the post sweeps the view.
// - The scope sees ONLY objects on SCOPE_LAYER: a solid copy of the knee scan (smooth normals, a little shine)
//   and its own light, a spot light from the tip. The room lights, rod, panel and monitor are not seen.
// - The scope tip cannot pass through bone or any structure the scope sees: it stops 1.5 mm before the surface
//   and slides along it (updateTip). The drawn rod in the room still follows the real rod.
// - The picture is rendered to a texture, then shown on the monitor with a fisheye (equidistant) lens mapping,
//   a round black mask, lens vignetting and a small notch at the light post side.
// Code in metres; the user sees mm and degrees.
import * as THREE from 'three';
import { settings } from './settings.js';

export const SCOPE_LAYER = 4;          // three.js uses layers 1 and 2 for the two eyes in XR
const RT_SIZE = 1024;                  // render texture, pixels per side
const POST_SPEED_DPS = 120;            // light post turn speed at full thumbstick (degrees per second)
const DEADZONE = 0.15;                 // thumbstick dead zone
const NEAR_M = 0.001, FAR_M = 0.4;     // camera sees from 1 mm to 400 mm
const LIGHT_RANGE_M = 0.12;            // the tip light fades to nothing by 120 mm
const LIGHT_PER_PCT = 0.0008;          // spot light intensity per % brightness (100 % ≈ well lit at 20 mm)
const BASE_W = 0.6;                    // monitor geometry is built 600 mm wide, then scaled
const ASPECT = 16 / 9;
const D2R = THREE.MathUtils.DEG2RAD;
const BLACK = new THREE.Color(0x000000);
const SKIN_M = 0.0015;                 // the scope tip stops 1.5 mm before a surface
const RESET_M = 0.04;                  // tip more than 40 mm from the real tip (e.g. lost tracking): start again ...
const ENTER_M = 0.15;                  // ... from 150 mm back along the rod (outside the knee)
const _t = new THREE.Vector3(), _d = new THREE.Vector3();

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
    this.proxy = null;        // where the scope tip is (room): the real tip, but stopped at surfaces
    this.blocked = false;     // the tip is touching a surface now
    this.onTouch = null;      // called when the tip starts touching (e.g. a short buzz)
    this.ray = new THREE.Raycaster();
    this.ray.layers.set(SCOPE_LAYER);   // only what the scope sees (hidden parts are not obstacles)
    this.ray.firstHitOnly = true;
    this.warn = [];           // short warning lines for the monitor corner, e.g. ['Knee not', 'registered']
    this.boneMM = null;       // live tip-to-bone distance for the monitor (null = unknown)
    this.postMoved = false;   // light post turned since the last save

    // head = rod tip, rod frame (-Z along the rod, Y = controller up); lens = turned by the post, tilted by the lens
    this.head = new THREE.Group();
    this.lens = new THREE.Group();
    rod.aim.add(this.head);
    this.head.add(this.lens);
    this.camera = new THREE.PerspectiveCamera(90, 1, NEAR_M, FAR_M);
    this.camera.layers.set(SCOPE_LAYER);
    this.lens.add(this.camera);

    // light from the tip, along the view; plus a very faint fill so far parts are not pure black
    this.light = new THREE.SpotLight(0xfff1e0, 1, LIGHT_RANGE_M, 60 * D2R, 0.7, 1);
    this.light.layers.set(SCOPE_LAYER);
    this.light.position.set(0, 0, 0);            // three.js starts spot lights 1 m "up": put it on the tip
    this.light.target.position.set(0, 0, -1);
    this.lens.add(this.light, this.light.target);
    this.fill = new THREE.AmbientLight(0xffffff, 0.03);
    this.fill.layers.set(SCOPE_LAYER);
    scene.add(this.fill);

    // sRGB render texture: no dark banding; 4× MSAA for smooth edges
    this.rt = new THREE.WebGLRenderTarget(RT_SIZE, RT_SIZE, { samples: 4, colorSpace: THREE.SRGBColorSpace });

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
      const mat = new THREE.MeshStandardMaterial({ map: s.map || null, color: s.color ? s.color.clone() : 0xffffff,
        roughness: 0.42, metalness: 0, side: THREE.DoubleSide });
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
   * Move the scope tip towards the real rod tip, but never through a surface the scope sees:
   * a ray from where the tip is now to the real tip; on a hit, stop 1.5 mm before it and slide the rest of the move
   * along the surface (up to 3 steps). Then put the camera + light there.
   */
  updateTip() {
    const tracked = this.rod.group.parent && this.rod.group.parent.visible;
    if (!tracked || !this.kneeWrap) { this.proxy = null; this.blocked = false; this.head.position.set(0, 0, -this.rod.shaft.scale.z); return; }
    const tip = this.rod.tipWorld(_t).clone(), dir = this.rod.dirWorld(_d);
    if (!this.proxy || this.proxy.distanceTo(tip) > RESET_M) this.proxy = tip.clone().addScaledVector(dir, -ENTER_M);
    const was = this.blocked;
    this.blocked = false;
    let target = tip;
    for (let i = 0; i < 3; i++) {
      const move = target.clone().sub(this.proxy), len = move.length();
      if (len < 1e-7) break;
      move.divideScalar(len);
      this.ray.set(this.proxy, move);
      this.ray.far = len + SKIN_M;
      const hit = this.ray.intersectObject(this.kneeWrap, true)[0];
      if (!hit) { this.proxy.copy(target); break; }
      this.blocked = true;
      this.proxy.addScaledVector(move, Math.max(0, hit.distance - SKIN_M));
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      const rest = target.clone().sub(this.proxy);
      target = this.proxy.clone().add(rest.addScaledVector(n, -rest.dot(n)));   // slide along the surface
    }
    if (this.blocked && !was && this.onTouch) this.onTouch();
    this.head.position.copy(this.rod.aim.worldToLocal(this.proxy.clone()));
  }

  // ---------- settings ----------
  /** Read settings.scope (lens angle, field of view, brightness, monitor size). */
  applySettings() {
    const s = settings.scope;
    const thetaMax = s.fovDeg / 2 * D2R;                          // lens half angle
    const renderHalf = Math.min(thetaMax + 3 * D2R, 80 * D2R);     // a little wider, so the edge is covered
    this.camera.fov = 2 * renderHalf / D2R;
    this.camera.updateProjectionMatrix();
    this.light.intensity = s.lightPct * LIGHT_PER_PCT;
    this.light.angle = Math.min(thetaMax + 10 * D2R, 85 * D2R);
    const u = this.screen.material.uniforms;
    u.thetaMax.value = thetaMax;
    u.tanHalf.value = Math.tan(renderHalf);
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
  render() {
    const s = settings.scope;
    this.followKnee();
    this.updateTip();                  // on the rod tip, or stopped at a surface
    this.screen.material.uniforms.live.value = this.rodLost || !s.on ? 0.2 : 1;
    if (!s.on) return;
    const r = this.renderer, xrOn = r.xr.enabled, oldRT = r.getRenderTarget(), bg = this.scene.background;
    r.xr.enabled = false;              // a plain camera render, not the two headset eyes
    this.scene.background = BLACK;     // inside the joint: dark where the light does not reach
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(this.scene, this.camera);
    r.setRenderTarget(oldRT);
    r.xr.enabled = xrOn;
    this.scene.background = bg;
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
      },
      vertexShader: `varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D map, info; uniform float aspect, thetaMax, tanHalf, notch, live;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * vec2(aspect, 1.0) * 2.0 / 0.96;   // round picture: radius 1 = 96 % of the height
          float r = length(p);
          vec3 col = vec3(0.0);
          if (r < 1.0) {
            // fisheye: distance from the centre is proportional to the angle off the lens axis
            float th = r * thetaMax;
            vec2 d = r > 1e-5 ? p / r : vec2(0.0);
            col = texture2D(map, 0.5 + 0.5 * d * tan(th) / tanHalf).rgb * live;
            col *= mix(1.0, 0.6, smoothstep(0.55, 1.0, r));        // lens vignetting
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
    const right = [...(this.boneMM === null ? [] : ['Tip → bone', this.boneMM < 50 ? `${this.boneMM.toFixed(1)} mm` : 'far']),
      ...(this.blocked ? ['TOUCHING'] : [])];
    const big = !s.on ? 'Scope view OFF' : this.rodLost ? 'Rod not tracked' : '';
    const key = [...left, ...right, ...this.warn, big].join('|');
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
    if (big) { c.font = '700 44px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(big, W / 2, H / 2); }
    this.infoTex.needsUpdate = true;
  }
}

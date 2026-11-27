// WebXR passthrough (immersive-ar) for the Meta Quest 3 Browser: enter/exit, controllers, laser to panels.
// Adapted from hakak01/hip-fracture-vr (js/xr.js). Walking and snap-turning were removed:
// in mixed reality the virtual objects must stay locked to the real room.
// Quest controller buttons: [0] trigger, [1] grip, [3] stick press, [4] A/X, [5] B/Y; axes[2], axes[3] = thumbstick.
import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';

const HOLD_EXIT_S = 1; // hold B or Y this long to leave MR

export async function arSupported() {
  try { return !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-ar')); } catch (e) { return false; }
}

export class XRSystem {
  /**
   * @param renderer three.js renderer (renderer.xr.enabled must be true)
   * @param scene    controllers are added here
   * @param getPanels () => array of Panel objects the laser can press
   */
  constructor(renderer, scene, getPanels) {
    this.renderer = renderer;
    this.getPanels = getPanels;
    this.raycaster = new THREE.Raycaster();
    this.session = null;
    this.right = null;   // controller state of the right hand (the arthroscope)
    this.left = null;    // controller state of the left hand (the pointer)
    this.holdStart = 0;  // when B/Y was first held (seconds), 0 = not held
    this.xPressed = false;
    this.onConnect = null;    // (state) => {}  called when a controller appears
    this.onDisconnect = null; // (state) => {}
    this.onXButton = null;    // left X button pressed

    const cmf = new XRControllerModelFactory();
    const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
    const rayMat = new THREE.LineBasicMaterial({ color: 0x8fe3ff, transparent: true, opacity: 0.8 });
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.005, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffe08a }));

    this.controllers = [0, 1].map(i => {
      const ctrl = renderer.xr.getController(i);     // target-ray space: the laser
      const grip = renderer.xr.getControllerGrip(i); // grip space: the handle (the rod hangs here)
      const ray = new THREE.Line(rayGeo, rayMat);
      ray.scale.z = 1.5;
      ctrl.add(ray);
      const model = cmf.createControllerModel(grip);
      grip.add(model);
      const s = { i, ctrl, grip, ray, model, dot: dot.clone(), source: null, hand: '', panel: null, hit: null };
      s.dot.visible = false;
      scene.add(ctrl, grip, s.dot);
      ctrl.addEventListener('connected', e => {
        s.source = e.data;
        s.hand = e.data.handedness; // 'left' or 'right'
        this[s.hand] = s;
        if (this.onConnect) this.onConnect(s);
      });
      ctrl.addEventListener('disconnected', () => {
        this.leave(s);
        if (this[s.hand] === s) this[s.hand] = null;
        if (this.onDisconnect) this.onDisconnect(s);
        s.source = null; s.hand = '';
      });
      ctrl.addEventListener('selectstart', () => { if (s.hit) s.hit.panel.pointerDown(i, s.hit.uv); });
      ctrl.addEventListener('selectend', () => { if (s.panel) s.panel.pointerUp(i); });
      return s;
    });
  }

  /** Start passthrough MR. Must be called from a button press. */
  async enter() {
    const session = await navigator.xr.requestSession('immersive-ar', { optionalFeatures: ['local-floor'] });
    this.renderer.xr.setReferenceSpaceType('local-floor');
    await this.renderer.xr.setSession(session);
    this.session = session;
    session.addEventListener('end', () => { this.session = null; });
  }

  exit() { if (this.session) this.session.end(); }

  /** Show or hide the virtual controller models. */
  showModels(on) { for (const s of this.controllers) s.model.visible = on; }

  leave(s) {
    if (s.panel) s.panel.pointerLeave(s.i);
    s.panel = null; s.hit = null; s.dot.visible = false;
  }

  /** Call every frame while in MR. */
  update() {
    const panels = this.getPanels().filter(p => p.mesh.visible);
    const meshes = panels.map(p => p.mesh);
    let holdExit = false;
    for (const s of this.controllers) {
      if (!s.source) continue;
      const gp = s.source.gamepad;
      if (gp && gp.buttons[5] && gp.buttons[5].pressed) holdExit = true; // B or Y
      if (s.hand === 'left') {                                             // X: bring the panel in front of me
        const x = !!(gp && gp.buttons[4] && gp.buttons[4].pressed);
        if (x && !this.xPressed && this.onXButton) this.onXButton();
        this.xPressed = x;
      }
      // laser -> panel
      this.raycaster.setFromXRController(s.ctrl);
      const h = this.raycaster.intersectObjects(meshes, false)[0];
      if (h) {
        const panel = h.object.userData.panel;
        if (s.panel && s.panel !== panel) s.panel.pointerLeave(s.i);
        s.panel = panel;
        s.hit = { panel, uv: h.uv };
        panel.pointerMove(s.i, h.uv);
        s.ray.scale.z = h.distance;
        s.dot.visible = true;
        s.dot.position.copy(h.point);
      } else {
        if (s.panel) this.leave(s);
        s.ray.scale.z = 1.5;
      }
      // the right hand holds the rod: show its laser only while it points at a panel
      s.ray.visible = s.hand === 'left' || !!h;
    }
    // hold timer uses the real clock, so it works at any frame rate
    const now = performance.now() / 1000;
    if (!holdExit) this.holdStart = 0;
    else if (!this.holdStart) this.holdStart = now;
    else if (now - this.holdStart >= HOLD_EXIT_S) { this.holdStart = 0; this.exit(); }
  }
}

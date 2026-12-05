// WebXR passthrough (immersive-ar) for the Meta Quest 3 Browser: enter/exit, controllers, laser to panels.
// Adapted from hakak01/hip-fracture-vr (js/xr.js). Walking and snap-turning were removed:
// in mixed reality the virtual objects must stay locked to the real room.
// Quest controller buttons: [0] trigger, [1] grip, [3] stick press, [4] A/X, [5] B/Y; axes[2], axes[3] = thumbstick.
// Right trigger and A drive the rod calibration; the right thumbstick X turns the light post (rightStickX).
// Left grip button (squeeze) grabs the OR monitor.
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
    this.onRightTrigger = null; // right trigger pressed (not while its laser is on a panel)
    this.onAButton = null;      // right A button pressed
    this.rPrev = { trig: false, a: false };
    this.onLeftTrigger = null;  // left (probe hand) trigger pressed, laser not on a panel
    this.onLeftStick = null;    // left thumbstick pressed in (box mode: next knee position)
    this.lStickPrev = false;
    this.lPrev = false;
    this.swap = false;          // true: the roles are swapped (scope in the LEFT hand, probe in the RIGHT hand)
    this.leftLaserAlways = true;// false: the left laser shows only while it points at a panel (the probe is in that hand)
    this.rightTriggerHeld = false;  // right trigger held down, laser not on a panel
    this.rightStickX = 0;       // right thumbstick left/right, -1..1 (light post)
    this.onLeftSqueeze = null;  // (down: boolean, state) => {}  left grip button pressed / released
    this.leftTriggerHeld = false; // disease phase 3: probe-hand trigger held, laser not on a panel (the shaver runs)
    this.onLeftFlick = null;    // disease phase 3: probe-hand thumbstick pushed FORWARD (probe <-> shaver)
    this.flickArmed = true;     // the stick must come back to the middle before the next flick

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
        this.remap();
        if (this.onConnect) this.onConnect(s);
      });
      ctrl.addEventListener('disconnected', () => {
        this.leave(s);
        if (this.onDisconnect) this.onDisconnect(s);
        s.source = null;
        this.remap();
      });
      ctrl.addEventListener('selectstart', () => { if (s.hit) s.hit.panel.pointerDown(i, s.hit.uv); });
      ctrl.addEventListener('selectend', () => { if (s.panel) s.panel.pointerUp(i); });
      ctrl.addEventListener('squeezestart', () => { if (s.hand === 'left' && this.onLeftSqueeze) this.onLeftSqueeze(true, s); });
      ctrl.addEventListener('squeezeend', () => { if (s.hand === 'left' && this.onLeftSqueeze) this.onLeftSqueeze(false, s); });
      return s;
    });
  }

  /**
   * Give every connected controller its ROLE. 'right' = the scope hand, 'left' = the probe / pointer hand.
   * Normally the role is the real hand; with swap the two are exchanged. Call after changing `swap`.
   */
  remap() {
    this.left = this.right = null;
    for (const s of this.controllers) {
      s.hand = '';
      if (!s.source) continue;
      const h = s.source.handedness;   // the real hand
      s.hand = h !== 'left' && h !== 'right' ? h : this.swap ? (h === 'left' ? 'right' : 'left') : h;
      if (s.hand === 'left' || s.hand === 'right') this[s.hand] = s;
    }
    this.rPrev = { trig: false, a: false }; this.lPrev = false; this.xPressed = false;
  }

  setSwap(on) { if (this.swap !== !!on) { this.swap = !!on; this.remap(); } }

  /** Start passthrough MR. Must be called from a button press. */
  async enter() {
    // anchors: lets the registered knee stay on the real knee across MR sessions (Quest Browser)
    const session = await navigator.xr.requestSession('immersive-ar', { optionalFeatures: ['local-floor', 'anchors'] });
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

  /** Right trigger and A: call back once per press (on the press, not while held). */
  rightButtons(gp, onPanel) {
    const trig = !!(gp && gp.buttons[0] && gp.buttons[0].pressed);
    const a = !!(gp && gp.buttons[4] && gp.buttons[4].pressed);
    if (trig && !this.rPrev.trig && !onPanel && this.onRightTrigger) this.onRightTrigger();
    if (a && !this.rPrev.a && this.onAButton) this.onAButton();
    this.rPrev.trig = trig; this.rPrev.a = a;
    this.rightTriggerHeld = trig && !onPanel;   // held (not on a panel): the meniscus trace records while true
  }

  /** Vibrate a controller (intensity 0..1, duration ms). Ignored if not supported. */
  pulse(hand, intensity, ms) {
    const s = this[hand], h = s && s.source && s.source.gamepad && s.source.gamepad.hapticActuators;
    try { if (h && h[0]) h[0].pulse(intensity, ms); } catch (e) { /* no vibration here */ }
  }

  /** Call every frame while in MR. */
  update() {
    const panels = this.getPanels().filter(p => p.mesh.visible);
    const meshes = panels.map(p => p.mesh);
    let holdExit = false;
    this.rightStickX = 0;
    this.leftTriggerHeld = false;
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
      s.ray.visible = (s.hand === 'left' && this.leftLaserAlways) || !!h;
      if (s.hand === 'left') {   // probe hand trigger (not while its laser is on a panel)
        const t = !!(gp && gp.buttons[0] && gp.buttons[0].pressed);
        if (t && !this.lPrev && !h && this.onLeftTrigger) this.onLeftTrigger();
        this.lPrev = t;
        this.leftTriggerHeld = t && !h;
        // probe-hand thumbstick pushed forward (axes[3] < -0.8): probe <-> shaver (the scope hand's stick X stays the light post)
        const sy = gp && gp.axes.length > 3 ? gp.axes[3] || 0 : 0;
        if (sy < -0.8 && Math.abs(gp.axes[2] || 0) < 0.6 && this.flickArmed) { this.flickArmed = false; if (this.onLeftFlick) this.onLeftFlick(); }
        else if (Math.abs(sy) < 0.3) this.flickArmed = true;
        const st = !!(gp && gp.buttons[3] && gp.buttons[3].pressed);   // left thumbstick press (the right stick = light post)
        if (st && !this.lStickPrev && this.onLeftStick) this.onLeftStick();
        this.lStickPrev = st;
      }
      if (s.hand === 'right') {
        this.rightButtons(gp, !!h);
        this.rightStickX = gp && gp.axes.length > 2 ? gp.axes[2] || 0 : 0;
      }
    }
    // hold timer uses the real clock, so it works at any frame rate
    const now = performance.now() / 1000;
    if (!holdExit) this.holdStart = 0;
    else if (!this.holdStart) this.holdStart = now;
    else if (now - this.holdStart >= HOLD_EXIT_S) { this.holdStart = 0; this.exit(); }
  }
}

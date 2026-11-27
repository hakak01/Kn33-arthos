// The 7 pencil dots ("landmarks") marked ONCE on the scan, outside MR (phone or computer):
// press a dot's button, then tap that pencil dot on the 3D knee. A drag still turns the view; only a short tap marks.
// Points are saved in the scan file's own frame (metres), so they stay right in the viewer and in MR.
import * as THREE from 'three';
import { settings, changed } from './settings.js';

export const DOT_IDS = [1, 2, 3, 4, 5, 6, 7];
const DEFAULT_NAMES = ['Proximal femur (shaft)', 'Distal femur (shaft)', 'Lateral condyle of femur', 'Medial condyle of femur',
  'Lateral condyle of tibia', 'Medial condyle of tibia', 'Tibial tubercle'];
const BLUE = '#2f9bff', YELLOW = '#ffe14d';

/** Names of dots 1–7 and the ruler check ("Point 1 to point 2 = 50 mm") from landmarks.txt. */
export function parseNotes(txt) {
  const names = [...DEFAULT_NAMES];
  for (const m of String(txt || '').matchAll(/^\s*([1-7])\s*=\s*(.+?)\s*$/gm)) names[+m[1] - 1] = m[2];
  const r = String(txt || '').match(/point\s*(\d)\s*to\s*point\s*(\d)\s*=\s*([\d.]+)\s*mm/i);
  return { names, ruler: r ? { a: +r[1], b: +r[2], mm: parseFloat(r[3]) } : null };
}

/** Scan point of dot i (1..7) as [x,y,z] metres, or null if not marked. */
export function scanPoint(i) {
  const l = settings.landmarks[`l${i}`];
  return l && l.set ? l.p : null;
}

/** A round number label that always faces the camera. */
function numberSprite(text, color) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = color; g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#000'; g.font = 'bold 40px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 32, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.setScalar(0.007); // 7 mm
  s.renderOrder = 10;
  return s;
}

export class Landmarks {
  /** @param o { knee, camera, dom (canvas), names, ruler } */
  constructor(o) {
    Object.assign(this, o);
    this.armed = 0;                          // dot waiting for a tap (0 = none)
    this.raycaster = new THREE.Raycaster();
    this.raycaster.firstHitOnly = true;      // three-mesh-bvh: nearest hit only (fast)
    // markers live inside the scan, so they move with it (viewer and MR)
    this.markers = DOT_IDS.map(i => {
      const g = new THREE.Group();
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0015, 16, 10), new THREE.MeshBasicMaterial({ color: BLUE, depthTest: false }));
      ball.renderOrder = 9;
      const label = numberSprite(String(i), BLUE);
      label.position.set(0, 0.006, 0);
      g.add(ball, label);
      g.visible = false;
      this.knee.model.add(g);
      return { g, ball, label, labelArmed: numberSprite(String(i), YELLOW) };
    });
    this.markers.forEach(m => { m.labelArmed.position.copy(m.label.position); m.labelArmed.visible = false; m.g.add(m.labelArmed); });
    this.listenTaps();
    this.refresh();
  }

  // ---------- tap on the 3D knee ----------
  listenTaps() {
    let down = null;
    this.dom.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId }; });
    this.dom.addEventListener('pointerup', e => {
      const d = down; down = null;
      if (!d || !this.armed || d.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8 || performance.now() - d.t > 600) return; // a drag, not a tap
      this.pickAt(e.clientX, e.clientY);
    });
  }

  /** Mark the armed dot where the screen point (px) hits the scan. Returns true if it hit. */
  pickAt(px, py) {
    const r = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(((px - r.left) / r.width) * 2 - 1, -((py - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects(this.knee.meshes.map(m => m.mesh), false)[0];
    if (!hit) { this.setHint(`Missed the knee. Tap dot ${this.armed} on the bone.`); return false; }
    const p = this.knee.model.worldToLocal(hit.point.clone());
    settings.landmarks[`l${this.armed}`] = { set: true, p: p.toArray().map(x => +x.toFixed(6)) };
    // go on to the next dot not yet marked
    const next = DOT_IDS.find(i => i > this.armed && !scanPoint(i)) || DOT_IDS.find(i => !scanPoint(i)) || 0;
    this.armed = next;
    changed();
    return true;
  }

  arm(i) { this.armed = this.armed === i ? 0 : i; this.refresh(); }

  clearAll() {
    DOT_IDS.forEach(i => { settings.landmarks[`l${i}`] = { set: false, p: [0, 0, 0] }; });
    this.armed = 0;
    changed();
  }

  /** Distance between two marked dots on the scan (mm), or null. */
  distMM(a, b) {
    const p = scanPoint(a), q = scanPoint(b);
    return p && q ? Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * 1000 : null;
  }

  /** Ruler check line: dot a -> b on the scan vs the ruler. */
  scaleText() {
    if (!this.ruler) return 'Scale check: no "Point 1 to point 2 = __ mm" line in landmarks.txt.';
    const { a, b, mm } = this.ruler, d = this.distMM(a, b);
    if (d === null) return `Scale check: mark dots ${a} and ${b} to compare with the ruler (${mm} mm).`;
    const pc = (d / mm - 1) * 100;
    return `Scale check: dot ${a} → ${b} on the scan = ${d.toFixed(1)} mm, ruler ${mm} mm (${pc >= 0 ? '+' : ''}${pc.toFixed(1)} %). ` +
      'A difference of 1–2 mm here is normal (dot centre picking).';
  }

  setHint(t) { if (this.hintEl) this.hintEl.textContent = t; }

  // ---------- web page box ----------
  /** Build the buttons in the page box. els: { buttons, hint, scale, clear } */
  buildPage(els) {
    Object.assign(this, { hintEl: els.hint, scaleEl: els.scale });
    this.btns = DOT_IDS.map(i => {
      const b = document.createElement('button');
      b.onclick = () => this.arm(i);
      els.buttons.appendChild(b);
      return b;
    });
    els.clear.onclick = () => { if (confirm('Clear all 7 dots on the scan?')) this.clearAll(); };
    this.refresh();
  }

  /** Update markers and the page box after any change. */
  refresh() {
    DOT_IDS.forEach((i, k) => {
      const m = this.markers[k], p = scanPoint(i);
      m.g.visible = !!p;
      if (p) m.g.position.fromArray(p);
      const armed = this.armed === i;
      m.label.visible = !armed; m.labelArmed.visible = armed;
      m.ball.material.color.set(armed ? YELLOW : BLUE);
      if (this.btns) {
        this.btns[k].textContent = `${i}${p ? ' ✓' : ''}`;
        this.btns[k].title = this.names[k];
        this.btns[k].className = armed ? 'armed' : p ? 'done' : '';
      }
    });
    const n = DOT_IDS.filter(i => scanPoint(i)).length;
    this.setHint(this.armed ? `Now tap dot ${this.armed} (${this.names[this.armed - 1]}) on the 3D knee. Zoom in for accuracy.`
      : `${n} of 7 dots marked. Press a number, then tap that pencil dot on the knee (also to move a dot). ` +
        DOT_IDS.map(i => `${i} ${this.names[i - 1]}`).join(' · '));
    if (this.scaleEl) this.scaleEl.textContent = this.scaleText();
  }

}

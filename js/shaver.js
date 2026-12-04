// DISEASE PLAN phase 3: the probe hand as a SHAVER (maths: js/shavermath.js).
// - ShaverModel: the 4.5 mm shaver drawn on the probe rod (js/probe.js): room copy (grey tube + orange window mark) and the
//   scope copy (steel tube, side window, inner blade that spins while running; last 30 mm in detail).
// - Shaver: switch probe <-> shaver (Disease tab "Shaver" page, or push the probe-hand thumbstick forward), trigger = run.
//   The window bites the meniscus it faces (torn pieces first: they are pulled in faster); the cut is kept in a cut grid per
//   meniscus in its BUILT frame (it moves with the tissue: trace warp, box squash, moved torn pieces). js/parts.js uses it
//   for the stop rule / contact / box mode (menDist = max(meniscus, −cut)). The picture: the meniscus shader hides its
//   surface where it is cut (3D texture lookup, `_sb` attribute = built position) and the cut wall is made by surface nets in
//   16-cell blocks (only blocks a bite touched are rebuilt). Sound (motor, suction, chewing; Web Audio, no files), debris
//   in the saline (sucked into the window), buzz on the probe hand, rim result (kept / thin / cut through) for scoring later.
import * as THREE from 'three';
import { settings, changed as saveSettings } from './settings.js';
import { SHAVER, CutGrid, chunkCells, chunksOf, wallMesh, rimOf, rimText, biteDepth, biteSphere } from './shavermath.js';
import { SCOPE_LAYER } from './scope.js';
import { scopeLook } from './optics.js';
import { freeOfVertices } from './dentmath.js';
import { profileSampler, fromPolar } from './menwarp.js';
import { gradient } from './sdf.js';

const D2R = Math.PI / 180, KEYS = ['medial_meniscus', 'lateral_meniscus'];
const NAME = { medial_meniscus: 'Medial meniscus', lateral_meniscus: 'Lateral meniscus' };
const SHORT = { medial_meniscus: 'Medial', lateral_meniscus: 'Lateral' };

// ---------- meniscus shader patch (js/parts.js atlasLook adds it after the dent patch) ----------
// _sb = built position (xyz) + 1 for the cut wall / 0 for the meniscus surface. The cut texture holds per sample: R = cut
// value, G = meniscus distance, both as 0.5 ± v/(2·cap). Meniscus surface: hidden where cut (R < 0); wall: hidden outside
// the meniscus (G > 0). Both keep a little extra (BIAS) so they overlap at the edge instead of leaving a slit.
const BIAS = (0.06 / (SHAVER.capM * 1000)) * 0.5;   // 0.06 mm in texture units
const VERT_HEAD = 'attribute vec4 _sb;\nvarying vec4 vSb;';
const FRAG_HEAD = 'uniform highp sampler3D uCutTex;\nuniform vec3 uCutO, uCutS;\nuniform float uCutOn;\nvarying vec4 vSb;';
const FRAG_CUT = `#include <clipping_planes_fragment>
if (uCutOn > 0.5) {
  vec2 cm = texture(uCutTex, (vSb.xyz - uCutO) * uCutS).rg;
  if (vSb.w < 0.5 ? cm.r < 0.5 - ${BIAS.toFixed(5)} : cm.g > 0.5 + ${BIAS.toFixed(5)}) discard;
}`;

/** Uniforms for one meniscus material (kept in material.userData.shaveU). */
export function shaveUniforms() {
  const t = new THREE.Data3DTexture(new Uint8Array([255, 0]), 1, 1, 1);
  t.format = THREE.RGFormat; t.unpackAlignment = 1; t.needsUpdate = true;
  return { uCutTex: { value: t }, uCutO: { value: new THREE.Vector3() }, uCutS: { value: new THREE.Vector3(1, 1, 1) }, uCutOn: { value: 0 } };
}

/** The shader patch (a `before` for js/optics.js scopeLook; run after the dent patch). */
export function shaveBefore(U) {
  return sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_HEAD)
      .replace('#include <project_vertex>', 'vSb = _sb;\n#include <project_vertex>');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_HEAD)
      .replace('#include <clipping_planes_fragment>', FRAG_CUT);
  };
}

/** The `_sb` attribute of a meniscus geometry: its built positions (base), w = 0 (the meniscus surface). */
export function shaveAttr(geo, base) {
  const n = base.length / 3, a = new Float32Array(4 * n);
  for (let i = 0; i < n; i++) { a[4 * i] = base[3 * i]; a[4 * i + 1] = base[3 * i + 1]; a[4 * i + 2] = base[3 * i + 2]; }
  geo.setAttribute('_sb', new THREE.BufferAttribute(a, 4));
}

// ---------- the drawn shaver ----------
const UPV = new THREE.Vector3(0, 1, 0);
export class ShaverModel {
  /** grey = the probe's room material (turns red when tracking is lost), steel = its scope material. */
  constructor(grey, steel) {
    const R = SHAVER.R, half = SHAVER.winHalfDeg * D2R, wf = SHAVER.winFromEndM, wl = SHAVER.winLenM;
    // room copy (passthrough view): tube + round end + orange window mark
    this.room = new THREE.Group(); this.room.name = 'shaver (room)';
    this.roomLocal = new THREE.Group(); this.roomLocal.matrixAutoUpdate = false; this.room.add(this.roomLocal);
    this.rTube = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 1, 16, 1, true), grey);
    this.rDome = new THREE.Mesh(new THREE.SphereGeometry(R, 16, 8, 0, 2 * Math.PI, 0, Math.PI / 2), grey);
    this.rDome.position.y = -R;
    this.markMat = new THREE.MeshBasicMaterial({ color: 0xff8a2a });
    this.rMark = new THREE.Mesh(new THREE.BoxGeometry(0.0014, wl, 0.0006), this.markMat);
    this.rMark.position.set(R + 0.0002, -(wf + wl / 2), 0);
    this.roomLocal.add(this.rTube, this.rDome, this.rMark);
    // scope copy (scope layer only): local +Y = towards the end, +X = window, origin = the round end
    this.scope = new THREE.Group(); this.scope.name = 'shaver (scope view)';
    this.scopeLocal = new THREE.Group(); this.scopeLocal.matrixAutoUpdate = false; this.scope.add(this.scopeLocal);
    const S = this.parts = {};
    S.dome = new THREE.Mesh(new THREE.SphereGeometry(R, 28, 12, 0, 2 * Math.PI, 0, Math.PI / 2), steel);
    S.dome.position.y = -R;
    S.collar = new THREE.Mesh(new THREE.CylinderGeometry(R, R, wf - R, 32, 1, true), steel);
    S.collar.position.y = -(R + (wf - R) / 2);
    S.window = new THREE.Mesh(new THREE.CylinderGeometry(R, R, wl, 32, 1, true, Math.PI / 2 + half, 2 * Math.PI - 2 * half), steel);
    S.window.position.y = -(wf + wl / 2);
    S.rear = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 1, 32, 1, true), steel);   // window -> 30 mm
    S.shaft = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 1, 14, 1, true), steel);  // the rest of the shaft
    this.bladeMat = scopeLook(new THREE.MeshStandardMaterial({ color: 0xa8b0b6, metalness: 0.8, roughness: 0.32, side: THREE.DoubleSide }), 'plain');
    S.blade = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.84, R * 0.84, wl + 0.0006, 24, 1, true, 0, 2 * Math.PI * 0.55), this.bladeMat);
    S.blade.position.y = -(wf + wl / 2);
    S.core = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.72, R * 0.72, wl + 0.001, 16, 1, false), new THREE.MeshBasicMaterial({ color: 0x160b09 }));
    S.core.position.y = S.blade.position.y;
    for (const m of Object.values(S)) { m.layers.set(SCOPE_LAYER); this.scopeLocal.add(m); }
    this.spinA = 0;
  }

  /** Place both copies from the shaver frame (grip frame, js/shavermath.js shaverFrame). */
  place(sf) {
    const X = new THREE.Vector3(...sf.n), Y = new THREE.Vector3(...sf.d), Z = X.clone().cross(Y);
    const M = new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(...sf.end);
    this.roomLocal.matrix.copy(M); this.scopeLocal.matrix.copy(M);
    const R = SHAVER.R, L = Math.hypot(...sf.end.map((x, i) => x - sf.base[i])), back = SHAVER.winFromEndM + SHAVER.winLenM;
    const seg = (m, y0, y1) => { m.position.y = -(y0 + y1) / 2; m.scale.y = Math.max(1e-5, y1 - y0); };   // y0..y1 = mm behind the end
    seg(this.rTube, R, L);
    const v = Math.min(SHAVER.viewM, L);
    seg(this.parts.rear, back, v);
    seg(this.parts.shaft, v, Math.max(v + 1e-4, L));
    this.roomLocal.updateMatrixWorld(true); this.scopeLocal.updateMatrixWorld(true);
  }

  /** The inner blade turns while running (oscillating shavers turn back and forth; a steady turn reads the same). */
  spin(dt, running) {
    if (!running) return;
    this.spinA = (this.spinA + dt * 2 * Math.PI * 6) % (2 * Math.PI);
    this.parts.blade.rotation.y = this.spinA;
  }

  /** Window mark colour in the room view: orange = off, green = running, red = cutting. */
  mark(state) { this.markMat.color.setHex(state === 'cut' ? 0xff3030 : state === 'run' ? 0x3fe07a : 0xff8a2a); }
}

// ---------- sound (Web Audio, made here: no sound files) ----------
class ShaverSound {
  constructor() { this.ac = null; this.nodes = null; }

  /** Call from a click (Enter MR): browsers start audio only after a user gesture. */
  unlock() {
    try {
      if (!this.ac) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; this.ac = new AC(); this.build(); }
      if (this.ac.state === 'suspended') this.ac.resume();
    } catch (e) { console.warn('shaver sound off', e); this.ac = null; }
  }

  build() {
    const ac = this.ac, out = ac.createGain();
    out.gain.value = 0; out.connect(ac.destination);
    const noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate), d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = () => { const s = ac.createBufferSource(); s.buffer = noise; s.loop = true; s.start(); return s; };
    // motor hum (sawtooth through a low-pass)
    const motor = ac.createOscillator(), mLp = ac.createBiquadFilter(), mG = ac.createGain();
    motor.type = 'sawtooth'; motor.frequency.value = 95; mLp.type = 'lowpass'; mLp.frequency.value = 900; mG.gain.value = 0.35;
    motor.connect(mLp).connect(mG).connect(out); motor.start();
    // suction hiss (band-passed noise)
    const hiss = ac.createBiquadFilter(), hG = ac.createGain();
    hiss.type = 'bandpass'; hiss.frequency.value = 2400; hiss.Q.value = 0.8; hG.gain.value = 0.18;
    src().connect(hiss).connect(hG).connect(out);
    // chewing: lower noise, pulsed by the blade passing the window (14 Hz)
    const chew = ac.createBiquadFilter(), cG = ac.createGain(), lfo = ac.createOscillator(), lfoG = ac.createGain();
    chew.type = 'bandpass'; chew.frequency.value = 650; chew.Q.value = 1.2; cG.gain.value = 0;
    lfo.frequency.value = 14; lfoG.gain.value = 0; lfo.connect(lfoG).connect(cG.gain); lfo.start();
    src().connect(chew).connect(cG).connect(out);
    this.nodes = { out, motor, cG, lfoG };
  }

  /** running: motor on; load 0..1: how hard it is cutting now. */
  set(running, load) {
    const n = this.nodes;
    if (!n) return;
    const t = this.ac.currentTime, vol = settings.shaver.sound ? settings.shaver.vol / 100 : 0, on = running ? vol : 0;
    n.out.gain.setTargetAtTime(on * 0.5, t, 0.03);
    n.motor.frequency.setTargetAtTime(95 - 18 * load, t, 0.05);      // the motor slows a little under load
    n.cG.gain.setTargetAtTime(0.5 * load, t, 0.04);
    n.lfoG.gain.setTargetAtTime(0.45 * load, t, 0.04);
  }
}

// ---------- debris: meniscus bits in the saline (scan frame, scope layer) ----------
const MAXD = 260;
class Debris {
  constructor(parent) {
    const geo = new THREE.IcosahedronGeometry(1, 0);
    const mat = scopeLook(new THREE.MeshStandardMaterial({ color: 0xf2ede4, roughness: 0.6, metalness: 0 }), 'plain');
    this.mesh = new THREE.InstancedMesh(geo, mat, MAXD);
    this.mesh.name = 'shaver debris';
    this.mesh.layers.set(SCOPE_LAYER);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    parent.add(this.mesh);
    this.p = []; this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._v = new THREE.Vector3();
  }

  /** k bits near point at (scan frame, m), thrown out along dir. */
  spawn(at, dir, k) {
    for (let i = 0; i < k && this.p.length < MAXD; i++) {
      const r = () => (Math.random() - 0.5) * 0.002;
      this.p.push({ x: [at[0] + r(), at[1] + r(), at[2] + r()], v: dir.map(x => x * (0.002 + Math.random() * 0.004) + (Math.random() - 0.5) * 0.003),
        s: 0.00012 + Math.random() * 0.00028, age: 0, life: 2.5 + Math.random() * 2, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 8,
        free: Math.random() < 0.35 });                                 // about a third escape the suction and float in the saline
    }
  }

  /** Move the bits: sucked into the window w (scan frame) while running, else they drift and fade. */
  update(dt, w, running) {
    const keep = [];
    for (const b of this.p) {
      b.age += dt; b.rot += b.spin * dt;
      if (running && w && !b.free) {
        const d = b.x.map((x, i) => w[i] - x), L = Math.hypot(...d);
        if (L < 0.0007 && b.age > 0.25) continue;                     // gone into the window
        const sp = 0.012 * Math.min(1, 0.003 / L);                    // faster near the window
        b.v = b.v.map((v, i) => v + (d[i] / L * sp - v) * Math.min(1, 6 * dt));
      } else b.v = b.v.map(v => v * Math.max(0, 1 - 1.5 * dt));
      b.x = b.x.map((x, i) => x + b.v[i] * dt);
      if (b.age < b.life) keep.push(b);
    }
    this.p = keep;
    const M = this._m, q = this._q, s = this._s;
    this.p.forEach((b, i) => {
      const f = Math.min(1, (b.life - b.age) / 0.5);                 // shrink away at the end of its life
      q.setFromAxisAngle(this._v.set(0.3, 1, 0.5).normalize(), b.rot);
      M.compose(this._v.set(...b.x), q, s.set(b.s * f, b.s * 0.6 * f, b.s * f));
      this.mesh.setMatrixAt(i, M);
    });
    this.mesh.count = this.p.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() { this.p = []; this.mesh.count = 0; }
}

// ---------- the shaver: cutting, picture, panel ----------
export class Shaver {
  /** @param ctx { parts, probe (js/probe.js), disease (js/disease.js), probeOK(), trigger() (probe-hand trigger held, not on
   *   a panel), toScan() -> Matrix4 room->scan | null, haptic(role, k, ms), changed() (panel redraw), renderer (optional) } */
  constructor(ctx) {
    Object.assign(this, ctx);
    this.st = {};              // meniscus key -> cut state { G, bytes, tex, src, chunks, dirty, ... }
    this.sound = new ShaverSound();
    this.debris = null;
    this.depth = 0;            // cut depth now (m), grows while the window stays on tissue
    this.running = false;
    this.bite = null;          // { key, torn } this frame, or null
    this.dwell = null;         // where the window stopped (scan frame): held still there = the cut goes on deeper
    this.buzzT = 0;
    this.caseSig = '';         // disease case + reset count: a new case starts with whole menisci
    this.last = '';            // last event, for the panel
    this.facing = '';          // what the window faces now (for the panel)
  }

  get on() { return !!settings.shaver.on; }

  /** Probe hand: probe hook <-> shaver. */
  setOn(on) {
    settings.shaver.on = !!on; saveSettings();
    if (on) this.prepareAll();
    this.last = on ? 'Shaver in the probe hand (trigger = run)' : 'Probe hook in the probe hand';
    this.changed();
  }
  toggle() { this.setOn(!this.on); }

  /** Turn the window about the shaft by deg (setting, saved). */
  turnWindow(deg) { settings.shaver.winDeg = ((settings.shaver.winDeg + deg) % 360 + 360) % 360; saveSettings(); this.changed(); }

  /** Make the cut grids of both menisci (once the atlas is loaded). */
  prepareAll() { for (const k of KEYS) this.prepare(k); }

  /** Cut grid + texture of one meniscus (built frame), or null when the atlas is not there yet. */
  prepare(key) {
    if (this.st[key]) return this.st[key];
    const P = this.parts, mesh = P.atlas && P.atlasMeshes[key], base = P.menBase[key], U = mesh && mesh.material.userData.shaveU;
    if (!mesh || !base || !U || !P.atlasSdf) return null;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < base.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], base[i + a]); hi[a] = Math.max(hi[a], base[i + a]); }
    const G = new CutGrid(lo.map(v => v - SHAVER.marginM), hi.map(v => v + SHAVER.marginM));
    G.setMen((x, y, z) => P.menDistBuilt(key, [x, y, z]));
    const bytes = G.bytes(), [nx, ny, nz] = G.n;
    const tex = new THREE.Data3DTexture(bytes, nx, ny, nz);
    tex.format = THREE.RGFormat; tex.type = THREE.UnsignedByteType; tex.unpackAlignment = 1;
    tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
    const src = new THREE.Data3DTexture(bytes, nx, ny, nz);   // never drawn: only its bytes are copied (a part at a time)
    src.format = THREE.RGFormat; src.type = THREE.UnsignedByteType; src.unpackAlignment = 1;
    U.uCutTex.value = tex;
    U.uCutO.value.set(G.o[0] - G.h / 2, G.o[1] - G.h / 2, G.o[2] - G.h / 2);
    U.uCutS.value.set(1 / (G.h * nx), 1 / (G.h * ny), 1 / (G.h * nz));
    U.uCutOn.value = 0;
    const man = P.atlas.menisci && P.atlas.menisci[key], F = man && man.frame;
    const st = this.st[key] = { key, G, bytes, tex, src, U, chunks: new Map(), dirty: new Set(), texBox: null, texT: 0, ver: '',
      prof: man ? profileSampler(man.profile) : null, F, rim: null, rimDirty: false };
    P.menCut[key] = G;
    return st;
  }

  /** Whole menisci again (new case, Reset). */
  reset() {
    for (const st of Object.values(this.st)) {
      st.G.reset(); st.G.bytes(st.bytes); st.tex.needsUpdate = true; st.texBox = null;
      st.U.uCutOn.value = 0; st.rim = null;
      for (const c of st.chunks.values()) this.dropChunk(c);
      st.chunks.clear(); st.dirty.clear();
    }
    if (this.debris) this.debris.clear();
    this.depth = 0; this.last = ''; this.changed();
  }

  /** Total removed (mm³) over both menisci. */
  removedMM3() { return Object.values(this.st).reduce((s, x) => s + x.G.removedMM3(), 0); }

  /** Built point (and torn or not) of the meniscus tissue at scan point p (current frame). */
  builtOf(key, p) {
    const D = this.disease, T = D && D.tear && D.key === key ? D.tear : null;
    if (T) { const t = T.tissueAt(p); return { b: t.b, torn: T.tornAt(t.b) }; }
    const w = this.parts.menWarp[key];
    return { b: w ? w.invert(p) : p, torn: false };
  }

  /** Every frame in MR, after the instruments moved (before the dent and the scope picture). */
  update(dt) {
    const P = this.parts, D = this.disease;
    const sig = D ? `${settings.disease.caseId}|${D.resetN || 0}|${D.tear ? 1 : 0}` : '';
    if (sig !== this.caseSig) { if (this.caseSig) this.reset(); this.caseSig = sig; }
    if (!this.debris && P.group) this.debris = new Debris(P.group);
    const on = this.on, M = on && P.atlasOn() && P.sdf ? this.toScan() : null, live = on && this.probeOK();
    this.running = live && !!this.trigger();
    this.bite = null; this.facing = '';
    let w = null;
    if (on && M) {
      if (Object.keys(this.st).length < 2) this.prepareAll();
      if (live) w = this.cutStep(dt, M);
    } else this.depth = 0;
    const load = this.bite ? Math.min(1, this.depth / SHAVER.depthM) : 0;
    this.sound.set(this.running, load);
    if (this.probe.shaverModel) { this.probe.shaverModel.spin(dt, this.running); this.probe.shaverModel.mark(this.bite ? 'cut' : this.running ? 'run' : ''); }
    if (this.bite && settings.disease.buzz && (this.buzzT -= dt) <= 0) { this.buzzT = 0.08; this.haptic('left', 0.12 + 0.3 * load, 25); }
    if (this.debris) this.debris.update(dt, w, this.running && settings.shaver.debris);
    for (const st of Object.values(this.st)) this.sync(st);
  }

  /** The window vs the menisci: bite when running, facing and close. Returns the window centre (scan frame) or null. */
  cutStep(dt, M) {
    const P = this.parts, s = this.probe.shaverWorld();
    const w = s.win.applyMatrix4(M).toArray(), n = s.n.transformDirection(M).toArray();
    let best = null;
    for (const key of KEYS) {
      const st = this.st[key], mesh = P.atlasMeshes[key];
      if (!st || !mesh || !mesh.layers.mask) continue;              // hidden (Parts tab): nothing to cut
      const d = P.menDistKey(key, w[0], w[1], w[2]);
      if (!best || d < best.d) best = { key, d, st };
    }
    if (!best || best.d > SHAVER.deepMaxM + 0.002) { this.depth = 0; this.dwell = null; return w; }
    const f = (x, y, z) => P.menDistKey(best.key, x, y, z), g = gradient(f, w, 0.0004);   // outward normal of the meniscus
    const facing = -(n[0] * g[0] + n[1] * g[1] + n[2] * g[2]) > SHAVER.faceCos;
    this.facing = `${facing ? 'faces' : 'is turned away from'} the ${NAME[best.key].toLowerCase()} (${(best.d * 1000).toFixed(1)} mm)`;
    // in contact: tissue within the suction's reach now, or the window rests on the meniscus as it was (the real silicone
    // meniscus is not cut: it stops the hand, so the cut must be able to go on in front of the window)
    const wb = this.builtOf(best.key, w).b, dOrig = P.menDistBuilt(best.key, wb);
    const touching = facing && (best.d < SHAVER.reachM + this.depth || dOrig < SHAVER.reachM);
    const dw = this.dwell, still = !!dw && Math.hypot(w[0] - dw[0], w[1] - dw[1], w[2] - dw[2]) < SHAVER.dwellM;
    if (!still) this.dwell = w;                                       // held still = cut on deeper (slower)
    const ahead = w.map((x, i) => x + n[i] * 0.0005), at = touching ? this.builtOf(best.key, ahead) : null;
    this.depth = biteDepth(this.depth, dt, this.running, touching, !!(at && at.torn), still);
    if (this.depth > 0 && at) {
      const sph = biteSphere(w, n, this.depth);
      const c = sph.c.map((x, i) => wb[i] + (x - w[i]));             // the bite in the built frame (local move only)
      const st = best.st, G = st.G, got = G.bite(c, sph.r);
      const reach = sph.r + G.cap, lo = c.map((x, i) => Math.max(0, Math.floor((x - reach - G.o[i]) / G.h))),
        hi = c.map((x, i) => Math.min(G.n[i] - 1, Math.ceil((x + reach - G.o[i]) / G.h)));
      G.bytes(st.bytes, [...lo, ...hi]);
      st.texBox = st.texBox ? [0, 1, 2].map(a => Math.min(st.texBox[a], lo[a])).concat([0, 1, 2].map(a => Math.max(st.texBox[a + 3], hi[a]))) : [...lo, ...hi];
      const rIn = sph.r + G.h, clo = c.map((x, i) => Math.floor((x - rIn - G.o[i]) / G.h)), chi = c.map((x, i) => Math.ceil((x + rIn - G.o[i]) / G.h));
      for (const ch of chunksOf(G, clo, chi)) st.dirty.add(ch.join(','));
      st.U.uCutOn.value = 1;
      if (got > 0) {
        st.rimDirty = true; st.rimT = performance.now();
        this.bite = { key: best.key, torn: at.torn };
        this.last = `Cutting the ${NAME[best.key].toLowerCase()}${at.torn ? ' (torn piece)' : ''}`;
        if (this.debris && settings.shaver.debris) this.debris.spawn(sph.c.map((x, i) => x + n[i] * sph.r * 0.8), n.map(x => -x), Math.min(4, 1 + Math.floor(got / 12)));
      }
    }
    return w;
  }

  /** Upload the changed part of the texture, rebuild changed wall blocks (about 3 ms at most per frame), move the wall. */
  sync(st) {
    const now = performance.now();
    if (st.texBox && now - st.texT > 40) {
      const b = st.texBox;
      st.texT = now; st.texBox = null;
      if (this.renderer) {   // only the changed block (texSubImage3D; the first time three.js sends the whole texture first)
        const box = new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3] + 1, b[4] + 1, b[5] + 1));
        this.renderer.copyTextureToTexture(st.src, st.tex, box, new THREE.Vector3(b[0], b[1], b[2]));
      } else st.tex.needsUpdate = true;
    }
    const t0 = performance.now();
    for (const id of st.dirty) {
      if (performance.now() - t0 > 3) break;
      st.dirty.delete(id);
      this.buildChunk(st, id);
    }
    if (st.rimDirty && st.prof && performance.now() - st.rimT > 250) {   // rim: a quarter second after the last bite
      st.rimDirty = false;
      st.rim = rimOf(st.G, st.prof, (th, r, h) => fromPolar(st.F, [th, r, h]));
      this.changed();
    }
    // the wall follows the meniscus (trace warp, box squash, moved torn piece)
    const D = this.disease, ver = `${this.parts.menVersion}|${D && D.tear && D.key === st.key ? D.sig() : ''}`;
    if (ver !== st.ver) { st.ver = ver; for (const c of st.chunks.values()) this.placeChunk(st, c); }
  }

  /** (Re)make one block of the cut wall. */
  buildChunk(st, id) {
    const old = st.chunks.get(id);
    if (old) { this.dropChunk(old); st.chunks.delete(id); }
    const W = wallMesh(st.G, chunkCells(st.G, id.split(',').map(Number)));
    if (!W.index.length) return;
    const mesh0 = this.parts.atlasMeshes[st.key], geo = new THREE.BufferGeometry(), n = W.n;
    const sb = new Float32Array(4 * n);
    for (let i = 0; i < n; i++) { sb[4 * i] = W.pos[3 * i]; sb[4 * i + 1] = W.pos[3 * i + 1]; sb[4 * i + 2] = W.pos[3 * i + 2]; sb[4 * i + 3] = 1; }
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(W.pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(W.normal, 3));
    geo.setAttribute('_sb', new THREE.BufferAttribute(sb, 4));
    const fr = st.F;
    geo.setAttribute('_free', new THREE.BufferAttribute(fr ? freeOfVertices(W.pos, fr.c, fr.u) : new Float32Array(n).fill(1), 1));
    geo.setIndex(new THREE.BufferAttribute(W.index, 1));
    const mesh = new THREE.Mesh(geo, mesh0.material);
    mesh.name = 'cut wall ' + st.key + ' ' + id;
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.layers.mask = mesh0.layers.mask;
    mesh0.add(mesh);
    const c = { id, mesh, b: W.pos };
    st.chunks.set(id, c);
    this.placeChunk(st, c);
  }

  /** Wall block vertices: built -> where the tissue is now (trace warp, moved torn piece, box squash). */
  placeChunk(st, c) {
    const P = this.parts, D = this.disease, T = D && D.tear && D.key === st.key ? D.tear : null, warp = P.menWarp[st.key] || null;
    const pos = c.mesh.geometry.attributes.position, a = pos.array, b = c.b, moved = T && T.moved();
    for (let i = 0; i < b.length; i += 3) {
      const q = [b[i], b[i + 1], b[i + 2]];
      let p = T ? T.toCur(q) : warp ? warp.apply(q) : q;
      if (moved) p = T.movePoint(p, T.weights(q).slice());
      a[i] = p[0]; a[i + 1] = p[1]; a[i + 2] = p[2];
    }
    if (P.menSquashed && P.squashPts) P.squashPts(a);
    pos.needsUpdate = true;
    c.mesh.layers.mask = P.atlasMeshes[st.key].layers.mask;
  }

  dropChunk(c) { c.mesh.removeFromParent(); c.mesh.geometry.dispose(); }

  /** Wall blocks now (tests). */
  wallStats() {
    let blocks = 0, tris = 0;
    for (const st of Object.values(this.st)) for (const c of st.chunks.values()) { blocks++; tris += c.mesh.geometry.index.count / 3; }
    return { blocks, tris };
  }

  // ---------- text ----------
  /** Panel view: { title, lines (array), color }. */
  view() {
    const P = this.parts, s = settings.shaver, out = { color: '#9fe0ff', lines: [] };
    out.title = this.on ? 'Probe hand: SHAVER (4.5 mm)' : 'Probe hand: PROBE HOOK';
    if (!this.on) { out.lines.push('Switch to the shaver with the button above, or push the probe-hand thumbstick FORWARD.'); return out; }
    if (!P.atlasOn()) { out.lines.push('ATLAS view is off (Parts tab): nothing to cut.'); out.color = '#ffc04d'; return out; }
    if (!settings.probe.on) { out.lines.push('Probe is OFF (Probe tab): switch it on to use the shaver.'); out.color = '#ffc04d'; }
    out.lines.push(this.bite ? `CUTTING the ${NAME[this.bite.key].toLowerCase()}${this.bite.torn ? ' (torn piece: goes faster)' : ''}`
      : this.running ? 'RUNNING' + (this.facing ? `: window ${this.facing}` : '') : 'Stopped (trigger = run)' + (this.facing ? ` · window ${this.facing}` : ''));
    if (this.bite) out.color = '#ff9b6b'; else if (this.running) out.color = '#3fe07a';
    const parts = KEYS.filter(k => this.st[k] && this.st[k].G.any).map(k => `${SHORT[k]} ${this.st[k].G.removedMM3().toFixed(0)} mm³ (${this.st[k].G.removedPct().toFixed(1)} %)`);
    out.lines.push(parts.length ? 'Removed: ' + parts.join(' · ') : 'Removed: nothing yet');
    for (const k of KEYS) if (this.st[k] && this.st[k].rim && this.st[k].rim.status !== 'none') out.lines.push(`${SHORT[k]}: ${rimText(this.st[k].rim)}`);
    return out;
  }

  /** Rim results (phase 5 scoring): { key: rimOf result } of the shaved menisci. */
  rims() { const o = {}; for (const k of KEYS) if (this.st[k] && this.st[k].rim) o[k] = this.st[k].rim; return o; }

  /** Lines for the OR monitor. */
  monitorLines() {
    if (!this.on) return [];
    const out = [this.bite ? 'SHAVER: cutting' : this.running ? 'SHAVER: running' : 'SHAVER'];
    for (const k of KEYS) {
      const r = this.st[k] && this.st[k].rim;
      if (r && r.status === 'cut') out.push(`${SHORT[k]} rim CUT THROUGH`);
      else if (r && r.status === 'thin') out.push(`${SHORT[k]} rim thin: ${r.narrowMM.toFixed(1)} mm`);
    }
    return out;
  }

  /** One line for the debug box. */
  debugLine() {
    if (!this.on) return 'Shaver off (probe hook)';
    return `Shaver: ${this.bite ? 'cutting' : this.running ? 'running' : 'stopped'} · depth ${(this.depth * 1000).toFixed(1)} mm · removed ${this.removedMM3().toFixed(0)} mm³ · wall ${this.wallStats().tris} tris`;
  }
}


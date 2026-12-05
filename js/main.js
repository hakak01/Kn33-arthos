// Knee arthroscopy MR simulator: start-up and frame loop.
// Outside MR: 3D viewer of the knee scan; tap to mark the 7 pencil dots on it (js/landmarks.js).
// In MR (Quest 3 passthrough): virtual rod on the right controller (calibrated tip + direction, or manual sliders),
// smoothed by a One Euro filter; registration of the scan to the real knee (js/registration.js); a 7-tab panel;
// the arthroscope view (30° lens at the rod tip) on a virtual OR monitor (js/scope.js), which never enters bone
// (Phase 1 stop rule: joint SDF, js/sdf.js, built by tools/parts/sdf.mjs). Phase 2: atlas knee (Open Knee(s)) fitted
// to the Sawbones (tools/parts/atlas.mjs -> models/atlas), meniscus trace (js/meniscus.js). Phase 5: the scope look
// (settings.look) is tuned on tune.html (js/tune.js) against the user's screenshots; Import JSON also loads a look preset.
// Phase 6: speed (js/perf.js: 72 Hz, fps meter, Auto speed steps, shader warm-up) + timed 9-stop diagnostic tour (js/tour.js).
// Step 8: accuracy check (js/check.js, panel tab Check): touch the dots again vs the saved registration, drift, pivot check.
// Probe phase 3: both instruments follow their grips through js/track.js (One Euro filter each + tracking guard: frozen,
// red, buzz and warnings when a controller is lost; raw data for calibration / registration / checks only while trusted).
// Probe phase 4: js/contact.js checks the probe (tip, hook, shaft) and the scope sheath against the atlas bone, cartilage
// and menisci: buzz on touch, cartilage-scuff count + monitor flash (Probe tab -> "Contact + scuffs…").
// Probe phase 5: the probe hook is drawn in the scope picture (metal, true scale, js/probe.js), pushes soft tissue aside
// (js/soft.js), and the atlas menisci dent / lift under it (js/dent.js).
// Probe phase 6: triangulation metrics + timed 5-target triangulation drill (js/tri.js, Probe tab -> "Triangulation…").
// DISEASE PLAN phase 1: meniscal tears (js/disease.js, tab Disease): a torn atlas meniscus; the probe hook moves the torn pieces.
// DISEASE PLAN phase 2: ACL pathology (js/acl.js, Disease tab ACL page): torn ACL shapes; the hook tests tension (taut / lax).
// DISEASE PLAN phase 3: the probe hand as a 4.5 mm SHAVER (js/shaver.js, Disease tab Shaver page): trigger = run, removes meniscus.
// All lengths in metres; the user sees mm.
import * as THREE from 'three';
import * as S from './settings.js';
import { loadKnee, makeOrbit, frameKnee, kneeToViewer, kneeToRoom, setKneeLook } from './viewer.js';
import { XRSystem, arSupported } from './xr.js';
import { Rod, ROD_PARAMS, setRodParam } from './rod.js';
import { Debug, mm } from './debug.js';
import { Calibrator, calibSummary } from './calibration.js';
import { Probe, probeSummary, LiveWander } from './probe.js';
import { ShaftCal } from './shaftcal.js';
import { ProbeChecker } from './probecheck.js';
import { InstrumentTrack } from './track.js';
import { makeMenu, fmtParam } from './menu.js';
import { Landmarks, parseNotes, DOT_IDS, scanPoint } from './landmarks.js';
import { Registrar, regSummary } from './registration.js';
import { Scope, postClock } from './scope.js';
import { Parts } from './parts.js';
import { MeniscusTrace } from './meniscus.js';
import { Tour } from './tour.js';
import { Speed } from './perf.js';
import { Checker, checkSummary } from './check.js';
import { Contact } from './contact.js';
import { Dent } from './dent.js';
import { Triangulation } from './tri.js';
import { Disease } from './disease.js';
import { AclDisease } from './acl.js';
import { Shaver } from './shaver.js';
import { swapHands } from './hands.js';
import { BoxMode } from './boxmode.js';
import { tibiaFrame } from './boxmath.js';
import { KneePose } from './kneepose.js';
import { effective } from './probemath.js';
import { CalNew, COL as CN_COL } from './calnew.js';

const APP_VERSION = 'v29.0 · Calibration OLD / NEW (Calib tab): NEW = 5 s pivot in dimple A + tube slide; Compare page';
const KNEE_URL = 'models/knee.glb';
const $ = id => document.getElementById(id);
const NOTES_SRC = `landmarks.txt + ${S.GRIP_TO_FRONT_M * 1000} mm grip-to-front`;

// ---------- renderer, scene, camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
$('stage').appendChild(renderer.domElement);

const BG = new THREE.Color(0x0f1a20);
const scene = new THREE.Scene();
scene.background = BG;
scene.add(new THREE.HemisphereLight(0xffffff, 0x404850, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(1, 2, 1.5);
scene.add(sun);

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.01, 20);
const controls = makeOrbit(camera, renderer.domElement);
const debug = new Debug($('debug'));
const clock = new THREE.Clock();
const tmp = new THREE.Vector3();

// ---------- settings ----------
S.load();
// v29.0: NEW calibration method next to the old one (own localStorage key). Loaded now, so the instruments are built with
// the values of the chosen mode. The hand functions are only called in MR (everything they use exists by then).
const calNew = new CalNew({
  grip: role => trustedGrip(role),
  held: role => (role === 'right' ? xr.rightTriggerHeld : xr.leftTriggerHeld),
  tipDir: inst => {   // RAW room tip + rod direction of the live instrument
    const g = trustedGrip(inst === 'scope' ? 'right' : 'left');
    if (!g) return null;
    const tip = (inst === 'scope' ? rod.tipLocal(new THREE.Vector3()) : probe.tipLocal(new THREE.Vector3())).applyQuaternion(g.quaternion).add(g.position);
    const dir = (inst === 'scope' ? new THREE.Vector3(0, 0, -1).applyQuaternion(rod.aim.quaternion) : probe.dir.clone()).applyQuaternion(g.quaternion);
    return { tip: tip.toArray(), dir: dir.toArray() };
  },
  regT: () => reg.T,
  scanPoint: i => scanPoint(i),
  names: () => notes.names,
  haptic: (role, k, ms) => xr.pulse(role, k, ms),
});
calNew.load();   // its onChange (panel redraw) is set below, once the panel exists
let notesLengthM = null;                                // rod length written in landmarks.txt + grip-to-front (metres)
let notesVisibleM = null;                               // the landmarks.txt length itself: controller front -> tip
let rodSource = S.info.saved ? 'saved in this browser' : 'default';
let notes = parseNotes('');                             // dot names + ruler check from landmarks.txt

/** Read "Controller to rod tip length = ___ mm" from landmarks.txt. */
async function readNotes() {
  try {
    const txt = await (await fetch('landmarks.txt', { cache: 'no-store' })).text();
    notes = parseNotes(txt);
    const m = txt.match(/rod tip length\s*=\s*([\d.]+)\s*mm/i);
    const v = m ? parseFloat(m[1]) : NaN;
    // landmarks.txt is measured from the controller front; the virtual rod starts at the grip point
    if (Number.isFinite(v) && v > 0) {
      notesLengthM = (v + S.GRIP_TO_FRONT_M * 1000) / 1000; // mm sum first: no 0.16499…
      notesVisibleM = v / 1000;
    }
  } catch (e) { console.warn('landmarks.txt not read', e); }
}

function resetRod() {
  S.settings.rod = S.defaults().rod;
  if (notesLengthM) S.settings.rod.lengthM = notesLengthM;
  rodSource = notesLengthM ? NOTES_SRC : 'default, landmarks.txt blank';
  S.changed();
}

// ---------- the rod and the XR system ----------
const rod = new Rod();
let panel = null;           // headset panel (js/menu.js)
let knee = null;            // { group, sizeM, triangles }
let landmarks = null;       // dots on the scan (page picking + markers), after the knee loads
let placeFrames = 0;        // frames to wait before placing the panel in front of the headset
let kneeFloat = false;      // not registered: knee shown floating in front of me (size check)

// The rod hangs on a "mount" that follows the right grip, smoothed by the One Euro filter and frozen when tracking is
// lost (js/track.js). Calibration, registration and the checks read the RAW grip, only while it is trusted.
const rodMount = new THREE.Group();
rodMount.visible = false;
rodMount.add(rod.group);
scene.add(rodMount);

// second instrument: probe hook on a mount that follows the LEFT (probe hand) grip (own One Euro filter, phase 3).
const probe = new Probe();
const probeMount = new THREE.Group();
probeMount.visible = false;
probeMount.add(probe.group);
scene.add(probeMount);

// probe phase 3: smoothing + tracking-loss guard for both instruments. Roles: 'right' = scope hand, 'left' = probe hand.
const rodTrack = new InstrumentTrack('Scope', rodMount);
const probeTrack = new InstrumentTrack('Probe', probeMount);
const poseFilter = rodTrack.filter;   // old name (tests)
/** Raw grip of a role, or null when not tracked or (guard on) not trusted this frame. */
const trustedGrip = role => {
  const tr = role === 'right' ? rodTrack : probeTrack, s = xr[role];
  return s && tr.src === s ? tr.trusted(S.settings.track.guard) : s && s.grip.visible && !S.settings.track.guard ? s.grip : null;
};

// the arthroscope: camera + light at the rod tip, picture on the OR monitor
const scope = new Scope({ renderer, scene, rod });
const parts = new Parts();   // inside parts from the second scan (loaded after the knee)
const kneePose = new KneePose(parts);   // box mode step 3: knee positions (femur + patella move, tibia stays)
scope.onTouch = () => xr.pulse('right', 0.5, 30);   // short buzz when the stop rule starts holding the lens off bone
// Phase 6: speed meter + auto speed steps (the scope reads its limits), timed diagnostic tour
const speed = new Speed(renderer);
scope.speed = speed;
speed.onLevel = () => { scope.applySettings(); panelDirty = true; };
const tour = new Tour({ parts, scope, haptic: (k, ms) => xr.pulse('right', k, ms), scuffs: () => contact.total() });

/** Real rod tip in the knee scan frame (metres), or null when the knee is not registered or the rod not tracked. */
function tipScan() {
  if (!reg.T || !knee || !rodMount.visible || rodTrack.frozen) return null;   // frozen = not the real tip
  knee.group.updateMatrixWorld(true);
  const p = rod.tipWorld(new THREE.Vector3()).applyMatrix4(knee.model.matrixWorld.clone().invert());
  return [p.x, p.y, p.z];
}
// Phase 2: meniscus trace (panel tab "Menisci")
const men = new MeniscusTrace({ parts, tipScan: () => tipScan(), haptic: (k, ms) => xr.pulse('right', k, ms) });

/** Rotation of the knee scan in the room (scan frame -> room), for the patella sliders. */
function kneeQ() {
  const q = new THREE.Quaternion();
  if (knee) { knee.group.updateMatrixWorld(true); knee.model.matrixWorld.decompose(new THREE.Vector3(), q, new THREE.Vector3()); }
  return q;
}

const xr = new XRSystem(renderer, scene, () => (panel ? [panel] : []));
xr.swap = !!S.settings.hands.swap;
xr.leftLaserAlways = !S.settings.probe.on;
xr.onXButton = () => placeInFront(panel.mesh, 0.55, 0.28, 0.12);

const calib = new Calibrator({
  rawGrip: () => trustedGrip('right'),
  tipWorld: v => rod.tipWorld(v),
  dirWorld: v => rod.dirWorld(v),
  haptic: (k, ms) => xr.pulse('right', k, ms),
  onChange: () => { panelDirty = true; },
});

const reg = new Registrar({
  rawGrip: () => trustedGrip('right'),
  tipLocal: v => rod.tipLocal(v),
  // the scanned bone surfaces the scope shows (parts, placed on knee.glb); knee.glb itself if there are no parts
  closest: p => (Object.keys(parts.touch).length ? parts.closestBone(p).p : knee.closest(p)),
  boneOf: p => (Object.keys(parts.touch).length ? parts.closestBone(p).key : ''),
  names: notes.names,
  haptic: (k, ms) => xr.pulse('right', k, ms),
  onChange: () => { panelDirty = true; refreshRegInfo(); },
});

// step 8: accuracy check (panel tab Check): the same rod tip and registration
const check = new Checker({
  reg,
  rawGrip: () => trustedGrip('right'),
  names: notes.names,
  haptic: (k, ms) => xr.pulse('right', k, ms),
  onChange: () => { panelDirty = true; },
});

// probe calibration: the SAME steps and code as the scope (tip pivot, shaft direction, wander test), on the probe hand
const probeHand = () => 'LEFT';   // normal-setup words: the panel swaps them when the hands are swapped (js/hands.js)
const probeCal = new Calibrator({
  store: () => S.settings.probe, label: 'Probe', hand: probeHand,
  rawGrip: () => trustedGrip('left'),
  tipWorld: v => probe.tipWorld(v),
  dirWorld: v => probe.dirWorld(v),
  haptic: (k, ms) => xr.pulse('left', k, ms),
  onChange: () => { panelDirty = true; },
});
const liveWander = new LiveWander();   // Probe "Adjust" page: drift while you tilt around a dot
// probe shaft direction: two touches on the probe shaft with the scope tip (raw poses of both hands)
const shaft = new ShaftCal({
  scopeTip: () => { const g = trustedGrip('right'); return g ? rod.tipLocal(new THREE.Vector3()).applyQuaternion(g.quaternion).add(g.position) : null; },
  probeGrip: () => trustedGrip('left'),
  haptic: (k, ms) => xr.pulse('right', k, ms),
  onChange: () => { panelDirty = true; },
});
// probe phase 2: 3-landmark check on the atlas knee (Probe tab -> "Landmark check…"), raw poses of both hands
const pcheck = new ProbeChecker({
  parts, hardDist: (x, y, z) => scope.hardDist(x, y, z),
  toScan: () => { if (!reg.T || !knee) return null; knee.group.updateMatrixWorld(true); return knee.model.matrixWorld.clone().invert(); },
  probePose: () => {   // RAW (not smoothed) and only while trusted
    const g = probeMount.visible && trustedGrip('left');
    return g ? { tip: probe.tipLocal(new THREE.Vector3()).applyQuaternion(g.quaternion).add(g.position), q: g.quaternion.clone() } : null;
  },
  scopeTip: () => reg.rawTip(),
  haptic: (who, k, ms) => xr.pulse(who === 'probe' ? 'left' : 'right', k, ms),
  onChange: () => { panelDirty = true; },
});
// probe phase 4: probe + scope sheath against the atlas bone / cartilage / menisci (drawn = smoothed poses, not frozen)
const contact = new Contact({
  parts, hardDist: (x, y, z) => scope.hardDist(x, y, z), toScan: () => pcheck.toScan(),
  probe, probeOK: () => S.settings.probe.on && probeMount.visible && !probeTrack.frozen,
  rod, scopeOK: () => rodMount.visible && !rodTrack.frozen,
  haptic: (role, k, ms) => xr.pulse(role, k, ms),
});
// probe phase 5: meniscus dents + lifts under the drawn probe; the probe in the scope picture pushes soft tissue
const probeLive = () => S.settings.probe.on && probeMount.visible && !probeTrack.frozen;
const hookLive = () => probeLive() && !S.settings.shaver.on;   // disease phase 3: with the shaver in hand nothing is hooked
// DISEASE PLAN phase 1: meniscal tears; the drawn probe hook takes hold of a torn piece and moves it (js/disease.js)
const disease = new Disease({ parts, probe, probeOK: hookLive, toScan: () => pcheck.toScan(), hardDist: (x, y, z) => scope.hardDist(x, y, z),
  haptic: (role, k, ms) => xr.pulse(role, k, ms), changed: () => { panelDirty = true; } });
// DISEASE PLAN phase 2: ACL pathology; the drawn probe hook pushes / pulls the ACL or its stumps (js/acl.js)
const acl = new AclDisease({ parts, probe, probeOK: hookLive, toScan: () => pcheck.toScan(), haptic: (role, k, ms) => xr.pulse(role, k, ms),
  changed: () => { panelDirty = true; }, busy: () => disease.holding() });
const dent = new Dent({ parts, probe, probeOK: () => hookLive() && !disease.holding() && !acl.holding(), toScan: () => pcheck.toScan() });
// DISEASE PLAN phase 3: the probe hand as a shaver; probe-hand trigger held (not on a panel, not calibrating) = run
const shaverBlocked = () => probeCal.isRecording() || calib.isRecording() || reg.isBusy() || ['probe', 'probeCheck'].includes(menu.tab());
const shaver = new Shaver({ parts, probe, disease, probeOK: probeLive, trigger: () => xr.leftTriggerHeld && !shaverBlocked(),
  toScan: () => pcheck.toScan(), haptic: (role, k, ms) => xr.pulse(role, k, ms), changed: () => { panelDirty = true; }, renderer });
xr.onLeftFlick = () => { shaver.toggle(); xr.pulse('left', 0.5, 60); };   // probe-hand thumbstick forward = probe <-> shaver
scope.probePoints = () => (probeLive() && S.settings.probe.inScope ? probe.pushPoints() : null);   // hook or shaver
// probe phase 6: is the probe tip in the scope picture? session metrics + timed triangulation drill
const tri = new Triangulation({ parts, scope, probe, rod, contact, probeOK: probeLive, scopeOK: () => rodMount.visible && !rodTrack.frozen,
  toScan: () => pcheck.toScan(), haptic: (role, k, ms) => xr.pulse(role, k, ms) });
const probeTab = () => ['probe', 'probeAdj', 'probeCheck', 'probeContact', 'probeTri'].includes(menu.tab());
// v29.0: while Calibration = NEW the OLD steps must not write into the live (NEW) values: they send you to the NEW page.
const calPage = () => ['calNew', 'calCompare'].includes(menu.tab());
function oldBlocked(inst) {
  if (inst) calNew.setInst(inst);
  menu.setTab('cal');
  calNew.say('Calibration = NEW: the old steps are off. Use this page, or switch to OLD.', CN_COL.amber);
}
const oldOnly = (o, fn, inst) => { const f = o[fn].bind(o); o[fn] = (...a) => (calNew.isNew() ? oldBlocked(inst) : f(...a)); };
oldOnly(calib, 'trigger', 'scope'); oldOnly(probeCal, 'trigger', 'probe'); oldOnly(shaft, 'start', 'probe'); oldOnly(check, 'useNewTip', 'scope');
xr.onLeftTrigger = () => {
  if (calPage()) { calNew.trigger('left', menu.tab() === 'calCompare'); return; }
  if (calib.isRecording() || reg.isBusy()) return;
  if (menu.tab() === 'probeCheck') pcheck.trigger('probe');
  else if (menu.tab() === 'probe' && !shaft.active()) probeCal.trigger();
};

// right trigger and A go to the Register tab when it is open (or busy), else to the calibration.
// On the Scope, Parts and Optics tabs they do nothing (so a trigger press while scoping does not start a calibration).
const regActive = () => !calib.isRecording() && (menu.tab() === 'reg' || reg.isBusy());
// On the Menisci tab the trigger is HELD to trace (frame loop) and A picks the next rim.
// On the Tour tab the trigger starts the tour and A skips a stop. On the Check tab they go to the accuracy check.
const scopeQuiet = () => ['scope', 'parts', 'men', 'optics', 'tour', 'disease', 'diseaseAcl', 'diseaseShave'].includes(menu.tab()) && !calib.isRecording() && !reg.isBusy();
const checkTab = () => menu.tab() === 'check' && !calib.isRecording() && !reg.isBusy();
xr.onRightTrigger = () => {
  if (calPage()) { calNew.trigger('right', menu.tab() === 'calCompare'); return; }
  if (menu.tab() === 'box') { box.trigger(); return; }   // box mode: calibration / re-touch sample
  if (menu.tab() === 'probeCheck') { pcheck.trigger('scope'); return; }   // the scope tip on the same spot
  if (menu.tab() === 'probeTri') { tri.start(); panelDirty = true; return; }   // start the triangulation drill
  if (probeTab()) { if (shaft.active()) shaft.trigger(); return; }   // right trigger = shaft touches only
  if (checkTab()) { check.trigger(); return; }
  if (menu.tab() === 'tour' && scopeQuiet()) { tour.trigger(); panelDirty = true; return; }
  if (scopeQuiet()) return; if (regActive()) reg.trigger(); else { menu.setTab('cal'); calib.trigger(); }
};
xr.onLeftStick = () => {   // box mode: left thumbstick press = next knee position
  if (!S.settings.box.on) return;
  kneePose.next(); xr.pulse('left', 0.3, 30); panelDirty = true;
};
xr.onAButton = () => {
  if (calPage()) { if (menu.tab() === 'calCompare') calNew.cmpNext(); else calNew.next(); return; }
  if (menu.tab() === 'box') { box.aButton(); return; }   // box mode: skip an optional hole (LOW, TOP-AM) or cancel
  if (menu.tab() === 'probeCheck') { pcheck.next(); return; }
  if (menu.tab() === 'probeTri') { tri.skip(); panelDirty = true; return; }
  if (probeTab()) { if (shaft.active()) shaft.cancel(); else if (menu.tab() === 'probe') probeCal.next(); return; }
  if (checkTab()) { check.next(); return; }
  if (menu.tab() === 'tour' && scopeQuiet()) { tour.skip(); panelDirty = true; return; }
  if (menu.tab() === 'men' && scopeQuiet()) { men.next(); panelDirty = true; return; }
  if (menu.tab() === 'disease' && scopeQuiet()) { disease.reset(); return; }   // disease: the case from its start again
  if (menu.tab() === 'diseaseAcl' && scopeQuiet()) { acl.reset(); return; }
  if (menu.tab() === 'diseaseShave' && scopeQuiet()) { shaver.reset(); return; }   // disease phase 3: whole menisci again
  if (scopeQuiet()) return;
  if (regActive()) reg.next(); else { menu.setTab('cal'); calib.next(); }
};

// orange balls: where the rod tip touched each dot in this MR session
const touchMarks = DOT_IDS.map(() => {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.0015, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff8a2a, depthTest: false }));
  m.renderOrder = 9; m.visible = false; scene.add(m);
  return m;
});
function updateTouchMarks() {
  DOT_IDS.forEach((i, k) => {
    const p = reg.touched.get(i);
    touchMarks[k].visible = !!p && renderer.xr.isPresenting;
    if (p) touchMarks[k].position.fromArray(p);
  });
}

/** XRPose.emulatedPosition of a controller grip this frame (Quest: position only guessed). */
function emulated(st) {
  const fr = renderer.xr.getFrame(), ref = renderer.xr.getReferenceSpace();
  if (!st || !st.source || !st.source.gripSpace || !fr || !ref) return false;
  try { const p = fr.getPose(st.source.gripSpace, ref); return !!(p && p.emulatedPosition); } catch (e) { return false; }
}

/** Move the rod (right grip) and probe (left grip) mounts: smoothed, frozen when tracking is lost. Every frame in MR. */
function updateMounts(dt, t) {
  const g = S.settings.track.guard;
  probe.apply();
  rodTrack.update(xr.right, { emulated: emulated(xr.right), tipLocal: rod.tipLocal(tmpR), filter: S.settings.filter, guard: g, show: true, dt, t });
  probeTrack.update(xr.left, { emulated: emulated(xr.left), tipLocal: probe.tipLocal(tmpL), filter: S.settings.probeFilter, guard: g, show: S.settings.probe.on, dt, t });
  box.update(t);                    // box mode: rod forced through its hole (does nothing in Sawbones mode)
  rod.setLost(rodTrack.frozen);
  probe.setLost(probeTrack.frozen);
  for (const [tr, role] of [[rodTrack, 'right'], [probeTrack, 'left']]) {
    if (tr.change === 'lost') xr.pulse(role, 0.8, 120);       // one firm buzz: "this instrument is frozen"
    else if (tr.change === 'back') xr.pulse(role, 0.3, 40);   // a light tick: "following again"
    if (tr.change) panelDirty = true;
  }
}
const tmpR = new THREE.Vector3(), tmpL = new THREE.Vector3();
// Box mode (portal box trainer, js/boxmode.js): fulcrum lock on the smoothed mounts + calibration. Off = Sawbones as before.
const box = new BoxMode({ scene, rod, probe, rodMount, probeMount,
  scopeTip: () => { const g = trustedGrip('right'); return g ? rod.tipLocal(new THREE.Vector3()).applyQuaternion(g.quaternion).add(g.position) : null; },
  // swing calibration: the raw rod line (handle point a, unit direction d to the tip, length L) from the unsmoothed grip
  scopeLine: () => {
    const g = trustedGrip('right'); if (!g) return null;
    rod.apply();
    const a = rod.aim.position.clone().applyQuaternion(g.quaternion).add(g.position);
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(rod.aim.quaternion).applyQuaternion(g.quaternion).normalize();
    return { a: a.toArray(), d: d.toArray(), L: rod.shaft.scale.z };
  },
  headPos: () => camera.getWorldPosition(new THREE.Vector3()).toArray(),
  // atlas tibia frame (joint centre, medial, proximal, anterior) from the atlas manifest, once loaded
  tibia: () => { const m = parts.atlas && parts.atlas.menisci; return m && m.medial_meniscus && m.lateral_meniscus ? tibiaFrame(m.medial_meniscus.frame, m.lateral_meniscus.frame) : null; },
  poseTurn: () => kneePose.turn,   // figure-of-4 without a LOW hole: the whole knee turns in the box
  poseId: () => (kneePose.canPose() ? S.settings.box.pose.id : 'flex90'),   // v25.0: which hole pair the knee lies on
  // step 4 (contact): the knee's surfaces in its scan frame (bone + cartilage + patella; menisci; which tissue), or null
  kneeSDF: () => (contact.notReady() ? null : { toScan: pcheck.toScan(), hard: contact.hardDist, men: (x, y, z) => parts.menDist(x, y, z, true), tissue: p => contact.tissue(p) }),
  frozen: role => (role === 'right' ? rodTrack : probeTrack).frozen,
  pulse: (role, k, ms) => xr.pulse(role, k, ms), changed: () => { panelDirty = true; } });

/** Put an object in front of the headset (metres: forward, to the left, down), upright and facing me. */
function placeInFront(obj, fwd, left, down) {
  const head = camera.getWorldPosition(new THREE.Vector3());
  const dir = camera.getWorldDirection(new THREE.Vector3());
  dir.y = 0;
  if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
  dir.normalize();
  const leftDir = new THREE.Vector3(dir.z, 0, -dir.x);
  obj.position.copy(head).addScaledVector(dir, fwd).addScaledVector(leftDir, left);
  obj.position.y -= down;
  obj.lookAt(head.x, obj.position.y, head.z);
}

// ---------- the OR monitor: where I left it (saved), else in front of me ----------
// Saved relative to the registered knee when there is one (it then comes back with the knee's anchor),
// else in the MR floor frame (which can shift between MR sessions).
let grab = null;  // left controller holding the monitor: { s, off: monitor position in the controller frame }
const monitor = scope.monitor;

function saveMonitor() {
  const m = S.settings.scope.monitor;
  monitor.updateMatrixWorld();
  let M = monitor.matrixWorld.clone();
  m.rel = reg.T ? 'knee' : 'room';
  if (reg.T) { knee.group.updateMatrixWorld(true); M = knee.model.matrixWorld.clone().invert().multiply(M); }
  const p = new THREE.Vector3(), q = new THREE.Quaternion();
  M.decompose(p, q, new THREE.Vector3());
  m.p = p.toArray().map(x => +x.toFixed(5)); m.q = q.toArray().map(x => +x.toFixed(6)); m.has = true;
  S.changed();
}

/** Put the monitor at its saved place. False if there is none (or it needs the registration, not there yet). */
function loadMonitor() {
  const m = S.settings.scope.monitor;
  if (!m.has || (m.rel === 'knee' && !(reg.T && knee))) return false;
  const M = new THREE.Matrix4().compose(new THREE.Vector3(...m.p), new THREE.Quaternion(...m.q).normalize(), new THREE.Vector3(1, 1, 1));
  if (m.rel === 'knee') { knee.group.updateMatrixWorld(true); M.premultiply(knee.model.matrixWorld); }
  M.decompose(monitor.position, monitor.quaternion, new THREE.Vector3()); // the size (scale) stays
  return true;
}

function monitorHere() { placeInFront(monitor, 1.0, -0.25, 0); saveMonitor(); }

function monitorText() {
  const m = S.settings.scope.monitor;
  if (!m.has) return 'Monitor: not saved yet (it shows in front of you).';
  return m.rel === 'knee' ? 'Monitor: saved next to the knee (follows the registration).' : 'Monitor: saved in the room (knee not registered).';
}

// left grip button with the left laser on the monitor: grab it; let go: save
xr.onLeftSqueeze = (down, s) => {
  if (!down) { if (grab) { grab = null; saveMonitor(); } return; }
  if (!monitor.visible || S.settings.probe.on) return;   // the probe hand squeezes the grip while holding: no accidental grab
  xr.raycaster.setFromXRController(s.ctrl);
  if (!xr.raycaster.intersectObjects(scope.grabMeshes, false).length) return;
  s.ctrl.updateMatrixWorld();
  grab = { s, off: s.ctrl.worldToLocal(monitor.position.clone()) };
  xr.pulse('left', 0.4, 40);
};

/** While held: the monitor moves with the left controller, stays upright and faces me. */
function dragMonitor() {
  if (!grab.s.source) { grab = null; saveMonitor(); return; }
  const p = grab.s.ctrl.localToWorld(grab.off.clone()), head = camera.getWorldPosition(new THREE.Vector3());
  monitor.position.copy(p);
  monitor.lookAt(head.x, p.y, head.z);
}

/** Warnings and live numbers for the monitor corners. */
function updateScopeInfo() {
  const c = S.settings.calib;
  scope.rodLost = !rodMount.visible || rodTrack.frozen;
  scope.lostText = rodTrack.frozen ? 'Scope tracking lost' : '';
  const pw = probeMount.visible && probeTrack.frozen ? ['PROBE TRACKING', 'LOST'] : [];
  scope.warn = [...pw, ...(!(c.use && c.hasTip) ? ['Rod not', 'calibrated'] : !reg.T ? ['Knee not', 'registered'] : check.warning())];
  scope.boneMM = reg.T && reg.tipNow ? reg.tipNow.mm : null;
  scope.tourLines = tour.state === 'run' ? tour.monitorLines() : [...tri.monitorLines(), ...tour.monitorLines()];   // bottom left
  scope.contactLines = [...contact.monitorLines(), ...(dent.text() ? [dent.text().replace(/^(\w+) meniscus/, (m, a) => a.slice(0, 3) + '. meniscus')] : []),
    ...box.monitorLines(), ...disease.monitorLines(), ...acl.monitorLines(), ...shaver.monitorLines()];   // box mode step 4: pushing + cartilage hits; disease: the tear, the ACL
  if (contact.flash) scope.warn.unshift(contact.flash);
  if (box.flash) scope.warn.unshift(box.flash);
  scope.warn.push(...box.portalWarn());   // box mode: an instrument is in a hole that is not a portal in this position
  scope.drawInfo();
}

// ---------- headset panel (5 tabs, js/menu.js) ----------
let panelDirty = false;
calNew.onChange = () => { panelDirty = true; };   // v29.0
const menu = makeMenu({
  calib, calNew, reg, debug, check, probeCal, shaft, liveWander, pcheck, contact, dent, tri, box, kneePose, disease, acl, shaver,
  exit: () => xr.exit(),
  swapHands: () => swapHandsNow(),
  swapBusy: () => calib.isRecording() || reg.isBusy() || tour.state === 'run' || tri.drill.state === 'run',
  resetRod: () => resetRod(),
  toggleKnee: () => toggleKneeMR(),
  kneeOn: () => !!(knee && knee.group.visible && renderer.xr.isPresenting),
  kneeLook: () => (reg.T || kneeFloat ? S.settings.kneeLook : 'off'),
  adjusted: () => { rodSource = 'adjusted'; },
  monitorHere: () => monitorHere(),
  monitorText: () => monitorText(),
  parts, kneeQ, men, tour, speed,
  trackText: () => (!S.settings.track.guard ? 'Guard off: a lost controller hides its instrument'
    : !renderer.xr.isPresenting ? 'Tracking: — (MR only)'
    : `Scope ${rodTrack.stateText()} · Probe ${S.settings.probe.on ? probeTrack.stateText() : 'off'}`),
  opticsText: () => `Exposure ×${scope.gain.toFixed(2)}${S.settings.optics.autoExp ? ' (auto)' : ' (fixed)'} · haze ${S.settings.optics.hazePct} % · ${scope.rt.width} px`,
});
panel = menu.panel;
panel.mesh.visible = false;
scene.add(panel.mesh);

/** Knee button: off -> see-through -> solid -> off. Not registered: the knee floats in front of me. */
function toggleKneeMR() {
  if (!knee) return;
  const order = ['off', 'see', 'solid'];
  if (!reg.T && !kneeFloat) {
    kneeFloat = true;
    if (S.settings.kneeLook === 'off') S.settings.kneeLook = 'see';
    kneeToViewer(knee);
    placeInFront(knee.group, 0.45, 0, 0.3);
  } else {
    S.settings.kneeLook = order[(order.indexOf(S.settings.kneeLook) + 1) % 3];
    if (!reg.T && S.settings.kneeLook === 'off') kneeFloat = false;
  }
  S.changed();
  applyKnee();
}

/** Box mode step 2: while box mode is on, reg.T = the knee pose from the box (scan frame -> room), so the scope view, stop rule,
 *  tour and probe all use it as if the knee were registered. The Sawbones registration is kept and comes back when box mode is off. */
let regStash, boxT = null;
/** Before reg.update: put the real (Sawbones) pose back, so a new Sawbones anchor never saves the box pose. boxKnee() sets it again. */
function unBoxReg() { if (boxT && reg.T === boxT) reg.T = regStash || null; }
function boxKnee() {
  if (S.settings.box.on) {
    if (reg.T !== boxT) regStash = reg.T;                 // remember the real registration (or the anchor's pose)
    const p = box.kneeT();
    boxT = p ? { R: p.R, t: p.t } : null;
    reg.T = boxT;
    if (parts.forceRoom !== !!boxT) { parts.forceRoom = !!boxT; parts.apply(); }   // atlas knee visible in the room while it is placed
  } else if (boxT !== null || regStash !== undefined) {
    if (reg.T === boxT || reg.T === null) reg.T = regStash || null;
    boxT = null; regStash = undefined;
    if (parts.forceRoom) { parts.forceRoom = false; parts.apply(); }
  }
}

/** Show the knee in MR as set: registered (locked to the real knee) or floating. */
function applyKnee() {
  if (!knee || !renderer.xr.isPresenting) return;
  const look = S.settings.kneeLook;
  knee.group.visible = !S.settings.box.on && look !== 'off' && (!!reg.T || kneeFloat);   // box mode: the scanned Sawbones is not drawn
  setKneeLook(knee, look === 'solid' ? 'solid' : 'see');
  panelDirty = true;
}

// ---------- web page controls ----------
function buildPageSliders() {
  const box = $('sliders');
  const rows = ROD_PARAMS.map(p => {
    const row = document.createElement('div');
    row.className = 'srow';
    row.innerHTML = `<span class="name">${p.label}</span><button>−</button>` +
      `<input type="range" min="${p.min}" max="${p.max}" step="1"><button>+</button><output></output>`;
    const [minus, plus] = row.querySelectorAll('button');
    const input = row.querySelector('input'), out = row.querySelector('output');
    const set = v => { setRodParam(p, v); rodSource = 'adjusted'; S.changed(); };
    input.addEventListener('input', () => set(Number(input.value)));
    minus.onclick = () => set(p.get(S.settings.rod) - 1);
    plus.onclick = () => set(p.get(S.settings.rod) + 1);
    box.appendChild(row);
    return () => { input.value = Math.round(p.get(S.settings.rod)); out.textContent = fmtParam(p, S.settings.rod); };
  });
  return () => rows.forEach(r => r());
}
const refreshPageSliders = buildPageSliders();

$('btnReset').onclick = resetRod;
$('btnClearCal').onclick = () => {
  if (!confirm('Clear the rod calibration? The manual sliders will be used until you calibrate again.')) return;
  S.settings.calib = S.defaults().calib;
  S.changed();
  calib.reset();
  status('Calibration cleared.');
};
$('btnClearReg').onclick = () => {
  if (!confirm('Clear the registration (the scan position on the real knee)? The dots on the scan are kept.')) return;
  reg.dropAnchor();
  S.settings.reg = S.defaults().reg;
  S.changed();
  reg.reset();
  check.reset(); pcheck.reset();
  status('Registration cleared.');
};
$('btnExport').onclick = () => S.exportJSON();
$('btnTourExport').onclick = () => tour.exportResults();
$('btnTriExport').onclick = () => tri.exportResults();
$('btnImport').onclick = () => $('fileImport').click();
$('fileImport').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  calNew.beforeImport();   // v29.0: the imported calibration goes into the OLD place; a file with calibNew brings the NEW one
  try {
    const d = await S.importJSON(f);
    calNew.afterImport(d);
    if (d && d.kind === 'knee-scope-look') { status(`Scope look "${S.settings.look.name}" imported (calibration unchanged).`); e.target.value = ''; return; }
    rodSource = 'imported'; calib.reset(); reg.reset(); check.reset(); pcheck.reset(); men.refit(); status('Settings imported.');
  } catch (err) { calNew.afterImport(null); status('Import failed: ' + err.message); }
  e.target.value = '';
};

window.addEventListener('pagehide', () => S.save());   // a change just before closing the page is not lost
S.onChange(() => {
  xr.setSwap(S.settings.hands.swap);
  xr.leftLaserAlways = !S.settings.probe.on;   // probe in the left hand: its laser shows only on a panel
  probe.apply();
  rod.apply();
  scope.applySettings();
  if (parts.manifest) { parts.apply(); scope.usePlain(); refreshPartsInfo(); }
  refreshPageSliders();
  $('calinfo').textContent = `${calibText()} ${calNew.summary()}.`;
  xr.showModels(S.settings.showControllers);
  if (landmarks) landmarks.refresh();
  refreshRegInfo();
  refreshTourInfo();
  $('checkinfo').textContent = checkSummary();
  panelDirty = true;
});

/** Tour results on the web page. */
function refreshTourInfo() {
  const R = S.settings.tour.results;
  $('tourinfo').textContent = R.length ? R.slice(-5).reverse().map(r =>
    `${r.date}: ${Math.floor(r.timeS / 60)}:${String(Math.floor(r.timeS % 60)).padStart(2, '0')}, path ${r.pathMM} mm, bone hits ${r.hits}${r.scuffs !== undefined ? `, cartilage scuffs ${r.scuffs}` : ''}, missed ${r.missed}`).join('\n')
    : 'No tours yet: in MR use the panel tab "Tour".';
  const T = S.settings.tri.results, c = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  $('triinfo').textContent = T.length ? T.slice(-5).reverse().map(r =>
    `${r.date}: ${c(r.timeS)}, ${r.done}/5 targets, find ${r.triMeanS ?? '—'} s, in view ${r.viewPct ?? '—'} %, losses ${r.losses}, ` +
    `not seen ${r.blindMM} mm, blind touches ${r.blindTouches}, angle ${r.angleDeg ?? '—'}°`).join('\n')
    : 'No drills yet: in MR, panel tab Probe -> "Triangulation…".';
}

function status(text) { $('status').textContent = text; }

/**
 * Probe tab "Probe hand": scope <-> probe hook between the two controllers, rods and controllers stay where they are.
 * Each controller keeps its own rod calibration (js/hands.js); the registration stays (it is the knee in the room).
 */
function swapHandsNow() {
  if (calNew.isNew()) { status('Calibration is NEW: switch it to OLD (Calib tab) before swapping hands.'); calNew.say('Switch to OLD before swapping hands.', CN_COL.amber); return; }
  const how = swapHands(S.settings);
  S.changed();                          // xr.setSwap -> roles follow, rod / probe redraw with their calibrations
  calib.reset(); probeCal.reset(); check.reset(); pcheck.reset(); liveWander.reset();
  const sw = S.settings.hands.swap;
  status(`Scope = ${sw ? 'LEFT' : 'RIGHT'} controller, probe hook = ${sw ? 'RIGHT' : 'LEFT'} controller. ` +
    (how === 'restored' ? 'Each controller\'s own calibration is back.'
      : 'First swap: each rod kept its tip and direction from before. Recalibrate both once (Calib tab, Probe tab) for best accuracy.'));
  panelDirty = true;
}

/** Inside parts box on the page + the monitor corner line. */
function refreshPartsInfo() {
  const m = parts.manifest, p = S.settings.parts;
  $('partsinfo').textContent = m ? `${parts.summary()}. ${parts.patellaText()}.` +
    (parts.atlas && !parts.atlasOn() ? ' Atlas knee loaded (switch "Scope view" on the Parts tab).' : '') +
    (parts.sdf ? ` Stop rule: joint SDF loaded${parts.atlasOn() ? ' (atlas)' : ''} (the scope never enters bone).` : ' Stop rule: NO joint SDF file (run tools/parts/sdf.mjs).') +
    (parts.soft.loaded ? ` Soft tissue (ATLAS view): ${parts.soft.info.parts.map(x => x.name).join(', ')}; it bends away from the scope.` : '') +
    (m.align && m.align.kneeMovedDeg > 1 ? ` Note: in the second scan the tibia sat ${m.align.kneeMovedDeg}° differently, so femur and tibia were fitted separately.` : '')
    : 'No inside parts yet (models/parts). The scope shows the plain bone.';
  $('btnPartsRoom').textContent = `Show parts on the knee: ${p.room ? 'ON' : 'off'}`;
  $('btnPartsRoom').disabled = !m;
  scope.partsLine = !m ? '' : !p.useInScope ? 'Plain bone' : parts.atlasOn() ? 'Atlas' : p.photo ? 'Photo' : m.labels === 'user' ? 'Parts' : 'Parts: auto';
}
$('btnPartsRoom').onclick = () => { S.settings.parts.room = !S.settings.parts.room; S.changed(); };

/** Start menu: Sawbones knee (default) or Box mode (portal box trainer). */
function refreshMode() { $('btnMode').textContent = `Mode: ${S.settings.box.on ? 'Box (portal trainer)' : 'Sawbones knee'}`; }
$('btnMode').onclick = () => { S.settings.box.on = !S.settings.box.on; S.changed(); refreshMode(); panelDirty = true; };
refreshMode();

/** Registration summary for the web page. */
function refreshRegInfo() {
  const r = S.settings.reg;
  $('reginfo').textContent = r.has
    ? `Registered ${r.date} (${r.method}): dot error ${r.rmsMM.toFixed(1)} mm RMS, worst ${r.maxMM.toFixed(1)} mm, ${r.n} dots.` +
      (r.surfN ? ` Point refine: mean ${r.surfBeforeMM.toFixed(1)} → ${r.surfAfterMM.toFixed(1)} mm (${r.surfN} points` +
        `${r.surfFemurMM >= 0 ? `, femur ${r.surfFemurMM.toFixed(1)}` : ''}${r.surfTibiaMM >= 0 ? `, tibia ${r.surfTibiaMM.toFixed(1)}` : ''}).` : '') +
      ` Scan size check ${((r.scale - 1) * 100).toFixed(1)} %.${r.anchorId ? ' Anchor saved.' : ''}`
    : 'Not registered yet: in MR use the panel tab "Register".';
}

/** Calibration summary for the web page. */
function calibText() {
  const c = S.settings.calib;
  if (!c.hasTip) return 'Not calibrated: the rod uses the manual sliders. Calibrate in MR (panel tab "Calibrate").';
  const tip = c.tipM.map(x => Math.round(x * 1000)).join(', ');
  const dir = c.hasAxis ? `direction error ${c.axisErrDeg.toFixed(2)}° (twist ${c.twistDeg}°)` : 'direction from sliders';
  return `Calibrated ${c.date}: tip error ${c.tipRmsMM.toFixed(2)} mm RMS (${c.tipSamples} samples, swing ${c.swingDeg}°), ` +
    `${dir}. Tip at (${tip}) mm from the grip.${c.use ? '' : ' Switched OFF: manual sliders in use.'}`;
}

// ---------- entering and leaving MR ----------
let saved = null; // the 3D viewer's camera, restored after MR

$('btnExit').onclick = () => xr.exit();
arSupported().then(ok => {
  const b = $('btnEnter');
  b.disabled = !ok;
  if (!ok) { status('Enter MR needs the Meta Quest Browser (https). On this device you can only view the knee.'); return; }
  b.onclick = async () => {
    shaver.sound.unlock();   // disease phase 3: browsers start sound only after a click
    try { await xr.enter(); } catch (err) { console.error(err); status('Could not start MR: ' + err.message); }
  };
});

renderer.xr.addEventListener('sessionstart', () => {
  saved = { pos: camera.position.clone(), quat: camera.quaternion.clone(), fov: camera.fov };
  scene.background = null;            // passthrough: the real room shows behind
  controls.enabled = false;
  reg.sessionStart(renderer.xr.getSession());
  calNew.sessionStart();              // dimple A: from now on found through the registration until step 1 runs again
  box.sessionStart(renderer.xr.getSession());     // box mode: the saved box comes back by its Quest anchor
  speed.sessionStart(renderer.xr.getSession());   // asks for 72 Hz, restarts the fps meter
  kneeFloat = false;
  applyKnee();
  panel.mesh.visible = true;
  monitor.visible = true;
  grab = null;
  rodTrack.reset(); probeTrack.reset();
  placeFrames = 10;                   // wait until the headset pose is known, then place the panel
  if (S.settings.box.on) menu.setTab('box');   // box mode: start on the Box page (calibrate / use saved)
  $('btnEnter').hidden = true;
  $('btnExit').hidden = false;
});

renderer.xr.addEventListener('sessionend', () => {
  scene.background = BG;
  panel.mesh.visible = false;
  monitor.visible = false;
  grab = null;
  rodMount.visible = false;
  probeMount.visible = false;
  if (probeCal.isRecording()) probeCal.stop();
  if (calib.isRecording()) calib.stop();
  if (calNew.isRecording()) { calNew.go(calNew.step); calNew.cmpNew(); }
  reg.sessionEnd();
  box.sessionEnd();
  check.reset(); pcheck.reset();
  speed.sessionEnd();
  updateTouchMarks();
  if (knee) { knee.group.visible = true; kneeToViewer(knee); setKneeLook(knee, 'solid'); }
  kneeFloat = false;
  if (saved) {
    camera.position.copy(saved.pos); camera.quaternion.copy(saved.quat);
    camera.fov = saved.fov; camera.zoom = 1;
  }
  controls.enabled = true;
  $('btnEnter').hidden = false;
  $('btnExit').hidden = true;
  onResize();
});

function onResize() {
  if (renderer.xr.isPresenting) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', onResize);

// ---------- debug lines ----------
function refreshDebug() {
  const inMR = renderer.xr.isPresenting;
  const pos = s => (s ? mm(s.grip.getWorldPosition(tmp)) : inMR ? 'not seen' : '— (MR only)');
  debug.set('rctrl', `R ctrl  ${pos(xr.right)}`);
  debug.set('tip', `Rod tip ${xr.right ? mm(rod.tipWorld(tmp)) : '—'}`);
  debug.set('lctrl', `L ctrl  ${pos(xr.left)}`);
  debug.set('rod', rod.mode === 'manual' ? `Rod ${Math.round(S.settings.rod.lengthM * 1000)} mm (sliders, ${rodSource})`
    : `Rod: tip ${Math.round(rod.leverM * 1000)} mm from grip (${rod.mode})`);
  debug.set('cal', calibSummary());
  debug.set('probe', probeSummary());
  debug.set('reg', regSummary(inMR ? reg.statusText() : ''));
  const f = S.settings.filter;
  const sc = S.settings.scope;
  debug.set('scope', `Scope ${sc.on ? 'on' : 'off'} · ${sc.lensDeg}° · post ${postClock(sc.postDeg)} · FOV ${sc.fovDeg}° · monitor ${Math.round(sc.monitor.widthM * 1000)} mm`);
  debug.set('parts', `${parts.summary()} · ${parts.patellaText()}`);
  const f1 = x => (x === null || !Number.isFinite(x) ? '—' : x.toFixed(1));
  debug.set('stop', !parts.sdf ? 'Stop rule: no SDF file (models/parts/joint_sdf.bin)'
    : `Stop: lens ${f1(scope.lensMM)} mm · tip ${f1(scope.tipMM)} mm · ${scope.clamped ? `CLAMPED ${f1(scope.backS * 1000)} mm` : 'free'}${scope.outside ? ' · OUTSIDE' : ''}`);
  const pf = S.settings.probeFilter, sm = x => (x.on ? `${x.minCutoffHz.toFixed(1)} Hz / ${x.beta}` : 'off');
  debug.set('filt', `Smoothing scope ${sm(f)} · probe ${sm(pf)}`);
  debug.set('track', !S.settings.track.guard ? 'Tracking guard OFF' : `Tracking: scope ${rodTrack.stateText()} · probe ${probeTrack.stateText()}` +
    ` · lost ${rodTrack.guard.count}× / ${probeTrack.guard.count}×`);
  const s = knee && knee.sizeM;
  debug.set('knee', s ? `Knee ${Math.round(s.x * 1000)} × ${Math.round(s.y * 1000)} × ${Math.round(s.z * 1000)} mm, ${knee.triangles} triangles` : 'Knee loading…');
  debug.set('speed', speed.text());
  debug.set('tour', `Tour ${tour.state}${tour.state === 'run' ? ` · stop ${tour.i + 1}/9 · ${tour.whyText()}` : ''} · ${S.settings.tour.results.length} saved`);
  const cs = S.settings.contact, cl = contact.live;
  debug.set('contact', !cs.on ? 'Contact OFF' : `Contact: tip ${cl ? cl.tip.gapMM.toFixed(1) : '—'} · shaft ${cl ? cl.shaft.gapMM.toFixed(1) : '—'} mm · scuffs ${contact.total()}` + (dent.text() ? ` · ${dent.text()}` : ''));
  const tl = tri.live;
  const bs = S.settings.box;
  debug.set('box', !bs.on ? 'Box mode off' : !bs.contact.on ? 'Box contact stop OFF' : `Box: ${box.contactLine('scope')} · ${box.contactLine('probe')} · cartilage hits ${box.hitsTotal()}`);
  debug.set('tri', `Triangulation:${!tl ? '—' : tl.why || (tl.inView ? `tip in view ${tl.mm.toFixed(0)} mm` : 'tip not in view')} · drill ${tri.drill.state} · ${S.settings.tri.results.length} saved`);
  debug.set('shaver', shaver.debugLine());
  debug.set('ver', `${APP_VERSION} · ${inMR ? 'MR' : '3D viewer'}`);
  debug.show();
  if (panel.mesh.visible) panelDirty = true;
}

// ---------- start ----------
async function start() {
  await readNotes();
  rod.visibleLenM = notesVisibleM;
  if (!S.info.saved && notesLengthM) { S.settings.rod.lengthM = notesLengthM; rodSource = NOTES_SRC; }
  else if (!S.info.saved) rodSource = 'default, landmarks.txt blank';
  rod.apply();
  panelDirty = true;
  refreshPageSliders();
  $('calinfo').textContent = `${calibText()} ${calNew.summary()}.`;
  xr.showModels(S.settings.showControllers);

  reg.names = notes.names;
  check.names = notes.names;
  refreshRegInfo();
  $('checkinfo').textContent = checkSummary();
  refreshTourInfo();
  knee = await loadKnee(KNEE_URL, f => { $('loadtext').textContent = `Loading knee… ${Math.round(f * 100)}%`; });
  scene.add(knee.group);
  kneeToViewer(knee);
  scope.setKnee(knee);
  refreshPartsInfo();
  parts.load().then(ok => {
    if (!ok) return;
    scope.setParts(parts); men.attach(); refreshPartsInfo(); panelDirty = true;
    if (S.settings.disease.caseId !== 'none') disease.setCase(S.settings.disease.caseId, false);   // the saved disease case
    acl.load();                           // disease phase 2: takes over the atlas ACL (probing, the saved ACL case)
    setTimeout(() => tri.prepare(), 0);   // probe phase 6: soft tissue BVHs (line of sight to the probe tip)
    // compile the scope shaders now, so the first scope frame in the headset does not stall (Phase 6)
    const t0 = performance.now();
    scope.prewarm().then(() => { scope.warmMS = Math.round(performance.now() - t0); }).catch(err => console.warn('prewarm', err));
  })
    .catch(err => { console.warn('inside parts not loaded', err); });
  landmarks = new Landmarks({ knee, camera, dom: renderer.domElement, names: notes.names, ruler: notes.ruler });
  landmarks.buildPage({ buttons: $('lmbuttons'), hint: $('lmhint'), scale: $('lmscale'), clear: $('btnLmClear') });
  frameKnee(camera, controls, knee.sizeM);
  $('loading').hidden = true;

  // ?panel in the address shows the headset panel next to the knee (to check its layout on a phone)
  if (new URLSearchParams(location.search).has('panel')) {
    panel.mesh.visible = true;
    panel.mesh.position.set(0.3, 0, 0);
    camera.position.multiplyScalar(2.5); // step back so both fit
    controls.update();
  }

  let liveDrawT = 0;
  renderer.setAnimationLoop(time => {
    const dt = Math.min(clock.getDelta(), 0.1);
    speed.frame(time);                // fps meter + auto speed steps (MR)
    scope.followKnee();               // parts / scope copy follow the knee (viewer, floating or registered)
    if (renderer.xr.isPresenting) {
      xr.update();                    // buttons, laser (the grips were updated by three.js just before)
      updateMounts(dt, time / 1000);  // instruments follow the grips (smoothed); frozen + warning when tracking is lost
      probeCal.update(time / 1000);   // records the raw probe grip while a probe calibration step runs
      if (menu.tab() === 'probeAdj' && probeMount.visible) liveWander.add(probe.tipWorld(tmp), probe.dirWorld(new THREE.Vector3()), time / 1000);
      shaft.update();                 // probe shaft touches (scope tip in the probe grip frame)
      if (scope.turnPost(xr.rightStickX, dt)) S.changed(); // right thumbstick X = light post (saved when let go)
      calib.update(time / 1000);      // records the raw grip while a calibration step runs
      calNew.update(time / 1000);     // v29.0 NEW calibration: swirl / slide / dimple A / compare touches
      unBoxReg();                     // box mode: give the registration its own (Sawbones) pose while it updates
      reg.update(time / 1000, renderer.xr.getFrame(), renderer.xr.getReferenceSpace()); // dots, surface, anchor
      box.updateAnchor(renderer.xr.getFrame(), renderer.xr.getReferenceSpace());       // box mode: saved box on its Quest anchor
      kneePose.update(time / 1000);   // box mode: knee position (femur + patella), animated ~1 s
      boxKnee();                      // box mode: the atlas knee sits in the box (replaces the registration while box mode is on)
      if (reg.T) { kneeToRoom(knee, reg.T); kneeFloat = false; } // locked to the real knee
      const tb = performance.now();
      box.afterKnee(dt);              // box mode step 4: drawn scope / probe stop on the virtual bone + cartilage; then the overlay
      speed.addCPU('box', performance.now() - tb);
      scope.redEdge = box.redEdge();  // red edge of the scope picture while pushing (box mode)
      if (knee.group.visible !== (!S.settings.box.on && S.settings.kneeLook !== 'off' && (!!reg.T || kneeFloat))) applyKnee();
      check.update(time / 1000);      // accuracy check: dot touches, pivot swing (step 8)
      pcheck.update(time / 1000, menu.tab() === 'probeCheck');   // probe landmark check: spot ball, touches
      updateTouchMarks();
      men.update(menu.tab() === 'men' && xr.rightTriggerHeld);   // meniscus trace: records while the trigger is held
      if (placeFrames > 0 && --placeFrames === 0) {
        placeInFront(panel.mesh, 0.55, 0.28, 0.12);
        if (!loadMonitor()) placeInFront(monitor, 1.0, -0.25, 0);
      }
      if (grab) dragMonitor();
      else if (placeFrames === 0 && S.settings.scope.monitor.rel === 'knee') loadMonitor(); // follows the knee anchor
      const t0 = performance.now();
      scope.followKnee();
      const td = performance.now();
      disease.update(dt);             // disease phase 1: the probe moves torn meniscus pieces (before the dent + scope picture)
      acl.update(dt);                 // disease phase 2: the probe pushes / pulls the ACL or its stumps
      shaver.update(dt);              // disease phase 3: the shaver cuts meniscus (before the dent + scope picture)
      speed.addCPU('disease', performance.now() - td);
      dent.update(dt);                // probe phase 5: meniscus dent / lift under the probe (before the scope picture)
      scope.render(dt);               // the arthroscope picture, before the headset view
      speed.addCPU('scope', performance.now() - t0);
      tour.update(dt);                // tour: is the current stop centred? hits, path (Phase 6)
      const t2 = performance.now();
      contact.update(dt);             // probe phase 4: touches, buzz, cartilage scuffs
      tri.update();                   // probe phase 6: probe tip in the scope picture, triangulation drill
      speed.addCPU('contact', performance.now() - t2);
      // live numbers on the panel: redraw 10 times a second while recording, or on the Register / Menisci tab
      // (other tabs: 4 times a second with the debug lines; the panel skips the redraw when nothing changed)
      if ((calib.isRecording() || probeCal.isRecording() || check.isBusy() || pcheck.isBusy() || ['reg', 'men', 'check', 'probe', 'probeAdj', 'probeCheck', 'probeContact', 'probeTri', 'box', 'boxPos', 'boxContact', 'disease', 'diseaseAcl', 'diseaseShave'].includes(menu.tab())) && time - liveDrawT > 100) { liveDrawT = time; panelDirty = true; }
    } else {
      controls.update();
    }
    if (debug.tick(dt)) { refreshDebug(); if (renderer.xr.isPresenting) updateScopeInfo(); }
    if (panelDirty) { panelDirty = false; panel.draw(); }
    const t1 = performance.now();
    renderer.render(scene, camera);
    if (renderer.xr.isPresenting) speed.addCPU('eyes', performance.now() - t1);
  });
}

start().catch(err => {
  console.error(err);
  $('loadtext').textContent = 'Loading failed: ' + err.message;
});

// for checking things in the browser console (and automatic tests)
window.__app = { calNew, kneePose, swapHandsNow, effectiveProbe: effective, THREE, scene, camera, renderer, rod, rodMount, probe, probeMount, rodTrack, probeTrack, box, contact, dent, disease, acl, shaver, tri, updateScopeInfo, probeCal, shaft, liveWander, pcheck, xr, calib, reg, check, menu, poseFilter, S, controls, scope, monitor, parts, kneeQ, men, tipScan, tour, speed,
  get settings() { return S.settings; }, get panel() { return panel; }, get knee() { return knee; },
  get landmarks() { return landmarks; }, debug };

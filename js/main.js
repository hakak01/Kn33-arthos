// Knee arthroscopy MR simulator: start-up and frame loop.
// Outside MR: 3D viewer of the knee scan. In MR (Quest 3 passthrough): virtual rod on the right controller,
// floating panel with rod sliders + debug text. All lengths in metres; the user sees mm.
import * as THREE from 'three';
import * as S from './settings.js';
import { loadKnee, makeOrbit, frameKnee } from './viewer.js';
import { XRSystem, arSupported } from './xr.js';
import { Rod, ROD_PARAMS, setRodParam } from './rod.js';
import { Panel } from './panel.js';
import { Debug, mm } from './debug.js';

const APP_VERSION = 'v1.1 · session 1';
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
let notesLengthM = null;                                // rod length written in landmarks.txt (metres)
let rodSource = S.info.saved ? 'saved in this browser' : 'default';

/** Read "Controller to rod tip length = ___ mm" from landmarks.txt. */
async function readNotes() {
  try {
    const txt = await (await fetch('landmarks.txt', { cache: 'no-store' })).text();
    const m = txt.match(/rod tip length\s*=\s*([\d.]+)\s*mm/i);
    const v = m ? parseFloat(m[1]) : NaN;
    // landmarks.txt is measured from the controller front; the virtual rod starts at the grip point
    if (Number.isFinite(v) && v > 0) notesLengthM = (v + S.GRIP_TO_FRONT_M * 1000) / 1000; // mm sum first: no 0.16499…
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
let panel = null;           // headset panel, made just below the panel code
let knee = null;            // { group, sizeM, triangles }
let placeFrames = 0;        // frames to wait before placing the panel in front of the headset
let kneeInMR = false;

const xr = new XRSystem(renderer, scene, () => (panel ? [panel] : []));
xr.onConnect = s => { if (s.hand === 'right') s.grip.add(rod.group); };
xr.onDisconnect = s => { if (rod.group.parent === s.grip) s.grip.remove(rod.group); };
xr.onXButton = () => placeInFront(panel.mesh, 0.55, 0.28, 0.12);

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

// ---------- headset panel (canvas: 600 px wide, 1800 px per metre -> 33 cm) ----------
function makePanel() {
  const items = [{ type: 'label', x: 20, y: 14, w: 560, h: 40, size: 30, weight: 700, color: '#ffffff', label: 'Arthroscope rod (right controller)' }];
  ROD_PARAMS.forEach((p, i) => {
    const y = 100 + i * 88;
    const frac = () => (p.get(S.settings.rod) - p.min) / (p.max - p.min);
    const step = d => () => { setRodParam(p, p.get(S.settings.rod) + d); rodSource = 'adjusted'; S.changed(); };
    items.push(
      { type: 'button', x: 20, y, w: 64, h: 46, label: '−', onPress: step(-1) },
      { type: 'slider', x: 100, y, w: 400, h: 46, label: () => `${p.label}  ${fmt(p)}`, value: frac,
        onChange: v => { setRodParam(p, p.min + v * (p.max - p.min)); rodSource = 'adjusted'; S.changed(); } },
      { type: 'button', x: 516, y, w: 64, h: 46, label: '+', onPress: step(1) },
    );
  });
  const bw = 180, by = 640;
  items.push(
    { type: 'button', x: 20, y: by, w: bw, h: 60, size: 24, label: 'Reset rod', onPress: resetRod },
    { type: 'button', x: 210, y: by, w: bw, h: 60, size: 24, label: () => `Knee: ${kneeInMR ? 'on' : 'off'}`, active: () => kneeInMR, onPress: toggleKneeMR },
    { type: 'button', x: 400, y: by, w: bw, h: 60, size: 24, label: () => `Controllers: ${S.settings.showControllers ? 'on' : 'off'}`,
      active: () => S.settings.showControllers, onPress: () => { S.settings.showControllers = !S.settings.showControllers; S.changed(); } },
  );
  for (let i = 0; i < 7; i++) {
    items.push({ type: 'label', x: 24, y: 724 + i * 30, w: 560, h: 30, size: 22, color: '#9fe0b0', label: () => debug.text()[i] || '' });
  }
  items.push(
    { type: 'label', x: 24, y: 940, w: 560, h: 28, size: 20, color: '#8fa6b2', label: 'Left trigger = press · X = panel here · hold B = exit' },
    { type: 'button', x: 20, y: 980, w: 560, h: 76, size: 34, weight: 700, color: '#a31616', label: 'Exit MR', onPress: () => xr.exit() },
  );
  const p = new Panel({ width: 600 / 1800, height: 1076 / 1800, pxPerM: 1800, items });
  p.mesh.visible = false;
  scene.add(p.mesh);
  return p;
}

panel = makePanel();

function fmt(p) {
  const v = Math.round(p.get(S.settings.rod));
  return p.unit === '°' ? `${v}°` : `${v} mm`;
}

function toggleKneeMR() {
  if (!knee) return;
  kneeInMR = !kneeInMR;
  knee.group.visible = kneeInMR;
  if (kneeInMR) placeInFront(knee.group, 0.45, 0, 0.3);
  panel.draw();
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
    return () => { input.value = Math.round(p.get(S.settings.rod)); out.textContent = fmt(p); };
  });
  return () => rows.forEach(r => r());
}
const refreshPageSliders = buildPageSliders();

$('btnReset').onclick = resetRod;
$('btnExport').onclick = () => S.exportJSON();
$('btnImport').onclick = () => $('fileImport').click();
$('fileImport').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  try { await S.importJSON(f); rodSource = 'imported'; status('Settings imported.'); } catch (err) { status('Import failed: ' + err.message); }
  e.target.value = '';
};

let panelDirty = false;
S.onChange(() => {
  rod.apply();
  refreshPageSliders();
  xr.showModels(S.settings.showControllers);
  panelDirty = true;
});

function status(text) { $('status').textContent = text; }

// ---------- entering and leaving MR ----------
let saved = null; // the 3D viewer's camera, restored after MR

$('btnExit').onclick = () => xr.exit();
arSupported().then(ok => {
  const b = $('btnEnter');
  b.disabled = !ok;
  if (!ok) { status('Enter MR needs the Meta Quest Browser (https). On this device you can only view the knee.'); return; }
  b.onclick = async () => {
    try { await xr.enter(); } catch (err) { console.error(err); status('Could not start MR: ' + err.message); }
  };
});

renderer.xr.addEventListener('sessionstart', () => {
  saved = { pos: camera.position.clone(), quat: camera.quaternion.clone(), fov: camera.fov };
  scene.background = null;            // passthrough: the real room shows behind
  controls.enabled = false;
  if (knee) knee.group.visible = kneeInMR;
  panel.mesh.visible = true;
  placeFrames = 10;                   // wait until the headset pose is known, then place the panel
  $('btnEnter').hidden = true;
  $('btnExit').hidden = false;
});

renderer.xr.addEventListener('sessionend', () => {
  scene.background = BG;
  panel.mesh.visible = false;
  if (knee) { knee.group.visible = true; knee.group.position.set(0, 0, 0); knee.group.rotation.set(0, 0, 0); }
  kneeInMR = false;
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
  debug.set('rod', `Rod ${Math.round(S.settings.rod.lengthM * 1000)} mm (${rodSource})`);
  const s = knee && knee.sizeM;
  debug.set('knee', s ? `Knee ${Math.round(s.x * 1000)} × ${Math.round(s.y * 1000)} × ${Math.round(s.z * 1000)} mm, ${knee.triangles} triangles` : 'Knee loading…');
  debug.set('ver', `${APP_VERSION} · ${inMR ? 'MR' : '3D viewer'}`);
  debug.show();
  if (panel.mesh.visible) panelDirty = true;
}

// ---------- start ----------
async function start() {
  await readNotes();
  if (!S.info.saved && notesLengthM) { S.settings.rod.lengthM = notesLengthM; rodSource = NOTES_SRC; }
  else if (!S.info.saved) rodSource = 'default, landmarks.txt blank';
  rod.apply();
  panelDirty = true;
  refreshPageSliders();
  xr.showModels(S.settings.showControllers);

  knee = await loadKnee(KNEE_URL, f => { $('loadtext').textContent = `Loading knee… ${Math.round(f * 100)}%`; });
  scene.add(knee.group);
  frameKnee(camera, controls, knee.sizeM);
  $('loading').hidden = true;

  // ?panel in the address shows the headset panel next to the knee (to check its layout on a phone)
  if (new URLSearchParams(location.search).has('panel')) {
    panel.mesh.visible = true;
    panel.mesh.position.set(0.3, 0, 0);
    camera.position.multiplyScalar(2.5); // step back so both fit
    controls.update();
  }

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    if (renderer.xr.isPresenting) {
      xr.update();
      if (placeFrames > 0 && --placeFrames === 0) placeInFront(panel.mesh, 0.55, 0.28, 0.12);
    } else {
      controls.update();
    }
    if (debug.tick(dt)) refreshDebug();
    if (panelDirty) { panelDirty = false; panel.draw(); }
    renderer.render(scene, camera);
  });
}

start().catch(err => {
  console.error(err);
  $('loadtext').textContent = 'Loading failed: ' + err.message;
});

// for checking things in the browser console (and automatic tests)
window.__app = { THREE, scene, camera, renderer, rod, xr, settings: S.settings, get panel() { return panel; }, get knee() { return knee; }, debug };

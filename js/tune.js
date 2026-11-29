// REALISM PLAN Phase 5: desktop tune page (tune.html). No headset needed.
// - The same scope as in MR (js/scope.js: atlas knee, soft tissue, optics, stop rule), driven by the mouse:
//   drag = look around, wheel = in/out, right-drag / Shift-drag = slide, keys W/S A/D R/F, Q/E roll, ←/→ light post.
//   "Views" jump to standard places (notch, compartments, pouch…). Below: an overview of where the scope is.
// - Next to it: your screenshot (Add screenshots…), cropped to its round picture (js/look.js fitCircle), kept only in
//   this browser (IndexedDB), never uploaded. A table compares brightness, colour, saturation, contrast, edge/centre.
//   "Match colours" moves the camera colour, Light %, saturation and contrast toward the screenshot (4 steps).
// - Sliders: camera colour, tissue colours, shine, light fall-off, haze, lens. They change settings.look / optics / scope
//   (saved in this browser like the app's settings). Presets: built-in looks; Save / Load preset = JSON file with only
//   the look keys (the main page's "Import JSON" also accepts it on the Quest; calibration is never touched).
// Code in metres; the user sees mm and degrees.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as S from './settings.js';
import { loadKnee, kneeToViewer, setKneeLook } from './viewer.js';
import { Scope, postClock } from './scope.js';
import { Parts } from './parts.js';
import { MeniscusTrace } from './meniscus.js';
import { fitCircle, circleStats, matchStep, presetOf, isPreset, BUILTIN, builtinPreset, PRESET_OPTICS, PRESET_SCOPE } from './look.js';

const TUNE_VERSION = 'v10.0 · Phase 5 tune page';
const $ = id => document.getElementById(id);
const OV = 0.42;                          // overview strip height (× the scope picture size)
const RIM = 0.98;                         // round picture radius / half the square (same as scope.snapshot)
const D2R = THREE.MathUtils.DEG2RAD;
const UP = new THREE.Vector3(0, 1, 0);    // scan frame: +y = from the tibia toward the femur (image "up")
// standard places, scan frame mm: lens position p, looking at t (lens view direction, the 30° tilt included)
const VIEWS = [
  { name: 'Notch (ACL)', p: [-12, -38, 14], t: [-4, -32, 0] },
  { name: 'Medial compartment', p: [14, -44, 18], t: [18, -52, -6] },
  { name: 'Lateral compartment', p: [-22, -44, 18], t: [-24, -52, -6] },
  { name: 'Patellofemoral joint', p: [-4, -37, 15], t: [0, -25, 13], up: [0, 0, -1] },
  { name: 'Suprapatellar pouch', p: [-4, 4, 6], t: [-4, 2, -30] },
];

S.load();
S.settings.scope.on = true;
const status = t => { $('status').textContent = t; };

// ---------- renderer, scene ----------
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0f1a20);
scene.add(new THREE.HemisphereLight(0xffffff, 0x404850, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(1, 2, 1.5);
scene.add(sun);

// ---------- a mouse-driven "rod": the scope hangs on it like on the right controller ----------
const mount = new THREE.Group();          // world pose = knee scan frame × pose (set every frame)
mount.matrixAutoUpdate = false;
scene.add(mount);
const _q = new THREE.Quaternion();
const rod = {
  group: new THREE.Group(), aim: new THREE.Group(), shaft: { scale: { z: 0 } },   // tip = aim origin, rod along -Z
  tipWorld: v => rod.aim.getWorldPosition(v),
  dirWorld: v => v.set(0, 0, -1).applyQuaternion(rod.aim.getWorldQuaternion(_q)),
};
mount.add(rod.group);
rod.group.add(rod.aim);
const scope = new Scope({ renderer, scene, rod });
const parts = new Parts();
// overview markers (room view only, layer 0): shaft behind the tip, yellow tip, green view line from the lens
const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.1, 12).rotateX(Math.PI / 2).translate(0, 0, 0.05),
  new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: 0.7 }));
const tipBall = new THREE.Mesh(new THREE.SphereGeometry(0.0025, 16, 10), new THREE.MeshBasicMaterial({ color: 0xffe14d }));
rod.aim.add(shaft, tipBall);
const viewLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -0.025)]),
  new THREE.LineBasicMaterial({ color: 0x3fe07a }));
scope.lens.add(viewLine);

// pose of the real tip in the knee scan frame (metres) and the rod's turn (-Z = along the rod, +Y = camera head up)
const pose = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
let viewName = '';

/** Jump to a standard view: lens at p (mm), its view (30° lens + light post included) toward t, image up = v.up or scan +y. */
function setView(v) {
  const p = new THREE.Vector3(...v.p).multiplyScalar(0.001), d = new THREE.Vector3(...v.t).multiplyScalar(0.001).sub(p).normalize();
  const up = v.up ? new THREE.Vector3(...v.up) : UP;
  const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), d, Math.abs(d.dot(up)) > 0.98 ? new THREE.Vector3(1, 0, 0) : up);
  scope.setLens();
  pose.q.setFromRotationMatrix(m).multiply(scope.lens.quaternion.clone().invert());
  pose.p.copy(p);
  viewName = v.name;
}

/** Move the mount to the pose (call after scope.followKnee()). */
function updateMount() {
  mount.matrix.compose(pose.p, pose.q, new THREE.Vector3(1, 1, 1)).premultiply(scope.kneeWrap.matrixWorld);
  mount.matrixWorldNeedsUpdate = true;
  mount.updateMatrixWorld(true);
}

// ---------- mouse + keys ----------
const local = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(pose.q);
const turn = (axis, deg) => { pose.q.multiply(new THREE.Quaternion().setFromAxisAngle(axis, deg * D2R)).normalize(); viewName = ''; };
const move = (x, y, z) => { pose.p.add(local(x, y, z)); viewName = ''; };
const hit = $('simHit');
let drag = null;
hit.addEventListener('contextmenu', e => e.preventDefault());
hit.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, slide: e.button === 2 || e.shiftKey }; hit.setPointerCapture(e.pointerId); });
hit.addEventListener('pointerup', () => { drag = null; });
hit.addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  if (drag.slide) move(-dx * 0.00005, dy * 0.00005, 0);          // 0.05 mm per pixel
  else { turn(new THREE.Vector3(0, 1, 0), dx * 0.25); turn(new THREE.Vector3(1, 0, 0), dy * 0.25); }   // 0.25° per pixel
});
hit.addEventListener('wheel', e => { e.preventDefault(); move(0, 0, Math.sign(e.deltaY) * (e.shiftKey ? 0.0001 : 0.0005)); }, { passive: false });
window.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  const k = e.key.toLowerCase(), mm = 0.001;
  const keys = { w: () => move(0, 0, -mm), s: () => move(0, 0, mm), a: () => move(-mm, 0, 0), d: () => move(mm, 0, 0),
    r: () => move(0, mm, 0), f: () => move(0, -mm, 0), q: () => turn(new THREE.Vector3(0, 0, 1), 5), e: () => turn(new THREE.Vector3(0, 0, 1), -5),
    arrowleft: () => setPost(-10), arrowright: () => setPost(10) };
  if (keys[k]) { keys[k](); e.preventDefault(); }
});
function setPost(dDeg) { const s = S.settings.scope; s.postDeg = ((s.postDeg + dDeg) % 360 + 360) % 360; S.changed(); }

for (const v of VIEWS) {
  const b = document.createElement('button');
  b.textContent = v.name;
  b.onclick = () => setView(v);
  $('views').appendChild(b);
}

// ---------- overview camera (bottom strip) ----------
const ovCam = new THREE.PerspectiveCamera(30, 1 / OV, 0.01, 5);
ovCam.position.set(0.22, 0.12, 0.42);      // the knee (≈ 190 mm) fits in the strip
const ov = new OrbitControls(ovCam, $('ovHit'));
ov.enableDamping = true;

// ---------- the round monitor picture, drawn straight to the canvas ----------
const monScene = new THREE.Scene();
monScene.background = new THREE.Color(0);
monScene.add(new THREE.Mesh(scope.screen.geometry, scope.screen.material));
const MON_H = 0.49 * 0.6 / (16 / 9);      // same crop as scope.snapshot()
const monCam = new THREE.OrthographicCamera(-MON_H, MON_H, MON_H, -MON_H, -1, 1);

// ---------- sizes ----------
const refCv = $('ref'), rctx = refCv.getContext('2d', { willReadFrequently: true });
function onResize() {
  const s = hit.clientWidth || 400, dpr = renderer.getPixelRatio();
  renderer.setSize(s, Math.round(s * (1 + OV)), false);
  ovCam.aspect = 1 / OV; ovCam.updateProjectionMatrix();
  refCv.width = refCv.height = Math.round(s * dpr);
  drawRef();
}
window.addEventListener('resize', onResize);

// ---------- settings controls ----------
const path = k => { const [a, b] = k.split('.'); return [S.settings[a], b]; };
const get = k => { const [o, b] = path(k); return o[b]; };
const LOOK_KEYS = new Set(['look', 'optics']);
function set(k, v) {
  const [o, b] = path(k);
  o[b] = v;
  if (LOOK_KEYS.has(k.split('.')[0]) || k === 'scope.lightPct' || k === 'scope.fovDeg') S.settings.look.name = 'Custom';
  S.changed();
}
const pct = v => `${Math.round(v)} %`;
const GROUPS = [
  ['Camera colour', true, [
    { k: 'look.warm', label: 'Cool ↔ warm', min: -100, max: 100, step: 1, fmt: v => (v > 0 ? `warm ${v}` : v < 0 ? `cool ${-v}` : '0') },
    { k: 'look.tint', label: 'Pink ↔ green', min: -100, max: 100, step: 1, fmt: v => (v > 0 ? `green ${v}` : v < 0 ? `pink ${-v}` : '0') },
    { k: 'look.satPct', label: 'Saturation', min: 0, max: 200, step: 1, fmt: pct },
    { k: 'look.contrastPct', label: 'Contrast', min: 50, max: 200, step: 1, fmt: pct },
    { k: 'scope.lightPct', label: 'Brightness (Light)', min: 20, max: 300, step: 5, fmt: pct },
    { k: 'look.vignettePct', label: 'Dark edge', min: 0, max: 90, step: 1, fmt: pct },
    { k: 'optics.autoExp', label: 'Auto-exposure', type: 'toggle' },
  ]],
  ['Tissue colours', true, [
    { k: 'look.cartilage', label: 'Cartilage', type: 'color' }, { k: 'look.meniscus', label: 'Menisci', type: 'color' },
    { k: 'look.ligament', label: 'ACL / PCL', type: 'color' }, { k: 'look.synovium', label: 'Synovium', type: 'color' },
    { k: 'look.fat', label: 'Fat pad', type: 'color' }, { k: 'look.vessel', label: 'Vessels', type: 'color' },
    { k: 'look.bone', label: 'Bare bone', type: 'color' },
  ]],
  ['Shine (wet film)', true, [
    { k: 'look.filmPct', label: 'Wet film', min: 0, max: 100, step: 1, fmt: pct },
    { k: 'look.spotPct', label: 'Highlight size', min: 25, max: 400, step: 5, fmt: pct },
    { k: 'look.roughPct', label: 'Roughness', min: 30, max: 200, step: 5, fmt: pct },
    { k: 'look.detailPct', label: 'Fibres + bumps', min: 0, max: 200, step: 5, fmt: pct },
    { k: 'optics.wet', label: 'Wet look', type: 'toggle' },
  ]],
  ['Light + saline', true, [
    { k: 'look.fillPct', label: 'Fill light (bounce)', min: 0, max: 100, step: 1, fmt: pct },
    { k: 'look.falloff', label: 'Light fall-off power', min: 0.5, max: 3, step: 0.1, fmt: v => `${v.toFixed(1)}${Math.abs(v - 2) < 0.05 ? ' (1/d²)' : ''}` },
    { k: 'optics.hazePct', label: 'Saline haze', min: 0, max: 100, step: 5, fmt: pct },
    { k: 'look.haze', label: 'Haze colour', type: 'color' },
    { k: 'optics.saline', label: 'Particles + bubbles', type: 'toggle' },
    { k: 'optics.camera', label: 'Fringe + noise', type: 'toggle' },
  ]],
  ['Lens', false, [
    { k: 'scope.fovDeg', label: 'Field of view', min: 60, max: 120, step: 1, fmt: v => `${v}°` },
    { k: 'optics.distortPct', label: 'Distortion (50 = fisheye)', min: 0, max: 100, step: 5, fmt: pct },
    { k: 'scope.postDeg', label: 'Light post', min: 0, max: 355, step: 5, fmt: v => postClock(v) },
    { k: 'scope.lensDeg', label: 'Lens angle', type: 'choice', choices: [0, 30, 70], fmt: v => `${v}°` },
  ]],
];
const refreshers = [];
for (const [title, open, items] of GROUPS) {
  const box = document.createElement('details');
  box.open = open;
  box.innerHTML = `<summary>${title}</summary>`;
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 's';
    row.innerHTML = `<span>${it.label}</span>`;
    let input, out = document.createElement('output');
    if (it.type === 'toggle' || it.type === 'choice') {
      input = document.createElement('button');
      input.onclick = () => {
        if (it.type === 'toggle') set(it.k, !get(it.k));
        else set(it.k, it.choices[(it.choices.indexOf(get(it.k)) + 1) % it.choices.length]);
      };
      refreshers.push(() => {
        const v = get(it.k);
        input.textContent = it.type === 'toggle' ? (v ? 'ON' : 'off') : it.fmt(v);
        input.classList.toggle('on', it.type === 'toggle' && v);
      });
    } else if (it.type === 'color') {
      input = document.createElement('input');
      input.type = 'color';
      input.addEventListener('input', () => set(it.k, input.value));
      refreshers.push(() => { input.value = get(it.k); out.textContent = get(it.k); });
    } else {
      input = document.createElement('input');
      Object.assign(input, { type: 'range', min: it.min, max: it.max, step: it.step });
      input.addEventListener('input', () => set(it.k, Number(input.value)));
      refreshers.push(() => { input.value = get(it.k); out.textContent = it.fmt(get(it.k)); });
    }
    input.dataset.k = it.k;
    row.append(input, out);
    box.appendChild(row);
  }
  $('ctl').appendChild(box);
}
const hint = document.createElement('p');
hint.className = 'hint';
hint.innerHTML = 'Everything is saved in this browser at once. To use your look on the Quest: <b>Save preset</b>, copy the file ' +
  'to the Quest, then on the main page tap <b>Import JSON</b> (only the look changes, not your calibration).';
$('ctl').appendChild(hint);

function refreshUI() {
  for (const r of refreshers) r();
  const sel = $('preset'), names = Object.keys(BUILTIN), cur = S.settings.look.name;
  sel.innerHTML = [...names, ...(names.includes(cur) ? [] : [cur])].map(n => `<option>${n}</option>`).join('');
  sel.value = cur;
}

// ---------- presets ----------
/** Use a preset (look + its optics/scope keys only). */
function applyPreset(p) {
  Object.assign(S.settings.look, S.defaults().look, p.look);
  for (const k of PRESET_OPTICS) if (p.optics && k in p.optics) S.settings.optics[k] = p.optics[k];
  for (const k of PRESET_SCOPE) if (p.scope && k in p.scope) S.settings.scope[k] = p.scope[k];
  S.changed();
}
$('preset').onchange = e => { applyPreset(builtinPreset(e.target.value, S.defaults())); status(`Preset "${e.target.value}" in use.`); };
$('btnReset').onclick = () => { applyPreset(builtinPreset('Default (v9.0)', S.defaults())); status('Look reset to the default (v9.0).'); };
$('btnSave').onclick = () => {
  const old = S.settings.look.name, name = (prompt('Name for this look:', old === 'Custom' ? 'My look' : old) || old).trim() || old;
  S.settings.look.name = name;
  S.changed();
  const blob = new Blob([JSON.stringify(presetOf(S.settings, name), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `scope-look-${name.replace(/[^\w-]+/g, '-').toLowerCase()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  status(`Saved "${a.download}". On the Quest: main page → Import JSON.`);
};
$('btnLoad').onclick = () => $('filePreset').click();
$('filePreset').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const o = JSON.parse(await f.text());
    if (!o.look) throw new Error('no look in this file');
    applyPreset(isPreset(o) ? o : presetOf({ ...S.settings, ...o, look: { ...S.settings.look, ...o.look } }));   // a full settings file: its look only
    status(`Preset "${S.settings.look.name}" loaded.`);
  } catch (err) { status('Could not load: ' + err.message); }
};

// ---------- screenshots (kept in this browser only: IndexedDB) ----------
const refs = [];        // { id, name, bmp, fit: { cx, cy, R }, adj: { x, y, s } }
let cur = null;
const DB = 'knee-tune-refs';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('refs', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idbDo(fn) {
  try {
    const db = await idb();
    return await new Promise(res => { const t = db.transaction('refs', 'readwrite'), q = fn(t.objectStore('refs')); t.oncomplete = () => res(q && q.result); t.onerror = () => res(null); });
  } catch (e) { return null; }   // private window / blocked storage: the screenshots just are not remembered
}
const saveRef = r => idbDo(st => st.put({ id: r.id, name: r.name, blob: r.blob, fit: r.fit, adj: r.adj }));

/** Find the round picture in a screenshot (on a copy at most 900 px wide). */
function autoFit(r) {
  const k = Math.min(1, 900 / r.bmp.width), w = Math.round(r.bmp.width * k), h = Math.round(r.bmp.height * k);
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.drawImage(r.bmp, 0, 0, w, h);
  const f = fitCircle(g.getImageData(0, 0, w, h).data, w, h);
  r.adj = { x: 0, y: 0, s: 1 };
  if (f) { r.fit = { cx: f.cx / k, cy: f.cy / k, R: f.R / k, y0: f.y0 / k, y1: f.y1 / k }; return true; }
  r.fit = { cx: r.bmp.width / 2, cy: r.bmp.height / 2, R: Math.min(r.bmp.width, r.bmp.height) * 0.45, y0: 0, y1: r.bmp.height };
  return false;
}

async function addRef(blob, name, rec) {
  const r = { id: rec ? rec.id : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, blob, bmp: await createImageBitmap(blob) };
  if (rec && rec.fit) { r.fit = rec.fit; r.adj = rec.adj || { x: 0, y: 0, s: 1 }; r.found = true; } else r.found = autoFit(r);
  refs.push(r);
  if (!rec) saveRef(r);
  return r;
}
function select(r) { cur = r; drawRef(); drawThumbs(); }
function drawThumbs() {
  $('thumbs').innerHTML = '';
  for (const r of refs) {
    const b = document.createElement('button');
    b.textContent = r.name.replace(/\.[a-z]+$/i, '').slice(0, 28);
    b.className = r === cur ? 'sel' : '';
    b.onclick = () => select(r);
    $('thumbs').appendChild(b);
  }
}
/** Scale (canvas px per screenshot px) and the circle centre of the current screenshot. */
function refXf() {
  const S2 = refCv.width / 2, f = cur.fit, a = cur.adj;
  return { k: RIM * S2 / f.R * a.s, cx: f.cx + a.x, cy: f.cy + a.y, S2 };
}
function drawRef() {
  const W = refCv.width;
  rctx.fillStyle = '#000';
  rctx.fillRect(0, 0, W, W);
  if (!cur) {
    rctx.fillStyle = '#8fa6b2'; rctx.font = `${Math.round(W / 26)}px system-ui`; rctx.textAlign = 'center';
    rctx.fillText('Add a screenshot of a real arthroscopy', W / 2, W / 2);
    return;
  }
  const { k, cx, cy, S2 } = refXf();
  rctx.save();
  rctx.beginPath(); rctx.arc(S2, S2, RIM * S2, 0, Math.PI * 2); rctx.clip();
  rctx.setTransform(k, 0, 0, k, S2 - cx * k, S2 - cy * k);
  const f = cur.fit, y0 = f.y0 ?? 0, y1 = f.y1 ?? cur.bmp.height;
  rctx.beginPath(); rctx.rect(0, y0, cur.bmp.width, y1 - y0); rctx.clip();   // only the picture inside the black frame
  rctx.drawImage(cur.bmp, 0, 0);
  rctx.restore();
}
$('btnAddRef').onclick = () => $('fileRef').click();
$('fileRef').onchange = async e => {
  const files = [...e.target.files];
  e.target.value = '';
  let last = null, miss = 0;
  for (const f of files) { try { last = await addRef(f, f.name); if (!last.found) miss++; } catch (err) { status(`Could not read ${f.name}`); } }
  if (last) select(last);
  if (last) status(miss ? `${miss} screenshot(s): round picture not found, drag / zoom it by hand.` : 'Screenshot added; round picture found.');
};
$('btnFit').onclick = () => { if (!cur) return; const ok = autoFit(cur); saveRef(cur); drawRef(); status(ok ? 'Round picture found.' : 'Round picture not found: drag / zoom by hand.'); };
/** Forget a screenshot (here and in this browser's store). */
function removeRef(r) {
  idbDo(st => st.delete(r.id));
  refs.splice(refs.indexOf(r), 1);
  if (cur === r) select(refs[refs.length - 1] || null);
}
$('btnDelRef').onclick = () => { if (cur) removeRef(cur); };
let rdrag = null, saveT = 0;
const saveSoon = () => { clearTimeout(saveT); const r = cur; saveT = setTimeout(() => saveRef(r), 400); };
refCv.addEventListener('pointerdown', e => { if (cur) { rdrag = { x: e.clientX, y: e.clientY }; refCv.setPointerCapture(e.pointerId); } });
refCv.addEventListener('pointerup', () => { rdrag = null; });
refCv.addEventListener('pointermove', e => {
  if (!rdrag) return;
  const k = refXf().k / (refCv.width / refCv.clientWidth);
  cur.adj.x -= (e.clientX - rdrag.x) / k; cur.adj.y -= (e.clientY - rdrag.y) / k;
  rdrag = { x: e.clientX, y: e.clientY };
  drawRef(); saveSoon();
});
refCv.addEventListener('wheel', e => { if (!cur) return; e.preventDefault(); cur.adj.s *= Math.exp(-e.deltaY * 0.001); drawRef(); saveSoon(); }, { passive: false });

// ---------- measuring + matching ----------
/** Stats of the scope's round picture (same crop and maths as the screenshot). */
function simStats() { const n = 256, buf = scope.snapshot(n); return circleStats(buf, n, n, n / 2, n / 2, RIM * n / 2); }
function refStats() {
  if (!cur) return null;
  const W = refCv.width;
  return circleStats(rctx.getImageData(0, 0, W, W).data, W, W, W / 2, W / 2, RIM * W / 2);
}
const ROWS = [
  ['Brightness', s => `${(s.lum * 100).toFixed(1)} %`], ['Red / green', s => (s.mean[0] / s.mean[1]).toFixed(2)],
  ['Blue / green', s => (s.mean[2] / s.mean[1]).toFixed(2)], ['Saturation', s => s.sat.toFixed(2)],
  ['Contrast', s => s.logStd.toFixed(2)], ['Edge / centre', s => (s.ring / Math.max(s.centre, 1e-4)).toFixed(2)],
];
function drawStats() {
  const a = simStats(), b = refStats();
  $('stats').innerHTML = `<tr><th></th><th>Scope</th><th>Screenshot</th></tr>` +
    ROWS.map(([n, f]) => `<tr><td>${n}</td><td>${a ? f(a) : '—'}</td><td>${b ? f(b) : '—'}</td></tr>`).join('');
  return { sim: a, ref: b };
}
const wait = ms => new Promise(r => setTimeout(r, ms));
/** Match the camera colour, brightness, saturation and contrast to the screenshot (4 steps, the picture settles between). */
async function match(steps = 4, waitMs = 1200) {
  if (!cur) { status('Add a screenshot first.'); return null; }
  const L = S.settings.look, sc = S.settings.scope;
  let v = null;
  for (let i = 0; i < steps; i++) {
    status(`Matching… step ${i + 1} of ${steps}`);
    const sim = simStats(), ref = refStats();
    v = matchStep({ warm: L.warm, tint: L.tint, satPct: L.satPct, contrastPct: L.contrastPct, lightPct: sc.lightPct }, ref, sim);
    Object.assign(L, { warm: v.warm, tint: v.tint, satPct: v.satPct, contrastPct: v.contrastPct, name: 'Custom' });
    sc.lightPct = v.lightPct;
    S.changed();
    await wait(waitMs);
  }
  status(`Matched to "${cur.name}": warm ${v.warm}, green ${v.tint}, saturation ${v.satPct} %, contrast ${v.contrastPct} %, ` +
    `brightness ${v.lightPct} %. Now tune by eye (tissue colours, shine, field of view).`);
  return v;
}
$('btnMatch').onclick = () => match();

// ---------- settings changed ----------
window.addEventListener('pagehide', () => S.save());   // a change just before closing the page is not lost
S.onChange(() => {
  scope.applySettings();
  if (parts.manifest) { parts.apply(); scope.usePlain(); }
  refreshUI();
});

// ---------- debug ----------
let frames = 0, fpsT = performance.now(), fps = 0;
function drawDebug() {
  const f1 = x => (x === null || !Number.isFinite(x) ? '—' : x.toFixed(1)), p = pose.p.toArray().map(x => (x * 1000).toFixed(1)).join(', ');
  const s = S.settings.scope;
  $('debug').textContent = [`${TUNE_VERSION} · ${fps.toFixed(0)} fps · picture ${scope.rt.width} px`,
    `Tip (scan) ${p} mm${viewName ? ` · ${viewName}` : ''}`,
    `Lens → surface ${f1(scope.lensMM)} mm${scope.clamped ? ` · TOUCHING (held ${f1(scope.backS * 1000)} mm back)` : ''}${scope.outside ? ' · OUTSIDE the joint' : ''}`,
    `${s.lensDeg}° lens · post ${postClock(s.postDeg)} · FOV ${s.fovDeg}° · exposure ×${scope.gain.toFixed(2)}${S.settings.optics.autoExp ? ' (auto)' : ''}`,
    `Look: ${S.settings.look.name}${scope.tissue && scope.tissue.mm > 0.05 ? ` · in soft tissue ${f1(scope.tissue.mm)} mm` : ''}`].join('\n');
}

// ---------- start ----------
async function start() {
  status('Loading the knee…');
  const knee = await loadKnee('models/knee.glb');
  scene.add(knee.group);
  kneeToViewer(knee);
  setKneeLook(knee, 'see');
  scope.setKnee(knee);
  setView(VIEWS[0]);
  onResize();
  refreshUI();
  let last = performance.now(), statsT = 0;
  renderer.setAnimationLoop(() => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    scope.followKnee();
    updateMount();
    scope.render(dt);
    const w = hit.clientWidth, h = Math.round(w * (1 + OV));
    renderer.setScissorTest(true);
    renderer.setViewport(0, h - w, w, w); renderer.setScissor(0, h - w, w, w);
    renderer.render(monScene, monCam);
    renderer.setViewport(0, 0, w, h - w); renderer.setScissor(0, 0, w, h - w);
    ov.update();
    renderer.render(scene, ovCam);
    renderer.setScissorTest(false);
    frames++;
    if (now - fpsT > 500) { fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now; drawDebug(); }
    if (now - statsT > 1000) { statsT = now; drawStats(); }
  });
  const ok = await parts.load().catch(err => { console.warn('inside parts not loaded', err); return false; });
  if (ok) {
    scope.setParts(parts);
    new MeniscusTrace({ parts, tipScan: () => null, haptic: () => {} }).attach();   // your traced menisci, if any
  }
  status(ok ? '' : 'No inside parts found: the scope shows the plain scan.');
  for (const rec of (await idbDo(st => st.getAll())) || []) await addRef(rec.blob, rec.name, rec).catch(() => {});
  select(refs[0] || null);
  window.__tune.ready = true;
}

window.__tune = { THREE, scene, renderer, scope, parts, pose, S, VIEWS, setView, refs, simStats, refStats, match, applyPreset,
  select, addRef, removeRef, get cur() { return cur; }, get settings() { return S.settings; }, ready: false };
start().catch(err => { console.error(err); status('Loading failed: ' + err.message); });

// Label tool for the two scans, made for a phone:
//   label.html            = inside scan  models/knee_open.glb (patella pushed aside) -> knee_open_labels.json
//   label.html?scan=knee  = outside scan models/knee.glb (patella in place)         -> knee_labels.json
//   (on knee.glb: label femur, tibia, fibula, patella, patellar tendon where you see them; the build uses them
//    as the anatomical target positions)
// Every triangle gets one label (js/partlabels.js). First an automatic guess from the photo colour
// (orange = "Rubber?", pale = "Bone?", rest = Ignore; the two biggest bone pieces are guessed as Femur and Tibia),
// then fixed by hand:
//   View  = one finger turns, two fingers zoom / move.
//   Brush = one finger paints the chosen label (size slider, mm) on the touched surface and what is joined to it;
//           two fingers still zoom / move.
//   Fill  = tap a spot: the whole connected area with that same label gets the chosen label.
// Saved in this browser; "Export labels JSON" makes the file that tools/parts/build.mjs uses.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshBVH } from 'three-mesh-bvh';
import { makeOrbit, frameKnee } from './viewer.js';
import { LABELS, L, BUTTON_ORDER, autoLabels, neighbourFn, toText, fromText, counts } from './partlabels.js';

const SCANS = {
  open: { url: 'models/knee_open.glb', name: 'knee_open.glb', key: 'knee-open-labels-v1', file: 'knee_open_labels.json',
    kind: 'knee-open-labels', title: 'Label the INSIDE scan (knee_open.glb)', other: 'Switch to outside scan' },
  knee: { url: 'models/knee.glb', name: 'knee.glb', key: 'knee-labels-v1', file: 'knee_labels.json',
    kind: 'knee-labels', title: 'Label the OUTSIDE scan (knee.glb, patella in place)', other: 'Switch to inside scan' },
};
const SCAN = new URLSearchParams(location.search).get('scan') === 'knee' ? SCANS.knee : SCANS.open;
const MODEL_URL = SCAN.url, MODEL_NAME = SCAN.name, KEY = SCAN.key;
document.getElementById('title').textContent = SCAN.title;
document.title = SCAN.title;
const UNDO_MAX = 30;
const MIX = [{ v: 0.5, t: 'half' }, { v: 0.85, t: 'labels' }, { v: 0, t: 'photo only' }];
const $ = id => document.getElementById(id);

// ---------- renderer, scene, camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
$('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0f1a20);
const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.003, 10);
const controls = makeOrbit(camera, renderer.domElement);
controls.minDistance = 0.02;  // 20 mm: zoom in close for small parts

// ---------- state ----------
let n = 0;             // triangles
let labels = null;     // Uint8Array, one label per triangle
let auto = null;       // the automatic guesses
let mesh = null, bvh = null, colourAttr = null, origOf = null, nbr = null;
let tool = 'view', cur = L.femur, mixIdx = 0;
const undo = [];
let stroke = null;     // { old: Map(tri -> old label), t0 }
const linear = LABELS.map(l => new THREE.Color(l.color)); // label colours (linear)

// ---------- loading ----------
async function load() {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL, e => {
    if (e.total) $('loadtext').textContent = `Loading scan… ${Math.round(e.loaded / e.total * 100)}%`;
  });
  let src = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(o => { if (o.isMesh && !src) src = o; });
  const g0 = src.geometry.clone().applyMatrix4(src.matrixWorld);  // file frame, metres
  const map = src.material.map;
  n = g0.index.count / 3;
  nbr = neighbourFn(g0.attributes.position.array, g0.index.array);
  auto = autoLabels(triangleColours(g0, map), nbr, { bones: true });
  // display copy: every triangle has its own 3 corners, so it can have its own colour
  const geo = g0.toNonIndexed();
  geo.computeBoundingBox();
  const centre = geo.boundingBox.getCenter(new THREE.Vector3());
  geo.translate(-centre.x, -centre.y, -centre.z);
  colourAttr = new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3);
  geo.setAttribute('labelColor', colourAttr);
  bvh = new MeshBVH(geo);  // makes its own (re-ordered) index: triangle i -> original triangle index[3i] / 3
  geo.boundsTree = bvh;
  const idx = geo.index.array;
  origOf = i => Math.floor(idx[3 * i] / 3);
  mesh = new THREE.Mesh(geo, makeMaterial(map));
  scene.add(mesh);
  labels = loadSaved() || auto.slice();
  for (let t = 0; t < n; t++) paintColour(t);
  colourAttr.needsUpdate = true;
  frameKnee(camera, controls, geo.boundingBox.getSize(new THREE.Vector3()));
}

/** Photo colour (r,g,b 0–255) at the middle of each triangle (same sampling as tools/parts/lib.mjs). */
function triangleColours(g, map) {
  const out = new Uint8Array(n * 3);
  const uv = g.attributes.uv, img = map && map.image;
  if (!uv || !img) return out;
  const W = img.width, H = img.height, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, W, H).data, idx = g.index.array;
  for (let t = 0; t < n; t++) {
    let u = 0, v = 0;
    for (let k = 0; k < 3; k++) { u += uv.getX(idx[3 * t + k]); v += uv.getY(idx[3 * t + k]); }
    u /= 3; v /= 3;
    const x = Math.min(W - 1, Math.max(0, Math.floor((u - Math.floor(u)) * W)));
    const y = Math.min(H - 1, Math.max(0, Math.floor((v - Math.floor(v)) * H))); // glTF: v = 0 is the top row
    const p = (y * W + x) * 4;
    out[3 * t] = px[p]; out[3 * t + 1] = px[p + 1]; out[3 * t + 2] = px[p + 2];
  }
  return out;
}

/** Photo + label colour, with simple shading so the shape shows. */
function makeMaterial(map) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, mixAmt: { value: MIX[mixIdx].v } },
    vertexShader: `attribute vec3 labelColor; varying vec3 vLab; varying vec2 vUv; varying vec3 vView;
      void main() { vLab = labelColor; vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vView = mv.xyz;
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D map; uniform float mixAmt; varying vec3 vLab; varying vec2 vUv; varying vec3 vView;
      void main() {
        vec3 nrm = normalize(cross(dFdx(vView), dFdy(vView)));          // flat normal of this triangle
        float shade = 0.45 + 0.55 * abs(nrm.z);
        gl_FragColor = vec4(mix(texture2D(map, vUv).rgb, vLab, mixAmt) * shade, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.DoubleSide,
  });
}

// ---------- labels ----------
function paintColour(t) {
  const c = linear[labels[t]], a = colourAttr.array;
  for (let k = 0; k < 3; k++) a.set([c.r, c.g, c.b], (3 * t + k) * 3);
}

function setTri(t, lab) {
  if (labels[t] === lab) return;
  if (stroke && !stroke.old.has(t)) stroke.old.set(t, labels[t]);
  labels[t] = lab;
  paintColour(t);
}

function beginStroke() { stroke = { old: new Map(), t0: performance.now() }; }
function endStroke() {
  if (stroke && stroke.old.size) { undo.push(stroke); if (undo.length > UNDO_MAX) undo.shift(); changed(); }
  stroke = null;
}
function undoLast() {
  const s = undo.pop();
  if (!s) return;
  for (const [t, old] of s.old) { labels[t] = old; paintColour(t); }
  colourAttr.needsUpdate = true;
  changed();
}
/** Replace all labels in one undoable step (auto again, import). */
function setAll(next) {
  beginStroke();
  for (let t = 0; t < n; t++) setTri(t, next[t]);
  colourAttr.needsUpdate = true;
  endStroke();
  changed();
}

let saveTimer = 0;
function changed() {
  refreshCounts();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ model: MODEL_NAME, triangles: n, labels: toText(labels) })); } catch (e) { console.warn(e); }
  }, 400);
}
function loadSaved() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    return s && s.triangles === n ? fromText(s.labels, n) : null;
  } catch (e) { return null; }
}

// ---------- brush and fill ----------
const raycaster = new THREE.Raycaster();
raycaster.firstHitOnly = true;
const ndc = new THREE.Vector2(), tmp = new THREE.Vector3();
const cursor = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthTest: false }));
cursor.visible = false; cursor.renderOrder = 5;
scene.add(cursor);

/** First hit on the scan under a screen point: { point, tri } or null. */
function hitAt(x, y) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const h = mesh && raycaster.intersectObject(mesh, false)[0];
  return h ? { point: h.point, tri: origOf(h.faceIndex) } : null;
}

const brushM = () => Number($('size').value) / 1000;

function brushAt(x, y) {
  const h = hitAt(x, y);
  if (!h) return;
  const p = h.point, r = brushM();
  cursor.position.copy(p); cursor.scale.setScalar(r); cursor.visible = true;
  // paint only the surface under the finger and what is JOINED to it within the brush size, so a thin rubber sheet
  // does not paint the bone just under it (or its own far side) as well
  const pos = mesh.geometry.attributes.position, queue = [h.tri], seen = new Set(queue);
  while (queue.length) {
    const t = queue.pop();
    triA.fromBufferAttribute(pos, 3 * t); triB.fromBufferAttribute(pos, 3 * t + 1); triC.fromBufferAttribute(pos, 3 * t + 2);
    if (tri.set(triA, triB, triC).closestPointToPoint(p, tmp).distanceTo(p) > r) continue;
    setTri(t, cur);
    for (const u of nbr(t)) if (!seen.has(u)) { seen.add(u); queue.push(u); }
  }
  colourAttr.needsUpdate = true;
}
const tri = new THREE.Triangle(), triA = new THREE.Vector3(), triB = new THREE.Vector3(), triC = new THREE.Vector3();

function fillAt(x, y) {
  const h = hitAt(x, y);
  if (!h) return;
  const from = labels[h.tri];
  if (from === cur) return;
  beginStroke();
  const queue = [h.tri], seen = new Uint8Array(n);
  seen[h.tri] = 1;
  while (queue.length) {
    const t = queue.pop();
    setTri(t, cur);
    for (const u of nbr(t)) if (!seen[u] && labels[u] === from) { seen[u] = 1; queue.push(u); }
  }
  colourAttr.needsUpdate = true;
  endStroke();
}

// one finger paints; a second finger soon after means "zoom", so that short stroke is taken back
const pointers = new Map();
let tap = null;
const el = renderer.domElement;
el.addEventListener('pointerdown', e => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size > 1) {
    if (stroke) { const s = stroke; endStroke(); if (performance.now() - s.t0 < 300 && undo[undo.length - 1] === s) undoLast(); }
    tap = null; cursor.visible = false;
    return;
  }
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (tool === 'brush') { beginStroke(); brushAt(e.clientX, e.clientY); }
  if (tool === 'fill') tap = { x: e.clientX, y: e.clientY, t: performance.now() };
});
el.addEventListener('pointermove', e => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (tool === 'brush' && stroke && pointers.size === 1) brushAt(e.clientX, e.clientY);
});
const up = e => {
  pointers.delete(e.pointerId);
  if (stroke && pointers.size === 0) { endStroke(); cursor.visible = false; }
  if (tap && tool === 'fill' && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 10 && performance.now() - tap.t < 600) fillAt(e.clientX, e.clientY);
  tap = null;
};
el.addEventListener('pointerup', up);
el.addEventListener('pointercancel', up);

// ---------- buttons ----------
const HINT = {
  view: 'View: one finger turns, two fingers zoom and move.',
  brush: 'Brush: paint with one finger. Two fingers zoom and move.',
  fill: 'Fill: tap a part. Everything joined to it with the same label gets the chosen label.',
};
function setTool(t) {
  tool = t;
  for (const k of ['view', 'brush', 'fill']) $('m' + k[0].toUpperCase() + k.slice(1)).classList.toggle('on', k === t);
  // in Brush/Fill one finger (or the left mouse button) no longer turns the view
  controls.touches.ONE = t === 'view' ? THREE.TOUCH.ROTATE : null;
  controls.mouseButtons.LEFT = t === 'view' ? THREE.MOUSE.ROTATE : null;
  controls.mouseButtons.RIGHT = t === 'view' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  refreshCounts();
}
$('mView').onclick = () => setTool('view');
$('mBrush').onclick = () => setTool('brush');
$('mFill').onclick = () => setTool('fill');
$('bUndo').onclick = undoLast;
$('size').oninput = () => { $('sizeOut').textContent = `${$('size').value} mm`; };
$('bPhoto').onclick = () => {
  mixIdx = (mixIdx + 1) % MIX.length;
  mesh.material.uniforms.mixAmt.value = MIX[mixIdx].v;
  $('bPhoto').textContent = `Photo: ${MIX[mixIdx].t}`;
};
$('bAuto').onclick = () => { if (confirm('Replace ALL labels with the automatic colour guess? (Undo can bring yours back.)')) setAll(auto); };
$('bExport').onclick = exportJSON;
$('bImport').onclick = () => $('file').click();
$('file').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    const next = d && d.triangles === n ? fromText(d.labels, n) : null;
    if (!next) throw new Error(`not labels for this scan (${n} triangles)`);
    setAll(next);
    status('Labels imported.');
  } catch (err) { status('Import failed: ' + err.message); }
};
$('bScan').textContent = SCAN.other;
$('bScan').onclick = () => { location.href = SCAN === SCANS.knee ? 'label.html' : 'label.html?scan=knee'; };  // labels are saved
$('toggle').onclick = () => {
  const hide = !$('tools').hidden;
  $('tools').hidden = hide;
  $('toggle').textContent = hide ? 'Show tools' : 'Hide tools';
};

// label buttons: coloured border, count underneath
BUTTON_ORDER.map(id => LABELS[id]).forEach(l => {
  const b = document.createElement('button');
  b.dataset.id = l.id;
  b.style.borderColor = l.color;
  b.innerHTML = `${l.name}<small></small>`;
  b.onclick = () => { cur = l.id; refreshCounts(); };
  $('labels').appendChild(b);
});

function exportJSON() {
  const c = counts(labels), left = c[L.bone_q] + c[L.rubber_q];
  if (left && !confirm(`${left} triangles are still "Bone?" or "Rubber?" (they will be treated as Ignore). Export anyway?`)) return;
  const data = {
    kind: SCAN.kind, version: 1, model: MODEL_NAME, triangles: n, date: new Date().toISOString().slice(0, 10),
    names: LABELS.map(l => l.name),
    counts: Object.fromEntries(LABELS.map((l, i) => [l.name, c[i]])),
    labels: toText(labels),
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = SCAN.file;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  status(`Saved ${SCAN.file} (look in Downloads).`);
}

function status(t) { $('status').textContent = t; }

function refreshCounts() {
  if (!labels) return;
  const c = counts(labels);
  [...$('labels').children].forEach(b => { const i = +b.dataset.id; b.classList.toggle('on', i === cur); b.querySelector('small').textContent = c[i]; });
  const left = c[L.bone_q] + c[L.rubber_q];
  status(`${HINT[tool]} Painting: ${LABELS[cur].name}.` + (left ? ` Still to name: ${left} triangles ("Bone?" / "Rubber?").` : ' All named.'));
  $('counts').textContent = `${n} triangles. Undo steps: ${undo.length}. Saved in this browser automatically. ` +
    'The automatic guess calls the two biggest bone pieces Femur and Tibia: check them.';
}

// ---------- start ----------
function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', onResize);

load().then(() => {
  $('loading').hidden = true;
  setTool('view');
  renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
}).catch(err => { console.error(err); $('loadtext').textContent = 'Loading failed: ' + err.message; });

// for tests and console checks
window.__label = {
  THREE, camera, controls, get labels() { return labels; }, get auto() { return auto; }, get n() { return n; },
  setTool, setLabel: id => { cur = id; refreshCounts(); }, undoLast, get undo() { return undo; }, hitAt, mesh: () => mesh,
};

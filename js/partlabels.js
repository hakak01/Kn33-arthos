// Labels for the inside scan (knee_open.glb), shared by the label tool (browser) and tools/parts (Node).
// One label per triangle. Stored as one character per triangle ('0'..'9') in the labels JSON.
// "Bone?" and "Rubber?" are only automatic suggestions: they still need a real name.

export const LABELS = [
  { id: 0, key: 'ignore',           name: 'Ignore',           color: '#59636b' }, // ropes, board, scan junk
  { id: 1, key: 'femur',            name: 'Femur',            color: '#3f8cff' },
  { id: 2, key: 'tibia',            name: 'Tibia',            color: '#35c46a' },
  { id: 3, key: 'patella',          name: 'Patella',          color: '#b45cff' },
  { id: 4, key: 'medial_meniscus',  name: 'Medial meniscus',  color: '#ffd23f' },
  { id: 5, key: 'lateral_meniscus', name: 'Lateral meniscus', color: '#ff8a1f' },
  { id: 6, key: 'acl',              name: 'ACL',              color: '#ff3b5c' },
  { id: 7, key: 'pcl',              name: 'PCL',              color: '#00d0d0' },
  { id: 8, key: 'bone_q',           name: 'Bone?',            color: '#e8e2d0', auto: true },
  { id: 9, key: 'rubber_q',         name: 'Rubber?',          color: '#ffb48a', auto: true },
];
export const L = Object.fromEntries(LABELS.map(l => [l.key, l.id]));
export const BONES = [L.femur, L.tibia, L.patella];
export const SOFT = [L.medial_meniscus, L.lateral_meniscus, L.acl, L.pcl];

/** Hue (0–360°), saturation and value (0–1) of an RGB colour (0–255). */
export function hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 1e-6) {
    if (mx === r) h = 60 * (((g - b) / d) % 6);
    else if (mx === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  return { h: (h + 360) % 360, s: mx > 0 ? d / mx : 0, v: mx };
}

/** Automatic suggestion from the photo colour: orange rubber, pale bone, everything else ignored. */
export function suggest(r, g, b) {
  const { h, s, v } = hsv(r, g, b);
  if (h >= 8 && h <= 45 && s >= 0.3 && v >= 0.25) return L.rubber_q;    // orange rubber (brownish in the photo)
  if (s < 0.3 && v >= 0.45) return L.bone_q;                            // white / cream foam bone
  return L.ignore;
}

/**
 * Triangles that touch each triangle. Corners are joined by position (0.01 mm), so texture seams do not cut the scan.
 * pos: flat xyz array, idx: flat triangle index array. Returns t -> Set of triangles (itself included).
 */
export function neighbourFn(pos, idx) {
  const nV = pos.length / 3, nT = idx.length / 3, weld = new Map(), wid = new Int32Array(nV);
  for (let i = 0; i < nV; i++) {
    const k = `${Math.round(pos[3 * i] * 1e5)},${Math.round(pos[3 * i + 1] * 1e5)},${Math.round(pos[3 * i + 2] * 1e5)}`;
    if (!weld.has(k)) weld.set(k, weld.size);
    wid[i] = weld.get(k);
  }
  const byV = Array.from({ length: weld.size }, () => []);
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) byV[wid[idx[3 * t + k]]].push(t);
  return t => { const s = new Set(); for (let k = 0; k < 3; k++) for (const u of byV[wid[idx[3 * t + k]]]) s.add(u); return s; };
}

/** Clean up speckles: each triangle takes the most common label around it (a few passes). */
export function smooth(labels, nbr, passes = 2) {
  let cur = labels;
  for (let p = 0; p < passes; p++) {
    const next = cur.slice(), c = new Array(LABELS.length);
    for (let t = 0; t < cur.length; t++) {
      c.fill(0);
      for (const u of nbr(t)) c[cur[u]]++;
      let best = cur[t];
      for (let i = 0; i < c.length; i++) if (c[i] > c[best]) best = i;
      next[t] = best;
    }
    cur = next;
  }
  return cur;
}

/**
 * Automatic labels for a whole scan: colour guess per triangle (rgb: flat 0–255 array), then smoothing.
 * bones: also name the two biggest separate bone pieces Femur (bigger) and Tibia (a guess to check by eye).
 */
export function autoLabels(rgb, nbr, { bones = false } = {}) {
  const n = rgb.length / 3, out = new Uint8Array(n);
  for (let t = 0; t < n; t++) out[t] = suggest(rgb[3 * t], rgb[3 * t + 1], rgb[3 * t + 2]);
  const lab = smooth(out, nbr);
  if (bones) {
    const p = pieces(lab, nbr, L.bone_q);
    if (p.length > 0) for (const t of p[0]) lab[t] = L.femur;
    if (p.length > 1 && p[1].length > 0.15 * p[0].length) for (const t of p[1]) lab[t] = L.tibia;
  }
  return lab;
}

/** Separate connected pieces of one label (lists of triangles), biggest first. */
export function pieces(labels, nbr, id) {
  const seen = new Uint8Array(labels.length), out = [];
  for (let t = 0; t < labels.length; t++) {
    if (seen[t] || labels[t] !== id) continue;
    const list = [], stack = [t];
    seen[t] = 1;
    while (stack.length) {
      const u = stack.pop();
      list.push(u);
      for (const v of nbr(u)) if (!seen[v] && labels[v] === id) { seen[v] = 1; stack.push(v); }
    }
    out.push(list);
  }
  return out.sort((x, y) => y.length - x.length);
}

/** Labels <-> text (one character per triangle). */
export const toText = labels => Array.from(labels, x => String(x)).join('');
export function fromText(text, n) {
  if (typeof text !== 'string' || text.length !== n || /[^0-9]/.test(text)) return null;
  return Uint8Array.from(text, c => c.charCodeAt(0) - 48);
}

/** Count of triangles per label. */
export function counts(labels) {
  const c = LABELS.map(() => 0);
  for (const x of labels) c[x]++;
  return c;
}

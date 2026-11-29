// Read a binary (or ASCII) STL into { pos: Float32Array (xyz per corner, file units), idx: Uint32Array } with
// duplicate corners welded. Dev tool (Node). Prints nothing.
import fs from 'fs';
import { weld } from './close.mjs';

export function readSTL(file) {
  const b = fs.readFileSync(file);
  let raw = [];
  const n = b.readUInt32LE(80);
  if (b.length === 84 + 50 * n) {
    for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) raw.push(b.readFloatLE(84 + 50 * t + 12 + 12 * k + 4 * a));
  } else {
    raw = (b.toString('latin1').match(/vertex\s+\S+\s+\S+\s+\S+/g) || []).flatMap(l => l.split(/\s+/).slice(1).map(Number));
  }
  const { wid, P } = weld(Float32Array.from(raw), 1e-6);
  const idx = [];
  for (let t = 0; t < wid.length / 3; t++) {
    const a = wid[3 * t], c = wid[3 * t + 1], d = wid[3 * t + 2];
    if (a !== c && c !== d && d !== a) idx.push(a, c, d);
  }
  return { pos: Float32Array.from(P.flat()), idx: Uint32Array.from(idx) };
}

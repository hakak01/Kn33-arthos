// Settings and calibration, saved in this browser (localStorage).
// Export/Import as a JSON file moves them between devices (e.g. phone <-> Quest).
// All lengths are in METRES. Angles are in degrees.

const KEY = 'knee-mr-settings-v1';

export const DEFAULT_ROD_LENGTH_M = 0.165; // used when landmarks.txt has no rod length
// Grip point (middle of handle) to controller front, found on the user's Quest 3: 165 mm slider - 120 mm ruler.
export const GRIP_TO_FRONT_M = 0.045;

export function defaults() {
  return {
    version: 2,
    rod: {
      lengthM: DEFAULT_ROD_LENGTH_M, // rod base -> rod tip
      // defaults = the user's slider values for a rod fixed along the handle, out of the front (27 Nov 2026)
      yawDeg: -10,                   // turn left/right (about the controller's up axis)
      pitchDeg: -15,                 // tilt up/down
      offsetM: [0.028, 0, 0],        // shift of the rod base from the controller grip point (x, y, z)
    },
    showControllers: false,          // draw the virtual controller over the real one
    // rod calibration (session 2). Grip frame of the right controller, metres.
    calib: {
      use: true,                     // false = use the manual sliders even when calibrated
      hasTip: false, tipM: [0, 0, 0],      // rod tip in the grip frame
      hasAxis: false, axis: [0, 0, -1],    // rod direction (unit), points controller -> tip
      tipRmsMM: 0, swingDeg: 0, tipSamples: 0,
      axisErrDeg: 0, twistDeg: 0, offAxisMM: 0,
      date: '',                      // when it was calibrated
    },
    // One Euro smoothing of the right controller pose
    filter: { on: true, minCutoffHz: 1.5, beta: 20 },
  };
}

export const settings = defaults();   // the live settings: every module reads this object
export const info = { saved: false }; // was something loaded from this browser?

const listeners = [];
let saveTimer = 0;

/** Call fn() whenever a setting changes. */
export function onChange(fn) { listeners.push(fn); }

/** Tell everyone a setting changed, and save (a little later, so slider drags stay smooth). */
export function changed() {
  for (const fn of listeners) fn();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
}

/** Copy only keys we know, so an old or broken file cannot break the app. */
function merge(dst, src) {
  if (!src || typeof src !== 'object') return;
  for (const k of Object.keys(dst)) {
    if (!(k in src)) continue;
    const d = dst[k], s = src[k];
    if (Array.isArray(d)) { if (Array.isArray(s) && s.length === d.length && s.every(Number.isFinite)) dst[k] = [...s]; }
    else if (d && typeof d === 'object') merge(d, s);
    else if (typeof s === typeof d && (typeof s !== 'number' || Number.isFinite(s))) dst[k] = s;
  }
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { merge(settings, JSON.parse(raw)); info.saved = true; }
  } catch (e) { console.warn('settings: could not load', e); }
}

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); info.saved = true; } catch (e) { console.warn('settings: could not save', e); }
}

/** Download the settings as a .json file. */
export function exportJSON() {
  const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `knee-mr-settings-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Read a .json file chosen by the user and use it. */
export async function importJSON(file) {
  const data = JSON.parse(await file.text());
  merge(settings, data);
  save();
  changed();
}

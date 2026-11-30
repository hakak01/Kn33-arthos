// Hand swap: scope on the LEFT controller, probe hook on the RIGHT controller, without moving the rods or controllers.
// Plain JS (no three.js), so Node tests can use it.
//
// 1. Calibration stays with the CONTROLLER (its clamped rod), not with the job. settings.calib (scope) and the
//    calibration keys of settings.probe always describe the controller that does that job NOW. On a swap the current
//    pair is parked in settings.hands.other and the parked pair (the other arrangement) comes back. The first swap has
//    nothing parked yet: each job then starts from the other job's calibration of the SAME controller (the rod tip and
//    direction are the same; recalibrate once in the new arrangement for full accuracy).
// 2. Texts: every panel text is written for the NORMAL setup (scope = RIGHT hand, probe = LEFT hand). While swapped,
//    swapWords() shows them with LEFT/RIGHT and the A/X buttons exchanged (the scope-hand A button is then X).
import { effective } from './probemath.js';

/** Calibration keys of settings.probe (the rest, e.g. on / inScope, are choices that do not belong to a rod). */
export const PROBE_CAL_KEYS = ['hasTip', 'tipM', 'hookDeg', 'tipRmsMM', 'swingDeg', 'tipSamples', 'hasAxis', 'axis', 'axisErrDeg',
  'twistDeg', 'offAxisMM', 'lenM', 'axisApartMM', 'adjDeg', 'adjMM', 'date', 'axisDate', 'axisBy'];
/** Calibration keys of settings.calib (the scope rod). */
export const SCOPE_CAL_KEYS = ['hasTip', 'tipM', 'hasAxis', 'axis', 'tipRmsMM', 'swingDeg', 'tipSamples', 'axisErrDeg', 'twistDeg',
  'offAxisMM', 'date'];

const copy = x => JSON.parse(JSON.stringify(x));
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, copy(o[k])]));
const r6 = a => a.map(x => +x.toFixed(6));

/** Scope calibration for a controller whose rod was calibrated as the probe (fine adjust baked in). */
export function scopeFromProbe(p) {
  const e = effective(p);
  return { hasTip: p.hasTip, tipM: r6(e.tip), hasAxis: p.hasAxis, axis: r6(e.axis), tipRmsMM: p.tipRmsMM, swingDeg: p.swingDeg,
    tipSamples: p.tipSamples, axisErrDeg: p.axisErrDeg, twistDeg: p.twistDeg, offAxisMM: p.offAxisMM,
    date: p.hasTip ? `copied from probe (${p.date || 'no date'})` : '' };
}

/** Probe calibration for a controller whose rod was calibrated as the scope (hook direction kept from before). */
export function probeFromScope(c, hookDeg = 0) {
  const lenM = c.hasAxis ? Math.max(0.08, +c.axis.reduce((t, a, i) => t + a * c.tipM[i], 0).toFixed(4)) : 0.15;
  return { hasTip: c.hasTip, tipM: [...c.tipM], hookDeg, tipRmsMM: c.tipRmsMM, swingDeg: c.swingDeg, tipSamples: c.tipSamples,
    hasAxis: c.hasAxis, axis: [...c.axis], axisErrDeg: c.axisErrDeg, twistDeg: c.twistDeg, offAxisMM: c.offAxisMM, lenM,
    axisApartMM: 0, adjDeg: [0, 0], adjMM: [0, 0, 0], date: c.hasTip ? `copied from scope (${c.date || 'no date'})` : '',
    axisDate: '', axisBy: c.hasAxis ? 'roll' : '' };
}

/**
 * Swap the hands (s = settings). Returns 'restored' (the other arrangement's own calibrations came back) or
 * 'copied' (first time: each controller keeps its rod calibration under its new job).
 */
export function swapHands(s) {
  const h = s.hands, now = { calib: pick(s.calib, SCOPE_CAL_KEYS), probe: pick(s.probe, PROBE_CAL_KEYS) };
  let how;
  if (h.other && h.other.has) {
    Object.assign(s.calib, pick(h.other.calib, SCOPE_CAL_KEYS));
    Object.assign(s.probe, pick(h.other.probe, PROBE_CAL_KEYS));
    how = 'restored';
  } else {
    // the probe's controller now holds the scope and the other way round: same rods, same tips
    Object.assign(s.calib, scopeFromProbe(s.probe));
    Object.assign(s.probe, probeFromScope(now.calib, s.probe.hookDeg));
    how = 'copied';
  }
  h.other = { has: true, calib: now.calib, probe: now.probe };
  h.swap = !h.swap;
  return how;
}

// ---------- texts ----------
const SIDE = { RIGHT: 'LEFT', LEFT: 'RIGHT', Right: 'Left', Left: 'Right', right: 'left', left: 'right' };
const flipAX = m => m.replace(/[AX]/, c => (c === 'A' ? 'X' : 'A'));

/** A text written for the normal setup, as it must read with the hands swapped. */
export function swapWords(str) {
  return String(str)
    .replace(/\b(RIGHT|LEFT)\b/g, m => SIDE[m])                                     // capitals always mean a hand
    .replace(/\b(Right|Left|right|left)\b(?=\s+(trigger|TRIGGER|thumbstick|laser|grip|GRIP|hand|controller))/g, m => SIDE[m])
    .replace(/\bR trigger\b/g, 'L trigger')
    .replace(/\((A|X)\)|\b(A|X)(?= =)|(?<=\b[Pp]ress )(A|X)\b/g, flipAX);          // "(A)", "A = …", "press A"
}

/** Panel text helper: swapWords while swapped, else the text as it is. */
export const handWords = s => str => (s.hands.swap ? swapWords(str) : str);

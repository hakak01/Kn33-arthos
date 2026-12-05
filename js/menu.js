// The headset panel ("MR menu"): 12 tabs. Canvas 600 px wide, 1800 px per metre -> 33 × 60 cm.
//  Calibrate:  big step-by-step instructions, live numbers, result, buttons.
//  Register:   touch dots 1–7, fit, error per dot, point refine (30–40 touched points, ICP), knee look.
//  Scope:      arthroscope view (light post, lens, field of view, light), OR monitor, stop rule (Phase 1):
//              debug overlay, menisci stop the lens, joint envelope size.
//  Parts:      scope view ATLAS (Phase 2) / scan colours / scan photo; show/hide each part; soft tissue (Phase 3); patella by hand.
//  Menisci:    meniscus trace (Phase 2): hold the right trigger and slide the tip along each rim of the real menisci.
//  Optics:     scope optics (Phase 4): auto-exposure, wet look, particles + bubbles, camera effects, picture size,
//              field of view, distortion, haze, light; the look preset in use (Phase 5, tuned on tune.html);
//              Auto speed (Phase 6, js/perf.js) + the live speed line.
//  Tour:       Phase 6 timed diagnostic tour of 9 stops (js/tour.js): start, skip, stop, target marker, results.
//  Check:      step 8 accuracy check (js/check.js): touch the dots again vs the saved registration, pass/fail, drift,
//              register from these dots; pivot check of the rod tip.
//  Probe:      second instrument (js/probe.js): calibration like the scope, hand swap, Adjust page, Landmark check page
//              (js/probecheck.js: 3 spots on the atlas knee), Contact page (js/contact.js: touches, buzz, cartilage scuffs),
//              Triangulation page (js/tri.js: probe tip in the scope picture, session metrics, 5-target drill).
//  Smooth:     One Euro filter on/off and its two settings, for the SCOPE or the PROBE (probe phase 3); tracking guard
//              (freeze + warning when a controller is lost, js/track.js) and its live state; debug lines.
//  Disease:    DISEASE PLAN phase 1 (js/disease.js): pick a meniscal tear case; the probe hook moves the torn piece;
//              live move (mm), stable / unstable, last event; reset; name on the monitor; buzz.
//              Phase 2 (js/acl.js): "ACL" page (switch at the top): ACL cases; the hook tests the tension (taut / lax).
//              Phase 3 (js/shaver.js): "Shaver" page: probe hand = probe hook or 4.5 mm shaver, window turn, removed volume,
//              rim (kept / thin / cut through), reset shaving, sound, volume, debris, buzz.
//  Manual:     the session-1 rod sliders (fallback), debug lines; "Box mode…" page (calibration, holes incl. the optional
//              LOW / TOP-AM holes (v25.0), overlay), its
//              "Knee position…" page and "Contact…" page (box step 4: tips stop on the virtual knee, pushes, cartilage hits).
import { handWords } from './hands.js';
import { Panel } from './panel.js';
import { ROD_PARAMS, setRodParam } from './rod.js';
import { calibSummary } from './calibration.js';
import { DOT_IDS } from './landmarks.js';
import * as S from './settings.js';
import { postClock } from './scope.js';
import { LABELS } from './partlabels.js';
import { RIMS } from './meniscus.js';
import { STOPS } from './tourmath.js';
import { LEVELS } from './perf.js';
import { probeSummary } from './probe.js';
import { PROBE_MARKS } from './probemath.js';
import { TOUCH_STEPS } from './contact.js';
import { DRILL, REACH_STEPS } from './tri.js';
import { POSE_IDS, POSE_SHORT } from './posemath.js';
import { HIT_STEPS, GIVE_STEPS } from './boxmode.js';
import { TEAR_CASES } from './tearmath.js';
import { ACL_CASES } from './aclmath.js';

const W = 600, H = 1076, PX_PER_M = 1800;
const LOOK = { off: 'off', see: 'see-thru', solid: 'solid' };

/** Smoothing settings shown as sliders. */
export const FILTER_PARAMS = [
  { label: 'Steady (min cutoff)', unit: 'Hz', min: 0.2, max: 5, step: 0.1,
    get: f => f.minCutoffHz, set: (f, v) => { f.minCutoffHz = v; } },
  { label: 'Speed response (beta)', unit: '', min: 0, max: 100, step: 1,
    get: f => f.beta, set: (f, v) => { f.beta = v; } },
];

/** Value + unit for a slider, e.g. "165 mm", "-10°", "1.5 Hz". */
export function fmtParam(p, obj) {
  const v = p.get(obj);
  if (p.unit === '°') return `${Math.round(v)}°`;
  if (p.unit === 'mm') return `${Math.round(v)} mm`;
  if (p.unit === 'Hz') return `${v.toFixed(1)} Hz`;
  if (p.unit === '%') return `${Math.round(v)} %`;
  return `${Math.round(v)}`;
}

/** Scope settings shown as sliders (settings.scope). */
export const SCOPE_PARAMS = [
  { label: 'Field of view', unit: '°', min: 60, max: 120, step: 5, get: s => s.fovDeg, set: (s, v) => { s.fovDeg = v; } },
  { label: 'Light', unit: '%', min: 20, max: 300, step: 10, get: s => s.lightPct, set: (s, v) => { s.lightPct = v; } },
  { label: 'Joint envelope', unit: 'mm', min: 5, max: 25, step: 1, get: s => s.envelopeMM, set: (s, v) => { s.envelopeMM = v; } },
  { label: 'Monitor width', unit: 'mm', min: 300, max: 1200, step: 50,
    get: s => s.monitor.widthM * 1000, set: (s, v) => { s.monitor.widthM = v / 1000; } },
];

/** Phase 4 optics sliders (settings.scope / settings.optics). */
export const OPTICS_PARAMS = [
  { label: 'Field of view', unit: '°', min: 60, max: 120, step: 5, obj: 'scope', get: s => s.fovDeg, set: (s, v) => { s.fovDeg = v; } },
  { label: 'Lens distortion (50 = fisheye)', unit: '%', min: 0, max: 100, step: 5, obj: 'optics', get: s => s.distortPct, set: (s, v) => { s.distortPct = v; } },
  { label: 'Saline haze', unit: '%', min: 0, max: 100, step: 5, obj: 'optics', get: s => s.hazePct, set: (s, v) => { s.hazePct = v; } },
  { label: 'Light / brightness', unit: '%', min: 20, max: 300, step: 10, obj: 'scope', get: s => s.lightPct, set: (s, v) => { s.lightPct = v; } },
];

function setOpticsParam(p, v) {
  const r = Math.round(v / p.step) * p.step;
  p.set(S.settings[p.obj], Math.min(p.max, Math.max(p.min, r)));
  S.changed();
}

function setScopeParam(p, v) {
  const r = Math.round(v / p.step) * p.step;
  p.set(S.settings.scope, Math.min(p.max, Math.max(p.min, r)));
  S.changed();
}

/** The smoothing settings the Smooth tab changes: the scope's or the probe's. */
export const filterOf = () => (S.settings.track.instr === 'probe' ? S.settings.probeFilter : S.settings.filter);

function setFilterParam(p, v) {
  const r = Math.round(v / p.step) * p.step;
  p.set(filterOf(), +Math.min(p.max, Math.max(p.min, r)).toFixed(2));
  S.changed();
}

/**
 * @param ctx { calib, reg, debug, exit(), resetRod(), toggleKnee(), kneeOn(), kneeLook(), adjusted(), monitorHere(), monitorText(),
 *              parts (js/parts.js), kneeQ(), men (js/meniscus.js) }
 * @returns { panel, setTab(name), tab() }
 */
export function makeMenu(ctx) {
  const { calib, reg, debug } = ctx;
  const cn = ctx.calNew;   // v29.0 NEW calibration (js/calnew.js)
  let tab = 'cal';
  const view = () => calib.view();

  // ---------- shared top and bottom ----------
  const tabs = [['cal', 'Calib'], ['reg', 'Register'], ['scope', 'Scope'], ['parts', 'Parts'], ['men', 'Menisci'], ['optics', 'Optics'],
    ['tour', 'Tour'], ['check', 'Check'], ['probe', 'Probe'], ['disease', 'Disease'], ['smooth', 'Smooth'], ['rod', 'Manual']];
  const common = () => [
    ...tabs.map(([key, name], i) => ({ type: 'button', x: 20 + i * 47, y: 14, w: 45, h: 58, size: 10, weight: 700,
      label: name, active: () => tab === key || (key === 'cal' && tab.startsWith('cal')) || (key === 'probe' && tab.startsWith('probe')) || (key === 'disease' && tab.startsWith('disease')),
      onPress: () => setTab(key) })),
    { type: 'label', x: 24, y: 940, w: 560, h: 28, size: 17, color: '#8fa6b2',
      label: 'R trigger = record/start · A = next · X = panel here · hold B = exit' },
    { type: 'button', x: 20, y: 980, w: 560, h: 76, size: 34, weight: 700, color: '#a31616', label: 'Exit MR', onPress: ctx.exit },
  ];
  const debugLines = (y0, n) => Array.from({ length: n }, (_, i) =>
    ({ type: 'label', x: 24, y: y0 + i * 30, w: 560, h: 30, size: 21, color: '#9fe0b0', label: () => debug.text()[i] || '' }));
  const toggles = (y, h) => [
    { type: 'button', x: 20, y, w: 275, h, size: 24, label: () => `Knee: ${LOOK[ctx.kneeLook()]}`, active: ctx.kneeOn, onPress: ctx.toggleKnee },
    { type: 'button', x: 305, y, w: 275, h, size: 24, label: () => `Controllers: ${S.settings.showControllers ? 'on' : 'off'}`,
      active: () => S.settings.showControllers, onPress: () => { S.settings.showControllers = !S.settings.showControllers; S.changed(); } },
  ];

  // ---------- Calibrate tab (big text) ----------
  const calItems = [
    { type: 'label', x: 24, y: 90, w: 552, h: 50, size: 40, weight: 700, color: '#ffffff', label: () => view().title },
    { type: 'label', x: 24, y: 148, w: 552, h: 336, size: 34, lineHeight: 42, wrap: true, color: '#e6eef2', label: () => view().text },
    { type: 'label', x: 24, y: 488, w: 552, h: 76, size: 29, weight: 700, wrap: true, color: () => view().liveColor, label: () => view().live },
    { type: 'label', x: 30, y: 568, w: 540, h: 132, size: 29, lineHeight: 37, weight: 700, wrap: true,
      color: () => view().resultColor, bg: () => (view().result ? '#0b1418' : null), label: () => view().result },
    { type: 'button', x: 20, y: 712, w: 275, h: 76, size: 30, weight: 700, label: () => view().trig || '—',
      disabled: () => !view().trig, active: () => calib.isRecording(), onPress: () => calib.trigger() },
    { type: 'button', x: 305, y: 712, w: 275, h: 76, size: 30, weight: 700, label: () => view().a || '—',
      disabled: () => !view().a, onPress: () => calib.next() },
    { type: 'button', x: 20, y: 800, w: 180, h: 64, size: 24, label: 'Recalibrate', onPress: () => calib.recalibrate() },
    { type: 'button', x: 210, y: 800, w: 180, h: 64, size: 24, label: 'Wander test', onPress: () => calib.wanderTest() },
    { type: 'button', x: 400, y: 800, w: 180, h: 64, size: 24,
      label: () => `Rod: ${S.settings.calib.use && S.settings.calib.hasTip ? 'calibrated' : 'manual'}`,
      active: () => S.settings.calib.use && S.settings.calib.hasTip,
      onPress: () => { S.settings.calib.use = !S.settings.calib.use; S.changed(); } },
    // v29.0: OLD / NEW calibration switch + Compare page (js/calnew.js)
    ...modeRow(870),
    { type: 'label', x: 24, y: 912, w: 560, h: 24, size: 18, color: '#9fe0b0', label: () => `${debug.text()[0]} · ${calibSummary()}` },
  ];

  // ---------- v29.0 NEW calibration page (Calib tab while Calibration = NEW) + Compare page (both modes), js/calnew.js ----------
  const nv = () => cn.view(), qv = () => cn.cmpView();
  function modeRow(y) {   // used on the old Calib page: switch + Compare (short buttons)
    return [
      { type: 'button', x: 20, y, w: 275, h: 38, size: 20, weight: 700, label: () => `Calibration: ${cn.isNew() ? 'NEW' : 'OLD'} (switch)`,
        active: () => cn.isNew(), disabled: () => cn.isRecording(), onPress: () => { cn.toggleMode(); setTab('cal'); } },
      { type: 'button', x: 305, y, w: 275, h: 38, size: 20, label: 'Compare OLD vs NEW…', onPress: () => setTab('calCompare') },
    ];
  }
  const modeBtn = (x, w) => ({ type: 'button', x, y: 134, w, h: 54, size: 22, weight: 700, label: () => `Calib: ${cn.isNew() ? 'NEW' : 'OLD'}`,
    active: () => cn.isNew(), disabled: () => cn.isRecording(),
    onPress: () => { cn.toggleMode(); if (tab !== 'calCompare') setTab('cal'); } });
  const instBtn = (x, w, get, flip) => ({ type: 'button', x, y: 134, w, h: 54, size: 22, label: () => `Tool: ${get() === 'scope' ? 'Scope' : 'Probe'}`,
    disabled: () => cn.isRecording(), onPress: flip });
  const calNewItems = [
    { type: 'label', x: 24, y: 84, w: 552, h: 44, size: 32, weight: 700, color: '#ffffff', label: () => nv().title },
    modeBtn(20, 180), instBtn(210, 180, () => cn.inst, () => cn.toggleInst()),
    { type: 'button', x: 400, y: 134, w: 180, h: 54, size: 22, label: 'Compare…', onPress: () => setTab('calCompare') },
    ...[['tip', '1 Tip'], ['axis', '2 Axis'], ['check', '3 Check A']].map(([st, name], i) => ({ type: 'button', x: 20 + i * 190, y: 198, w: 180, h: 50,
      size: 22, label: name, active: () => cn.step === st, disabled: () => cn.isRecording(), onPress: () => cn.go(st) })),
    { type: 'label', x: 24, y: 258, w: 552, h: 200, size: 26, lineHeight: 33, wrap: true, color: '#e6eef2', label: () => nv().text },
    { type: 'label', x: 24, y: 462, w: 552, h: 60, size: 24, lineHeight: 29, weight: 700, wrap: true, color: () => nv().liveColor, label: () => nv().live },
    { type: 'label', x: 30, y: 528, w: 540, h: 122, size: 24, lineHeight: 30, weight: 700, wrap: true,
      color: () => nv().resultColor, bg: () => (nv().result ? '#0b1418' : null), label: () => nv().result },
    { type: 'button', x: 20, y: 660, w: 275, h: 70, size: 28, weight: 700, label: () => nv().trig || '—', disabled: () => !nv().trig,
      active: () => cn.phase === 'rec', onPress: () => cn.trigger(cn.role()) },
    { type: 'button', x: 305, y: 660, w: 275, h: 70, size: 28, weight: 700, label: () => nv().a || '—', disabled: () => !nv().a, onPress: () => cn.next() },
    { type: 'button', x: 20, y: 744, w: 90, h: 56, size: 30, label: '−', disabled: () => cn.isRecording(), onPress: () => cn.nudgeRadius(-0.25) },
    { type: 'label', x: 120, y: 744, w: 360, h: 56, size: 22, align: 'center', color: '#e6eef2', label: () => `Rod radius ${cn.radius().toFixed(2)} mm (+ tip)` },
    { type: 'button', x: 490, y: 744, w: 90, h: 56, size: 30, label: '+', disabled: () => cn.isRecording(), onPress: () => cn.nudgeRadius(0.25) },
    { type: 'label', x: 24, y: 814, w: 560, h: 26, size: 19, color: '#9fe0b0', label: () => cn.summary() },
    { type: 'label', x: 24, y: 846, w: 560, h: 26, size: 19, color: '#9fe0b0', label: () => debug.text()[0] || '' },
  ];
  const calCompareItems = [
    { type: 'label', x: 24, y: 84, w: 552, h: 44, size: 32, weight: 700, color: '#ffffff', label: () => `Compare · now ${cn.isNew() ? 'NEW' : 'OLD'}` },
    modeBtn(20, 180), instBtn(210, 180, () => cn.cmp.inst, () => cn.cmpToggleInst()),
    { type: 'button', x: 400, y: 134, w: 180, h: 54, size: 22, label: 'Back', onPress: () => setTab('cal') },
    ...[0, 1, 2, 3].map(i => ({ type: 'button', x: 20, y: 200 + i * 58, w: i ? 420 : 560, h: 50, size: 21, align: 'left',
      label: () => qv().rows[i].name, right: () => qv().rows[i].err, rightColor: () => qv().rows[i].color,
      active: () => qv().rows[i].cur, onPress: () => cn.cmpPick(i) })),
    ...[1, 2, 3].map(i => ({ type: 'button', x: 450, y: 200 + i * 58, w: 130, h: 50, size: 20, label: 'Other dot',
      disabled: () => cn.isRecording(), onPress: () => cn.cmpNextDot(i - 1) })),
    { type: 'label', x: 24, y: 436, w: 552, h: 60, size: 23, lineHeight: 28, weight: 700, wrap: true, color: () => qv().helpColor, label: () => qv().help },
    { type: 'label', x: 24, y: 502, w: 552, h: 30, size: 21, weight: 700, color: '#ffffff', label: () => qv().summary },
    ...[0, 1, 2, 3, 4, 5].map(i => ({ type: 'label', x: 24, y: 540 + i * 30, w: 560, h: 28, size: 18, color: '#c8d8dc', label: () => qv().lines[i] || (i ? '' : 'No rounds yet.') })),
    { type: 'label', x: 24, y: 726, w: 552, h: 84, size: 19, lineHeight: 24, wrap: true, color: '#8fa6b2',
      label: 'Error = tip to target. Dimple A: centre of the rod end vs dimple A. Dots: tip vs the dot on the registered scan (the registration is shared by both modes).' },
    { type: 'button', x: 20, y: 820, w: 275, h: 56, size: 22, label: 'New round', disabled: () => cn.isRecording(), onPress: () => cn.cmpNew() },
    { type: 'button', x: 305, y: 820, w: 275, h: 56, size: 22, label: 'Skip target (A)', disabled: () => cn.isRecording(), onPress: () => cn.cmpNext() },
    { type: 'label', x: 24, y: 884, w: 560, h: 26, size: 19, color: '#9fe0b0', label: () => debug.text()[0] || '' },
  ];

  // ---------- Register tab ----------
  const rv = () => reg.view();
  const regItems = [
    { type: 'label', x: 24, y: 82, w: 552, h: 42, size: 32, weight: 700, color: '#ffffff', label: () => rv().title },
    { type: 'label', x: 24, y: 128, w: 552, h: 136, size: 27, lineHeight: 33, wrap: true, color: '#e6eef2', label: () => rv().text },
    { type: 'label', x: 24, y: 266, w: 552, h: 34, size: 24, weight: 700, color: () => rv().liveColor, label: () => rv().live },
    ...DOT_IDS.map((i, k) => ({ type: 'button', align: 'left', x: 20, y: 304 + k * 38, w: 560, h: 34, size: 22, weight: 500,
      label: () => reg.row(i).text, right: () => reg.row(i).right, rightColor: () => reg.row(i).color,
      active: () => reg.row(i).now, onPress: () => reg.selectDot(i) })),
    { type: 'label', x: 24, y: 574, w: 552, h: 30, size: 22, weight: 700, color: () => rv().msgColor, label: () => rv().msg },
    { type: 'label', x: 30, y: 606, w: 540, h: 98, size: 23, lineHeight: 29, weight: 700, wrap: true,
      color: () => rv().resultColor, bg: () => (rv().result ? '#0b1418' : null), label: () => rv().result },
    { type: 'button', x: 20, y: 712, w: 275, h: 68, size: 28, weight: 700, label: () => rv().trig || '—',
      disabled: () => !rv().trig, active: () => reg.isBusy(), onPress: () => reg.trigger() },
    { type: 'button', x: 305, y: 712, w: 275, h: 68, size: 28, weight: 700, label: () => rv().a || '—',
      disabled: () => !rv().a, onPress: () => reg.next() },
    { type: 'button', x: 20, y: 790, w: 180, h: 58, size: 23, label: () => (reg.step === 'surface' ? 'Undo point' : 'Redo previous'), onPress: () => reg.redoPrev() },
    { type: 'button', x: 210, y: 790, w: 180, h: 58, size: 23, label: 'Skip this dot', disabled: () => reg.step !== 'dots' || !reg.cur, onPress: () => reg.skip() },
    { type: 'button', x: 400, y: 790, w: 180, h: 58, size: 23, label: 'Start over', onPress: () => reg.startOver() },
    { type: 'button', x: 20, y: 856, w: 180, h: 58, size: 23, label: 'Point refine', disabled: () => !reg.T, onPress: () => reg.surfaceMode() },
    { type: 'button', x: 210, y: 856, w: 180, h: 58, size: 23, label: () => `Knee: ${LOOK[ctx.kneeLook()]}`, active: ctx.kneeOn, onPress: ctx.toggleKnee },
    { type: 'button', x: 400, y: 856, w: 180, h: 58, size: 23, label: 'Keep dots fit', disabled: () => reg.step !== 'refined', onPress: () => reg.keepDotsOnly() },
  ];

  // ---------- Scope tab (arthroscope view + OR monitor) ----------
  const sc = () => S.settings.scope;
  const toggleScope = key => () => { sc()[key] = !sc()[key]; S.changed(); };
  const scopeItems = [
    { type: 'label', x: 24, y: 82, w: 552, h: 42, size: 32, weight: 700, color: '#ffffff', label: () => `Arthroscope ${sc().lensDeg}°` },
    { type: 'label', x: 24, y: 128, w: 552, h: 132, size: 25, lineHeight: 32, wrap: true, color: '#e6eef2',
      label: 'Right thumbstick left/right = turn the light post. Move the monitor: point the left laser at it, ' +
        'hold the LEFT grip button, move, let go (saved).' },
    { type: 'label', x: 24, y: 262, w: 552, h: 34, size: 24, weight: 700, color: '#7fd0ef',
      label: () => `Light post ${postClock(sc().postDeg)} → lens looks to ${postClock(sc().postDeg + (sc().lensAway ? 180 : 0))}` },
    { type: 'button', x: 20, y: 306, w: 275, h: 62, size: 25, weight: 700, label: () => `Scope view: ${sc().on ? 'ON' : 'OFF'}`,
      active: () => sc().on, onPress: toggleScope('on') },
    { type: 'button', x: 305, y: 306, w: 275, h: 62, size: 25, label: 'Light post to 12',
      onPress: () => { sc().postDeg = 0; S.changed(); } },
    { type: 'button', x: 20, y: 378, w: 180, h: 58, size: 23, label: () => `Lens: ${sc().lensDeg}°`,
      onPress: () => { const L = [30, 70, 0]; sc().lensDeg = L[(L.indexOf(sc().lensDeg) + 1) % L.length]; S.changed(); } },
    { type: 'button', x: 210, y: 378, w: 180, h: 58, size: 23, label: 'Monitor here', onPress: ctx.monitorHere },
    { type: 'button', x: 400, y: 378, w: 180, h: 58, size: 23, label: () => `Knee: ${LOOK[ctx.kneeLook()]}`, active: ctx.kneeOn, onPress: ctx.toggleKnee },
    { type: 'button', x: 20, y: 446, w: 560, h: 50, size: 23,
      label: () => `Lens looks ${sc().lensAway ? 'AWAY from' : 'TOWARD'} the light post`, onPress: toggleScope('lensAway') },
    { type: 'label', x: 24, y: 502, w: 552, h: 28, size: 20, color: '#8fa6b2', label: () => ctx.monitorText() },
    { type: 'button', x: 20, y: 536, w: 275, h: 46, size: 22, label: () => `Debug overlay: ${sc().debug ? 'ON' : 'off'}`,
      active: () => sc().debug, onPress: toggleScope('debug') },
    { type: 'button', x: 305, y: 536, w: 275, h: 46, size: 22, label: () => `Menisci stop lens: ${sc().menisciStop ? 'ON' : 'off'}`,
      active: () => sc().menisciStop, onPress: toggleScope('menisciStop') },
  ];
  SCOPE_PARAMS.forEach((p, i) => {
    const y = 624 + i * 78;
    scopeItems.push(
      { type: 'button', x: 20, y, w: 64, h: 44, label: '−', onPress: () => setScopeParam(p, p.get(sc()) - p.step) },
      { type: 'slider', x: 100, y, w: 400, h: 44, label: () => `${p.label}  ${fmtParam(p, sc())}`,
        value: () => (p.get(sc()) - p.min) / (p.max - p.min), onChange: v => setScopeParam(p, p.min + v * (p.max - p.min)) },
      { type: 'button', x: 516, y, w: 64, h: 44, label: '+', onPress: () => setScopeParam(p, p.get(sc()) + p.step) },
    );
  });

  // ---------- Parts tab (inside parts from the second scan) ----------
  const pt = () => S.settings.parts, parts = ctx.parts;
  const partKeys = () => parts.list();
  // scope view: ATLAS (Phase 2) -> scan colours -> scan PHOTO -> ATLAS
  const lookName = () => (parts.atlasOn() ? 'ATLAS' : pt().photo ? 'PHOTO' : 'colours');
  const nextLook = () => {
    if (parts.atlasOn()) { pt().atlas = false; pt().photo = false; }
    else if (!pt().photo) pt().photo = true;
    else { pt().photo = false; pt().atlas = !!parts.atlas; }
    pt().useInScope = true; S.changed();
  };
  const partItems = [
    { type: 'label', x: 24, y: 82, w: 552, h: 42, size: 32, weight: 700, color: '#ffffff', label: () => (parts.atlasOn() ? 'Atlas knee + scan parts' : 'Inside parts (scan 2)') },
    { type: 'label', x: 24, y: 128, w: 552, h: 60, size: 22, lineHeight: 28, wrap: true, color: '#e6eef2', label: () => parts.summary() },
    { type: 'label', x: 24, y: 190, w: 552, h: 30, size: 22, weight: 700, color: '#7fd0ef', label: () => parts.patellaText() },
    // one on/off button per part (up to 20), 5 per row
    ...Array.from({ length: 20 }, (_, i) => ({ type: 'button', x: 20 + (i % 5) * 113, y: 226 + Math.floor(i / 5) * 44, w: 107, h: 40, size: 15,
      label: () => { const p = partKeys()[i], l = p && LABELS.find(x => x.key === p.key); return p ? (p.short || (l ? l.short : p.key)) : ''; },
      disabled: () => !partKeys()[i], active: () => !!partKeys()[i] && pt().show[partKeys()[i].key] !== false,
      onPress: () => { const k = partKeys()[i].key; pt().show[k] = pt().show[k] === false; S.changed(); } })),
    { type: 'button', x: 20, y: 408, w: 275, h: 42, size: 21, label: () => `Scope view: ${lookName()}`,
      disabled: () => !parts.manifest, active: () => parts.atlasOn(), onPress: nextLook },
    { type: 'button', x: 305, y: 408, w: 275, h: 42, size: 21, label: () => `Parts in room: ${pt().room ? 'ON' : 'off'}`,
      disabled: () => !parts.manifest, active: () => pt().room, onPress: () => { pt().room = !pt().room; S.changed(); } },
    // Phase 3 soft tissue (ATLAS view): on/off, how far the scope pushes it
    { type: 'button', x: 20, y: 452, w: 275, h: 34, size: 19, label: () => `Soft tissue: ${!parts.soft.loaded ? 'none' : S.settings.soft.on ? 'ON' : 'off'}`,
      disabled: () => !parts.soft.loaded, active: () => parts.soft.loaded && S.settings.soft.on,
      onPress: () => { S.settings.soft.on = !S.settings.soft.on; S.changed(); } },
    { type: 'button', x: 305, y: 452, w: 275, h: 34, size: 19, label: () => `Scope pushes tissue ${S.settings.soft.pushMM} mm`,
      disabled: () => !parts.soft.loaded,
      onPress: () => { const L = [2, 3, 4, 5]; S.settings.soft.pushMM = L[(L.indexOf(S.settings.soft.pushMM) + 1) % L.length]; S.changed(); } },
    { type: 'label', x: 24, y: 490, w: 552, h: 22, size: 18, color: '#8fa6b2', label: 'Patella by hand (room axes, Y = up):' },
  ];
  const PAT = [['move', 0, 'Move X', 'mm'], ['move', 1, 'Move Y (up)', 'mm'], ['move', 2, 'Move Z', 'mm'],
    ['turn', 0, 'Turn about X', '°'], ['turn', 1, 'Turn about Y', '°'], ['turn', 2, 'Turn about Z', '°']];
  PAT.forEach(([kind, axis, name, unit], i) => {
    const y = 516 + i * 62, lim = kind === 'move' ? 30 : 45;
    const get = () => (parts.meshes.patella ? parts.patellaRoom(ctx.kneeQ())[kind === 'move' ? 'moveMM' : 'turnDeg'][axis] : 0);
    const set = val => { if (!parts.meshes.patella) return; parts.setPatellaRoom(ctx.kneeQ(), kind, axis, Math.max(-lim, Math.min(lim, Math.round(val)))); S.changed(); };
    const off = () => !parts.meshes.patella;
    partItems.push(
      { type: 'button', x: 20, y, w: 64, h: 30, label: '−', disabled: off, onPress: () => set(get() - 1) },
      { type: 'slider', x: 100, y, w: 400, h: 30, label: () => `${name}  ${Math.round(get())} ${unit}`,
        value: () => (get() + lim) / (2 * lim), onChange: v => set(-lim + v * 2 * lim) },
      { type: 'button', x: 516, y, w: 64, h: 30, label: '+', disabled: off, onPress: () => set(get() + 1) },
    );
  });
  partItems.push({ type: 'button', x: 20, y: 886, w: 560, h: 44, size: 21, label: 'Reset patella (automatic place)',
    disabled: () => !parts.meshes.patella, onPress: () => { pt().patella = { offM: [0, 0, 0], q: [0, 0, 0, 1] }; S.changed(); } });

  // ---------- Menisci tab (Phase 2: trace the rims of the real silicone menisci) ----------
  const men = ctx.men, mv = () => men.view();
  const menItems = [
    { type: 'label', x: 24, y: 82, w: 552, h: 42, size: 32, weight: 700, color: '#ffffff', label: 'Meniscus trace' },
    { type: 'label', x: 24, y: 128, w: 552, h: 170, size: 25, lineHeight: 31, wrap: true, color: '#e6eef2',
      label: 'Pick a rim. Put the scope tip on the rim of the REAL silicone meniscus, HOLD the right trigger and slide ' +
        'slowly along the rim, then let go: the virtual meniscus is stretched to your trace. A = next rim.' },
    { type: 'label', x: 24, y: 302, w: 552, h: 34, size: 24, weight: 700, color: () => mv().liveColor, label: () => mv().live },
    ...RIMS.map((r, i) => ({ type: 'button', x: 20 + (i % 2) * 285, y: 344 + Math.floor(i / 2) * 64, w: 275, h: 56, size: 22,
      label: () => `${r.name}: ${men.count(r.id)}`, active: () => men.cur === r.id, onPress: () => men.select(r.id) })),
    { type: 'label', x: 30, y: 478, w: 540, h: 130, size: 22, lineHeight: 29, wrap: true, weight: 700, color: '#9fe0b0',
      bg: '#0b1418', label: () => mv().result },
    { type: 'button', x: 20, y: 620, w: 180, h: 58, size: 22, label: 'Clear this rim', onPress: () => men.clear() },
    { type: 'button', x: 210, y: 620, w: 180, h: 58, size: 22, label: 'Clear all', onPress: () => men.clearAll() },
    { type: 'button', x: 400, y: 620, w: 180, h: 58, size: 22, label: () => `Use trace: ${S.settings.meniscus.use ? 'ON' : 'off'}`,
      active: () => S.settings.meniscus.use, onPress: () => men.toggleUse() },
    { type: 'button', x: 20, y: 690, w: 275, h: 54, size: 22, label: () => `Menisci stop lens: ${sc().menisciStop ? 'ON' : 'off'}`,
      active: () => sc().menisciStop, onPress: toggleScope('menisciStop') },
    { type: 'button', x: 305, y: 690, w: 275, h: 54, size: 22, label: () => `Knee: ${LOOK[ctx.kneeLook()]}`, active: ctx.kneeOn, onPress: ctx.toggleKnee },
    ...debugLines(760, 5),
  ];

  // ---------- Optics tab (Phase 4) ----------
  const op = () => S.settings.optics;
  const toggleOpt = key => () => { op()[key] = !op()[key]; S.changed(); };
  const opticsItems = [
    { type: 'label', x: 24, y: 82, w: 552, h: 42, size: 32, weight: 700, color: '#ffffff', label: 'Scope optics' },
    { type: 'label', x: 24, y: 128, w: 552, h: 96, size: 22, lineHeight: 29, wrap: true, color: '#e6eef2',
      label: 'Only light = the tip light (bright near, dark far). Auto-exposure keeps the picture equally bright. ' +
        'Watch the monitor.' },
    { type: 'button', x: 20, y: 232, w: 275, h: 56, size: 22, label: () => `Auto-exposure: ${op().autoExp ? 'ON' : 'off'}`,
      active: () => op().autoExp, onPress: toggleOpt('autoExp') },
    { type: 'button', x: 305, y: 232, w: 275, h: 56, size: 22, label: () => `Wet look: ${op().wet ? 'ON' : 'off'}`,
      active: () => op().wet, onPress: toggleOpt('wet') },
    { type: 'button', x: 20, y: 298, w: 275, h: 56, size: 21, label: () => `Particles + bubbles: ${op().saline ? 'ON' : 'off'}`,
      active: () => op().saline, onPress: toggleOpt('saline') },
    { type: 'button', x: 305, y: 298, w: 275, h: 56, size: 21, label: () => `Fringe + noise: ${op().camera ? 'ON' : 'off'}`,
      active: () => op().camera, onPress: toggleOpt('camera') },
    { type: 'button', x: 20, y: 364, w: 275, h: 56, size: 22, label: () => `Picture ${op().res} px`,
      onPress: () => { const L = [1024, 768, 512]; op().res = L[(L.indexOf(op().res) + 1) % L.length]; S.changed(); } },
    { type: 'button', x: 305, y: 364, w: 275, h: 56, size: 22, label: 'Reset optics',
      onPress: () => { Object.assign(op(), S.defaults().optics); Object.assign(sc(), { fovDeg: 100, lightPct: 100 }); S.changed(); } },
    { type: 'label', x: 24, y: 428, w: 552, h: 30, size: 21, weight: 700, color: '#7fd0ef', label: () => ctx.opticsText ? ctx.opticsText() : '' },
    { type: 'label', x: 24, y: 462, w: 552, h: 30, size: 20, color: '#b8c8d0',   // Phase 5: tuned look (tune.html)
      label: () => `Look: ${S.settings.look.name}  (tune it on tune.html)` },
  ];
  // Phase 6: auto speed (js/perf.js)
  const pf = () => S.settings.perf, speed = ctx.speed;
  opticsItems.push(
    { type: 'button', x: 20, y: 850, w: 275, h: 50, size: 21,
      label: () => `Auto speed: ${pf().auto ? `ON (step ${speed ? speed.level : 0})` : 'off'}`, active: () => pf().auto,
      onPress: () => { pf().auto = !pf().auto; S.changed(); } },
    { type: 'button', x: 305, y: 850, w: 275, h: 50, size: 21, label: 'Speed step back to full',
      disabled: () => !speed || speed.level === 0, onPress: () => { speed.setLevel(0); S.changed(); } },
    { type: 'label', x: 24, y: 904, w: 552, h: 30, size: 17, color: '#9fe0b0',
      label: () => (speed ? `${Math.round(speed.fps)}/${Math.round(speed.hz())} fps · worst ${Math.round(speed.worstMS)} ms · ${LEVELS[speed.level].text}` : '') },
  );
  OPTICS_PARAMS.forEach((p, i) => {
    const y = 530 + i * 80, o = () => S.settings[p.obj];
    opticsItems.push(
      { type: 'button', x: 20, y, w: 64, h: 44, label: '−', onPress: () => setOpticsParam(p, p.get(o()) - p.step) },
      { type: 'slider', x: 100, y, w: 400, h: 44, label: () => `${p.label}  ${fmtParam(p, o())}`,
        value: () => (p.get(o()) - p.min) / (p.max - p.min), onChange: v => setOpticsParam(p, p.min + v * (p.max - p.min)) },
      { type: 'button', x: 516, y, w: 64, h: 44, label: '+', onPress: () => setOpticsParam(p, p.get(o()) + p.step) },
    );
  });

  // ---------- Tour tab (Phase 6: timed diagnostic tour) ----------
  const tour = ctx.tour, tv = () => tour.view(), to = () => S.settings.tour;
  const tourItems = [
    { type: 'label', x: 24, y: 82, w: 552, h: 42, size: 32, weight: 700, color: '#ffffff', label: `Diagnostic tour (${STOPS.length} stops)` },
    { type: 'label', x: 24, y: 128, w: 552, h: 92, size: 21, lineHeight: 27, wrap: true, color: '#e6eef2',
      label: () => `Hold each stop in the CENTRE of the picture for ${to().holdS} s, ${to().minMM}–${to().maxMM} mm away. ` +
        'Right trigger = start the timer, A = skip a stop. A touch of bone or cartilage with the tip = a hit.' },
    { type: 'label', x: 24, y: 224, w: 552, h: 34, size: 22, weight: 700, color: () => tv().liveColor, label: () => tv().live },
    { type: 'label', x: 24, y: 260, w: 552, h: 30, size: 21, color: '#7fd0ef', label: () => tv().stats },
    { type: 'label', x: 24, y: 292, w: 552, h: 30, size: 19, color: '#b8c8d0',
      label: () => (tour.state === 'run' ? STOPS[tour.i].hint : '') },
    ...STOPS.map((st, k) => ({ type: 'button', align: 'left', x: 20, y: 328 + k * 38, w: 560, h: 34, size: 21, weight: 500,
      label: () => tour.row(k).text, right: () => tour.row(k).right, rightColor: () => tour.row(k).color, active: () => tour.row(k).now })),
    { type: 'label', x: 30, y: 676, w: 540, h: 96, size: 20, lineHeight: 27, wrap: true, weight: 700, color: '#9fe0b0',
      bg: () => (tv().result ? '#0b1418' : null), label: () => tv().result },
    { type: 'button', x: 20, y: 782, w: 180, h: 58, size: 23, weight: 700, label: () => (tour.state === 'run' ? 'Restart' : 'Start'),
      disabled: () => !tour.ready(), active: () => tour.state === 'run', onPress: () => tour.start() },
    { type: 'button', x: 210, y: 782, w: 180, h: 58, size: 23, label: 'Skip stop (A)', disabled: () => tour.state !== 'run', onPress: () => tour.skip() },
    { type: 'button', x: 400, y: 782, w: 180, h: 58, size: 23, label: 'Stop tour', disabled: () => tour.state !== 'run', onPress: () => tour.stop() },
    { type: 'button', x: 20, y: 850, w: 275, h: 48, size: 21, label: () => `Target marker: ${to().marker ? 'ON' : 'off'}`,
      active: () => to().marker, onPress: () => { to().marker = !to().marker; S.changed(); } },
    { type: 'button', x: 305, y: 850, w: 275, h: 48, size: 21, label: () => `Hold ${to().holdS} s · centre ±${to().coneDeg}°`,
      onPress: () => { to().holdS = to().holdS === 1 ? 2 : 1; S.changed(); } },
    { type: 'label', x: 24, y: 904, w: 552, h: 30, size: 17, color: '#9fe0b0',
      label: () => (speed ? `${Math.round(speed.fps)}/${Math.round(speed.hz())} fps · ${LEVELS[speed.level].text}` : '') },
  ];

  // ---------- Check tab (step 8: accuracy check) ----------
  const chk = ctx.check, cv = () => chk.view();
  const checkItems = [
    { type: 'label', x: 24, y: 82, w: 552, h: 42, size: 32, weight: 700, color: () => (chk.step === 'result' && chk.res ? (chk.res.pass ? '#3fe07a' : '#ff6b6b') : '#ffffff'),
      label: () => cv().title },
    { type: 'label', x: 24, y: 128, w: 552, h: 96, size: 22, lineHeight: 28, wrap: true, color: '#e6eef2', label: () => cv().text },
    { type: 'label', x: 24, y: 228, w: 552, h: 30, size: 22, weight: 700, color: () => (cv().live ? '#9fe0ff' : reg.tipNow ? '#7fd0ef' : '#8fa6b2'),
      label: () => cv().live || (reg.tipNow ? reg.tipNow.text : '') },
    ...DOT_IDS.map((i, k) => ({ type: 'button', align: 'left', x: 20, y: 264 + k * 38, w: 560, h: 34, size: 21, weight: 500,
      label: () => chk.row(i).text, right: () => chk.row(i).right, rightColor: () => chk.row(i).color,
      active: () => chk.row(i).now, onPress: () => chk.selectDot(i) })),
    { type: 'label', x: 24, y: 534, w: 552, h: 30, size: 21, weight: 700, color: () => chk.msgColor, label: () => chk.msg },
    { type: 'label', x: 30, y: 568, w: 540, h: 96, size: 21, lineHeight: 28, wrap: true, weight: 700,
      color: () => cv().resultColor, bg: () => (cv().result ? '#0b1418' : null), label: () => cv().result },
    { type: 'label', x: 24, y: 668, w: 552, h: 30, size: 17, color: () => cv().trendColor, label: () => cv().trend },
    { type: 'button', x: 20, y: 704, w: 275, h: 64, size: 26, weight: 700, label: () => cv().trig || '—',
      disabled: () => !cv().trig, active: () => chk.isBusy(), onPress: () => chk.trigger() },
    { type: 'button', x: 305, y: 704, w: 275, h: 64, size: 26, weight: 700, label: () => cv().a || '—',
      disabled: () => !cv().a, onPress: () => chk.next() },
    { type: 'button', x: 20, y: 778, w: 180, h: 54, size: 22, label: 'Skip this dot', disabled: () => chk.step !== 'dots' || !chk.cur, onPress: () => chk.skip() },
    { type: 'button', x: 210, y: 778, w: 180, h: 54, size: 22, label: 'Pivot check', active: () => chk.step === 'pivot' || chk.step === 'pivotResult',
      onPress: () => chk.pivotMode() },
    { type: 'button', x: 400, y: 778, w: 180, h: 54, size: 22, label: () => `Limit ${S.settings.check.limitMM} mm`, onPress: () => chk.nextLimit() },
    { type: 'button', x: 20, y: 842, w: 275, h: 50, size: 20, label: 'Register from these dots',
      disabled: () => chk.step !== 'result' || !chk.res, onPress: () => chk.registerFromDots() },
    { type: 'button', x: 305, y: 842, w: 275, h: 50, size: 20, label: () => (chk.piv && chk.piv.used ? 'New tip saved' : 'Use new tip'),
      disabled: () => !(chk.piv && chk.piv.ok && chk.piv.fitOk && !chk.piv.used), onPress: () => chk.useNewTip() },
    { type: 'label', x: 24, y: 900, w: 552, h: 30, size: 17, color: '#9fe0b0', label: () => `${debug.text()[0] || ''} · ${calibSummary()}` },
  ];

  // ---------- Probe tab: calibrated like the scope (tip, shaft direction, wander test) + a fine "Adjust" page ----------
  const pcal = ctx.probeCal, shc = ctx.shaft, pr = () => S.settings.probe, lw = ctx.liveWander;
  const pv = () => (shc.active() ? shc.view() : pcal.view());   // the 2-touch shaft step shows in the same places
  // texts are written for the normal setup (scope RIGHT, probe LEFT); the panel swaps the words when the hands are swapped
  const roleHand = role => (role === 'probe' ? 'LEFT' : 'RIGHT');
  const busy = () => pcal.isRecording() || shc.active();
  const probeItems = [
    { type: 'label', x: 24, y: 86, w: 552, h: 46, size: 34, weight: 700, color: '#ffffff', label: () => pv().title },
    { type: 'label', x: 24, y: 138, w: 552, h: 270, size: 27, lineHeight: 34, wrap: true, color: '#e6eef2', label: () => pv().text },
    { type: 'label', x: 24, y: 412, w: 552, h: 64, size: 26, weight: 700, wrap: true, color: () => pv().liveColor, label: () => pv().live },
    { type: 'label', x: 30, y: 480, w: 540, h: 112, size: 25, lineHeight: 32, weight: 700, wrap: true,
      color: () => pv().resultColor, bg: () => (pv().result ? '#0b1418' : null), label: () => pv().result },
    { type: 'button', x: 20, y: 604, w: 275, h: 70, size: 28, weight: 700, label: () => pv().trig || '—', disabled: () => !pv().trig,
      active: () => pcal.isRecording(), onPress: () => (shc.active() ? shc.trigger() : pcal.trigger()) },
    { type: 'button', x: 305, y: 604, w: 275, h: 70, size: 28, weight: 700, label: () => (shc.active() ? 'Back (A)' : pv().a || '—'),
      disabled: () => !shc.active() && !pv().a, onPress: () => (shc.active() ? shc.cancel() : pcal.next()) },
    { type: 'button', x: 20, y: 684, w: 180, h: 58, size: 23, label: 'Recalibrate', disabled: busy, onPress: () => pcal.recalibrate() },
    { type: 'button', x: 210, y: 684, w: 180, h: 58, size: 23, label: 'Wander test', disabled: busy, onPress: () => pcal.wanderTest() },
    { type: 'button', x: 400, y: 684, w: 180, h: 58, size: 23, weight: 700, label: 'Adjust…', disabled: busy,
      onPress: () => { lw.reset(); setTab('probeAdj'); } },
    { type: 'button', x: 20, y: 752, w: 180, h: 54, size: 21, label: () => `Probe hand: ${roleHand('probe')}`, disabled: () => busy() || ctx.swapBusy(),
      active: () => S.settings.hands.swap, onPress: ctx.swapHands },
    { type: 'button', x: 210, y: 752, w: 180, h: 54, size: 21, label: () => `Probe: ${pr().on ? 'ON' : 'OFF'}`, active: () => pr().on,
      onPress: () => { pr().on = !pr().on; S.changed(); } },
    { type: 'button', x: 400, y: 752, w: 180, h: 54, size: 19, label: 'No tube: 2 touches', active: () => shc.active(), disabled: () => pcal.isRecording(),
      onPress: () => (shc.active() ? shc.cancel() : shc.start()) },
    { type: 'button', x: 20, y: 814, w: 180, h: 52, size: 19, weight: 700, label: 'Landmark check…', disabled: busy,
      onPress: () => { ctx.pcheck.reset(); setTab('probeCheck'); } },
    { type: 'button', x: 210, y: 814, w: 180, h: 52, size: 19, weight: 700, label: () => `Contact (${ctx.contact.total()})…`,
      onPress: () => setTab('probeContact') },
    { type: 'button', x: 400, y: 814, w: 180, h: 52, size: 19, weight: 700, label: 'Triangulation…', disabled: busy,
      onPress: () => setTab('probeTri') },
    { type: 'label', x: 24, y: 872, w: 552, h: 26, size: 16, color: '#b8c8d0',
      label: () => `Probe = ${roleHand('probe')} trigger · A = next · no tube: "2 touches" (scope tip, ${roleHand('scope')} trigger)` },
    { type: 'label', x: 24, y: 902, w: 552, h: 28, size: 18, color: '#9fe0b0', label: () => probeSummary() },
  ];

  // Adjust page: change the probe angle and tip by hand while watching the live drift (tip on a dot, tilt around it)
  const live = () => {
    const w = lw.stats();
    if (!w) return { text: 'Tip on a pencil dot, tilt around it…', color: '#9fe0ff' };
    const c = w.maxMM < 2 ? '#3fe07a' : w.maxMM < 3 ? '#ffc04d' : '#ff6b6b';
    return { text: `Drift ${w.maxMM.toFixed(1)} mm · tilt ${w.tiltDeg.toFixed(0)}°${w.tiltDeg < 15 ? ' · tilt more' : ''}`, color: c };
  };
  const bump = (fn) => () => { fn(pr()); lw.reset(); S.changed(); };
  const ADJ = [   // label, value text, minus, plus
    ['Tilt (up +)',     p => `${p.adjDeg[0].toFixed(1)}°`, p => { p.adjDeg[0] = +(p.adjDeg[0] - 0.5).toFixed(1); }, p => { p.adjDeg[0] = +(p.adjDeg[0] + 0.5).toFixed(1); }],
    ['Turn (right +)',  p => `${p.adjDeg[1].toFixed(1)}°`, p => { p.adjDeg[1] = +(p.adjDeg[1] - 0.5).toFixed(1); }, p => { p.adjDeg[1] = +(p.adjDeg[1] + 0.5).toFixed(1); }],
    ['Tip X (right +)', p => `${p.adjMM[0].toFixed(1)} mm`, p => { p.adjMM[0] = +(p.adjMM[0] - 0.5).toFixed(1); }, p => { p.adjMM[0] = +(p.adjMM[0] + 0.5).toFixed(1); }],
    ['Tip Y (up +)',    p => `${p.adjMM[1].toFixed(1)} mm`, p => { p.adjMM[1] = +(p.adjMM[1] - 0.5).toFixed(1); }, p => { p.adjMM[1] = +(p.adjMM[1] + 0.5).toFixed(1); }],
    ['Tip Z (back +)',  p => `${p.adjMM[2].toFixed(1)} mm`, p => { p.adjMM[2] = +(p.adjMM[2] - 0.5).toFixed(1); }, p => { p.adjMM[2] = +(p.adjMM[2] + 0.5).toFixed(1); }],
    ['Hook turn',       p => `${p.hookDeg}°`,               p => { p.hookDeg = (p.hookDeg + 345) % 360; },   p => { p.hookDeg = (p.hookDeg + 15) % 360; }],
  ];
  const probeAdjItems = [
    { type: 'label', x: 24, y: 86, w: 552, h: 46, size: 34, weight: 700, color: '#ffffff', label: 'Probe fine adjust' },
    { type: 'label', x: 24, y: 136, w: 552, h: 100, size: 23, lineHeight: 30, wrap: true, color: '#e6eef2',
      label: 'Hook tip on a pencil dot, tilt WIDE around it (30°+). Change TIP until the drift is smallest; TILT / TURN until the drawn shaft lies on the real one.' },
    { type: 'label', x: 24, y: 240, w: 552, h: 40, size: 28, weight: 700, color: () => live().color, label: () => live().text },
    ...ADJ.flatMap(([name, val, minus, plus], i) => {
      const y = 296 + i * 66;
      return [
        { type: 'button', x: 20, y, w: 90, h: 56, size: 30, weight: 700, label: '−', onPress: bump(minus) },
        { type: 'label', x: 124, y: y + 4, w: 352, h: 48, size: 25, align: 'center', color: '#e6eef2', label: () => `${name}  ${val(pr())}` },
        { type: 'button', x: 490, y, w: 90, h: 56, size: 30, weight: 700, label: '+', onPress: bump(plus) },
      ];
    }),
    { type: 'button', x: 20, y: 700, w: 275, h: 62, size: 24, label: 'Reset adjust',
      onPress: bump(p => { p.adjDeg = [0, 0]; p.adjMM = [0, 0, 0]; }) },
    { type: 'button', x: 305, y: 700, w: 275, h: 62, size: 24, weight: 700, label: 'Back', onPress: () => setTab('probe') },
    { type: 'label', x: 24, y: 776, w: 552, h: 84, size: 19, lineHeight: 25, wrap: true, color: '#b8c8d0',
      label: 'Steps: 0.5° and 0.5 mm, in the probe controller frame. Saved at once. A new tip or shaft calibration sets them back to 0.' },
    { type: 'label', x: 24, y: 880, w: 552, h: 28, size: 19, color: '#9fe0b0', label: () => probeSummary() },
  ];

  // Landmark check page (probe phase 2): touch 3 spots on the atlas knee, gap to the virtual surface, tip shift
  const pk = ctx.pcheck, kv = () => pk.view();
  const probeCheckItems = [
    { type: 'label', x: 24, y: 86, w: 552, h: 42, size: 32, weight: 700, label: () => kv().title,
      color: () => (pk.step === 'result' && pk.res ? (pk.res.pass ? '#3fe07a' : '#ff6b6b') : '#ffffff') },
    { type: 'label', x: 24, y: 132, w: 552, h: 150, size: 22, lineHeight: 28, wrap: true, color: '#e6eef2', label: () => kv().text },
    { type: 'label', x: 24, y: 286, w: 552, h: 30, size: 21, weight: 700, color: () => pk.msgColor, label: () => pk.msg },
    ...PROBE_MARKS.map((m, i) => ({ type: 'button', align: 'left', x: 20, y: 322 + i * 40, w: 560, h: 36, size: 21, weight: 500,
      label: () => pk.row(i).text, right: () => pk.row(i).right, rightColor: () => pk.row(i).color,
      active: () => pk.row(i).now, onPress: () => pk.select(i) })),
    { type: 'label', x: 30, y: 448, w: 540, h: 160, size: 20, lineHeight: 26, wrap: true, weight: 700,
      color: () => kv().resultColor, bg: () => (kv().result ? '#0b1418' : null), label: () => kv().result },
    { type: 'button', x: 20, y: 620, w: 275, h: 64, size: 26, weight: 700, label: () => kv().a || '—',
      disabled: () => !kv().a || pk.isBusy(), onPress: () => pk.next() },
    { type: 'button', x: 305, y: 620, w: 275, h: 64, size: 24, label: 'Skip this spot',
      disabled: () => pk.step !== 'touch' || pk.cur < 0, onPress: () => pk.skip() },
    { type: 'button', x: 20, y: 694, w: 275, h: 56, size: 22, label: () => (pk.shift && pk.shift.used ? 'Tip shifted' : 'Apply tip shift'),
      disabled: () => !pk.canShift(), onPress: () => pk.applyShift() },
    { type: 'button', x: 305, y: 694, w: 275, h: 56, size: 22, weight: 700, label: 'Back', disabled: () => pk.isBusy(), onPress: () => setTab('probe') },
    { type: 'label', x: 24, y: 760, w: 552, h: 32, size: 22, weight: 700, color: '#9fe0ff', label: () => pk.liveText() },
    { type: 'label', x: 24, y: 798, w: 552, h: 96, size: 18, lineHeight: 24, wrap: true, color: '#b8c8d0',
      label: 'Gap = probe tip to the virtual bone surface: + above it, − inside it. Expect about +0.7 mm (the round end of the hook). ' +
        'Results are saved with the accuracy checks (web page box).' },
    { type: 'label', x: 24, y: 902, w: 552, h: 28, size: 18, color: '#9fe0b0', label: () => probeSummary() },
  ];

  // Contact page (probe phase 4): live touch state of tip / hook / shaft / scope sheath, counts, buzz, touch distance
  const ct = ctx.contact, cs = () => S.settings.contact, cview = () => ct.view();
  const onOff = (key, name) => ({ type: 'button', w: 180, h: 56, size: 21, label: () => `${name}: ${cs()[key] ? 'ON' : 'OFF'}`,
    active: () => cs()[key], onPress: () => { cs()[key] = !cs()[key]; S.changed(); } });
  const probeContactItems = [
    { type: 'label', x: 24, y: 86, w: 552, h: 42, size: 32, weight: 700, color: '#ffffff', label: 'Probe contact + scuffs' },
    { type: 'label', x: 24, y: 132, w: 552, h: 130, size: 20, lineHeight: 26, wrap: true, color: '#e6eef2',
      label: () => `A touch = tip, hook or shaft within ${cs().touchMM} mm of the virtual bone, cartilage or meniscus: a light buzz (bone firmer). ` +
        'A SCUFF = probe shaft on cartilage, tip dragged fast over cartilage, or the scope sheath on cartilage: strong buzz + "CARTILAGE SCUFF" on the monitor.' },
    { type: 'label', x: 24, y: 266, w: 552, h: 30, size: 21, weight: 700, color: '#ffc04d', label: () => cview().status },
    ...[0, 1, 2, 3].map(i => ({ type: 'label', x: 24, y: 300 + i * 36, w: 552, h: 32, size: 24, weight: 700,
      color: () => (/^.*: ON cartilage/.test(cview().lines[i]) ? '#ffc04d' : / ON /.test(cview().lines[i]) ? '#3fe07a' : '#9fe0ff'),
      label: () => cview().lines[i] })),
    { type: 'label', x: 30, y: 446, w: 540, h: 124, size: 20, lineHeight: 26, wrap: true, weight: 700, bg: '#0b1418',
      color: () => (ct.total() ? '#ff9b6b' : '#e6eef2'), label: () => [cview().scuffs, cview().touches, cview().last].filter(Boolean).join('\n') },
    // probe phase 5: meniscus dent / lift now (js/dent.js)
    { type: 'label', x: 300, y: 266, w: 280, h: 30, size: 21, weight: 700, color: '#9fe0ff', label: () => (ctx.dent.text() || '').replace(' meniscus', '') },
    { ...onOff('on', 'Contact'), x: 20, y: 580 },
    { ...onOff('buzz', 'Buzz'), x: 210, y: 580 },
    { ...onOff('scope', 'Scope scuffs'), x: 400, y: 580, size: 19 },
    { type: 'button', x: 20, y: 646, w: 275, h: 56, size: 22, label: () => `Touch distance ${cs().touchMM.toFixed(1)} mm`,
      onPress: () => { const i = TOUCH_STEPS.indexOf(cs().touchMM); cs().touchMM = TOUCH_STEPS[(i + 1) % TOUCH_STEPS.length]; S.changed(); } },
    { type: 'button', x: 305, y: 646, w: 275, h: 56, size: 22, label: 'Reset counts', onPress: () => ct.reset() },
    { type: 'button', x: 305, y: 712, w: 275, h: 56, size: 24, weight: 700, label: 'Back', onPress: () => setTab('probe') },
    // probe phase 5: the hook in the scope picture; meniscus dents / lifts
    { type: 'button', x: 20, y: 712, w: 135, h: 56, size: 18, label: () => `In scope: ${S.settings.probe.inScope ? 'ON' : 'OFF'}`,
      active: () => S.settings.probe.inScope, onPress: () => { S.settings.probe.inScope = !S.settings.probe.inScope; S.changed(); } },
    { ...onOff('dent', 'Dents'), x: 160, y: 712, w: 135, size: 18 },
    { type: 'label', x: 24, y: 778, w: 552, h: 116, size: 18, lineHeight: 24, wrap: true, color: '#b8c8d0',
      label: 'mm = gap to the virtual surface (+ free, − inside). Real tip on the Sawbones but "free +1.5 mm"? Raise ' +
        '"Touch distance" or do the Landmark check. In scope = hook in the scope picture. Dents = meniscus dents / lifts.' },
    { type: 'label', x: 24, y: 902, w: 552, h: 28, size: 18, color: '#9fe0b0', label: () => probeSummary() },
  ];

  // Triangulation page (probe phase 6, js/tri.js): live "tip in view", session metrics, timed 5-target drill
  const tr = ctx.tri, ts = () => S.settings.tri, tl = () => tr.liveText();
  const probeTriItems = [
    { type: 'label', x: 24, y: 86, w: 552, h: 42, size: 32, weight: 700, color: '#ffffff', label: 'Triangulation' },
    { type: 'label', x: 24, y: 130, w: 552, h: 82, size: 19, lineHeight: 25, wrap: true, color: '#e6eef2',
      label: () => `Drill: 5 targets (yellow ball in the scope picture). Each: 1 find it with the scope, 2 bring the probe tip into view, ` +
        `3 touch it with the tip (within ${ts().reachMM} mm). ${roleHand('scope')} trigger = start, A = skip.` },
    { type: 'label', x: 24, y: 214, w: 552, h: 34, size: 22, weight: 700, color: () => tl().color, label: () => tl().text },
    { type: 'label', x: 30, y: 252, w: 540, h: 114, size: 19, lineHeight: 26, wrap: true, weight: 700, bg: '#0b1418', color: '#e6eef2',
      label: () => tr.sessionLines().join('\n') },
    ...DRILL.map((d, i) => ({ type: 'button', align: 'left', x: 20, y: 372 + i * 38, w: 560, h: 34, size: 19, weight: 500,
      label: () => tr.row(i).text, right: () => tr.row(i).right, rightColor: () => tr.row(i).color, active: () => tr.row(i).now, onPress: () => {} })),
    { type: 'label', x: 30, y: 566, w: 540, h: 56, size: 18, lineHeight: 24, wrap: true, weight: 700, color: '#9fe0b0',
      label: () => tr.resultText() },
    { type: 'button', x: 20, y: 628, w: 180, h: 60, size: 22, weight: 700, label: () => (tr.drill.state === 'run' ? 'Restart drill' : 'Start drill'),
      disabled: () => !!tr.notReady(), onPress: () => tr.start() },
    { type: 'button', x: 210, y: 628, w: 180, h: 60, size: 22, label: 'Skip target (A)', disabled: () => tr.drill.state !== 'run', onPress: () => tr.skip() },
    { type: 'button', x: 400, y: 628, w: 180, h: 60, size: 22, label: 'Stop drill', disabled: () => tr.drill.state !== 'run', onPress: () => tr.stop() },
    { type: 'button', x: 20, y: 696, w: 180, h: 54, size: 19, label: () => `Monitor hint: ${ts().hint ? 'ON' : 'OFF'}`, active: () => ts().hint,
      onPress: () => { ts().hint = !ts().hint; S.changed(); } },
    { type: 'button', x: 210, y: 696, w: 180, h: 54, size: 19, label: () => `Reach ${ts().reachMM} mm`,
      onPress: () => { const i = REACH_STEPS.indexOf(ts().reachMM); ts().reachMM = REACH_STEPS[(i + 1) % REACH_STEPS.length]; S.changed(); } },
    { type: 'button', x: 400, y: 696, w: 180, h: 54, size: 19, label: () => `Target ball: ${ts().marker ? 'ON' : 'OFF'}`, active: () => ts().marker,
      onPress: () => { ts().marker = !ts().marker; S.changed(); } },
    { type: 'button', x: 20, y: 758, w: 275, h: 54, size: 21, label: 'Reset counts', onPress: () => tr.reset() },
    { type: 'button', x: 305, y: 758, w: 275, h: 54, size: 22, weight: 700, label: 'Back', onPress: () => setTab('probe') },
    { type: 'label', x: 24, y: 818, w: 552, h: 80, size: 17, lineHeight: 22, wrap: true, color: '#b8c8d0',
      label: 'In view = probe tip inside the round picture, 1–60 mm from the lens, not behind bone/meniscus. Loss = out of view > 0.5 s. ' +
        'Find time = until the tip is in view 0.3 s. "Not seen" = tip moving / touching while out of view. Times: see · probe · touch.' },
    { type: 'label', x: 24, y: 902, w: 552, h: 28, size: 18, color: '#9fe0b0', label: () => probeSummary() },
  ];

  // ---------- Smoothing tab (scope or probe) + tracking guard ----------
  const tk = () => S.settings.track, instr = () => (tk().instr === 'probe' ? 'PROBE' : 'SCOPE');
  const smoothItems = [
    { type: 'button', x: 20, y: 90, w: 275, h: 60, size: 26, weight: 700, label: () => `Sliders for: ${instr()}`,
      onPress: () => { tk().instr = tk().instr === 'probe' ? 'scope' : 'probe'; S.changed(); } },
    { type: 'button', x: 305, y: 90, w: 275, h: 60, size: 26, weight: 700,
      label: () => `Smoothing: ${filterOf().on ? 'ON' : 'OFF'}`, active: () => filterOf().on,
      onPress: () => { filterOf().on = !filterOf().on; S.changed(); } },
  ];
  FILTER_PARAMS.forEach((p, i) => {
    const y = 212 + i * 84, f = filterOf;   // each slider's label is drawn just above it
    smoothItems.push(
      { type: 'button', x: 20, y, w: 64, h: 46, label: '−', onPress: () => setFilterParam(p, p.get(f()) - p.step) },
      { type: 'slider', x: 100, y, w: 400, h: 46, label: () => `${p.label}  ${fmtParam(p, f())}`,
        value: () => (p.get(f()) - p.min) / (p.max - p.min), onChange: v => setFilterParam(p, p.min + v * (p.max - p.min)) },
      { type: 'button', x: 516, y, w: 64, h: 46, label: '+', onPress: () => setFilterParam(p, p.get(f()) + p.step) },
    );
  });
  smoothItems.push(
    { type: 'label', x: 24, y: 360, w: 552, h: 50, size: 18, lineHeight: 24, wrap: true, color: '#b8c8d0',
      label: 'Lower "Steady" = smoother but more lag. Higher "Speed response" = less lag when you move fast.' },
    { type: 'button', x: 20, y: 418, w: 560, h: 56, size: 26, weight: 700, label: () => `Tracking guard: ${tk().guard ? 'ON' : 'OFF'}`,
      active: () => tk().guard, onPress: () => { tk().guard = !tk().guard; S.changed(); } },
    { type: 'label', x: 24, y: 482, w: 552, h: 30, size: 22, weight: 700, color: () => (/LOST|back/.test(ctx.trackText()) ? '#ff6b6b' : '#9fe0b0'),
      label: () => ctx.trackText() },
    { type: 'label', x: 24, y: 516, w: 552, h: 50, size: 18, lineHeight: 24, wrap: true, color: '#b8c8d0',
      label: 'Controller lost: its instrument stops (RED), one buzz, a warning. It follows again 0.4 s after tracking is back.' },
    ...toggles(576, 52),
    ...debugLines(642, 9),
  );

  // ---------- Box mode page (portal box trainer, js/boxmode.js). Reached from the Manual tab "Box mode…" ----------
  const bx = ctx.box, bv = () => bx.view(), B = () => S.settings.box;
  const boxItems = [
    { type: 'label', x: 24, y: 82, w: 552, h: 40, size: 30, weight: 700, color: () => (bv().warn ? '#ffc04d' : '#ffffff'), label: () => `Box mode ${B().on ? 'ON' : 'off'}: ${bv().title}` },
    { type: 'button', x: 20, y: 128, w: 275, h: 54, size: 24, weight: 700, label: () => (B().on ? 'Box mode: ON' : 'Box mode: off'), active: () => B().on,
      onPress: () => { B().on = !B().on; S.changed(); } },
    { type: 'button', x: 305, y: 128, w: 275, h: 54, size: 22, label: () => (B().side === 'right' ? 'Operated knee: R' : 'Knee: L (not built)'),
      onPress: () => { B().side = B().side === 'right' ? 'left' : 'right'; S.changed(); } },
    { type: 'button', x: 20, y: 192, w: 180, h: 58, size: 22, weight: 700, label: 'Calibrate box', active: () => bx.calibrating(), onPress: () => bx.startCalibrate() },
    // v21.0: SWING = rod through the hole + swing the handle (default); touch = tip on the hole centre (old way)
    { type: 'button', x: 210, y: 192, w: 180, h: 58, size: 22, label: () => (bx.method === 'swing' ? 'Method: SWING' : 'Method: touch'),
      active: () => bx.method === 'swing', disabled: () => bx.isBusy(), onPress: () => bx.toggleMethod() },
    { type: 'button', x: 400, y: 192, w: 180, h: 58, size: 22, label: () => (B().cal.has ? 'Use saved' : 'None saved'),
      disabled: () => !B().cal.has, onPress: () => bx.useSaved() },
    { type: 'label', x: 24, y: 256, w: 552, h: 100, size: 20, lineHeight: 25, wrap: true, color: '#e6eef2', label: () => bv().msg || (bx.method === 'swing' ? 'Calibrate: scope through AL, AM, TOP (then LOW, TOP-AM if cut); trigger, then swing the handle 3 s each time. A = skip / cancel.' : 'Calibrate: scope tip on AL, AM, TOP (then LOW, TOP-AM if cut), scope-hand trigger each time. A = skip / cancel.') },
    { type: 'label', x: 24, y: 358, w: 552, h: 76, size: 18, lineHeight: 25, wrap: true, weight: 700, color: () => (bv().warn ? '#ffc04d' : '#9fe0b0'), label: () => bv().dist },
    { type: 'label', x: 24, y: 436, w: 552, h: 24, size: 17, color: '#8fa6b2', label: () => bv().saved },
    // v25.0: optional holes. LOW (front wall, straight below AL) = figure-of-4 AL portal; TOP-AM (top, beside TOP) = supine AM portal
    ...[['low', 'LOW'], ['tam', 'TOP-AM']].map(([id, n], i) => ({ type: 'button', x: 20 + i * 190, y: 462, w: 180, h: 44, size: 19, weight: 700,
      label: () => (bx.frame && bx.frame.holes[id] ? `${n} ✓ (redo)` : `Add ${n} hole`), active: () => bx.step === 'one' && bx.oneId === id,
      disabled: () => !bx.frame || bx.isBusy(), onPress: () => bx.setHole(id) })),
    { type: 'button', x: 400, y: 462, w: 180, h: 44, size: 17, label: 'Forget LOW + TOP-AM',
      disabled: () => !bx.frame || bx.isBusy() || !(bx.frame.holes.low || bx.frame.holes.tam), onPress: () => bx.forgetExtras() },
    { type: 'label', x: 24, y: 512, w: 552, h: 28, size: 21, weight: 700, color: '#35e0ff', label: () => bx.depthLine('scope') },
    { type: 'label', x: 24, y: 542, w: 552, h: 28, size: 21, weight: 700, color: '#ffa040', label: () => bx.depthLine('probe') },
    { type: 'label', x: 24, y: 578, w: 552, h: 26, size: 19, color: '#e6eef2', label: () => (bx.method === 'swing' ? 'Hole check (scope through it, trigger, swing; ≤ 2 mm):' : 'Re-touch check (scope tip, trigger; target ≤ 2 mm):') },
    ...['al', 'am', 'top', 'low', 'tam'].map((id, i) => ({ type: 'button', x: 20 + i * 113, y: 608, w: 107, h: 52, size: id === 'tam' ? 19 : 22, weight: 700,
      label: { al: 'AL', am: 'AM', top: 'TOP', low: 'LOW', tam: 'TOP-AM' }[id], active: () => bx.step === 'retouch' && bx.retouchId === id,
      disabled: () => !bx.frame || !bx.frame.holes[id], onPress: () => bx.retouch(id) })),
    { type: 'label', x: 24, y: 666, w: 552, h: 28, size: 19, color: '#9fe0b0', label: () => bv().results },
    { type: 'button', x: 20, y: 700, w: 560, h: 50, size: 24, label: () => (B().overlay ? 'Overlay: ON (walls = rough guess)' : 'Passthrough overlay: off'), active: () => B().overlay,
      onPress: () => { B().overlay = !B().overlay; S.changed(); } },
    { type: 'label', x: 24, y: 756, w: 552, h: 80, size: 18, lineHeight: 22, wrap: true, weight: 700, color: () => (bv().kneeWarn ? '#ffc04d' : '#e6a0f0'), label: () => bv().knee },
    { type: 'button', x: 20, y: 840, w: 250, h: 48, size: 20, weight: 700, label: () => `Knee position… (${POSE_SHORT[B().pose.id]})`, onPress: () => setTab('boxPos') },
    { type: 'button', x: 280, y: 840, w: 190, h: 48, size: 20, weight: 700, label: () => `Contact (${bx.hitsTotal()})…`, onPress: () => setTab('boxContact') },
    { type: 'button', x: 480, y: 840, w: 100, h: 48, size: 20, label: 'Back', onPress: () => setTab('rod') },
    ...debugLines(896, 1),
  ];

  // ---------- Box mode step 4: contact page (js/boxmode.js afterKnee). Tips stop on the virtual bone / cartilage ----------
  const BC = () => S.settings.box.contact, bcv = () => bx.contactView();
  const cycle = (key, steps) => () => { const i = steps.indexOf(BC()[key]); BC()[key] = steps[(i + 1) % steps.length]; S.changed(); };
  const bcOnOff = (key, label, x, w) => ({ type: 'button', x, y: 470, w, h: 56, size: 19, label: () => `${label}: ${BC()[key] ? 'ON' : 'OFF'}`,
    active: () => BC()[key], onPress: () => { BC()[key] = !BC()[key]; S.changed(); } });
  const boxContactItems = [
    { type: 'label', x: 24, y: 82, w: 552, h: 40, size: 30, weight: 700, label: 'Contact (box mode)' },
    { type: 'label', x: 24, y: 126, w: 552, h: 84, size: 18, lineHeight: 24, wrap: true, color: '#e6eef2',
      label: 'Nothing real is inside the box: the drawn scope and probe STOP on the virtual bone and cartilage (scope also on the menisci); ' +
        'your hand can go on. Push = how far your hand is past the stop.' },
    { type: 'label', x: 24, y: 214, w: 552, h: 30, size: 22, weight: 700, color: '#35e0ff', label: () => bcv().lines[0] },
    { type: 'label', x: 24, y: 248, w: 552, h: 30, size: 22, weight: 700, color: '#ffa040', label: () => bcv().lines[1] },
    { type: 'label', x: 30, y: 288, w: 540, h: 116, size: 20, lineHeight: 27, wrap: true, weight: 700, bg: '#0b1418',
      color: () => (bx.hitsTotal() ? '#ff8a7a' : '#9fe0b0'), label: () => [bcv().hits, bcv().other, bcv().last].filter(Boolean).join('\n') },
    { type: 'button', x: 20, y: 410, w: 275, h: 52, size: 22, weight: 700, label: () => `Contact stop: ${BC().on ? 'ON' : 'OFF'}`,
      active: () => BC().on, onPress: () => { BC().on = !BC().on; S.changed(); } },
    { type: 'button', x: 305, y: 410, w: 275, h: 52, size: 20, label: () => `Hit at ${BC().hitMM} mm push`, onPress: cycle('hitMM', HIT_STEPS) },
    bcOnOff('buzz', 'Push buzz', 20, 165), bcOnOff('red', 'Red edge', 195, 165),
    { type: 'button', x: 370, y: 470, w: 210, h: 56, size: 19, label: () => `Meniscus gives ${BC().giveMM} mm`, onPress: cycle('giveMM', GIVE_STEPS) },
    { type: 'button', x: 20, y: 534, w: 275, h: 54, size: 21, label: 'Reset counts', onPress: () => bx.resetCounts() },
    { type: 'button', x: 305, y: 534, w: 275, h: 54, size: 22, weight: 700, label: 'Back to the Box page', onPress: () => setTab('box') },
    { type: 'label', x: 24, y: 596, w: 552, h: 170, size: 17, lineHeight: 22, wrap: true, color: '#b8c8d0',
      label: 'Touch: a buzz and a thin red edge on the OR monitor. Pushing on: the edge and a light buzz grow. Cartilage HIT = ' +
        'pushing on cartilage as far as "Hit at" (once per contact; strong buzz, "CARTILAGE HIT" on the monitor). Gentle probing is ' +
        'not a hit. The probe can press a meniscus in by "Meniscus gives" (dent / lift). Soft tissue still bends away. Shafts are not stopped.' },
    ...debugLines(780, 4).map((d, i) => ({ ...d, y: 772 + i * 30 })),
  ];

  // ---------- Box mode step 3: knee position page (js/kneepose.js). Left thumbstick press = next position ----------
  const kp = ctx.kneePose, PS = () => S.settings.box.pose;
  const POSE_BUTTON = { flex90: '90° flexion', ext: 'Full extension', valgus: 'Valgus', fig4: 'Figure-of-4' };
  const poseSlider = (y, label, key, min, max, unit) => [
    { type: 'button', x: 20, y, w: 64, h: 44, label: '−', onPress: () => { PS()[key] = Math.max(min, PS()[key] - 1); S.changed(); } },
    { type: 'slider', x: 100, y, w: 400, h: 44, label: () => `${label}  ${PS()[key]} ${unit}`, value: () => (PS()[key] - min) / (max - min),
      onChange: v => { PS()[key] = Math.round(min + v * (max - min)); S.changed(); } },
    { type: 'button', x: 516, y, w: 64, h: 44, label: '+', onPress: () => { PS()[key] = Math.min(max, PS()[key] + 1); S.changed(); } },
  ];
  const boxPosItems = [
    { type: 'label', x: 24, y: 82, w: 552, h: 40, size: 30, weight: 700, label: 'Knee position (box mode)' },
    ...POSE_IDS.map((id, i) => ({ type: 'button', x: 20 + (i % 2) * 285, y: 128 + Math.floor(i / 2) * 66, w: 275, h: 58, size: 24, weight: 700,
      label: POSE_BUTTON[id], active: () => PS().id === id, onPress: () => kp.set(id) })),
    { type: 'label', x: 24, y: 258, w: 552, h: 44, size: 18, lineHeight: 21, wrap: true, weight: 700, color: '#9fe0b0', label: () => kp.text() },
    { type: 'button', x: 20, y: 306, w: 560, h: 40, size: 20, active: () => kp.level,
      label: () => (kp.level ? 'Condyles: LEVEL (both sit on the tibia)' : 'Condyles: AS SCANNED (lateral lifted)'), onPress: () => kp.setLevel(!kp.level) },
    // v25.0: where the knee lies (hole pair), portals, foot direction, hints for the LOW / TOP-AM holes
    { type: 'label', x: 24, y: 352, w: 552, h: 86, size: 17, lineHeight: 21, wrap: true, weight: 700, color: '#e6a0f0',
      label: () => (ctx.box ? ctx.box.placeText() : '') || 'Tibia fixed; femur + patella move.' },
    ...poseSlider(478, 'Valgus: medial opens', 'valgusMM', 0, 8, 'mm'),     // slider labels are drawn 34 px above the bar
    ...poseSlider(558, 'Valgus at flexion', 'valgusFlexDeg', 20, 30, '°'),
    ...poseSlider(638, 'Figure-of-4: lateral opens', 'varusMM', 0, 8, 'mm'),
    { type: 'label', x: 24, y: 690, w: 552, h: 26, size: 20, color: '#e6eef2', label: 'Left thumbstick press = next position' },
    { type: 'button', x: 20, y: 720, w: 560, h: 48, size: 22, label: 'Back to the Box page', onPress: () => setTab('box') },
    ...debugLines(780, 4),
  ];

  // ---------- Disease tab (DISEASE PLAN phase 1, js/disease.js): meniscal tear cases; the probe moves the torn piece ----------
  const dz = ctx.disease, dv = () => dz.view(), DS = () => S.settings.disease;
  const ac = ctx.acl, av = () => ac.view();
  const shortOf = (L, id) => (L.find(c => c.id === id) || L[0]).short;
  const sh = ctx.shaver, shv = () => sh.view(), SH = () => S.settings.shaver;
  const groupItems = () => [           // switch between the meniscus, ACL and shaver pages (the cases stay on)
    { type: 'button', x: 20, y: 78, w: 185, h: 40, size: 16, weight: 700, label: () => `Menisci: ${shortOf(TEAR_CASES, DS().caseId)}`,
      active: () => tab === 'disease', onPress: () => setTab('disease') },
    { type: 'button', x: 210, y: 78, w: 180, h: 40, size: 16, weight: 700, label: () => `ACL: ${shortOf(ACL_CASES, DS().aclId)}`,
      active: () => tab === 'diseaseAcl', onPress: () => setTab('diseaseAcl') },
    { type: 'button', x: 395, y: 78, w: 185, h: 40, size: 16, weight: 700, label: () => `Shaver: ${SH().on ? 'IN HAND' : 'off'}`,
      active: () => tab === 'diseaseShave', onPress: () => setTab('diseaseShave') },
  ];
  const diseaseItems = [
    ...groupItems(),
    ...TEAR_CASES.map((c, i) => ({ type: 'button', align: 'left', x: 20 + (i % 2) * 285, y: 124 + Math.floor(i / 2) * 46, w: 275, h: 40,
      size: 18, weight: 600, label: c.short, active: () => DS().caseId === c.id, onPress: () => dz.setCase(c.id) })),
    { type: 'label', x: 24, y: 312, w: 552, h: 52, size: 21, lineHeight: 26, wrap: true, weight: 700, color: '#ffc04d', label: () => dv().title },
    { type: 'label', x: 24, y: 366, w: 552, h: 104, size: 19, lineHeight: 25, wrap: true, color: '#e6eef2', label: () => dv().text },
    { type: 'label', x: 30, y: 474, w: 540, h: 112, size: 20, lineHeight: 27, wrap: true, weight: 700, bg: '#0b1418',
      color: () => dv().color, label: () => [dv().status, dv().verdict, dv().last].filter(Boolean).join('\n') },
    { type: 'button', x: 20, y: 596, w: 180, h: 56, size: 22, weight: 700, label: 'Reset case', disabled: () => !dz.tear, onPress: () => dz.reset() },
    { type: 'button', x: 210, y: 596, w: 180, h: 56, size: 22, label: () => `Show name: ${DS().showName ? 'ON' : 'OFF'}`,   // on the OR monitor
      active: () => DS().showName, onPress: () => { DS().showName = !DS().showName; S.changed(); } },
    { type: 'button', x: 400, y: 596, w: 180, h: 56, size: 22, label: () => `Buzz: ${DS().buzz ? 'ON' : 'OFF'}`,
      active: () => DS().buzz, onPress: () => { DS().buzz = !DS().buzz; S.changed(); } },
    { type: 'label', x: 24, y: 664, w: 552, h: 104, size: 18, lineHeight: 24, wrap: true, color: '#b8c8d0',
      label: 'Probe hand: press the hook into the torn piece (short buzz = hooked), then pull or push it. Lift the hook off to ' +
        'let go. Bucket handle and flap stay where you leave them; the others spring back. Show name OFF = find it yourself. A = reset.' },
    ...debugLines(778, 5),
  ];
  // ACL page (DISEASE PLAN phase 2, js/acl.js): ACL cases; the probe hook tests the tension
  const diseaseAclItems = [
    ...groupItems(),
    ...ACL_CASES.map((c, i) => ({ type: 'button', align: 'left', x: 20 + (i % 2) * 285, y: 124 + Math.floor(i / 2) * 46, w: 275, h: 40,
      size: 18, weight: 600, label: c.short, active: () => DS().aclId === c.id, onPress: () => ac.setCase(c.id) })),
    { type: 'label', x: 24, y: 266, w: 552, h: 52, size: 21, lineHeight: 26, wrap: true, weight: 700, color: '#ffc04d', label: () => av().title },
    { type: 'label', x: 24, y: 320, w: 552, h: 150, size: 19, lineHeight: 25, wrap: true, color: '#e6eef2', label: () => av().text },
    { type: 'label', x: 30, y: 474, w: 540, h: 112, size: 20, lineHeight: 27, wrap: true, weight: 700, bg: '#0b1418',
      color: () => av().color, label: () => [av().status, av().verdict, av().last].filter(Boolean).join('\n') },
    { type: 'button', x: 20, y: 596, w: 180, h: 56, size: 22, weight: 700, label: 'Reset case', disabled: () => !ac.model, onPress: () => ac.reset() },
    { type: 'button', x: 210, y: 596, w: 180, h: 56, size: 22, label: () => `Show name: ${DS().showName ? 'ON' : 'OFF'}`,
      active: () => DS().showName, onPress: () => { DS().showName = !DS().showName; S.changed(); } },
    { type: 'button', x: 400, y: 596, w: 180, h: 56, size: 22, label: () => `Buzz: ${DS().buzz ? 'ON' : 'OFF'}`,
      active: () => DS().buzz, onPress: () => { DS().buzz = !DS().buzz; S.changed(); } },
    { type: 'label', x: 24, y: 664, w: 552, h: 104, size: 18, lineHeight: 24, wrap: true, color: '#b8c8d0',
      label: 'Probe hand: bring the hook behind the ACL (or a stump) and pull; the hook pushes it the way it moves. Intact = taut, ' +
        'firm end point (strong buzz). Torn = lax, moves far. Lift the hook off to let go. The meniscus case stays on. A = reset.' },
    ...debugLines(778, 5),
  ];

  // Shaver page (DISEASE PLAN phase 3, js/shaver.js): the probe hand as a 4.5 mm shaver; removes meniscus
  const vol = d => () => { SH().vol = Math.max(0, Math.min(100, SH().vol + d)); S.changed(); };
  const diseaseShaveItems = [
    ...groupItems(),
    { type: 'button', x: 20, y: 128, w: 560, h: 64, size: 27, weight: 700, active: () => sh.on, onPress: () => sh.toggle(),
      label: () => (sh.on ? 'Probe hand: SHAVER   (press = hook)' : 'Probe hand: PROBE HOOK   (press = shaver)') },
    { type: 'label', x: 24, y: 202, w: 552, h: 34, size: 22, weight: 700, color: '#ffc04d', label: () => shv().title },
    { type: 'label', x: 30, y: 240, w: 540, h: 192, size: 19, lineHeight: 25, wrap: true, weight: 700, bg: '#0b1418',
      color: () => shv().color, label: () => shv().lines.join('\n') },
    { type: 'button', x: 20, y: 442, w: 150, h: 52, size: 20, label: '< Window 90°', onPress: () => sh.turnWindow(-90) },
    { type: 'label', x: 180, y: 442, w: 240, h: 52, size: 19, color: '#e6eef2',
      label: () => `Window: ${SH().winDeg === 180 ? 'opposite the hook' : SH().winDeg === 0 ? 'on the hook side' : `${SH().winDeg}° from the hook`}` },
    { type: 'button', x: 430, y: 442, w: 150, h: 52, size: 20, label: 'Window 90° >', onPress: () => sh.turnWindow(90) },
    { type: 'button', x: 20, y: 504, w: 180, h: 52, size: 21, weight: 700, label: 'Reset shaving', onPress: () => sh.reset() },
    { type: 'button', x: 210, y: 504, w: 180, h: 52, size: 21, label: () => `Sound: ${SH().sound ? 'ON' : 'OFF'}`,
      active: () => SH().sound, onPress: () => { SH().sound = !SH().sound; S.changed(); } },
    { type: 'button', x: 400, y: 504, w: 180, h: 52, size: 21, label: () => `Debris: ${SH().debris ? 'ON' : 'OFF'}`,
      active: () => SH().debris, onPress: () => { SH().debris = !SH().debris; S.changed(); } },
    { type: 'button', x: 20, y: 566, w: 64, h: 44, size: 26, label: '−', onPress: vol(-10) },
    { type: 'label', x: 94, y: 566, w: 220, h: 44, size: 20, color: '#e6eef2', label: () => `Volume ${SH().vol} %` },
    { type: 'button', x: 320, y: 566, w: 64, h: 44, size: 26, label: '+', onPress: vol(10) },
    { type: 'button', x: 400, y: 566, w: 180, h: 44, size: 20, label: () => `Buzz: ${DS().buzz ? 'ON' : 'OFF'}`,
      active: () => DS().buzz, onPress: () => { DS().buzz = !DS().buzz; S.changed(); } },
    { type: 'label', x: 24, y: 620, w: 552, h: 150, size: 18, lineHeight: 24, wrap: true, color: '#b8c8d0',
      label: 'Probe-hand thumbstick FORWARD = probe <-> shaver. Hold the probe-hand trigger = run. The window (orange mark) turns ' +
        'with your hand: put it on the meniscus to cut (2 mm per pass; hold it still to go deeper; a torn piece goes faster). Take the ' +
        'torn part back to a stable, smooth rim; do not cut through the rim. A = reset shaving. Pick the tear on the Menisci page.' },
    ...debugLines(778, 5),
  ];

  // ---------- Manual rod tab (session-1 sliders) ----------
  const rodItems = [
    { type: 'label', x: 24, y: 84, w: 560, h: 30, size: 22, color: '#ffc04d',
      label: () => (S.settings.calib.use && S.settings.calib.hasTip ? 'Calibration in use: these sliders are only a fallback.' : 'Manual sliders in use (no calibration).') },
  ];
  ROD_PARAMS.forEach((p, i) => {
    const y = 150 + i * 80, r = () => S.settings.rod;
    const step = d => () => { setRodParam(p, p.get(r()) + d); ctx.adjusted(); S.changed(); };
    rodItems.push(
      { type: 'button', x: 20, y, w: 64, h: 38, label: '−', onPress: step(-1) },
      { type: 'slider', x: 100, y, w: 400, h: 38, label: () => `${p.label}  ${fmtParam(p, r())}`,
        value: () => (p.get(r()) - p.min) / (p.max - p.min),
        onChange: v => { setRodParam(p, p.min + v * (p.max - p.min)); ctx.adjusted(); S.changed(); } },
      { type: 'button', x: 516, y, w: 64, h: 38, label: '+', onPress: step(1) },
    );
  });
  rodItems.push(
    { type: 'button', x: 20, y: 616, w: 180, h: 56, size: 24, label: 'Reset rod', onPress: ctx.resetRod },
    ...toggles(616, 56).map(t => ({ ...t, x: t.x === 20 ? 210 : 400, w: 180 })),
    { type: 'button', x: 20, y: 680, w: 560, h: 40, size: 20, label: () => `Box mode… (${S.settings.box.on ? 'ON' : 'off'})`, onPress: () => setTab('box') },
    ...debugLines(730, 6),
  );

  const pages = { cal: [...calItems, ...common()], calNew: [...calNewItems, ...common()], calCompare: [...calCompareItems, ...common()], reg: [...regItems, ...common()], scope: [...scopeItems, ...common()], parts: [...partItems, ...common()], men: [...menItems, ...common()], optics: [...opticsItems, ...common()], tour: [...tourItems, ...common()], check: [...checkItems, ...common()], probe: [...probeItems, ...common()], probeAdj: [...probeAdjItems, ...common()], probeCheck: [...probeCheckItems, ...common()], probeContact: [...probeContactItems, ...common()], probeTri: [...probeTriItems, ...common()], smooth: [...smoothItems, ...common()], rod: [...rodItems, ...common()], disease: [...diseaseItems, ...common()], diseaseAcl: [...diseaseAclItems, ...common()], diseaseShave: [...diseaseShaveItems, ...common()], box: [...boxItems, ...common()], boxPos: [...boxPosItems, ...common()], boxContact: [...boxContactItems, ...common()] };
  const panel = new Panel({ width: W / PX_PER_M, height: H / PX_PER_M, pxPerM: PX_PER_M, items: pages.cal, words: handWords(S.settings) });
  function setTab(name) {
    if (name === 'cal' && cn.isNew()) name = 'calNew';   // v29.0: Calib tab = the NEW page while Calibration = NEW
    else if (name === 'calNew' && !cn.isNew()) name = 'cal';
    tab = name; panel.setItems(pages[name]);
  }
  if (cn.isNew()) setTab('cal');
  return { panel, setTab, tab: () => tab, pages };   // pages: tests read item labels
}

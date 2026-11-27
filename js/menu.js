// The headset panel ("MR menu"): 3 tabs. Canvas 600 px wide, 1800 px per metre -> 33 × 60 cm.
//  Calibrate:  big step-by-step instructions, live numbers, result, buttons.
//  Smoothing:  One Euro filter on/off and its two settings, debug lines.
//  Manual rod: the session-1 sliders (fallback), debug lines.
import { Panel } from './panel.js';
import { ROD_PARAMS, setRodParam } from './rod.js';
import { calibSummary } from './calibration.js';
import * as S from './settings.js';

const W = 600, H = 1076, PX_PER_M = 1800;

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
  return `${Math.round(v)}`;
}

function setFilterParam(p, v) {
  const r = Math.round(v / p.step) * p.step;
  p.set(S.settings.filter, +Math.min(p.max, Math.max(p.min, r)).toFixed(2));
  S.changed();
}

/**
 * @param ctx { calib, debug, exit(), resetRod(), toggleKnee(), kneeOn(), adjusted() }
 * @returns { panel, setTab(name), tab() }
 */
export function makeMenu(ctx) {
  const { calib, debug } = ctx;
  let tab = 'cal';
  const view = () => calib.view();

  // ---------- shared top and bottom ----------
  const tabs = [['cal', 'Calibrate'], ['smooth', 'Smoothing'], ['rod', 'Manual rod']];
  const common = () => [
    ...tabs.map(([key, name], i) => ({ type: 'button', x: 20 + i * 193, y: 14, w: 174, h: 58, size: 26, weight: 700,
      label: name, active: () => tab === key, onPress: () => setTab(key) })),
    { type: 'label', x: 24, y: 940, w: 560, h: 28, size: 19, color: '#8fa6b2',
      label: 'R trigger = start/stop · A = next · X = panel here · hold B = exit' },
    { type: 'button', x: 20, y: 980, w: 560, h: 76, size: 34, weight: 700, color: '#a31616', label: 'Exit MR', onPress: ctx.exit },
  ];
  const debugLines = (y0, n) => Array.from({ length: n }, (_, i) =>
    ({ type: 'label', x: 24, y: y0 + i * 30, w: 560, h: 30, size: 21, color: '#9fe0b0', label: () => debug.text()[i] || '' }));
  const toggles = (y, h) => [
    { type: 'button', x: 20, y, w: 275, h, size: 24, label: () => `Knee: ${ctx.kneeOn() ? 'on' : 'off'}`, active: ctx.kneeOn, onPress: ctx.toggleKnee },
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
    { type: 'label', x: 24, y: 874, w: 560, h: 28, size: 20, color: '#9fe0b0', label: () => `${debug.text()[0]} · ${calibSummary()}` },
  ];

  // ---------- Smoothing tab ----------
  const smoothItems = [
    { type: 'button', x: 20, y: 96, w: 560, h: 70, size: 30, weight: 700,
      label: () => `Smoothing: ${S.settings.filter.on ? 'ON' : 'OFF'}`, active: () => S.settings.filter.on,
      onPress: () => { S.settings.filter.on = !S.settings.filter.on; S.changed(); } },
  ];
  FILTER_PARAMS.forEach((p, i) => {
    const y = 236 + i * 96, f = () => S.settings.filter;
    smoothItems.push(
      { type: 'button', x: 20, y, w: 64, h: 46, label: '−', onPress: () => setFilterParam(p, p.get(f()) - p.step) },
      { type: 'slider', x: 100, y, w: 400, h: 46, label: () => `${p.label}  ${fmtParam(p, f())}`,
        value: () => (p.get(f()) - p.min) / (p.max - p.min), onChange: v => setFilterParam(p, p.min + v * (p.max - p.min)) },
      { type: 'button', x: 516, y, w: 64, h: 46, label: '+', onPress: () => setFilterParam(p, p.get(f()) + p.step) },
    );
  });
  smoothItems.push(
    { type: 'label', x: 24, y: 410, w: 552, h: 120, size: 24, wrap: true, color: '#b8c8d0',
      label: 'Lower "Steady" = smoother, but more lag. Higher "Speed response" = less lag when you move fast. Check with the wander test.' },
    ...toggles(540, 60),
    ...debugLines(622, 10),
  );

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
    ...debugLines(690, 8),
  );

  const pages = { cal: [...calItems, ...common()], smooth: [...smoothItems, ...common()], rod: [...rodItems, ...common()] };
  const panel = new Panel({ width: W / PX_PER_M, height: H / PX_PER_M, pxPerM: PX_PER_M, items: pages.cal });
  function setTab(name) { tab = name; panel.setItems(pages[name]); }
  return { panel, setTab, tab: () => tab };
}

// REALISM PLAN Phase 6: hold 72 fps on the Quest 3.
// - Asks the headset for 72 Hz (the Quest Browser may run 90 Hz, which leaves less time per frame).
// - Measures frames per second (last 2 s), the worst frame, the CPU time of the scope picture and of the headset view,
//   and (where the browser allows it) the GPU time of the scope picture.
// - Auto speed: when the frame rate stays below 92 % of the target, the scope picture gets cheaper, one step at a time:
//     0 = as set (Picture px, 4× smoothing)   1 = picture at most 768 px   2 = 512 px
//     3 = 512 px, 2× smoothing                4 = + scope picture drawn every 2nd frame (36 per second)
//   When it has run at full speed for 10 s it tries one step better again (not within 30 s of a step down from there;
//   the wait doubles each time the same step proves too slow, so it does not flip back and forth).
//   The step is saved (settings.perf.level), so the next MR session starts where it settled.
import { settings, save } from './settings.js';

export const LEVELS = [
  { res: Infinity, samples: 4, every: 1, text: 'full' },
  { res: 768, samples: 4, every: 1, text: '≤768 px' },
  { res: 512, samples: 4, every: 1, text: '512 px' },
  { res: 512, samples: 2, every: 1, text: '512 px, 2× AA' },
  { res: 512, samples: 2, every: 2, text: '512 px, half rate' },
];
const WIN_S = 2;              // fps window
const DOWN = 0.92, UP = 0.98; // step down below 92 % of the target, up after UP_S above 98 %
const UP_S = 10, BAN_S = 30, SETTLE_S = 3;

export class Speed {
  constructor(renderer) {
    this.renderer = renderer;
    this.frames = [];           // [time ms, duration ms] of recent frames
    this.fps = 0; this.worstMS = 0;
    this.cpu = { scope: 0, eyes: 0, tour: 0, contact: 0, box: 0, disease: 0 };   // smoothed CPU ms per frame (box = box mode contact stop, disease = torn pieces)
    this.gpuMS = null;          // GPU time of the scope picture (null = not available)
    this.tris = 0;              // triangles in the scope picture
    this.goodS = 0; this.changedT = 0; this.ban = {};   // ban[step] = { t: when it was too slow, s: wait (s) }
    this.session = null;
    this.level = Math.min(LEVELS.length - 1, Math.max(0, settings.perf.level | 0));
    const gl = renderer.getContext();
    this.gl = gl;
    this.timer = gl.getExtension && gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.q = null; this.qOpen = false;
  }

  /** The cheaper-picture limits now. */
  caps() { return LEVELS[settings.perf.auto ? this.level : 0]; }
  /** Target frame rate (the headset's, else settings.perf.hz). */
  hz() { return (this.session && this.session.frameRate) || settings.perf.hz; }

  /** New MR session: ask for 72 Hz, restart the measurement. */
  sessionStart(session) {
    this.session = session;
    const want = settings.perf.hz, list = session && session.supportedFrameRates;
    if (list && session.updateTargetFrameRate && Array.from(list).includes(want)) session.updateTargetFrameRate(want).catch(() => {});
    this.reset();
  }
  sessionEnd() { this.session = null; this.reset(); }
  reset() { this.frames.length = 0; this.goodS = 0; this.changedT = performance.now(); this.lastT = 0; }

  /** Call once per frame with the animation time (ms). */
  frame(time) {
    if (this.lastT) {
      const d = time - this.lastT;
      if (d > 0 && d < 500) this.frames.push([time, d]);    // ignore pauses (headset off, page hidden)
    }
    this.lastT = time;
    while (this.frames.length && this.frames[0][0] < time - WIN_S * 1000) this.frames.shift();
    const n = this.frames.length;
    if (n < 2) return;
    const span = this.frames.reduce((s, f) => s + f[1], 0);
    this.fps = 1000 * n / span;
    this.worstMS = Math.max(...this.frames.map(f => f[1]));
    this.pollGPU();
    if (this.session && settings.perf.auto) this.judge(time, this.frames[n - 1][1] / 1000);
  }

  /** Auto speed: step down when too slow, try a better step after a long good run. */
  judge(time, dt) {
    if (time - this.changedT < SETTLE_S * 1000 || this.frames.length < 4) return;
    const target = this.hz();
    if (this.fps < DOWN * target && this.level < LEVELS.length - 1) {
      const b = this.ban[this.level];              // this step was too slow: do not come back for a while (longer each time)
      this.ban[this.level] = { t: time, s: b ? Math.min(b.s * 2, 600) : BAN_S };
      this.setLevel(this.level + 1, time);
    } else if (this.fps >= UP * target) {
      this.goodS += dt;
      const up = this.level - 1;
      const b = this.ban[up];
      if (up >= 0 && this.goodS > UP_S && !(b && time - b.t < b.s * 1000)) this.setLevel(up, time);
    } else this.goodS = 0;
  }

  setLevel(k, time = performance.now()) {
    this.level = k; this.goodS = 0; this.changedT = time;
    this.frames.length = 0;
    settings.perf.level = k;
    save();                                        // saved quietly (no settings-changed storm)
    if (this.onLevel) this.onLevel();
  }

  /** Smoothed CPU time of a part of the frame. */
  addCPU(key, ms) { this.cpu[key] += (ms - this.cpu[key]) * 0.1; }

  // GPU time of the scope picture (EXT_disjoint_timer_query_webgl2; one query at a time)
  beginGPU() {
    if (!this.timer || this.q) return;
    try { this.q = this.gl.createQuery(); this.gl.beginQuery(this.timer.TIME_ELAPSED_EXT, this.q); this.qOpen = true; } catch (e) { this.timer = null; }
  }
  endGPU() { if (this.qOpen) { this.gl.endQuery(this.timer.TIME_ELAPSED_EXT); this.qOpen = false; } }
  pollGPU() {
    const gl = this.gl, q = this.q;
    if (!q || this.qOpen || !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return;
    if (!gl.getParameter(this.timer.GPU_DISJOINT_EXT)) {
      const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      this.gpuMS = this.gpuMS === null ? ms : this.gpuMS + (ms - this.gpuMS) * 0.1;
    }
    gl.deleteQuery(q); this.q = null;
  }

  /** One line for the debug box / panel. */
  text() {
    const c = this.caps(), f = x => x.toFixed(1);
    return `Speed ${Math.round(this.fps)}/${Math.round(this.hz())} fps · worst ${Math.round(this.worstMS)} ms · CPU scope ${f(this.cpu.scope)} + view ${f(this.cpu.eyes)} + contact ${f(this.cpu.contact)}${this.cpu.box > 0.05 ? ` + box ${f(this.cpu.box)}` : ''}${this.cpu.disease > 0.05 ? ` + tear ${f(this.cpu.disease)}` : ''} ms` +
      `${this.gpuMS !== null ? ` · GPU scope ${f(this.gpuMS)} ms` : ''} · ${Math.round(this.tris / 1000)}k tri · ${settings.perf.auto ? `auto step ${this.level} (${c.text})` : 'auto off'}`;
  }
}

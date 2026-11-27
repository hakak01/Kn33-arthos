// On-screen debug text: FPS, controller positions, rod tip, model info.
// Shown in a box on the web page and as lines on the headset panel.

export class Debug {
  constructor(el) {
    this.el = el;          // HTML box on the page
    this.lines = new Map(); // name -> text, shown in insertion order
    this.frames = 0;
    this.t = 0;
    this.fps = 0;
  }

  /** Set one line of text, e.g. set('rctrl', 'R ctrl ...'). */
  set(name, text) { this.lines.set(name, text); }

  /** All lines, FPS first. */
  text() { return [`FPS ${this.fps.toFixed(0)}`, ...this.lines.values()]; }

  /** Count one frame. Returns true about 4 times a second, when the lines should be refreshed. */
  tick(dt) {
    this.frames++;
    this.t += dt;
    if (this.t < 0.25) return false;
    this.fps = this.frames / this.t;
    this.frames = 0;
    this.t = 0;
    return true;
  }

  /** Write the lines into the HTML box. */
  show() { if (this.el) this.el.textContent = this.text().join('\n'); }
}

/** Format a position (metres) as whole mm: "x 12 y 1045 z -310 mm". */
export function mm(v) {
  return `x ${Math.round(v.x * 1000)}  y ${Math.round(v.y * 1000)}  z ${Math.round(v.z * 1000)} mm`;
}

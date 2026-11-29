// Probe phase 3: tracking-loss guard for one controller (plain JS, no three.js: tested in Node).
// Each frame it gets the RAW controller pose and says if it can be trusted:
//   'ok'      = tracked; the instrument follows the (smoothed) controller.
//   'lost'    = this frame is bad; the instrument is FROZEN where it was last seen, with a warning.
//   'recover' = good again, but must stay good for recoverS before the instrument moves again (no flicker).
// A frame is bad when:
//   'not seen'        no pose at all (controller out of view / asleep);
//   'guessed'         the browser says the position is only estimated (XRPose.emulatedPosition). Only used once this
//                     controller has reported a REAL (not guessed) position: a browser or emulator that marks every pose
//                     as guessed (IWER does) must not freeze the instruments for ever;
//   'jump'            the tip moved more than jumpMM in one frame AND faster than jumpMS (a tracking glitch, not a hand);
//   'frozen position' the grip point has not moved at all (< stillMM = 0.2 mm) for stillS while the controller turned > stillDeg
//                     (only the gyro still works: a real hand cannot turn the controller without moving it).

export const GUARD = { recoverS: 0.4, jumpMM: 25, jumpMS: 3, stillMM: 0.2, stillS: 0.3, stillDeg: 3 };

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Angle between two unit quaternions [x, y, z, w] (degrees). */
export const quatDeg = (a, b) => {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, d)) * 180 / Math.PI;
};

export class TrackGuard {
  constructor(limits = GUARD) { this.L = { ...GUARD, ...limits }; this.count = 0; this.lostS = 0; this.reset(); }

  /** Forget the history (new controller, hand swap, new MR session). Counts stay. */
  reset() {
    this.state = 'ok'; this.reason = ''; this.since = 0;
    this.prev = null;    // last frame { t, tip }
    this.win = [];       // last stillS of { t, grip, q } (frozen-position test)
    this.seen = false;   // had at least one good pose
    this.real = false;   // the browser has reported a not-guessed position for this controller (emulatedPosition false)
  }

  ok() { return this.state === 'ok' && this.seen; }

  /**
   * @param f { t (s), have (pose?), emulated (bool), grip [x,y,z] m, q [x,y,z,w], tip [x,y,z] m (room) }
   * @returns { state, change: 'lost' | 'back' | '', reason }
   */
  step(f) {
    const L = this.L, was = this.state;
    let bad = '';
    if (f.have && !f.emulated) this.real = true;
    if (!f.have) bad = 'not seen';
    else if (f.emulated && this.real) bad = 'guessed';
    else {
      if (this.prev) {
        const dt = Math.max(f.t - this.prev.t, 1 / 120), d = dist(f.tip, this.prev.tip);
        if (d * 1000 > L.jumpMM && d / dt > L.jumpMS) bad = 'jump';
      }
      this.win.push({ t: f.t, grip: f.grip, q: f.q });
      while (this.win.length > 2 && f.t - this.win[1].t >= L.stillS) this.win.shift();   // keep just over stillS
      const w0 = this.win[0];
      if (!bad && f.t - w0.t >= L.stillS && quatDeg(w0.q, f.q) > L.stillDeg &&
          this.win.every(s => dist(s.grip, w0.grip) * 1000 < L.stillMM)) bad = 'frozen position';
    }
    this.prev = f.have ? { t: f.t, tip: f.tip } : null;
    if (!f.have) this.win = [];
    if (bad) {
      if (this.state === 'ok' && this.seen) { this.count++; this.lostAt = f.t; }
      if (this.state !== 'lost' || this.reason === 'not seen') this.reason = bad;
      this.state = this.seen ? 'lost' : 'ok';   // never seen yet: nothing to freeze, just wait (mount stays hidden)
      if (!this.seen) this.reason = bad;
    } else if (!this.seen) { this.seen = true; this.state = 'ok'; this.reason = ''; }
    else if (this.state === 'lost') { this.state = 'recover'; this.since = f.t; }
    else if (this.state === 'recover' && f.t - this.since >= L.recoverS) {
      this.state = 'ok'; this.reason = ''; this.lostS += f.t - this.lostAt;
    }
    const change = was === 'ok' && this.state === 'lost' ? 'lost' : was !== 'ok' && this.state === 'ok' && this.seen && this.count ? 'back' : '';
    return { state: this.state, change, reason: this.reason };
  }
}

/** Short text for the user, e.g. 'not seen', 'jumped'. */
export function reasonText(r) {
  return { 'not seen': 'controller not seen', guessed: 'position only guessed', jump: 'jumped', 'frozen position': 'position frozen' }[r] || r;
}

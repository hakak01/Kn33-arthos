// Probe phase 3: how an instrument (scope rod or probe hook) follows its controller.
//  - One Euro filter (js/oneeuro.js) on the grip pose: less shake when still, little lag when moving.
//  - Tracking guard (js/trackguard.js): when the controller pose cannot be trusted, the instrument is FROZEN where it was
//    last seen (drawn red), the controller buzzes once, and the warnings show (monitor + panel). After the pose is good
//    again for 0.4 s the instrument jumps to it (no slide through the knee).
// Calibration, registration and the checks use the RAW grip, but only while the guard says 'ok' (trusted()).
import * as THREE from 'three';
import { PoseFilter } from './oneeuro.js';
import { TrackGuard, reasonText } from './trackguard.js';

const HIDE_AFTER_S = 5;   // not seen at all for this long (controller put down): hide the frozen instrument

export class InstrumentTrack {
  /** @param name 'Scope' | 'Probe' (for messages), mount = THREE.Group that carries the instrument model */
  constructor(name, mount) {
    this.name = name; this.mount = mount;
    this.filter = new PoseFilter();
    this.guard = new TrackGuard();
    this.src = null;          // controller state it follows (changes on hand swap / reconnect)
    this.frozen = false;      // the instrument is held still because tracking is lost
    this.change = '';         // 'lost' | 'back' | '' this frame
    this._tip = new THREE.Vector3();
  }

  reset() { this.guard.reset(); this.filter.reset(); this.frozen = false; }

  /** The raw grip, if it can be trusted this frame (else null). */
  trusted(guardOn) {
    const g = this.src && this.src.grip;
    return g && g.visible && (!guardOn || this.guard.ok()) ? g : null;
  }

  /**
   * Call every frame in MR.
   * @param s        xr controller state (xr.right / xr.left) or null
   * @param o        { emulated (bool), tipLocal (Vector3, grip frame), filter { on, minCutoffHz, beta }, guard (bool),
   *                   show (bool: instrument switched on), dt, t (s) }
   */
  update(s, o) {
    if (s !== this.src) { this.src = s; this.reset(); }
    const g = s && s.grip, have = !!(g && g.visible), m = this.mount;
    this.change = '';
    if (!o.guard) {                                    // guard off: as before (hidden when not tracked)
      this.guard.reset(); this.frozen = false;
      if (have) this.guard.seen = true;
    } else {
      const tip = have ? this._tip.copy(o.tipLocal).applyQuaternion(g.quaternion).add(g.position) : null;
      const r = this.guard.step({ t: o.t, have, emulated: !!o.emulated, grip: have ? g.position.toArray() : null,
        q: have ? g.quaternion.toArray() : null, tip: tip ? tip.toArray() : null });
      this.change = r.change;
      this.frozen = this.guard.seen && r.state !== 'ok';
    }
    if (this.frozen) {                                 // hold still where it was last seen
      this.filter.reset();                             // so it jumps (does not slide) when tracking comes back
      m.visible = o.show && !(this.guard.reason === 'not seen' && o.t - this.guard.lostAt > HIDE_AFTER_S);
      return;
    }
    m.visible = !!(o.show && have);
    if (!m.visible) { this.filter.reset(); return; }
    const f = o.filter;
    if (f.on) {
      this.filter.update(g.position, g.quaternion, o.dt, f.minCutoffHz, f.beta, Math.max(0.05, o.tipLocal.length()));
      m.position.copy(this.filter.position); m.quaternion.copy(this.filter.quaternion);
    } else {
      this.filter.reset();
      m.position.copy(g.position); m.quaternion.copy(g.quaternion);
    }
  }

  /** '' when fine, else e.g. 'Probe tracking lost: jumped'. */
  warning() { return this.frozen ? `${this.name} tracking lost: ${reasonText(this.guard.reason)}` : ''; }

  /** Short state for the debug line: 'ok', 'LOST (jumped)', 'coming back'. */
  stateText() {
    if (!this.guard.seen) return 'not seen';
    if (!this.frozen) return 'ok';
    return this.guard.state === 'recover' ? 'coming back' : `LOST (${reasonText(this.guard.reason)})`;
  }
}

// One Euro filter for the right controller pose (Casiez, Roussel, Vogel, CHI 2012).
// Slow hand -> strong smoothing (no jitter). Fast hand -> light smoothing (no lag).
// cutoff (Hz) = minCutoffHz + beta × speed. Speed = the faster of the grip speed and
// (turning speed × rod length), both in m/s, so position and rotation lag by the same amount.
import * as THREE from 'three';

const D_CUTOFF_HZ = 1; // smoothing of the speed estimate itself
const alpha = (cutoffHz, dt) => { const r = 2 * Math.PI * cutoffHz * dt; return r / (r + 1); };

export class PoseFilter {
  constructor() {
    this.position = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.lastRawPos = new THREE.Vector3();
    this.lastRawQuat = new THREE.Quaternion();
    this.speed = 0;      // smoothed speed (m/s)
    this.ready = false;
  }

  /** Forget the history (e.g. when tracking was lost). */
  reset() { this.ready = false; }

  /**
   * @param pos, quat  raw grip pose this frame
   * @param dt         seconds since the last frame
   * @param minCutoffHz, beta  filter settings
   * @param leverM     rod tip distance from the grip (m), turns rotation speed into tip speed
   */
  update(pos, quat, dt, minCutoffHz, beta, leverM) {
    if (!this.ready || !(dt > 0)) {
      this.position.copy(pos); this.quaternion.copy(quat);
      this.lastRawPos.copy(pos); this.lastRawQuat.copy(quat);
      this.speed = 0; this.ready = true;
      return this;
    }
    const lin = pos.distanceTo(this.lastRawPos) / dt;
    const ang = this.lastRawQuat.angleTo(quat) / dt * leverM;
    this.speed += alpha(D_CUTOFF_HZ, dt) * (Math.max(lin, ang) - this.speed);
    const a = alpha(minCutoffHz + beta * this.speed, dt);
    this.position.lerp(pos, a);
    this.quaternion.slerp(quat, a);
    this.lastRawPos.copy(pos); this.lastRawQuat.copy(quat);
    return this;
  }
}

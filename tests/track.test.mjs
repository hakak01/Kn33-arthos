// Node test: probe phase 3 tracking guard (js/trackguard.js). Run: node tests/track.test.mjs
import { TrackGuard, GUARD, quatDeg } from '../js/trackguard.js';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

// a hand moving slowly with 0.2 mm noise, 72 frames a second; tip 150 mm in front of the grip
let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const n = () => (rnd() - 0.5) * 0.0004;
const qz = deg => { const a = deg * Math.PI / 360; return [0, 0, Math.sin(a), Math.cos(a)]; };
const DT = 1 / 72;
function run(g, frames, fn) {   // fn(i, t) -> frame; returns the list of results
  const out = [];
  for (let i = 0; i < frames; i++) { const t = g._t = (g._t || 0) + DT; out.push(g.step({ t, ...fn(i, t) })); }
  return out;
}
const good = (x = 0, deg = 0) => ({ have: true, emulated: false, grip: [x + n(), 1 + n(), n()], q: qz(deg), tip: [x + n(), 1 + n(), -0.15 + n()] });

ok(Math.abs(quatDeg(qz(0), qz(30)) - 30) < 1e-9, 'quatDeg: 30°');

// 1. normal slow hand: always ok, never lost
let g = new TrackGuard();
let r = run(g, 300, i => good(i * 0.0002, Math.sin(i / 20) * 10));   // 14 mm/s, turning ±10°
ok(r.every(x => x.state === 'ok') && g.count === 0 && g.ok(), 'slow hand with 0.2 mm noise: ok all the time');

// 2. fast but real hand (1.5 m/s = 21 mm a frame): not a jump
g = new TrackGuard();
r = run(g, 100, i => good(i * 0.021));
ok(r.every(x => x.state === 'ok'), 'fast real hand (1.5 m/s): not called a glitch');

// 3. not seen -> lost (frozen), back -> 'recover' for 0.4 s -> ok
g = new TrackGuard();
run(g, 50, () => good());
r = run(g, 30, () => ({ have: false }));
ok(r[0].state === 'lost' && r[0].change === 'lost' && r[0].reason === 'not seen' && g.count === 1, 'controller not seen: lost, change "lost" once');
ok(r.slice(1).every(x => x.state === 'lost' && x.change === ''), 'stays lost while not seen (no repeated "lost")');
r = run(g, 40, () => good());
const back = r.findIndex(x => x.state === 'ok');
ok(r[0].state === 'recover' && back > 0 && Math.abs(back * DT - GUARD.recoverS) < 2 * DT && r[back].change === 'back',
  `back after ${(back * DT).toFixed(2)} s of good tracking (recoverS ${GUARD.recoverS} s), change "back"`);
ok(g.lostS > 0.4 && g.lostS < 0.9, `lost time counted ${g.lostS.toFixed(2)} s`);

// 4. emulated position (browser says the position is guessed)
g = new TrackGuard();
run(g, 20, () => good());
r = run(g, 5, () => ({ ...good(), emulated: true }));
ok(r.every(x => x.state === 'lost') && r[0].reason === 'guessed', 'emulatedPosition: lost ("guessed")');

// 4b. a browser that marks EVERY pose as guessed (never a real one): the flag is ignored
g = new TrackGuard();
r = run(g, 30, () => ({ ...good(), emulated: true }));
ok(r.every(x => x.state === 'ok') && g.ok(), 'every pose "guessed" from the start (emulator): ignored, ok');

// 5. glitch jump: 60 mm in one frame, then back
g = new TrackGuard();
run(g, 20, () => good());
r = run(g, 3, i => good(i === 0 ? 0.06 : 0));
ok(r[0].state === 'lost' && r[0].reason === 'jump', '60 mm in one frame (4 m/s): lost ("jump")');
ok(r[1].state === 'lost', 'the jump back is also a jump: still lost');
r = run(g, 40, () => good());
ok(r[r.length - 1].state === 'ok', 'steady again: ok after recoverS');

// 6. a slow frame is not a jump: 30 mm after 0.1 s = 0.3 m/s
g = new TrackGuard();
run(g, 20, () => good());
g._t += 0.1;
r = run(g, 1, () => good(0.03));
ok(r[0].state === 'ok', 'one slow frame (0.1 s) with 30 mm: not a jump');

// 7. frozen position while the gyro still turns it (IMU only)
g = new TrackGuard();
run(g, 20, () => good());
const still = [0.01, 1, 0];
r = run(g, 40, i => ({ have: true, emulated: false, grip: still, q: qz(i * 0.5), tip: [0.01, 1, -0.15] }));   // 36°/s
const fr = r.findIndex(x => x.state === 'lost');
ok(fr > 0 && fr * DT >= GUARD.stillS - DT && r[fr].reason === 'frozen position', `position frozen while turning: lost after ${(fr * DT).toFixed(2)} s`);
// held still and NOT turning (on a table): fine
g = new TrackGuard();
r = run(g, 60, () => ({ have: true, emulated: false, grip: still, q: qz(0), tip: [0.01, 1, -0.15] }));
ok(r.every(x => x.state === 'ok'), 'perfectly still and not turning: ok (no false alarm)');

// 8. never seen: nothing to freeze, ok() false
g = new TrackGuard();
r = run(g, 5, () => ({ have: false }));
ok(!g.ok() && !g.seen && g.count === 0 && r.every(x => x.change === ''), 'never seen: not trusted, nothing counted');

// 9. a bad frame while coming back: lost again, timer restarts
g = new TrackGuard();
run(g, 10, () => good());
run(g, 5, () => ({ have: false }));
run(g, 10, () => good());
r = run(g, 1, () => ({ have: false }));
ok(r[0].state === 'lost' && r[0].change === '' && g.count === 1, 'lost again while coming back: same loss (counted once)');
r = run(g, 20, () => good());
ok(r[r.length - 1].state === 'recover', 'recover timer started again');

console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);

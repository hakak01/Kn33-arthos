// Browser test (IWER Quest 3 emulator), probe phase 3: One Euro smoothing of the probe + tracking-loss freeze.
//   node tests/track.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Probe smoothing (less shake, off = raw), glitch jump / position guessed (emulatedPosition) / frozen position ->
// instrument frozen + red + buzz + monitor warning, raw data refused while lost, back after 0.4 s; scope the same;
// guard OFF; Smooth tab (sliders for SCOPE / PROBE, guard button, state line); reload. Writes track-*.png into <dir>.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const S = process.argv[2], PAGE = process.argv[3];
const IWER = fs.readFileSync(path.join(S, 'pkgs/iwer-2.8.0/package/build/iwer.min.js'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  await ctx.route('https://cdn.jsdelivr.net/npm/**', r => {
    const m = new URL(r.request().url()).pathname.match(/^\/npm\/([^@]+)@([^/]+)\/(.*)$/);
    const dir = m && path.join(S, 'pkgs', `${m[1]}-${m[2]}`, 'package');
    if (!dir || !fs.existsSync(dir)) return r.continue();
    r.fulfill({ path: path.join(dir, m[3]), contentType: 'application/javascript' });
  });
  // IWER + a hook on getPose: IWER marks EVERY pose as guessed (emulatedPosition true); here poses are real (false)
  // unless their space is in window.__emu = "position guessed", like a Quest losing the controller
  await ctx.addInitScript(IWER + `;window.__dev = new IWER.XRDevice(IWER.metaQuest3); __dev.installRuntime({ forceInstall: true });
    window.__emu = new Set();
    const F = window.XRFrame && window.XRFrame.prototype, orig = F && F.getPose;
    if (orig) F.getPose = function (space, base) {
      const p = orig.call(this, space, base);
      if (!p) return p;
      return { transform: p.transform, emulatedPosition: window.__emu.has(space), linearVelocity: p.linearVelocity, angularVelocity: p.angularVelocity };
    };`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text()); });
  const shot = async name => { await page.evaluate(() => __app.panel.draw());
    fs.writeFileSync(path.join(S, name), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64')); };

  await page.goto(PAGE);
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  const def = await page.evaluate(() => ({ pf: { ...__app.settings.probeFilter }, tr: { ...__app.settings.track } }));
  ok(def.pf.on && def.pf.minCutoffHz === 1.5 && def.pf.beta === 20 && def.tr.guard === true,
    'defaults: probe smoothing ON (1.5 Hz, beta 20), tracking guard ON');
  await page.evaluate(() => {
    const s = __app.settings;
    s.scope.on = false; s.perf.auto = false; s.filter.on = false;
    Object.assign(s.calib, { use: true, hasTip: true, tipM: [0.03, -0.06, -0.14], hasAxis: true, axis: [-0.0435, -0.3478, -0.9365], tipRmsMM: 1 });
    Object.assign(s.probe, { on: true, hasTip: true, tipM: [-0.02, -0.05, -0.15], tipRmsMM: 0.6, hasAxis: true, axis: [-0.13, -0.32, -0.94], lenM: 0.15 });
    __app.S.changed();
  });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right && __app.xr.left, null, { timeout: 20000 });
  ok(true, 'entered MR');

  // driver: each hand at a base pose + noise (mm) + optional glitch offset; 'spin' = turn about the grip, position exactly still
  await page.evaluate(() => {
    const T = __app.THREE;
    let seed = 9; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const g = s => (rnd() - 0.5) * 2 * s / 1000;
    window.__hand = { left: { p: [-0.2, 0.9, -0.5], noise: 1, off: [0, 0, 0], spin: 0 }, right: { p: [0.3, 0.9, -0.5], noise: 0.2, off: [0, 0, 0], spin: 0 } };
    window.__pulses = [];
    const op = __app.xr.pulse.bind(__app.xr);
    __app.xr.pulse = (hand, k, ms) => { window.__pulses.push({ hand, k, ms, t: performance.now() }); op(hand, k, ms); };
    const t0 = performance.now(), V = (...a) => new T.Vector3(...a);
    window.__gripOff = null;   // grip in the controller frame (IWER's grip is offset from the set controller pose)
    const loop = () => {
      for (const h of ['left', 'right']) {
        const a = window.__hand[h], c = __dev.controllers[h];
        const q = new T.Quaternion().setFromAxisAngle(V(0, 1, 0), a.spin * (performance.now() - (a.s0 || t0)) / 1000 * Math.PI / 180);
        if (a.spin && a.gripAt) {   // turn about the GRIP point, which stays exactly still (gyro only, position frozen)
          const C = new T.Matrix4().compose(a.gripAt, q.clone().multiply(a.gripQ), V(1, 1, 1)).multiply(a.gripInv), pos = V(), qq = new T.Quaternion();
          C.decompose(pos, qq, V());
          c.position.copy(pos); c.quaternion.set(qq.x, qq.y, qq.z, qq.w);
          continue;
        }
        c.position.set(a.p[0] + a.off[0] + g(a.noise), a.p[1] + a.off[1] + g(a.noise), a.p[2] + a.off[2] + g(a.noise));
        c.quaternion.set(q.x, q.y, q.z, q.w);
      }
      requestAnimationFrame(loop);
    };
    loop();
  });
  const hand = (h, o) => page.evaluate(([h, o]) => Object.assign(window.__hand[h], o), [h, o]);
  // drawn probe tip vs raw tip (raw grip ∘ calibrated tip), mm, sampled every frame for ms
  const sampleTips = ms => page.evaluate(ms => new Promise(res => {
    const T = __app.THREE, out = [], t0 = performance.now();
    const f = () => {
      const g = __app.xr.left.grip, raw = __app.probe.tipLocal(new T.Vector3()).applyQuaternion(g.quaternion).add(g.position);
      out.push({ d: __app.probe.tipWorld(new T.Vector3()).toArray(), r: raw.toArray() });
      if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(out);
    };
    f();
  }), ms);
  const spread = (a, k) => { const c = [0, 1, 2].map(i => a.reduce((s, x) => s + x[k][i], 0) / a.length);
    return Math.sqrt(a.reduce((s, x) => s + x[k].reduce((t, v, i) => t + (v - c[i]) ** 2, 0), 0) / a.length) * 1000; };
  const st = () => page.evaluate(() => ({ probe: { frozen: __app.probeTrack.frozen, state: __app.probeTrack.guard.state, reason: __app.probeTrack.guard.reason,
      count: __app.probeTrack.guard.count, red: __app.probe.grey.color.getHex() === 0xff4040, visible: __app.probeMount.visible },
    scope: { frozen: __app.rodTrack.frozen, reason: __app.rodTrack.guard.reason, red: __app.rod.shaft.material.color.getHex() === 0xff4040,
      lost: __app.scope.rodLost, text: __app.scope.lostText }, warn: __app.scope.warn.join(' ') }));
  await sleep(1500);

  // ---------- 1. probe smoothing ----------
  let s = await sampleTips(3000);
  const raw1 = spread(s, 'r'), drawn1 = spread(s, 'd');
  ok(drawn1 < raw1 * 0.8, `smoothing ON: drawn probe tip shakes ${drawn1.toFixed(2)} mm vs raw ${raw1.toFixed(2)} mm (${s.length} frames)`);
  await page.evaluate(() => { __app.settings.probeFilter.on = false; __app.S.changed(); });
  await sleep(300);
  s = await sampleTips(1500);
  const off = Math.max(...s.slice(2).map(x => Math.hypot(...x.d.map((v, i) => v - x.r[i])))) * 1000;
  ok(off < 0.01, `smoothing OFF: drawn tip = raw tip (max ${off.toFixed(4)} mm)`);
  await page.evaluate(() => { __app.settings.probeFilter.on = true; __app.S.changed(); });
  await hand('left', { noise: 0.2 });
  await sleep(800);
  ok(!(await st()).probe.frozen && (await st()).probe.state === 'ok', 'normal tracking: probe not frozen');

  // ---------- 2. glitch jump: 0.5 m for 250 ms ----------
  const before = await page.evaluate(() => __app.probe.tipWorld(new __app.THREE.Vector3()).toArray());
  const count0 = await page.evaluate(() => __app.probeTrack.guard.count);   // the test's first move to the start pose was a jump too
  await page.evaluate(() => { window.__pulses = []; });
  await page.evaluate(() => __app.menu.setTab('smooth'));
  await page.evaluate(() => { window.__hand.left.off = [0.5, 0, 0]; setTimeout(() => { window.__hand.left.off = [0, 0, 0]; }, 200); });   // a 0.2 s glitch
  await page.waitForFunction(() => __app.probeTrack.frozen, null, { timeout: 3000 }).catch(() => {});
  const line = await page.evaluate(() => __app.panel.items.map(i => (typeof i.label === 'function' ? i.label() : i.label)).join('|'));
  await sleep(150);
  await page.evaluate(() => __app.updateScopeInfo());   // the monitor text is normally refreshed a few times a second
  let k = await st();
  const during = await page.evaluate(() => __app.probe.tipWorld(new __app.THREE.Vector3()).toArray());
  const lostRaw = await page.evaluate(() => __app.pcheck.probePose() === null);
  const held = Math.hypot(...during.map((v, i) => v - before[i])) * 1000;
  ok(k.probe.frozen && k.probe.reason === 'jump' && k.probe.red && k.probe.visible, `glitch jump 0.5 m: probe FROZEN (reason ${k.probe.reason}), drawn red`);
  ok(held < 2, `frozen probe stays where it was (${held.toFixed(2)} mm), not at the glitch 500 mm away`);
  ok(/PROBE TRACKING LOST/.test(k.warn), `OR monitor warning: "${k.warn}"`);
  const pl = await page.evaluate(() => window.__pulses);
  ok(pl.some(p => p.hand === 'left' && p.k >= 0.8), 'probe hand buzzed once (lost)');
  ok(lostRaw, 'raw probe pose refused while lost (landmark check, calibration get nothing)');
  ok(/Probe (LOST \(jumped\)|coming back)/.test(line), 'Smooth tab state line shows the probe LOST / coming back' + (/Probe (LOST|coming back)/.test(line) ? '' : ': ' + line.slice(0, 300)));
  k = await st();
  ok(k.probe.frozen || k.probe.count === count0 + 1, 'jump back: frozen until 0.4 s of good tracking');
  await shot('track-lost.png');
  await page.waitForFunction(() => !__app.probeTrack.frozen, null, { timeout: 4000 }).catch(() => {});
  k = await st();
  ok(!k.probe.frozen && !k.probe.red && k.probe.count === count0 + 1, `tracking back: probe follows again, grey; the glitch (away + back) counted once (${k.probe.count - count0})`);
  ok(await page.evaluate(() => window.__pulses.some(p => p.hand === 'left' && p.k < 0.5)), 'light buzz when it follows again');
  ok(await page.evaluate(() => __app.pcheck.probePose() !== null), 'raw probe pose accepted again');

  // ---------- 3. position guessed (emulatedPosition) ----------
  await page.evaluate(() => window.__emu.add(__app.xr.left.source.gripSpace));
  await page.waitForFunction(() => __app.probeTrack.frozen, null, { timeout: 3000 }).catch(() => {});
  k = await st();
  ok(k.probe.frozen && k.probe.reason === 'guessed', `emulatedPosition: probe frozen (reason ${k.probe.reason})`);
  await page.evaluate(() => window.__emu.clear());
  await page.waitForFunction(() => !__app.probeTrack.frozen, null, { timeout: 4000 }).catch(() => {});
  ok(!(await st()).probe.frozen, 'position tracked again: probe follows');

  // ---------- 4. frozen position while the gyro turns it ----------
  await page.evaluate(() => {   // grip offset in the controller frame, then turn about the grip point
    const T = __app.THREE, c = __dev.controllers.left, g = __app.xr.left.grip;
    const C = new T.Matrix4().compose(new T.Vector3().copy(c.position), new T.Quaternion().copy(c.quaternion), new T.Vector3(1, 1, 1));
    const G = C.clone().invert().multiply(g.matrix.clone());
    Object.assign(window.__hand.left, { gripInv: G.clone().invert(), gripAt: new T.Vector3().setFromMatrixPosition(g.matrix), gripQ: g.quaternion.clone(), s0: performance.now(), spin: 40, noise: 0 });
  });
  await page.waitForFunction(() => __app.probeTrack.frozen, null, { timeout: 4000 }).catch(() => {});
  k = await st();
  ok(k.probe.frozen && k.probe.reason === 'frozen position', `position exactly still while turning 40°/s: frozen (reason ${k.probe.reason})`);
  await hand('left', { noise: 0.2, spin: 0, gripAt: null });
  await page.waitForFunction(() => !__app.probeTrack.frozen, null, { timeout: 4000 }).catch(() => {});
  ok(!(await st()).probe.frozen, 'moves normally again: probe follows');

  // ---------- 5. the scope the same ----------
  await page.evaluate(() => window.__emu.add(__app.xr.right.source.gripSpace));
  await page.waitForFunction(() => __app.rodTrack.frozen, null, { timeout: 3000 }).catch(() => {});
  await page.evaluate(() => __app.updateScopeInfo());
  k = await st();
  ok(k.scope.frozen && k.scope.red && k.scope.lost && k.scope.text === 'Scope tracking lost', `scope: frozen, red rod, monitor "${k.scope.text}"`);
  ok(await page.evaluate(() => __app.reg.rawTip() === null && __app.tipScan() === null), 'scope raw tip refused while lost (registration, checks, trace, tour)');
  await page.evaluate(() => window.__emu.clear());
  await page.waitForFunction(() => !__app.rodTrack.frozen, null, { timeout: 4000 }).catch(() => {});
  await page.evaluate(() => __app.updateScopeInfo());
  k = await st();
  ok(!k.scope.frozen && !k.scope.red && !k.scope.lost, 'scope follows again');

  // ---------- 5b. IWER as it is (every pose "guessed"): the flag is ignored for a new controller ----------
  await page.evaluate(() => { __app.probeTrack.reset(); window.__emu.add(__app.xr.left.source.gripSpace); });
  await sleep(800);
  ok(!(await st()).probe.frozen && await page.evaluate(() => __app.probeTrack.guard.ok()), 'controller that was never reported "real": guessed flag ignored (not frozen)');
  await page.evaluate(() => window.__emu.clear());
  await sleep(300);

  // ---------- 6. guard OFF ----------
  await page.evaluate(() => { __app.settings.track.guard = false; __app.S.changed(); window.__emu.add(__app.xr.left.source.gripSpace); });
  await sleep(600);
  k = await st();
  ok(!k.probe.frozen && k.probe.visible, 'guard OFF: a guessed position is drawn as it comes (old behaviour)');
  await page.evaluate(() => { window.__emu.clear(); __app.settings.track.guard = true; __app.S.changed(); });

  // ---------- 7. Smooth tab: sliders for SCOPE / PROBE ----------
  const press = label => page.evaluate(l => { const it = __app.panel.items.find(i => i.type === 'button' && (typeof i.label === 'function' ? i.label() : i.label).startsWith(l));
    if (!it) return false; it.onPress(); return true; }, label);
  const sl = () => page.evaluate(() => __app.panel.items.filter(i => i.type === 'slider').map(i => i.label()));
  let labels = await sl();
  ok(/1\.5 Hz/.test(labels[0]) && await press('Sliders for: SCOPE'), `sliders start on the SCOPE (${labels[0]})`);
  await page.evaluate(() => { const it = __app.panel.items.filter(i => i.type === 'button' && i.label === '+')[0]; it.onPress(); it.onPress(); });
  const f2 = await page.evaluate(() => ({ p: __app.settings.probeFilter.minCutoffHz, s: __app.settings.filter.minCutoffHz, instr: __app.settings.track.instr }));
  ok(f2.instr === 'probe' && Math.abs(f2.p - 1.7) < 1e-9 && f2.s === 1.5, `"Sliders for: PROBE": + changes only the probe (probe ${f2.p} Hz, scope ${f2.s} Hz)`);
  await press('Smoothing: ON');
  ok(await page.evaluate(() => !__app.settings.probeFilter.on && !__app.settings.filter.on === true), 'Smoothing button switches the PROBE smoothing');
  await press('Smoothing: OFF');
  await press('Tracking guard: ON');
  ok(await page.evaluate(() => !__app.settings.track.guard), 'Tracking guard button: OFF');
  await press('Tracking guard: OFF');
  await shot('track-smooth.png');

  // ---------- 8. reload keeps the settings ----------
  await sleep(500);
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  const r = await page.evaluate(() => ({ p: __app.settings.probeFilter, t: __app.settings.track }));
  ok(Math.abs(r.p.minCutoffHz - 1.7) < 1e-9 && r.p.on && r.t.guard && r.t.instr === 'probe', 'reload keeps probe smoothing + guard settings');

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

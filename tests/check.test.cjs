// Browser test for step 8: accuracy check (js/check.js, panel tab Check) with the IWER Quest 3 emulator.
// The "real knee" = the scan at a known room pose; the saved registration = that pose. A scripted right controller
// holds the calibrated rod tip on the dots. Checks: Check tab, dot touches vs the saved fit (PASS), the knee moved 4 mm
// (FAIL + drift warning on the panel and the OR monitor), "Register from these dots" (new fit, warning gone, PASS again),
// limit button, pivot check (rod slipped 3 mm in its clamp -> found; Use new tip), page box, results kept after reload.
// Writes check-*.png (panel). Run: serve the repo (python3 -m http.server 8123), then
//   node tests/check.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const S = process.argv[2], PAGE = process.argv[3];
const IWER = fs.readFileSync(path.join(S, 'pkgs/iwer-2.8.0/package/build/iwer.min.js'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  await ctx.route('https://cdn.jsdelivr.net/npm/**', r => {
    const m = new URL(r.request().url()).pathname.match(/^\/npm\/([^@]+)@([^/]+)\/(.*)$/);
    const dir = m && path.join(S, 'pkgs', `${m[1]}-${m[2]}`, 'package');
    if (!dir || !fs.existsSync(dir)) return r.continue();
    r.fulfill({ path: path.join(dir, m[3]), contentType: m[3].endsWith('.wasm') ? 'application/wasm' : 'application/javascript' });
  });
  await ctx.addInitScript(IWER + `;window.__dev = new IWER.XRDevice(IWER.metaQuest3); __dev.installRuntime({ forceInstall: true });`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text().slice(0, 400)); });
  const shot = async name => {
    await page.evaluate(() => __app.panel.draw());
    const png = await page.evaluate(() => __app.panel.canvas.toDataURL('image/png'));
    fs.writeFileSync(path.join(S, `check-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
  };
  const loaded = () => page.waitForFunction(() => document.getElementById('loading').hidden && __app.parts.touch.femur, null, { timeout: 90000 });

  await page.goto(PAGE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { __app.settings.scope.on = false; __app.settings.perf.auto = false; __app.S.changed(); });
  await loaded();

  // ---------- dots on the scan, calibrated rod, saved registration = the true pose ----------
  await page.evaluate(() => {
    const T = __app.THREE, s = __app.settings, g = __app.knee.meshes[0].mesh.geometry;
    g.computeBoundingBox();
    const b = g.boundingBox, at = (fx, fy, fz) => __app.knee.closest([0, 1, 2].map(k => b.min.getComponent(k) + [fx, fy, fz][k] * (b.max.getComponent(k) - b.min.getComponent(k))));
    const F = [[0.5, 0.85, 1], [0.5, 0.65, 1], [0.2, 0.55, 1], [0.8, 0.55, 1], [0.2, 0.3, 1], [0.8, 0.3, 1], [0.5, 0.12, 1]];
    F.forEach((f, i) => { s.landmarks['l' + (i + 1)] = { set: true, p: at(...f) }; });
    Object.assign(s.calib, { use: true, hasTip: true, tipM: [0.03, -0.06, -0.14], hasAxis: true, axis: [-0.0435, -0.3478, -0.9365], tipRmsMM: 1, axisErrDeg: 1 });
    s.filter.on = false;
    const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(0.3, 1, -0.4).normalize(), 2.4);
    window.__truth = new T.Matrix4().compose(new T.Vector3(0.35, 0.8, -0.55), q, new T.Vector3(1, 1, 1));
    const e = window.__truth.elements;
    Object.assign(s.reg, { has: true, R: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], t: [e[12], e[13], e[14]],
      method: 'dots', rmsMM: 0.5, maxMM: 0.8, n: 7, errMM: [0.4, 0.5, 0.6, 0.3, 0.5, 0.7, 0.4], date: 'test', stamp: 1000, anchorId: '' });
    __app.S.changed(); __app.S.save();
    __app.reg.reset();
  });

  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right, null, { timeout: 20000 });
  ok(true, 'entered MR');
  // rod driver: window.__target (room point for the tip, hand fixed) or window.__swing (pivot: grip turns around a room point)
  await page.evaluate(() => { const c = __dev.controllers.right; c.position.set(0.3, 0.9, -0.5); c.quaternion.set(0, 0, 0, 1); });
  await sleep(400);
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    const C0 = new T.Matrix4().compose(V(0.3, 0.9, -0.5), new T.Quaternion(), V(1, 1, 1));
    const Ginv = C0.clone().invert().multiply(__app.xr.right.grip.matrix.clone()).invert();
    const hand = new T.Quaternion().setFromAxisAngle(V(1, 0, 0), -0.9);
    let seed = 3; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
    window.__room = p => V(...p).applyMatrix4(window.__truth);
    window.__target = null; window.__swing = null; window.__noiseMM = 0.15;
    const pos = V(), quat = new T.Quaternion(), scl = V(), t0 = performance.now();
    const loop = () => {
      const c = __dev.controllers.right, n = window.__noiseMM / 1000;
      let grip = null;
      if (window.__swing) {                    // cone swing around the pivot with the REAL tip (may differ from the saved one)
        const a = (performance.now() - t0) / 1000 * 2.2, sw = window.__swing;
        const qq = hand.clone().multiply(new T.Quaternion().setFromAxisAngle(V(Math.cos(a), Math.sin(a), 0), 0.45));
        grip = new T.Matrix4().compose(sw.pivot.clone().sub(sw.tip.clone().applyQuaternion(qq)), qq, V(1, 1, 1));
      } else if (window.__target) {
        const tipC = V(...__app.settings.calib.tipM);
        grip = new T.Matrix4().compose(window.__target.clone().sub(tipC.applyQuaternion(hand)), hand, V(1, 1, 1));
      }
      if (grip) {
        grip.multiply(Ginv).decompose(pos, quat, scl);
        c.position.set(pos.x + g() * n, pos.y + g() * n, pos.z + g() * n);
        c.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      }
      requestAnimationFrame(loop);
    };
    loop();
  });
  const press = async btn => {
    await page.evaluate(b => __dev.controllers.right.updateButtonValue(b, 1), btn);
    await sleep(120);
    await page.evaluate(b => __dev.controllers.right.updateButtonValue(b, 0), btn);
    await sleep(120);
  };
  const atTarget = () => page.waitForFunction(() => { const t = __app.reg.rawTip(); return t && window.__target && t.distanceTo(window.__target) < 0.001; }, null, { timeout: 10000 });
  const touchDot = async (i, e = [0, 0, 0]) => {
    await page.evaluate(([i, e]) => { window.__target = window.__room(__app.settings.landmarks['l' + i].p).add(new __app.THREE.Vector3(...e).multiplyScalar(0.001)); }, [i, e]);
    await atTarget();
    const n0 = await page.evaluate(() => __app.check.touched.size);
    await press('trigger');
    // wait until this touch is recorded (or refused): the emulator may see the press a frame late
    await page.waitForFunction(n0 => __app.check.phase === 'ready' && (__app.check.touched.size > n0 || /moved|not seen/.test(__app.check.msg)), n0, { timeout: 10000 });
  };
  const C = () => page.evaluate(() => ({ step: __app.check.step, cur: __app.check.cur, msg: __app.check.msg, n: __app.check.touched.size,
    view: __app.check.view(), res: __app.check.res, results: __app.settings.check.results, warning: __app.check.warning(),
    scopeWarn: __app.scope.warn, reg: __app.settings.reg }));
  const errs = [[0.4, -0.3, 0.2], [-0.4, 0.3, 0.1], [0.2, 0.5, -0.4], [-0.3, -0.2, 0.5], [0.4, 0.1, -0.3], [-0.2, -0.4, -0.2], [0.3, 0.3, 0.3]];
  const fullCheck = async () => {
    await press('trigger');                                  // start (no touch yet)
    for (let i = 1; i <= 7; i++) await touchDot(i, errs[i - 1]);
    await press('a-button');                                 // result
  };

  // ---------- Check tab ----------
  const tabs = await page.evaluate(() => { __app.menu.setTab('check'); return __app.panel.items.filter(i => i.y === 14).map(i => i.label); });
  ok(tabs.length === 11 && tabs[7] === 'Check', `panel has 11 tabs incl. Check (${tabs.join(', ')})`);
  let r = await C();
  ok(r.step === 'start' && /SAVED registration/.test(r.view.text), 'Check tab opens at the start text');
  await press('trigger');
  r = await C();
  ok(r.step === 'dots' && r.cur === 1 && r.n === 0, 'trigger = start the check (dot 1 next, nothing recorded yet)');
  await page.evaluate(() => __app.check.reset());
  await shot('start');

  // ---------- 1. nothing moved: PASS ----------
  await fullCheck();
  r = await C();
  console.log(`   ${r.view.title} | ${r.view.text} | ${r.view.result.replace(/\n/g, ' | ')}`);
  ok(r.step === 'result' && r.res.pass && r.res.n === 7 && r.res.rmsMM < 1.2, `knee not moved: PASS, RMS ${r.res.rmsMM.toFixed(2)} mm`);
  ok(!r.res.driftWarn && r.warning.length === 0, 'no drift warning');
  ok(r.results.length === 1 && r.results[0].kind === 'dots' && r.results[0].regStamp === 1000 && r.results[0].errMM.every(e => e >= 0), 'result saved with the registration stamp');
  const rows = await page.evaluate(() => [1, 2, 3].map(i => __app.check.row(i).right));
  ok(rows.every(t => /^\d+\.\d mm \(reg \d\.\d\)$/.test(t)), `rows show error now + at registration: ${rows.join(' / ')}`);
  await shot('pass');

  // ---------- 2. the real knee moved 4 mm on the board: FAIL + drift ----------
  await page.evaluate(() => { window.__truth.premultiply(new __app.THREE.Matrix4().makeTranslation(0.004, 0, -0.001)); });
  await fullCheck();
  await sleep(500);                                          // monitor corner text refresh (debug tick)
  r = await C();
  console.log(`   ${r.view.title} | ${r.view.result.replace(/\n/g, ' | ')}`);
  ok(!r.res.pass && r.res.driftWarn && Math.abs(r.res.drift.shiftMM - 4.1) < 0.6, `knee moved 4.1 mm: FAIL + drift (shift ${r.res.drift.shiftMM.toFixed(2)} mm)`);
  ok(r.warning[0] === 'Knee moved?' && JSON.stringify(r.scopeWarn) === JSON.stringify(r.warning), `OR monitor warning: "${r.scopeWarn.join(' ')}"`);
  ok(/FAIL/.test(r.msg), `panel message: "${r.msg}"`);
  await shot('fail');

  // ---------- 3. register from these dots: new fit, warning gone, PASS again ----------
  await page.evaluate(() => __app.check.registerFromDots());
  r = await C();
  const pose = await page.evaluate(() => {
    const T = __app.THREE, m = __app.knee.model; m.updateMatrixWorld(true);
    return Math.max(...[1, 2, 3, 4, 5, 6, 7].map(i => { const p = __app.settings.landmarks['l' + i].p; return new T.Vector3(...p).applyMatrix4(m.matrixWorld).distanceTo(window.__room(p)) * 1000; }));
  });
  ok(r.reg.stamp > 1000 && r.reg.method === 'dots' && r.reg.rmsMM < 1, `new registration from the check dots (RMS ${r.reg.rmsMM} mm)`);
  ok(pose < 1, `the knee is drawn on the moved real knee again (worst dot ${pose.toFixed(2)} mm)`);
  ok(r.warning.length === 0 && r.results[r.results.length - 1].reregistered, 'warning gone (it belonged to the old registration)');
  await fullCheck();
  r = await C();
  ok(r.res.pass && !r.res.driftWarn, `check again: PASS, RMS ${r.res.rmsMM.toFixed(2)} mm`);

  // ---------- 4. limit button ----------
  const lim = await page.evaluate(() => { const a = __app.settings.check.limitMM; __app.check.nextLimit(); const b = __app.settings.check.limitMM; for (let k = 0; k < 5; k++) __app.check.nextLimit(); return [a, b, __app.settings.check.limitMM]; });
  ok(lim[0] === 3 && lim[1] === 4 && lim[2] === 3, `limit button 3 → 4 → 5 → 1.5 → 2 → 2.5 → 3 mm (${lim.join(', ')})`);

  // ---------- 5. pivot check: rod slipped 3 mm in its clamp ----------
  await page.evaluate(() => {
    const V = (...a) => new __app.THREE.Vector3(...a), t = __app.settings.calib.tipM;
    window.__target = null;
    window.__swing = { pivot: V(0.2, 0.9, -0.4), tip: V(t[0], t[1] + 0.002, t[2] - 0.0022) };   // 2.97 mm from the saved tip
    __app.check.pivotMode();
  });
  await sleep(500);
  await press('trigger');
  await page.waitForFunction(() => __app.check.samples.length >= 300, null, { timeout: 120000 });
  await press('trigger');
  r = await C();
  const pv = await page.evaluate(() => __app.check.piv);
  console.log(`   ${r.view.result.replace(/\n/g, ' | ')} | ${r.msg}`);
  ok(pv && pv.ok && pv.moved && Math.abs(pv.movedMM - 2.97) < 0.6, `pivot check finds the rod slipped: ${pv && pv.movedMM.toFixed(2)} mm`);
  ok(r.results[r.results.length - 1].kind === 'pivot' && !r.results[r.results.length - 1].pass, 'pivot result saved (fail: recalibrate)');
  await shot('pivot');
  const tip2 = await page.evaluate(() => { __app.check.useNewTip(); return __app.settings.calib.tipM; });
  const real = await page.evaluate(() => window.__swing.tip.toArray());
  ok(Math.hypot(...tip2.map((x, k) => x - real[k])) * 1000 < 0.8, 'Use new tip saves the real tip (< 0.8 mm)');
  await page.evaluate(() => { window.__swing = null; });
  await press('a-button');
  r = await C();
  ok(r.step === 'result', 'A = back from the pivot check');

  // ---------- 6. page box, reload ----------
  await page.evaluate(() => __app.xr.exit());
  await page.waitForFunction(() => !__app.renderer.xr.isPresenting, null, { timeout: 10000 });
  let info = await page.textContent('#checkinfo');
  ok(/dots PASS/.test(info) && /dots FAIL/.test(info) && /DRIFT/.test(info) && /pivot/.test(info), 'web page box lists the checks');
  await page.evaluate(() => __app.S.save());
  await page.reload();
  await loaded();
  info = await page.textContent('#checkinfo');
  const n = await page.evaluate(() => __app.settings.check.results.length);
  ok(n === 4 && /pivot/.test(info), `results kept after reload (${n})`);
  console.log('   ' + info.replace(/\n/g, '\n   '));

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

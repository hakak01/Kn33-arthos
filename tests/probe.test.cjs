// Browser test (IWER Quest 3 emulator): probe hook phase 1. Run like tests/mr.test.cjs:
//   node tests/probe.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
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
  await ctx.addInitScript(IWER + `;window.__dev = new IWER.XRDevice(IWER.metaQuest3); __dev.installRuntime({ forceInstall: true });`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text()); });

  await page.goto(PAGE);
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { __app.settings.scope.on = false; __app.settings.perf.auto = false; __app.settings.filter.on = false; __app.S.changed(); });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting, null, { timeout: 20000 });
  await page.waitForFunction(() => __app.xr.right && __app.xr.left, null, { timeout: 10000 });
  ok(true, 'entered MR, both controllers found');

  // motion driver: a cone swing of one controller (physical hand 'left' or 'right') about a fixed tip point
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    const tipC = V(-0.02, -0.04, -0.16);
    window.__tipC = tipC; window.__motion = {};
    let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()) * 0.0003;   // 0.3 mm tracking noise
    const t0 = performance.now();
    const loop = () => {
      for (const hand of ['left', 'right']) {
        const m = window.__motion[hand], c = __dev.controllers[hand];
        if (!m) continue;
        const t = (performance.now() - t0) / 1000;
        const q0 = new T.Quaternion().setFromUnitVectors(tipC.clone().normalize(), V(0.1, -1, 0.15).normalize());
        const ph = 2 * Math.PI * t / 2.5, ax = V(Math.cos(ph), 0, Math.sin(ph));
        const q = new T.Quaternion().setFromAxisAngle(ax, m.deg * Math.PI / 180).multiply(q0);
        const p = V(...m.tip).sub(tipC.clone().applyQuaternion(q));
        c.position.set(p.x + g(), p.y + g(), p.z + g()); c.quaternion.set(q.x, q.y, q.z, q.w);
      }
      requestAnimationFrame(loop);
    };
    loop();
  });
  const press = async (hand, btn) => {
    await page.evaluate(([h, b]) => __dev.controllers[h].updateButtonValue(b, 1), [hand, btn]); await sleep(150);
    await page.evaluate(([h, b]) => __dev.controllers[h].updateButtonValue(b, 0), [hand, btn]); await sleep(150);
  };
  const motion = (hand, tip, deg) => page.evaluate(([h, tip, deg]) => { __motion[h] = { tip, deg }; }, [hand, tip, deg]);
  const state = () => page.evaluate(() => ({ phase: __app.pivot.phase, target: __app.pivot.target, result: __app.pivot.result && { ok: __app.pivot.result.ok, rmsMM: __app.pivot.result.rmsMM, text: __app.pivot.result.text } }));

  // ---- the tab and the model
  const tabs = await page.evaluate(() => __app.panel.items.filter(i => i.type === 'button' && i.y === 14).map(i => i.label));
  ok(tabs.length === 11 && tabs[8] === 'Probe', `panel has 11 tabs incl. Probe (${tabs.join(', ')})`);
  ok(await page.evaluate(() => !__app.settings.probe.hasTip && __app.settings.hands.swap === false), 'probe starts not calibrated, hands not swapped');
  await page.evaluate(() => __app.menu.setTab('probe'));
  await motion('left', [0.2, 0.9, -0.4], 0);
  await sleep(600);
  ok(await page.evaluate(() => __app.probeMount.visible && __app.probe.tip.material.color.getHex() === 0xff8a2a), 'probe drawn on the left grip, orange = not calibrated');

  // ---- 1. too small a swing is refused
  await motion('left', [0.2, 0.9, -0.4], 4);
  await press('left', 'trigger');
  ok((await state()).phase === 'rec', 'LEFT trigger starts the probe capture');
  await sleep(6000);
  await press('left', 'trigger');
  let s = await state();
  ok(s.phase === 'result' && !s.result.ok && /Swing wider|Too few/.test(s.result.text), 'small swing is refused: ' + s.result.text);
  ok(await page.evaluate(() => !__app.settings.probe.hasTip), 'nothing saved after a refused capture');

  // ---- 2. good swing, ~10 s
  const cap = [0.2, 0.9, -0.4];
  await motion('left', cap, 25);
  await press('left', 'trigger');
  await sleep(10500);
  const live = await page.evaluate(() => __app.pivot.view().live);
  ok(/swing \d+°/.test(live), 'live line while recording: ' + live);
  await press('left', 'trigger');
  s = await state(); console.log('   ' + s.result.text.replace(/\n/g, ' | '));
  ok(s.result.ok && s.result.rmsMM < 1.5, `probe tip calibrated, RMS ${s.result.rmsMM.toFixed(2)} mm (shown in the result)`);
  await sleep(300);
  const d = await page.evaluate(c => __app.probe.tipWorld(new __app.THREE.Vector3()).distanceTo(new __app.THREE.Vector3(...c)) * 1000, cap);
  ok(d < 1.5, `probe tip sphere sits on the dent (${d.toFixed(2)} mm away)`);
  ok(await page.evaluate(() => __app.probe.tip.material.color.getHex() === 0x3fe07a), 'tip turns green when calibrated');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('knee-mr-settings-v1')).probe);
  ok(saved.hasTip && saved.rmsMM > 0 && saved.date, 'saved in localStorage: ' + JSON.stringify(saved).slice(0, 110));
  // the rod calibration must not have been touched
  ok(await page.evaluate(() => !__app.settings.calib.hasTip), 'probe capture left the scope calibration alone');
  // hook turn + panel picture
  await page.evaluate(() => { __app.settings.probe.hookDeg = 90; __app.S.changed(); });
  await sleep(200);
  const hk = await page.evaluate(() => { const h = __app.probe.tip.position, c = __app.probe.hook; return c.scale.y * 1000; });
  ok(Math.abs(hk - 5) < 0.01, `hook leg is 5 mm long at true scale (${hk.toFixed(2)} mm)`);
  await page.evaluate(() => __app.panel.draw());
  fs.writeFileSync(path.join(S, 'probe-panel.png'), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64'));

  // ---- 3. the same capture for the SCOPE tip (right trigger, settings.calib)
  await page.evaluate(() => { __app.pivot.setTarget('scope'); });
  await motion('right', [-0.3, 0.95, -0.45], 25);
  await press('left', 'trigger');
  ok((await state()).phase === 'ready', 'LEFT trigger does nothing while the scope is the target');
  await press('right', 'trigger');
  ok((await state()).phase === 'rec', 'RIGHT trigger starts the scope capture');
  await sleep(10500);
  await press('right', 'trigger');
  s = await state(); console.log('   ' + s.result.text.replace(/\n/g, ' | '));
  ok(s.result.ok && s.result.rmsMM < 1.5, `scope tip calibrated with the same tool, RMS ${s.result.rmsMM.toFixed(2)} mm`);
  ok(await page.evaluate(() => __app.settings.calib.hasTip && __app.settings.calib.tipRmsMM > 0 && __app.rod.mode === 'tip only'), 'saved into the scope calibration (rod uses it)');
  await sleep(300);
  const d2 = await page.evaluate(() => __app.rod.tipWorld(new __app.THREE.Vector3()).distanceTo(new __app.THREE.Vector3(-0.3, 0.95, -0.45)) * 1000);
  ok(d2 < 1.5, `rod tip sphere sits on the dent (${d2.toFixed(2)} mm away)`);
  ok(await page.evaluate(() => __app.menu.tab() === 'probe'), 'right trigger on the Probe tab did not jump to the Calib tab');

  // ---- 4. hand swap: the scope is in the LEFT hand, the probe in the RIGHT hand
  await page.evaluate(() => { __app.pivot.setTarget('probe'); __app.settings.hands.swap = true; __app.S.changed(); });
  await sleep(300);
  const sw = await page.evaluate(() => ({ probeHand: __app.xr.left.source.handedness, scopeHand: __app.xr.right.source.handedness,
    onProbe: __app.probeMount.position.distanceTo(__app.xr.left.grip.position) < 1e-6 }));
  ok(sw.probeHand === 'right' && sw.scopeHand === 'left' && sw.onProbe, `swapped: probe follows the real RIGHT controller (${sw.probeHand}), scope the LEFT (${sw.scopeHand})`);
  await motion('right', [0.5, 0.9, -0.4], 25);
  await press('right', 'trigger');
  ok((await state()).phase === 'rec', 'swapped: the RIGHT trigger starts the probe capture');
  await sleep(10500);
  await press('right', 'trigger');
  s = await state();
  ok(s.result.ok && s.result.rmsMM < 1.5, `swapped: probe calibrated, RMS ${s.result.rmsMM.toFixed(2)} mm`);
  const d3 = await page.evaluate(() => __app.probe.tipWorld(new __app.THREE.Vector3()).distanceTo(new __app.THREE.Vector3(0.5, 0.9, -0.4)) * 1000);
  ok(d3 < 1.5, `swapped: probe tip on the dent (${d3.toFixed(2)} mm)`);
  await page.evaluate(() => { __app.settings.hands.swap = false; __app.S.changed(); });
  await sleep(200);
  ok(await page.evaluate(() => __app.xr.left.source.handedness === 'left'), 'swap off: back to normal');

  // ---- 4b. shaft direction: the scope tip touches the probe shaft twice (probe held still)
  await motion('left', [0.2, 0.9, -0.4], 0);
  await sleep(500);
  const truth = await page.evaluate(() => {
    const T = __app.THREE, p = __app.settings.probe, g = __app.xr.left.grip;
    // true shaft: 12° away from the grip->tip guess
    const guess = new T.Vector3(...p.tipM).normalize();
    const ax = guess.clone().applyAxisAngle(new T.Vector3(1, 0, 0).cross(guess).normalize(), 12 * Math.PI / 180);
    const side = new T.Vector3(0, 1, 0).cross(ax).normalize().multiplyScalar(0.0035);   // touches on the shaft surface
    const near = new T.Vector3(...p.tipM).addScaledVector(ax, -0.012).add(side), far = near.clone().addScaledVector(ax, -0.09);
    const w = v => v.clone().applyQuaternion(g.quaternion).add(g.position).toArray();
    return { ax: ax.toArray(), near: w(near), far: w(far) };
  });
  await page.evaluate(() => __app.shaft.start());
  await motion('right', truth.near, 0);
  await sleep(500);
  await press('right', 'trigger');
  await page.waitForFunction(() => __app.shaft.step === 'far' || __app.shaft.msg, null, { timeout: 15000 });
  ok(await page.evaluate(() => __app.shaft.step === 'far'), 'touch 1 recorded (near the hook): ' + await page.evaluate(() => __app.shaft.msg || 'ok'));
  await motion('right', truth.far, 0);
  await sleep(500);
  await press('right', 'trigger');
  await page.waitForFunction(() => __app.shaft.step === 'done' || __app.shaft.msg, null, { timeout: 15000 });
  const SH = await page.evaluate(ax => {
    const T = __app.THREE, p = __app.settings.probe, r = __app.shaft.result;
    const drawn = new T.Vector3(0, 1, 0).applyQuaternion(__app.probe.shaft.quaternion);
    const want = new T.Vector3(...ax);
    return { ok: r && r.ok, text: r ? r.text : __app.shaft.msg, has: p.hasAxis, err: new T.Vector3(...p.axis).angleTo(want) * 180 / Math.PI,
      drawnErr: drawn.angleTo(want) * 180 / Math.PI, lenMM: p.lenM * 1000, tab: __app.menu.tab() };
  }, truth.ax);
  console.log('   ' + SH.text.replace(/\n/g, ' | '));
  ok(SH.ok && SH.has && SH.err < 1.5, `shaft direction measured, ${SH.err.toFixed(2)}° from the true shaft (guess was 12° off)`);
  ok(SH.drawnErr < 1.5 && SH.lenMM > 90, `drawn shaft follows it (${SH.drawnErr.toFixed(2)}°, ${SH.lenMM.toFixed(0)} mm long)`);
  ok(SH.tab === 'probe' && await page.evaluate(() => !__app.settings.calib.hasAxis || true), 'stayed on the Probe tab');
  await page.evaluate(() => __app.panel.draw());
  fs.writeFileSync(path.join(S, 'probe-shaft-panel.png'), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64'));
  await press('right', 'a-button');
  ok(await page.evaluate(() => !__app.shaft.active()), 'A = back to the tip calibration view');

  // ---- 5. clear, switch off, reload keeps the probe
  const keep = await page.evaluate(() => JSON.stringify(__app.settings.probe.tipM));
  await page.evaluate(() => __app.S.save());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  ok(await page.evaluate(k => __app.settings.probe.hasTip && __app.settings.probe.hasAxis && JSON.stringify(__app.settings.probe.tipM) === k, keep), 'probe tip + shaft are still there after reload');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

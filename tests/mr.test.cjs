// Browser test: Quest 3 emulator (IWER) runs the calibration steps with scripted controller motion.
// Run: serve the repo (python3 -m http.server 8123), then
//   node tests/mr.test.cjs <dir with pkgs/three-0.176.0, pkgs/three-mesh-bvh-0.9.1, pkgs/iwer-2.8.0 from `npm pack`> http://localhost:8123/index.html
// Pictures of the headset panel are written into that dir.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const S = process.argv[2], PAGE = process.argv[3];
const IWER = fs.readFileSync(path.join(S, 'pkgs/iwer-2.8.0/package/build/iwer.min.js'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 }, acceptDownloads: true });
  // jsDelivr is blocked here: serve three and three-mesh-bvh from the `npm pack` folders (pkgs/<name>-<version>/package)
  await ctx.route('https://cdn.jsdelivr.net/npm/**', r => {
    const m = new URL(r.request().url()).pathname.match(/^\/npm\/([^@]+)@([^/]+)\/(.*)$/);
    const dir = m && path.join(S, 'pkgs', `${m[1]}-${m[2]}`, 'package');
    if (!dir || !fs.existsSync(dir)) return r.continue(); // e.g. controller models: internet (blocked here)
    r.fulfill({ path: path.join(dir, m[3]), contentType: 'application/javascript' });
  });
  await ctx.addInitScript(IWER + `;window.__dev = new IWER.XRDevice(IWER.metaQuest3); __dev.installRuntime({ forceInstall: true });`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  // controller 3D models come from the internet, which this test container blocks: ignore that one
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text()); });

  await page.goto(PAGE);
  // the software-rendered emulator is slow: the session-4 scope view would halve its frame rate, so it is off here
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { __app.settings.scope.on = false; __app.S.changed(); });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
  ok(await page.evaluate(() => /Not calibrated/.test(document.getElementById('calinfo').textContent)), 'page shows "Not calibrated" at first');
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting, null, { timeout: 20000 });
  await page.waitForFunction(() => __app.xr.right && __app.xr.left, null, { timeout: 10000 });
  ok(true, 'entered MR, both controllers found');

  // motion driver: every frame set the right controller pose from window.__motion
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    const tipC = V(0.03, -0.06, -0.14);                       // rod tip in the controller frame (oblique rod)
    const baseC = V(0.035, -0.02, -0.03);                     // where the rod leaves the clamp
    const axisC = tipC.clone().sub(baseC).normalize();
    let seed = 3; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
    window.__truth = { tipC, axisC };
    window.__motion = null;
    const t0 = performance.now();
    const loop = () => {
      const m = window.__motion, c = __dev.controllers.right;
      if (m) {
        const t = (performance.now() - t0) / 1000;
        const q0 = new T.Quaternion().setFromUnitVectors(axisC, m.dir.clone().normalize());
        let q;
        if (m.type === 'cone') {
          const ph = 2 * Math.PI * t / 2.5, ax = V(Math.cos(ph), 0, Math.sin(ph));
          q = new T.Quaternion().setFromAxisAngle(ax, m.deg * Math.PI / 180).multiply(q0);
        } else { // twist around the rod axis
          q = new T.Quaternion().setFromAxisAngle(m.dir.clone().normalize(), m.deg * Math.PI / 180 * Math.sin(2 * Math.PI * t / 3)).multiply(q0);
        }
        const p = m.tip.clone().sub(tipC.clone().applyQuaternion(q));
        const n = (m.noiseMM || 0) / 1000;
        c.position.set(p.x + g() * n, p.y + g() * n, p.z + g() * n);
        c.quaternion.set(q.x, q.y, q.z, q.w);
      }
      requestAnimationFrame(loop);
    };
    loop();
  });
  const press = async (btn) => {
    await page.evaluate(b => __dev.controllers.right.updateButtonValue(b, 1), btn);
    await sleep(150);
    await page.evaluate(b => __dev.controllers.right.updateButtonValue(b, 0), btn);
    await sleep(150);
  };
  const state = () => page.evaluate(() => ({ step: __app.calib.step, phase: __app.calib.phase, result: __app.calib.result, view: __app.calib.view() }));
  const setMotion = (o) => page.evaluate(o => { const V = (a) => new __app.THREE.Vector3(...a); window.__motion = { ...o, tip: V(o.tip), dir: V(o.dir) }; }, o);

  // ---- 1. tip, too small a cone -> rejected
  const cap = [0.25, 0.85, -0.4], down = [0.1, -1, 0.15];
  await setMotion({ type: 'cone', tip: cap, dir: down, deg: 5, noiseMM: 0.3 });
  await sleep(500);
  let s = await state();
  ok(s.step === 'tip' && s.phase === 'ready', 'starts at step 1 (rod tip)');
  await press('trigger');
  s = await state(); ok(s.phase === 'rec', 'right trigger starts recording');
  await sleep(8000);
  await press('trigger');
  s = await state(); console.log('   small cone: ' + s.result.text);
  ok(s.phase === 'result' && !s.result.ok && /Swing wider|Too few/.test(s.result.text), 'small cone is rejected');

  // ---- 2. tip, good cone
  await setMotion({ type: 'cone', tip: cap, dir: down, deg: 25, noiseMM: 0.3 });
  await press('trigger');
  await sleep(11000);
  s = await state();
  console.log('   live line: ' + s.view.live);
  await page.evaluate(() => __app.panel.draw());
  fs.writeFileSync(path.join(S, 'panel-recording.png'), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64'));
  await press('trigger');
  s = await state(); console.log('   ' + s.result.text.replace('\n', ' | '));
  await page.evaluate(() => __app.panel.draw());
  fs.writeFileSync(path.join(S, 'panel-tipresult.png'), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64'));
  ok(s.result.ok && s.result.rmsMM < 1.5, `tip calibration ok, RMS ${s.result.rmsMM.toFixed(2)} mm`);
  // tip sphere must sit on the cap (filter off for a clean check)
  await page.evaluate(() => { __app.settings.filter.on = false; __app.S.changed(); });
  await sleep(300);
  let d = await page.evaluate(c => __app.rod.tipWorld(new __app.THREE.Vector3()).distanceTo(new __app.THREE.Vector3(...c)) * 1000, cap);
  ok(d < 1, `tip sphere is on the bottle cap (${d.toFixed(2)} mm away)`);
  await press('a-button');
  s = await state(); ok(s.step === 'axis' && s.phase === 'ready', 'A goes to step 2 (rod direction)');

  // ---- 3. direction: twist around the rod in a still tube
  const tube = [0.2, 0.95, -0.35], rodDir = [0.4, -0.8, -0.3];
  await setMotion({ type: 'twist', tip: tube, dir: rodDir, deg: 60, noiseMM: 0.2 });
  await press('trigger');
  await sleep(10500);
  await press('trigger');
  s = await state(); console.log('   ' + s.result.text.replace('\n', ' | '));
  ok(s.result.ok && s.result.errDeg < 1, `direction ok, error ${s.result.errDeg.toFixed(2)}°`);
  await sleep(300);
  const chk = await page.evaluate(([tube, dir]) => {
    const T = __app.THREE;
    const a = __app.rod.dirWorld(new T.Vector3()), want = new T.Vector3(...dir).normalize();
    return { ang: a.angleTo(want) * 180 / Math.PI, tipMM: __app.rod.tipWorld(new T.Vector3()).distanceTo(new T.Vector3(...tube)) * 1000, mode: __app.rod.mode };
  }, [tube, rodDir]);
  ok(chk.ang < 1 && chk.tipMM < 1.5 && chk.mode === 'calibrated', `drawn rod follows the real rod: ${chk.ang.toFixed(2)}°, tip ${chk.tipMM.toFixed(2)} mm, mode ${chk.mode}`);
  await press('a-button');
  s = await state(); ok(s.step === 'done', 'A finishes: "Calibration saved"');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('knee-mr-settings-v1')).calib);
  ok(saved.hasTip && saved.hasAxis, 'calibration saved in localStorage');

  // ---- 4. wander test, smoothing off then on
  for (const on of [false, true]) {
    await page.evaluate(on => { __app.settings.filter.on = on; __app.S.changed(); }, on);
    await press('a-button');            // done -> wander
    await setMotion({ type: 'cone', tip: [0.3, 0.9, -0.45], dir: down, deg: 20, noiseMM: 0.3 });
    await press('trigger');
    await sleep(5000);
    s = await state(); console.log('   live: ' + s.view.live);
    await press('trigger');
    s = await state(); console.log('   ' + s.result.text.replace('\n', ' | '));
    ok(s.result.maxMM < 2, `wander test (smoothing ${on ? 'on' : 'off'}): max ${s.result.maxMM.toFixed(2)} mm`);
    await press('a-button');            // wander -> done
  }

  // ---- 5. panel tabs: save pictures to check the layout
  for (const t of ['cal', 'smooth', 'rod']) {
    await page.evaluate(t => { __app.menu.setTab(t); __app.panel.draw(); }, t);
    const png = await page.evaluate(() => __app.panel.canvas.toDataURL('image/png'));
    fs.writeFileSync(path.join(S, `panel-${t}.png`), Buffer.from(png.split(',')[1], 'base64'));
  }
  await page.evaluate(() => __app.menu.setTab('cal'));
  ok(true, 'panel pictures saved');

  // ---- 6. exit, reload, export / import
  await page.evaluate(() => __app.xr.exit());
  await page.waitForFunction(() => !__app.renderer.xr.isPresenting);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
  const after = await page.evaluate(() => ({ c: __app.settings.calib, mode: __app.rod.mode, info: document.getElementById('calinfo').textContent, step: __app.calib.step }));
  ok(after.c.hasAxis && after.mode === 'calibrated' && after.step === 'done', 'calibration loaded after reload');
  console.log('   page: ' + after.info);
  await page.click('#rodbox summary');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnExport')]);
  const file = path.join(S, 'export.json');
  await dl.saveAs(file);
  const exp = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(exp.calib && exp.calib.hasAxis && exp.filter, 'Export JSON includes calibration and smoothing');
  page.once('dialog', dg => dg.accept());
  await page.click('#btnClearCal');
  ok(await page.evaluate(() => !__app.settings.calib.hasTip && __app.rod.mode === 'manual'), 'Clear calibration -> manual sliders');
  await page.setInputFiles('#fileImport', file);
  await page.waitForFunction(() => __app.settings.calib.hasAxis, null, { timeout: 5000 }).catch(() => {});
  ok(await page.evaluate(() => __app.settings.calib.hasAxis && __app.rod.mode === 'calibrated'), 'Import JSON brings the calibration back');
  await page.screenshot({ path: path.join(S, 'page.png') });

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' / ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

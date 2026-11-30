// Browser test (IWER Quest 3 emulator): the probe hook, calibrated like the scope. Run like tests/mr.test.cjs:
//   node tests/probe.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Tip pivot (left trigger), shaft direction by rolling in a tube, wander test, Adjust page (live drift, tilt / tip shift),
// shaft by 2 scope-tip touches, hand swap, reload. Writes probe-*.png panel pictures into <dir>.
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
  const shot = async name => { await page.evaluate(() => __app.panel.draw());
    fs.writeFileSync(path.join(S, name), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64')); };

  await page.goto(PAGE);
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { __app.settings.scope.on = false; __app.settings.perf.auto = false; __app.settings.filter.on = false; __app.settings.probeFilter.on = false; __app.S.changed(); });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting, null, { timeout: 20000 });
  await page.waitForFunction(() => __app.xr.right && __app.xr.left, null, { timeout: 10000 });
  ok(true, 'entered MR, both controllers found');

  // motion driver per physical hand: 'cone' = swing about a fixed tip point; 'twist' = roll about a fixed shaft line
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    const tipC = V(-0.02, -0.04, -0.16);                                         // tip in the controller frame
    const axisC = tipC.clone().normalize().applyAxisAngle(V(1, 0, 0), 0.2);       // true shaft: ~11° off grip->tip
    window.__truth = { axisC };
    window.__motion = {};
    let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()) * 0.0003;   // 0.3 mm tracking noise
    const t0 = performance.now();
    const loop = () => {
      for (const hand of ['left', 'right']) {
        const m = window.__motion[hand], c = __dev.controllers[hand];
        if (!m) continue;
        const t = (performance.now() - t0) / 1000, dir = V(...(m.dir || [0.1, -1, 0.15])).normalize();
        let q;
        if (m.type === 'twist') {
          const q0 = new T.Quaternion().setFromUnitVectors(axisC, dir);
          q = new T.Quaternion().setFromAxisAngle(dir, m.deg * Math.PI / 180 * Math.sin(2 * Math.PI * t / 3)).multiply(q0);
        } else {
          const q0 = new T.Quaternion().setFromUnitVectors(tipC.clone().normalize(), dir);
          const ph = 2 * Math.PI * t / 2.5;
          q = new T.Quaternion().setFromAxisAngle(V(Math.cos(ph), 0, Math.sin(ph)), m.deg * Math.PI / 180).multiply(q0);
        }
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
  const motion = (hand, o) => page.evaluate(([h, o]) => { __motion[h] = o; }, [hand, o]);
  const pc = () => page.evaluate(() => { const c = __app.probeCal, r = c.result; return { step: c.step, phase: c.phase,
    r: r && { ok: r.ok, rmsMM: r.rmsMM, errDeg: r.errDeg, maxMM: r.maxMM, text: r.text } }; });
  const near = (a, b) => page.evaluate(([w, c]) => (w === 'probe' ? __app.probe : __app.rod).tipWorld(new __app.THREE.Vector3()).distanceTo(new __app.THREE.Vector3(...c)) * 1000, [a, b]);

  // ---- the tab and the model
  const tabs = await page.evaluate(() => __app.panel.items.filter(i => i.type === 'button' && i.y === 14).map(i => i.label));
  ok(tabs.length === 11 && tabs[8] === 'Probe', `panel has 11 tabs incl. Probe (${tabs.join(', ')})`);
  await page.evaluate(() => __app.menu.setTab('probe'));
  const cap = [0.2, 0.9, -0.4];
  await motion('left', { type: 'cone', tip: cap, deg: 0 });
  await sleep(600);
  ok(await page.evaluate(() => __app.probeMount.visible && __app.probe.tip.material.color.getHex() === 0xff8a2a), 'probe drawn on the left grip, orange = not calibrated');
  let s = await pc();
  ok(s.step === 'tip' && /Step 1 of 2 · Probe tip/.test(await page.evaluate(() => __app.probeCal.view().title)) && /LEFT TRIGGER/.test(await page.evaluate(() => __app.probeCal.view().text)),
    'Probe tab starts at "Step 1 of 2 · Probe tip", left trigger');

  // ---- step 1: tip (small swing refused, then a good one)
  await motion('left', { type: 'cone', tip: cap, deg: 4 });
  await press('left', 'trigger');
  ok((await pc()).phase === 'rec', 'LEFT trigger starts recording');
  await sleep(6000);
  await press('left', 'trigger');
  s = await pc();
  ok(!s.r.ok, 'small swing refused: ' + s.r.text);
  await motion('left', { type: 'cone', tip: cap, deg: 25 });
  await press('left', 'trigger');
  await sleep(10500);
  await press('left', 'trigger');
  s = await pc(); console.log('   ' + s.r.text.replace(/\n/g, ' | '));
  ok(s.r.ok && s.r.rmsMM < 1.5, `probe tip calibrated, RMS ${s.r.rmsMM.toFixed(2)} mm`);
  await sleep(300);
  const d1 = await near('probe', cap);
  ok(d1 < 1.5, `green tip sits on the dent (${d1.toFixed(2)} mm)`);
  ok(await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('knee-mr-settings-v1')).probe; return p.hasTip && p.tipRmsMM > 0 && !__app.settings.calib.hasTip; }),
    'saved in settings.probe (localStorage); the scope calibration was not touched');

  // ---- step 2: shaft direction, roll in a tube
  await press('right', 'a-button');
  ok((await pc()).step === 'axis', 'A = step 2 (shaft direction)');
  const tube = [0.25, 0.95, -0.35], shaftDir = [0.4, -0.8, -0.3];
  await motion('left', { type: 'twist', tip: tube, dir: shaftDir, deg: 60 });
  await press('left', 'trigger');
  await sleep(10500);
  await press('left', 'trigger');
  s = await pc(); console.log('   ' + s.r.text.replace(/\n/g, ' | '));
  ok(s.r.ok && s.r.errDeg < 1, `shaft direction ok, error ${s.r.errDeg.toFixed(2)}°`);
  await sleep(300);
  const ang = await page.evaluate(d => __app.probe.dirWorld(new __app.THREE.Vector3()).angleTo(new __app.THREE.Vector3(...d).normalize()) * 180 / Math.PI, shaftDir);
  ok(ang < 1, `drawn shaft lies along the real shaft (${ang.toFixed(2)}°)`);
  await shot('probe-panel.png');
  await press('right', 'a-button');
  ok((await pc()).step === 'done' && await page.evaluate(() => __app.settings.probe.hasAxis), 'A finishes: "Calibration saved"');

  // ---- wander test (drift)
  await press('right', 'a-button');
  ok((await pc()).step === 'wander', 'A = wander test');
  const dot = [0.3, 0.9, -0.45];
  await motion('left', { type: 'cone', tip: dot, deg: 20 });
  await press('left', 'trigger');
  await sleep(4000);
  await press('left', 'trigger');
  s = await pc(); console.log('   ' + s.r.text.replace(/\n/g, ' | '));
  ok(s.r.ok && s.r.maxMM < 2, `wander test: probe tip moved at most ${s.r.maxMM.toFixed(1)} mm`);

  // ---- Adjust page: live drift; a 3 mm tip shift shows as drift; tilt turns the shaft; reset
  await page.evaluate(() => __app.menu.setTab('probeAdj'));
  await sleep(4000);
  const w0 = await page.evaluate(() => __app.liveWander.stats());
  ok(w0 && w0.maxMM < 2 && w0.tiltDeg > 15, `Adjust page: live drift ${w0 && w0.maxMM.toFixed(1)} mm while tilting ${w0 && w0.tiltDeg.toFixed(0)}°`);
  const dir0 = await page.evaluate(() => __app.probe.dirWorld(new __app.THREE.Vector3()).toArray());
  await page.evaluate(() => { __app.settings.probe.adjMM = [6, 0, 0]; __app.settings.probe.adjDeg = [4, 0]; __app.liveWander.reset(); __app.S.changed(); });
  await sleep(4000);
  const A = await page.evaluate(d0 => { const T = __app.THREE, p = __app.settings.probe, w = __app.liveWander.stats();
    // compare the shaft in the grip frame (the controller keeps moving)
    const dl = __app.probe.dir.clone(), t = __app.probe.tipLocal(new T.Vector3());
    return { drift: w.maxMM, shiftMM: t.distanceTo(new T.Vector3(...p.tipM)) * 1000, turned: p.adjDeg[0] }; }, dir0);
  ok(A.drift > w0.maxMM + 0.5 && Math.abs(A.shiftMM - 6) < 0.01, `tip X +6 mm: tip moved ${A.shiftMM.toFixed(2)} mm, live drift ${w0.maxMM.toFixed(1)} -> ${A.drift.toFixed(1)} mm (20° tilt)`);
  const tilt = await page.evaluate(() => { const T = __app.THREE, p = __app.settings.probe;
    const now = __app.probe.dir.clone(), cal = new T.Vector3(...p.axis); return now.angleTo(cal) * 180 / Math.PI; });
  ok(Math.abs(tilt - 4) < 0.05, `tilt +4°: drawn shaft turned ${tilt.toFixed(2)}° from the calibrated one`);
  // the + button on the panel works (find it by its row label)
  await page.evaluate(() => { const it = __app.panel.items, i = it.findIndex(x => typeof x.label === 'function' && /^Tip Z/.test(x.label())); it[i + 1].onPress(); });
  ok(await page.evaluate(() => __app.settings.probe.adjMM[2] === 0.5), 'panel "+" on Tip Z adds 0.5 mm');
  await shot('probe-adjust.png');
  await page.evaluate(() => { const b = __app.panel.items.find(x => x.label === 'Reset adjust'); b.onPress(); });
  ok(await page.evaluate(() => __app.settings.probe.adjMM.every(x => x === 0) && __app.settings.probe.adjDeg.every(x => x === 0)), 'Reset adjust = back to the calibration');
  await page.evaluate(() => { const b = __app.panel.items.find(x => x.label === 'Back'); b.onPress(); });
  ok(await page.evaluate(() => __app.menu.tab() === 'probe'), 'Back = Probe tab');

  // ---- "No tube: 2 touches": needs the scope tip (Calib tab), then two touches on the probe shaft
  await page.evaluate(() => __app.menu.setTab('cal'));
  const scap = [-0.3, 0.95, -0.45];
  await motion('right', { type: 'cone', tip: scap, deg: 25 });
  await press('right', 'trigger'); await sleep(10500); await press('right', 'trigger');
  ok(await page.evaluate(() => __app.settings.calib.hasTip), 'scope tip calibrated (Calib tab)');
  await page.evaluate(() => __app.menu.setTab('probe'));
  await motion('left', { type: 'cone', tip: cap, deg: 0 });
  await sleep(500);
  const truth = await page.evaluate(() => {
    const T = __app.THREE, p = __app.settings.probe, g = __app.xr.left.grip;
    const guess = new T.Vector3(...p.tipM).normalize();
    const ax = guess.clone().applyAxisAngle(new T.Vector3(1, 0, 0).cross(guess).normalize(), 12 * Math.PI / 180);
    const side = new T.Vector3(0, 1, 0).cross(ax).normalize().multiplyScalar(0.0035);
    const nr = new T.Vector3(...p.tipM).addScaledVector(ax, -0.012).add(side), fr = nr.clone().addScaledVector(ax, -0.09);
    const w = v => v.clone().applyQuaternion(g.quaternion).add(g.position).toArray();
    return { ax: ax.toArray(), near: w(nr), far: w(fr) };
  });
  await page.evaluate(() => __app.shaft.start());
  for (const [pt, want] of [[truth.near, 'far'], [truth.far, 'done']]) {
    await motion('right', { type: 'cone', tip: pt, deg: 0 });
    await sleep(500);
    await press('right', 'trigger');
    await page.waitForFunction(w => __app.shaft.step === w || __app.shaft.msg, want, { timeout: 15000 });
  }
  const SH = await page.evaluate(ax => { const T = __app.THREE, p = __app.settings.probe, r = __app.shaft.result;
    return { ok: r && r.ok, text: r ? r.text : __app.shaft.msg, err: __app.probe.dir.angleTo(new T.Vector3(...ax)) * 180 / Math.PI }; }, truth.ax);
  console.log('   ' + SH.text.replace(/\n/g, ' | '));
  ok(SH.ok && SH.err < 1.5, `2 touches: drawn shaft ${SH.err.toFixed(2)}° from the true shaft`);
  await press('right', 'a-button');
  ok(await page.evaluate(() => !__app.shaft.active() && __app.menu.tab() === 'probe'), 'A = back');

  // ---- hand swap: the probe on the real RIGHT controller, calibrated with ITS trigger
  // (the Probe tab "Probe hand" button: each controller keeps its own rod calibration, js/hands.js)
  const before = await page.evaluate(() => JSON.stringify([__app.settings.calib.tipM, __app.settings.probe.tipM]));
  const leftTip = await page.evaluate(() => __app.effectiveProbe(__app.settings.probe).tip);   // incl. its fine adjust
  await page.evaluate(() => { __app.swapHandsNow(); });
  await sleep(300);
  const cp = await page.evaluate(([b, lt]) => { const [c] = JSON.parse(b), S = __app.settings;
    return S.hands.swap && S.calib.tipM.every((x, i) => Math.abs(x - lt[i]) < 1e-5) && S.probe.tipM.every((x, i) => Math.abs(x - c[i]) < 1e-6); }, [before, leftTip]);
  ok(cp, 'swap: scope gets the left rod tip, probe gets the right rod tip (same controllers, same rods)');
  await page.evaluate(() => __app.probeCal.recalibrate());
  await sleep(300);
  ok(await page.evaluate(() => __app.xr.left.source.handedness === 'right' && /RIGHT TRIGGER/.test(__app.panel.words(__app.probeCal.view().text))),
    'swapped: probe = real RIGHT controller, panel texts say RIGHT');
  ok(await page.evaluate(() => { __app.menu.setTab('probe'); const P = __app.panel;
    const it = P.items.find(x => typeof x.label === 'function' && /^Probe hand/.test(x.label()));
    return !!it && P.label(it) === 'Probe hand: RIGHT'; }), 'swapped: panel button shows "Probe hand: RIGHT"');
  const cap2 = [0.5, 0.9, -0.4];
  await motion('right', { type: 'cone', tip: cap2, deg: 25 });
  await press('right', 'trigger'); await sleep(10500); await press('right', 'trigger');
  s = await pc();
  const d3 = await near('probe', cap2);
  ok(s.r.ok && d3 < 1.5, `swapped: probe tip calibrated (RMS ${s.r.rmsMM.toFixed(2)} mm, ${d3.toFixed(2)} mm from the dent)`);
  // the scope now on the real LEFT controller: its trigger drives the scope calibration, texts say LEFT and X
  await page.evaluate(() => { __app.menu.setTab('cal'); __app.calib.recalibrate(); });
  await press('left', 'trigger');
  const sc = await page.evaluate(() => ({ rec: __app.calib.isRecording(), hand: __app.xr.right.source.handedness,
    txt: __app.panel.words(__app.calib.view().text) }));
  await press('left', 'trigger'); await page.evaluate(() => { __app.calib.reset(); __app.menu.setTab('probe'); });
  ok(sc.rec && sc.hand === 'left' && /LEFT TRIGGER/.test(sc.txt), 'swapped: scope = real LEFT controller, its trigger records, text says LEFT TRIGGER');
  const swappedProbe = await page.evaluate(() => JSON.stringify(__app.settings.probe.tipM));
  await page.evaluate(() => { __app.swapHandsNow(); });
  ok(await page.evaluate(b => !__app.settings.hands.swap && JSON.stringify([__app.settings.calib.tipM, __app.settings.probe.tipM]) === b, before),
    'swap back: both original calibrations exactly back');
  await page.evaluate(() => { __app.swapHandsNow(); });
  ok(await page.evaluate(b => __app.settings.hands.swap && JSON.stringify(__app.settings.probe.tipM) === b, swappedProbe),
    'swap again: the right-controller probe calibration is back');
  await page.evaluate(() => { __app.swapHandsNow(); });

  // ---- reload keeps everything
  const keep = await page.evaluate(() => JSON.stringify([__app.settings.probe.tipM, __app.settings.probe.axis]));
  await page.evaluate(() => __app.S.save());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  ok(await page.evaluate(k => __app.settings.probe.hasTip && __app.settings.probe.hasAxis && JSON.stringify([__app.settings.probe.tipM, __app.settings.probe.axis]) === k, keep),
    'probe tip + shaft kept after reload');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

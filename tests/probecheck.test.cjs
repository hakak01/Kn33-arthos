// Browser test (IWER Quest 3 emulator): probe phase 2, the 3-landmark check on the atlas knee. Run like tests/check.test.cjs:
//   node tests/probecheck.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Saved probe + scope calibration and registration (= the true knee pose). Both controllers are driven so that their TRUE
// tips sit on each spot, 0.7 mm above the surface (round tip). Cases: all good -> PASS; knee moved 3 mm -> FAIL, scope and
// probe off the same way = registration; probe tip calibration 3.6 mm off -> FAIL = probe, "Apply tip shift" -> PASS.
// Writes probecheck-*.png panel pictures into <dir>.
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
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text().slice(0, 400)); });
  const shot = async name => { await page.evaluate(() => __app.panel.draw());
    fs.writeFileSync(path.join(S, `probecheck-${name}.png`), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64')); };

  await page.goto(PAGE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { __app.settings.scope.on = false; __app.settings.perf.auto = false; __app.settings.filter.on = false; __app.settings.probeFilter.on = false; __app.S.changed(); });
  await page.waitForFunction(() => document.getElementById('loading').hidden && __app.parts.atlasOn() && __app.parts.sdf, null, { timeout: 90000 });

  // ---------- saved calibrations + registration = the true knee pose ----------
  await page.evaluate(() => {
    const T = __app.THREE, s = __app.settings;
    Object.assign(s.calib, { use: true, hasTip: true, tipM: [0.03, -0.06, -0.14], hasAxis: true, axis: [-0.0435, -0.3478, -0.9365], tipRmsMM: 1, axisErrDeg: 1 });
    Object.assign(s.probe, { on: true, hasTip: true, tipM: [-0.02, -0.05, -0.15], tipRmsMM: 0.6, hasAxis: true, axis: [-0.13, -0.32, -0.94], lenM: 0.15 });
    const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(0.3, 1, -0.4).normalize(), 2.4);
    window.__truth = new T.Matrix4().compose(new T.Vector3(0.35, 0.8, -0.55), q, new T.Vector3(1, 1, 1));
    const e = window.__truth.elements;
    Object.assign(s.reg, { has: true, R: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], t: [e[12], e[13], e[14]],
      method: 'dots', rmsMM: 0.5, maxMM: 0.8, n: 7, errMM: [0.4, 0.5, 0.6, 0.3, 0.5, 0.7, 0.4], date: 'test', stamp: 1000, anchorId: '' });
    __app.S.changed(); __app.S.save();
    __app.reg.reset();
  });

  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right && __app.xr.left, null, { timeout: 20000 });
  ok(true, 'entered MR');

  // ---------- driver: window.__aim[hand] = { p: room point for the TRUE tip, q: hand turn } ----------
  // the real knee may differ from the saved registration (window.__real), the real probe tip from the saved one (__probeErr, grip frame)
  for (const h of ['left', 'right']) await page.evaluate(h => { const c = __dev.controllers[h]; c.position.set(h === 'left' ? -0.2 : 0.3, 0.9, -0.5); c.quaternion.set(0, 0, 0, 1); }, h);
  await sleep(400);
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    const Ginv = {};
    for (const [h, role, x] of [['left', 'left', -0.2], ['right', 'right', 0.3]]) {
      const C0 = new T.Matrix4().compose(V(x, 0.9, -0.5), new T.Quaternion(), V(1, 1, 1));
      Ginv[h] = C0.clone().invert().multiply(__app.xr[role].grip.matrix.clone()).invert();
    }
    let seed = 3; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()) * 0.00015;   // 0.15 mm noise
    window.__real = window.__truth.clone(); window.__probeErr = V(); window.__aim = {};
    const pos = V(), quat = new T.Quaternion(), scl = V();
    const loop = () => {
      for (const h of ['left', 'right']) {
        const a = window.__aim[h];
        if (!a) continue;
        const tipC = h === 'left' ? V(...__app.settings.probe.tipM).add(window.__probeErr) : V(...__app.settings.calib.tipM);
        const grip = new T.Matrix4().compose(a.p.clone().sub(tipC.applyQuaternion(a.q)), a.q, V(1, 1, 1));
        grip.multiply(Ginv[h]).decompose(pos, quat, scl);
        const c = __dev.controllers[h];
        c.position.set(pos.x + g(), pos.y + g(), pos.z + g()); c.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      }
      requestAnimationFrame(loop);
    };
    loop();
  });
  const press = async (hand, btn) => {
    await page.evaluate(([h, b]) => __dev.controllers[h].updateButtonValue(b, 1), [hand, btn]); await sleep(120);
    await page.evaluate(([h, b]) => __dev.controllers[h].updateButtonValue(b, 0), [hand, btn]); await sleep(120);
  };
  // put a hand's true tip 0.7 mm above spot i of the REAL knee, hand turned by turn = [x, y, z] (radians)
  const aim = (hand, i, turn = [0, 0, 0]) => page.evaluate(async ([h, i, turn]) => {
    const T = __app.THREE, m = (await import('/js/probemath.js')).PROBE_MARKS[i];
    const n = new T.Vector3(...m.n).normalize();
    const p = new T.Vector3(...m.p).multiplyScalar(0.001).addScaledVector(n, 0.0007).applyMatrix4(window.__real);
    const base = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -0.9);
    window.__aim[h] = { p, q: new T.Quaternion().setFromEuler(new T.Euler(...turn)).multiply(base) };
  }, [hand, i, turn]);
  const touch = async (hand, i, turn) => {
    await aim(hand, i, turn);
    await sleep(500);
    const who = hand === 'left' ? 'probe' : 'scope';
    await press(hand, 'trigger');
    await page.waitForFunction(([i, who]) => __app.pcheck.phase === 'ready' && __app.pcheck.touch[i][who], [i, who], { timeout: 10000 })
      .catch(() => {});
    return page.evaluate(([i, who]) => { const t = __app.pcheck.touch[i][who]; return t ? { gap: t.gapMM, spot: t.spotMM } : { msg: __app.pcheck.msg }; }, [i, who]);
  };
  const res = () => page.evaluate(() => { const c = __app.pcheck, r = c.res, s = c.shift;
    return { step: c.step, r: r && { pass: r.pass, cause: r.cause, gapRmsMM: r.gapRmsMM, n: r.n, advice: r.advice },
      s: s && { ok: s.ok, shiftMM: s.shiftMM, dirs: s.dirs, afterMM: s.afterMM }, view: c.view() }; });
  const TURNS = [[0, 0, 0], [0.4, 0.5, 0], [-0.3, -0.4, 0.5]];   // a different hand angle per spot

  // ---------- Probe tab button opens the page ----------
  await page.evaluate(() => __app.menu.setTab('probe'));
  const btn = await page.evaluate(() => { const b = __app.panel.items.find(x => x.label === 'Landmark check: 3 spots on the knee…'); if (b) b.onPress(); return !!b; });
  ok(btn && await page.evaluate(() => __app.menu.tab() === 'probeCheck'), 'Probe tab: "Landmark check" opens the page');
  ok(await page.evaluate(() => __app.panel.items.find(x => x.y === 14 && x.label === 'Probe').active()), 'the Probe tab stays lit');
  ok(await page.evaluate(() => /3 spots on the knee/.test(__app.pcheck.view().text) && __app.pcheck.view().a === 'Start (A)'), 'start text, A = Start');

  // ---------- 1. all good: PASS ----------
  await press('right', 'a-button');
  await sleep(300);
  const mk = await page.evaluate(() => { const T = __app.THREE, c = __app.pcheck, w = c.roomMark.getWorldPosition(new T.Vector3());
    const want = new T.Vector3(...c.spot(0)).applyMatrix4(window.__truth); return { vis: c.roomMark.visible && c.scopeMark.visible, mm: w.distanceTo(want) * 1000 }; });
  ok(mk.vis && mk.mm < 0.1, `yellow ball on spot 1 (room + scope picture), ${mk.mm.toFixed(2)} mm from where the registration puts it`);
  for (let i = 0; i < 3; i++) {
    const t = await touch('left', i, TURNS[i]);
    ok(t.gap !== undefined && Math.abs(t.gap - 0.7) < 0.4 && t.spot < 1.2, `probe on spot ${i + 1}: gap ${t.gap !== undefined ? t.gap.toFixed(2) : t.msg} mm, ${t.spot !== undefined ? t.spot.toFixed(2) : '-'} mm from the spot`);
  }
  ok(await page.evaluate(() => __app.pcheck.cur === -1 && __app.pcheck.view().a === 'Result (A)'), 'all 3 touched: A = Result');
  ok(/Probe tip to surface/.test(await page.evaluate(() => __app.pcheck.liveText())), 'live line: probe tip to surface');
  await press('right', 'a-button');
  let R = await res();
  console.log('   ' + R.view.title + ' | ' + R.view.result.replace(/\n/g, ' | '));
  ok(R.r && R.r.pass && R.r.gapRmsMM < 1.2, `PASS, gap RMS ${R.r && R.r.gapRmsMM.toFixed(2)} mm`);
  ok(await page.evaluate(() => { const l = __app.settings.check.results.slice(-1)[0]; return l.kind === 'probeMarks' && l.pass && l.gapMM.length === 3; }), 'result saved with the accuracy checks');
  await shot('pass');

  // ---------- 2. the knee moved 3 mm (registration off): scope + probe both off the same way ----------
  await page.evaluate(() => { const T = __app.THREE; window.__real = new T.Matrix4().makeTranslation(0.0021, -0.0021, 0.0) .multiply(window.__truth); });
  await press('right', 'a-button');   // check again
  for (let i = 0; i < 3; i++) { await touch('right', i, TURNS[i]); await touch('left', i, TURNS[i]); }
  await press('right', 'a-button');
  R = await res();
  console.log('   ' + R.view.title + ' | ' + R.view.result.replace(/\n/g, ' | '));
  ok(R.r && !R.r.pass && R.r.cause === 'registration' && /registration is off/.test(R.r.advice), `knee moved 3 mm: FAIL, cause = registration (${R.r && R.r.cause})`);
  await page.evaluate(() => { window.__real = window.__truth.clone(); });

  // ---------- 3. probe tip calibration off by (2, −1.5, 2.5) mm: cause = probe, tip shift fixes it ----------
  await page.evaluate(() => { window.__probeErr = new __app.THREE.Vector3(0.002, -0.0015, 0.0025); });
  await press('right', 'a-button');
  for (let i = 0; i < 3; i++) { await touch('right', i, TURNS[i]); await touch('left', i, TURNS[i]); }
  ok(await page.evaluate(() => /scope [+−]/.test(__app.pcheck.row(0).right)), 'row shows the scope gap too');
  await press('right', 'a-button');
  R = await res();
  console.log('   ' + R.view.title + ' | ' + R.view.result.replace(/\n/g, ' | '));
  ok(R.r && !R.r.pass && R.r.cause === 'probe', `probe tip off: FAIL, cause = probe calibration (${R.r && R.r.cause})`);
  const err = Math.hypot(R.s.shiftMM[0] - 2, R.s.shiftMM[1] + 1.5, R.s.shiftMM[2] - 2.5);
  ok(R.s && R.s.ok && R.s.dirs === 3 && err < 0.8, `tip shift found (${R.s.shiftMM.map(x => x.toFixed(1)).join(', ')}) mm vs true (2, −1.5, 2.5): ${err.toFixed(2)} mm off`);
  await shot('probe-off');
  await page.evaluate(() => __app.panel.items.find(x => typeof x.label === 'function' && x.label() === 'Apply tip shift').onPress());
  ok(await page.evaluate(() => __app.settings.probe.adjMM.some(x => x) && __app.pcheck.shift.used), `tip shift applied to the fine adjust: ${await page.evaluate(() => JSON.stringify(__app.settings.probe.adjMM))} mm`);
  // the real probe still has the same error; the adjusted tip now matches it -> check again passes
  await page.evaluate(() => { window.__probeErr.sub(new __app.THREE.Vector3(...__app.settings.probe.adjMM).multiplyScalar(0.001)); });
  await press('right', 'a-button');
  for (let i = 0; i < 3; i++) await touch('left', i, TURNS[(i + 1) % 3]);
  await press('right', 'a-button');
  R = await res();
  ok(R.r && R.r.pass, `after the tip shift: PASS (gap RMS ${R.r && R.r.gapRmsMM.toFixed(2)} mm)`);

  // ---------- skip, buttons, web page box, reload ----------
  await press('right', 'a-button');
  await page.evaluate(() => __app.pcheck.skip());
  ok(await page.evaluate(() => __app.pcheck.cur === 1 && __app.pcheck.row(0).right === 'skipped'), 'Skip this spot: goes to spot 2');
  await page.evaluate(() => __app.panel.items.find(x => x.label === 'Back').onPress());
  ok(await page.evaluate(() => __app.menu.tab() === 'probe'), 'Back = Probe tab');
  await page.evaluate(() => __app.xr.exit());
  await sleep(800);
  ok(/probe landmarks (PASS|FAIL)/.test(await page.evaluate(() => document.getElementById('checkinfo').textContent)), 'web page "Accuracy check" box lists the probe landmark checks');
  await page.evaluate(() => __app.S.save());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  ok(await page.evaluate(() => __app.settings.check.results.filter(r => r.kind === 'probeMarks').length === 4), 'the 4 probe checks are kept after reload');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

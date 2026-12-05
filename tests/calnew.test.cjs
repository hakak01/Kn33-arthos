// Browser test (IWER Quest 3 emulator): v29.0 Calibration OLD / NEW (js/calnew.js). node tests/calnew.test.cjs <dir> <url>
// A simulated scope rod (true rounded-end centre TT + axis TA in the grip frame, radius 2 mm) does the NEW steps:
// 5 s swirl in dimple A, slide in the tube (trigger held = a test switch), check at A; then Compare rounds in NEW and OLD.
// The OLD calibration is saved 3 mm off: it must stay in the old key, untouched. Writes calnew-*.png (panel) into <dir>.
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
    fs.writeFileSync(path.join(S, `calnew-${name}.png`), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64')); };
  const labels = () => page.evaluate(() => __app.panel.items.map(x => (typeof x.label === 'function' ? x.label() : x.label)).join('|'));
  const press = re => page.evaluate(re => { const b = __app.panel.items.find(x => x.type === 'button' && new RegExp(re).test(typeof x.label === 'function' ? x.label() : x.label));
    if (b) b.onPress(); return !!b; }, re);
  const oldKey = () => page.evaluate(() => JSON.parse(localStorage.getItem('knee-mr-settings-v1')));
  const newKey = () => page.evaluate(() => JSON.parse(localStorage.getItem('knee-mr-calib-new-v1') || 'null'));

  await page.goto(PAGE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });

  // ---------- the truth (grip frame) + an OLD calibration 3 mm off + registration = identity + dots 3, 4, 6 ----------
  const TT = [0.01, -0.05, -0.16], TA0 = [0.06, -0.3, -0.95], n0 = Math.hypot(...TA0), TA = TA0.map(x => x / n0), PA = [0.25, 0.85, -0.45];
  await page.evaluate(({ TT, TA, PA }) => {
    const s = __app.settings;
    s.perf.auto = false; s.filter.on = false; s.probeFilter.on = false; s.track.guard = false;
    Object.assign(s.calib, { use: true, hasTip: true, tipM: [TT[0] + 0.003, TT[1], TT[2]], hasAxis: true, axis: TA, tipRmsMM: 0.8, axisErrDeg: 0.6, date: 'OLD-TEST' });
    Object.assign(s.reg, { has: true, R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0], method: 'dots', rmsMM: 0.5, maxMM: 0.8, n: 7, date: 'test', stamp: 1000, anchorId: '' });
    for (const [i, d] of [[3, [0.03, 0, 0]], [4, [-0.03, 0, 0]], [6, [0, -0.04, 0.01]]]) s.landmarks[`l${i}`] = { set: true, p: PA.map((x, k) => x + d[k]) };
    __app.S.changed(); __app.S.save(); __app.reg.reset();
  }, { TT, TA, PA });
  const old0 = await oldKey();
  ok(old0.calib.date === 'OLD-TEST' && (await newKey()) === null, 'OLD calibration saved; no NEW key yet');
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right && __app.xr.left, null, { timeout: 20000 });
  ok(true, 'entered MR');

  // ---------- driver: __aim.right = t => { gp, gq } = GRIP pose (the physical rod is TT / TA in it) ----------
  await page.evaluate(() => { const c = __dev.controllers.right; c.position.set(0.3, 0.9, -0.5); c.quaternion.set(0, 0, 0, 1);
    const l = __dev.controllers.left; l.position.set(-0.25, 1.3, -0.3); });
  await sleep(400);
  await page.evaluate(({ TT, TA, PA }) => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    const C0 = new T.Matrix4().compose(V(0.3, 0.9, -0.5), new T.Quaternion(), V(1, 1, 1));
    const Ginv = C0.clone().invert().multiply(__app.xr.right.grip.matrix.clone()).invert();
    const tt = V(...TT), ta = V(...TA), pa = V(...PA), base = new T.Quaternion().setFromAxisAngle(V(1, 0.3, 0).normalize(), 0.6);
    const qa = (ax, ang) => new T.Quaternion().setFromAxisAngle(ax.clone().normalize(), ang);
    const place = (point, local, q) => ({ gq: q, gp: point.clone().sub(local.clone().applyQuaternion(q)) });   // put a grip point on a room point
    window.__mode = 'park'; window.__goal = pa.clone(); window.__end = false; window.__held = false;
    __app.calNew.held = () => window.__held;   // the trigger hold (the laser may point at the panel in the emulator)
    const drive = t => {
      if (window.__mode === 'swirl') {   // 25° cone around dimple A, the rounded end centre stays in it
        const a = 2 * Math.PI * t / 1.7;
        return place(pa, tt, qa(V(Math.cos(a), Math.sin(a), 0), 0.44).multiply(base));
      }
      if (window.__mode === 'slide') {   // the rod slides ±20 mm in the tube (period 2 s) and rolls a little
        const q = base.clone().multiply(qa(ta, 0.15 * Math.sin(t))), D = ta.clone().applyQuaternion(base);
        return place(pa.clone().add(V(0, 0.05, 0)).addScaledVector(D, 0.02 * Math.sin(2 * Math.PI * t / 2)), tt, q);
      }
      if (window.__mode === 'touch') {   // rounded end centre (A) or the true end (dots) on __goal, another hand turn
        const q = qa(V(0, 1, 0.2), 0.3).multiply(base);
        return place(window.__goal, window.__end ? tt.clone().addScaledVector(ta, 0.002) : tt, q);
      }
      return { gp: V(0.3, 1.3, -0.3), gq: base };
    };
    const pos = V(), quat = new T.Quaternion(), scl = V();
    const loop = () => {
      const g = drive(performance.now() / 1000);
      new T.Matrix4().compose(g.gp, g.gq, V(1, 1, 1)).multiply(Ginv).decompose(pos, quat, scl);
      const c = __dev.controllers.right; c.position.set(pos.x, pos.y, pos.z); c.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      requestAnimationFrame(loop);
    };
    loop();
  }, { TT, TA, PA });

  // ---------- Calib tab: OLD page with the switch, then NEW ----------
  await page.evaluate(() => __app.menu.setTab('cal'));
  ok(/Calibration: OLD \(switch\)/.test(await labels()) && /Compare OLD vs NEW/.test(await labels()), 'OLD Calib page: "Calibration: OLD (switch)" + "Compare OLD vs NEW…"');
  await shot('old');
  await press('^Calibration: OLD');
  ok(await page.evaluate(() => __app.menu.tab() === 'calNew' && __app.calNew.isNew() && !__app.settings.calib.hasTip), 'switched to NEW: NEW page, NEW scope not calibrated yet');
  await sleep(500);
  ok((await oldKey()).calib.date === 'OLD-TEST' && (await newKey()).mode === 'new', 'old key keeps OLD; new key says mode NEW');
  ok(await page.evaluate(() => __app.rod.mode === 'manual'), 'NEW not calibrated: the rod uses the manual sliders');

  // ---------- step 1: tip, 5 s swirl ----------
  await page.evaluate(() => { window.__mode = 'swirl'; });
  await sleep(600);
  await page.evaluate(() => __app.xr.onRightTrigger());
  await sleep(5800);
  const t1 = await page.evaluate(() => ({ r: __app.calNew.result, c: __app.calNew.store.scope, a: __app.calNew.store.a, ph: __app.calNew.phase }));
  ok(t1.ph === 'result' && t1.r && t1.r.ok, `tip: stopped by itself after 5 s and accepted (${t1.r && t1.r.n} poses, RMS ${t1.r && t1.r.rmsMM && t1.r.rmsMM.toFixed(2)} mm)`);
  const eTip = t1.c.pivotTipM ? Math.hypot(...t1.c.pivotTipM.map((x, i) => x - TT[i])) * 1000 : 99;
  const eA = Math.hypot(...t1.a.room.map((x, i) => x - PA[i])) * 1000;
  ok(eTip < 1 && eA < 1, `tip: rounded end centre found within ${eTip.toFixed(2)} mm, dimple A within ${eA.toFixed(2)} mm`);
  ok(/ACCEPTED/.test(t1.r.text) && /mm RMS/.test(t1.r.text), 'tip: RMS shown in mm');
  await shot('tip');

  // ---------- step 2: axis, trigger held while sliding 3 times ----------
  await page.evaluate(() => __app.xr.onAButton());
  ok(await page.evaluate(() => __app.calNew.step === 'axis'), 'A -> step 2 (axis)');
  await page.evaluate(() => { window.__mode = 'slide'; });
  await sleep(500);
  await page.evaluate(() => { window.__held = true; __app.xr.onRightTrigger(); });
  await sleep(6300);
  await page.evaluate(() => { window.__held = false; });
  await sleep(700);
  const t2 = await page.evaluate(() => ({ r: __app.calNew.result, c: __app.settings.calib, rodTip: __app.rod.tipLocal().toArray(), mode: __app.rod.mode }));
  const ang = t2.r && t2.r.axis ? Math.acos(Math.min(1, t2.r.axis.reduce((s, x, i) => s + x * TA[i], 0))) * 180 / Math.PI : 99;
  ok(t2.r && t2.r.ok && ang < 1, `axis: accepted, ${ang.toFixed(2)}° from the true axis (${t2.r && t2.r.runs} slides, ${t2.r && Math.round(t2.r.travelMM)} mm)`);
  const trueEnd = TT.map((x, i) => x + TA[i] * 0.002);
  const eEnd = Math.hypot(...t2.c.tipM.map((x, i) => x - trueEnd[i])) * 1000;
  ok(t2.c.hasTip && t2.c.hasAxis && eEnd < 1, `true tip = pivot + 2 mm radius: ${eEnd.toFixed(2)} mm from the real rod end`);
  ok(t2.mode === 'calibrated' && Math.hypot(...t2.rodTip.map((x, i) => x - t2.c.tipM[i])) < 1e-4, 'the virtual scope rod is built from the NEW tip + axis');

  // ---------- step 3: session check at dimple A ----------
  await page.evaluate(() => __app.xr.onAButton());
  await page.evaluate(() => { window.__mode = 'touch'; window.__goal = new __app.THREE.Vector3(0.25, 0.85, -0.45); window.__end = false; });
  await sleep(500);
  await page.evaluate(() => __app.xr.onRightTrigger());
  await sleep(1200);
  const t3 = await page.evaluate(() => __app.calNew.result);
  ok(t3 && t3.ok && t3.mm < 1 && t3.grade === 'green' && /GREEN/.test(t3.text), `check at A: gap ${t3 && t3.mm && t3.mm.toFixed(2)} mm, green`);
  await page.evaluate(() => { window.__goal.x += 0.003; __app.calNew.go('check'); __app.xr.onRightTrigger(); });
  await sleep(1200);
  ok(await page.evaluate(() => __app.calNew.result.grade === 'amber'), 'check at A 3 mm off -> amber');
  await shot('new');

  // ---------- keys ----------
  await page.evaluate(() => __app.S.save());
  const k1 = await oldKey(), n1 = await newKey();
  ok(k1.calib.date === 'OLD-TEST' && Math.abs(k1.calib.tipM[0] - (TT[0] + 0.003)) < 1e-9, 'old key: OLD scope calibration untouched');
  ok(n1.scope.hasTip && n1.scope.hasAxis && Math.abs(n1.scope.tipM[0] - t2.c.tipM[0]) < 1e-9 && n1.a.has, 'new key: NEW scope calibration + dimple A');

  // ---------- OLD steps are blocked while NEW ----------
  await page.evaluate(() => __app.probeCal.trigger());
  ok(await page.evaluate(() => __app.menu.tab() === 'calNew' && __app.calNew.inst === 'probe' && !__app.probeCal.isRecording() && /old steps are off/.test(__app.calNew.msg)),
    'NEW: the old probe calibration is blocked and sends you to the NEW page (probe)');
  await page.evaluate(() => __app.calNew.setInst('scope'));

  // ---------- Compare: a round in NEW, then in OLD ----------
  const round = async () => {
    for (const [goal, end] of [[PA, false], [[PA[0] + 0.03, PA[1], PA[2]], true], [[PA[0] - 0.03, PA[1], PA[2]], true], [[PA[0], PA[1] - 0.04, PA[2] + 0.01], true]]) {
      await page.evaluate(({ goal, end }) => { window.__goal = new __app.THREE.Vector3(...goal); window.__end = end; }, { goal, end });
      await sleep(400);
      await page.evaluate(() => __app.xr.onRightTrigger());
      await sleep(1000);
    }
    return page.evaluate(() => __app.calNew.store.results[__app.calNew.store.results.length - 1]);
  };
  await press('^Compare');
  ok(await page.evaluate(() => __app.menu.tab() === 'calCompare'), 'Compare page open');
  const rN = await round();
  ok(rN && rN.mode === 'new' && rN.errMM.every(e => e >= 0 && e < 1), `Compare NEW: A + dots 3, 4, 6 = ${rN && rN.errMM.join(', ')} mm`);
  await press('^Calib: NEW');
  ok(await page.evaluate(() => !__app.calNew.isNew() && __app.menu.tab() === 'calCompare' && __app.settings.calib.date === 'OLD-TEST'), 'switched to OLD on the Compare page: OLD values live');
  await sleep(300);
  const rO = await round();
  ok(rO && rO.mode === 'old' && Math.abs(rO.errMM[0] - 3) < 0.6 && rO.meanMM > rN.meanMM + 1, `Compare OLD (3 mm off): ${rO && rO.errMM.join(', ')} mm, mean ${rO && rO.meanMM} > NEW ${rN && rN.meanMM}`);
  const sum = await page.evaluate(() => __app.calNew.cmpView().summary);
  ok(/OLD \d/.test(sum) && /NEW \d/.test(sum), 'summary line: ' + sum);
  await shot('compare');

  // ---------- reload in NEW: the mode and both calibrations come back ----------
  await page.evaluate(() => { __app.calNew.setMode('new'); __app.S.save(); });
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  const re = await page.evaluate(() => ({ n: __app.calNew.isNew(), d: __app.settings.calib.date, tab: __app.menu.tab(), rod: __app.rod.mode }));
  ok(re.n && re.d !== 'OLD-TEST' && re.tab === 'calNew' && re.rod === 'calibrated', `reload: NEW live (rod ${re.rod}), Calib tab = NEW page`);
  ok((await oldKey()).calib.date === 'OLD-TEST', 'reload: old key still OLD');
  await page.evaluate(() => __app.calNew.setMode('old'));
  ok(await page.evaluate(() => __app.settings.calib.date === 'OLD-TEST' && __app.menu.tab() === 'calNew' ? true : __app.settings.calib.date === 'OLD-TEST'), 'back to OLD after reload: OLD values live');

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' / ') : ''}`);
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });

// Browser test for session 3: dots on the scan (real taps), registration in MR with the IWER Quest 3 emulator.
// The scan is "placed" in the room at a known pose (the truth). A scripted right controller holds the calibrated
// rod tip on the dots / bone surface of that placed scan. The app must find the truth.
// Run: serve the repo (python3 -m http.server 8123), then
//   node tests/reg.test.cjs <dir with pkgs/three-0.176.0, pkgs/three-mesh-bvh-0.9.1, pkgs/iwer-2.8.0> http://localhost:8123/index.html
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const S = process.argv[2], PAGE = process.argv[3];
const IWER = fs.readFileSync(path.join(S, 'pkgs/iwer-2.8.0/package/build/iwer.min.js'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 1100 }, acceptDownloads: true });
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
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text()); });
  const shot = async name => {
    await page.evaluate(() => __app.panel.draw());
    const png = await page.evaluate(() => __app.panel.canvas.toDataURL('image/png'));
    fs.writeFileSync(path.join(S, `reg-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
  };
  const loaded = () => page.waitForFunction(() => document.getElementById('loading').hidden && __app.parts.touch.femur, null, { timeout: 60000 });

  await page.goto(PAGE);
  // the software-rendered emulator is slow: the session-4 scope view would halve its frame rate, so it is off here
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { __app.settings.scope.on = false; __app.S.changed(); });
  await loaded();
  // Phase 6: the emulator runs ~10 fps, so Auto speed would shrink the scope picture: off for the older tests
  await page.evaluate(() => { __app.settings.perf.auto = false; __app.S.changed(); __app.S.save(); });

  // ---------- 1. mark the dots on the scan with real taps ----------
  await page.click('#lmbox summary');
  // tap 7 spots spread over the knee as seen on screen (fractions of its screen box), like real dots
  const box = await page.evaluate(() => {
    const T = __app.THREE, { mesh } = __app.knee.meshes[0], pos = mesh.geometry.attributes.position, v = new T.Vector3();
    const r = __app.renderer.domElement.getBoundingClientRect();
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let k = 0; k < pos.count; k += 7) {
      v.fromBufferAttribute(pos, k).applyMatrix4(mesh.matrixWorld).project(__app.camera);
      const x = r.left + (v.x + 1) / 2 * r.width, y = r.top + (1 - v.y) / 2 * r.height;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return { x0, x1, y0, y1 };
  });
  const centre = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
  const fr = [[0.5, 0.12], [0.5, 0.3], [0.32, 0.45], [0.68, 0.45], [0.32, 0.65], [0.68, 0.65], [0.5, 0.85]];
  await page.click('#lmbuttons button:nth-child(1)'); // later dots are armed by themselves
  await page.evaluate(() => { document.getElementById('bottom').style.display = 'none'; }); // page box off the knee
  for (let k = 0; k < 7; k++) {
    for (let t = 0; t < 6; t++) {                   // a miss: move a little towards the centre and tap again
      const f = fr[k].map(x => 0.5 + (x - 0.5) * (1 - t * 0.15));
      await page.mouse.click(box.x0 + f[0] * (box.x1 - box.x0), box.y0 + f[1] * (box.y1 - box.y0));
      await sleep(80);
      if (await page.evaluate(k => __app.settings.landmarks['l' + (k + 1)].set, k)) break;
    }
  }
  await page.evaluate(() => { document.getElementById('bottom').style.display = ''; });
  let lm = await page.evaluate(() => {
    const L = __app.settings.landmarks, out = [];
    for (let i = 1; i <= 7; i++) {
      const p = L['l' + i];
      const c = p.set ? __app.knee.closest(p.p) : null;
      out.push({ set: p.set, onSurfMM: c ? Math.hypot(...c.map((x, k) => x - p.p[k])) * 1000 : null, p: p.p });
    }
    return out;
  });
  ok(lm.every(l => l.set), `7 taps mark dots 1–7 (${lm.filter(l => l.set).length} marked)`);
  ok(lm.every(l => l.onSurfMM !== null && l.onSurfMM < 0.05), 'every dot sits on the scan surface');
  const scaleTxt = await page.textContent('#lmscale');
  console.log('   ' + scaleTxt);
  ok(/dot 1 → 2 on the scan = [\d.]+ mm, ruler 50 mm/.test(scaleTxt), 'scale check line compares dot 1 → 2 with the 50 mm ruler');
  // a drag must not move a dot
  const before3 = lm[2].p;
  await page.click('#lmbuttons button:nth-child(3)');
  await page.mouse.move(centre.x - 35, centre.y - 40); await page.mouse.down();
  await page.mouse.move(centre.x + 20, centre.y - 10, { steps: 5 }); await page.mouse.up();
  const after3 = await page.evaluate(() => __app.settings.landmarks.l3.p);
  ok(JSON.stringify(before3) === JSON.stringify(after3), 'a drag turns the view and does not move the dot');
  await page.click('#lmbuttons button:nth-child(3)'); // disarm
  await page.screenshot({ path: path.join(S, 'reg-page-dots.png') });

  // ---------- 2. rod calibration (set directly, as found in session 2) ----------
  await page.evaluate(() => {
    const c = __app.settings.calib;
    Object.assign(c, { use: true, hasTip: true, tipM: [0.03, -0.06, -0.14], hasAxis: true, axis: [-0.0435, -0.3478, -0.9365], tipRmsMM: 1, axisErrDeg: 1 });
    __app.settings.filter.on = false;
    __app.S.changed();
  });

  // ---------- 3. enter MR; the real knee = the scan at a known room pose ----------
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting, null, { timeout: 20000 });
  await page.waitForFunction(() => __app.xr.right && __app.xr.left, null, { timeout: 10000 });
  ok(true, 'entered MR');
  // the emulator's grip is not at the controller pose we set: measure that offset once (grip = controller · G)
  await page.evaluate(() => { const c = __dev.controllers.right; c.position.set(0.3, 0.9, -0.5); c.quaternion.set(0, 0, 0, 1); });
  await sleep(400);
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    const C0 = new T.Matrix4().compose(V(0.3, 0.9, -0.5), new T.Quaternion(), V(1, 1, 1));
    const Ginv = C0.clone().invert().multiply(__app.xr.right.grip.matrix.clone()).invert();
    const q = new T.Quaternion().setFromAxisAngle(V(0.3, 1, -0.4).normalize(), 2.4);
    window.__truth = new T.Matrix4().compose(V(0.35, 0.8, -0.55), q, V(1, 1, 1)); // scan -> room
    const tipC = V(...__app.settings.calib.tipM);
    const hand = new T.Quaternion().setFromAxisAngle(V(1, 0, 0), -0.9);   // grip turned: rod pointing down and forward
    let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
    window.__room = p => V(...p).applyMatrix4(window.__truth);                // scan point -> room
    window.__target = null;  // room point the rod tip should touch
    window.__path = null;    // or a list of room points, one per frame (surface refine)
    window.__noiseMM = 0.2;
    const pos = V(), quat = new T.Quaternion(), scl = V();
    const loop = () => {
      const c = __dev.controllers.right;
      if (window.__path && window.__path.length) window.__target = window.__path.shift();
      if (window.__target) {
        const n = window.__noiseMM / 1000;
        const grip = new T.Matrix4().compose(window.__target.clone().sub(tipC.clone().applyQuaternion(hand)), hand, V(1, 1, 1));
        grip.multiply(Ginv).decompose(pos, quat, scl);               // controller pose that puts the grip there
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
  // wait until the app sees the rod tip at the target (the emulator updates on its own frames)
  const atTarget = () => page.waitForFunction(() => { const t = __app.reg.rawTip(); return t && window.__target && t.distanceTo(window.__target) < 0.001; }, null, { timeout: 10000 });
  const touchDot = async (i, errMM = [0, 0, 0]) => {
    await page.evaluate(([i, e]) => { window.__path = null; window.__target = window.__room(__app.settings.landmarks['l' + i].p).add(new __app.THREE.Vector3(...e).multiplyScalar(0.001)); }, [i, errMM]);
    await atTarget();
    await press('trigger');
    await sleep(900);
  };
  const R = () => page.evaluate(() => ({ step: __app.reg.step, cur: __app.reg.cur, msg: __app.reg.msg, touched: __app.reg.touched.size,
    reg: __app.settings.reg, view: __app.reg.view(), status: __app.reg.status }));
  // pose error of the drawn knee vs the truth: worst of the 7 dots (mm) and angle (deg)
  const poseErr = () => page.evaluate(() => {
    const T = __app.THREE, m = __app.knee.model; m.updateMatrixWorld(true);
    let mm = 0;
    for (let i = 1; i <= 7; i++) {
      const p = __app.settings.landmarks['l' + i].p;
      mm = Math.max(mm, new T.Vector3(...p).applyMatrix4(m.matrixWorld).distanceTo(window.__room(p)) * 1000);
    }
    const q1 = new T.Quaternion(), q2 = new T.Quaternion();
    m.matrixWorld.decompose(new T.Vector3(), q1, new T.Vector3()); window.__truth.decompose(new T.Vector3(), q2, new T.Vector3());
    return { mm, deg: q1.angleTo(q2) * 180 / Math.PI };
  });

  // ---------- 4. touch the dots ----------
  await page.evaluate(() => __app.menu.setTab('reg'));
  let r = await R();
  ok(r.step === 'dots' && r.cur === 1, 'Register tab starts at dot 1');
  await shot('start');
  // moving during the hold is refused
  await page.evaluate(() => { window.__target = window.__room(__app.settings.landmarks.l1.p); });
  await atTarget();
  await page.evaluate(() => { const a = window.__target.clone(); window.__path = Array.from({ length: 200 }, (_, k) => a.clone().add(new __app.THREE.Vector3(0.001 * (k % 80 < 40 ? k % 80 : 80 - k % 80), 0, 0))); });   // slides back and forth (a jump would be a tracking glitch)
  await press('trigger');                     // pressed while the tip slips (1 mm per frame, back and forth)
  await page.waitForFunction(() => __app.reg.phase === 'ready', null, { timeout: 10000 });
  await page.evaluate(() => { window.__path = null; });
  r = await R();
  ok(r.touched === 0 && /moved/.test(r.msg), `moving the tip while recording is refused: "${r.msg}"`);
  await page.evaluate(() => __app.reg.startOver());   // clean start for the next checks
  // dots 1–6 with small touch errors, then skip 7 -> fit with 6
  const errs = [[0.5, -0.3, 0.2], [-0.4, 0.3, 0.1], [0.2, 0.5, -0.4], [-0.3, -0.2, 0.5], [0.4, 0.1, -0.3], [-0.2, -0.4, -0.2], [0.3, 0.3, 0.3]];
  for (let i = 1; i <= 6; i++) await touchDot(i, errs[i - 1]);
  r = await R();
  ok(r.touched === 6 && r.cur === 7, `dots 1–6 recorded, now dot 7 (${r.msg})`);
  await shot('dots');
  await page.evaluate(() => __app.reg.skip());
  r = await R();
  ok(r.step === 'result' && r.reg.has && r.reg.n === 6, `skip dot 7 -> fit with 6 dots, RMS ${r.reg.rmsMM} mm`);
  // touch dot 7 again from its row -> fit with 7
  await page.evaluate(() => __app.reg.selectDot(7));
  await touchDot(7, errs[6]);
  r = await R();
  console.log('   ' + r.view.result.replace(/\n/g, ' | '));
  ok(r.step === 'result' && r.reg.n === 7 && r.reg.rmsMM < 1, `fit with 7 dots: RMS ${r.reg.rmsMM} mm, worst ${r.reg.maxMM} mm`);
  ok(r.reg.errMM.every(e => e >= 0 && e < 1.5), `error per dot: ${r.reg.errMM.join(', ')} mm`);
  ok(Math.abs(r.reg.scale - 1) < 0.02, `scan size check ${((r.reg.scale - 1) * 100).toFixed(2)} %`);
  await sleep(300);
  let pe = await poseErr();
  // (test dots are only 30–70 mm apart, real ones ~150 mm: the angle is less certain here than on the real knee)
  ok(pe.mm < 1 && pe.deg < 1.5, `knee drawn on the "real" knee: worst dot ${pe.mm.toFixed(2)} mm, ${pe.deg.toFixed(2)}°`);
  ok(await page.evaluate(() => __app.knee.group.visible), 'knee shown (see-through) after the fit');
  await shot('result');

  // live line: tip on a bone surface point (not a dot) reads ~0 mm (the scanned femur the scope shows)
  await page.evaluate(() => {
    const g = __app.parts.touch.femur, v = g.index.array[3000];
    window.__target = window.__room([g.attributes.position.getX(v), g.attributes.position.getY(v), g.attributes.position.getZ(v)]);
  });
  await atTarget();
  await sleep(300);
  r = await R();
  console.log('   live: ' + r.view.live);
  ok(/Tip to bone surface: [0-9.]+ mm/.test(r.view.live) && parseFloat(r.view.live.match(/([0-9.]+) mm/)[1]) < 2.5, 'live "tip to bone surface" reads under 2.5 mm on the bone (dots-only fit)');

  // anchor saved?
  await sleep(500);
  r = await R();
  ok(!!r.reg.anchorId && r.reg.relQ.some(x => x !== 0), `anchor at the knee saved (${r.reg.anchorId.slice(0, 8)}…)`);

  // ---------- 5. point refine after a poor dot fit (2 mm touch errors) ----------
  await page.evaluate(() => __app.reg.startOver());
  const big = [[2, -1.5, 1], [-1.8, 1, 1.2], [1.5, 2, -1], [-2, -1, 1.5], [1, 1.8, -2], [-1.5, -2, -1], [2, 1, 1.5]];
  for (let i = 1; i <= 7; i++) await touchDot(i, big[i - 1]);
  r = await R();
  const peDots = await poseErr();
  console.log(`   dots-only fit with 2 mm touch errors: RMS ${r.reg.rmsMM} mm, knee off by up to ${peDots.mm.toFixed(2)} mm, ${peDots.deg.toFixed(2)}°`);
  await press('a-button');                   // result -> point refine
  r = await R();
  ok(r.step === 'surface' && /Point refine/.test(r.view.title), 'A opens point refine');
  // 34 points on the scanned femur and tibia (the "real" bone), one trigger press each (0.5 s still)
  const pts = await page.evaluate(() => {
    const out = []; let seed = 9; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (const [k, n] of [['femur', 18], ['tibia', 16]]) {
      const g = __app.parts.touch[k], I = g.index.array, P = g.attributes.position;
      for (let i = 0; i < n; i++) { const v = I[3 * Math.floor(rnd() * I.length / 3)]; out.push([P.getX(v), P.getY(v), P.getZ(v)]); }
    }
    return out;
  });
  const touchPoint = async p => {
    await page.evaluate(p => { window.__path = null; window.__target = window.__room(p); }, p);
    await atTarget();
    await press('trigger');
    await page.waitForFunction(() => __app.reg.phase === 'ready', null, { timeout: 10000 });
  };
  for (const p of pts.slice(0, 10)) await touchPoint(p);
  r = await R();
  ok(r.view.a === '' && /Point refine · 10 points/.test(r.view.title), `10 points: too few to fit yet ("${r.view.text.slice(-24)}")`);
  await page.evaluate(() => __app.reg.redoPrev());   // "Undo point"
  ok((await page.evaluate(() => __app.reg.surf.length)) === 9, '"Undo point" drops the last point');
  for (const p of pts.slice(9)) await touchPoint(p);
  r = await R();
  console.log('   ' + r.view.text.replace(/\n/g, ' | '));
  ok(r.view.title === 'Point refine · 34 points' && /femur \d+ · tibia \d+/.test(r.view.text) && r.view.a === 'Fit 34 points (A)', 'counter: 34 points, per bone; A = fit');
  await press('a-button');                   // fit
  await sleep(300);
  r = await R();
  const ref = await page.evaluate(() => { const f = __app.reg.refine; return f && { ok: f.ok, b: f.beforeMeanMM, a: f.afterMeanMM, used: f.used, n: f.n, ms: f.ms, fe: f.femurMM, ti: f.tibiaMM }; });
  console.log('   ' + r.view.text.replace(/\n/g, ' | ') + ` (ICP ${ref && ref.ms.toFixed(0)} ms)`);
  ok(r.step === 'refined' && ref && ref.ok && ref.a < ref.b && ref.a < 0.5 && ref.used >= 30, `point refine: mean ${ref.b.toFixed(2)} → ${ref.a.toFixed(2)} mm, ${ref.used}/${ref.n} points`);
  ok(ref.fe >= 0 && ref.ti >= 0 && ref.fe < 0.5 && ref.ti < 0.5, `mean error femur points ${ref.fe.toFixed(2)} mm, tibia points ${ref.ti.toFixed(2)} mm`);
  await shot('refined');
  await press('a-button');                   // keep refined
  await sleep(300);
  r = await R();
  const peRef = await poseErr();
  ok(r.reg.method === 'dots + points' && r.step === 'result' && r.reg.surfN >= 30 && r.reg.surfFemurMM >= 0, 'A keeps the refined fit (saved with per-bone errors)');
  ok(peRef.mm < peDots.mm && peRef.mm < 1, `refined knee closer to the truth: ${peDots.mm.toFixed(2)} → ${peRef.mm.toFixed(2)} mm (${peRef.deg.toFixed(2)}°)`);
  await shot('result-refined');
  for (const t of ['cal', 'smooth', 'rod']) { await page.evaluate(t => __app.menu.setTab(t), t); await shot('tab-' + t); }
  await page.evaluate(() => __app.menu.setTab('reg'));

  // knee look button cycles see-through -> solid -> off -> see-through
  const looks = [];
  for (let k = 0; k < 3; k++) { await page.evaluate(() => __app.menu.panel.items.find(it => typeof it.label === 'function' && /^Knee:/.test(it.label())).onPress()); looks.push(await page.evaluate(() => `${__app.settings.kneeLook}/${__app.knee.group.visible}`)); }
  ok(looks.join(' ') === 'solid/true off/false see/true', `knee look cycles: ${looks.join(' ')}`);

  // ---------- 6. leave MR, come back: knee found again by its anchor ----------
  const savedT = await page.evaluate(() => __app.knee.model.matrixWorld.toArray());
  await page.evaluate(() => __app.xr.exit());
  await page.waitForFunction(() => !__app.renderer.xr.isPresenting);
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting, null, { timeout: 20000 });
  await sleep(1000);
  r = await R();
  const back = await page.evaluate(m => { const a = __app.knee.model.matrixWorld.toArray(); return Math.max(...a.map((x, k) => Math.abs(x - m[k]))) * 1000; }, savedT);
  ok(r.status === 'anchor' && back < 0.1 && r.step === 'result', `new MR session: knee restored by the anchor (status ${r.status}, moved ${back.toFixed(3)} mm)`);
  await page.evaluate(() => __app.xr.exit());
  await page.waitForFunction(() => !__app.renderer.xr.isPresenting);

  // ---------- 7. reload, export, clear, import ----------
  await page.reload();
  await loaded();
  r = await R();
  const info = await page.textContent('#reginfo');
  console.log('   page: ' + info);
  ok(r.reg.has && r.reg.method === 'dots + points' && /Registered/.test(info) && /Point refine/.test(info), 'registration loaded after reload');
  ok(await page.evaluate(() => __app.settings.landmarks.l7.set && __app.landmarks.markers.every(m => m.g.visible)), 'dots and their markers loaded after reload');
  await page.click('#rodbox summary');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnExport')]);
  const file = path.join(S, 'reg-export.json');
  await dl.saveAs(file);
  const exp = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(exp.landmarks.l1.set && exp.reg.has && exp.reg.errMM.length === 7, 'Export JSON includes the dots and the registration');
  await page.click('#lmbox summary');
  page.once('dialog', d => d.accept());
  await page.click('#btnClearReg');
  ok(await page.evaluate(() => !__app.settings.reg.has && __app.reg.T === null), 'Clear registration');
  page.once('dialog', d => d.accept());
  await page.click('#btnLmClear');
  ok(await page.evaluate(() => !__app.settings.landmarks.l1.set), 'Clear dots');
  await page.setInputFiles('#fileImport', file);
  await page.waitForFunction(() => __app.settings.reg.has, null, { timeout: 5000 }).catch(() => {});
  ok(await page.evaluate(() => __app.settings.reg.has && __app.settings.landmarks.l7.set && __app.reg.T !== null), 'Import JSON brings dots and registration back');
  await page.screenshot({ path: path.join(S, 'reg-page.png') });

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' / ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

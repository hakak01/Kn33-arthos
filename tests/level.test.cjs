// Browser test (IWER Quest emulator), v24.0: box mode knee positions with the condyles LEVEL (default): at 90° both condyles
// sit on the tibia (the scan has the lateral one lifted), the menisci are squashed out of the femur where it presses on them,
// the switch on the Knee position page, figure-of-4 hint (v25.0: cut a LOW hole), saved after reload, as-scanned mode unchanged.
// Run: python3 -m http.server 8123 &  node tests/level.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const S = process.argv[2], PAGE = process.argv[3];
const IWER = fs.readFileSync(path.join(S, 'pkgs/iwer-2.8.0/package/build/iwer.min.js'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  await ctx.route('https://cdn.jsdelivr.net/npm/**', r => {
    const m = new URL(r.request().url()).pathname.match(/^\/npm\/([^@]+)@([^/]+)\/(.*)$/);
    const dir = m && path.join(S, 'pkgs', `${m[1]}-${m[2]}`, 'package');
    if (!dir || !fs.existsSync(dir)) return r.continue();
    r.fulfill({ path: path.join(dir, m[3]), contentType: 'application/javascript' });
  });
  await ctx.addInitScript(IWER + `;window.__dev = new IWER.XRDevice(IWER.metaQuest3); __dev.installRuntime({ forceInstall: true });`);
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text()); });
  await page.goto(PAGE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const start = async () => {
    await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
    await page.evaluate(() => { __app.settings.scope.on = false; __app.settings.perf.auto = false; __app.S.changed(); });
    await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
    await page.waitForFunction(() => __app.parts.atlas && __app.parts.atlasSdf && __app.parts.boneSdf, null, { timeout: 90000 });
  };
  const enter = async () => {
    await page.click('#btnEnter');
    await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right && __app.xr.left, null, { timeout: 20000 });
    await page.evaluate(() => {   // TOP hole 48 mm above AL, a little to the side and back (not straight above)
      const c = __app.settings.box.cal; c.has = true; c.al = [-0.024, 1.2, -0.5]; c.am = [0.024, 1.2, -0.5]; c.top = [-0.02, 1.248, -0.48]; c.nFront = [0, 0, -1];
      __app.box.newAnchor(false); __app.box.frame = null; __app.box.useSaved();
    });
    await page.waitForFunction(() => __app.kneePose.model || __app.kneePose.err, null, { timeout: 30000 });
    await page.waitForFunction(() => __app.box.kneeT() && __app.reg.T && !__app.kneePose.moving(), null, { timeout: 20000 });
    await sleep(500);
  };
  await start();
  ok(await page.evaluate(() => __app.settings.box.pose.level === true), 'default: condyles LEVEL');
  await page.evaluate(() => { __app.settings.box.on = true; __app.S.changed(); });
  await enter();
  // gaps (mm) femoral cartilage -> tibial cartilage per side, and the deepest meniscus vertex inside the moved femur
  const state = () => page.evaluate(() => {
    const P = __app.parts, B = P.boneSdf.fields, f = P.femInv.elements, r = __app.kneePose.res;
    const inF = (x, y, z) => B.femur.dist(f[0] * x + f[4] * y + f[8] * z + f[12], f[1] * x + f[5] * y + f[9] * z + f[13], f[2] * x + f[6] * y + f[10] * z + f[14]);
    const deep = {};
    for (const k of ['medial_meniscus', 'lateral_meniscus']) {
      const a = P.atlasMeshes[k].geometry.attributes.position.array; let d = Infinity, n = 0;
      for (let i = 0; i < a.length; i += 3) { const di = inF(a[i], a[i + 1], a[i + 2]); d = Math.min(d, di); if (di < -0.0001) n++; }
      deep[k] = d * 1000; deep[k + 'In'] = 100 * n / (a.length / 3);
    }
    const same = k => { const a = P.atlasMeshes[k].geometry.attributes.position.array, b = P.menShape(k); let mx = 0; for (let i = 0; i < a.length; i++) mx = Math.max(mx, Math.abs(a[i] - b[i])); return mx * 1000; };
    return { posed: P.posed, gm: r && r.gapMM.med, gl: r && r.gapMM.lat, flex: r && r.flexDeg, squashed: P.menSquashCount || 0, deep,
      menChangeMM: { m: same('medial_meniscus'), l: same('lateral_meniscus') }, text: __app.kneePose.text(), model: !!__app.kneePose.model };
  });
  let s = await state();
  console.log('   90° LEVEL: ' + s.text);
  ok(s.posed && Math.abs(s.flex - 86) < 4, `90° LEVEL: femur turned back on the tibia (flexion ${s.flex.toFixed(1)}°)`);
  ok(Math.abs(s.gm - s.gl) < 0.3 && s.gl < 4, `90° LEVEL: both condyles on the tibia (cartilage gaps medial ${s.gm.toFixed(2)} / lateral ${s.gl.toFixed(2)} mm; scan: lateral ~8.6 mm)`);
  ok(s.squashed > 0 && s.deep.medial_meniscus > -0.5 && s.deep.lateral_meniscus > -0.5 && s.deep.medial_meniscusIn < 1 && s.deep.lateral_meniscusIn < 1,
    `menisci squashed out of the femur: ${s.squashed} vertices pushed, left inside > 0.1 mm: ${s.deep.medial_meniscusIn.toFixed(2)} / ${s.deep.lateral_meniscusIn.toFixed(2)} % ` +
    `(deepest ${s.deep.medial_meniscus.toFixed(2)} / ${s.deep.lateral_meniscus.toFixed(2)} mm; before: up to ~2 mm in)`);
  ok(s.menChangeMM.l <= 7 && s.menChangeMM.l > 0.5, `lateral meniscus moved at most 7 mm (5 mm down + out of a steep side) (${s.menChangeMM.l.toFixed(2)} mm)`);

  // figure-of-4 from level: lateral opens by the slider (4 mm); hint about the TOP hole (this box's TOP is not straight above AL)
  await page.evaluate(() => __app.kneePose.set('fig4'));
  await sleep(300);
  await page.waitForFunction(() => !__app.kneePose.moving(), null, { timeout: 20000 });
  await sleep(300);
  s = await state();
  const hint = await page.evaluate(() => __app.box.fig4Text());
  const side = await page.evaluate(() => __app.box.kneeT().sideDeg);
  console.log('   ' + hint);
  ok(Math.abs(s.gl - s.gm - 4) < 0.3, `figure-of-4: lateral opens 4 mm from level (medial ${s.gm.toFixed(2)} / lateral ${s.gl.toFixed(2)} mm)`);
  ok(side > 15 && /Cut a LOW hole 4\.\d cm straight below AL/.test(hint), `figure-of-4 hint: knee ${side.toFixed(0)}° from lying on its side, tells to cut a LOW hole (v25.0)`);
  await page.evaluate(() => { const c = __app.settings.box.cal; c.top = [-0.024, 1.248, -0.5]; __app.box.newAnchor(false); __app.box.frame = null; __app.box.useSaved(); });
  await sleep(1500);
  const hint2 = await page.evaluate(() => __app.box.fig4Text());
  ok(/lies on its lateral side/.test(hint2), 'TOP hole straight above AL: "' + hint2 + '"');
  await page.evaluate(() => __app.kneePose.set('flex90'));
  await sleep(300);
  await page.waitForFunction(() => !__app.kneePose.moving(), null, { timeout: 20000 });

  // the switch: AS SCANNED = the old behaviour (nothing moved at 90°, menisci as built)
  await page.evaluate(() => __app.kneePose.setLevel(false));
  await page.waitForFunction(() => __app.kneePose.model && !__app.kneePose.moving(), null, { timeout: 30000 });
  await sleep(800);
  s = await state();
  ok(!s.posed && s.menChangeMM.m === 0 && s.menChangeMM.l === 0, 'Condyles AS SCANNED: femur as scanned at 90°, menisci back as they were');
  // panel: the Knee position page shows the switch
  await page.evaluate(() => { __app.menu.setTab ? __app.menu.setTab('boxPos') : null; });
  const label = await page.evaluate(() => { const it = (__app.menu.pages && __app.menu.pages.boxPos) || []; const b = it.find(x => typeof x.label === 'function' && /Condyles/.test(x.label())); return b ? b.label() : null; });
  ok(!!label && /AS SCANNED/.test(label), 'panel button: ' + label);
  // saved: reload keeps AS SCANNED; then LEVEL again
  await page.evaluate(() => __app.S.save && __app.S.save());
  await page.reload();
  await start();
  ok(await page.evaluate(() => __app.settings.box.pose.level === false), 'after reload: AS SCANNED kept');
  await page.evaluate(() => __app.kneePose.setLevel(true));
  await enter();
  s = await state();
  ok(s.posed && Math.abs(s.gm - s.gl) < 0.3, `LEVEL again after reload (gaps ${s.gm.toFixed(2)} / ${s.gl.toFixed(2)} mm)`);
  // box mode off: everything back as scanned
  await page.evaluate(() => { __app.settings.box.on = false; __app.S.changed(); });
  await sleep(1500);
  s = await state();
  ok(!s.posed && s.menChangeMM.m === 0 && s.menChangeMM.l === 0, 'box mode off: femur and menisci as scanned (Sawbones mode unchanged)');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

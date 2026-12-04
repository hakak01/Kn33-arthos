// Browser test (IWER Quest emulator): box mode step 3, knee positions (js/kneepose.js, js/posemath.js, js/parts.js setPose).
// Box mode on, box calibrated by hand (holes 48 mm apart), atlas knee placed. Checks: the scan = 90°, extension, valgus,
// figure-of-4 (+ the whole knee turns in the box), animation, stop rule / cartilage on the moved femur, soft tissue and
// ligaments follow, tour target follows the femur, left thumbstick press, sliders, saved position after reload, box off.
// Writes pose-*.png (panel). Run: python3 -m http.server 8123 &  node tests/pose.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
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
  await start();
  ok(await page.evaluate(() => !!__app.parts.boneSdf.fields.femur && !!__app.parts.boneSdf.fields.tibia), 'split bone fields loaded (femur, tibia)');
  // v24.0: these checks are for the knee AS SCANNED (condyles not levelled); tests/level.test.cjs checks the LEVEL default
  await page.evaluate(() => { __app.settings.box.on = true; __app.settings.box.pose.level = false; __app.S.changed(); });
  const enter = async () => {
    await page.click('#btnEnter');
    await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right && __app.xr.left, null, { timeout: 20000 });
    await page.evaluate(() => {
      const c = __app.settings.box.cal; c.has = true; c.al = [-0.024, 1.2, -0.5]; c.am = [0.024, 1.2, -0.5]; c.top = [-0.02, 1.248, -0.48]; c.nFront = [0, 0, -1];
      __app.box.newAnchor(false); __app.box.frame = null; __app.box.useSaved();
    });
  };
  await enter();
  await page.waitForFunction(() => __app.kneePose.model || __app.kneePose.err, null, { timeout: 30000 });
  await page.waitForFunction(() => __app.box.kneeT() && __app.reg.T, null, { timeout: 20000 });   // the knee placed in the box (the model can be ready first)
  const M0 = await page.evaluate(() => { const m = __app.kneePose.model; return { err: __app.kneePose.err, rest: m && m.restFlex, rm: m && m.centre.m.r * 1000, rl: m && m.centre.l.r * 1000, pat: !!(m && m.pat), text: __app.kneePose.text() }; });
  ok(!M0.err && M0.rest > 75 && M0.rest < 100, `model on the atlas: scan flexion ${M0.rest && M0.rest.toFixed(1)}°, condyle circles ${M0.rm && M0.rm.toFixed(1)} / ${M0.rl && M0.rl.toFixed(1)} mm, patella tendon ${M0.pat ? 'found' : 'MISSING'}`);
  ok(await page.evaluate(() => !__app.parts.posed && __app.settings.box.pose.id === 'flex90'), '90° position = the scan (nothing moved): ' + M0.text);
  const regBefore = await page.evaluate(() => JSON.stringify(__app.reg.T));

  // helper: go to a position and wait until it has arrived
  const go = async id => {
    await page.evaluate(i => __app.kneePose.set(i), id);
    await sleep(300);
    await page.waitForFunction(() => !__app.kneePose.moving(), null, { timeout: 20000 });
    await sleep(300);
    return page.evaluate(() => { const r = __app.kneePose.res; return { posed: __app.parts.posed, flex: r && r.flexDeg, open: r && r.openMM, gm: r && r.gapMM.med, gl: r && r.gapMM.lat,
      tendon: r && r.tendonErrMM, text: __app.kneePose.text(), turn: __app.kneePose.turn }; });
  };

  // ---- extension: animation, femur moves, tibia stays
  // count the in-between frames of the move (the emulator draws ~2 frames a second, the move takes ~1 s)
  await page.evaluate(() => { const k = __app.kneePose, orig = k.solve.bind(k); window.__mid = [];
    k.solve = (prm, fast) => { if (fast) __mid.push({ flex: prm.flex, text: k.text() }); return orig(prm, fast); }; });
  let r = await go('ext');
  const mid = await page.evaluate(() => __mid);
  ok(mid.length > 0 && mid.every(x => x.flex > 0 && x.flex < 86) && /moving/.test(mid[0].text),
    `position change is animated: ${mid.length} in-between frame(s), e.g. ${mid[0] ? mid[0].flex.toFixed(0) + '° "' + mid[0].text + '"' : '-'}`);
  ok(r.posed && Math.abs(r.flex) < 4, `extension: flexion ${r.flex.toFixed(1)}° — ${r.text}`);
  ok(Math.abs(r.open) < 0.5 && Math.abs(r.tendon) < 0.5, `extension: compartments balanced like the scan (gaps ${r.gm.toFixed(2)} / ${r.gl.toFixed(2)} mm), tendon length kept`);
  const ext = await page.evaluate(() => {
    const P = __app.parts, A = P.atlasMeshes, T = __app.THREE, I = new T.Matrix4();
    const pos = A.femoral_cartilage.geometry.attributes.position, hd = [], cd = [], back = [];
    for (let i = 0; i < pos.count; i += Math.floor(pos.count / 40)) {
      const v = new T.Vector3().fromBufferAttribute(pos, i), p = v.clone().applyMatrix4(P.femMat);
      hd.push(Math.abs(__app.scope.hardDist(p.x, p.y, p.z)) * 1000); cd.push(P.cartilageDist(p.toArray()) * 1000);
      const q = P.restPoint(p.x, p.y, p.z); back.push(Math.hypot(q[0] - v.x, q[1] - v.y, q[2] - v.z) * 1000);
    }
    const med = a => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
    // soft tissue + ACL: vertices near the femur moved, near the tibia not
    const soft = Object.values(P.soft.meshes)[0], f = soft.userData.follow;
    let movF = 0, movT = 0;
    if (f) { const a = soft.geometry.attributes.position.array; for (let i = 0; i < f.w.length; i++) { const d = Math.hypot(a[3 * i] - f.base[3 * i], a[3 * i + 1] - f.base[3 * i + 1], a[3 * i + 2] - f.base[3 * i + 2]);
      if (f.w[i] > 0.95) movF = Math.max(movF, d); if (f.w[i] < 0.002) movT = Math.max(movT, d); } }
    // ACL (moved by js/acl.js since v27.0, as built in __app.acl.atlasBase): its femoral end follows the femur
    const aclMoved = () => { const a = A.acl.geometry.attributes.position.array, b = __app.acl.atlasBase || (A.acl.userData.follow || {}).base;
      let m = 0; if (b) for (let i = 0; i < b.length; i += 3) m = Math.max(m, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2])); return m * 1000; };
    // tour stop on the femur (no 'follows', femur weight ~1) follows the femur
    const tour = __app.tour; let tourOK = null;
    for (let i = 0; i < 9 && tourOK === null; i++) { const st = tour.point(i, 0), rest = __app.STOPS ? null : null;
      const q = __app.parts.restPoint(...st); if (P.femurW(...q) > 0.95) { const e = new T.Vector3(...q).applyMatrix4(P.femMat); tourOK = Math.hypot(e.x - st[0], e.y - st[1], e.z - st[2]) * 1000; } }
    return { hd: med(hd), cd: med(cd), back: med(back), backMax: Math.max(...back), femMoved: !A.femur.matrix.equals(I), tibStill: A.tibia.matrix.equals(I), patMoved: !A.patella.matrix.equals(P.patSlider()),
      movF: movF * 1000, movT: movT * 1000, acl: aclMoved() > 1 && !!(A.pcl && A.pcl.userData.follow), tourOK };
  });
  ok(ext.femMoved && ext.tibStill && ext.patMoved, 'femur and patella moved, tibia did not');
  ok(ext.hd < 0.3 && ext.cd < 0.3, `stop rule + cartilage check follow the moved femur (median ${ext.hd.toFixed(2)} / ${ext.cd.toFixed(2)} mm at its cartilage)`);
  ok(ext.back < 0.01, `posed femur point -> back to as built (soft tissue fields): median ${ext.back.toFixed(3)} mm (worst ${ext.backMax.toFixed(1)} mm, at the femur–tibia contact)`);
  ok(ext.movF > 5 && ext.movT < 0.2 && ext.acl, `soft tissue follows: near the femur moved ${ext.movF.toFixed(0)} mm, near the tibia ${ext.movT.toFixed(2)} mm; ACL / PCL stretch`);
  ok(ext.tourOK !== null && ext.tourOK < 0.01, `tour target on the femur follows it (${ext.tourOK === null ? 'none found' : ext.tourOK.toFixed(3) + ' mm'})`);
  ok(await page.evaluate(b => JSON.stringify(__app.reg.T) === b, regBefore), 'the knee in the box (tibia) did not move');
  await page.evaluate(() => __app.menu.setTab('boxPos')); await sleep(600);
  const shot = async name => { await page.evaluate(() => __app.panel.draw && __app.panel.draw());
    const d = await page.evaluate(() => { const c = __app.panel.canvas || (__app.panel.mesh.material.map && __app.panel.mesh.material.map.image); return c && c.toDataURL ? c.toDataURL('image/png') : null; });
    if (d) fs.writeFileSync(path.join(S, name), Buffer.from(d.split(',')[1], 'base64')); };
  await shot('pose-ext.png');

  // ---- valgus at 25°: medial opens 4 mm
  r = await go('valgus');
  ok(Math.abs(r.flex - 25) < 3 && Math.abs(r.open - 4) < 0.3, `valgus: flexion ${r.flex.toFixed(1)}°, medial open ${r.open.toFixed(2)} mm (gaps ${r.gm.toFixed(2)} / ${r.gl.toFixed(2)})`);
  await page.evaluate(() => { __app.settings.box.pose.valgusMM = 6; __app.S.changed(); });
  await sleep(300); await page.waitForFunction(() => !__app.kneePose.moving(), null, { timeout: 20000 }); await sleep(300);
  r = await page.evaluate(() => ({ open: __app.kneePose.res.openMM }));
  ok(Math.abs(r.open - 6) < 0.3, `slider 6 mm: medial open ${r.open.toFixed(2)} mm`);

  // ---- figure-of-4: lateral opens, the whole knee turns about AL so AM is under TOP
  r = await go('fig4');
  const f4 = await page.evaluate(() => { const p = __app.box.kneeT(); return { topErr: p.topErrMM, turnDeg: p.turnDeg, am: p.portals.am, top: __app.box.frame.holes.top.p }; });
  ok(Math.abs(r.open + 4) < 0.3 && r.turn === 1, `figure-of-4: lateral open ${(-r.open).toFixed(2)} mm, knee turned ${f4.turnDeg.toFixed(0)}°`);
  ok(f4.topErr < 1, `figure-of-4: AM portal on the line from AL to the TOP hole (${f4.topErr.toFixed(2)} mm)`);
  ok(await page.evaluate(b => JSON.stringify(__app.reg.T) !== b, regBefore), 'figure-of-4: the knee pose in the room changed (turned)');
  await shot('pose-fig4.png');

  // ---- left thumbstick press = next position (fig4 -> 90°), back to the scan exactly
  await page.evaluate(() => __dev.controllers.left.updateButtonValue('thumbstick', 1)); await sleep(400);
  await page.evaluate(() => __dev.controllers.left.updateButtonValue('thumbstick', 0)); await sleep(300);
  ok(await page.evaluate(() => __app.settings.box.pose.id === 'flex90'), 'left thumbstick press: next position (figure-of-4 -> 90°)');
  await page.waitForFunction(() => !__app.kneePose.moving(), null, { timeout: 20000 }); await sleep(300);
  ok(await page.evaluate(b => !__app.parts.posed && __app.kneePose.turn === 0 && JSON.stringify(__app.reg.T) === b, regBefore), 'back at 90°: femur, patella, knee exactly as scanned');

  // ---- saved position after a reload: straight to it (no animation)
  await page.evaluate(() => { __app.kneePose.set('ext'); __app.S.save(); });
  await page.evaluate(() => __app.xr.exit()); await page.waitForFunction(() => !__app.renderer.xr.isPresenting, null, { timeout: 10000 });
  await page.reload(); await start();
  await enter();
  await page.waitForFunction(() => __app.parts.posed, null, { timeout: 30000 }).catch(() => {});
  r = await page.evaluate(() => ({ id: __app.settings.box.pose.id, flex: __app.kneePose.res && __app.kneePose.res.flexDeg, moving: __app.kneePose.moving() }));
  ok(r.id === 'ext' && r.flex !== undefined && Math.abs(r.flex) < 4 && !r.moving, `after reload: extension again, straight away (${r.flex && r.flex.toFixed(1)}°)`);

  // ---- box mode off: the knee as scanned (Sawbones mode untouched)
  await page.evaluate(() => { __app.settings.box.on = false; }); await sleep(800);
  ok(await page.evaluate(() => !__app.parts.posed && __app.kneePose.turn === 0 && __app.parts.atlasMeshes.femur.matrix.equals(new __app.THREE.Matrix4())), 'box mode off: femur back as scanned');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

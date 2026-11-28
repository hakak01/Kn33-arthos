// Browser test for session 5a: inside parts in the arthroscope view + Parts tab, with the IWER Quest 3 emulator.
// Run: serve the repo (python3 -m http.server 8123), then
//   node tests/parts.test.cjs <dir with pkgs/...> http://localhost:8123/index.html [<folder with a 7-part build incl. patella>]
// The optional folder (e.g. made with tools/parts/build.mjs --labels <fake> --out <folder>) is served in place of
// models/parts for the patella slider checks. Pictures (parts-*.png) are written into <dir>.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const S = process.argv[2], PAGE = process.argv[3], FAKE = process.argv[4];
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
  let useFake = false;
  await ctx.route('**/models/parts/**', r => {
    if (!useFake) return r.continue();
    const f = path.join(FAKE, path.basename(new URL(r.request().url()).pathname));
    r.fulfill({ path: f, contentType: f.endsWith('.json') ? 'application/json' : 'model/gltf-binary' });
  });
  await ctx.addInitScript(IWER + `;window.__dev = new IWER.XRDevice(IWER.metaQuest3); __dev.installRuntime({ forceInstall: true });`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text()); });
  const loaded = async () => {
    await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
    await page.waitForFunction(() => __app.parts.manifest && Object.keys(__app.parts.meshes).length === __app.parts.manifest.parts.length, null, { timeout: 30000 });
  };
  const inFrame = (fn, arg) => page.evaluate(([src, arg]) => new Promise(res => {
    __app.xr.session.requestAnimationFrame(() => res(new Function('arg', src)(arg)));
  }), [`return (${fn})(arg)`, arg]);

  await page.goto(PAGE);
  await loaded();
  const man = await page.evaluate(() => __app.parts.manifest);
  ok(man.parts.length >= 3, `parts loaded: ${man.parts.map(p => p.key).join(', ')} (${man.labels} labels)`);
  console.log('   page: ' + await page.textContent('#partsinfo'));
  // ---------- page: show the parts on the knee ----------
  await page.click('#partsbox summary');
  await page.click('#btnPartsRoom');
  ok(await page.evaluate(() => Object.values(__app.parts.meshes).every(m => m.layers.mask & 1)), '"Show parts on the knee" puts them in the normal view');
  await page.evaluate(() => { document.getElementById('bottom').style.display = 'none'; });
  await sleep(400);
  await page.screenshot({ path: path.join(S, 'parts-page.png') });
  await page.evaluate(() => { document.getElementById('bottom').style.display = ''; });
  await page.click('#btnPartsRoom');

  // ---------- MR: calibrated rod, registered knee ----------
  await page.evaluate(() => {
    const T = __app.THREE, s = __app.settings;
    Object.assign(s.calib, { use: true, hasTip: true, tipM: [0.03, -0.06, -0.14], hasAxis: true, axis: [-0.0435, -0.3478, -0.9365], tipRmsMM: 1, axisErrDeg: 1 });
    s.filter.on = false;
    const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(0.3, 1, -0.4).normalize(), 2.4);
    const e = new T.Matrix4().compose(new T.Vector3(0.35, 0.8, -0.55), q, new T.Vector3(1, 1, 1)).elements;
    Object.assign(s.reg, { has: true, R: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], t: [e[12], e[13], e[14]],
      method: 'dots', rmsMM: 0.5, maxMM: 0.8, n: 7, date: 'test', anchorId: '' });
    __app.S.changed(); __app.S.save();
  });
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right, null, { timeout: 20000 });
  await page.evaluate(() => { const c = __dev.controllers.right; c.position.set(0.3, 0.9, -0.5); c.quaternion.set(0, 0, 0, 1); });
  await sleep(400);
  // drive the rod: tip at window.__tip, rod along window.__dir
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    const C0 = new T.Matrix4().compose(V(0.3, 0.9, -0.5), new T.Quaternion(), V(1, 1, 1));
    const Ginv = C0.clone().invert().multiply(__app.xr.right.grip.matrix.clone()).invert();
    const tipC = V(...__app.settings.calib.tipM), axisC = V(...__app.settings.calib.axis).normalize();
    const pos0 = V(), quat = new T.Quaternion(), scl = V();
    const loop = () => {
      if (window.__tip) {
        const hand = new T.Quaternion().setFromUnitVectors(axisC, window.__dir.clone().normalize());
        new T.Matrix4().compose(window.__tip.clone().sub(tipC.clone().applyQuaternion(hand)), hand, V(1, 1, 1)).multiply(Ginv).decompose(pos0, quat, scl);
        const c = __dev.controllers.right; c.position.set(pos0.x, pos0.y, pos0.z); c.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      }
      requestAnimationFrame(loop);
    };
    loop();
    // aim straight down at the femur's highest point, from 30 mm above it
    const fem = __app.parts.meshes.femur; __app.scope.followKnee(); __app.scene.updateMatrixWorld(true);
    const pos = fem.geometry.attributes.position, p = V(), top = V(0, -1e9, 0);
    for (let i = 0; i < pos.count; i++) { p.fromBufferAttribute(pos, i).applyMatrix4(fem.matrixWorld); if (p.y > top.y) top.copy(p); }
    window.__tip = top.clone().add(V(0, 0.03, 0)); window.__dir = V(0.05, -1, 0.03);
  });
  await page.waitForFunction(() => __app.rod.tipWorld(new __app.THREE.Vector3()).distanceTo(window.__tip) < 0.0005, null, { timeout: 10000 });
  await sleep(300);
  const bright = () => inFrame(() => {
    const sc = __app.scope, N = sc.rt.width, buf = new Uint8Array(N * N * 4);
    __app.renderer.readRenderTargetPixels(sc.rt, 0, 0, N, N, buf);
    let s = 0, n = 0;
    for (let y = N / 4; y < N * 3 / 4; y += 4) for (let x = N / 4; x < N * 3 / 4; x += 4) { const i = (y * N + x) * 4; s += (buf[i] + buf[i + 1] + buf[i + 2]) / 3; n++; }
    return s / n;
  });
  const layers = () => page.evaluate(() => ({ plain: __app.scope.plain.children.map(m => m.layers.mask), parts: Object.fromEntries(Object.entries(__app.parts.meshes).map(([k, m]) => [k, m.layers.mask])) }));
  let L = await layers();
  ok(L.plain.every(m => m === 0) && Object.values(L.parts).every(m => m === 16), 'scope sees the parts (layer 4), not the plain bone');
  const b1 = await bright();
  // hide every part: the scope sees nothing
  await page.evaluate(() => { for (const k in __app.settings.parts.show) __app.settings.parts.show[k] = false; __app.S.changed(); });
  await sleep(300);
  const b2 = await bright();
  await page.evaluate(() => { __app.settings.parts.useInScope = false; __app.S.changed(); });
  await sleep(300);
  const b3 = await bright();
  L = await layers();
  await page.evaluate(() => { for (const k in __app.settings.parts.show) __app.settings.parts.show[k] = true; __app.settings.parts.useInScope = true; __app.S.changed(); });
  console.log(`   brightness: parts ${b1.toFixed(0)}, all parts hidden ${b2.toFixed(0)}, plain bone ${b3.toFixed(0)}`);
  ok(b1 > 15 && b2 < 5, 'the scope picture comes from the parts (dark when they are hidden)');
  ok(b3 > 10 && L.plain.every(m => m === 16), '"Scope shows: plain bone" brings back the knee.glb copy');
  await sleep(300);
  // monitor picture
  const png = await inFrame(() => {
    const sc = __app.scope, N = sc.rt.width, buf = new Uint8Array(N * N * 4);
    __app.renderer.readRenderTargetPixels(sc.rt, 0, 0, N, N, buf);
    const cv = document.createElement('canvas'); cv.width = cv.height = N;
    const c2 = cv.getContext('2d'), im = c2.createImageData(N, N);
    for (let y = 0; y < N; y++) im.data.set(buf.subarray((N - 1 - y) * N * 4, (N - y) * N * 4), y * N * 4);
    c2.putImageData(im, 0, 0); return cv.toDataURL('image/png');
  });
  fs.writeFileSync(path.join(S, 'parts-scope.png'), Buffer.from(png.split(',')[1], 'base64'));
  ok(await page.evaluate(() => __app.scope.partsLine === 'Parts: auto' || __app.scope.partsLine === 'Parts'), `monitor corner says "${await page.evaluate(() => __app.scope.partsLine)}"`);
  // right trigger on the Parts tab does nothing
  await page.evaluate(() => { __app.menu.setTab('parts'); __app.panel.draw(); });
  await page.evaluate(() => __dev.controllers.right.updateButtonValue('trigger', 1)); await sleep(150);
  await page.evaluate(() => __dev.controllers.right.updateButtonValue('trigger', 0)); await sleep(150);
  ok(await page.evaluate(() => __app.menu.tab() === 'parts' && !__app.calib.isRecording()), 'right trigger on the Parts tab does nothing');
  fs.writeFileSync(path.join(S, 'parts-panel.png'), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64'));
  await page.evaluate(() => __app.xr.exit());
  await page.waitForFunction(() => !__app.renderer.xr.isPresenting);

  // ---------- patella sliders (7-part build with a patella) ----------
  if (FAKE) {
    useFake = true;
    await page.reload();
    await loaded();
    ok(await page.evaluate(() => !!__app.parts.meshes.patella), 'build with a patella loads 7 parts');
    const centre = () => page.evaluate(() => {
      const T = __app.THREE, m = __app.parts.meshes.patella; __app.scope.followKnee(); __app.scene.updateMatrixWorld(true);
      return __app.parts.patCentre.clone().applyMatrix4(m.matrixWorld).toArray();
    });
    const c0 = await centre();
    await page.evaluate(() => { __app.parts.setPatellaRoom(__app.kneeQ(), 'move', 0, 10); __app.S.changed(); });
    const c1 = await centre();
    const d = c1.map((x, i) => (x - c0[i]) * 1000);
    console.log(`   patella moved ${d.map(x => x.toFixed(2)).join(', ')} mm (asked: X 10 mm)`);
    ok(Math.abs(d[0] - 10) < 0.01 && Math.abs(d[1]) < 0.01 && Math.abs(d[2]) < 0.01, 'patella "Move X 10 mm" moves it 10 mm along room X');
    await page.evaluate(() => { __app.parts.setPatellaRoom(__app.kneeQ(), 'turn', 1, 20); __app.S.changed(); });
    const r = await page.evaluate(() => __app.parts.patellaRoom(__app.kneeQ()));
    const c2 = await centre();
    ok(Math.abs(r.turnDeg[1] - 20) < 0.01 && Math.abs(r.moveMM[0] - 10) < 0.01 && Math.hypot(...c2.map((x, i) => x - c1[i])) < 1e-6,
      `turn about Y 20° reads back (${r.turnDeg.map(x => x.toFixed(1)).join(', ')}°) and turns about the patella centre`);
    await page.evaluate(() => __app.S.save());
    await page.reload();
    await loaded();
    const r2 = await page.evaluate(() => __app.parts.patellaRoom(__app.kneeQ()));
    ok(Math.abs(r2.moveMM[0] - 10) < 0.05 && Math.abs(r2.turnDeg[1] - 20) < 0.05, 'patella correction saved (reload)');
    useFake = false;
  }

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' / ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

// Browser test for session 4: arthroscope view + OR monitor, with the IWER Quest 3 emulator.
// The scan is "registered" at a known room pose. A scripted right controller holds the calibrated rod tip
// near the bone. Checks: picture shows bone, 30° lens, light post on the right thumbstick, follows the rod,
// tip light, monitor grab with the left grip + saved place (also after exit/re-enter and reload).
// Run: serve the repo (python3 -m http.server 8123), then
//   node tests/scope.test.cjs <dir with pkgs/three-0.176.0, pkgs/three-mesh-bvh-0.9.1, pkgs/iwer-2.8.0> http://localhost:8123/index.html
// Pictures (scope-*.png) are written into that dir.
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
  const loaded = () => page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
  // run fn inside an XR frame (so reads/renders happen while the session is live)
  const inFrame = (fn, arg) => page.evaluate(([src, arg]) => new Promise(res => {
    __app.xr.session.requestAnimationFrame(() => res(new Function('arg', src)(arg)));
  }), [`return (${fn})(arg)`, arg]);
  const savePng = async (name, dataUrl) => fs.writeFileSync(path.join(S, name), Buffer.from(dataUrl.split(',')[1], 'base64'));

  await page.goto(PAGE);
  await loaded();
  // Phase 6: the emulator runs ~10 fps, so Auto speed would shrink the scope picture: off for the older tests
  await page.evaluate(() => { __app.settings.perf.auto = false; __app.S.changed(); __app.S.save(); });

  // ---------- 1. calibrated rod + registered knee (set directly) ----------
  await page.evaluate(() => {
    const T = __app.THREE, s = __app.settings;
    Object.assign(s.calib, { use: true, hasTip: true, tipM: [0.03, -0.06, -0.14], hasAxis: true, axis: [-0.0435, -0.3478, -0.9365], tipRmsMM: 1, axisErrDeg: 1 });
    s.filter.on = false;
    const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(0.3, 1, -0.4).normalize(), 2.4);
    const M = new T.Matrix4().compose(new T.Vector3(0.35, 0.8, -0.55), q, new T.Vector3(1, 1, 1));
    const e = M.elements; // column-major -> row-major R
    Object.assign(s.reg, { has: true, R: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], t: [e[12], e[13], e[14]],
      method: 'dots', rmsMM: 0.5, maxMM: 0.8, n: 7, date: 'test', anchorId: '' });
    __app.S.changed(); __app.S.save();
  });

  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting, null, { timeout: 20000 });
  await page.waitForFunction(() => __app.xr.right && __app.xr.left, null, { timeout: 10000 });
  ok(true, 'entered MR');
  await sleep(500);
  ok(await page.evaluate(() => __app.monitor.visible && !!__app.reg.T), 'monitor shown, knee registered');
  const mon0 = await page.evaluate(() => {
    const h = __app.camera.getWorldPosition(new __app.THREE.Vector3());
    return { d: __app.monitor.position.distanceTo(h), has: __app.settings.scope.monitor.has };
  });
  ok(Math.abs(mon0.d - 1.03) < 0.1 && !mon0.has, `no saved place: monitor in front of me (${Math.round(mon0.d * 1000)} mm away)`);

  // ---------- 2. right controller driver: rod tip at window.__tip, rod along window.__dir ----------
  await page.evaluate(() => { const c = __dev.controllers.right; c.position.set(0.3, 0.9, -0.5); c.quaternion.set(0, 0, 0, 1); });
  await sleep(400);
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    const C0 = new T.Matrix4().compose(V(0.3, 0.9, -0.5), new T.Quaternion(), V(1, 1, 1));
    const Ginv = C0.clone().invert().multiply(__app.xr.right.grip.matrix.clone()).invert(); // grip = controller · G
    const tipC = V(...__app.settings.calib.tipM), axisC = V(...__app.settings.calib.axis).normalize();
    window.__tip = null; window.__dir = null; window.__roll = 0;
    const pos = V(), quat = new T.Quaternion(), scl = V();
    const loop = () => {
      if (window.__tip) {
        const hand = new T.Quaternion().setFromAxisAngle(window.__dir.clone().normalize(), window.__roll)
          .multiply(new T.Quaternion().setFromUnitVectors(axisC, window.__dir.clone().normalize()));
        const grip = new T.Matrix4().compose(window.__tip.clone().sub(tipC.clone().applyQuaternion(hand)), hand, V(1, 1, 1));
        grip.multiply(Ginv).decompose(pos, quat, scl);
        const c = __dev.controllers.right;
        c.position.set(pos.x, pos.y, pos.z); c.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      }
      requestAnimationFrame(loop);
    };
    loop();
    // a spot on the bone: from above the knee centre, straight down onto the scan surface
    const k = __app.knee; k.group.updateMatrixWorld(true);
    const box = new T.Box3().setFromObject(k.model), c = box.getCenter(V());
    const rc = new T.Raycaster(V(c.x, box.max.y + 0.1, c.z), V(0, -1, 0));
    const hit = rc.intersectObjects(k.meshes.map(m => m.mesh), false)[0];
    window.__bone = hit.point.clone();
  });
  const setRod = (tip, dir, roll = 0) => page.evaluate(([t, d, r]) => {
    window.__tip = new __app.THREE.Vector3(...t); window.__dir = new __app.THREE.Vector3(...d); window.__roll = r;
  }, [tip, dir, roll]);
  const bone = await page.evaluate(() => window.__bone.toArray());
  const above = (mm) => [bone[0], bone[1] + mm / 1000, bone[2]];
  const atTip = () => page.waitForFunction(() => __app.rod.tipWorld(new __app.THREE.Vector3()).distanceTo(window.__tip) < 0.0005, null, { timeout: 10000 });

  // picture brightness: mean of the render texture (0..255) inside the centre half
  const bright = () => inFrame(() => {
    const sc = __app.scope, N = sc.rt.width, buf = new Uint8Array(N * N * 4);
    __app.renderer.readRenderTargetPixels(sc.rt, 0, 0, N, N, buf);
    let s = 0, n = 0;
    for (let y = N / 4; y < N * 3 / 4; y += 4) for (let x = N / 4; x < N * 3 / 4; x += 4) { const i = (y * N + x) * 4; s += (buf[i] + buf[i + 1] + buf[i + 2]) / 3; n++; }
    return s / n;
  });
  const scopePng = () => inFrame(() => {
    const sc = __app.scope, N = sc.rt.width, buf = new Uint8Array(N * N * 4);
    __app.renderer.readRenderTargetPixels(sc.rt, 0, 0, N, N, buf);
    const cv = document.createElement('canvas'); cv.width = cv.height = N;
    const c2 = cv.getContext('2d'), im = c2.createImageData(N, N);
    for (let y = 0; y < N; y++) im.data.set(buf.subarray((N - 1 - y) * N * 4, (N - y) * N * 4), y * N * 4); // flip
    c2.putImageData(im, 0, 0);
    return cv.toDataURL('image/png');
  });
  // a picture of the monitor as seen from 0.8 m in front of it
  const monitorPng = () => inFrame(() => {
    const T = __app.THREE, r = __app.renderer, m = __app.monitor, W = 1280, H = 720;
    const rt = new T.WebGLRenderTarget(W, H, { colorSpace: T.SRGBColorSpace });
    const cam = new T.PerspectiveCamera(30, W / H, 0.05, 5);
    m.updateMatrixWorld(true);
    cam.position.copy(m.position).add(new T.Vector3(0, 0, 1).applyQuaternion(m.quaternion).multiplyScalar(1.25 * m.scale.x));
    cam.lookAt(m.position);
    const xrOn = r.xr.enabled, old = r.getRenderTarget(), bg = __app.scene.background;
    const panelVis = __app.panel.mesh.visible; __app.panel.mesh.visible = false;
    r.xr.enabled = false; __app.scene.background = new T.Color(0x303840);
    r.setRenderTarget(rt); r.clear(); r.render(__app.scene, cam); r.setRenderTarget(old);
    r.xr.enabled = xrOn; __app.scene.background = bg; __app.panel.mesh.visible = panelVis;
    const buf = new Uint8Array(W * H * 4);
    r.readRenderTargetPixels(rt, 0, 0, W, H, buf); rt.dispose();
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c2 = cv.getContext('2d'), im = c2.createImageData(W, H);
    for (let y = 0; y < H; y++) im.data.set(buf.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
    c2.putImageData(im, 0, 0);
    return cv.toDataURL('image/png');
  });

  // ---------- 3. tip 25 mm above the bone, rod pointing down: the picture shows bone ----------
  await setRod(above(25), [0.15, -1, 0.1]);
  await atTip();
  await sleep(300);
  const b1 = await bright();
  await savePng('scope-view-bone.png', await scopePng());
  await setRod(above(25), [0.1, 1, 0.1]);     // pointing up: empty space
  await atTip();
  await sleep(300);
  const b2 = await bright();
  console.log(`   brightness: at bone ${b1.toFixed(1)}, pointing away ${b2.toFixed(1)} (0..255)`);
  ok(b1 > 40 && b2 < 10, 'picture shows the lit bone; dark when pointing away');

  // ---------- 4. camera on the tip, 30° off the rod; light post on the right thumbstick ----------
  await setRod(above(25), [0.15, -1, 0.1]);
  await atTip();
  await sleep(200);
  const geo = () => page.evaluate(() => {
    const T = __app.THREE, cam = __app.scope.camera.getWorldPosition(new T.Vector3()), tip = __app.rod.tipWorld(new T.Vector3());
    const d = __app.rod.dirWorld(new T.Vector3()), v = __app.scope.viewDirWorld(new T.Vector3());
    return { camMM: cam.distanceTo(tip) * 1000, ang: v.angleTo(d) * 180 / Math.PI, d: d.toArray(), v: v.toArray(), post: __app.settings.scope.postDeg };
  });
  const g0 = await geo();
  ok(g0.camMM < 0.1, `scope camera sits on the rod tip (${g0.camMM.toFixed(3)} mm)`);
  ok(Math.abs(g0.ang - 30) < 0.1, `lens looks ${g0.ang.toFixed(2)}° off the rod axis`);
  await page.evaluate(() => __dev.controllers.right.updateAxes('thumbstick', 1, 0));
  await sleep(750);
  await page.evaluate(() => __dev.controllers.right.updateAxes('thumbstick', 0, 0));
  await sleep(300);
  const g1 = await geo();
  // turned angle of the view around the rod (sign: + = clockwise seen from behind the scope)
  const turned = (() => {
    const d = g0.d, perp = v => { const k = v[0] * d[0] + v[1] * d[1] + v[2] * d[2]; return v.map((x, i) => x - k * d[i]); };
    const a = perp(g0.v), b = perp(g1.v);
    const cr = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const sin = cr[0] * d[0] + cr[1] * d[1] + cr[2] * d[2], cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return Math.atan2(sin, cos) * 180 / Math.PI;
  })();
  console.log(`   light post ${g0.post}° -> ${g1.post.toFixed(1)}°, view turned ${turned.toFixed(1)}° around the rod`);
  ok(g1.post > 10 && g1.post < 135 && Math.abs(turned - g1.post) < 1 && Math.abs(g1.ang - 30) < 0.1,
    'thumbstick right turns the light post clockwise; the view turns with it, still 30°');
  const savedPost = await page.evaluate(() => { __app.S.save(); return JSON.parse(localStorage.getItem('knee-mr-settings-v1')).scope.postDeg; });
  ok(Math.abs(savedPost - g1.post) < 0.01, 'light post angle saved when the stick is let go');
  await savePng('scope-view-post.png', await scopePng());
  // "lens looks toward the post" switch: the view swings to the other side of the rod, still 30°
  const flip = async away => { await page.evaluate(a => { __app.settings.scope.lensAway = a; __app.S.changed(); }, away); await sleep(100); return geo(); };
  const gA = await flip(true), gT = await flip(false);
  await flip(true);
  const perpDot = (() => { const d = gA.d, perp = v => { const k = v[0] * d[0] + v[1] * d[1] + v[2] * d[2]; return v.map((x, i) => x - k * d[i]); };
    const a = perp(gA.v), b = perp(gT.v); return (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.hypot(...a) / Math.hypot(...b); })();
  ok(perpDot < -0.999 && Math.abs(gT.ang - 30) < 0.1, `lens away/toward switch flips the view to the other side (cos ${perpDot.toFixed(3)})`);

  // ---------- 5. follows the rod ----------
  await setRod(above(15), [0.15, -1, 0.1], 0.4);
  await atTip();
  await sleep(200);
  const g2 = await geo();
  const b3 = await bright();
  ok(g2.camMM < 0.1 && Math.abs(g2.ang - 30) < 0.1, `after a move the camera is still on the tip (${g2.camMM.toFixed(3)} mm), 30°`);
  console.log(`   brightness at 15 mm: ${b3.toFixed(1)}`);

  // ---------- 6. tip light: brighter with more light, the room lights do not reach inside ----------
  await setRod(above(25), [0.15, -1, 0.1]);
  await atTip();
  // fixed light (Phase 4 auto-exposure off: then Light % = light power; with it on, Light % = target brightness)
  await page.evaluate(() => { __app.settings.optics.autoExp = false; __app.settings.scope.lightPct = 300; __app.S.changed(); });
  await sleep(200);
  const bHi = await bright();
  await page.evaluate(() => { __app.settings.scope.lightPct = 20; __app.S.changed(); });
  await sleep(200);
  const bLo = await bright();
  await page.evaluate(() => { __app.settings.scope.lightPct = 100; __app.settings.optics.autoExp = true; __app.S.changed(); });
  console.log(`   light 20 % -> ${bLo.toFixed(1)}, 300 % -> ${bHi.toFixed(1)}`);
  ok(bHi > bLo * 2, 'Light slider changes the picture brightness (the scope has its own light)');

  // ---------- 7. monitor: grab with the left grip, move, let go = saved next to the knee ----------
  await sleep(300);
  await savePng('scope-monitor.png', await monitorPng());
  await page.evaluate(() => { const c = __dev.controllers.left; c.position.set(-0.2, 1.3, -0.2); c.quaternion.set(0, 0, 0, 1); });
  await sleep(300);
  await page.evaluate(() => {   // aim the left laser at the monitor centre
    const T = __app.THREE, c = __dev.controllers.left, s = __app.xr.left;
    s.ctrl.updateMatrixWorld();
    const O = new T.Quaternion().setFromRotationMatrix(s.ctrl.matrixWorld);          // ctrl = set pose · offset
    const eye = s.ctrl.getWorldPosition(new T.Vector3());
    const want = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, __app.monitor.position, new T.Vector3(0, 1, 0)));
    const q = want.multiply(O.invert());
    c.quaternion.set(q.x, q.y, q.z, q.w);
  });
  await sleep(300);
  // probe OFF: with the probe ON the left (probe) hand squeezes its grip while holding, so the grip does not grab the monitor
  await page.evaluate(() => { __app.settings.probe.on = false; __app.S.changed(); });
  const before = await page.evaluate(() => __app.monitor.position.toArray());
  await page.evaluate(() => __dev.controllers.left.updateButtonValue('squeeze', 1));
  await sleep(300);
  await page.evaluate(() => { const c = __dev.controllers.left; c.position.set(-0.05, 1.35, -0.2); });
  await sleep(400);
  await page.evaluate(() => __dev.controllers.left.updateButtonValue('squeeze', 0));
  await sleep(500);
  const after = await page.evaluate(() => ({ p: __app.monitor.position.toArray(), m: __app.settings.scope.monitor }));
  const moved = after.p.map((x, i) => x - before[i]);
  console.log(`   monitor moved ${moved.map(x => Math.round(x * 1000)).join(', ')} mm; saved ${after.m.rel}`);
  ok(Math.abs(moved[0] - 0.15) < 0.01 && Math.abs(moved[1] - 0.05) < 0.01 && Math.abs(moved[2]) < 0.01, 'monitor follows the left controller while held');
  ok(after.m.has && after.m.rel === 'knee', 'let go: monitor place saved next to the registered knee');
  // size slider
  await page.evaluate(() => { __app.settings.scope.monitor.widthM = 0.8; __app.S.changed(); });
  ok(await page.evaluate(() => Math.abs(__app.monitor.scale.x - 0.8 / 0.6) < 1e-6), 'Monitor width 800 mm scales the monitor');

  // ---------- 8. panel tab picture ----------
  await page.evaluate(() => { __app.menu.setTab('scope'); __app.panel.draw(); });
  await savePng('scope-panel.png', await page.evaluate(() => __app.panel.canvas.toDataURL('image/png')));
  // trigger on the Scope tab must not start a calibration
  await page.evaluate(() => __dev.controllers.right.updateButtonValue('trigger', 1)); await sleep(150);
  await page.evaluate(() => __dev.controllers.right.updateButtonValue('trigger', 0)); await sleep(150);
  ok(await page.evaluate(() => __app.menu.tab() === 'scope' && !__app.calib.isRecording()), 'right trigger on the Scope tab does nothing');

  // ---------- 9. exit + enter again: the monitor comes back at the same place ----------
  const placeBefore = after.p;
  await page.evaluate(() => __app.xr.exit());
  await page.waitForFunction(() => !__app.renderer.xr.isPresenting);
  ok(await page.evaluate(() => !__app.monitor.visible), 'monitor hidden outside MR');
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting, null, { timeout: 20000 });
  await sleep(800);
  const back = await page.evaluate(() => __app.monitor.position.toArray());
  const dBack = Math.hypot(...back.map((x, i) => x - placeBefore[i])) * 1000;
  ok(dBack < 1, `new MR session: monitor back at its saved place (${dBack.toFixed(2)} mm)`);
  await page.evaluate(() => __app.xr.exit());
  await page.waitForFunction(() => !__app.renderer.xr.isPresenting);

  // ---------- 10. reload + export ----------
  await page.reload();
  await loaded();
  const sc = await page.evaluate(() => __app.settings.scope);
  ok(sc.monitor.has && Math.abs(sc.monitor.widthM - 0.8) < 1e-9 && Math.abs(sc.postDeg - g1.post) < 0.01, 'scope settings survive a reload');
  await page.click('#rodbox summary');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnExport')]);
  const file = path.join(S, 'scope-export.json');
  await dl.saveAs(file);
  ok(!!JSON.parse(fs.readFileSync(file, 'utf8')).scope.monitor.has, 'Export JSON includes the scope + monitor settings');

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' / ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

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
  // Phase 6: the emulator runs ~10 fps, so Auto speed would shrink the scope picture: off for the older tests
  await page.evaluate(() => { __app.settings.perf.auto = false; __app.S.changed(); __app.S.save(); });
  // Phase 1 checks use the SCANNED parts (Phase 2's atlas view is tested in tests/atlas.test.cjs)
  await page.waitForFunction(() => !!__app.parts.atlas, null, { timeout: 30000 }).catch(() => {});
  await page.evaluate(() => { __app.settings.parts.atlas = false; __app.S.changed(); });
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
    // a solid spot on the bone (not the rim of an open cut end): straight down, a bit in from the highest point
    const cen = new T.Box3().setFromObject(fem).getCenter(V());
    const from = V(top.x + 0.3 * (cen.x - top.x), top.y + 0.05, top.z + 0.3 * (cen.z - top.z));
    const rc = new T.Raycaster(from, V(0, -1, 0)); rc.layers.set(4); rc.firstHitOnly = true;
    const hit = rc.intersectObject(fem, false)[0];
    if (hit) top.copy(hit.point);
    window.__top = top.clone();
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
  // ---------- Photo view: parts keep their place, get the scan's photo ----------
  await page.evaluate(() => { __app.settings.parts.photo = true; __app.S.changed(); });
  await sleep(300);
  const bp = await bright();
  const photoMat = await page.evaluate(() => Object.values(__app.parts.meshes).every(m => !!m.material.map));
  console.log(`   brightness with Photo view: ${bp.toFixed(0)}`);
  ok(photoMat && bp > 10, '"Scope view: PHOTO" shows the parts with the scan photo');
  await page.evaluate(() => { __app.settings.parts.photo = false; __app.S.changed(); });

  // ---------- Phase 1 stop rule: the lens never enters bone (joint SDF) ----------
  const cam0 = await page.evaluate(() => ({ near: __app.scope.camera.near, far: __app.scope.camera.far }));
  ok(cam0.near === 0.0005 && cam0.far === 0.15, `scope camera sees from ${cam0.near * 1000} mm to ${cam0.far * 1000} mm`);
  ok(await page.evaluate(() => !!__app.parts.sdf && ['femur', 'tibia', 'patella'].every(k => __app.parts.meshes[k].material.side === __app.THREE.FrontSide && __app.parts.meshes[k].userData.inside)),
    'SDF loaded; closed bones draw their outside, and their inside in flat bone colour');
  // a scanned femur point in the joint with free space along its outward normal
  const tgt = await page.evaluate(() => {
    const T = __app.THREE, sc = __app.scope, fem = __app.parts.meshes.femur, g = fem.geometry, P = g.attributes.position, N = g.attributes.normal;
    const cap = __app.parts.manifest.parts.find(p => p.key === 'femur').capStart, I = g.index.array, env = __app.settings.scope.envelopeMM / 1000;
    for (let t = 0; t < cap; t += 7) {
      const i = I[3 * t], p = new T.Vector3().fromBufferAttribute(P, i), n = new T.Vector3().fromBufferAttribute(N, i).normalize();
      if (Math.abs(sc.stopDist(...p.toArray())) > 0.0002) continue;
      let free = true;
      for (let s = 0.001; s <= 0.012 && free; s += 0.001) free = sc.stopDist(...p.clone().addScaledVector(n, s).toArray()) > s - 0.0003;
      if (!free || sc.hardDist(...p.clone().addScaledVector(n, 0.01).toArray()) > env - 0.002) continue;
      window.__p = p; window.__n = n;
      return { t, p: p.toArray().map(x => +(x * 1000).toFixed(1)) };
    }
    return null;
  });
  ok(!!tgt, `found a femur point in the joint with free space above it (${tgt && tgt.p.join(', ')} mm, scan frame)`);
  // real tip on the line p + s·n (scan frame, s in mm), rod pointing along -n
  const tipAt = sMM => page.evaluate(s => {
    const M = __app.scope.kneeWrap.matrixWorld, q = new __app.THREE.Quaternion().setFromRotationMatrix(M);
    window.__tip = window.__p.clone().addScaledVector(window.__n, s / 1000).applyMatrix4(M);
    window.__dir = window.__n.clone().negate().applyQuaternion(q);
  }, sMM);
  const st = () => page.evaluate(() => {
    const T = __app.THREE, sc = __app.scope, cam = sc.camera.getWorldPosition(new T.Vector3()), real = __app.rod.tipWorld(new T.Vector3());
    const dir = __app.rod.dirWorld(new T.Vector3()), off = cam.clone().sub(real), along = off.dot(dir);
    const inv = sc.kneeWrap.matrixWorld.clone().invert(), c = cam.clone().applyMatrix4(inv);
    return { lensMM: sc.lensMM, tipMM: sc.tipMM, clamped: sc.clamped, outside: sc.outside, backMM: sc.backS * 1000, gapMM: off.length() * 1000,
      offLineMM: off.clone().addScaledVector(dir, -along).length() * 1000, hardCamMM: sc.hardDist(c.x, c.y, c.z) * 1000, pushMM: sc.push.length() * 1000 };
  });
  await tipAt(10); await sleep(800);
  let s0 = await st();
  ok(!s0.clamped && s0.gapMM < 0.05 && Math.abs(s0.lensMM - 10) < 0.5, `10 mm above the femur: camera on the real tip, lens ${s0.lensMM.toFixed(2)} mm from the bone`);
  let minLens = Infinity;
  for (let s = 9; s >= -5; s--) { await tipAt(s); await sleep(150); minLens = Math.min(minLens, (await st()).lensMM); }
  await sleep(600);
  s0 = await st();
  console.log(`   real tip ${s0.tipMM.toFixed(2)} mm (inside), lens ${s0.lensMM.toFixed(3)} mm, pulled back ${s0.backMM.toFixed(2)} mm along the shaft (${s0.offLineMM.toFixed(3)} mm off it); lowest lens while pushing ${minLens.toFixed(2)} mm`);
  ok(s0.tipMM < -4 && s0.clamped && s0.lensMM >= 0.45 && s0.lensMM < 0.7 && s0.offLineMM < 0.05,
    'real tip 5 mm into the bone: lens held 0.5 mm outside, pulled back along the shaft ("TOUCHING")');
  ok(minLens > 0, 'the lens never went inside the bone while pushing in (1 mm steps)');
  await page.evaluate(() => { const T = __app.THREE, n = window.__n, side = new T.Vector3(1, 0, 0).cross(n).normalize(); window.__p.addScaledVector(side, 0.003); });
  await tipAt(-5); await sleep(700);
  s0 = await st();
  ok(s0.clamped && s0.lensMM >= 0.45 && s0.lensMM < 0.9, `slid 3 mm sideways while pressed in: lens ${s0.lensMM.toFixed(2)} mm outside`);
  await tipAt(10); await sleep(3000);       // the software emulator is slow: give the smoothing time
  s0 = await st();
  ok(!s0.clamped && s0.gapMM < 0.1, `pulled back out: camera on the real tip again (${s0.gapMM.toFixed(3)} mm)`);
  // inside a bone (stop rule off): flat opaque bone colour, not a see-through hole
  await page.evaluate(() => { window.__sdf = __app.parts.scanSdf; __app.parts.scanSdf = null; });
  await tipAt(-6); await sleep(700);
  const inside = await inFrame(() => {
    const sc = __app.scope, N = sc.rt.width, buf = new Uint8Array(N * N * 4);
    __app.renderer.readRenderTargetPixels(sc.rt, 0, 0, N, N, buf);
    const v = []; for (let y = N / 4; y < N * 3 / 4; y += 8) for (let x = N / 4; x < N * 3 / 4; x += 8) { const i = (y * N + x) * 4; v.push((buf[i] + buf[i + 1] + buf[i + 2]) / 3); }
    // flat = the share of samples within ±10 of the median (a small fold of the scan surface may show; a hole would be a large dark area)
    const med = [...v].sort((a, b) => a - b)[v.length >> 1], m = v.reduce((s, x) => s + x, 0) / v.length;
    return { mean: m, med, flatPct: 100 * v.filter(x => Math.abs(x - med) <= 10).length / v.length };
  });
  await page.evaluate(() => { __app.parts.scanSdf = window.__sdf; });
  ok(inside.med > 60 && inside.flatPct >= 95, `camera 6 mm inside the femur (stop off): flat bone colour (brightness ${inside.med.toFixed(0)}, ${inside.flatPct.toFixed(1)} % of the picture flat)`);
  // joint envelope: 25 mm from bone -> pushed back softly; 40 mm -> "outside the joint"
  const sFor = mm => page.evaluate(want => { const sc = __app.scope; for (let s = 10; s < 120; s += 0.5) { const h = sc.hardDist(...window.__p.clone().addScaledVector(window.__n, s / 1000).toArray()) * 1000; if (!(h < want)) return s; } return 120; }, mm);
  await tipAt(await sFor(25)); await sleep(3000);
  s0 = await st();
  const env = await page.evaluate(() => __app.settings.scope.envelopeMM);
  ok(!s0.outside && s0.pushMM > 5 && Math.abs(s0.hardCamMM - env) < 1.5, `real tip 25 mm from bone: view pushed back ${s0.pushMM.toFixed(1)} mm, now ${s0.hardCamMM.toFixed(1)} mm from bone (envelope ${env} mm)`);
  await tipAt(await sFor(40)); await sleep(500);
  s0 = await st();
  await page.evaluate(() => { __app.settings.scope.debug = true; __app.scope.drawInfo(); });
  const key = await page.evaluate(() => __app.scope.infoKey);
  ok(s0.outside && /Scope outside the joint/.test(key), 'real tip 40 mm from bone: "Scope outside the joint" on the monitor');
  ok(/Lens→surface/.test(key) && /Clamped/.test(key) && /Envelope OUTSIDE/.test(key), 'debug overlay shows lens distance, clamped, envelope');
  await page.evaluate(() => { __app.settings.scope.debug = false; });
  // menisci switch, and the patella field follows the patella sliders
  const men = await page.evaluate(() => {
    const sc = __app.scope, m = __app.parts.meshes.medial_meniscus, P = m.geometry.attributes.position, s = __app.settings.scope;
    let p = null;
    for (let i = 0; i < P.count && !p; i += 5) { const q = [P.getX(i), P.getY(i), P.getZ(i)]; if (sc.hardDist(...q) > 0.002) p = q; }
    const on = sc.stopDist(...p); s.menisciStop = false; const off = sc.stopDist(...p); s.menisciStop = true;
    return { on: on * 1000, off: off * 1000 };
  });
  ok(men.on < 0 && men.off > 1.5, `a meniscus point stops the lens with "Menisci stop lens" on (${men.on.toFixed(2)} mm), not when off (${men.off.toFixed(1)} mm)`);
  const pat = await page.evaluate(() => {
    const sc = __app.scope, pm = __app.parts.meshes.patella, P = pm.geometry.attributes.position, T = __app.THREE;
    const v = new T.Vector3().fromBufferAttribute(P, 0), before = sc.hardDist(...v.clone().applyMatrix4(pm.matrix).toArray());
    __app.parts.setPatellaRoom(__app.kneeQ(), 'move', 0, 10); __app.parts.apply();
    const moved = v.clone().applyMatrix4(pm.matrix), at = sc.hardDist(...moved.toArray()), old = sc.hardDist(...v.toArray());
    __app.settings.parts.patella = { offM: [0, 0, 0], q: [0, 0, 0, 1] }; __app.parts.apply();
    return { before: before * 1000, at: at * 1000, old: old * 1000 };
  });
  ok(Math.abs(pat.before) < 0.3 && Math.abs(pat.at) < 0.3 && pat.old > 2, `patella moved 10 mm by the sliders: its SDF moves with it (${pat.at.toFixed(2)} mm at the new place, ${pat.old.toFixed(1)} mm at the old)`);
  await page.evaluate(() => { __app.S.changed(); });
  await tipAt(10); await sleep(500);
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

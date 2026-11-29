// Browser test for Phase 2: atlas knee in the scope (stop rule on the atlas SDF) + meniscus trace, IWER Quest 3 emulator.
// Run: serve the repo (python3 -m http.server 8123), then
//   node tests/atlas.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Pictures (atlas-*.png) are written into <dir>.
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
    r.fulfill({ path: path.join(dir, m[3]), contentType: m[3].endsWith('.wasm') ? 'application/wasm' : 'application/javascript' });
  });
  await ctx.addInitScript(IWER + `;window.__dev = new IWER.XRDevice(IWER.metaQuest3); __dev.installRuntime({ forceInstall: true });`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text()); });
  const loaded = async () => {
    await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
    await page.waitForFunction(() => __app.parts.atlas && __app.parts.atlasSdf, null, { timeout: 60000 });
  };
  const inFrame = (fn, arg) => page.evaluate(([src, arg]) => new Promise(res => {
    __app.xr.session.requestAnimationFrame(() => res(new Function('arg', src)(arg)));
  }), [`return (${fn})(arg)`, arg]);

  await page.goto(PAGE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await loaded();
  // Phase 6: the emulator runs ~10 fps, so Auto speed would shrink the scope picture: off for the older tests
  await page.evaluate(() => { __app.settings.perf.auto = false; __app.S.changed(); __app.S.save(); });
  // ---------- atlas loaded, replaces the scanned bones in the ATLAS view ----------
  const A = await page.evaluate(() => {
    const p = __app.parts, m = p.atlas;
    return { n: Object.keys(p.atlasMeshes).length, parts: m.parts.length, tris: m.triangles, on: p.atlasOn(),
      fields: Object.keys(p.atlasSdf.fields), sdfIsAtlas: p.sdf === p.atlasSdf, fit: m.fit, men: m.menisci, bands: m.bands,
      masks: Object.fromEntries(Object.entries(p.atlasMeshes).map(([k, x]) => [k, x.layers.mask])),
      scanMasks: Object.fromEntries(Object.entries(p.meshes).map(([k, x]) => [k, x.layers.mask])),
      list: p.list().map(x => x.key), corner: __app.scope.partsLine, page: document.getElementById('partsinfo').textContent };
  });
  console.log(`   page: ${A.page}`);
  ok(A.n === 11 && A.parts === 11 && A.tris < 250000, `atlas: ${A.n} parts, ${A.tris} triangles (< 250 000), Draco GLB decoded`);
  ok(A.on && A.sdfIsAtlas && ['bones', 'patella', 'meniscus_m', 'meniscus_l'].every(k => A.fields.includes(k)), 'ATLAS view is the default; the stop rule uses the atlas SDF (bones, patella, each meniscus)');
  ok(Object.values(A.masks).every(m => m === 16) && ['femur', 'tibia', 'patella', 'medial_meniscus', 'acl', 'mcl', 'lcl'].every(k => A.scanMasks[k] === 0) && A.scanMasks.fibula === 16,
    'the scope sees the atlas parts; scanned bones/menisci/ACL hidden, MCL + LCL hidden (outside the joint wall, Phase 6), fibula still shown');
  // Phase 3: the soft tissue replaces the scanned capsule + fat pad, Phase 6 also MCL + LCL (11 atlas + 2 scan-only + 4 soft = 17)
  ok(A.list.length === 17 && A.list.includes('femoral_cartilage') && A.list.includes('synovium') && !A.list.includes('fat_pad') && A.list.includes('fibula'), `Parts tab lists ${A.list.length} parts (atlas + scan-only + soft tissue)`);
  ok(A.corner === 'Atlas', `monitor corner says "${A.corner}"`);
  const f = A.fit;
  console.log(`   fit (median, mm): femur ${f.femur.after.medMM}, tibia ${f.tibia.after.medMM}, patella ${f.patella.after.medMM}; size ×${f.femur.scale} / ×${f.tibia.scale}`);
  ok(f.femur.after.medMM < 0.5 && f.tibia.after.medMM < 0.5 && f.patella.after.medMM < 0.5 && f.femur.medialOK && f.tibia.medialOK,
    'cartilage outer surface lies on the scan (median < 0.5 mm), medial side right');
  ok(A.men.medial_meniscus.frame && A.men.medial_meniscus.profile.rin.length === 36, 'manifest has each meniscus frame + profile (for the trace mode)');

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
  // drive the rod: tip at window.__tip (room), rod along window.__dir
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
    // scan frame <-> room
    window.__toRoom = p => V(...p).applyMatrix4(__app.scope.kneeWrap.matrixWorld);
    window.__dirRoom = d => V(...d).transformDirection(__app.scope.kneeWrap.matrixWorld);
  });
  const st = () => inFrame(() => {
    const sc = __app.scope, T = __app.THREE, cam = sc.head.getWorldPosition(new T.Vector3()), tip = __app.rod.tipWorld(new T.Vector3());
    return { lensMM: sc.lensMM, tipMM: sc.tipMM, clamped: sc.clamped, backMM: sc.backS * 1000, gapMM: cam.distanceTo(tip) * 1000 };
  });
  const bright = () => inFrame(() => {
    const sc = __app.scope, N = sc.rt.width, buf = new Uint8Array(N * N * 4);
    __app.renderer.readRenderTargetPixels(sc.rt, 0, 0, N, N, buf);
    let s = 0, n = 0;
    for (let y = N / 4; y < N * 3 / 4; y += 4) for (let x = N / 4; x < N * 3 / 4; x += 4) { const i = (y * N + x) * 4; s += (buf[i] + buf[i + 1] + buf[i + 2]) / 3; n++; }
    return s / n;
  });
  // a point on the femoral cartilage (medial condyle) with free space along its outward normal (scan frame)
  const spot = await page.evaluate(() => {
    const p = __app.parts, g = p.atlasMeshes.femoral_cartilage.geometry, P = g.attributes.position, N = g.attributes.normal;
    const f = (x, y, z) => __app.scope.stopDist(x, y, z);
    for (let i = 0; i < P.count; i += 7) {
      const a = [P.getX(i), P.getY(i), P.getZ(i)], n = [N.getX(i), N.getY(i), N.getZ(i)];
      if (a[0] < 0.01) continue;                              // medial side (+x)
      const q = a.map((x, k) => x + 0.012 * n[k]);
      if (f(...q) > 0.0105 && Math.abs(f(...a)) < 0.0003) return { a, n };
    }
    return null;
  });
  ok(!!spot, `found a medial femoral cartilage point with free space above it (${spot && spot.a.map(x => (x * 1000).toFixed(1)).join(', ')} mm)`);
  const tipAt = mm => page.evaluate(([s, mm]) => {
    window.__tip = __toRoom(s.a.map((x, k) => x + mm / 1000 * s.n[k]));
    window.__dir = __dirRoom(s.n.map(x => -x)).add(new __app.THREE.Vector3(0.05, 0.02, 0)).normalize();   // pointing into the cartilage
  }, [spot, mm]);
  await tipAt(10); await sleep(1200);
  let s0 = await st();
  const b1 = await bright();
  ok(!s0.clamped && Math.abs(s0.tipMM - 10) < 1.5 && b1 > 15, `10 mm above the cartilage: free, tip ${s0.tipMM.toFixed(1)} mm, scope sees the atlas (brightness ${b1.toFixed(0)})`);
  await page.screenshot({ path: path.join(S, 'atlas-mr.png') });
  let minLens = Infinity;
  for (let mm = 4; mm >= -5; mm--) { await tipAt(mm); await sleep(350); const x = await st(); if (x.lensMM !== null) minLens = Math.min(minLens, x.lensMM); }
  await sleep(700);
  s0 = await st();
  console.log(`   real tip ${s0.tipMM.toFixed(2)} mm, lens ${s0.lensMM.toFixed(3)} mm, pulled back ${s0.backMM.toFixed(2)} mm; lowest lens ${minLens.toFixed(2)} mm`);
  ok(s0.tipMM < -2.5 && s0.clamped && s0.lensMM >= 0.45 && s0.lensMM < 0.8, 'tip 5 mm into the cartilage: lens held 0.5 mm outside the ATLAS surface (the depth reads less: cartilage on bone)');
  ok(minLens > 0, 'the lens never went inside the atlas cartilage while pushing in');
  await tipAt(10); await sleep(2500);
  // hide every atlas part + scan parts: dark
  await page.evaluate(() => { for (const k in __app.settings.parts.show) __app.settings.parts.show[k] = false; __app.S.changed(); });
  await sleep(300);
  const b2 = await bright();
  await page.evaluate(() => { for (const k in __app.settings.parts.show) __app.settings.parts.show[k] = true; __app.S.changed(); });
  ok(b2 < 5, `all parts hidden: dark (${b2.toFixed(0)})`);
  // switching the view back to the scan parts uses the scan SDF
  const sw = await page.evaluate(() => { __app.settings.parts.atlas = false; __app.S.changed(); const r = { scan: __app.parts.sdf === __app.parts.scanSdf, fem: __app.parts.meshes.femur.layers.mask, af: __app.parts.atlasMeshes.femur.layers.mask };
    __app.settings.parts.atlas = true; __app.S.changed(); return r; });
  ok(sw.scan && sw.fem === 16 && sw.af === 0, 'Scope view: colours -> scanned parts and their SDF again');

  // ---------- meniscus trace ----------
  await page.evaluate(() => __app.menu.setTab('men'));
  // a synthetic inner rim 2 mm further in (towards the centre) than the atlas free edge, at its height, every 10°
  const rim = await page.evaluate(async () => {
    const W = await import('/js/menwarp.js'), m = __app.parts.atlas.menisci.medial_meniscus, F = m.frame, P = __app.men.profileOf('medial_meniscus', F), out = [];
    for (let i = 0; i < 36; i++) if (P.rin[i] !== null && P.hin[i] !== null) { const th = (i + 0.5) / 36 * 2 * Math.PI; out.push(W.fromPolar(F, [th, P.rin[i] - 0.002, P.hin[i]])); }
    return out;
  });
  ok(rim.length >= 15, `synthetic medial inner rim: ${rim.length} points (10° apart), 2 mm beyond the atlas free edge`);
  const before = await page.evaluate(r => r.reduce((s, p) => s + Math.abs(__app.parts.menDist(...p)), 0) / r.length * 1000, rim);
  const goTo = async p => {
    await page.evaluate(p => { window.__tip = __toRoom(p); window.__dir = __dirRoom([0, -1, 0.3]); }, p);
    await page.waitForFunction(() => __app.rod.tipWorld(new __app.THREE.Vector3()).distanceTo(window.__tip) < 0.0003, null, { timeout: 5000 }).catch(() => {});
    await sleep(120);
  };
  await goTo(rim[0]);                                      // tip on the rim first, then press
  await page.evaluate(() => __dev.controllers.right.updateButtonValue('trigger', 1));
  for (let k = 0; k < rim.length; k++) {
    await goTo(rim[k]);
    // halfway to the next rim point too (not across the open part of the C)
    if (k + 1 < rim.length && Math.hypot(...rim[k + 1].map((x, a) => x - rim[k][a])) < 0.006) await goTo(rim[k].map((x, a) => (x + rim[k + 1][a]) / 2));
  }
  const recErr = await page.evaluate(r => {          // how far each recorded point is from the nearest target point
    const a = __app.settings.meniscus.mi, d = [];
    for (let i = 0; i < a.length; i += 3) d.push(Math.min(...r.map(q => Math.hypot(q[0] - a[i], q[1] - a[i + 1], q[2] - a[i + 2]))) * 1000);
    d.sort((x, y) => x - y); return { med: d[d.length >> 1], max: d[d.length - 1] };
  }, rim);
  console.log(`   recorded points to the target rim: median ${recErr.med.toFixed(2)} mm, max ${recErr.max.toFixed(2)} mm`);
  const rec = await page.evaluate(() => ({ recording: __app.men.recording, n: __app.men.count('mi'), live: __app.men.view().live }));
  console.log(`   while held: ${rec.live}`);
  ok(rec.recording && rec.n >= rim.length, `trigger held on the Menisci tab records the rim (${rec.n} points)`);
  await page.evaluate(() => __dev.controllers.right.updateButtonValue('trigger', 0));
  await sleep(600);
  // the fit runs on the next frame and the settings are saved 0.3 s later (the emulator is slow: wait for it)
  await page.waitForFunction(() => { const k = Object.keys(localStorage).find(x => /knee/i.test(x)); const m = k && JSON.parse(localStorage.getItem(k)).meniscus;
    return m && m.mi && m.mi.length > 0; }, null, { timeout: 10000 }).catch(() => {});
  const fit = await page.evaluate(r => ({ recording: __app.men.recording, text: __app.men.fitText.medial_meniscus, lat: __app.men.fitText.lateral_meniscus,
    after: r.reduce((s, p) => s + Math.abs(__app.parts.menDist(...p)), 0) / r.length * 1000, warp: !!__app.parts.menWarp.medial_meniscus,
    saved: JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /knee/i.test(k)) || 'null') || '{}').meniscus }), rim);
  console.log(`   medial: ${fit.text}`);
  console.log(`   synthetic rim to the meniscus (stop-rule field): ${before.toFixed(2)} → ${fit.after.toFixed(2)} mm`);
  ok(!fit.recording && fit.warp && /points/.test(fit.text), 'let go: the medial meniscus is fitted to the trace');
  ok(before > 1 && fit.after < 0.6, 'the stop rule follows the new meniscus shape (trace points now on its edge)');
  ok(/not traced/.test(fit.lat), 'lateral meniscus untouched (not traced)');
  ok(fit.saved && fit.saved.mi && fit.saved.mi.length === 3 * rec.n, 'trace points saved in the settings');
  await page.screenshot({ path: path.join(S, 'atlas-trace.png') });
  const a0 = await page.evaluate(() => __app.men.cur);
  await page.evaluate(() => __dev.controllers.right.updateButtonValue('a-button', 1)); await sleep(300);
  await page.evaluate(() => __dev.controllers.right.updateButtonValue('a-button', 0)); await sleep(200);
  ok(a0 === 'mi' && await page.evaluate(() => __app.men.cur) === 'mo', 'A = next rim (medial outer)');
  // use off -> back to the offline fit; on -> fitted again
  const off = await page.evaluate(() => { __app.men.toggleUse(); const a = !!__app.parts.menWarp.medial_meniscus; __app.men.toggleUse(); return [a, !!__app.parts.menWarp.medial_meniscus]; });
  ok(!off[0] && off[1], '"Use trace" off / on');

  // ---------- reload: trace kept ----------
  await page.evaluate(() => __app.xr.exit && __app.xr.exit());
  await sleep(500);
  await page.reload();
  await loaded();
  await page.waitForFunction(() => __app.men && __app.parts.menWarp.medial_meniscus, null, { timeout: 20000 }).catch(() => {});
  const re = await page.evaluate(() => ({ n: __app.men.count('mi'), warp: !!__app.parts.menWarp.medial_meniscus }));
  ok(re.n === rec.n && re.warp, `after reload: ${re.n} trace points, medial meniscus fitted again`);
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();

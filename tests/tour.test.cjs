// Browser test for Phase 6: timed diagnostic tour (js/tour.js) + speed (js/perf.js), IWER Quest 3 emulator.
// Checks: stops lie on the atlas surfaces, shader warm-up, Tour tab, a full tour (the scope is driven to each point),
// bone hits, trigger = start / A = skip, monitor lines, target marker, auto speed steps, panel redraw skipping,
// results saved + exported + kept after reload. Writes tour-*.png (panel, scope pictures at some stops).
// Run: serve the repo (python3 -m http.server 8123), then
//   node tests/tour.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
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
    r.fulfill({ path: path.join(dir, m[3]), contentType: m[3].endsWith('.wasm') ? 'application/wasm' : 'application/javascript' });
  });
  await ctx.addInitScript(IWER + `;window.__dev = new IWER.XRDevice(IWER.metaQuest3); __dev.installRuntime({ forceInstall: true });`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text().slice(0, 400)); });
  const loaded = async () => {
    await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
    await page.waitForFunction(() => __app.parts.atlas && __app.parts.atlasSdf && __app.parts.soft.loaded && __app.scope.warmMS >= 0, null, { timeout: 90000 });
  };
  await page.goto(PAGE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await loaded();

  // ---------- before MR: stops on the surfaces, shader warm-up, panel ----------
  const A = await page.evaluate(async () => {
    const p = __app.parts, sc = __app.scope, { STOPS } = await import('./js/tourmath.js');
    const near = (key, q) => { const P = p.atlasMeshes[key].geometry.attributes.position; let b = 1e9;
      for (let i = 0; i < P.count; i++) b = Math.min(b, Math.hypot(P.getX(i) - q[0], P.getY(i) - q[1], P.getZ(i) - q[2])); return b * 1000; };
    const d = STOPS.map((s, i) => s.pts.map((pt, j) => {
      const q = __app.tour.point(i, j);
      return s.name.includes('ACL') ? near('acl', q) : s.name === 'PCL' ? near('pcl', q)
        : pt.follows && pt.follows.endsWith('meniscus') ? Math.abs(p.menDist(...q)) * 1000 : Math.abs(sc.hardDist(...q)) * 1000;
    }));
    const n0 = __app.renderer.info.programs.length;
    __app.rodMount.visible = true;                         // as in MR: the scope light hangs on the rod
    sc.render(1 / 72);                                     // first scope picture: no new shaders (warmed up)
    __app.rodMount.visible = false;
    const n1 = __app.renderer.info.programs.length;
    __app.menu.setTab('tour');
    const pn = __app.panel, c0 = pn.drawCount; pn.draw(); pn.draw();
    return { d, n0, n1, warm: __app.scope.warmMS, tabs: pn.items.filter(i => i.y === 14).map(i => i.label), same: pn.drawCount === c0 };
  });
  console.log(`   surface distance (mm): ${A.d.map(x => x.map(v => v.toFixed(2)).join('/')).join(', ')}`);
  ok(A.d.flat().every(v => v < 1.0), 'every stop point lies on its surface (< 1 mm: cartilage, meniscus, ACL/PCL)');
  ok(A.n1 === A.n0, `shader warm-up (${A.warm} ms): the first scope picture compiles no new shaders (${A.n0} -> ${A.n1})`);
  ok(A.tabs.length === 11 && A.tabs[6] === 'Tour', `panel has 11 tabs incl. Tour (${A.tabs.join(', ')})`);
  ok(A.same, 'panel: draw() with nothing changed does not redraw');

  // ---------- MR: calibrated rod, registered knee, rod driver ----------
  await page.evaluate(() => {
    const T = __app.THREE, s = __app.settings;
    Object.assign(s.calib, { use: true, hasTip: true, tipM: [0.03, -0.06, -0.14], hasAxis: true, axis: [-0.0435, -0.3478, -0.9365], tipRmsMM: 1, axisErrDeg: 1 });
    s.filter.on = false;
    s.perf.auto = false;                      // the emulator runs ~10 fps: auto speed is tested on its own below
    s.scope.lensDeg = 0;                      // 0° lens: the view looks along the rod (easy to aim in the test)
    s.optics.res = 512;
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
    window.__toRoom = p => V(...p).applyMatrix4(__app.scope.kneeWrap.matrixWorld);
    window.__dirRoom = d => V(...d).transformDirection(__app.scope.kneeWrap.matrixWorld);
  });
  const tipAt = async (p, d, wait = 300) => {
    await page.evaluate(([p, d]) => { window.__tip = __toRoom(p); window.__dir = __dirRoom(d); }, [p, d]);
    await page.waitForFunction(() => __app.rod.tipWorld(new __app.THREE.Vector3()).distanceTo(window.__tip) < 0.0003, null, { timeout: 5000 }).catch(() => {});
    await sleep(wait);
  };
  const press = async id => {   // a real button press on the emulated right controller
    await page.evaluate(id => __dev.controllers.right.updateButtonValue(id, 1), id); await sleep(250);
    await page.evaluate(id => __dev.controllers.right.updateButtonValue(id, 0), id); await sleep(250);
  };
  const shot = async name => {
    const png = await page.evaluate(() => new Promise(res => __app.xr.session.requestAnimationFrame(() => {
      const n = 384, buf = __app.scope.snapshot(n), c = document.createElement('canvas'); c.width = c.height = n;
      const g = c.getContext('2d'), img = g.createImageData(n, n);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) img.data.set([...buf.subarray(((n - 1 - y) * n + x) * 4, ((n - 1 - y) * n + x) * 4 + 3), 255], (y * n + x) * 4);
      g.putImageData(img, 0, 0); res(c.toDataURL('image/png'));
    })));
    fs.writeFileSync(path.join(S, `tour-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
  };
  // a lens place 6–14 mm from the point, in the joint fluid, near bone (no envelope push), clear line of sight
  const findLens = (i, j) => page.evaluate(async ([i, j]) => {
    const T = __app.THREE, sc = __app.scope, cav = __app.parts.soft.cavity.fields.cavity, { viewCheck } = await import('./js/tourmath.js');
    const t = new T.Vector3(...__app.tour.point(i, j)), o = { coneDeg: 12, minMM: 3, maxMM: 25 };
    let best = null;
    for (let k = 0; k < 6000; k++) {
      const L = t.clone().addScaledVector(new T.Vector3().randomDirection(), 0.006 + Math.random() * 0.008);
      if (sc.stopDist(L.x, L.y, L.z) < 0.0015 || sc.hardDist(L.x, L.y, L.z) > 0.012 || cav.dist(L.x, L.y, L.z) > -0.001) continue;
      const v = t.clone().sub(L).normalize();
      if (!viewCheck(L.toArray(), v.toArray(), t.toArray(), o, sc.stopDist).ok) continue;
      const m = sc.stopDist(L.x, L.y, L.z);
      if (!best || m > best.m) best = { m, L: L.toArray(), d: v.toArray() };
    }
    return best;
  }, [i, j]);

  // ---------- a full tour: trigger on the Tour tab starts it, each point is held in the centre ----------
  await page.evaluate(() => __app.menu.setTab('tour'));
  await tipAt([0.0, -0.04, 0.02], [0, 0, -1]);
  await press('trigger');
  ok(await page.evaluate(() => __app.tour.state === 'run'), 'right trigger on the Tour tab starts the tour');
  const stops = await page.evaluate(async () => (await import('./js/tourmath.js')).STOPS.map(s => ({ name: s.name, n: s.pts.length })));
  const times = [];
  for (let i = 0; i < stops.length; i++) for (let j = 0; j < stops[i].n; j++) {
    const L = await findLens(i, j);
    if (!L) { ok(false, `no lens place found for ${stops[i].name} ${j}`); continue; }
    const t0 = Date.now();
    await tipAt(L.L, L.d, 0);
    const seen = await page.waitForFunction(([i, j]) => __app.tour.i > i || __app.tour.j > j || __app.tour.state === 'done', [i, j], { timeout: 15000 }).then(() => true).catch(() => false);
    const why = await page.evaluate(() => __app.tour.whyText());
    times.push(((Date.now() - t0) / 1000).toFixed(1));
    ok(seen, `stop ${i + 1}${stops[i].n > 1 ? String.fromCharCode(97 + j) : ''} ${stops[i].name}: seen (lens ${(L.m * 1000).toFixed(1)} mm off bone)${seen ? '' : ` — ${why}`}`);
    if ([0, 2, 5, 8].includes(i) && j === 0) await shot(`stop${i + 1}`);
    if (i === 2) {
      const mon = await page.evaluate(() => ({ lines: __app.scope.tourLines, key: __app.scope.infoKey }));
      ok(mon.lines.some(l => l.startsWith('4/9')) && mon.key.includes('4/9'), `monitor shows the tour (${mon.lines.join(' | ')})`);
    }
  }
  console.log(`   time per point (s, emulator ~10 fps): ${times.join(' ')}`);
  const R1 = await page.evaluate(() => ({ st: __app.tour.state, r: __app.settings.tour.results.slice(-1)[0], rows: [0, 5, 8].map(k => __app.tour.row(k).right) }));
  ok(R1.st === 'done' && R1.r && R1.r.seen === 9 && R1.r.missed === 0, `tour done: all 9 seen (${JSON.stringify(R1.r)})`);
  ok(R1.r && R1.r.timeS > 5 && R1.r.pathMM > 20 && R1.r.stopsS.every((t, k, a) => t > 0 && (!k || t >= a[k - 1])), 'result: time, tip path, the time of each stop in order');
  ok(R1.rows.every(x => /^\d+:\d\d$/.test(x)), `panel rows show the time of each stop (${R1.rows.join(', ')})`);
  await page.evaluate(() => __app.panel.draw());
  await page.screenshot({ path: path.join(S, 'tour-page.png') });

  // ---------- bone hits + A = skip + target marker ----------
  const surf = await page.evaluate(() => {   // a femoral cartilage point with open space 6 mm along its normal
    const p = __app.parts, g = p.atlasMeshes.femoral_cartilage.geometry, P = g.attributes.position, N = g.attributes.normal, f = __app.scope.hardDist;
    for (let i = 0; i < P.count; i += 7) {
      const a = [P.getX(i), P.getY(i), P.getZ(i)], n = [N.getX(i), N.getY(i), N.getZ(i)], q = k => a.map((x, j) => x + k * n[j]);
      if (Math.abs(f(...a)) < 0.0002 && [0.002, 0.004, 0.006].every(k => __app.scope.stopDist(...q(k)) > k - 0.0004)) return { a, n };
    }
  });
  await press('trigger');
  await page.evaluate(() => { __app.settings.tour.marker = true; __app.S.changed(); });
  const off = k => surf.a.map((x, j) => x + k * surf.n[j]), into = surf.n.map(x => -x);
  await tipAt(off(0.005), into, 400);
  await tipAt(off(0.0002), into, 600);       // touch
  await tipAt(off(-0.001), into, 400);       // stays in contact
  await tipAt(off(0.004), into, 400);        // lift 4 mm
  await tipAt(off(0.0), into, 600);          // touch again
  const H = await page.evaluate(() => ({ hits: __app.tour.hits.n, mk: __app.tour.marker.visible, mkAt: __app.tour.marker.position.toArray(), pt: __app.tour.point() }));
  ok(H.hits === 2, `bone hits counted with hysteresis: 2 touches = ${H.hits}`);
  ok(H.mk && H.mkAt.every((x, k) => Math.abs(x - H.pt[k]) < 1e-9), 'target marker on: shown at the current target');
  for (let k = 0; k < 9; k++) await press('a-button');
  const R2 = await page.evaluate(() => ({ st: __app.tour.state, r: __app.settings.tour.results.slice(-1)[0], n: __app.settings.tour.results.length }));
  ok(R2.st === 'done' && R2.r.missed === 9 && R2.r.hits === 2 && R2.n === 2, `A skips each stop: done, missed 9, hits 2 (${R2.n} results saved)`);
  await page.evaluate(() => { __app.settings.tour.marker = false; __app.S.changed(); });
  await page.evaluate(() => __app.panel.draw());
  await page.screenshot({ path: path.join(S, 'tour-page2.png') });

  // ---------- auto speed: the slow emulator makes it step down; the scope picture follows ----------
  const fr = await page.evaluate(() => ({ fr: __app.xr.session.frameRate, list: __app.xr.session.supportedFrameRates ? Array.from(__app.xr.session.supportedFrameRates) : null, fps: __app.speed.fps }));
  console.log(`   headset frame rate ${fr.fr || 'n/a'} (supported ${fr.list ? fr.list.join('/') : 'n/a'}), emulator ${fr.fps.toFixed(1)} fps`);
  await page.evaluate(() => { __app.settings.optics.res = 1024; __app.settings.perf.auto = true; __app.S.changed(); });
  await page.waitForFunction(() => __app.speed.level >= 1, null, { timeout: 40000 }).catch(() => {});
  const SP = await page.evaluate(() => ({ lv: __app.speed.level, w: __app.scope.rt.width, saved: __app.settings.perf.level, text: __app.speed.text() }));
  console.log(`   ${SP.text}`);
  ok(SP.lv >= 1 && SP.w <= 768 && SP.saved === SP.lv, `auto speed: slow frames -> step ${SP.lv}: picture ${SP.w} px (saved)`);
  const SP3 = await page.evaluate(async () => {
    const sp = __app.speed, sc = __app.scope, n = () => new Promise(r => __app.xr.session.requestAnimationFrame(r));
    sp.changedT = 1e12;                        // hold the step for this check (no automatic change)
    sp.setLevel(3); await n(); const a = { w: sc.rt.width, s: sc.rt.samples };
    const r = __app.renderer, orig = r.render; let pics = 0, frames = 0;
    r.render = function (s, c) { if (c === sc.camera) pics++; return orig.apply(this, arguments); };   // count scope pictures
    sp.setLevel(4); await n(); pics = 0;
    for (let k = 0; k < 8; k++) { await n(); frames++; }
    r.render = orig;
    return { a, pics, frames };
  });
  ok(SP3.a.w === 512 && SP3.a.s === 2, `step 3: picture 512 px, 2× smoothing (${SP3.a.w} px, ${SP3.a.s}×)`);
  ok(SP3.pics === SP3.frames / 2, `step 4: scope picture every 2nd frame (${SP3.pics} pictures in ${SP3.frames} frames)`);
  await page.evaluate(() => { __app.speed.changedT = 0; __app.settings.perf.auto = false; __app.S.changed(); });
  const SP2 = await page.evaluate(() => ({ w: __app.scope.rt.width, s: __app.scope.rt.samples }));
  ok(SP2.w === 1024 && SP2.s === 4, `auto speed off: full picture again (${SP2.w} px, ${SP2.s}×)`);
  const lit = await page.evaluate(() => new Promise(res => __app.xr.session.requestAnimationFrame(() => {
    const sc = __app.scope, N = sc.rt.width, buf = new Uint8Array(N * N * 4);
    __app.renderer.readRenderTargetPixels(sc.rt, 0, 0, N, N, buf);
    let s = 0; for (let i = 0; i < buf.length; i += 4 * 97) s += buf[i] + buf[i + 1] + buf[i + 2]; res(s);
  })));
  ok(lit > 0, 'scope picture still drawn after the size/smoothing changes');

  // ---------- exit, export, reload ----------
  await page.evaluate(() => __app.xr.exit());
  await page.waitForFunction(() => !__app.renderer.xr.isPresenting, null, { timeout: 10000 });
  const info = await page.textContent('#tourinfo');
  ok(/missed 9/.test(info) && /missed 0/.test(info), 'web page lists the tours');
  await page.evaluate(() => { document.getElementById('tourbox').open = true; });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnTourExport')]);
  const J = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  ok(J.kind === 'knee-tour-results' && J.results.length === 2 && J.stops.length === 9, `Export tour results: ${dl.suggestedFilename()} (2 tours, 9 stop names)`);
  await sleep(500);
  await page.reload();
  await loaded();
  const after = await page.evaluate(() => ({ n: __app.settings.tour.results.length, auto: __app.settings.perf.auto }));
  ok(after.n === 2 && after.auto === false, 'after reload: tour results and speed settings kept');

  ok(!errors.length, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

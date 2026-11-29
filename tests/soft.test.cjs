// Browser test for Phase 3: soft tissue that bends away from the scope (js/soft.js), IWER Quest 3 emulator.
// Run: serve the repo (python3 -m http.server 8123), then
//   node tests/soft.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Scope pictures (soft-*.png, the raw scope render, before the fisheye) are written into <dir>.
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

  // ---------- loaded, replaces the scanned capsule + fat pad in the ATLAS view ----------
  const L = await page.evaluate(() => {
    const p = __app.parts, s = p.soft, m = s.meshes;
    return { loaded: s.loaded, keys: Object.keys(m), info: s.info,
      attr: Object.values(m).every(x => x.geometry.attributes._soft && x.geometry.attributes._soft.itemSize === 4 && x.geometry.attributes._soft.normalized),
      masks: Object.fromEntries(Object.entries(m).map(([k, x]) => [k, x.layers.mask])),
      scanCapsule: p.meshes.capsule ? p.meshes.capsule.layers.mask : 0, scanFat: p.meshes.fat_pad ? p.meshes.fat_pad.layers.mask : 0,
      list: p.list().map(x => x.key), page: document.getElementById('partsinfo').textContent };
  });
  console.log(`   ${L.info.parts.map(x => `${x.key} ${x.triangles}`).join(', ')} triangles; plica ${JSON.stringify(L.info.plica)}; mucosum ${JSON.stringify(L.info.mucosum)}; fronds ${JSON.stringify(L.info.fronds)}`);
  ok(L.loaded && ['synovium', 'medial_plica', 'lig_mucosum', 'fronds'].every(k => L.keys.includes(k)) && L.info.triangles < 80000,
    `soft tissue loaded: ${L.keys.length} parts, ${L.info.triangles} triangles, ${(L.info.bytes / 1e6).toFixed(2)} MB`);
  ok(L.attr, 'every part carries _soft (free, fat, phase, sway; 4 bytes per vertex)');
  ok(Object.values(L.masks).every(x => x === 16) && L.scanCapsule === 0 && L.scanFat === 0, 'the scope sees the soft tissue; the scanned capsule + fat pad are hidden (replaced)');
  ok(L.list.length <= 20 && L.list.includes('synovium') && L.list.includes('fronds') && !L.list.includes('capsule'), `Parts tab lists ${L.list.length} parts (≤ 20 buttons)`);
  ok(/Soft tissue/.test(L.page), 'page box mentions the soft tissue');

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
    window.__toRoom = p => V(...p).applyMatrix4(__app.scope.kneeWrap.matrixWorld);
    window.__dirRoom = d => V(...d).transformDirection(__app.scope.kneeWrap.matrixWorld);
  });
  /** Put the real tip at scan point p (metres) with the scope pointing along d (scan frame); wait until it is there. */
  const tipAt = async (p, d, wait = 400) => {
    await page.evaluate(([p, d]) => { window.__tip = __toRoom(p); window.__dir = __dirRoom(d); }, [p, d]);
    await page.waitForFunction(() => __app.rod.tipWorld(new __app.THREE.Vector3()).distanceTo(window.__tip) < 0.0003, null, { timeout: 5000 }).catch(() => {});
    await sleep(wait);
  };
  const mm = a => a.map(x => x / 1000);
  // scope picture: share of fat-pad-yellow pixels in the round middle, and a PNG for the eye
  const shot = async name => {
    // Phase 4 auto-exposure: the emulator draws only a few frames a second, wait until the exposure has settled
    for (let t = 0; t < 30; t++) {
      const m = await inFrame(() => __app.scope.meter.mean);
      if (m && Math.abs(Math.log(m / 0.16)) < 0.3) break;
      await sleep(500);
    }
    const r = await inFrame(() => {
      const sc = __app.scope, N = sc.rt.width, buf = new Uint8Array(N * N * 4);
      __app.renderer.readRenderTargetPixels(sc.rt, 0, 0, N, N, buf);
      let fat = 0, lit = 0, n = 0;
      for (let y = 0; y < N; y += 2) for (let x = 0; x < N; x += 2) {
        if ((x - N / 2) ** 2 + (y - N / 2) ** 2 > (N / 2) ** 2) continue;
        const i = (y * N + x) * 4, R = buf[i], G = buf[i + 1], B = buf[i + 2];
        n++; if (R + G + B > 45) lit++;
        if (R > 25 && G > 0.68 * R && B < 0.72 * G) fat++;
      }
      const c = document.createElement('canvas'); c.width = c.height = 512;
      const g = c.getContext('2d'), img = g.createImageData(512, 512);
      for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {      // half size, flipped (GL rows start at the bottom)
        const s = ((N - 1 - 2 * y) * N + 2 * x) * 4, d = (y * 512 + x) * 4;
        img.data.set([buf[s], buf[s + 1], buf[s + 2], 255], d);
      }
      g.putImageData(img, 0, 0);
      return { fat: fat / n, lit: lit / n, png: c.toDataURL('image/png') };
    });
    fs.writeFileSync(path.join(S, `soft-${name}.png`), Buffer.from(r.png.split(',')[1], 'base64'));
    return r;
  };
  const st = () => inFrame(() => {
    const sc = __app.scope, s = __app.parts.soft;
    return { tissue: sc.tissue, tint: sc.screen.material.uniforms.tissue.value.w, lens: sc.lensScan, clamped: sc.clamped, outside: sc.outside, tipMM: sc.tipMM, W: Array.from(s.U.uW.value), R: s.U.uR.value, time: s.U.uTime.value };
  });

  // ---------- entry through the anterolateral portal: the fat pad blocks part of the view, then the joint opens ----------
  const P0 = [-16, -34, 34], P1 = [-10, -37, 4];
  const D = P1.map((x, a) => x - P0[a]), Dn = D.map(x => x / Math.hypot(...D));
  const entry = [];
  for (const f of [0.25, 0.5, 0.75, 1]) {
    await tipAt(mm(P0.map((x, a) => x + f * D[a])), Dn, 900);
    const r = await shot(`entry${Math.round(f * 100)}`), s = await st();
    entry.push({ f, fat: r.fat, lit: r.lit, clamped: s.clamped, outside: s.outside, tissue: s.tissue, tint: s.tint });
  }
  console.log(`   entry (portal -> notch): ${entry.map(e => `${Math.round(e.f * 100)} %: fat ${(100 * e.fat).toFixed(0)} %, lit ${(100 * e.lit).toFixed(0)} %`).join(' · ')}`);
  ok(entry[0].fat > 0.2, `on entry the fat pad fills part of the view (${(100 * entry[0].fat).toFixed(0)} % yellow)`);
  ok(entry[3].fat < entry[0].fat - 0.1 && entry[3].lit > 0.3, `deeper in, the joint opens (${(100 * entry[3].fat).toFixed(0)} % yellow, ${(100 * entry[3].lit).toFixed(0)} % lit)`);
  ok(entry.every(e => !e.clamped), 'soft tissue never stops the lens (no "TOUCHING" in the fat pad)');
  console.log(`   lens in tissue: ${entry.map(e => e.tissue ? `${e.tissue.mm.toFixed(1)} mm${e.tissue.fat ? ' fat' : ''}, tint ${e.tint.toFixed(2)}` : '—').join(' · ')}`);
  ok(entry[0].tissue && entry[0].tissue.fat && entry[0].tint > 0 && entry[0].tint <= 0.6, 'in the fat pad: a yellow haze on the monitor (≤ 60 %, you still see a little)');
  ok(entry[3].tissue && entry[3].tissue.mm === 0 && entry[3].tint === 0, 'in the joint space: no haze');

  // ---------- push into the synovial wall: tissue moves out of the scope, then springs back slowly ----------
  const wall = await page.evaluate(() => {
    const s = __app.parts.soft, g = s.meshes.synovium.geometry, P = g.attributes.position, N = g.attributes.normal, A = g.attributes._soft;
    const f = (x, y, z) => __app.scope.stopDist(x, y, z);
    for (let i = 0; i < P.count; i += 3) {
      if (A.getX(i) < 0.99 || A.getY(i) > 0.05) continue;            // free wall, not fat pad
      const p = [P.getX(i), P.getY(i), P.getZ(i)], n = [N.getX(i), N.getY(i), N.getZ(i)];
      const d0 = f(...p), din = f(...p.map((x, k) => x + 0.012 * n[k])), dout = f(...p.map((x, k) => x - 0.003 * n[k]));
      if (p[2] > -0.025 && d0 > 0.004 && d0 < 0.009 && din > 0.003 && dout > 0.003 && dout < 0.012) return { i, p, n };
    }
    return null;
  });
  ok(!!wall, `found a free synovial wall point in reach (${wall && wall.p.map(x => (x * 1000).toFixed(0)).join(', ')} mm)`);
  const clearance = () => inFrame(i => {   // moved wall near the scope: smallest distance to the scope line (mm) and push of vertex i
    const s = __app.parts.soft, T = __app.THREE, g = s.meshes.synovium.geometry, P = g.attributes.position, A = s.U.uA.value[0], B = s.U.uB.value[0];
    let min = Infinity, n = 0;
    for (let k = 0; k < P.count; k++) {
      const p = new T.Vector3().fromBufferAttribute(P, k);
      if (p.distanceTo(A) > 0.008 || g.attributes._soft.getX(k) < 0.999) continue;
      const q = s.moved('synovium', k), ab = B.clone().sub(A), t = Math.min(1, Math.max(0, q.clone().sub(A).dot(ab) / ab.lengthSq()));
      min = Math.min(min, q.distanceTo(A.clone().addScaledVector(ab, t)) * 1000); n++;
    }
    const p = new T.Vector3().fromBufferAttribute(P, i);
    return { min, n, pushMM: s.moved('synovium', i).distanceTo(p) * 1000 };
  }, wall.i);
  const pushOf = () => inFrame(i => {                    // push of vertex i only (fast)
    const s = __app.parts.soft, g = s.meshes.synovium.geometry;
    return s.moved('synovium', i).distanceTo(new __app.THREE.Vector3().fromBufferAttribute(g.attributes.position, i)) * 1000;
  }, wall.i);
  const out = d => wall.p.map((x, k) => x + d * wall.n[k]), into = wall.n.map(x => -x);
  await tipAt(out(0.006), into, 900);
  await shot('wall-near');
  await tipAt(out(-0.002), into, 1200);                   // 2 mm beyond the wall's resting place
  const c1 = await clearance(), s1 = await st();
  await shot('wall-through');
  console.log(`   scope 2 mm into the wall: ${c1.n} free wall vertices within 8 mm, nearest to the scope line ${c1.min.toFixed(2)} mm (push radius ${(s1.R * 1000).toFixed(1)} mm); the touched vertex moved ${c1.pushMM.toFixed(2)} mm`);
  ok(c1.n > 20 && c1.min >= s1.R * 1000 - 0.01, 'no free tissue stays inside the scope (all ≥ the push radius from its centre line)');
  ok(c1.pushMM > 2, 'the wall where the scope pushed moved out of the way');
  ok(!s1.clamped, 'the wall did not stop the lens');
  console.log(`   lens 2 mm beyond the wall: in tissue ${s1.tissue && s1.tissue.mm.toFixed(1)} mm, pink tint ${s1.tint.toFixed(2)}`);
  ok(s1.tissue && !s1.tissue.fat && s1.tint > 0.3, 'pushed through the synovium: the monitor turns pink (red-out)');
  // the emulator is slow (a few frames a second), so the spring back is made slower (1.5 s) to see it clearly
  await page.evaluate(() => { __app.settings.soft.springS = 1.5; });
  await tipAt(out(0.012), wall.n.map(x => -x), 0);       // pull back 12 mm into the joint
  const c2 = { pushMM: await pushOf() }, t2 = Date.now();
  await sleep(5000);
  const c3 = { pushMM: await pushOf() }, s3 = await st();
  await page.evaluate(() => { __app.settings.soft.springS = 0.6; });
  console.log(`   pulled back 12 mm: the touched vertex is still moved ${c2.pushMM.toFixed(2)} mm, ${((Date.now() - t2) / 1000).toFixed(1)} s later ${c3.pushMM.toFixed(2)} mm (spring back 1.5 s); past places pushing now: ${s3.W.slice(1).filter(w => w > 0).length}`);
  ok(c2.pushMM > c3.pushMM + 1, 'spring back: the tissue returns slowly, not at once');
  ok(c3.pushMM < 0.5, 'after 5 s it is back (only the far scope\'s small bulge is left)');

  // ---------- settings: push size, sway, on/off ----------
  const t0 = (await st()).time; await sleep(500); const t1 = (await st()).time;
  ok(t1 > t0, 'fronds float (sway clock runs)');
  const sw = await page.evaluate(async () => {
    const s = __app.settings.soft; s.pushMM = 5; s.sway = false; __app.S.changed();
    await new Promise(r => setTimeout(r, 400));
    const R = __app.parts.soft.U.uR.value, T = __app.parts.soft.U.uTime.value;
    s.on = false; __app.S.changed();
    const off = Object.values(__app.parts.soft.meshes).every(m => m.layers.mask === 0);
    await new Promise(r => setTimeout(r, 300));
    const W = Array.from(__app.parts.soft.U.uW.value);
    s.on = true; s.pushMM = 3; s.sway = true; __app.S.changed();
    const on = Object.values(__app.parts.soft.meshes).every(m => m.layers.mask === 16);
    return { R, T, off, on, W };
  });
  ok(Math.abs(sw.R - 0.005) < 1e-9 && sw.T === 0, '"Scope pushes tissue 5 mm" -> push radius 5 mm; sway off stops the floating');
  ok(sw.off && sw.on && sw.W.every(w => w === 0), 'Soft tissue off: hidden and no push; on again: shown');

  // ---------- views for the eye: pouch, medial gutter (plica), notch (ligamentum mucosum) ----------
  // medial plica: look at the free edge in the middle of the shelf from the joint space 8–12 mm away (most room around)
  const pl = await page.evaluate(() => {
    const s = __app.parts.soft, P = s.meshes.medial_plica.geometry.attributes.position, sc = __app.scope, T = __app.THREE;
    const m = new T.Vector3().fromBufferAttribute(P, Math.floor(P.count / 36) * 18 + 9);   // middle row, free edge
    let best = null, seed = 3;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    for (let k = 0; k < 400; k++) {
      const p = m.clone().add(new T.Vector3(rnd(), rnd(), rnd()).normalize().multiplyScalar(0.008 + 0.008 * (rnd() + 0.5) / 2));
      const h = sc.hardDist(p.x, p.y, p.z);
      if (s.tissueAt(p.toArray()).mm === 0 && (!best || h > best.h)) best = { h, p };
    }
    return best && { p: best.p.toArray().map(x => x * 1000), t: m.toArray().map(x => x * 1000) };
  });
  const views = [['pouch', [-4, 4, 6], [-4, 2, -30]], ['notch', [-12, -38, 14], [-4, -32, 0]]];
  if (pl) views.push(['plica', pl.p, pl.t]);
  for (const [name, p, t] of views) {
    const d = t.map((x, a) => x - p[a]), n = Math.hypot(...d);
    await tipAt(mm(p), d.map(x => x / n), 900);
    await shot(name);
  }
  const progs = await page.evaluate(() => __app.renderer.info.programs.length);
  ok(progs > 0 && errors.length === 0, 'shaders compiled, no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));

  // ---------- reload: settings kept ----------
  await page.evaluate(() => { __app.settings.soft.pushMM = 4; __app.S.changed(); __app.S.save(); });
  await page.evaluate(() => __app.xr.exit && __app.xr.exit());
  await sleep(500);
  await page.reload();
  await loaded();
  ok(await page.evaluate(() => __app.settings.soft.pushMM === 4 && __app.parts.soft.loaded), 'after reload: soft tissue loaded again, push size kept');
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();

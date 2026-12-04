// Browser test for Phase 4: scope optics (js/optics.js, js/scope.js), IWER Quest 3 emulator.
// Checks: wet tissue materials, light fall-off, auto-exposure, haze, particles + bubbles, lens distortion maths,
// colour fringe / noise switches, picture size, Optics tab, settings saved. Writes optics-*.png (the monitor picture).
// Run: serve the repo (python3 -m http.server 8123), then
//   node tests/optics.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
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
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text().slice(0, 400)); });
  const loaded = async () => {
    await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
    await page.waitForFunction(() => __app.parts.atlas && __app.parts.atlasSdf && __app.parts.soft.loaded, null, { timeout: 60000 });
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

  // ---------- materials + maths (no headset needed) ----------
  const M = await page.evaluate(async () => {
    const p = __app.parts, o = await import('./js/optics.js');
    const looks = Object.fromEntries(Object.entries(p.atlasMeshes).map(([k, m]) => [k, [m.material.type, m.material.userData.look, m.material.clearcoat]]));
    const soft = Object.values(p.soft.meshes).map(m => [m.material.type, m.material.userData.look, m.material.clearcoat]);
    const tm = 50 * Math.PI / 180, lens = [0, 50, 100].map(pct => {
      const k = o.distortK(pct, tm), r = [0, 0.25, 0.5, 0.75, 1].map(x => o.lensTheta(x, k, tm));
      return { pct, k, mid: r[2] / tm, edge: r[4] / tm, mono: r.every((x, i) => !i || x > r[i - 1]) };
    });
    const scanLook = Object.values(p.meshes).every(m => m.userData.looks.colour.userData.look === 'plain');
    return { looks, soft, lens, scanLook, tabs: __app.panel.items.filter(i => i.y === 14).map(i => i.label) };
  });
  console.log(`   atlas looks: ${Object.entries(M.looks).map(([k, v]) => `${k} ${v[1]}`).join(', ')}`);
  ok(Object.values(M.looks).every(v => v[0] === 'MeshPhysicalMaterial' && v[2] > 0) && M.soft.every(v => v[0] === 'MeshPhysicalMaterial' && v[1] === 'soft' && v[2] > 0),
    'atlas + soft tissue: wet physical materials with a clear coat');
  ok(M.looks.femoral_cartilage[1] === 'cartilage' && M.looks.medial_meniscus[1] === 'meniscus' && M.looks.acl[1] === 'ligament' && M.looks.femur[1] === 'bone',
    'each tissue has its own look (cartilage, meniscus, ligament, bone)');
  ok(M.scanLook, 'scanned parts: light fall-off + haze only (plain look)');
  console.log(`   lens: ${M.lens.map(l => `${l.pct} %: k ${l.k.toFixed(2)}, half radius sees ${(100 * l.mid).toFixed(0)} % of the edge angle`).join(' · ')}`);
  ok(M.lens.every(l => Math.abs(l.edge - 1) < 1e-9 && l.mono), 'lens mapping: the edge is always the lens half angle, angle grows with radius');
  ok(Math.abs(M.lens[1].k) < 1e-12 && Math.abs(M.lens[1].mid - 0.5) < 1e-9 && M.lens[0].mid > 0.55 && M.lens[2].mid < 0.45,
    'distortion 0 % = none (rectilinear), 50 % = equidistant fisheye, 100 % = stronger barrel');
  ok(M.tabs.length === 12 && M.tabs.includes('Optics'), `panel has 12 tabs incl. Optics (${M.tabs.join(', ')})`);

  // ---------- MR: calibrated rod, registered knee, rod driver ----------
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
  const tipAt = async (p, d, wait = 400) => {
    await page.evaluate(([p, d]) => { window.__tip = __toRoom(p); window.__dir = __dirRoom(d); }, [p, d]);
    await page.waitForFunction(() => __app.rod.tipWorld(new __app.THREE.Vector3()).distanceTo(window.__tip) < 0.0003, null, { timeout: 5000 }).catch(() => {});
    await sleep(wait);
  };
  const set = (fn, arg) => page.evaluate(([src, arg]) => { new Function('s', 'arg', `return (${src})(s, arg)`)(__app.settings, arg); __app.S.changed(); }, [fn.toString(), arg]);
  // mean of the raw scope picture (0..255): centre 10 % of the width, or the whole lens circle
  const centre = () => inFrame(() => {
    const sc = __app.scope, N = sc.rt.width, buf = new Uint8Array(N * N * 4);
    __app.renderer.readRenderTargetPixels(sc.rt, 0, 0, N, N, buf);
    let s = 0, n = 0;
    for (let y = N * 0.45; y < N * 0.55; y += 2) for (let x = N * 0.45; x < N * 0.55; x += 2) { const i = (Math.floor(y) * N + Math.floor(x)) * 4; s += (buf[i] + buf[i + 1] + buf[i + 2]) / 3; n++; }
    return { mean: s / n, gain: sc.gain, meter: sc.meter.mean };
  });
  // the round monitor picture (lens, fringe, noise, vignette, red-out), saved as a PNG
  const shot = async name => {
    const r = await inFrame(() => {
      const n = 512, buf = __app.scope.snapshot(n), c = document.createElement('canvas'); c.width = c.height = n;
      const g = c.getContext('2d'), img = g.createImageData(n, n);
      let corner = 0, mid = 0;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const s = ((n - 1 - y) * n + x) * 4, d = (y * n + x) * 4;
        img.data.set([buf[s], buf[s + 1], buf[s + 2], 255], d);
        if (x < 30 && y < 30) corner = Math.max(corner, buf[s] + buf[s + 1] + buf[s + 2]);
        if (Math.abs(x - n / 2) < 40 && Math.abs(y - n / 2) < 40) mid += (buf[s] + buf[s + 1] + buf[s + 2]) / 3 / 6400;
      }
      g.putImageData(img, 0, 0);
      let mx = 0; for (let i = 0; i < buf.length; i += 4) mx = Math.max(mx, buf[i] + buf[i + 1] + buf[i + 2]);
      return { png: c.toDataURL('image/png'), corner, mid, mx };
    });
    fs.writeFileSync(path.join(S, `optics-${name}.png`), Buffer.from(r.png.split(',')[1], 'base64'));
    return r;
  };

  // ---------- light fall-off (auto-exposure off, 0° lens, soft tissue hidden): 6 mm vs 12 mm from the cartilage ----------
  const spot = await page.evaluate(() => {
    const p = __app.parts, g = p.atlasMeshes.femoral_cartilage.geometry, P = g.attributes.position, N = g.attributes.normal;
    const f = (x, y, z) => __app.scope.stopDist(x, y, z);
    for (let i = 0; i < P.count; i += 5) {
      const a = [P.getX(i), P.getY(i), P.getZ(i)], n = [N.getX(i), N.getY(i), N.getZ(i)];
      const q = k => a.map((x, j) => x + k * n[j]);
      if (Math.abs(f(...a)) > 0.0003) continue;
      if ([0.002, 0.004, 0.006, 0.008, 0.01, 0.012, 0.014].every(k => f(...q(k)) > k - 0.0004)) return { a, n };
    }
    return null;
  });
  ok(!!spot, `found a cartilage point with 14 mm free above it (${spot && spot.a.map(x => (x * 1000).toFixed(1)).join(', ')} mm)`);
  const above = k => spot.a.map((x, j) => x + k / 1000 * spot.n[j]), down = spot.n.map(x => -x);
  await set(s => { s.optics.autoExp = false; s.optics.saline = false; s.optics.hazePct = 0; s.scope.lensDeg = 0; s.scope.lightPct = 20; s.soft.on = false; });
  await tipAt(above(6), down, 1200);
  const b3 = await centre();
  await tipAt(above(12), down, 1200);
  const b6 = await centre();
  console.log(`   centre brightness (0–255, sRGB) at 6 mm: ${b3.mean.toFixed(0)}, at 12 mm: ${b6.mean.toFixed(0)}`);
  const lin = v => ((v / 255 + 0.055) / 1.055) ** 2.4;
  const ratio = lin(b3.mean) / Math.max(1e-4, lin(b6.mean));
  ok(ratio > 2.5 && ratio < 6, `the tip light falls off with distance: twice as far = ${ratio.toFixed(1)}× darker (inverse square ≈ 4×)`);

  // ---------- haze: more haze, darker far parts ----------
  await set(s => { s.optics.hazePct = 100; });
  await sleep(800);
  const bh = await centre();
  ok(bh.mean < b6.mean - 2, `saline haze 100 % takes some light at 12 mm (${b6.mean.toFixed(0)} -> ${bh.mean.toFixed(0)})`);
  const uScope = await page.evaluate(async () => (await import('./js/optics.js')).OPT_U.uScope.value);
  ok(uScope === 0, 'haze switch is off outside the scope render (room view unchanged)');

  // ---------- auto-exposure: near vs far keeps the picture equally bright ----------
  await set(s => { s.optics.autoExp = true; s.optics.hazePct = 40; s.scope.lightPct = 100; });
  // the emulator draws only a few frames a second: wait until the exposure has settled (≤ 20 s)
  const settle = async () => { for (let t = 0; t < 40; t++) { await sleep(500); const c = await centre(); if (c.meter && Math.abs(Math.log(c.meter / 0.16)) < 0.25) break; } return centre(); };
  await tipAt(above(4), down, 400);
  const a3 = await settle();
  await tipAt(above(12), down, 400);
  const a7 = await settle();
  console.log(`   auto-exposure: 4 mm gain ×${a3.gain.toFixed(2)} (metered mean ${a3.meter.toFixed(3)}), 12 mm gain ×${a7.gain.toFixed(2)} (${a7.meter.toFixed(3)}); target 0.16`);
  ok(a7.gain > a3.gain * 2, 'further away the camera gain goes up');
  ok(Math.abs(Math.log(a3.meter / 0.16)) < 0.4 && Math.abs(Math.log(a7.meter / 0.16)) < 0.4, 'the metered brightness stays near the target at both distances');
  await set(s => { s.scope.lightPct = 200; });
  await sleep(4000);
  const a7b = await centre();
  ok(a7b.meter > a7.meter * 1.4, `Light 200 % with auto-exposure = a brighter picture (mean ${a7.meter.toFixed(3)} -> ${a7b.meter.toFixed(3)})`);
  await set(s => { s.scope.lightPct = 100; s.scope.lensDeg = 30; s.soft.on = true; });

  // ---------- particles + bubbles ----------
  await set(s => { s.optics.saline = true; });
  await tipAt([-12 / 1000, -38 / 1000, 14 / 1000], (() => { const d = [8, 6, -14], n = Math.hypot(...d); return d.map(x => x / n); })(), 800);
  const B = await inFrame(() => {
    const sc = __app.scope, sl = sc.saline;
    sl.bub.forEach(b => { b.on = false; });
    sl.nextSpawn = 1e9;                       // no new groups during this check
    let n = 0;
    for (let k = 0; k < 6 && !n; k++) n = sl.spawn(sc.camera, sc.isSaline);
    return { n, live: sl.live(), layer: sl.particles.layers.mask, vis: sl.group.visible, count: sl.particles.geometry.attributes.position.count };
  });
  await sleep(600);
  const B2 = await inFrame(() => __app.scope.saline.live());
  await sleep(7000);
  const B3 = await inFrame(() => { const sl = __app.scope.saline, n = sl.live().length; sl.nextSpawn = 3; return n; });
  console.log(`   particles ${B.count}; bubbles started ${B.n} (${B.live.map(b => b.rMM.toFixed(2) + ' mm').join(', ')}), 0.6 s later rose ${B2.length ? ((B2[0].p[1] - B.live[0].p[1]) * 1000).toFixed(1) : '—'} mm`);
  ok(B.vis && B.layer === 16 && B.count > 50, 'floating particles: seen only by the scope (layer 4)');
  ok(B.n > 0 && B2.length > 0 && B2[0].p[1] > B.live[0].p[1] + 0.001, 'bubbles start in the joint fluid and rise');
  ok(B3 === 0, 'bubbles disappear after a few seconds');
  await shot('notch');

  // ---------- monitor: distortion, fringe + noise, picture size, wet look ----------
  const mon = await page.evaluate(async () => {
    const s = __app.settings, sc = __app.scope, u = sc.screen.material.uniforms, o = await import('./js/optics.js');
    const tm = s.scope.fovDeg / 2 * Math.PI / 180, out = {};
    for (const pct of [0, 50, 100]) { s.optics.distortPct = pct; __app.S.changed(); out['k' + pct] = Math.abs(u.kDist.value - o.distortK(pct, tm)) < 1e-9; }
    s.optics.distortPct = 50; s.optics.camera = false; __app.S.changed();
    out.camOff = u.fringe.value === 0;
    s.optics.camera = true; __app.S.changed();
    out.camOn = u.fringe.value > 0;
    s.optics.res = 512; __app.S.changed(); out.r512 = sc.rt.width;
    s.optics.res = 1024; __app.S.changed(); out.r1024 = sc.rt.width;
    s.optics.wet = false; __app.S.changed();
    out.dry = __app.parts.scopeMaterials().every(m => m.clearcoat === 0);
    s.optics.wet = true; __app.S.changed();
    out.wet = __app.parts.scopeMaterials().every(m => m.clearcoat > 0);
    s.optics.saline = false; __app.S.changed(); out.salOff = !sc.saline.group.visible;
    s.optics.saline = true; __app.S.changed();
    return out;
  });
  ok(mon.k0 && mon.k50 && mon.k100, 'distortion slider drives the monitor lens');
  ok(mon.camOff && mon.camOn, 'Fringe + noise off/on');
  ok(mon.r512 === 512 && mon.r1024 === 1024, 'picture size 512 / 1024 px');
  ok(mon.dry && mon.wet, 'wet look off (no clear coat) / on');
  ok(mon.salOff, 'particles + bubbles off hides them');
  await sleep(1500);
  const noise = await inFrame(() => __app.scope.screen.material.uniforms.noise.value);
  ok(noise > 0, `sensor noise on (${noise.toFixed(3)}, grows with the gain)`);

  // ---------- pictures for the eye ----------
  // a view of an atlas part from dist (m) above it, in the joint fluid, with nothing hard in between (scan frame)
  const viewOf = (key, dist, side) => page.evaluate(([key, dist, side]) => {
    const p = __app.parts, g = p.atlasMeshes[key].geometry, P = g.attributes.position, N = g.attributes.normal;
    const f = (x, y, z) => __app.scope.stopDist(x, y, z), cav = p.soft.cavity.fields.cavity;
    let best = null;
    for (let i = 0; i < P.count; i += 3) {
      const a = [P.getX(i), P.getY(i), P.getZ(i)], n = [N.getX(i), N.getY(i), N.getZ(i)];
      if (side && Math.sign(a[0]) !== side) continue;
      const at = k => a.map((x, j) => x + k * n[j]), q = at(dist);
      if ([0.4, 0.7, 1].some(k => f(...at(dist * k)) < dist * k * 0.75)) continue;
      const c = cav.dist(...q);
      if (c < -0.002 && (!best || c < best.c)) best = { c, p: q, d: n.map(x => -x) };
    }
    return best;
  }, [key, dist, side || 0]);
  const views = [['notch', [-12, -38, 14], [-4, -32, 0]], ['pouch', [-4, 4, 6], [-4, 2, -30]], ['medial', [14, -44, 18], [18, -52, -6]],
    ['lateral', [-22, -44, 18], [-24, -52, -6]]];
  for (const [name, key, dist, side] of [['trochlea', 'femoral_cartilage', 0.009, 0], ['med-meniscus', 'medial_meniscus', 0.007, 0],
    ['acl', 'acl', 0.007, 0], ['patella', 'patellar_cartilage', 0.008, 0]]) {
    const v = await viewOf(key, dist, side);
    if (v) views.push([name, v.p.map(x => x * 1000), v.p.map((x, a) => (x + v.d[a] * dist) * 1000)]);
  }
  const pics = [];
  for (const [name, p, t] of views) {
    const d = t.map((x, a) => x - p[a]), n = Math.hypot(...d);
    await tipAt(p.map(x => x / 1000), d.map(x => x / n), 2500);
    const r = await shot(name), c = await centre();
    pics.push(`${name} mid ${r.mid.toFixed(0)} max ${r.mx} gain ×${c.gain.toFixed(2)}`);
    if (name === 'notch') ok(r.corner === 0 && r.mid > 20, 'monitor picture: black outside the round image, lit inside');
  }
  console.log(`   pictures: ${pics.join(' · ')}`);
  const dbg = await page.evaluate(() => { __app.settings.scope.debug = true; __app.S.changed(); return new Promise(r => setTimeout(() => r(__app.scope.infoKey), 1500)); });
  ok(/Exposure ×/.test(dbg), 'debug overlay shows the exposure gain');
  ok(errors.length === 0, 'shaders compiled, no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));

  // ---------- settings kept after reload ----------
  await page.evaluate(() => { const o = __app.settings.optics; o.hazePct = 60; o.distortPct = 70; o.res = 768; __app.S.changed(); __app.S.save(); });
  await page.evaluate(() => __app.xr.exit && __app.xr.exit());
  await sleep(500);
  await page.reload();
  await loaded();
  ok(await page.evaluate(() => { const o = __app.settings.optics; return o.hazePct === 60 && o.distortPct === 70 && o.res === 768 && __app.scope.rt.width === 768; }),
    'after reload: optics settings kept (haze 60 %, distortion 70 %, 768 px)');
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();

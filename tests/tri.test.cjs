// Browser test (IWER Quest 3 emulator): probe phase 6, triangulation metrics + the 5-target drill (js/tri.js, js/trimath.js).
//   node tests/tri.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Saved calibrations + registration (= the true knee pose); scope ON (0° lens). For each drill target a view is planned:
// the scope 12 mm off the spot looking at it (in the joint cavity, clear line), the probe tip on the spot (hook and shaft
// clear). Cases: not ready / probe outside the knee; tip in view (distance, off centre); the clock direction matches where
// the hook shows in the scope picture (pixels); tip behind bone = blocked; out of view -> loss, find time, blind path;
// the whole drill (trigger = start, all 5 targets seen + touched, A = skip), results, monitor lines, page box, reload.
// Writes tri-*.png (monitor pictures + panel) into <dir>.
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
    r.fulfill({ path: path.join(dir, m[3]), contentType: 'application/javascript' });
  });
  await ctx.addInitScript(IWER + `;window.__dev = new IWER.XRDevice(IWER.metaQuest3); __dev.installRuntime({ forceInstall: true });`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text().slice(0, 400)); });
  const shot = async name => { await page.evaluate(() => __app.panel.draw());
    fs.writeFileSync(path.join(S, `tri-${name}.png`), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64')); };

  await page.goto(PAGE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { const s = __app.settings; s.perf.auto = false; s.filter.on = false; s.probeFilter.on = false; s.track.guard = false;
    s.optics.res = 512; s.scope.lensDeg = 0; s.optics.saline = false; s.optics.camera = false; __app.S.changed(); });   // scope ON (pictures), 0° lens
  await page.waitForFunction(() => document.getElementById('loading').hidden && __app.parts.atlasOn() && __app.parts.sdf, null, { timeout: 90000 });

  // ---------- saved calibrations + registration = the true knee pose ----------
  await page.evaluate(() => {
    const T = __app.THREE, s = __app.settings;
    Object.assign(s.calib, { use: true, hasTip: true, tipM: [0.03, -0.06, -0.14], hasAxis: true, axis: [-0.0435, -0.3478, -0.9365], tipRmsMM: 1, axisErrDeg: 1 });
    Object.assign(s.probe, { on: true, hasTip: true, tipM: [-0.02, -0.05, -0.15], tipRmsMM: 0.6, hasAxis: true, axis: [-0.13, -0.32, -0.94], lenM: 0.15 });
    const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(0.3, 1, -0.4).normalize(), 2.4);
    window.__truth = new T.Matrix4().compose(new T.Vector3(0.35, 0.8, -0.55), q, new T.Vector3(1, 1, 1));
    const e = window.__truth.elements;
    Object.assign(s.reg, { has: true, R: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], t: [e[12], e[13], e[14]],
      method: 'dots', rmsMM: 0.5, maxMM: 0.8, n: 7, errMM: [0.4, 0.5, 0.6, 0.3, 0.5, 0.7, 0.4], date: 'test', stamp: 1000, anchorId: '' });
    __app.S.changed(); __app.S.save();
    __app.reg.reset();
  });
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right && __app.xr.left, null, { timeout: 20000 });
  ok(true, 'entered MR');

  // ---------- driver: __aim[hand] = { p: room point for the instrument TIP, q: hand turn } (tip in the grip frame known) ----------
  for (const h of ['left', 'right']) await page.evaluate(h => { const c = __dev.controllers[h]; c.position.set(h === 'left' ? -0.2 : 0.3, 0.9, -0.5); c.quaternion.set(0, 0, 0, 1); }, h);
  await sleep(400);
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a), Ginv = {};
    for (const [h, x] of [['left', -0.2], ['right', 0.3]]) {
      const C0 = new T.Matrix4().compose(V(x, 0.9, -0.5), new T.Quaternion(), V(1, 1, 1));
      Ginv[h] = C0.clone().invert().multiply(__app.xr[h].grip.matrix.clone()).invert();
    }
    window.__aim = {}; window.__park = { left: V(-0.25, 1.3, -0.3), right: V(0.3, 1.3, -0.3) };
    window.__pulses = [];
    const pulse = __app.xr.pulse.bind(__app.xr);
    __app.xr.pulse = (hand, k, ms) => { window.__pulses.push({ hand, k, ms, t: performance.now() }); pulse(hand, k, ms); };
    const pos = V(), quat = new T.Quaternion(), scl = V();
    const loop = () => {
      for (const h of ['left', 'right']) {
        let a = window.__aim[h];
        if (a && a.fn) a = a.fn(performance.now() / 1000);
        if (!a) a = { p: window.__park[h], q: new T.Quaternion() };
        const tipC = h === 'left' ? __app.probe.tipLocal(V()) : V(...__app.settings.calib.tipM);
        const grip = new T.Matrix4().compose(a.p.clone().sub(tipC.applyQuaternion(a.q)), a.q, V(1, 1, 1));
        grip.multiply(Ginv[h]).decompose(pos, quat, scl);
        const c = __dev.controllers[h];
        c.position.set(pos.x, pos.y, pos.z); c.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      }
      requestAnimationFrame(loop);
    };
    loop();
    // helpers (scan frame mm -> room); the probe hand turned so that its shaft runs along scan direction t, hook along u
    window.__room = p => V(...p).multiplyScalar(0.001).applyMatrix4(window.__truth);
    window.__probeTurn = (t, u) => {   // scan-frame unit vectors -> hand rotation (room)
      const pr = __app.probe, d = pr.dir.clone(), h = pr.cornerL.clone().sub(pr.tip.position).negate().normalize();
      const L = new T.Matrix4().makeBasis(d, h, d.clone().cross(h));
      const R = new T.Quaternion().setFromRotationMatrix(window.__truth);
      const tw = V(...t).normalize().applyQuaternion(R), uw = V(...u).normalize().applyQuaternion(R);
      const W = new T.Matrix4().makeBasis(tw, uw, tw.clone().cross(uw));
      return new T.Quaternion().setFromRotationMatrix(W.multiply(L.transpose()));
    };
    // hand turn for the tip on scan point p (mm) with normal n: hook pointing INTO the surface, shaft along the surface,
    // the direction picked so that hook and shaft stay > 2.5 mm from everything (only the tip touches)
    window.__cleanTip = async (p, n) => {
      const { probeGaps } = await import('/js/contactmath.js'), c = __app.contact;
      const N = V(...n).normalize(), e1 = V(1, 0, 0).sub(N.clone().multiplyScalar(N.x)).normalize(), e2 = N.clone().cross(e1);
      const leg = __app.probe.tip.position.distanceTo(__app.probe.cornerL);
      const tip = V(...p).multiplyScalar(0.001).addScaledVector(N, 0.0007), corner = tip.clone().addScaledVector(N, leg);
      let best = null;
      for (let k = 0; k < 24; k++) {
        const a = k * Math.PI / 12, t = e1.clone().multiplyScalar(Math.cos(a)).addScaledVector(e2, Math.sin(a));
        const g = probeGaps(c.dist, { tip: tip.toArray(), corner: corner.toArray(), base: corner.clone().addScaledVector(t, -0.15).toArray() });
        const m = Math.min(g.hook.gapM, g.shaft.gapM);
        if (!best || m > best.m) best = { m, t };
      }
      return { q: window.__probeTurn(best.t.toArray(), N.clone().negate().toArray()), clearMM: best.m * 1000 };
    };
  });
  await page.evaluate(() => { __app.settings.scope.envelopeMM = 25; __app.S.changed(); });   // the planned lens stays where it is put
  const T = () => page.evaluate(() => { const t = __app.tri, L = t.live, s = t.stats.summary();
    return { L: L && { why: L.why, active: L.active, inView: L.inView, pic: L.pic, mm: L.mm, deg: L.deg, clock: L.clock, angleDeg: L.angleDeg }, s,
      state: t.stats.state, drill: { state: t.drill.state, i: t.drill.i, step: t.drill.step }, target: t.target, text: t.liveText().text }; });
  const pic = async (name, write = true) => page.evaluate(() => {
    const n = 512, buf = __app.scope.snapshot(n), cv = document.createElement('canvas'); cv.width = cv.height = n;
    const g = cv.getContext('2d'), img = g.createImageData(n, n);
    for (let y = 0; y < n; y++) img.data.set(buf.subarray((n - 1 - y) * n * 4, (n - y) * n * 4), y * n * 4);
    g.putImageData(img, 0, 0);
    return { png: cv.toDataURL('image/png'), px: Array.from(buf) };
  }).then(r => { if (write) fs.writeFileSync(path.join(S, `tri-${name}.png`), Buffer.from(r.png.split(',')[1], 'base64')); return r.px; });
  const until = (fn, arg, ms = 20000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);

  // ---------- 0. before MR / probe parked outside the knee ----------
  let r = await T();
  ok(r.L === null || !!r.L.why, 'before the probe is in the knee: nothing counted');
  await sleep(800);
  r = await T();
  ok(r.L && r.L.why && !r.L.active && r.s.activeS === 0, `instruments parked outside the knee: not counted ("${r.L && r.L.why}")`);

  // ---------- plans: for each drill target a scope view (12 mm, clear, in the joint cavity) and a probe pose on it ----------
  const plans = await page.evaluate(async () => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a), P = __app.parts, c = __app.contact, cav = P.soft.cavity, tri = __app.tri;
    const { gradient } = await import('/js/sdf.js'), { probeGaps } = await import('/js/contactmath.js'), { lineClear, DRILL } = await import('/js/trimath.js');
    const stop = __app.scope.stopDist, pr = __app.probe, leg = pr.tip.position.distanceTo(pr.cornerL);
    return DRILL.map((d, i) => {
      let p = tri.point(i);
      for (let k = 0; k < 5; k++) { const g = gradient(c.dist, p, 0.0004), f = c.dist(...p); p = p.map((x, j) => x - g[j] * f); }   // onto the surface
      const n = V(...gradient(c.dist, p, 0.0004)).normalize(), P0 = V(...p);
      const e1 = V(1, 0, 0).sub(n.clone().multiplyScalar(n.x)).normalize(), e2 = n.clone().cross(e1);
      let best = null;
      for (const dist of [0.012, 0.009, 0.006]) { if (best) break; for (let a = 0; a <= 80; a += 10) for (let b = 0; b < 360; b += 30) {
        const w = n.clone().multiplyScalar(Math.cos(a * Math.PI / 180)).addScaledVector(e1.clone().multiplyScalar(Math.cos(b * Math.PI / 180)).addScaledVector(e2, Math.sin(b * Math.PI / 180)), Math.sin(a * Math.PI / 180));
        const lens = P0.clone().addScaledVector(w, dist), L = lens.toArray();
        if (cav && cav.fields.cavity.dist(...L) > -0.001) continue;
        const t = P.soft.tissueAt(L);
        if (t && t.amount > 0.2) continue;
        if (!lineClear(stop, L, p, 0.0015) || tri.softHides(L, p)) continue;
        const m = c.dist(...L);
        // probe: hook into the surface, shaft along it, the direction that stays clearest (and away from the scope)
        const tip = P0.clone().addScaledVector(n, 0.0012), corner = tip.clone().addScaledVector(n, leg);
        let pb = null;
        for (let k = 0; k < 24; k++) {
          const ang = k * Math.PI / 12, td = e1.clone().multiplyScalar(Math.cos(ang)).addScaledVector(e2, Math.sin(ang));
          const g = probeGaps(c.dist, { tip: tip.toArray(), corner: corner.toArray(), base: corner.clone().addScaledVector(td, -0.15).toArray() });
          const pm = Math.min(g.hook.gapM, g.shaft.gapM, 0.004) - Math.max(0, td.dot(w)) * 0.002;
          if (!pb || pm > pb.m) pb = { m: pm, t: td };
        }
        const score = Math.min(m, 0.006) + Math.min(pb.m, 0.004);
        if (!best || score > best.score) best = { score, p, n: n.toArray(), w: w.toArray(), t: pb.t.toArray(), lensClearMM: m * 1000, probeClearMM: pb.m * 1000, tissue: t ? t.amount : 0, dist };
      } }
      return best;
    });
  });
  plans.forEach((pl, i) => console.log(`   target ${i + 1}: ${pl ? `lens ${pl.dist * 1000} mm off, clear ${pl.lensClearMM.toFixed(1)} mm, probe clear ${pl.probeClearMM.toFixed(1)} mm` : 'NO VIEW'}`));
  ok(plans.every(Boolean), 'every drill target can be seen from 6–12 mm in the joint cavity, line clear of bone and soft tissue');
  if (process.env.PLAN_ONLY) process.exit(0);
  await page.evaluate(plans => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a), R = new T.Quaternion().setFromRotationMatrix(window.__truth);
    const dirL = V(...__app.settings.calib.axis).normalize();
    window.__plans = plans;
    window.__scopeAt = i => { const pl = plans[i], lens = V(...pl.p).addScaledVector(V(...pl.w), pl.dist);
      window.__aim.right = { p: lens.applyMatrix4(window.__truth), q: new T.Quaternion().setFromUnitVectors(dirL, V(...pl.w).negate().applyQuaternion(R)) }; };
    // probe tip at scan point q (m), turned like the plan of target i
    window.__probeTo = (i, q) => { const pl = plans[i]; window.__aim.left = { p: V(...q).applyMatrix4(window.__truth), q: window.__probeTurn(pl.t, pl.n.map(x => -x)) }; };
    window.__probeOn = i => { const pl = plans[i]; window.__probeTo(i, V(...pl.p).addScaledVector(V(...pl.n), 0.0012).toArray()); };
    window.__probePark = () => { delete window.__aim.left; };
  }, plans);

  // ---------- 1. tip in view: distance from the lens, off centre, angle ----------
  await page.evaluate(() => { __app.tri.reset(); window.__scopeAt(1); window.__probeOn(1); });
  ok(await until(() => __app.tri.live && __app.tri.live.inView && __app.tri.stats.finds.length > 0), 'scope on the medial condyle, probe tip on it: IN VIEW, found');
  r = await T();
  console.log(`   live: ${r.text} · angle ${r.L.angleDeg.toFixed(0)}°`);
  ok(r.L.mm > 9 && r.L.mm < 13.5 && r.L.deg < 8, `tip ${r.L.mm.toFixed(1)} mm from the lens (lens 12 mm off the spot, tip 1.2 mm above it), ${r.L.deg.toFixed(1)}° off centre`);
  ok(r.L.angleDeg > 10 && r.L.angleDeg < 170, `scope–probe angle ${r.L.angleDeg.toFixed(0)}°`);
  await pic('inview');

  // ---------- 2. the clock direction is where the tip shows in the picture ----------
  const offs = await page.evaluate(async () => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a), c = __app.contact, pl = window.__plans[1];
    const { lineClear } = await import('/js/trimath.js'), stop = __app.scope.stopDist;
    const w = V(...pl.w), lens = V(...pl.p).addScaledVector(w, 0.012), e1 = V(1, 0, 0).sub(w.clone().multiplyScalar(w.x)).normalize(), e2 = w.clone().cross(e1);
    const out = [];
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, e = e1.clone().multiplyScalar(Math.cos(a)).addScaledVector(e2, Math.sin(a));
      const q = lens.clone().addScaledVector(w, -0.008 * Math.cos(Math.PI / 6)).addScaledVector(e, 0.008 * Math.sin(Math.PI / 6));   // 30° off, 8 mm
      if (c.dist(q.x, q.y, q.z) > 0.002 && lineClear(stop, lens.toArray(), q.toArray(), 0.0015)) out.push(q.toArray());
    }
    return out;
  });
  ok(offs.length >= 2, `${offs.length} clear spots 30° off the view centre`);
  await page.evaluate(() => { __app.settings.optics.autoExp = false; __app.settings.soft.sway = false; __app.S.changed(); });   // fixed exposure, no sway: only the tip ball changes the picture
  let kq = 0, clockN = 0;
  for (const q of offs.slice(0, 4)) {
    kq++;
    await page.evaluate(q => { window.__probeTo(1, q); }, q);
    await sleep(1500);
    // only the round tip of the hook in the scope picture: picture with it minus picture without it
    const only = on => page.evaluate(on => { const S = __app.probe.scope; for (const k of ['shaft', 'taper', 'elbow', 'hook']) S[k].visible = false; S.tip.visible = on; }, on);
    await only(true); await sleep(900); const a = await pic(`clock${kq}-tip`);
    await only(false); await sleep(900); const b = await pic(`clock${kq}-none`);
    await page.evaluate(() => { for (const m of Object.values(__app.probe.scope)) m.visible = true; });
    let sx = 0, sy = 0, cnt = 0; const n = 512;
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) {
      const px = (i / 4) % n, py = n - 1 - Math.floor(i / 4 / n); sx += px; sy += py; cnt++; }
    r = await T();
    const dx = sx / cnt - n / 2, dy = sy / cnt - n / 2, ck = ((Math.round(Math.atan2(dx, -dy) / (Math.PI / 6)) + 12) % 12) || 12;
    const rr = Math.hypot(dx, dy) / (0.98 * n / 2), dc = Math.min(Math.abs(ck - r.L.clock), 12 - Math.abs(ck - r.L.clock));
    console.log(`   tip ball: ${cnt} pixels at ${ck} o'clock, ${(rr * 100).toFixed(0)} % of the radius; app says ${r.L.clock} o'clock, ${r.L.deg.toFixed(0)}° (${r.L.inView ? 'in view' : r.L.pic})`);
    if (cnt < 30) ok(!r.L.inView, `"${r.text}": the tip ball does not show in the picture, and the app says not in view`);
    else ok(dc <= 1 && r.L.inView && Math.abs(rr - r.L.deg / 50) < 0.15, `"${r.text}": the hook tip shows in the picture at the same clock position and distance from the centre`);
    clockN += cnt >= 30 ? 1 : 0;
  }

  ok(clockN >= 2, `${clockN} spots with the tip ball in the picture, all at the clock position the app says`);
  await page.evaluate(() => { __app.settings.optics.autoExp = true; __app.settings.soft.sway = true; __app.S.changed(); });

  // ---------- 3. tip behind the bone surface = blocked; out of the picture = loss + blind path; back = find time ----------
  await page.evaluate(() => { const pl = window.__plans[1]; window.__probeTo(1, pl.p.map((x, i) => x - pl.n[i] * 0.004)); });
  ok(await until(() => __app.tri.live && __app.tri.live.pic === 'blocked'), 'tip 4 mm inside the condyle (behind its surface): not in view, "behind bone / meniscus"');
  await page.evaluate(() => { window.__probeOn(1); });
  await until(() => __app.tri.live && __app.tri.live.inView && __app.tri.stats.state === 'seen');
  const before = (await T()).s;
  const side = await page.evaluate(() => { const T = __app.THREE, V = (...a) => new T.Vector3(...a), pl = window.__plans[1], w = V(...pl.w);
    const e = V(1, 0, 0).sub(w.clone().multiplyScalar(w.x)).normalize(), lens = V(...pl.p).addScaledVector(w, 0.012);
    for (const s of [1, -1]) for (const ee of [e, w.clone().cross(e)]) { const q = lens.clone().addScaledVector(ee, 0.015 * s); if (__app.scope.hardDist(q.x, q.y, q.z) < 0.02) return q.toArray(); }
    return null; });
  await page.evaluate(q => window.__probeTo(1, q), side);
  ok(await until(() => __app.tri.live && __app.tri.live.active && !__app.tri.live.inView), 'tip 15 mm beside the lens (90° off): NOT in view, still in the joint');
  r = await T();
  console.log(`   live: ${r.text}`);
  await page.evaluate(() => { const T = __app.THREE, a = window.__aim.left.p.clone(); window.__aim.left = { ...window.__aim.left, fn: t => ({ p: a.clone().add(new T.Vector3(0.004 * Math.sin(t * 3), 0, 0)), q: window.__aim.left.q }) }; });
  ok(await until(n => __app.tri.stats.losses > n, before.losses), 'out of view > 0.5 s: one loss');
  await sleep(1500);
  await page.evaluate(() => { window.__probeOn(1); });
  ok(await until(n => __app.tri.stats.finds.length > n, before.finds), 'back in view: found again');
  r = await T();
  ok(r.s.blindMM - before.blindMM > 10 && r.s.findLastS > 0.5, `tip path while not seen ${(r.s.blindMM - before.blindMM).toFixed(0)} mm; find time ${r.s.findLastS.toFixed(1)} s`);
  ok(r.s.viewPct > 0 && r.s.viewPct < 100, `in view ${r.s.viewPct.toFixed(0)} % of ${r.s.activeS.toFixed(1)} s`);
  await page.evaluate(() => { __app.settings.tri.hint = true; __app.S.changed(); });
  await page.evaluate(q => window.__probeTo(1, q), side);
  await until(() => __app.tri.live && __app.tri.live.active && !__app.tri.live.inView);
  await page.evaluate(() => __app.updateScopeInfo());
  const hint = await page.evaluate(() => __app.scope.tourLines.join(' | '));
  ok(/^Probe [↑↗→↘↓↙←↖] \d+°/.test(hint), `monitor hint ON: "${hint}"`);
  await page.evaluate(() => { __app.settings.tri.hint = false; __app.S.changed(); });
  await page.evaluate(() => __app.menu.setTab('probeTri'));
  await shot('panel-session');

  // ---------- 4. the drill: trigger = start, every target seen, probe brought into view, touched ----------
  await page.evaluate(() => { window.__probePark(); __app.xr.onRightTrigger(); });
  ok(await page.evaluate(() => __app.tri.drill.state === 'run' && __app.tri.marker.visible && __app.tri.marker.layers.mask === 1 << 4),
    'scope-hand trigger on the Triangulation page: drill runs, yellow target ball on the scope layer');
  const times = [];
  for (let i = 0; i < 5; i++) {
    await page.evaluate(i => window.__scopeAt(i), i);
    const seen = await until(i => __app.tri.drill.i === i && __app.tri.drill.step === 'probe', i);
    if (i === 0) { await page.evaluate(() => __app.updateScopeInfo()); console.log(`   monitor: ${await page.evaluate(() => __app.scope.tourLines.join(' | '))}`); await pic('drill-target'); }
    await page.evaluate(i => window.__probeOn(i), i);
    const done = await until(i => __app.tri.drill.i > i || __app.tri.drill.state === 'done', i);
    const row = await page.evaluate(i => __app.tri.drill.rows[i], i);
    times.push(row);
    ok(seen && done && row && row.touchS > 0, `target ${i + 1}: seen ${row && row.seeS !== undefined ? row.seeS.toFixed(1) : '—'} s, probe in view ${row && row.triS !== undefined ? row.triS.toFixed(1) : '—'} s, touched ${row && row.touchS !== undefined ? row.touchS.toFixed(1) : '—'} s`);
    if (i === 2) await pic('drill-touch');
    await page.evaluate(() => window.__probePark());
  }
  const res = await page.evaluate(() => ({ state: __app.tri.drill.state, R: __app.settings.tri.results, marker: __app.tri.marker.visible }));
  const last = res.R[res.R.length - 1];
  ok(res.state === 'done' && res.R.length === 1 && last.done === 5 && last.skipped === 0 && last.targets.every(Boolean) && !res.marker,
    `drill done and saved: ${last && `${last.timeS} s, find mean ${last.triMeanS} s, in view ${last.viewPct} %, losses ${last.losses}, angle ${last.angleDeg}°`}`);
  await page.evaluate(() => __app.updateScopeInfo());
  ok(/Drill done/.test(await page.evaluate(() => __app.scope.tourLines.join('|'))), 'monitor: "Drill done m:ss"');
  await shot('panel-drill');
  const lab = await page.evaluate(() => __app.panel.items.map(x => (typeof x.label === 'function' ? x.label() : x.label)).join('|'));
  ok(/Last: \d:\d\d/.test(lab) && /Best \(all 5\)/.test(lab), 'panel shows the last and best drill');
  // A = skip, Stop = the rest skipped, saved too
  await page.evaluate(() => { __app.xr.onRightTrigger(); __app.xr.onAButton(); });
  ok(await page.evaluate(() => __app.tri.drill.rows[0] && __app.tri.drill.rows[0].skipped && __app.tri.drill.i === 1), 'A = skip target 1');
  await page.evaluate(() => __app.tri.stop());
  ok(await page.evaluate(() => __app.settings.tri.results.length === 2 && __app.settings.tri.results[1].skipped === 5), 'Stop: saved with 5 skipped');
  ok(/find/.test(await page.evaluate(() => document.getElementById('triinfo').textContent)), 'web page box "Triangulation drill results" lists them');
  // panel buttons
  const btn = re => page.evaluate(re => { const b = __app.panel.items.find(x => typeof x.label === 'function' && new RegExp(re).test(x.label())); if (b) b.onPress(); return b ? b.label() : null; }, re);
  ok(await btn('^Reach 3 mm') === 'Reach 4 mm' && await btn('^Target ball: ON') === 'Target ball: OFF', 'buttons Reach and Target ball');
  await page.evaluate(() => __app.menu.setTab('probe'));
  await page.evaluate(() => __app.panel.items.find(x => x.label === 'Triangulation…').onPress());
  ok(await page.evaluate(() => __app.menu.tab() === 'probeTri'), 'Probe tab button "Triangulation…" opens the page');
  const cpu = await page.evaluate(() => __app.speed.cpu.contact);
  console.log(`   contact + triangulation CPU ${cpu.toFixed(2)} ms per frame (emulator)`);

  // ---------- reload keeps the results + settings ----------
  await page.evaluate(() => __app.xr.exit());
  await sleep(600);
  await page.evaluate(() => __app.S.save());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  ok(await page.evaluate(() => __app.settings.tri.results.length === 2 && __app.settings.tri.reachMM === 4 && !__app.settings.tri.marker), 'results + Reach + Target ball kept after reload');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

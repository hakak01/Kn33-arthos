// Browser test (IWER Quest 3 emulator): DISEASE PLAN phase 3, the probe hand as a SHAVER (js/shaver.js, js/shavermath.js,
// parts.menCut / menDist, meniscus shader cut, Disease tab Shaver page, probe-hand thumbstick shortcut).
//   node tests/shaver.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Harness as tests/disease.test.cjs (saved calibrations + registration, __aim hand driver). The shaver window is put on the
// medial meniscus free edge, the trigger held: meniscus removed, the stop rule follows, cut wall drawn, rim kept; then the
// displaced bucket-handle fragment is shaved (torn piece: deeper, faster). Writes shaver-*.png into <dir>.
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
    fs.writeFileSync(path.join(S, `shaver-${name}.png`), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64')); };
  const labels = () => page.evaluate(() => __app.panel.items.map(x => (typeof x.label === 'function' ? x.label() : x.label)).join('|'));
  const press = re => page.evaluate(re => { const b = __app.panel.items.find(x => x.type === 'button' && new RegExp(re).test(typeof x.label === 'function' ? x.label() : x.label));
    if (b) b.onPress(); return !!b; }, re);

  await page.goto(PAGE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { const s = __app.settings; s.perf.auto = false; s.filter.on = false; s.probeFilter.on = false; s.track.guard = false;
    s.optics.res = 512; s.scope.lensDeg = 0; s.optics.saline = false; s.optics.camera = false; s.soft.on = false; s.probe.inScope = true;
    s.optics.autoExp = false; __app.S.changed(); });   // fixed exposure: before / after pictures compare fairly
  await page.waitForFunction(() => document.getElementById('loading').hidden && __app.parts.atlasOn() && __app.parts.sdf, null, { timeout: 90000 });
  ok(await page.evaluate(() => __app.settings.disease.caseId === 'none' && !__app.disease.tear && !__app.parts.tearHook), 'starts as a normal knee');

  // ---------- saved calibrations + registration = the true knee pose (as tests/hook.test.cjs) ----------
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

  // ---------- driver: __aim[hand] = { p: room point for the instrument TIP, q: hand turn } ----------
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
    window.__probeTurn = (t, u) => {   // scan-frame unit vectors (shaft t, hook u) -> hand rotation (room)
      const pr = __app.probe, d = pr.dir.clone(), h = pr.cornerL.clone().sub(pr.tip.position).negate().normalize();
      const L = new T.Matrix4().makeBasis(d, h, d.clone().cross(h));
      const R = new T.Quaternion().setFromRotationMatrix(window.__truth);
      const tw = V(...t).normalize().applyQuaternion(R), uw = V(...u).normalize().applyQuaternion(R);
      const W = new T.Matrix4().makeBasis(tw, uw, tw.clone().cross(uw));
      return new T.Quaternion().setFromRotationMatrix(W.multiply(L.transpose()));
    };
    /** A view of scan point p (m) on the meniscus top: surface point, normal, scope direction w (lens 12 mm off, in the joint
     *  cavity, clear line), probe shaft direction t (hook into the surface, shaft clear). */
    window.__plan = async (p0, key) => {
      const { gradient } = await import('/js/sdf.js'), { probeGaps } = await import('/js/contactmath.js');
      const P = __app.parts, c = __app.contact, cav = P.soft.cavity, u = P.atlas.menisci[key].frame.u, f = (x, y, z) => P.menDistKey(key, x, y, z);
      const add = (p, v, k) => p.map((x, i) => x + v[i] * k);
      let q = p0; for (let i = 0; i < 60 && f(...q) > 0; i++) q = add(q, u, -0.0002);   // into it, then up to the top
      for (let i = 0; i < 80 && f(...q) < 0; i++) q = add(q, u, 0.0002);
      const n = V(...gradient(f, q, 0.0004)).normalize(), pv = V(...q), leg = __app.probe.tip.position.distanceTo(__app.probe.cornerL);
      const e1 = V(1, 0, 0).sub(n.clone().multiplyScalar(n.x)).normalize(), e2 = n.clone().cross(e1);
      const clear = (a, b, skip) => { let m = Infinity; for (let k = 0; k <= 40; k++) { const t = k / 40; if (t * a.distanceTo(b) > a.distanceTo(b) - skip) break; const x = a.clone().lerp(b, t); m = Math.min(m, c.dist(x.x, x.y, x.z)); } return m; };
      let best = null;
      for (let a = 20; a <= 70; a += 10) for (let b = 0; b < 360; b += 30) {
        const w = n.clone().multiplyScalar(Math.cos(a * Math.PI / 180)).addScaledVector(e1.clone().multiplyScalar(Math.cos(b * Math.PI / 180)).addScaledVector(e2, Math.sin(b * Math.PI / 180)), Math.sin(a * Math.PI / 180));
        const lens = pv.clone().addScaledVector(w, 0.012);
        if (cav && cav.fields.cavity.dist(lens.x, lens.y, lens.z) > -0.001) continue;
        const m = Math.min(clear(lens, pv, 0.002), c.dist(lens.x, lens.y, lens.z) - 0.002);
        if (!best || m > best.m) best = { m, w };
      }
      const tip = pv.clone().addScaledVector(n, 0.0007), corner = tip.clone().addScaledVector(n, leg);
      let pb = null;
      for (let k = 0; k < 24; k++) {
        const ang = k * Math.PI / 12, t = e1.clone().multiplyScalar(Math.cos(ang)).addScaledVector(e2, Math.sin(ang));
        if (best && t.dot(best.w) > 0.5) continue;   // not through the scope's line
        const g = probeGaps(c.dist, { tip: tip.toArray(), corner: corner.toArray(), base: corner.clone().addScaledVector(t, -0.15).toArray() });
        const pm = Math.min(g.hook.gapM, g.shaft.gapM);
        if (!pb || pm > pb.m) pb = { m: pm, t };
      }
      return { p: q, n: n.toArray(), w: best ? best.w.toArray() : n.toArray(), t: pb.t.toArray(), scopeClearMM: best ? best.m * 1000 : -1, probeClearMM: pb.m * 1000 };
    };
    window.__look = plan => {   // scope 12 mm off the spot, looking at it
      const R = new T.Quaternion().setFromRotationMatrix(window.__truth), dirL = V(...__app.settings.calib.axis).normalize();
      window.__aim.right = { p: V(...plan.p).addScaledVector(V(...plan.w), 0.012).applyMatrix4(window.__truth),
        q: new T.Quaternion().setFromUnitVectors(dirL, V(...plan.w).negate().applyQuaternion(R)) };
    };
    // probe tip pressed d mm into the spot (scan frame), plus a slide s (m, scan frame) reached over `secs` from now
    window.__probeAt = (plan, d, slide = [0, 0, 0], secs = 0) => {
      const q = window.__probeTurn(plan.t, plan.n.map(x => -x)), t0 = performance.now() / 1000;
      const base = V(...plan.p).addScaledVector(V(...plan.n), 0.0007 - d / 1000), S = V(...slide);
      window.__aim.left = { fn: now => ({ p: base.clone().addScaledVector(S, secs ? Math.min(1, Math.max(0, (now - t0) / secs)) : 1).applyMatrix4(window.__truth), q }) };
    };
  });
  const pic = async (name, write = true) => page.evaluate(() => {
    const n = 512, buf = __app.scope.snapshot(n), cv = document.createElement('canvas'); cv.width = cv.height = n;
    const g = cv.getContext('2d'), img = g.createImageData(n, n);
    for (let y = 0; y < n; y++) img.data.set(buf.subarray((n - 1 - y) * n * 4, (n - y) * n * 4), y * n * 4);
    g.putImageData(img, 0, 0);
    return { png: cv.toDataURL('image/png'), px: Array.from(buf) };
  }).then(r => { if (write) fs.writeFileSync(path.join(S, `shaver-${name}.png`), Buffer.from(r.png.split(',')[1], 'base64')); return r.px; });
  const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) n++; return n; };
  const settle = () => sleep(1300);
  const park = async () => { await page.evaluate(() => { delete window.__aim.left; }); await sleep(900); };
  const status = () => page.evaluate(() => { const d = __app.disease, T = d.tear, s = T && T.status();
    return { id: __app.settings.disease.caseId, held: !!(T && T.holding()), mm: s ? s.mm : 0, max: s ? s.maxMM : 0, last: d.last, view: d.view(), lines: d.monitorLines(), grabs: T ? T.grabs : 0 }; });
  const setCase = async id => { await page.evaluate(id => __app.disease.setCase(id), id); await page.waitForFunction(id => __app.settings.disease.caseId === id && __app.disease.status === '', id, { timeout: 30000 }); };

  // ---------- shaver helpers ----------
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    /** Shaver window on scan point p (surface normal n, shaft t), `gap` mm off the surface (negative = pressed in). */
    window.__shaverAt = (plan, gapMM) => {
      const q = window.__probeTurn(plan.t, plan.n);   // hook along +n -> the window (opposite the hook) faces the tissue
      const pr = __app.probe, tipL = pr.tipLocal(V()), winL = pr.shaverL.win.clone();
      const target = V(...plan.p).addScaledVector(V(...plan.n), gapMM / 1000).applyMatrix4(window.__truth);
      window.__aim.left = { p: target.add(tipL.sub(winL).applyQuaternion(q)), q };
    };
    window.__trig = v => __dev.controllers.left.updateButtonValue('trigger', v);
    window.__stick = y => __dev.controllers.left.updateAxes('thumbstick', 0, y);
  });
  const sv = () => page.evaluate(() => { const s = __app.shaver, v = s.view(), P = __app.parts;
    return { on: __app.settings.shaver.on, tool: __app.probe.tool, running: s.running, bite: s.bite, depthMM: s.depth * 1000,
      removed: s.removedMM3(), wall: s.wallStats(), view: v, lines: s.monitorLines(), debris: s.debris ? s.debris.p.length : -1,
      cutOn: P.atlasMeshes.medial_meniscus.material.userData.shaveU.uCutOn.value, rims: s.rims(), facing: s.facing }; });
  const spotAt = (thDeg, s) => page.evaluate(async ({ thDeg, s }) => {
    const { profileSampler, fromPolar } = await import('/js/menwarp.js'), m = __app.parts.atlas.menisci.medial_meniscus;
    const th = thDeg * Math.PI / 180, q = profileSampler(m.profile)(th), r = q.rin + s * (q.rout - q.rin), top = q.hin + (q.hout - q.hin) * s;
    return fromPolar(m.frame, [th, r, q.hb + 0.5 * (top - q.hb)]);
  }, { thDeg, s });

  // ---------- 1. Shaver page; the thumbstick shortcut ----------
  await page.evaluate(() => __app.menu.setTab('diseaseShave'));
  let L = await labels();
  ok(/Probe hand: PROBE HOOK/.test(L) && /Reset shaving/.test(L) && /Sound: ON/.test(L) && /Debris: ON/.test(L) && /Window: opposite the hook/.test(L) && /Shaver: off/.test(L),
    'Disease tab Shaver page: hook/shaver switch, window, reset, sound, debris (group button "Shaver: off")');
  let t0 = await page.evaluate(() => performance.now());
  await page.evaluate(() => window.__stick(-1)); await sleep(700);   // held forward for many frames: ONE switch only
  let s = await sv();
  ok(s.on, 'holding the stick forward switches once (not back and forth)');
  await page.evaluate(() => window.__stick(0)); await sleep(400);
  s = await sv();
  const flickBuzz = await page.evaluate(t0 => window.__pulses.filter(p => p.t > t0 && p.hand === 'left').length, t0);
  const vis = await page.evaluate(() => { const p = __app.probe; return { room: p.shaverModel.room.visible, scope: p.shaverModel.scope.visible, hook: p.hook.visible, hookScope: p.scopeGroup.visible }; });
  ok(s.on && s.tool === 'shaver' && vis.room && vis.scope && !vis.hook && !vis.hookScope && flickBuzz > 0,
    `probe-hand thumbstick forward: shaver in hand (drawn instead of the hook, buzz ${flickBuzz})`);
  const grid = await page.evaluate(() => { const s = __app.shaver, P = __app.parts, st = s.st.medial_meniscus;
    return { keys: Object.keys(s.st).length, dims: st && st.G.n.join('×'), menCut: P.menCut.medial_meniscus === (st && st.G), menMM3: st ? st.G.menCells * (st.G.h * 1000) ** 3 : 0,
      sb: !!P.atlasMeshes.medial_meniscus.geometry.attributes._sb, tex: st && st.tex.image.width }; });
  ok(grid.keys === 2 && grid.menCut && grid.sb && grid.menMM3 > 2000 && grid.tex > 20, `cut grids made for both menisci (medial ${grid.dims} samples, meniscus ${grid.menMM3.toFixed(0)} mm³)`);
  L = await labels();
  ok(/Probe hand: SHAVER/.test(L) && /Shaver: IN HAND/.test(L), 'panel shows the shaver in hand');

  // ---------- 2. window on the medial meniscus free edge, not running: nothing removed ----------
  const spot = await spotAt(150, 0.2);
  const plan = await page.evaluate(p => window.__plan(p, 'medial_meniscus'), spot);
  console.log(`   plan: scope clear ${plan.scopeClearMM.toFixed(1)} mm`);
  await page.evaluate(plan => window.__look(plan), plan);
  await page.evaluate(() => { __app.panel.mesh.visible = false; });   // the probe-hand laser must not land on the panel
  await settle();
  const before = await pic('before');   // the spot with the shaver away (parked)
  await page.evaluate(plan => window.__shaverAt(plan, 0.3), plan);
  await settle();
  await pic('shaver');                  // the shaver on the spot (window towards the meniscus)
  s = await sv();
  const d0 = await page.evaluate(p => __app.parts.menDist(...p), plan.p);
  ok(!s.running && s.removed === 0 && /faces the medial meniscus/.test(s.facing) && d0 < 0.0005, `window 0.3 mm off the meniscus, trigger off: nothing removed (window ${s.facing})`);

  // ---------- 3. trigger held: it cuts ----------
  t0 = await page.evaluate(() => performance.now());
  await page.evaluate(() => window.__trig(1));
  let maxDepth = 0, sawBite = false, cutView = null;
  for (let i = 0; i < 10; i++) {
    await sleep(200); const x = await sv(); maxDepth = Math.max(maxDepth, x.depthMM); sawBite = sawBite || !!x.bite; if (i === 5) s = x;
    if (!cutView && x.lines[0] === 'SHAVER: cutting' && /CUTTING the medial meniscus/.test(x.view.lines.join(' '))) cutView = x;
  }
  ok(s.running && sawBite && maxDepth > 1 && cutView,
    `trigger held, window on the meniscus: cutting (depth up to ${maxDepth.toFixed(1)} mm; panel "${cutView && cutView.view.lines[0]}", monitor "${cutView && cutView.lines.join(' / ')}")`);
  const buzz = await page.evaluate(t0 => window.__pulses.filter(p => p.t > t0 && p.hand === 'left').length, t0);
  ok(buzz >= 3 && s.debris > 0, `buzz while cutting (${buzz} pulses) and debris in the saline (${s.debris} bits)`);
  await page.evaluate(plan => window.__shaverAt(plan, -1.2), plan);   // push in, as the cut gives way
  await sleep(1500);
  await page.evaluate(() => window.__trig(0));
  await sleep(500);
  await park(); await settle();
  const after = await pic('after');     // the cut, shaver away
  s = await sv();
  const d1 = await page.evaluate(p => __app.parts.menDist(...p), plan.p);
  ok(s.removed > 5 && s.cutOn === 1 && d1 > 0.001, `removed ${s.removed.toFixed(1)} mm³; the stop rule follows: the spot is now ${(d1 * 1000).toFixed(1)} mm OUTSIDE the meniscus (was ${(d0 * 1000).toFixed(1)} mm)`);
  ok(s.wall.blocks > 0 && s.wall.tris > 50, `cut wall drawn: ${s.wall.blocks} blocks, ${s.wall.tris} triangles`);
  const dP = diff(before, after);
  ok(dP > 300, `the cut shows in the scope picture: ${dP} pixels changed`);
  await page.waitForFunction(() => __app.shaver.st.medial_meniscus.rim, null, { timeout: 10000 }).catch(() => {});
  s = await sv();
  const rim = s.rims.medial_meniscus;
  ok(rim && rim.status === 'kept' && rim.narrowMM > 2 && s.view.lines.some(l => /Rim KEPT/.test(l)), `rim: ${s.view.lines.find(l => /Rim/.test(l))}`);
  ok(!s.running && (await page.evaluate(() => __app.shaver.debris.p.length)) >= 0, 'trigger let go: stopped');

  // ---------- 4. window turned away from the tissue: no cut ----------
  await page.evaluate(() => __app.shaver.turnWindow(180));
  await page.evaluate(plan => window.__shaverAt(plan, 0.3), plan);   // (the same hand pose now has the window on the far side)
  await sleep(600);
  const r0 = (await sv()).removed;
  await page.evaluate(() => window.__trig(1)); await sleep(1200); s = await sv(); await page.evaluate(() => window.__trig(0));
  ok(s.running && !s.bite && Math.abs(s.removed - r0) < 0.01, `window turned 180° (hook side, away from the tissue): runs but does not cut (${s.view.lines[0]})`);
  await page.evaluate(() => __app.shaver.turnWindow(180));
  ok((await page.evaluate(() => __app.settings.shaver.winDeg)) === 180, 'window back opposite the hook (saved setting)');

  // ---------- 5. A = reset shaving ----------
  await page.evaluate(() => __app.menu.setTab('diseaseShave'));
  await page.evaluate(() => __app.xr.onAButton());
  await sleep(300);
  s = await sv();
  const d2 = await page.evaluate(p => __app.parts.menDist(...p), plan.p);
  ok(s.removed === 0 && s.wall.blocks === 0 && s.cutOn === 0 && d2 < 0.0005, 'A on the Shaver page: whole meniscus again (no cut, no wall)');

  // ---------- 6. torn piece first: the displaced bucket-handle fragment ----------
  await setCase('mm_bucket_disp');
  const frag = await page.evaluate(() => { const T = __app.disease.tear, m = T.restMid(); return T.movePoint(T.toCur(m), T.weights(m).slice()); });
  const plan2 = await page.evaluate(p => window.__plan(p, 'medial_meniscus'), frag);
  await page.evaluate(plan => window.__look(plan), plan2);
  await settle();
  const fragPic = await pic('frag-before', false);
  await page.evaluate(plan => window.__shaverAt(plan, 0.3), plan2);
  await settle();
  await page.evaluate(() => window.__trig(1));
  let torn = false; maxDepth = 0;
  for (let i = 0; i < 8; i++) { await sleep(200); const x = await sv(); maxDepth = Math.max(maxDepth, x.depthMM); torn = torn || !!(x.bite && x.bite.torn); }
  await page.evaluate(plan => window.__shaverAt(plan, -1.5), plan2);
  await sleep(1200);
  await page.evaluate(() => window.__trig(0));
  await sleep(400);
  await park(); await settle();
  s = await sv();
  const dFrag = await page.evaluate(p => __app.parts.menDist(...p), plan2.p);
  ok(torn && maxDepth > 2.2 && s.removed > 5 && dFrag > 0.001,
    `displaced fragment (torn piece ${torn}): cut deeper (${maxDepth.toFixed(1)} mm) and faster; ${s.removed.toFixed(1)} mm³ removed; its spot is now ${(dFrag * 1000).toFixed(1)} mm outside`);
  const fragAfter = await pic('frag-after');
  ok(diff(fragPic, fragAfter) > 300, 'the shaved fragment shows in the scope picture');
  await setCase('none');
  s = await sv();
  ok(s.removed === 0 && s.wall.blocks === 0, 'a new case starts with whole menisci');

  // ---------- 7. contact + soft push use the shaver; back to the hook ----------
  const live = await page.evaluate(() => { const p = __app.probe.pushPoints(); return { r: p.r, contact: !!__app.contact.live }; });
  ok(Math.abs(live.r - 0.00275) < 1e-9 && live.contact, 'soft tissue is pushed by the 4.5 mm shaver (radius 2.75 mm); contact check runs on the shaver');
  await page.evaluate(() => { __app.panel.mesh.visible = true; });
  await shot('panel');
  await page.evaluate(() => window.__stick(-1)); await sleep(400); await page.evaluate(() => window.__stick(0)); await sleep(300);
  s = await sv();
  const vis2 = await page.evaluate(() => { const p = __app.probe; return { room: p.shaverModel.room.visible, hook: p.hook.visible }; });
  ok(!s.on && s.tool === 'probe' && !vis2.room && vis2.hook, 'thumbstick forward again: probe hook back');
  ok(await page.evaluate(() => !!__app.shaver.sound.nodes), 'shaver sound made (Web Audio, started by the Enter MR click)');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

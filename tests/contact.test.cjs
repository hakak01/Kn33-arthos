// Browser test (IWER Quest 3 emulator): probe phase 4, contact + haptics + cartilage scuffs (js/contact.js).
//   node tests/contact.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Saved scope + probe calibration and registration (= the true knee pose). The hands are driven so that chosen points of
// the instruments sit on chosen atlas surface points. Cases: cartilage vs bone, tip touch + light buzz, shaft flat on the
// medial condyle = scuff, fast drag = scuff, slow slide = none, scope sheath on cartilage = scuff, frozen probe ignored,
// switches, touch distance, monitor lines + flash, tour saves its scuffs, speed, reload. Writes contact-*.png.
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
    fs.writeFileSync(path.join(S, `contact-${name}.png`), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64')); };

  await page.goto(PAGE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { __app.settings.scope.on = false; __app.settings.perf.auto = false; __app.settings.filter.on = false; __app.settings.probeFilter.on = false;
    __app.settings.track.guard = false; __app.S.changed(); });   // guard ON only for the frozen-probe case (its own buzzes)
  await page.waitForFunction(() => document.getElementById('loading').hidden && __app.parts.atlasOn() && __app.parts.sdf, null, { timeout: 90000 });

  // ---------- cartilage or bone? (no MR needed) ----------
  const cls = await page.evaluate(async () => {
    const P = __app.parts, { gradient } = await import('/js/sdf.js'), hard = (x, y, z) => __app.scope.hardDist(x, y, z);
    const c = __app.contact, b = P.atlasMeshes.femur.geometry.boundingBox || (P.atlasMeshes.femur.geometry.computeBoundingBox(), P.atlasMeshes.femur.geometry.boundingBox);
    let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const n = { cartilage: 0, bone: 0, meniscus: 0 }, t0 = performance.now();
    for (let i = 0; i < 400; i++) {
      let p = [0, 1, 2].map(a => b.min.getComponent(a) + rnd() * (b.max.getComponent(a) - b.min.getComponent(a)));
      for (let k = 0; k < 6; k++) { const d = hard(...p), g = gradient(hard, p, 0.0005); p = p.map((x, j) => x - g[j] * (d - 0.0003)); }
      if (Math.abs(hard(...p) - 0.0003) > 0.0002) continue;
      n[c.tissue(p)]++;
    }
    const marks = (await import('/js/probemath.js')).PROBE_MARKS.map(m => c.tissue(m.p.map((x, i) => x / 1000 + m.n[i] * 0.0003)));
    return { n, marks, ms: (performance.now() - t0) / 400 };
  });
  console.log(`   surface samples near the femur: ${JSON.stringify(cls.n)}; probe check spots: ${cls.marks.join(', ')}`);
  ok(cls.n.cartilage > 20 && cls.n.bone > 20, 'surface points are told apart: cartilage and bare bone both found');
  ok(cls.marks[0] === 'cartilage' && cls.marks[1] === 'cartilage', 'trochlear groove and medial condyle front = cartilage');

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
  const live = () => page.evaluate(() => { const c = __app.contact, L = c.live;
    return { L: L && Object.fromEntries(Object.entries(L).map(([k, x]) => [k, { mm: +x.gapMM.toFixed(2), t: x.tissue, s: x.slideMMs }])),
      scope: c.scopeLive && { mm: +c.scopeLive.gapMM.toFixed(2), t: c.scopeLive.tissue }, P: c.probeT.touches, scuffs: { ...c.probeT.scuffs, scope: c.scopeT.scuffs.scope }, total: c.total(), view: c.view() }; });
  const park = async () => { await page.evaluate(() => { window.__aim = {}; }); await sleep(700); };
  const pulsesSince = t => page.evaluate(t => window.__pulses.filter(p => p.t > t), t);
  const now = () => page.evaluate(() => performance.now());

  // ---------- the panel page ----------
  await page.evaluate(() => __app.menu.setTab('probe'));
  const opened = await page.evaluate(() => { const b = __app.panel.items.find(x => typeof x.label === 'function' && /^Contact \+ scuffs/.test(x.label())); if (b) b.onPress(); return !!b; });
  ok(opened && await page.evaluate(() => __app.menu.tab() === 'probeContact'), 'Probe tab: "Contact + scuffs (0)…" opens the page');
  ok(await page.evaluate(() => __app.panel.items.find(x => x.y === 14 && x.label === 'Probe').active()), 'the Probe tab stays lit');
  await park();
  let s = await live();
  ok(s.L && s.L.tip.mm > 20 && s.L.shaft.mm > 5 && !s.view.status, `probe away from the knee: free (tip +${s.L && s.L.tip.mm} mm)`);

  // ---------- 1. tip on the trochlea (cartilage): one touch, light buzz on the probe hand ----------
  let t = await now();
  await page.evaluate(async () => {
    const m = (await import('/js/probemath.js')).PROBE_MARKS[0], c = await window.__cleanTip(m.p, m.n);
    window.__aim.left = { p: window.__room(m.p.map((x, i) => x + m.n[i] * 0.7)), q: c.q };
    window.__clear = c.clearMM;
  });
  await sleep(900);
  s = await live();
  let P = await pulsesSince(t);
  ok(s.L && Math.abs(s.L.tip.mm) < 0.4 && s.L.tip.t === 'cartilage', `tip on the trochlear groove: ${s.view.lines[0]}`);
  ok(s.P.tip.cartilage === 1 && s.total === 0 && s.L.hook.mm > 2 && s.L.shaft.mm > 2, `one cartilage touch, no scuff; hook ${s.L.hook.mm} mm, shaft ${s.L.shaft.mm} mm (planned ≥ ${(await page.evaluate(() => window.__clear)).toFixed(1)})`);
  ok(P.length === 1 && P[0].hand === 'left' && P[0].k === 0.3, `light buzz on the probe hand (${JSON.stringify(P.map(p => [p.hand, p.k, p.ms]))})`);
  await shot('tip');
  await park();

  // ---------- 2. shaft laid flat on the medial condyle front (cartilage) = scuff ----------
  const flat = await page.evaluate(async () => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a), { PROBE_MARKS } = await import('/js/probemath.js');
    const { probeGaps } = await import('/js/contactmath.js'), c = __app.contact, m = PROBE_MARKS[1], n = V(...m.n).normalize();
    // try shaft directions along the surface; keep one where only the shaft touches (20 mm behind the bend)
    const e1 = V(1, 0, 0).sub(n.clone().multiplyScalar(n.x)).normalize(), e2 = n.clone().cross(e1);
    const pr = __app.probe, d = pr.dir, tipL = pr.tip.position, cornerL = pr.cornerL;
    for (let k = 0; k < 12; k++) {
      const a = k * Math.PI / 6, t = e1.clone().multiplyScalar(Math.cos(a)).addScaledVector(e2, Math.sin(a));
      const S = V(...m.p).multiplyScalar(0.001).addScaledVector(n, 0.0015 + 0.0003);   // shaft axis 1.8 mm above: gap +0.3 mm
      // scan-frame probe points: the shaft point 20 mm behind the bend at S, shaft along t (towards the tip), hook along n
      const corner = S.clone().addScaledVector(t, 0.02), tip = corner.clone().addScaledVector(n, tipL.distanceTo(cornerL));
      const base = corner.clone().addScaledVector(t, -0.15);
      const g = probeGaps(c.dist, { tip: tip.toArray(), corner: corner.toArray(), base: base.toArray() });
      if (g.tip.gapM > 0.003 && g.hook.gapM > 0.003 && g.shaft.gapM > 0.0001 && g.shaft.gapM < 0.0006) {
        window.__aim.left = { p: tip.clone().applyMatrix4(window.__truth), q: window.__probeTurn(t.toArray(), n.toArray()) };
        return { k, shaft: g.shaft.gapM * 1000 };
      }
    }
    return null;
  });
  ok(!!flat, `found a shaft direction over the medial condyle (only the shaft near it): ${flat && JSON.stringify(flat)}`);
  t = await now();
  await sleep(900);
  s = await live();
  P = await pulsesSince(t);
  console.log('   ' + s.view.lines.join(' | '));
  ok(s.L.shaft.t === 'cartilage' && s.L.shaft.mm < 1 && s.L.tip.mm > 2, `shaft on cartilage, tip free: ${s.view.lines[2]}`);
  ok(s.scuffs.shaft === 1 && s.total === 1, `scuff counted: ${s.view.scuffs}`);
  ok(P.some(p => p.hand === 'left' && p.k === 1), 'strong buzz on the probe hand');
  await page.evaluate(() => __app.updateScopeInfo());
  const mon = await page.evaluate(() => ({ warn: __app.scope.warn, lines: __app.scope.contactLines }));
  ok(mon.warn[0] === 'CARTILAGE SCUFF' && mon.lines.includes('Scuffs 1') && mon.lines.some(l => /Probe shaft on cartilage/.test(l)),
    `OR monitor: flash "${mon.warn[0]}" + ${JSON.stringify(mon.lines)}`);
  ok(/probe shaft on cartilage/.test(s.view.last), `panel: "${s.view.last}"`);
  await shot('shaft-scuff');
  await sleep(1700);
  await page.evaluate(() => __app.updateScopeInfo());
  ok(await page.evaluate(() => !__app.scope.warn.includes('CARTILAGE SCUFF')), 'the flash goes after 1.5 s');
  await park();

  // ---------- 3. tip dragged over the medial condyle: slow = no scuff, fast = scuff ----------
  const drag = speed => page.evaluate(async speed => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a), { PROBE_MARKS } = await import('/js/probemath.js');
    const { gradient } = await import('/js/sdf.js'), c = __app.contact, m = PROBE_MARKS[1];
    const n = V(...m.n).normalize(), dir = V(1, 0, 0).sub(n.clone().multiplyScalar(n.x)).normalize(), q = (await window.__cleanTip(m.p, m.n)).q;
    const t0 = performance.now() / 1000 + 0.6;
    window.__aim.left = { fn: now => {   // tip slides from 12 mm one side to 12 mm the other, kept 0.7 mm above the surface
      const u = Math.max(-0.012, Math.min(0.012, -0.012 + Math.max(0, now - t0) * speed / 1000));
      let p = V(...m.p).multiplyScalar(0.001).addScaledVector(dir, u).toArray();
      for (let k = 0; k < 4; k++) { const d = c.dist(...p), g = gradient(c.dist, p, 0.0005); p = p.map((x, j) => x - g[j] * (d - 0.0007)); }
      return { p: V(...p).applyMatrix4(window.__truth), q };
    } };
    return 24 / speed + 0.6;
  }, speed);
  let before = (await live()).scuffs.drag;
  let secs = await drag(25);
  await sleep(secs * 1000 + 800);
  s = await live();
  ok(s.P.tip.cartilage >= 2 && s.scuffs.drag === before, `slow slide (25 mm/s) over cartilage: touch, no scuff (drag scuffs ${s.scuffs.drag})`);
  await park();
  secs = await drag(100);
  await sleep(secs * 1000 + 800);
  s = await live();
  ok(s.scuffs.drag === before + 1, `fast drag (100 mm/s for 0.24 s) over cartilage: one "fast drag" scuff (${s.view.scuffs})`);
  await park();

  // ---------- 4. scope sheath on the trochlea = scope scuff (buzz on the scope hand) ----------
  t = await now();
  await page.evaluate(async () => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a), m = (await import('/js/probemath.js')).PROBE_MARKS[0];
    const n = V(...m.n).normalize(), R = new T.Quaternion().setFromRotationMatrix(window.__truth);
    const dirL = V(...__app.settings.calib.axis).normalize(), want = n.clone().negate().applyQuaternion(R);   // scope points into the bone
    window.__aim.right = { p: window.__room(m.p.map((x, i) => x + m.n[i] * 2.4)), q: new T.Quaternion().setFromUnitVectors(dirL, want) };
  });
  await sleep(900);
  s = await live();
  P = await pulsesSince(t);
  ok(s.scope && s.scope.t === 'cartilage' && s.scope.mm < 1 && s.scuffs.scope === 1, `scope sheath on the trochlea: ${s.view.lines[3]} · scope scuffs ${s.scuffs.scope}`);
  ok(P.some(p => p.hand === 'right' && p.k === 1), 'strong buzz on the scope hand');
  await park();

  // ---------- 5. switches: Buzz OFF, Contact OFF, touch distance, frozen probe ----------
  const item = re => page.evaluate(re => { const b = __app.panel.items.find(x => typeof x.label === 'function' && new RegExp(re).test(x.label())); if (b) b.onPress(); return b ? b.label() : null; }, re);
  await item('^Buzz: ON');
  const tipOnTrochlea = () => page.evaluate(async () => {
    const m = (await import('/js/probemath.js')).PROBE_MARKS[0];
    window.__aim.left = { p: window.__room(m.p.map((x, i) => x + m.n[i] * 0.7)), q: (await window.__cleanTip(m.p, m.n)).q };
  });
  t = await now(); let n0 = (await live()).P.tip.cartilage;
  await tipOnTrochlea(); await sleep(900);
  ok((await live()).P.tip.cartilage === n0 + 1 && !(await pulsesSince(t)).length, 'Buzz OFF: touch counted, no vibration');
  await park(); await item('^Buzz: OFF');
  await item('^Contact: ON');
  n0 = (await live()).P.tip.cartilage;
  await tipOnTrochlea(); await sleep(900);
  s = await live();
  ok(s.P.tip.cartilage === n0 && !s.L && /OFF/.test(s.view.status), 'Contact OFF: nothing counted');
  await park(); await item('^Contact: OFF');
  // touch distance 0.5 mm: tip 1.2 mm above the surface does not touch; 1.5 mm: it does
  const hover = mm => page.evaluate(async mm => {
    const m = (await import('/js/probemath.js')).PROBE_MARKS[0];
    window.__aim.left = { p: window.__room(m.p.map((x, i) => x + m.n[i] * (0.7 + mm))), q: (await window.__cleanTip(m.p, m.n)).q };
  }, mm);
  await item('^Touch distance 1.0'); await item('^Touch distance 1.5'); await item('^Touch distance 2.0');   // -> 0.5
  ok(await page.evaluate(() => __app.settings.contact.touchMM === 0.5), 'Touch distance button cycles 1 → 1.5 → 2 → 0.5 mm');
  n0 = (await live()).P.tip.cartilage;
  await hover(1.2); await sleep(900);
  ok((await live()).P.tip.cartilage === n0, 'touch distance 0.5 mm: tip 1.2 mm above = no touch');
  await park(); await item('^Touch distance 0.5'); await item('^Touch distance 1.0');
  await hover(1.2); await sleep(900);
  ok((await live()).P.tip.cartilage === n0 + 1, 'touch distance 1.5 mm: tip 1.2 mm above = a touch');
  await park();
  await page.evaluate(() => { __app.settings.contact.touchMM = 1; __app.S.changed(); });
  // frozen probe (tracking glitch: the controller jumps 0.5 m away for 0.2 s): no contact from the frozen pose
  await page.evaluate(() => { __app.settings.track.guard = true; __app.S.changed(); });
  await tipOnTrochlea(); await sleep(700);
  await page.evaluate(() => { const a = window.__aim.left; window.__aim.left = { p: a.p.clone().add(new __app.THREE.Vector3(0.5, 0, 0)), q: a.q }; });
  await sleep(250);
  s = await live();
  ok(await page.evaluate(() => __app.probeTrack.frozen) && !s.L, 'probe frozen by the tracking guard: contact not checked');
  await park(); await sleep(800);

  // ---------- 6. the tour saves the scuffs made during it; reset; speed ----------
  await page.evaluate(() => __app.tour.start());
  await page.evaluate(() => { __app.contact.scopeT.scuffs.scope++; });   // one scuff during the tour
  await page.evaluate(() => __app.tour.stop());
  ok(await page.evaluate(() => __app.tour.last.scuffs === 1 && __app.settings.tour.results.slice(-1)[0].scuffs === 1), 'tour result saves its cartilage scuffs (1)');
  ok(/cartilage scuffs 1/.test(await page.evaluate(() => document.getElementById('tourinfo').textContent)), 'web page tour box shows the scuffs');
  const cpu = await page.evaluate(() => __app.speed.cpu.contact);
  ok(cpu < 2, `contact check CPU ${cpu.toFixed(2)} ms per frame (emulator)`);
  ok(/contact/.test(await page.evaluate(() => __app.speed.text())), 'speed line shows the contact CPU time');
  await page.evaluate(() => __app.menu.setTab('probeContact'));
  await page.evaluate(() => __app.panel.items.find(x => x.label === 'Reset counts').onPress());
  s = await live();
  ok(s.total === 0 && s.P.tip.cartilage === 0, 'Reset counts');
  await page.evaluate(() => __app.panel.items.find(x => x.label === 'Back').onPress());
  ok(await page.evaluate(() => __app.menu.tab() === 'probe'), 'Back = Probe tab');

  // ---------- reload keeps the settings ----------
  await page.evaluate(() => { const c = __app.settings.contact; c.buzz = false; c.touchMM = 1.5; c.scope = false; __app.S.changed(); });
  await page.evaluate(() => __app.xr.exit());
  await sleep(600);
  await page.evaluate(() => __app.S.save());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  ok(await page.evaluate(() => { const c = __app.settings.contact; return c.on && !c.buzz && c.touchMM === 1.5 && !c.scope; }), 'contact settings kept after reload');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

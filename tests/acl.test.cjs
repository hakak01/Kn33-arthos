// Browser test (IWER Quest 3 emulator): DISEASE PLAN phase 2, ACL pathology probed with the hook (js/acl.js, js/aclmath.js,
// parts.aclOwner, Disease tab ACL page).   node tests/acl.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Saved calibrations + registration (= the true knee pose); the scope (0° lens) looks at the ACL from the front of the notch;
// the probe hook is driven behind the ACL / a stump and pulled. Writes acl-*.png (monitor pictures + panel) into <dir>.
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
    fs.writeFileSync(path.join(S, `acl-${name}.png`), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64')); };
  const labels = () => page.evaluate(() => __app.panel.items.map(x => (typeof x.label === 'function' ? x.label() : x.label)).join('|'));
  const press = re => page.evaluate(re => { const b = __app.panel.items.find(x => x.type === 'button' && new RegExp(re).test(typeof x.label === 'function' ? x.label() : x.label));
    if (b) b.onPress(); return !!b; }, re);

  await page.goto(PAGE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { const s = __app.settings; s.perf.auto = false; s.filter.on = false; s.probeFilter.on = false; s.track.guard = false;
    s.optics.res = 512; s.scope.lensDeg = 0; s.optics.saline = false; s.optics.camera = false; s.soft.on = false; s.probe.inScope = false;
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
  }).then(r => { if (write) fs.writeFileSync(path.join(S, `acl-${name}.png`), Buffer.from(r.png.split(',')[1], 'base64')); return r.px; });
  const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) n++; return n; };
  const settle = () => sleep(1300);
  const park = async () => { await page.evaluate(() => { delete window.__aim.left; }); await sleep(900); };
  const st = () => page.evaluate(() => { const a = __app.acl, M = a.model, s = M && M.status(), h = M && M.holding();
    return { id: __app.settings.disease.aclId, held: h ? h.id : null, mm: s ? s.mm : 0, last: a.last, view: a.view(), lines: a.monitorLines(),
      taut: M ? M.taut : null, lax: M ? M.laxSaid : false, touches: M ? M.touches : 0 }; });
  const setAcl = async id => { await page.evaluate(id => __app.acl.setCase(id), id); await page.waitForFunction(id => __app.acl.model && __app.acl.model.c.id === id, id, { timeout: 20000 }); };
  // ACL helpers in the page: a band point (scan frame), a scope view of it, the hook behind it pulled along n
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    const sub = (a, b) => a.map((x, i) => x - b[i]), add = (a, b) => a.map((x, i) => x + b[i]), mul = (a, k) => a.map(x => x * k);
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(...a), unit = a => mul(a, 1 / len(a));
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], perp = (v, t) => sub(v, mul(t, dot(v, t)));
    window.__A = { sub, add, mul, dot, len, unit, cross, perp };
    /** Scope view of scan point X (m) from `dist` m away, in the joint cavity, clear of bone: { p, w }. */
    window.__aclView = (X, T0, dist = 0.016) => {
      const P = __app.parts, c = __app.contact, cav = P.soft.cavity, info = __app.acl.info, n0 = unit(perp(info.ant, T0)), s0 = cross(T0, n0);
      let best = null;
      for (let a = -80; a <= 80; a += 10) for (const tilt of [-30, 0, 30]) {
        const r = a * Math.PI / 180, q = tilt * Math.PI / 180;
        const w = unit(add(add(mul(n0, Math.cos(r) * Math.cos(q)), mul(s0, Math.sin(r) * Math.cos(q))), mul(T0, Math.sin(q))));
        const lens = add(X, mul(w, dist));
        if (cav && cav.fields.cavity.dist(...lens) > -0.001) continue;
        let m = Infinity; for (let k = 0; k <= 30; k++) { const x = add(X, mul(w, dist * (0.25 + 0.75 * k / 30))); m = Math.min(m, c.dist(...x)); }
        if (!best || m > best.m) best = { m, w };
      }
      return { p: X, w: best.w, clearMM: best.m * 1000 };
    };
    window.__lookAt = (plan, dist = 0.016) => {
      const R = new T.Quaternion().setFromRotationMatrix(window.__truth), dirL = V(...__app.settings.calib.axis).normalize();
      window.__aim.right = { p: V(...plan.p).addScaledVector(V(...plan.w), dist).applyMatrix4(window.__truth),
        q: new T.Quaternion().setFromUnitVectors(dirL, V(...plan.w).negate().applyQuaternion(R)) };
    };
    /** Probe hook leg across the line at X (tangent T), `gap` m behind its surface on the −n side, then moved `d` m along n over secs. */
    window.__hookBehind = (X, T0, n, r, d, secs, gap = 0.0015) => {
      const leg = __app.probe.tip.position.distanceTo(__app.probe.cornerL), lat = unit(cross(T0, n)), t = unit(cross(n, lat));
      const q = window.__probeTurn(t, lat), t0 = performance.now() / 1000;
      const start = add(add(X, mul(n, -(r + 0.0007 + gap))), mul(lat, leg / 2));
      window.__aim.left = { fn: now => ({ p: V(...add(start, mul(n, d * Math.min(1, Math.max(0, (now - t0) / secs))))).applyMatrix4(window.__truth), q }) };
    };
  });
  /** Line point k of piece i of the ACL now (as built): { c, T, r along n, n } with n = unit(perp(dirName, T)). */
  const linePt = (pi, k, dir) => page.evaluate(({ pi, k, dir }) => {
    const A = __A, M = __app.acl.model, p = M.pieces[pi], L = M.lineNow(p, null), s = L[k], info = __app.acl.info;
    const d = dir === 'ant' ? info.ant : dir === 'post' ? A.mul(info.ant, -1) : dir === 'up' ? info.up : A.mul(info.up, -1);
    const n = A.unit(A.perp(d, s.T)), r = 1 / Math.hypot(A.dot(n, s.U) / s.a, A.dot(n, s.W) / s.b);
    return { c: s.c, T: s.T, n, r };
  }, { pi, k, dir });

  // ---------- 1. the ACL is taken over by js/acl.js; the ACL page ----------
  await page.waitForFunction(() => __app.acl.model, null, { timeout: 30000 });
  const own = await page.evaluate(() => { const P = __app.parts, m = P.atlasMeshes.acl; return { owner: P.aclOwner === __app.acl, col: !!m.geometry.attributes.color,
    vc: m.material.vertexColors, id: __app.acl.model.c.id, atlas: m.geometry === __app.acl.atlasGeo }; });
  ok(own.owner && own.col && own.vc && own.id === 'intact' && own.atlas, 'js/acl.js owns the atlas ACL (vertex colours on), starts intact');
  await page.evaluate(() => __app.menu.setTab('disease'));
  ok(await press('^ACL: Normal ACL$'), 'Disease tab: "ACL: Normal ACL" switch at the top');
  const L1 = await labels();
  ok(await page.evaluate(() => __app.menu.tab()) === 'diseaseAcl' && ['Normal ACL', 'Midsubstance tear', 'Femoral avulsion', 'Partial (AM torn)', 'Old tear on PCL'].every(x => L1.includes(x)),
    'ACL page lists 5 cases (normal, midsubstance, femoral avulsion, partial AM, old tear on the PCL)');
  await shot('panel-intact');

  // ---------- 2. scope view of the ACL from the front of the notch ----------
  const mid = await linePt(0, 10, 'ant');
  const view = await page.evaluate(m => window.__aclView(m.c, m.T), mid);
  console.log(`   view: lens 16 mm from the ACL middle, line clear of bone by ${view.clearMM.toFixed(1)} mm`);
  ok(view.clearMM > 0.5, 'a clear scope view of the ACL in the notch');
  await page.evaluate(v => window.__lookAt(v), view);
  await settle();
  const pics = { intact: await pic('intact') };

  // ---------- 3. intact ACL: hook behind it and pull forward: taut, firm end point, strong buzz ----------
  let t0 = await page.evaluate(() => performance.now());
  await page.evaluate(m => window.__hookBehind(m.c, m.T, m.n, m.r, 0.0065, 3), mid);
  await sleep(5000);
  let s = await st();
  const firm = await page.evaluate(t0 => window.__pulses.filter(p => p.t > t0 && p.hand === 'left' && p.k === 0.95 && p.ms === 90).length, t0);
  ok(s.taut === 2.5 && /TAUT/.test(s.view.verdict) && firm > 0, `intact: pulled 6.5 mm forward: ${s.view.verdict} (firm buzz ${firm}); last: ${s.last}`);
  await pic('intact-pulled');
  await park(); await sleep(600);
  s = await st();
  ok(!s.held && s.mm < 0.2, `intact: hook away: let go, springs back (${s.mm.toFixed(2)} mm)`);

  // ---------- 4. the torn cases: meshes, pictures ----------
  for (const [id, short] of [['acl_mid', 'Midsubstance tear'], ['acl_fem', 'Femoral avulsion'], ['acl_partial', 'Partial (AM torn)'], ['acl_chronic', 'Old tear on PCL']]) {
    await press('^' + short.replace(/[()]/g, '\\$&') + '$');
    await page.waitForFunction(id => __app.acl.model && __app.acl.model.c.id === id, id, { timeout: 20000 });
    const g = await page.evaluate(() => { const m = __app.parts.atlasMeshes.acl, g = m.geometry; return { swapped: g !== __app.acl.atlasGeo, n: g.attributes.position.count,
      col: !!g.attributes.color, nrm: !!g.attributes.normal, vis: m.visible }; });
    await settle();
    pics[id] = await pic(id);
    const dd = diff(pics.intact, pics[id]);
    ok(g.swapped && g.col && g.nrm && g.vis && g.n > 1000 && dd > 300, `${id}: torn ACL shown (${g.n} vertices), the scope picture changes in ${dd} pixels (acl-${id}.png)`);
  }
  s = await st();
  ok(s.lines[0] === 'ACL: Old tear on PCL' && /PCL/.test(s.view.title), `monitor: "${s.lines.join(' / ')}"; panel: ${s.view.title}`);

  // ---------- 5. midsubstance: push the fallen tibial stump back: LAX, no end point; it stays, then settles ----------
  await setAcl('acl_mid');
  await page.evaluate(() => { __app.acl.reset(); });
  const stump = await linePt(0, 7, 'post');
  t0 = await page.evaluate(() => performance.now());
  await page.evaluate(m => window.__hookBehind(m.c, m.T, m.n, m.r, 0.0035, 2.5), stump);
  await sleep(4000);
  s = await st();
  ok(s.lax && /LAX/.test(s.view.verdict) && s.taut === null, `midsubstance: tibial stump pushed back 3.5 mm: ${s.view.verdict}; last: ${s.last}`);
  ok(s.lines.some(l => /^Hooked tibial stump: \d/.test(l)) || s.mm > 3, `monitor while hooked: "${s.lines.join(' / ')}" (moved ${s.mm.toFixed(1)} mm)`);
  await pic('mid-pushed');
  await park();
  const after = (await st()).mm;
  ok(after > 2, `let go: the stump stays nearly where it was left (${after.toFixed(1)} mm), it settles back slowly`);
  await page.evaluate(() => __app.menu.setTab('diseaseAcl'));
  await page.evaluate(() => __app.xr.onAButton());
  s = await st();
  ok(s.mm === 0 && s.touches === 0, 'A on the ACL page = reset case');

  // ---------- 6. knee position (box mode): the femoral stump follows the femur ----------
  const pose = await page.evaluate(() => {
    const T = __app.THREE, P = __app.parts, g = P.atlasMeshes.acl.geometry, a = g.attributes.position.array, b = __app.acl.cur.geo;
    const i1 = b.fw.indexOf(1), i0 = b.fw.indexOf(0), p0 = [a[3 * i1], a[3 * i1 + 1], a[3 * i1 + 2]], q0 = [a[3 * i0], a[3 * i0 + 1], a[3 * i0 + 2]];
    const piv = new T.Vector3(...__app.acl.info.acl.fem), F = new T.Matrix4().makeTranslation(piv.x, piv.y, piv.z)
      .multiply(new T.Matrix4().makeRotationAxis(new T.Vector3(1, 0, 0), 0.3)).multiply(new T.Matrix4().makeTranslation(-piv.x, -piv.y, -piv.z)).multiply(new T.Matrix4().makeTranslation(0.004, 0, 0));
    P.setPose(F.toArray(), null);
    const p1 = [a[3 * i1], a[3 * i1 + 1], a[3 * i1 + 2]], q1 = [a[3 * i0], a[3 * i0 + 1], a[3 * i0 + 2]], want = new T.Vector3(...b.pos.slice(3 * i1, 3 * i1 + 3)).applyMatrix4(F);
    const r = { femMoved: Math.hypot(...p1.map((x, i) => x - p0[i])) * 1000, femErr: want.distanceTo(new T.Vector3(...p1)) * 1000, tibMoved: Math.hypot(...q1.map((x, i) => x - q0[i])) * 1000 };
    P.setPose(null, null);
    r.back = Math.hypot(...[0, 1, 2].map(k => a[3 * i1 + k] - p0[k])) * 1000;
    return r;
  });
  ok(pose.femMoved > 3 && pose.femErr < 0.01 && pose.tibMoved < 0.01 && pose.back < 0.01,
    `knee position: femoral stump moves with the femur (${pose.femMoved.toFixed(1)} mm, error ${pose.femErr.toFixed(3)} mm), tibial stump stays; back as built after`);

  // ---------- 7. a meniscus case and an ACL case together; settings kept after reload ----------
  await page.evaluate(() => __app.disease.setCase('mm_bucket'));
  await page.waitForFunction(() => __app.disease.tear && __app.disease.status === '', null, { timeout: 30000 });
  await setAcl('acl_fem');
  await page.evaluate(() => __app.menu.setTab('diseaseAcl'));
  const L2 = await labels();
  ok(/Menisci: MM bucket handle/.test(L2) && /ACL: Femoral avulsion/.test(L2), 'both on together: "Menisci: MM bucket handle" + "ACL: Femoral avulsion"');
  await settle();
  await pic('fem-bucket');
  await shot('panel-fem');
  const lines = await page.evaluate(() => __app.scope.contactLines);
  ok(lines.includes('MM bucket handle') && lines.includes('ACL: Femoral avulsion'), `OR monitor lines: ${lines.join(' / ')}`);
  await page.evaluate(() => __app.xr.exit());
  await sleep(600);
  await page.evaluate(() => __app.S.save());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings && __app.parts.atlas, null, { timeout: 90000 });
  await page.waitForFunction(() => __app.acl.model && __app.disease.tear, null, { timeout: 30000 });
  ok(await page.evaluate(() => __app.settings.disease.aclId === 'acl_fem' && __app.acl.model.c.id === 'acl_fem' && __app.settings.disease.caseId === 'mm_bucket' &&
    __app.parts.atlasMeshes.acl.geometry !== __app.acl.atlasGeo), 'after reload: femoral avulsion + bucket handle loaded again');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

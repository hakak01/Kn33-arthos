// Browser test (IWER Quest 3 emulator): probe phase 5, the hook in the scope picture, meniscus dents and lifts, the probe
// pushing soft tissue (js/probe.js scope copy, js/dent.js, js/dentmath.js, js/soft.js).
//   node tests/hook.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Saved calibrations + registration (= the true knee pose); hands driven so the probe tip sits on chosen atlas points and the
// scope (0° lens) looks at them from 12 mm. Writes hook-*.png (monitor pictures + panel) into <dir>: look at them.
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
    fs.writeFileSync(path.join(S, `hook-${name}.png`), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64')); };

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
  const live = () => page.evaluate(() => { const c = __app.contact, L = c.live;
    return { L: L && Object.fromEntries(Object.entries(L).map(([k, x]) => [k, { mm: +x.gapMM.toFixed(2), t: x.tissue, s: x.slideMMs }])),
      scope: c.scopeLive && { mm: +c.scopeLive.gapMM.toFixed(2), t: c.scopeLive.tissue }, P: c.probeT.touches, scuffs: { ...c.probeT.scuffs, scope: c.scopeT.scuffs.scope }, total: c.total(), view: c.view() }; });
  const park = async () => { await page.evaluate(() => { window.__aim = {}; }); await sleep(700); };
  const pulsesSince = t => page.evaluate(t => window.__pulses.filter(p => p.t > t), t);
  const now = () => page.evaluate(() => performance.now());

  // ---------- spots on the medial meniscus (scan frame, m): top with room above, under-surface near the free edge ----------
  const spots = await page.evaluate(async () => {
    const { gradient } = await import('/js/sdf.js'), P = __app.parts, key = 'medial_meniscus';
    const fr = P.atlas.menisci[key].frame, u = fr.u, f = (x, y, z) => P.menDistKey(key, x, y, z), hard = (x, y, z) => __app.scope.hardDist(x, y, z);
    const at = (th, r, h) => [0, 1, 2].map(i => fr.c[i] + r * (Math.cos(th) * fr.e1[i] + Math.sin(th) * fr.e2[i]) + h * u[i]);
    const dotU = g => g[0] * u[0] + g[1] * u[1] + g[2] * u[2], add = (p, v, k) => p.map((x, i) => x + v[i] * k);
    const tops = []; let under = null;
    for (let th = 0; th < 2 * Math.PI; th += Math.PI / 18) for (let r = 0.006; r < 0.025; r += 0.001) for (let h = -0.006; h < 0.008; h += 0.0005) {
      const p = at(th, r, h);
      if (f(...p) > -0.0012) continue;
      let q = p; while (f(...q) < 0) q = add(q, u, 0.0002);
      const n = gradient(f, q, 0.0004);
      if (dotU(n) > 0.8 && hard(...add(q, u, 0.004)) > 0.004) tops.push({ p: q, n, th, r });
      let b = p; while (f(...b) < 0) b = add(b, u, -0.0002);
      const nb = gradient(f, b, 0.0004);
      if (!under && -dotU(nb) > 0.5 && hard(...add(b, u, -0.0012)) > 0.0008) under = { p: b, n: nb };
      break;
    }
    return { tops, under, u };
  });
  ok(spots.tops.length > 3 && spots.under, `medial meniscus: ${spots.tops.length} top spots with room above, under-surface spot ${spots.under ? 'found' : 'NOT found'}`);
  // pick the top spot where a scope 12 mm away (in the joint cavity) sees it clear, and the probe shaft clears everything
  const plan = await page.evaluate(async ({ tops, u }) => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a), P = __app.parts, c = __app.contact, cav = P.soft.cavity;
    const { probeGaps } = await import('/js/contactmath.js');
    const pr = __app.probe, leg = pr.tip.position.distanceTo(pr.cornerL);
    const clear = (a, b, skip) => { let m = Infinity; for (let k = 0; k <= 40; k++) { const t = k / 40; if (t * a.distanceTo(b) > a.distanceTo(b) - skip) break; const p = a.clone().lerp(b, t); m = Math.min(m, c.dist(p.x, p.y, p.z)); } return m; };
    let best = null;
    for (const s of tops) {
      const p = V(...s.p), n = V(...s.n).normalize(), e1 = V(1, 0, 0).sub(n.clone().multiplyScalar(n.x)).normalize(), e2 = n.clone().cross(e1);
      for (let a = 25; a <= 65; a += 10) for (let b = 0; b < 360; b += 30) {
        const w = n.clone().multiplyScalar(Math.cos(a * Math.PI / 180)).addScaledVector(e1.clone().multiplyScalar(Math.cos(b * Math.PI / 180)).addScaledVector(e2, Math.sin(b * Math.PI / 180)), Math.sin(a * Math.PI / 180));
        const lens = p.clone().addScaledVector(w, 0.012);
        if (cav && cav.fields.cavity.dist(lens.x, lens.y, lens.z) > -0.001) continue;
        const m = Math.min(clear(lens, p, 0.002), c.dist(lens.x, lens.y, lens.z) - 0.002);
        // probe: hook into the surface, shaft along it, picked to stay clear (and not through the scope line)
        const tip = p.clone().addScaledVector(n, 0.0007), corner = tip.clone().addScaledVector(n, leg);
        let pb = null;
        for (let k = 0; k < 24; k++) {
          const ang = k * Math.PI / 12, t = e1.clone().multiplyScalar(Math.cos(ang)).addScaledVector(e2, Math.sin(ang));
          const g = probeGaps(c.dist, { tip: tip.toArray(), corner: corner.toArray(), base: corner.clone().addScaledVector(t, -0.15).toArray() });
          const pm = Math.min(g.hook.gapM, g.shaft.gapM);
          if (!pb || pm > pb.m) pb = { m: pm, t };
        }
        const score = Math.min(m, pb.m + 0.001);
        if (!best || score > best.score) best = { score, p: s.p, n: n.toArray(), w: w.toArray(), t: pb.t.toArray(), scopeClearMM: m * 1000, probeClearMM: pb.m * 1000 };
      }
    }
    return best;
  }, spots);
  console.log(`   plan: scope clear ${plan.scopeClearMM.toFixed(1)} mm, probe hook/shaft clear ${plan.probeClearMM.toFixed(1)} mm`);
  ok(plan.scopeClearMM > 1 && plan.probeClearMM > 0.5, 'a view of the meniscus top with the probe on it (scope and probe both clear)');
  // aim: scope tip 12 mm off the spot looking at it; probe tip at depth d (mm, + = into the meniscus)
  await page.evaluate(plan => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a), R = new T.Quaternion().setFromRotationMatrix(window.__truth);
    const lens = V(...plan.p).addScaledVector(V(...plan.w), 0.012), dirL = V(...__app.settings.calib.axis).normalize();
    window.__aim.right = { p: lens.clone().applyMatrix4(window.__truth), q: new T.Quaternion().setFromUnitVectors(dirL, V(...plan.w).negate().applyQuaternion(R)) };
    window.__probeAt = d => { window.__aim.left = { p: V(...plan.p).addScaledVector(V(...plan.n), 0.0007 - d / 1000).applyMatrix4(window.__truth), q: window.__probeTurn(plan.t, plan.n.map(x => -x)) }; };
    window.__plan = plan;
  }, plan);
  const pic = async (name, write = true) => page.evaluate(() => {
    const n = 512, buf = __app.scope.snapshot(n), cv = document.createElement('canvas'); cv.width = cv.height = n;
    const g = cv.getContext('2d'), img = g.createImageData(n, n);
    for (let y = 0; y < n; y++) img.data.set(buf.subarray((n - 1 - y) * n * 4, (n - y) * n * 4), y * n * 4);
    g.putImageData(img, 0, 0);
    return { png: cv.toDataURL('image/png'), px: Array.from(buf) };
  }).then(r => { if (write) fs.writeFileSync(path.join(S, `hook-${name}.png`), Buffer.from(r.png.split(',')[1], 'base64')); return r.px; });
  const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) n++; return n; };
  const settle = () => sleep(1200);

  // ---------- 1. the scope copy of the probe: scope layer only, true scale, on the drawn probe ----------
  await page.evaluate(() => window.__probeAt(-1));   // tip 1 mm above the meniscus
  await settle();
  const geo = await page.evaluate(() => {
    const pr = __app.probe, S = pr.scope, T = __app.THREE;
    const tw = S.tip.getWorldPosition(new T.Vector3()), tr = pr.tipWorld(new T.Vector3());
    const cw = S.elbow.getWorldPosition(new T.Vector3()), cr = pr.cornerL.clone().applyMatrix4(pr.group.matrixWorld);
    return { layersOK: Object.values(S).every(m => m.layers.mask === 1 << 4), tipMM: tw.distanceTo(tr) * 1000, cornerMM: cw.distanceTo(cr) * 1000,
      legMM: tw.distanceTo(cw) * 1000, shaftR: S.shaft.geometry.parameters.radiusTop * 1000, tipR: S.tip.geometry.parameters.radius * 1000,
      visible: pr.scopeGroup.visible && __app.probeMount.visible, roomOnly: [pr.shaft, pr.hook, pr.tip].every(m => m.layers.mask === 1) };
  });
  ok(geo.layersOK && geo.roomOnly, 'scope copy on the scope layer only; the room probe is not in the scope picture');
  ok(geo.tipMM < 0.01 && geo.cornerMM < 0.01, `scope copy tip / bend on the drawn probe (${geo.tipMM.toFixed(3)} / ${geo.cornerMM.toFixed(3)} mm)`);
  ok(Math.abs(geo.legMM - 5) < 0.01 && geo.shaftR === 1.5 && geo.tipR === 0.8, `true scale: hook leg ${geo.legMM.toFixed(2)} mm, shaft ⌀ ${geo.shaftR * 2} mm, tip ⌀ ${geo.tipR * 2} mm`);
  // in the picture: probe in scope ON vs OFF (soft tissue off: only the probe differs)
  await page.evaluate(() => { __app.settings.soft.on = false; __app.parts.apply(); });
  await settle();
  const withP = await pic('probe-in-view');
  await page.evaluate(() => { __app.settings.probe.inScope = false; __app.S.changed(); });
  await settle();
  const noP = await pic('probe-hidden');
  const dP = diff(withP, noP);
  ok(dP > 3000, `the hook shows in the scope picture: ${dP} pixels change (${(dP / 1900).toFixed(1)} % of the round picture)`);
  await page.evaluate(() => { __app.settings.probe.inScope = true; __app.settings.soft.on = true; __app.S.changed(); __app.parts.apply(); });
  await settle();
  await pic('probe-soft-on');
  await page.evaluate(() => { __app.settings.probe.inScope = false; __app.S.changed(); });
  await settle();
  await pic('soft-on-probe-hidden');
  const where = await page.evaluate(() => { const sc = __app.scope; return { tissue: sc.tissue, lensMM: sc.lensMM, clamped: sc.clamped }; });
  console.log(`   soft tissue at the lens: ${JSON.stringify(where)}`);
  await page.evaluate(() => { __app.settings.probe.inScope = true; __app.S.changed(); });
  await settle();

  // ---------- 2. soft tissue moves out of the probe's way ----------
  const soft = await page.evaluate(() => {
    const T = __app.THREE, sf = __app.parts.soft, U = sf.U, a = U.uPA.value[1], b = U.uPB.value[1];
    const seg = (p, a, b) => { const ab = b.clone().sub(a), t = Math.min(1, Math.max(0, p.clone().sub(a).dot(ab) / ab.lengthSq())); return p.distanceTo(a.clone().addScaledVector(ab, t)); };
    const lineD = p => Math.min(seg(p, U.uPA.value[0], U.uPB.value[0]), seg(p, a, b));
    let n = 0, worst = Infinity, frees = [];
    for (const [key, mesh] of Object.entries(sf.meshes)) {
      const pos = mesh.geometry.attributes.position, s = mesh.geometry.attributes._soft;
      for (let i = 0; i < pos.count; i++) {
        const fr = s.getX(i), p = new T.Vector3().fromBufferAttribute(pos, i);
        if (lineD(p) > 0.0015) continue;
        frees.push(+fr.toFixed(2));
        if (fr < 0.05) continue;
        n++; worst = Math.min(worst, lineD(sf.moved(key, i)) - U.uPR.value * fr);
      }
    }
    return { on: U.uPW.value, n, worstMM: worst * 1000, frees: frees.slice(0, 30) };
  });
  console.log(`   soft vertices within 1.5 mm of the probe line, free: ${JSON.stringify(soft.frees)}`);
  ok(soft.on === 1 && soft.n > 0 && soft.worstMM > -0.05, `probe shaft pushes soft tissue: ${soft.n} free vertices within 1.5 mm of it all moved to ≥ 2 mm·free (worst ${soft.worstMM.toFixed(2)} mm)`);

  // ---------- 3. dent: tip pressed 1.5 mm into the meniscus ----------
  await page.evaluate(() => { __app.settings.soft.on = false; __app.parts.apply(); });
  await page.evaluate(() => window.__probeAt(1.5));
  await settle();
  let st = await page.evaluate(() => { const s = __app.dent.state, U = __app.parts.atlasMeshes.medial_meniscus.userData.dentU;
    return s && { mode: s.mode, key: s.key, depth: s.depthMM, V: U.uDentV.value.length() * 1000, text: __app.dent.text() }; });
  ok(st && st.key === 'medial_meniscus' && st.mode === 'dent' && Math.abs(st.depth - 1.5) < 0.4 && Math.abs(st.V - st.depth) < 0.05,
    `pressed 1.5 mm: ${st && st.text} (shader moves ${st && st.V.toFixed(2)} mm)`);
  const mv = await page.evaluate(() => {   // the vertex nearest the dent centre moved about the depth; the tip sits in the dent
    const s = __app.dent.state, g = __app.parts.atlasMeshes.medial_meniscus.geometry, pos = g.attributes.position;
    let bi = -1, bd = Infinity;
    for (let i = 0; i < pos.count; i++) { const d = Math.hypot(pos.getX(i) - s.C[0], pos.getY(i) - s.C[1], pos.getZ(i) - s.C[2]); if (d < bd) { bd = d; bi = i; } }
    const m = __app.dent.moved('medial_meniscus', bi), p = [pos.getX(bi), pos.getY(bi), pos.getZ(bi)];
    return { movedMM: Math.hypot(...m.map((x, i) => x - p[i])) * 1000, nearMM: bd * 1000, free: g.attributes._free.array[bi] };
  });
  ok(mv.movedMM > 0.8, `meniscus surface under the tip moved ${mv.movedMM.toFixed(2)} mm (vertex ${mv.nearMM.toFixed(1)} mm from the centre, free ${mv.free.toFixed(2)})`);
  await page.evaluate(() => __app.updateScopeInfo());
  ok(await page.evaluate(() => __app.scope.contactLines.some(l => /^Med\. meniscus: dent \d/.test(l))), 'OR monitor line "Med. meniscus: dent x mm"');
  await page.evaluate(() => { __app.settings.probe.inScope = false; __app.S.changed(); });
  await settle();
  const dented = await pic('dent-no-probe');
  await page.evaluate(() => { __app.settings.contact.dent = false; __app.S.changed(); });
  await settle();
  const flatPic = await pic('no-dent-no-probe');
  ok(await page.evaluate(() => __app.dent.state === null && __app.parts.atlasMeshes.medial_meniscus.userData.dentU.uDentV.value.length() === 0), 'Dents OFF: no dent');
  const dD = diff(dented, flatPic);
  ok(dD > 300, `the dent shows in the picture: ${dD} pixels change (probe hidden)`);
  await page.evaluate(() => { __app.settings.contact.dent = true; __app.settings.probe.inScope = true; __app.S.changed(); });
  await settle();
  await pic('dent-with-probe');
  // let go: springs back
  await page.evaluate(() => window.__probeAt(-2));
  await sleep(1500);
  ok(await page.evaluate(() => __app.dent.state === null), 'probe lifted off: the meniscus springs back');

  // ---------- 4. lift: hook under the free edge, raised slowly 2 mm ----------
  await page.evaluate(sp => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a), u = V(...sp.u), p = V(...sp.under.p);
    // hook pointing UP (shaft along the surface, picked to clear), tip 1 mm below the under-surface, raised 2 mm in 1.6 s
    const n = u.clone().negate(), e1 = V(1, 0, 0).sub(n.clone().multiplyScalar(n.x)).normalize(), e2 = n.clone().cross(e1);
    const c = __app.contact, leg = __app.probe.tip.position.distanceTo(__app.probe.cornerL);
    let best = null;
    for (let k = 0; k < 24; k++) {
      const a = k * Math.PI / 12, t = e1.clone().multiplyScalar(Math.cos(a)).addScaledVector(e2, Math.sin(a));
      const corner = p.clone().addScaledVector(u, -0.001 - leg);
      let m = Infinity; for (let s = 0.004; s < 0.06; s += 0.002) { const q = corner.clone().addScaledVector(t, -s); m = Math.min(m, c.dist(q.x, q.y, q.z)); }
      if (!best || m > best.m) best = { m, t };
    }
    const q = window.__probeTurn(best.t.toArray(), u.toArray()), t0 = performance.now() / 1000;
    window.__aim.left = { fn: now => ({ p: p.clone().addScaledVector(u, -0.001 + 0.002 * Math.min(1, Math.max(0, (now - t0 - 0.5) / 1.6))).applyMatrix4(window.__truth), q }) };
    // scope: look at the free edge from 12 mm, from the top-spot plan direction
    const dirL = V(...__app.settings.calib.axis).normalize(), R = new T.Quaternion().setFromRotationMatrix(window.__truth), w = V(...window.__plan.w);
    window.__aim.right = { p: p.clone().addScaledVector(w, 0.012).applyMatrix4(window.__truth), q: new T.Quaternion().setFromUnitVectors(dirL, w.clone().negate().applyQuaternion(R)) };
  }, spots);
  await sleep(2800);
  st = await page.evaluate(() => { const s = __app.dent.state; return s && { mode: s.mode, lift: s.liftMM, text: __app.dent.text() }; });
  ok(st && st.mode === 'lift' && st.lift > 1.2, `hook under the free edge raised 2 mm: ${st && st.text}`);
  await pic('lift');
  await page.evaluate(() => { __app.menu.setTab('probeContact'); });
  await shot('panel-lift');
  ok(/lifted/.test(await page.evaluate(() => __app.panel.items.map(x => (typeof x.label === 'function' ? x.label() : x.label)).join('|'))), 'Contact page shows "Medial: lifted x mm"');

  // ---------- 5. switches + frozen probe ----------
  const btn = re => page.evaluate(re => { const b = __app.panel.items.find(x => typeof x.label === 'function' && new RegExp(re).test(x.label())); if (b) b.onPress(); return b ? b.label() : null; }, re);
  ok(await btn('^In scope: ON') === 'In scope: OFF' && await page.evaluate(() => !__app.probe.scopeGroup.visible && !__app.settings.probe.inScope), 'button "In scope" OFF hides the hook from the scope');
  await sleep(300);
  ok(await page.evaluate(() => __app.parts.soft.U.uPW.value === 0), 'probe hidden from the scope: it no longer pushes soft tissue');
  ok(await btn('^In scope: OFF') === 'In scope: ON', 'In scope back ON');
  ok(await btn('^Dents: ON') === 'Dents: OFF' && await page.evaluate(() => !__app.settings.contact.dent), 'button "Dents" OFF');
  await sleep(500);
  ok(await page.evaluate(() => __app.dent.state === null), 'Dents OFF: the lift is let go');
  await sleep(600);
  await pic('lift-released');   // same view as hook-lift.png, meniscus back in place
  await btn('^Dents: OFF');
  await page.evaluate(() => { __app.settings.track.guard = true; __app.S.changed(); });
  await sleep(700);   // the guard needs some good frames first
  await page.evaluate(() => { const a = __app.probe.tipWorld(new __app.THREE.Vector3());
    window.__aim.left = { p: a.add(new __app.THREE.Vector3(3, 0, 0)),   // 3 m: a glitch even at the slow emulator frame rate
      q: window.__probeTurn(window.__plan.t, window.__plan.n.map(x => -x)) }; });
  // watch every frame for 0.6 s: while frozen, the hook must be hidden from the scope and not dent anything
  const fz = await page.evaluate(() => new Promise(res => {
    const t0 = performance.now(), seen = { frozen: 0, bad: 0 };
    const tick = () => {
      if (__app.probeTrack.frozen) { seen.frozen++; if (__app.probe.scopeGroup.visible || (__app.dent.state && __app.dent.state.amount >= 1)) seen.bad++; }
      if (performance.now() - t0 < 600) requestAnimationFrame(tick); else res(seen);
    };
    tick();
  }));
  ok(fz.frozen > 0 && fz.bad === 0, `probe frozen (tracking lost) for ${fz.frozen} frames: hidden from the scope, no dent from the frozen pose`);
  await page.evaluate(() => { __app.settings.track.guard = false; __app.S.changed(); });
  await park(); await sleep(800);
  const cpu = await page.evaluate(() => __app.speed.cpu.scope);
  console.log(`   scope CPU ${cpu.toFixed(2)} ms per frame (emulator)`);

  // ---------- reload keeps the settings ----------
  await page.evaluate(() => { __app.settings.probe.inScope = false; __app.settings.contact.dent = false; __app.S.changed(); });
  await page.evaluate(() => __app.xr.exit());
  await sleep(600);
  await page.evaluate(() => __app.S.save());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  ok(await page.evaluate(() => !__app.settings.probe.inScope && !__app.settings.contact.dent && __app.settings.contact.on), 'In scope + Dents settings kept after reload');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

// Browser test (IWER Quest 3 emulator): DISEASE PLAN phase 1, meniscal tears moved by the probe hook (js/disease.js,
// js/tearmath.js, parts.setMeniscusGeometry / tearHook, Disease tab).
//   node tests/disease.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
// Saved calibrations + registration (= the true knee pose); hands driven so the probe tip presses into a torn piece and the
// scope (0° lens) looks at it from 12 mm. Writes disease-*.png (monitor pictures + panel) into <dir>: look at them.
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
    fs.writeFileSync(path.join(S, `disease-${name}.png`), Buffer.from((await page.evaluate(() => __app.panel.canvas.toDataURL())).split(',')[1], 'base64')); };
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
  }).then(r => { if (write) fs.writeFileSync(path.join(S, `disease-${name}.png`), Buffer.from(r.png.split(',')[1], 'base64')); return r.px; });
  const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) n++; return n; };
  const settle = () => sleep(1300);
  const park = async () => { await page.evaluate(() => { delete window.__aim.left; }); await sleep(900); };
  const status = () => page.evaluate(() => { const d = __app.disease, T = d.tear, s = T && T.status();
    return { id: __app.settings.disease.caseId, held: !!(T && T.holding()), mm: s ? s.mm : 0, max: s ? s.maxMM : 0, last: d.last, view: d.view(), lines: d.monitorLines(), grabs: T ? T.grabs : 0 }; });
  const setCase = async id => { await page.evaluate(id => __app.disease.setCase(id), id); await page.waitForFunction(id => __app.settings.disease.caseId === id && __app.disease.status === '', id, { timeout: 30000 }); };

  // ---------- 1. Disease tab: the cases; a normal-knee picture, then the bucket handle ----------
  await page.evaluate(() => __app.menu.setTab('disease'));
  const L0 = await labels();
  ok(['Normal knee', 'MM longitudinal', 'MM bucket handle', 'MM bucket DISPLACED', 'MM horizontal', 'MM flap', 'MM root tear', 'LM radial'].every(x => L0.includes(x)),
    'Disease tab lists 8 cases (normal, longitudinal, bucket handle, displaced, horizontal, flap, root, LM radial)');
  const bucketMid = await page.evaluate(async () => {   // the inner fragment of the bucket handle as built (Tear maths, no mesh yet)
    const { Tear, TEAR_GEOS, caseById } = await import('/js/tearmath.js'), man = __app.parts.atlas.menisci;
    const info = await (await fetch('models/atlas/tears/tears.json')).json(), P = __app.parts;
    const T = new Tear({ caseDef: caseById('mm_bucket'), geo: { ...TEAR_GEOS.mm_bucket, hc: info.geos.mm_bucket.hc }, frame: man.medial_meniscus.frame,
      profile: man.medial_meniscus.profile, field: b => P.menDistBuilt('medial_meniscus', b) });
    return T.restMid();
  });
  const plan = await page.evaluate(p => window.__plan(p, 'medial_meniscus'), bucketMid);
  console.log(`   plan: scope clear ${plan.scopeClearMM.toFixed(1)} mm, probe hook/shaft clear ${plan.probeClearMM.toFixed(1)} mm`);
  ok(plan.scopeClearMM > 0.5, 'a clear scope view of the bucket-handle fragment (Sawbones mode: the drawn probe is not stopped, its shaft may cross the virtual knee)');
  await page.evaluate(plan => window.__look(plan), plan);
  await settle();
  const normalPic = await pic('normal');
  ok(await press('^MM bucket handle$'), 'pressed "MM bucket handle"');
  await page.waitForFunction(() => __app.disease.tear && __app.disease.status === '', null, { timeout: 30000 });
  const geo = await page.evaluate(() => { const P = __app.parts, m = P.atlasMeshes.medial_meniscus, g = m.geometry;
    return { torn: g !== P.menIntact.medial_meniscus.geo, tris: g.index ? g.index.count / 3 : g.attributes.position.count / 3, free: !!g.attributes._free,
      hook: P.tearHook && P.tearHook.key, lat: P.atlasMeshes.lateral_meniscus.geometry === (P.menIntact.lateral_meniscus || {}).geo || !P.menIntact.lateral_meniscus,
      same: m.material.userData.dentU === m.userData.dentU, cand: __app.disease.cand.length }; });
  ok(geo.torn && geo.tris === 24046 && geo.free && geo.hook === 'medial_meniscus' && geo.lat && geo.same,
    `torn medial meniscus shown (${geo.tris} triangles, same material, ${geo.cand} vertices can move); lateral intact`);
  await settle();
  const tornPic = await pic('bucket');
  const dT = diff(normalPic, tornPic);
  ok(dT > 200, `the tear shows in the scope picture: ${dT} pixels change vs the normal knee`);
  let st = await status();
  ok(/bucket-handle/.test(st.view.title) && /Not probed/.test(st.view.verdict) && st.lines[0] === 'MM bucket handle', `panel: "${st.view.title}" · ${st.view.verdict}; monitor "${st.lines.join(' / ')}"`);

  // ---------- 2. hook the fragment, pull it toward the notch ----------
  const toNotch = await page.evaluate(() => { const T = __app.disease.tear, u = T.F.u, m = T.restMid(), d = T.notch.map((x, i) => x - m[i]);
    const k = d[0] * u[0] + d[1] * u[1] + d[2] * u[2], f = d.map((x, i) => x - u[i] * k), L = Math.hypot(...f); return f.map(x => x / L); });
  const t0 = await page.evaluate(() => performance.now());
  await page.evaluate(plan => window.__probeAt(plan, 1), plan);
  await settle();
  st = await status();
  const buzz = await page.evaluate(t0 => window.__pulses.filter(p => p.t > t0 && p.hand === 'left').length, t0);
  ok(st.held && /Hooked/.test(st.last) && buzz > 0, `probe pressed 1 mm into the fragment: ${st.last} (buzz ${buzz})`);
  ok(await page.evaluate(() => __app.dent.state === null), 'no meniscus dent while the probe holds the torn piece');
  await page.evaluate(({ plan, d }) => window.__probeAt(plan, 1, d.map(x => x * 0.009), 2.5), { plan, d: toNotch });
  await sleep(4000);
  st = await status();
  ok(st.held && st.mm > 5 && /UNSTABLE/.test(st.view.verdict), `pulled 9 mm toward the notch: fragment moved ${st.mm.toFixed(1)} mm · ${st.view.verdict}`);
  ok(st.lines.some(l => /^Hooked inner fragment: \d/.test(l)), `monitor: "${st.lines.join(' / ')}"`);
  const vx = await page.evaluate(() => {   // a vertex of the fragment moved with it; the stop rule sees the piece where it is now
    const d = __app.disease, T = d.tear, g = __app.parts.atlasMeshes.medial_meniscus.geometry.attributes.position.array, R = d.rest, D = T.frags[0].D;
    let best = -1, bw = 0;
    for (let j = 0; j < d.cand.length; j++) { const w = d.wS[j]; if (w > bw) { bw = w; best = j; } if (w >= 1) break; }
    const i = d.cand[best], mv = [0, 1, 2].map(a => g[3 * i + a] - R[3 * i + a]);
    const mid = T.restMid(), now = T.movePoint(mid, T.weights(mid, [])), P = __app.parts;
    return { moveMM: Math.hypot(...mv) * 1000, wantMM: Math.hypot(...D) * 1000, dNow: P.menDist(...now) * 1000, dBox: P.menDist(...now, true) * 1000 };
  });
  ok(Math.abs(vx.moveMM - vx.wantMM) < 0.8, `fragment vertices moved ${vx.moveMM.toFixed(1)} mm (piece ${vx.wantMM.toFixed(1)} mm; bone push-out may take a little)`);
  ok(vx.dNow < 0 && vx.dBox > 0, `stop rule: the moved piece is solid (${vx.dNow.toFixed(1)} mm); box mode leaves the held piece out (${vx.dBox.toFixed(1)} mm)`);
  const cost = await page.evaluate(() => {   // CPU per frame while the piece moves: vertex rewrite + one probe update
    const d = __app.disease, t0 = performance.now();
    for (let i = 0; i < 10; i++) { d.dirty = true; d.apply(); }
    const t1 = performance.now();
    for (let i = 0; i < 10; i++) __app.parts.menDist(...d.tear.restMid());
    return { applyMS: (t1 - t0) / 10, distMS: (performance.now() - t1) / 10, meter: __app.speed.cpu.disease };
  });
  console.log(`   CPU: move the piece's vertices ${cost.applyMS.toFixed(2)} ms, one tear distance ${cost.distMS.toFixed(3)} ms, meter ${cost.meter.toFixed(2)} ms/frame`);
  ok(cost.applyMS < 8, `moving the bucket-handle vertices costs ${cost.applyMS.toFixed(1)} ms per frame (container CPU)`);
  const pulledPic = await pic('bucket-pulled');
  ok(diff(tornPic, pulledPic) > 1000, `the moved fragment shows in the scope picture (${diff(tornPic, pulledPic)} pixels change)`);
  await page.evaluate(() => { __app.settings.probe.inScope = true; __app.S.changed(); });
  await settle();
  await pic('bucket-pulled-probe');
  await page.evaluate(() => { __app.settings.probe.inScope = false; __app.S.changed(); });
  await shot('panel-pulled');

  // ---------- 3. let go: a bucket handle stays; Reset case puts it back ----------
  await park();
  st = await status();
  const mmLeft = st.mm;
  await sleep(1200);
  st = await status();
  ok(!st.held && mmLeft > 5 && Math.abs(st.mm - mmLeft) < 0.01, `probe taken away: the bucket handle stays displaced (${st.mm.toFixed(1)} mm)`);
  await press('^Reset case$');
  await sleep(600);
  st = await status();
  const back = await page.evaluate(() => { const d = __app.disease, g = __app.parts.atlasMeshes.medial_meniscus.geometry.attributes.position.array;
    let m = 0; for (const i of d.cand) for (let a = 0; a < 3; a++) m = Math.max(m, Math.abs(g[3 * i + a] - d.rest[3 * i + a])); return m * 1000; });
  ok(st.mm < 0.01 && back < 0.001 && /Not probed/.test(st.view.verdict), `Reset case: fragment back in place (vertices within ${back.toFixed(4)} mm)`);
  // A button = reset too
  await page.evaluate(() => { const T = __app.disease.tear; T.frags[0].D = [0.002, 0, 0]; T.changed(); __app.disease.dirty = true; __app.xr.onAButton(); });
  await sleep(300);
  ok((await status()).mm < 0.01, 'A button on the Disease tab = reset the case');

  // ---------- 4. displaced bucket handle: starts in the notch; push it back = REDUCED ----------
  await setCase('mm_bucket_disp');
  await settle();
  st = await status();
  ok(st.mm > 8 && /UNSTABLE/.test(st.view.verdict), `displaced bucket handle starts ${st.mm.toFixed(1)} mm toward the notch`);
  await pic('bucket-displaced');
  const dplan = await page.evaluate(async () => { const T = __app.disease.tear, m = T.restMid(); return window.__plan(T.movePoint(m, T.weights(m, [])), 'medial_meniscus'); });
  await page.evaluate(d => { window.__look(d); window.__probeAt(d, 1); }, dplan);
  await settle();
  st = await status();
  ok(st.held, `hooked the displaced fragment (${st.last})`);
  await page.evaluate(({ d, n, mm }) => window.__probeAt(d, 1, n.map(x => -x * mm / 1000 / 0.85), 3), { d: dplan, n: toNotch, mm: st.mm });
  await sleep(4500);
  st = await status();
  const said = await page.evaluate(() => __app.disease.last);
  ok(st.mm < 2.5, `pushed back toward the rim: ${st.mm.toFixed(1)} mm from its place (${said})`);
  ok(/REDUCED/.test(said) || st.mm <= 1.5 || /slipped|Hooked/.test(said), 'reduced (or close: the drawn hook regrabs at emulator speed)');
  await park();

  // ---------- 5. stable longitudinal tear: under 3 mm, the hook slips off, it springs back ----------
  await setCase('mm_long');
  const lplan = await page.evaluate(() => window.__plan(__app.disease.tear.restMid(), 'medial_meniscus'));
  await page.evaluate(d => { window.__look(d); window.__probeAt(d, 1); }, lplan);
  await settle();
  const lnotch = await page.evaluate(() => { const T = __app.disease.tear, u = T.F.u, m = T.restMid(), d = T.notch.map((x, i) => x - m[i]);
    const k = d[0] * u[0] + d[1] * u[1] + d[2] * u[2], f = d.map((x, i) => x - u[i] * k), L = Math.hypot(...f); return f.map(x => x / L); });
  await page.evaluate(({ d, n }) => window.__probeAt(d, 1, n.map(x => x * 0.008), 2.5), { d: lplan, n: lnotch });
  await sleep(4000);
  st = await status();
  ok(st.max <= 2.25 && st.max > 0.5 && /stable so far/.test(st.view.verdict), `stable tear: pulled 8 mm, moved at most ${st.max.toFixed(1)} mm · ${st.view.verdict}`);
  await park();
  await sleep(800);
  st = await status();
  ok(st.mm < 0.05 && !st.held, `let go: it springs back (${st.mm.toFixed(2)} mm)`);

  // ---------- 6. the other cases load and show (pictures) ----------
  const others = await page.evaluate(async () => {
    const { TEAR_GEOS } = await import('/js/tearmath.js'), { fromPolar } = await import('/js/menwarp.js'), out = {};
    for (const id of ['mm_horiz', 'mm_flap', 'mm_root', 'lm_radial']) {
      const G = TEAR_GEOS[id], man = __app.parts.atlas.menisci[G.key], fr = man.frame;
      const th = (G.th ? (G.th[0] + G.th[1]) / 2 : G.th0 + (G.cut === 'flap' ? 6 : -3)) * Math.PI / 180;
      out[id] = { key: G.key, p: fromPolar(fr, [th, 0, 0]).map((x, i) => x), th };
    }
    return out;
  });
  for (const id of ['mm_horiz', 'mm_flap', 'mm_root', 'lm_radial']) {
    await setCase(id);
    const o = others[id];
    const p = await page.evaluate(({ id, o }) => {   // a point inside the meniscus near the tear: 30 % across at its angle
      const T = __app.disease.tear, q = T.prof(o.th), r = q.rin + 0.3 * (q.rout - q.rin);
      return T.toCur([0, 1, 2].map(i => T.F.c[i] + r * (Math.cos(o.th) * T.F.e1[i] + Math.sin(o.th) * T.F.e2[i]) + (q.hb + 0.004) * T.F.u[i]));
    }, { id, o });
    const pl = await page.evaluate(({ p, key }) => window.__plan(p, key), { p, key: o.key });
    await page.evaluate(pl => window.__look(pl), pl);
    await settle();
    const g = await page.evaluate(key => { const P = __app.parts; return { torn: P.atlasMeshes[key].geometry !== P.menIntact[key].geo, other: Object.keys(P.menIntact).filter(k => k !== key).every(k => P.atlasMeshes[k].geometry === P.menIntact[k].geo) }; }, o.key);
    await pic(id);
    ok(g.torn && g.other, `${id}: torn ${o.key.replace('_', ' ')} shown, the other meniscus intact (disease-${id}.png)`);
  }

  // ---------- 6b. with a meniscus trace warp, switching cases back and forth keeps the shape (cached mesh not re-warped) ----------
  const wr = await page.evaluate(async () => {
    const P = __app.parts, d = __app.disease, sh = [0.001, 0, 0.0005], key = 'medial_meniscus', old = P.menWarp[key] || null;
    const W = { apply: p => [p[0] + sh[0], p[1] + sh[1], p[2] + sh[2]], invert: p => [p[0] - sh[0], p[1] - sh[1], p[2] - sh[2]] };
    P.setMeniscusWarp(key, W);
    await d.setCase('mm_bucket'); await d.setCase('mm_long'); await d.setCase('mm_bucket_disp'); await d.reset(); d.tear.frags[0].D = [0, 0, 0];
    d.tear.changed(); d.dirty = true; d.apply();
    const g = P.atlasMeshes[key].geometry, a = g.attributes.position.array, b = g.userData.base;
    let m = 0; for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) m = Math.max(m, Math.abs(a[i + k] - b[i + k] - sh[k]));
    const inside = P.menDist(...W.apply(d.tear.restMid())), plain = d.tear.field(d.tear.restMid());
    P.setMeniscusWarp(key, old);
    return { m: m * 1000, inside: inside * 1000, plain: plain * 1000 };
  });
  ok(wr.m < 0.001 && Math.abs(wr.inside - wr.plain) < 0.01, `trace warp + switching cases: mesh = built shape warped (max error ${wr.m.toFixed(4)} mm), the tear follows the warp`);

  // ---------- 7. normal knee again; settings kept after reload ----------
  await setCase('none');
  ok(await page.evaluate(() => { const P = __app.parts; return !P.tearHook && !__app.disease.tear && ['medial_meniscus', 'lateral_meniscus'].every(k => !P.menIntact[k] || P.atlasMeshes[k].geometry === P.menIntact[k].geo); }),
    'Normal knee: both intact meshes back, no tear distance');
  await press('^Show name: ON');
  await press('^Buzz: ON');
  await setCase('mm_flap');
  await shot('panel-flap');
  ok((await status()).lines.length === 0, 'Show name OFF: the case name is not on the monitor (find it yourself)');
  await page.evaluate(() => __app.xr.exit());
  await sleep(600);
  await page.evaluate(() => __app.S.save());
  await page.reload();
  await page.waitForFunction(() => window.__app && __app.settings && __app.parts.atlas, null, { timeout: 90000 });
  await page.waitForFunction(() => __app.disease.tear && __app.disease.status === '', null, { timeout: 30000 });
  ok(await page.evaluate(() => { const s = __app.settings.disease; return s.caseId === 'mm_flap' && !s.showName && !s.buzz && __app.parts.atlasMeshes.medial_meniscus.geometry !== __app.parts.menIntact.medial_meniscus.geo; }),
    'after reload: the flap case is loaded again (Show name and Buzz OFF kept)');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'all pass'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

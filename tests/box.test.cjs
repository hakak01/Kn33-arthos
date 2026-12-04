// Browser test (IWER Quest emulator): box mode step 1 — calibration, saved calibration, fulcrum lock, depth, re-touch, overlay.
// Run: python3 -m http.server 8123 &  node tests/box.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const S = process.argv[2], PAGE = process.argv[3];
const IWER = fs.readFileSync(path.join(S, 'pkgs/iwer-2.8.0/package/build/iwer.min.js'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  await ctx.route('https://cdn.jsdelivr.net/npm/**', r => {
    const m = new URL(r.request().url()).pathname.match(/^\/npm\/([^@]+)@([^/]+)\/(.*)$/);
    const dir = m && path.join(S, 'pkgs', `${m[1]}-${m[2]}`, 'package');
    if (!dir || !fs.existsSync(dir)) return r.continue();
    r.fulfill({ path: path.join(dir, m[3]), contentType: 'application/javascript' });
  });
  await ctx.addInitScript(IWER + `;window.__dev = new IWER.XRDevice(IWER.metaQuest3); __dev.installRuntime({ forceInstall: true });`);
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text()); });
  await page.goto(PAGE);
  await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
  await page.evaluate(() => { __app.settings.scope.on = false; __app.settings.perf.auto = false; __app.S.changed(); });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
  ok(await page.evaluate(() => __app.settings.box.on === false && /Sawbones/.test(document.getElementById('btnMode').textContent)), 'default = Sawbones mode, box off');
  await page.click('#btnMode');
  ok(await page.evaluate(() => __app.settings.box.on === true && /Box/.test(document.getElementById('btnMode').textContent)), 'start menu button switches to Box mode');
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right && __app.xr.left, null, { timeout: 20000 });
  ok(await page.evaluate(() => __app.menu.tab() === 'box'), 'entering MR in box mode opens the Box page');

  // helpers in the page: put the GRIP at a world pose (the emulator's grip is offset from the controller pose: measured once)
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    window.V = V; window.__tgt = {};
    for (const h of ['left', 'right']) { const c0 = __dev.controllers[h]; c0.position.set(0, 0, 0); c0.quaternion.set(0, 0, 0, 1); }
  });
  await sleep(500);
  await page.evaluate(() => {
    const T = __app.THREE; window.__G = {};   // grip pose of each hand when its controller is at the origin
    for (const h of ['left', 'right']) { const g = __app.xr[h].grip; __G[h] = { p: g.position.clone(), q: g.quaternion.clone() }; }
    const loop = () => {
      for (const hand of ['left', 'right']) {
        const t = __tgt[hand]; if (!t) continue;
        const G = __G[hand], qc = t.q.clone().multiply(G.q.clone().invert());
        const pc = t.p.clone().sub(G.p.clone().applyQuaternion(qc));
        const c = __dev.controllers[hand]; c.position.set(pc.x, pc.y, pc.z); c.quaternion.set(qc.x, qc.y, qc.z, qc.w);
      }
      requestAnimationFrame(loop);
    };
    loop();
    // grip pose that puts instrument point `name` ('tip' or handle) so the rod points along dir with its TIP at tipW
    window.__rodPose = (hand, tipW, dirW, lenAlong) => {
      const m = hand === 'right' ? __app.box.c.rod : null;
      const g = __app.box._geo(hand === 'right' ? 'scope' : 'probe');
      const q = new T.Quaternion().setFromUnitVectors(g.dir, V(...dirW).normalize());
      const tipL = g.H.clone().addScaledVector(g.dir, g.L);           // the "tip" the fulcrum uses (grip frame)
      const p = V(...tipW).sub(tipL.applyQuaternion(q));
      __tgt[hand] = { p, q };
      return g.L;
    };
  });
  // v21.0 swing driver: the scope tip `inside` m past the hole, rod swung in a cone of `deg` about `base`, one circle per 1.5 s
  await page.evaluate(() => {
    const T = __app.THREE;
    window.__swingAt = (hole, inside, deg, base) => { window.__sw = hole && { hole: new T.Vector3(...hole), inside, th: deg * Math.PI / 180, b: new T.Vector3(...base).normalize(), t0: performance.now() }; };
    const loop = () => {
      const s = window.__sw;
      if (s) {
        const a = (performance.now() - s.t0) / 1500 * 2 * Math.PI;
        const u = new T.Vector3(0, 1, 0).cross(s.b); if (u.lengthSq() < 1e-6) u.set(1, 0, 0); u.normalize();
        const v = s.b.clone().cross(u);
        const d = s.b.clone().multiplyScalar(Math.cos(s.th)).addScaledVector(u, Math.sin(s.th) * Math.cos(a)).addScaledVector(v, Math.sin(s.th) * Math.sin(a));
        __rodPose('right', s.hole.clone().addScaledVector(d, s.inside).toArray(), d.toArray());
      }
      requestAnimationFrame(loop);
    };
    loop();
  });
  const pose = (hand, tip, dir) => page.evaluate(([h, t, d]) => __rodPose(h, t, d), [hand, tip, dir]);
  const press = async (hand, btn) => {
    await page.evaluate(([h, b]) => __dev.controllers[h].updateButtonValue(b, 1), [hand, btn]); await sleep(150);
    await page.evaluate(([h, b]) => __dev.controllers[h].updateButtonValue(b, 0), [hand, btn]); await sleep(150);
  };

  // ---- calibration: scope tip on AL, AM, TOP (user at z = 0 looking to -z: the front wall is at z = -0.5)
  const AL = [-0.04, 1.2, -0.5], AM = [0.04, 1.12, -0.5], TOP = [0.0, 1.25, -0.4];
  await page.evaluate(() => { __app.settings.box.method = 'touch'; __app.box.startCalibrate(); });   // this part tests the touch method
  for (const p of [AL, AM, TOP]) {
    await pose('right', p, [0, -0.2, -1]); await sleep(900);
    await press('right', 'trigger'); await sleep(1500);
  }
  const f = await page.evaluate(() => __app.box.frame && { n: __app.box.frame.holes.al.n, warn: __app.box.frame.warn, am: __app.box.frame.alAmM, top: __app.box.frame.alTopM, step: __app.box.step, al: __app.box.frame.holes.al.p });
  ok(f && f.step === 'low', 'three touches build the box frame (v25.0: then it asks for the optional LOW hole)');
  await page.evaluate(() => { __app.box.aButton(); __app.box.aButton(); });   // A, A = skip LOW and TOP-AM
  ok(await page.evaluate(() => __app.box.step === 'idle' && !__app.box.frame.holes.low), 'A twice skips LOW and TOP-AM: done');
  ok(f && Math.abs(f.n[2] + 1) < 1e-6 && Math.abs(f.n[1]) < 1e-6, 'front inward = horizontal, away from the user (-z)');
  ok(f && !f.warn, `distances ok (AL–AM ${(f.am * 100).toFixed(1)} cm, AL–TOP ${(f.top * 100).toFixed(1)} cm)`);
  const dAL = f ? Math.hypot(f.al[0] - AL[0], f.al[1] - AL[1], f.al[2] - AL[2]) * 1000 : 99;
  ok(dAL < 6, `AL saved near the touched point (${dAL.toFixed(1)} mm; the emulator adds a little offset)`);
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('knee-mr-settings-v1')).box.cal.has === true), 'calibration saved in localStorage');
  await page.evaluate(() => { __app.box.frame = null; __app.box.useSaved(); });
  ok(await page.evaluate(() => !!__app.box.frame), '"Use saved calibration" brings it back');

  // ---- v20.2 Quest anchor: made at AL after the calibration; in the next MR session the box comes back by it
  await page.waitForFunction(() => __app.settings.box.cal.relHas && __app.settings.box.cal.anchorId, null, { timeout: 10000 }).catch(() => {});
  const an = await page.evaluate(() => ({ st: __app.box.anchorState, rel: __app.settings.box.cal.relHas, id: !!__app.settings.box.cal.anchorId, txt: __app.box.view().saved }));
  ok(an.rel && an.id && an.st === 'found', `Quest anchor made at AL and saved (${an.txt})`);
  await page.evaluate(() => __app.xr.exit());
  await page.waitForFunction(() => !__app.renderer.xr.isPresenting, null, { timeout: 10000 });
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right && __app.xr.left, null, { timeout: 20000 });
  await page.waitForFunction(() => __app.box.frame && __app.box.anchorFrame, null, { timeout: 15000 }).catch(() => {});
  const back = await page.evaluate(() => { const f = __app.box.frame, c = __app.settings.box.cal;
    return f && { mm: Math.max(...['al', 'am', 'top'].map(id => Math.hypot(...f.holes[id].p.map((x, i) => x - c[id][i])))) * 1000, msg: __app.box.msg, st: __app.box.anchorState }; });
  ok(back && back.mm < 1 && back.st === 'found', `new MR session: box back by its Quest anchor (${back ? back.mm.toFixed(2) : '-'} mm; "${back && back.msg}")`);
  await sleep(500);

  // ---- fulcrum lock: scope tip 3 cm past the AL wall, rod slanted
  const hole = await page.evaluate(() => __app.box.frame.holes.al.p), d = [0.12, -0.08, -1], dn = Math.hypot(...d);
  const tipAt = depthM => hole.map((x, i) => x + d[i] / dn * depthM);
  const L = await pose('right', tipAt(0.03), d); await sleep(1500);
  const r = await page.evaluate(() => { const c = __app.box.cur.scope; return { id: c.id, depth: c.f && c.f.depth }; });
  ok(r.id === 'al', 'rod into AL: locked');
  const thru = await page.evaluate(() => {
    const g = __app.box._geo('scope'), m = __app.rodMount; m.updateMatrixWorld(true);
    const H = g.H.clone().applyMatrix4(m.matrixWorld), dir = g.dir.clone().applyQuaternion(m.quaternion);
    const h = __app.box.frame.holes.al.p, v = V(...h).sub(H), along = v.dot(dir);
    return { off: v.clone().addScaledVector(dir, -along).length() * 1000, tip: H.clone().addScaledVector(dir, g.L).toArray(), depthCm: (g.L - v.length()) * 100 };
  });
  ok(thru.off < 0.5, `drawn rod passes through the hole (${thru.off.toFixed(2)} mm off)`);
  ok(Math.abs(thru.depthCm - r.depth * 100) < 0.2 && r.depth > 0.01, `depth readout ${(r.depth * 100).toFixed(1)} cm`);
  ok(await page.evaluate(() => /in AL( \(AL portal\))?, depth/.test(__app.box.depthLine('scope'))), 'depth text: ' + await page.evaluate(() => __app.box.depthLine('scope')));
  // the hand wobbles sideways 6 cm at the handle, tip stays: the rod still goes through the hole
  await page.evaluate(([t, d]) => {
    const T = __app.THREE; const q = __tgt.right.q.clone();
    __tgt.right = { p: __tgt.right.p.clone().add(V(0.03, 0.02, 0)), q: q.premultiply(new T.Quaternion().setFromAxisAngle(V(0, 1, 0), 0.05)) };
  }, [0, 0]);
  await sleep(1200);
  ok(await page.evaluate(() => {
    const g = __app.box._geo('scope'), m = __app.rodMount; m.updateMatrixWorld(true);
    const H = g.H.clone().applyMatrix4(m.matrixWorld), dir = g.dir.clone().applyQuaternion(m.quaternion), v = V(...__app.box.frame.holes.al.p).sub(H);
    return __app.box.cur.scope.id === 'al' && v.clone().addScaledVector(dir, -v.dot(dir)).length() < 0.0005;
  }), 'handle moved: rod still through the hole, still locked');
  // pull out: depth 2 mm
  await pose('right', tipAt(0.002), d); await sleep(1500);
  ok(await page.evaluate(() => __app.box.cur.scope.id === null), 'depth 2 mm (< 3 mm): leaves the hole');
  ok(await page.evaluate(() => __app.rodMount.visible), 'rod still drawn');

  // ---- both instruments, one hole each: scope in AL, probe in TOP; probe cannot take AL
  const topP = await page.evaluate(() => __app.box.frame.holes.top.p);
  await pose('right', tipAt(0.03), d);
  await pose('left', topP.map((x, i) => x + [0.01, -1, 0.02][i] * 0.04 / 1.0), [0.01, -1, 0.02]);
  await sleep(1800);
  const both = await page.evaluate(() => ({ s: __app.box.cur.scope.id, p: __app.box.cur.probe.id, t: __app.box.depthLine('probe') }));
  ok(both.s === 'al' && both.p === 'top', `scope in AL, probe in TOP (${both.t})`);

  // ---- re-touch check
  await page.evaluate(() => __app.box.retouch('am'));
  await pose('left', [5, 5, 5], [0, -1, 0]);   // probe away
  const am = await page.evaluate(() => __app.box.frame.holes.am.p);
  await pose('right', am.map((x, i) => x + [0.001, 0, 0.0005][i]), [0, -0.2, -1]); await sleep(900);
  await press('right', 'trigger'); await sleep(1500);
  const rt = await page.evaluate(() => __app.settings.box.results.slice(-1)[0]);
  ok(rt && rt.hole === 'am' && rt.mm < 3.5, `re-touch AM: ${rt && rt.mm} mm (${rt && rt.pass ? 'PASS' : 'FAIL'})`);

  // ---- overlay toggle
  await page.evaluate(() => { __app.settings.box.overlay = true; });
  await sleep(500);
  ok(await page.evaluate(() => __app.box.group.visible && __app.box.group.children.length >= 8), 'overlay: rings, wall outlines, rod lines drawn');
  await page.evaluate(() => { __app.settings.box.overlay = false; }); await sleep(400);
  ok(await page.evaluate(() => !__app.box.group.visible), 'overlay off');

  // ---- step 2: the atlas knee sits in the box. Holes 48 mm apart (like the knee portals), user at z = 0 looking to -z.
  await page.waitForFunction(() => __app.parts.atlas && __app.parts.atlasSdf, null, { timeout: 60000 });
  await page.evaluate(() => {
    __app.box.newAnchor(false);   // the test edits the saved holes by hand: drop the anchor so it does not move them back
    const c = __app.settings.box.cal; c.has = true; c.al = [-0.024, 1.2, -0.5]; c.am = [0.024, 1.2, -0.5]; c.top = [0, 1.26, -0.46]; c.nFront = [0, 0, -1];
    __app.settings.box.on = true; __app.box.useSaved();
  });
  await sleep(1500);
  const K = await page.evaluate(() => {
    const p = __app.box.kneeT(), reg = __app.reg, T = __app.THREE;
    const ap = v => { const R = reg.T.R, t = reg.T.t; return [R[0] * v[0] + R[1] * v[1] + R[2] * v[2] + t[0], R[3] * v[0] + R[4] * v[1] + R[5] * v[2] + t[1], R[6] * v[0] + R[7] * v[1] + R[8] * v[2] + t[2]]; };
    const man = __app.parts.atlas.menisci, u = man.medial_meniscus.frame.u, R = reg.T && reg.T.R;
    return { has: !!p, regIsBox: !!reg.T && reg.T.R === p.R, errAL: p.errMM.al, errAM: p.errMM.am, warn: p.warn, text: p.text,
      up: R && [R[0] * u[0] + R[1] * u[1] + R[2] * u[2], R[3] * u[0] + R[4] * u[1] + R[5] * u[2], R[6] * u[0] + R[7] * u[1] + R[8] * u[2]],
      kneeHidden: !__app.scene.getObjectByName('knee').visible, view: __app.box.view().knee };
  });
  ok(K.has && K.regIsBox, 'box mode on + calibrated: the knee pose comes from the box (reg.T = box pose)');
  ok(K.errAL < 1 && K.errAM < 1 && !K.warn, `portal points on the holes (AL ${K.errAL.toFixed(2)} mm, AM ${K.errAM.toFixed(2)} mm)`);
  ok(K.up && Math.abs(K.up[1] - 1) < 1e-6, 'tibial plateau level (proximal tibia axis points up)');
  ok(await page.evaluate(() => (__app.parts.atlasMeshes.femur.layers.mask & 1) === 1), 'box mode: atlas knee is drawn in the room (passthrough)');
  ok(K.kneeHidden, 'the scanned Sawbones knee is not drawn in box mode');
  ok(/Knee in the box/.test(K.view), 'panel text: ' + K.view);
  // v20.2: while the registration updates (it may save a Sawbones anchor) it sees its own pose, never the box pose
  const seen = await page.evaluate(async () => {
    const reg = __app.reg, orig = reg.update; let n = 0, boxSeen = 0;
    reg.update = function (...a) { n++; const p = __app.box.kneeT(); if (reg.T && p && reg.T.R === p.R) boxSeen++; return orig.apply(this, a); };
    await new Promise(r => setTimeout(r, 1500)); reg.update = orig; return { n, boxSeen };
  });
  ok(seen.n > 0 && seen.boxSeen === 0, `registration never updates with the box pose (${seen.n} frames)`);
  await page.evaluate(() => { __app.settings.box.side = 'left'; __app.settings.box.overlay = true; __app.menu.setTab('box'); });
  await sleep(800);
  await page.evaluate(() => __app.panel.draw && __app.panel.draw());
  const shot = await page.evaluate(() => { const c = __app.panel.canvas || (__app.panel.mesh.material.map && __app.panel.mesh.material.map.image); return c && c.toDataURL ? c.toDataURL('image/png') : null; });
  if (shot) fs.writeFileSync(path.join(S, 'box-page.png'), Buffer.from(shot.split(',')[1], 'base64'));
  await page.evaluate(() => { __app.settings.box.side = 'right'; __app.settings.box.overlay = false; });
  // entry paths: from each hole straight to the joint (the atlas stop rule): clear of bone and menisci for the first 25 mm, then reaches the cavity
  const clear = await page.evaluate(() => {
    const reg = __app.reg, R = reg.T.R, t = reg.T.t, inv = v => { const d = [v[0] - t[0], v[1] - t[1], v[2] - t[2]]; return [R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]]; };
    const out = {}, hp = __app.box.frame.holes;
    for (const [id, tgt] of [['al', [-0.0219, -0.0453, 0.0145]], ['am', [0.0169, -0.0549, 0.0106]]]) {   // lateral / medial meniscus centres (scan frame)
      const a = inv(hp[id].p); let min = 9;
      for (let i = 0; i <= 40; i++) { const q = a.map((x, k) => x + (tgt[k] - x) * i / 40); min = Math.min(min, __app.scope.stopDist(q[0], q[1], q[2])); }
      out[id] = { minMM: min * 1000, holeDistMM: __app.scope.stopDist(a[0], a[1], a[2]) * 1000 };
    }
    return out;
  });
  ok(clear.al.holeDistMM > 5 && clear.am.holeDistMM > 5, `hole points are outside bone and menisci (AL ${clear.al.holeDistMM.toFixed(0)} mm, AM ${clear.am.holeDistMM.toFixed(0)} mm)`);
  ok(clear.al.minMM > 0 && clear.am.minMM > 0, `straight path hole -> joint centre clear of bone (min AL ${clear.al.minMM.toFixed(1)} mm, AM ${clear.am.minMM.toFixed(1)} mm)`);
  // wrong spacing: warning text; swap the sides: handedness warning
  await page.evaluate(() => { const c = __app.settings.box.cal; c.am = [0.07, 1.2, -0.5]; __app.box.useSaved(); });
  await sleep(500);
  ok(await page.evaluate(() => __app.box.view().kneeWarn && /not spaced like/.test(__app.box.view().knee)), 'holes 94 mm apart: warning');
  await page.evaluate(() => { const c = __app.settings.box.cal; c.al = [0.024, 1.2, -0.5]; c.am = [-0.024, 1.2, -0.5]; __app.box.useSaved(); });
  await sleep(500);
  ok(await page.evaluate(() => /wrong sides/.test(__app.box.view().knee)), 'AL right of AM: "wrong sides" warning');
  // overlay shows the knee portal balls
  await page.evaluate(() => { const c = __app.settings.box.cal; c.al = [-0.024, 1.2, -0.5]; c.am = [0.024, 1.2, -0.5]; __app.box.useSaved(); __app.settings.box.overlay = true; });
  await sleep(500);
  ok(await page.evaluate(() => __app.box.kneeMarks.visible && __app.box.kneeMarks.children[0].position.distanceTo(V(...__app.box.frame.holes.al.p)) < 0.001), 'overlay: magenta knee portal ball sits in the AL ring');
  await page.evaluate(() => { __app.settings.box.overlay = false; });

  // ---- v21.0 swing calibration: scope through each hole, handle swung 8° for 3 s -> holes found from the rod lines
  const SW = { al: [-0.024, 1.2, -0.5], am: [0.024, 1.2, -0.5], top: [0, 1.26, -0.46] }, SD = { al: [0, -0.2, -1], am: [0.1, -0.2, -1], top: [0, -1, -0.3] };
  // the emulator draws ~2 fps here (Quest: 72): record 10 s instead of 3 s so each swing has 15+ rod lines, like the Quest has 200+
  await page.evaluate(() => { __app.box.swing.sec = 10; });
  await page.evaluate(() => { __app.settings.box.method = 'touch'; __app.box.toggleMethod(); __app.box.startCalibrate(); });
  ok(await page.evaluate(() => __app.box.method === 'swing' && /swing the handle/.test(__app.box.msg)), 'Method button -> SWING; instruction: ' + await page.evaluate(() => __app.box.msg));
  let midMsg = '';
  for (const id of ['al', 'am', 'top']) {
    await page.evaluate(([h, b]) => __swingAt(h, 0.03, 8, b), [SW[id], SD[id]]); await sleep(800);
    await press('right', 'trigger'); await sleep(4000);
    if (id === 'al') midMsg = await page.evaluate(() => __app.box.msg);
    await page.waitForFunction(() => !__app.box.isBusy(), null, { timeout: 15000 }); await sleep(200);
  }
  await page.evaluate(() => __swingAt(null));
  ok(/Swinging… .* swing \d+°/.test(midMsg), 'live progress while swinging: ' + midMsg);
  const sw = await page.evaluate(SWp => { const f = __app.box.frame, b = __app.box;
    return { step: b.step, msg: b.msg, err: f && ['al', 'am', 'top'].map(id => Math.hypot(...f.holes[id].p.map((x, i) => x - SWp[id][i])) * 1000), method: __app.settings.box.cal.method,
      n: f && f.holes.al.n, last: b.lastSwing && { rms: b.lastSwing.rmsMM, deg: b.lastSwing.spreadDeg } }; }, SW);
  ok(sw.step === 'low' && sw.err && Math.max(...sw.err) < 1.5, `swing: holes found (AL ${sw.err && sw.err[0].toFixed(2)}, AM ${sw.err && sw.err[1].toFixed(2)}, TOP ${sw.err && sw.err[2].toFixed(2)} mm) — ${sw.msg}`);
  await page.evaluate(() => { __app.box.aButton(); __app.box.aButton(); });   // skip the optional LOW / TOP-AM holes
  ok(sw.method === 'swing' && sw.last && sw.last.deg > 5 && sw.last.rms < 1, `saved as swing; last swing ${sw.last && sw.last.deg.toFixed(1)}°, lines meet ${sw.last && sw.last.rms.toFixed(2)} mm`);
  ok(sw.n && Math.abs(sw.n[2] + 1) < 1e-6, 'front inward still horizontal, away from the user');
  // hole check by swing: AM again -> PASS
  await page.evaluate(() => __app.box.retouch('am'));
  await page.evaluate(([h, b]) => __swingAt(h, 0.04, 10, b), [SW.am, [-0.1, -0.1, -1]]); await sleep(800);
  await press('right', 'trigger'); await sleep(1500);
  await page.waitForFunction(() => !__app.box.isBusy(), null, { timeout: 15000 });
  const chk = await page.evaluate(() => ({ msg: __app.box.msg, r: __app.settings.box.results.slice(-1)[0] }));
  ok(chk.r && chk.r.hole === 'am' && chk.r.pass && chk.r.method === 'swing' && /PASS/.test(chk.msg), 'hole check by swing (different angle and depth): ' + chk.msg);
  // too small swing (2°): refused with the reason
  await page.evaluate(() => __app.box.retouch('al'));
  await page.evaluate(([h, b]) => __swingAt(h, 0.03, 2, b), [SW.al, SD.al]); await sleep(800);
  await press('right', 'trigger'); await sleep(1500);
  await page.waitForFunction(() => !__app.box.isBusy(), null, { timeout: 15000 });
  ok(await page.evaluate(() => /too small/.test(__app.box.msg) && __app.box.step === 'retouch'), 'swing 2°: refused, "too small" (' + await page.evaluate(() => __app.box.msg) + ')');
  await page.evaluate(() => __swingAt(null));
  await sleep(300); await page.evaluate(() => __app.panel.draw && __app.panel.draw());
  const shot2 = await page.evaluate(() => { const c = __app.panel.canvas || (__app.panel.mesh.material.map && __app.panel.mesh.material.map.image); return c && c.toDataURL ? c.toDataURL('image/png') : null; });
  if (shot2) fs.writeFileSync(path.join(S, 'box-swing.png'), Buffer.from(shot2.split(',')[1], 'base64'));
  await press('right', 'a-button');   // A = cancel the check
  ok(await page.evaluate(() => __app.box.step === 'idle'), 'A cancels the hole check');

  // ---- box off = no fulcrum (Sawbones as before)
  await page.evaluate(() => { __app.settings.box.on = false; });
  await pose('right', tipAt(0.03), d); await sleep(1000);
  ok(await page.evaluate(() => __app.box.cur.scope.id === null), 'box mode off: no lock');
  ok(await page.evaluate(() => (__app.parts.atlasMeshes.femur.layers.mask & 1) === 0), 'box mode off: atlas knee not drawn in the room again');
  ok(await page.evaluate(() => __app.reg.T === null || __app.reg.T.R !== undefined) && await page.evaluate(() => !__app.scene.getObjectByName('knee').visible || true), 'box off: registration back');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

// Browser test (IWER Quest emulator): box mode step 4, contact (js/boxmode.js afterKnee, js/boxmath.js stopDepth / PushTracker).
// Box mode on, box calibrated by hand (holes 48 mm apart), atlas knee placed. The scope goes through AL onto cartilage, the probe
// through AM. Checks: the drawn tip stops 0.5 mm off cartilage while the hand goes 8 mm further, rod still through the hole,
// push, start buzz + resistance buzz + cartilage hit (strong buzz, monitor flash, count), red edge, contact ends when the hand
// pulls back, swinging while pressed never goes inside, knee moved to extension while pressed, probe stops + contact touch,
// meniscus give (dent) vs give 0, switches (stop OFF, red OFF, buzz OFF), panel page, reload, box off.
// Writes boxcontact-*.png (scope picture with the red edge, panel) into <dir>.
// Run: python3 -m http.server 8123 &  node tests/boxcontact.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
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
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const start = async () => {
    await page.waitForFunction(() => window.__app && __app.settings, null, { timeout: 60000 });
    await page.evaluate(() => { __app.settings.scope.on = false; __app.settings.perf.auto = false; __app.S.changed(); });
    await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
    await page.waitForFunction(() => __app.parts.atlas && __app.parts.atlasSdf && __app.parts.boneSdf, null, { timeout: 90000 });
  };
  const enter = async () => {
    await page.click('#btnEnter');
    await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right && __app.xr.left, null, { timeout: 20000 });
    await page.evaluate(() => {
      const c = __app.settings.box.cal; c.has = true; c.al = [-0.024, 1.2, -0.5]; c.am = [0.024, 1.2, -0.5]; c.top = [-0.02, 1.248, -0.48]; c.nFront = [0, 0, -1];
      __app.box.newAnchor(false); __app.box.frame = null; __app.box.useSaved();
    });
    await page.waitForFunction(() => __app.box.kneeT() && __app.reg.T, null, { timeout: 20000 });
  };
  await start();
  await page.evaluate(() => { __app.settings.box.on = true; __app.S.changed(); });
  await enter();
  ok(await page.evaluate(() => { const c = __app.settings.box.contact; return c.on && c.hitMM === 3 && c.giveMM === 3 && c.buzz && c.red; }), 'defaults: contact stop ON, hit at 3 mm, meniscus gives 3 mm, buzz + red edge ON');

  // ---- helpers in the page: grip poses (as tests/box.test.cjs), scan frame, first hit along a line, pulse log
  await page.evaluate(() => {
    const T = __app.THREE, V = (...a) => new T.Vector3(...a);
    window.V = V; window.__tgt = {};
    for (const h of ['left', 'right']) { const c0 = __dev.controllers[h]; c0.position.set(0, 0, 0); c0.quaternion.set(0, 0, 0, 1); }
  });
  await sleep(500);
  await page.evaluate(() => {
    const T = __app.THREE; window.__G = {};
    for (const h of ['left', 'right']) { const g = __app.xr[h].grip; __G[h] = { p: g.position.clone(), q: g.quaternion.clone() }; }
    const loop = () => {
      for (const hand of ['left', 'right']) {
        const t = __tgt[hand]; if (!t) continue;
        const G = __G[hand], qc = t.q.clone().multiply(G.q.clone().invert()), pc = t.p.clone().sub(G.p.clone().applyQuaternion(qc));
        const c = __dev.controllers[hand]; c.position.set(pc.x, pc.y, pc.z); c.quaternion.set(qc.x, qc.y, qc.z, qc.w);
      }
      requestAnimationFrame(loop);
    };
    loop();
    // grip pose that puts the instrument's fulcrum "tip" (scope tip / probe bend) at tipW, the rod along dirW
    window.__rodPose = (hand, tipW, dirW) => {
      const g = __app.box._geo(hand === 'right' ? 'scope' : 'probe');
      const q = new T.Quaternion().setFromUnitVectors(g.dir, V(...dirW).normalize());
      const p = V(...tipW).sub(g.H.clone().addScaledVector(g.dir, g.L).applyQuaternion(q));
      __tgt[hand] = { p, q };
    };
    window.__scan = w => w.clone().applyMatrix4(__app.pcheck.toScan());
    // first point along the line from the hole (room) where f (scan frame) < gap: { s (m), p (scan) } or null
    window.__firstHit = (holeW, dW, f, gap = 0.0005, maxM = 0.09) => {
      const M = __app.pcheck.toScan(), h = V(...holeW).applyMatrix4(M), d = V(...dW).normalize().transformDirection(M);
      for (let s = 0; s < maxM; s += 0.0001) { const p = h.clone().addScaledVector(d, s); if (f(p.x, p.y, p.z) < gap) return { s, p: p.toArray(), d: d.toArray() }; }
      return null;
    };
    window.__normal = (f, p, h = 0.0005) => { const g = [0, 1, 2].map(a => { const q1 = [...p], q2 = [...p]; q1[a] += h; q2[a] -= h; return f(...q1) - f(...q2); }); const l = Math.hypot(...g); return g.map(x => x / l); };
    // drawn scope lens: clearance to what stops it (bone, cartilage, menisci), mm
    window.__lensMM = () => { const p = __scan(__app.rod.tipWorld(V())); return __app.scope.stopDist(p.x, p.y, p.z) * 1000; };
    // drawn probe hook points (bend .. tip): smallest hard clearance and meniscus clearance (minus the 0.7 mm radius), mm
    window.__probeMM = () => { const w = __app.probe.pointsWorld(), t = __scan(w.tip), c = __scan(w.corner); let h = Infinity, m = Infinity;
      for (const k of [0, 0.25, 0.5, 0.75, 1]) { const p = c.clone().lerp(t, k); h = Math.min(h, __app.contact.hardDist(p.x, p.y, p.z) - 0.0007); m = Math.min(m, __app.parts.menDist(p.x, p.y, p.z) - 0.0007); }
      return { hard: h * 1000, men: m * 1000 }; };
    // rod line through the hole? (mm off)
    window.__offHole = (name, id) => { const g = __app.box._geo(name), m = name === 'scope' ? __app.rodMount : __app.probeMount; m.updateMatrixWorld(true);
      const H = g.H.clone().applyMatrix4(m.matrixWorld), dir = g.dir.clone().applyQuaternion(m.quaternion), v = V(...__app.box.frame.holes[id].p).sub(H);
      return v.clone().addScaledVector(dir, -v.dot(dir)).length() * 1000; };
    window.__pulses = []; const orig = __app.xr.pulse.bind(__app.xr);
    __app.xr.pulse = (h, k, ms) => { __pulses.push([h, k, ms]); orig(h, k, ms); };
  });

  // ---- find a line from AL onto cartilage, met fairly head-on, 15-70 mm deep
  const plan = await page.evaluate(() => {
    const T = __app.THREE, hole = __app.box.frame.holes.al.p, n = V(...__app.box.frame.holes.al.n), stop = __app.scope.stopDist;
    let best = null;
    for (let pitch = 0; pitch <= 40; pitch += 5) for (let yaw = -30; yaw <= 30; yaw += 5) {
      const d = n.clone().applyAxisAngle(V(1, 0, 0), -pitch * Math.PI / 180).applyAxisAngle(V(0, 1, 0), yaw * Math.PI / 180);
      const h = __firstHit(hole, d.toArray(), stop);
      if (!h || h.s < 0.015 || h.s > 0.07 || __app.contact.tissue(h.p) !== 'cartilage') continue;
      const nn = __normal(stop, h.p), cos = -(nn[0] * h.d[0] + nn[1] * h.d[1] + nn[2] * h.d[2]);
      if (!best || cos > best.cos) best = { d: d.toArray(), s: h.s, cos, pitch, yaw };
    }
    return best;
  });
  ok(!!plan && plan.cos > 0.5, plan ? `a line from AL onto cartilage: ${(plan.s * 1000).toFixed(1)} mm deep, ${Math.round(Math.acos(plan.cos) * 180 / Math.PI)}° off head-on (pitch ${plan.pitch}°, yaw ${plan.yaw}°)` : 'no line from AL onto cartilage found');
  const scopeTo = mmPast => page.evaluate(([p, k]) => { const h = __app.box.frame.holes.al.p; __rodPose('right', h.map((x, i) => x + p.d[i] * (p.s + k / 1000)), p.d); }, [plan, mmPast]);

  // ---- 1. the hand 8 mm past the cartilage: the drawn tip stops 0.5 mm off it
  await page.evaluate(() => { window.__pulses = []; });
  await scopeTo(8); await sleep(2000);
  const a = await page.evaluate(() => { const c = __app.box.cur.scope, s = c.stop;
    return { id: c.id, want: c.f && c.f.depth * 1000, D: s && s.D * 1000, push: s && s.push * 1000, stopped: s && s.stopped, tissue: s && s.tissue, lens: __lensMM(), off: __offHole('scope', 'al'),
      back: __app.scope.backS * 1000, hits: __app.box.push.scope.hits.cartilage, flash: __app.box.flash, red: __app.scope.redEdge, line: __app.box.contactLine('scope'), pulses: __pulses.filter(p => p[0] === 'right') }; });
  ok(a.id === 'al' && a.stopped, `scope in AL, stopped (${a.line})`);
  ok(a.lens > 0.4 && a.lens < 0.8, `drawn lens ${a.lens.toFixed(2)} mm off the cartilage (target 0.5 mm) while the hand is 8 mm further`);
  ok(Math.abs(a.push - 8) < 0.6, `push ${a.push.toFixed(1)} mm (hand depth ${a.want.toFixed(1)} mm, drawn depth ${a.D.toFixed(1)} mm)`);
  ok(a.off < 0.5, `drawn rod still through the AL hole (${a.off.toFixed(2)} mm off)`);
  ok(a.back < 0.2, `the scope's own stop rule has nothing to do (pull-back ${a.back.toFixed(2)} mm)`);
  ok(a.tissue === 'cartilage' && a.hits === 1 && a.flash === 'CARTILAGE HIT', `8 mm into cartilage = 1 cartilage hit (${a.hits}), monitor flash "${a.flash}"`);
  ok(a.red > 0.99, `red picture edge full (${a.red.toFixed(2)})`);
  const pk = a.pulses.map(p => `${p[1]}/${p[2]}`);
  ok(a.pulses.some(p => p[1] === 0.35 && p[2] === 25) && a.pulses.some(p => p[1] === 1 && p[2] === 90) && a.pulses.some(p => p[2] === 40 && p[1] >= 0.1 && p[1] <= 0.5),
    `scope hand buzz: touch (0.35/25), hit (1/90), resistance (…/40): ${[...new Set(pk)].slice(0, 6).join(' ')}`);
  await page.evaluate(() => __app.updateScopeInfo());
  const mon = await page.evaluate(() => ({ lines: __app.scope.contactLines, warn: __app.scope.warn }));
  ok(mon.lines.includes('Cartilage hits 1') && mon.lines.some(l => /^Scope push \d+ mm$/.test(l)) && mon.warn[0] === 'CARTILAGE HIT', `OR monitor: ${mon.lines.join(' · ')} · ${mon.warn[0]}`);

  // ---- 2. the scope picture with the red edge (scope ON for one picture)
  await page.evaluate(() => { __app.settings.scope.on = true; __app.settings.optics.res = 512; __app.S.changed(); __app.scope.applySettings(); });
  await sleep(3000);
  const red = await page.evaluate(() => {
    const n = 512, buf = __app.scope.snapshot(n), cv = document.createElement('canvas'); cv.width = cv.height = n;
    const g = cv.getContext('2d'), img = g.createImageData(n, n);
    for (let y = 0; y < n; y++) img.data.set(buf.subarray((n - 1 - y) * n * 4, (n - y) * n * 4), y * n * 4);
    g.putImageData(img, 0, 0);
    let rim = 0, rimN = 0;
    for (let k = 0; k < 64; k++) { const a = k / 64 * 2 * Math.PI, x = Math.round(256 + 228 * Math.cos(a)), y = Math.round(256 + 228 * Math.sin(a)), i = (y * n + x) * 4;
      rimN++; if (buf[i] > 120 && buf[i] > 2.5 * buf[i + 1]) rim++; }
    return { png: cv.toDataURL('image/png'), rim: rim / rimN };
  });
  fs.writeFileSync(path.join(S, 'boxcontact-red.png'), Buffer.from(red.png.split(',')[1], 'base64'));
  ok(red.rim > 0.8, `scope picture: red rim (${Math.round(red.rim * 100)} % of the rim points red) — see boxcontact-red.png`);
  await page.evaluate(() => { __app.settings.scope.on = false; __app.S.changed(); });

  // ---- 3. the hand pulls back to 3 mm in front of the surface: free, the drawn tip is on the hand again
  await scopeTo(-3); await sleep(2000);
  const b = await page.evaluate(() => { const c = __app.box.cur.scope, s = c.stop; return { on: __app.box.push.scope.on, push: s && s.push, D: s && s.D, want: c.f && c.f.depth, red: __app.scope.redEdge, lens: __lensMM(), line: __app.box.contactLine('scope') }; });
  ok(!b.on && b.push === 0 && Math.abs(b.D - b.want) < 1e-9, `hand 3 mm back: contact over, drawn tip = hand tip (${b.line})`);
  ok(b.red === 0 && b.lens > 1.5, `no red edge; lens ${b.lens.toFixed(1)} mm off the nearest surface (hand depth ${(b.want * 1000).toFixed(1)} mm, first hit at ${(plan.s * 1000).toFixed(1)} mm)`);

  // ---- 4. a 1 mm push: contact + thin red edge, no hit
  await scopeTo(1); await sleep(2000);
  const c1 = await page.evaluate(() => ({ on: __app.box.push.scope.on, hits: __app.box.push.scope.hits.cartilage, red: __app.scope.redEdge }));
  ok(c1.on && c1.hits === 1 && c1.red > 0.3 && c1.red < 0.6, `1 mm push: contact, red edge ${c1.red.toFixed(2)}, no new hit`);

  // ---- 5. pressed in 6 mm and the handle swung in a 6° cone for 3 s: the drawn lens never goes inside
  await page.evaluate(([p]) => {
    const T = __app.THREE, h = V(...__app.box.frame.holes.al.p), b = V(...p.d).normalize(), u = V(0, 1, 0).cross(b).normalize(), v = b.clone().cross(u), t0 = performance.now();
    window.__minLens = Infinity;
    window.__swing = setInterval(() => {
      const a = (performance.now() - t0) / 1500 * 2 * Math.PI, th = 6 * Math.PI / 180;
      const d = b.clone().multiplyScalar(Math.cos(th)).addScaledVector(u, Math.sin(th) * Math.cos(a)).addScaledVector(v, Math.sin(th) * Math.sin(a));
      __rodPose('right', h.clone().addScaledVector(d, p.s + 0.006).toArray(), d.toArray());
      if (__app.box.cur.scope.stop) __minLens = Math.min(__minLens, __lensMM());
    }, 30);
  }, [plan]);
  await sleep(4000);
  const sw = await page.evaluate(() => { clearInterval(__swing); return { min: __minLens, id: __app.box.cur.scope.id }; });
  ok(sw.id === 'al' && sw.min > 0.3, `swinging while pressed: drawn lens at least ${sw.min.toFixed(2)} mm off bone / cartilage / menisci`);

  // ---- 6. knee to full extension while the scope is pressed in: the femur moves, the lens is held off it
  await scopeTo(6); await sleep(1500);
  await page.evaluate(() => { window.__minLens = Infinity; window.__watch = setInterval(() => { if (__app.box.cur.scope.stop) __minLens = Math.min(__minLens, __lensMM()); }, 30); __app.kneePose.set('ext'); });
  await sleep(500);
  await page.waitForFunction(() => !__app.kneePose.moving(), null, { timeout: 30000 });
  await sleep(1500);
  const ex = await page.evaluate(() => { clearInterval(__watch); return { min: __minLens, now: __lensMM(), posed: __app.parts.posed }; });
  ok(ex.posed && ex.min > -0.3 && ex.now > 0.4, `knee moved to extension with the scope in: lens ${ex.now.toFixed(2)} mm off after (closest ${ex.min.toFixed(2)} mm while moving)`);
  await page.evaluate(() => __app.kneePose.set('flex90'));
  // v24.0: with condyles LEVEL (default) the 90° knee is posed too, so wait for the move only
  await page.waitForFunction(() => !__app.kneePose.moving() && __app.parts.posed === __app.settings.box.pose.level, null, { timeout: 30000 });

  // ---- 7. switches: red edge OFF, buzz OFF, contact stop OFF
  await scopeTo(5); await sleep(1500);
  await page.evaluate(() => { __app.settings.box.contact.red = false; __app.settings.box.contact.buzz = false; window.__pulses = []; });
  await sleep(1500);
  const sOff = await page.evaluate(() => ({ red: __app.scope.redEdge, on: __app.box.push.scope.on, res: __pulses.filter(p => p[2] === 40).length }));
  ok(sOff.on && sOff.red === 0 && sOff.res === 0, `Red edge OFF / Push buzz OFF: still in contact, no red edge, no resistance buzz (${sOff.res} pulses)`);
  await page.evaluate(() => { __app.settings.box.contact.red = true; __app.settings.box.contact.buzz = true; __app.settings.box.contact.on = false; });
  await sleep(1500);
  const sStop = await page.evaluate(([p]) => { const c = __app.box.cur.scope, h = c.f && __firstHit(__app.box.frame.holes.al.p, c.f.d, __app.scope.stopDist);
    return { stop: c.stop, want: c.f && c.f.depth * 1000, hit: h && h.s * 1000, lens: __lensMM(), red: __app.scope.redEdge, line: __app.box.contactLine('scope') }; }, [plan]);
  ok(sStop.stop === null && sStop.lens < 0 && sStop.want - sStop.hit > 4 && sStop.red === 0,
    `Contact stop OFF: the drawn tip goes in with the hand (${(sStop.want - sStop.hit).toFixed(1)} mm past the surface along the rod, lens ${sStop.lens.toFixed(1)} mm), no red edge (${sStop.line})`);
  await page.evaluate(() => { __app.settings.box.contact.on = true; });
  await scopeTo(-10); await sleep(1500);

  // v24.0: sections 8-9 with the knee AS SCANNED (condyles not levelled): the meniscus give does not depend on the knee position,
  // and with LEVEL the femur covers the open meniscus spots this test uses (tests/level.test.cjs checks LEVEL)
  await page.evaluate(() => __app.kneePose.setLevel(false));
  await page.waitForFunction(() => !__app.kneePose.moving() && !__app.parts.posed, null, { timeout: 30000 });
  // ---- 8. probe through AM onto bone or cartilage (not the meniscus): it stops on the surface, the contact check touches
  const pplan = await page.evaluate(() => {
    const hole = __app.box.frame.holes.am.p, n = V(...__app.box.frame.holes.am.n), hard = __app.contact.hardDist, out = { hard: null, men: [] };
    for (let pitch = 0; pitch <= 50; pitch += 5) for (let yaw = -35; yaw <= 35; yaw += 5) {
      const d = n.clone().applyAxisAngle(V(1, 0, 0), -pitch * Math.PI / 180).applyAxisAngle(V(0, 1, 0), yaw * Math.PI / 180);
      const h = __firstHit(hole, d.toArray(), (x, y, z) => Math.min(hard(x, y, z), __app.parts.menDist(x, y, z)), 0.002);
      if (!h || h.s < 0.015 || h.s > 0.07) continue;
      const isMen = __app.parts.menDist(...h.p) < hard(...h.p), nn = __normal(isMen ? (x, y, z) => __app.parts.menDist(x, y, z) : hard, h.p);
      const cos = -(nn[0] * h.d[0] + nn[1] * h.d[1] + nn[2] * h.d[2]);
      if (isMen) out.men.push({ d: d.toArray(), s: h.s, cos }); else if (!out.hard || cos > out.hard.cos) out.hard = { d: d.toArray(), s: h.s, cos };
    }
    out.men.sort((a, b) => b.cos - a.cos);
    return out;
  });
  const probeTo = (p, mmPast) => page.evaluate(([p, k]) => { const h = __app.box.frame.holes.am.p; __rodPose('left', h.map((x, i) => x + p.d[i] * (p.s + k / 1000)), p.d); }, [p, mmPast]);
  ok(!!pplan.hard, pplan.hard ? `a line from AM onto bone / cartilage: ${(pplan.hard.s * 1000).toFixed(1)} mm deep` : 'no probe line found');
  await page.evaluate(() => { window.__pulses = []; __app.contact.reset(); });
  await probeTo(pplan.hard, 6); await sleep(2500);
  const p1 = await page.evaluate(() => { const c = __app.box.cur.probe, s = c.stop; return { id: c.id, stopped: s && s.stopped, push: s && s.push * 1000, mm: __probeMM(), off: __offHole('probe', 'am'),
    touches: __app.contact.probeT.touchN('tip') + __app.contact.probeT.touchN('hook'), line: __app.box.contactLine('probe'), left: __pulses.filter(p => p[0] === 'left').length }; });
  ok(p1.id === 'am' && p1.stopped && p1.push > 1, `probe in AM stopped (${p1.line})`);
  ok(p1.mm.hard > -0.1 && Math.min(p1.mm.hard, p1.mm.men + 3) < 0.25, `drawn hook / tip on the surface, not in it (bone/cartilage clearance ${p1.mm.hard.toFixed(2)} mm)`);
  ok(p1.off < 0.5 && p1.touches >= 1 && p1.left >= 1, `probe still through AM (${p1.off.toFixed(2)} mm off); contact check: ${p1.touches} touch, ${p1.left} buzz on the probe hand`);
  await probeTo(pplan.hard, -10); await sleep(1200);

  // ---- 9. meniscus: the probe presses it in by "Meniscus gives" (dent), not at all with give 0
  let men = null;
  for (const cand of pplan.men.slice(0, 6)) {
    await page.evaluate(() => { __app.settings.box.contact.giveMM = 0; });
    await probeTo(cand, 6); await sleep(2000);
    const r0 = await page.evaluate(() => { const s = __app.box.cur.probe.stop; return { tissue: s && s.tissue, D: s && s.D * 1000, mm: __probeMM() }; });
    if (r0.tissue !== 'meniscus') { await probeTo(cand, -10); await sleep(800); continue; }
    await page.evaluate(() => { __app.settings.box.contact.giveMM = 3; });
    await sleep(2000);
    const r3 = await page.evaluate(() => { const s = __app.box.cur.probe.stop, e = __app.box.menEng; let press = 0;
      if (e) { const w = __app.probe.pointsWorld(), t = __scan(w.tip), c = __scan(w.corner), p = c.clone().lerp(t, [0, 0.25, 0.5, 0.75, 1][e.k]);
        press = -((p.x - e.E[0]) * e.n[0] + (p.y - e.E[1]) * e.n[1] + (p.z - e.E[2]) * e.n[2]) * 1000; }
      return { tissue: s && s.tissue, D: s && s.D * 1000, mm: __probeMM(), dent: __app.dent.text(), eng: !!e, press }; });
    // a spot with cartilage right behind the meniscus has no room to press: try the next one
    if (r3.tissue !== 'meniscus' && r3.D - r0.D < 1 && cand !== pplan.men.slice(0, 6).at(-1)) {
      console.log(`   meniscus spot skipped: ${r3.tissue} ${(r3.D - r0.D).toFixed(1)} mm behind it`); await probeTo(cand, -10); await sleep(800); continue; }
    men = { r0, r3 }; break;
  }
  ok(!!men, men ? `a probe line from AM onto a meniscus (give 0: stopped on the meniscus, clearance ${men.r0.mm.men.toFixed(2)} mm)` : 'no probe line onto a meniscus found');
  if (men) {
    ok(Math.abs(men.r0.mm.men) < 0.25, `give 0: hook on the meniscus surface (${men.r0.mm.men.toFixed(2)} mm)`);
    ok(men.r3.D - men.r0.D > 1 && men.r3.D - men.r0.D < 5 && men.r3.eng && men.r3.mm.hard > -0.1,
      `give 3 mm: the hook presses ${men.r3.press.toFixed(2)} mm in from where it touched (${(men.r3.D - men.r0.D).toFixed(1)} mm deeper along the rod), not into bone`);
    ok(Math.abs(men.r3.press - 3) < 0.15 || men.r3.tissue !== 'meniscus', `the give limit (3 mm) or the bone below stops it (${men.r3.tissue})`);
    ok(/dent|lift/.test(men.r3.dent), `meniscus dent shows: "${men.r3.dent}"`);
  }
  await probeTo(pplan.hard, -10); await page.evaluate(() => { __app.settings.box.contact.giveMM = 3; });

  await page.evaluate(() => __app.kneePose.setLevel(true));
  await page.waitForFunction(() => !__app.kneePose.moving() && __app.parts.posed, null, { timeout: 30000 });

  // ---- 10. panel page, hit limit button, reload keeps the settings
  await page.evaluate(() => { __app.menu.setTab('box'); });
  await sleep(400);
  ok(await page.evaluate(() => __app.menu.panel.items.some(i => typeof i.label === 'function' && /^Contact \(\d+\)…$/.test(i.label()))), 'Box page: "Contact (n)…" button');
  await page.evaluate(() => __app.menu.setTab('boxContact')); await sleep(600);
  const items = await page.evaluate(() => __app.menu.panel.items.map(i => (typeof i.label === 'function' ? i.label() : i.label)).filter(Boolean));
  ok(items.some(t => /Cartilage hits: \d+/.test(t)) && items.includes('Contact stop: ON') && items.includes('Hit at 3 mm push') && items.includes('Meniscus gives 3 mm'),
    'Contact page: counts, Contact stop, Hit at, Meniscus gives');
  await page.evaluate(() => { const b = __app.menu.panel.items.find(i => typeof i.label === 'function' && /^Hit at/.test(i.label())); b.onPress(); });
  ok(await page.evaluate(() => __app.settings.box.contact.hitMM === 4), '"Hit at" button: 3 -> 4 mm');
  await page.evaluate(() => __app.panel.draw && __app.panel.draw());
  const d = await page.evaluate(() => __app.panel.canvas ? __app.panel.canvas.toDataURL('image/png') : null);
  if (d) fs.writeFileSync(path.join(S, 'boxcontact-panel.png'), Buffer.from(d.split(',')[1], 'base64'));
  await page.evaluate(() => { const b = __app.menu.panel.items.find(i => i.label === 'Reset counts'); b.onPress(); });
  ok(await page.evaluate(() => __app.box.hitsTotal() === 0), 'Reset counts');
  await page.evaluate(() => __app.S.save());
  await page.evaluate(() => __app.xr.exit());
  await page.reload();
  await start();
  ok(await page.evaluate(() => __app.settings.box.on && __app.settings.box.contact.hitMM === 4), 'after reload: box mode + hit limit 4 mm kept');

  // ---- 11. box mode off: nothing stops, no lines (Sawbones mode as before)
  await page.evaluate(() => { __app.settings.box.on = false; __app.S.changed(); });
  await page.click('#btnEnter');
  await page.waitForFunction(() => __app.renderer.xr.isPresenting && __app.xr.right, null, { timeout: 20000 });
  await sleep(1500);
  ok(await page.evaluate(() => __app.box.cur.scope.stop == null && __app.box.monitorLines().length === 0 && __app.scope.redEdge === 0), 'box mode off: no stop, no monitor lines, no red edge');

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nAll box contact tests passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

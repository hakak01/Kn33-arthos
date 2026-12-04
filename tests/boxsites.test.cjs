// Browser test (IWER Quest emulator), v25.0: optional LOW / TOP-AM box holes. Extension + valgus lie on their back on TOP
// (AL portal) + TOP-AM (AM portal), figure-of-4 lies on its lateral side on LOW (AL portal) + AL (AM portal); the knee slides
// there in ~1 s; "Add LOW / TOP-AM hole" buttons, A = skip in "Calibrate box", fulcrum + contact stop in the new holes, monitor
// hint when an instrument is in a hole that is not a portal now, overlay rings, forget, saved after reload.
// Run: python3 -m http.server 8123 &  node tests/boxsites.test.cjs <dir with pkgs/...> http://localhost:8123/index.html
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const S = process.argv[2], PAGE = process.argv[3];
const IWER = fs.readFileSync(path.join(S, 'pkgs/iwer-2.8.0/package/build/iwer.min.js'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const mm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 1000;
// box seen from the front: you at z = 0 looking to -z, front wall at z = -0.5. AL left, AM right (48 mm). Top surface 3 cm above AL;
// TOP 4 cm behind the front wall above AL; TOP-AM beside it (parallel to AL->AM); LOW straight below AL.
const AL = [-0.024, 1.2, -0.5], AM = [0.024, 1.2, -0.5], TOP = [-0.024, 1.23, -0.54], TAM = [0.024, 1.23, -0.54], LOW = [-0.024, 1.152, -0.5];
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
  };
  const useSaved = () => page.evaluate(() => { __app.box.newAnchor(false); __app.box.frame = null; __app.box.useSaved(); });
  await start();
  await page.evaluate(() => { __app.settings.box.on = true; __app.S.changed(); });
  await enter();
  await page.evaluate(([al, am, top]) => {
    const c = __app.settings.box.cal; c.has = true; c.al = al; c.am = am; c.top = top; c.nFront = [0, 0, -1];
  }, [AL, AM, TOP]);
  await useSaved();
  await page.waitForFunction(() => __app.kneePose.model || __app.kneePose.err, null, { timeout: 30000 });
  await page.waitForFunction(() => __app.box.kneeT() && __app.reg.T && !__app.kneePose.moving(), null, { timeout: 20000 });

  // ---- page helpers: grip poses (as tests/box.test.cjs), scan frame, first hit along a line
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
    window.__rodPose = (hand, tipW, dirW) => {
      const g = __app.box._geo(hand === 'right' ? 'scope' : 'probe');
      const q = new T.Quaternion().setFromUnitVectors(g.dir, V(...dirW).normalize());
      const p = V(...tipW).sub(g.H.clone().addScaledVector(g.dir, g.L).applyQuaternion(q));
      __tgt[hand] = { p, q };
    };
    window.__scan = w => w.clone().applyMatrix4(__app.pcheck.toScan());
    window.__firstHit = (holeW, dW, f, gap = 0.0005, maxM = 0.09) => {
      const M = __app.pcheck.toScan(), h = V(...holeW).applyMatrix4(M), d = V(...dW).normalize().transformDirection(M);
      for (let s = 0; s < maxM; s += 0.0002) { const p = h.clone().addScaledVector(d, s); if (f(p.x, p.y, p.z) < gap) return { s, p: p.toArray() }; }
      return null;
    };
    window.__lensMM = () => { const p = __scan(__app.rod.tipWorld(V())); return __app.scope.stopDist(p.x, p.y, p.z) * 1000; };
    // knee axes in the room: front of the knee (anterior), medial, tibia proximal
    window.__axes = () => { const p = __app.box.kneeT(), t = __app.box.c.tibia(), r = v => [0, 3, 6].map(i => p.R[i] * v[0] + p.R[i + 1] * v[1] + p.R[i + 2] * v[2]);
      return { ant: r(t.e1), med: r(t.e2), up: r(t.u) }; };
  });
  const pose = (hand, tip, dir) => page.evaluate(([h, t, d]) => __rodPose(h, t, d), [hand, tip, dir]);
  const press = async (hand, btn) => {
    await page.evaluate(([h, b]) => __dev.controllers[h].updateButtonValue(b, 1), [hand, btn]); await sleep(150);
    await page.evaluate(([h, b]) => __dev.controllers[h].updateButtonValue(b, 0), [hand, btn]); await sleep(150);
  };
  const settle = async () => { await sleep(300); await page.waitForFunction(() => !__app.kneePose.moving() && !__app.box.kneeT().moving, null, { timeout: 20000 }); await sleep(300); };
  const place = () => page.evaluate(() => { const p = __app.box.kneeT(); return { site: p.site, ids: p.ids, al: p.portals.al, am: p.portals.am, side: p.sideDeg, moving: !!p.moving,
    regIsBox: !!__app.reg.T && __app.reg.T.R === p.R, holes: Object.fromEntries(Object.entries(__app.box.frame.holes).map(([k, h]) => [k, h.p])), text: __app.box.placeText() }; });

  // ---- 1. no optional holes yet: every position on AL + AM (as v24); the page says how to lie on its back
  await page.evaluate(() => __app.kneePose.set('ext')); await settle();
  let P = await place();
  ok(P.site === 'front' && !P.holes.low && !P.holes.tam, 'no LOW / TOP-AM: extension stays on AL + AM (stands up, as v24)');
  ok(/cut a TOP-AM hole beside TOP/.test(P.text), 'Knee position page hint: "' + P.text + '"');
  await page.evaluate(() => __app.kneePose.set('flex90')); await settle();

  // ---- 2. "Add LOW hole" / "Add TOP-AM hole" (touch method here; swing works the same way)
  const labels = () => page.evaluate(() => __app.menu.pages.box.map(i => (typeof i.label === 'function' ? i.label() : i.label)));
  let L = await labels();
  ok(L.includes('Add LOW hole') && L.includes('Add TOP-AM hole') && L.includes('Forget LOW + TOP-AM') && L.includes('TOP-AM'), 'Box page: Add LOW / Add TOP-AM / Forget buttons + TOP-AM hole check');
  await page.evaluate(() => { __app.settings.box.method = 'touch'; __app.menu.setTab('box'); __app.box.setHole('low'); });
  ok(await page.evaluate(() => __app.box.step === 'one' && /LOW/.test(__app.box.view().title)), 'Add LOW: asks for the LOW hole');
  await pose('right', LOW, [0, -0.2, -1]); await sleep(900);
  await press('right', 'trigger'); await sleep(1500);
  await page.evaluate(() => __app.box.setHole('tam'));
  await pose('right', TAM, [0, -1, -0.2]); await sleep(900);
  await press('right', 'trigger'); await sleep(1500);
  let st = await page.evaluate(() => ({ step: __app.box.step, msg: __app.box.msg, f: __app.box.frame.holes, ex: JSON.parse(localStorage.getItem('knee-mr-settings-v1')).box.cal.extra, dist: __app.box.view().dist, warn: __app.box.frame.warn }));
  ok(st.step === 'idle' && st.f.low && st.f.tam, `both optional holes added (${st.msg})`);
  ok(mm(st.f.low.p, LOW) < 6 && mm(st.f.tam.p, TAM) < 6, `saved near the touched points (LOW ${mm(st.f.low.p, LOW).toFixed(1)} mm, TOP-AM ${mm(st.f.tam.p, TAM).toFixed(1)} mm; emulator offset)`);
  ok(st.ex.lowHas && st.ex.tamHas && Math.abs(st.ex.low[1] + 0.048) < 0.006, `saved in localStorage in BOX coordinates (LOW ${st.ex.low.map(v => (v * 1000).toFixed(0)).join(', ')} mm from AL)`);
  ok(!st.warn && /TOP–TOP-AM 4\.\d cm · LOW–AL 4\.\d cm/.test(st.dist), 'distances: ' + st.dist.replace('\n', ' / '));
  // the exact points from here on (the emulator's few mm of grip offset would only blur the checks below)
  await page.evaluate(([low, tam]) => { const b = __app.box, e = __app.settings.box.cal.extra; e.low = __app.box.frame && toBoxPt(low); e.tam = toBoxPt(tam); b._rebuild();
    function toBoxPt(p) { const f = b.frame, v = [0, 1, 2].map(i => p[i] - f.origin[i]); return [f.x, f.y, f.z].map(a => a[0] * v[0] + a[1] * v[1] + a[2] * v[2]); } }, [LOW, TAM]);
  L = await labels();
  ok(L.includes('LOW ✓ (redo)') && L.includes('TOP-AM ✓ (redo)'), 'buttons now read "LOW ✓ (redo)" / "TOP-AM ✓ (redo)"');

  // ---- 3. extension: the knee slides to TOP + TOP-AM in ~1 s and lies on its back
  await page.evaluate(() => __app.kneePose.set('ext'));
  await sleep(250);
  const mid = await place();
  ok(mid.moving && mid.site === 'top', `moving to the TOP holes (AL portal ${mm(mid.al, AL).toFixed(0)} mm from AL, ${mm(mid.al, TOP).toFixed(0)} mm from TOP)`);
  await settle();
  P = await place();
  let ax = await page.evaluate(() => __axes());
  ok(P.site === 'top' && mm(P.al, TOP) < 1 && mm(P.am, TAM) < 1 && P.regIsBox, `extension on its back: AL portal in TOP (${mm(P.al, TOP).toFixed(2)} mm), AM portal in TOP-AM (${mm(P.am, TAM).toFixed(2)} mm), registration = box knee`);
  ok(ax.ant[1] > 0.999 && Math.abs(ax.up[1]) < 0.001 && ax.up[2] < -0.999, 'front of the knee UP, tibia level, proximal end away from you');
  ok(/lying on its back/.test(P.text) && /Foot points toward you/.test(P.text), 'page: ' + P.text);
  const fx = await page.evaluate(() => __app.kneePose.res.flexDeg);
  ok(Math.abs(fx) < 4, `femur straight (extension: flexion ${fx.toFixed(1)}°, same limit as tests/pose.test.cjs)`);

  // ---- 4. scope through TOP (AL portal) from above: fulcrum, depth line, contact stop on the knee lying on its back
  const plan = await page.evaluate(top => {
    const stop = __app.scope.stopDist; let best = null;
    for (let tilt = 0; tilt <= 40; tilt += 5) for (let az = 0; az < 360; az += 30) {
      const a = tilt * Math.PI / 180, b = az * Math.PI / 180, d = [Math.sin(a) * Math.cos(b), -Math.cos(a), Math.sin(a) * Math.sin(b)];
      const h = __firstHit(top, d, stop);
      if (h && h.s > 0.012 && h.s < 0.07 && (!best || h.s < best.s)) best = { d, s: h.s, tilt, az, tissue: __app.contact.tissue(h.p) };
    }
    return best;
  }, TOP);
  ok(!!plan, plan ? `a line down from TOP meets the knee at ${(plan.s * 1000).toFixed(1)} mm (${plan.tissue}; tilt ${plan.tilt}°)` : 'no line from TOP meets the knee');
  if (plan) {
    await pose('right', TOP.map((x, i) => x + plan.d[i] * (plan.s + 0.006)), plan.d); await sleep(2500);
    const a = await page.evaluate(() => { const c = __app.box.cur.scope, s = c.stop; return { id: c.id, stopped: s && s.stopped, push: s && s.push * 1000, lens: __lensMM(), line: __app.box.depthLine('scope'), warn: __app.box.portalWarn() }; });
    ok(a.id === 'top' && /in TOP \(AL portal\)/.test(a.line), 'scope locked in TOP: ' + a.line);
    ok(a.stopped && a.lens > 0.3 && a.lens < 0.9 && Math.abs(a.push - 6) < 1, `contact stop works on the supine knee: lens ${a.lens.toFixed(2)} mm off, push ${a.push.toFixed(1)} mm`);
    ok(a.warn.length === 0, 'scope in a portal hole: no monitor hint');
  }

  // ---- 5. valgus also on TOP + TOP-AM (25° flexion)
  await page.evaluate(() => __app.kneePose.set('valgus')); await settle();
  P = await place();
  const fv = await page.evaluate(() => __app.kneePose.res.flexDeg);
  ok(P.site === 'top' && mm(P.al, TOP) < 1 && Math.abs(fv - 25) < 4, `valgus: on its back on TOP + TOP-AM (flexion ${fv.toFixed(1)}°, set 25°)`);

  // ---- 6. figure-of-4: on LOW (AL portal) + AL (AM portal), lying on its lateral side; scope still in TOP -> monitor hint
  await page.evaluate(() => __app.kneePose.set('fig4')); await settle();
  P = await place();
  ax = await page.evaluate(() => __axes());
  ok(P.site === 'low' && mm(P.al, LOW) < 1 && mm(P.am, AL) < 1, `figure-of-4: AL portal in LOW (${mm(P.al, LOW).toFixed(2)} mm), AM portal in AL (${mm(P.am, AL).toFixed(2)} mm)`);
  ok(P.side < 2 && ax.med[1] > 0.999 && ax.ant[2] > 0.999, `lying on its lateral side (${P.side.toFixed(1)}° off), front of the knee toward you`);
  ok(/lying on its lateral side.*Lateral side down \(0° off\)/.test(P.text) && /Foot points to your right/.test(P.text), 'page: ' + P.text);
  await sleep(1200);   // the monitor info refreshes on the debug tick
  const mon = await page.evaluate(() => ({ cur: __app.box.cur.scope.id, warn: __app.scope.warn, line: __app.box.depthLine('scope') }));
  ok(mon.cur === 'top' && mon.warn.slice(-2).join(' ') === 'Scope: use LOW + AL' && /not a portal now/.test(mon.line), `scope left in TOP: monitor "${mon.warn.slice(-2).join(' ')}", page "${mon.line}"`);
  await pose('right', LOW.map((x, i) => x + [0, -0.3, -1][i] / Math.hypot(0.3, 1) * 0.02), [0, -0.3, -1]); await sleep(2500);
  const lw = await page.evaluate(() => ({ id: __app.box.cur.scope.id, line: __app.box.depthLine('scope'), warn: __app.box.portalWarn() }));
  ok(lw.id === 'low' && /in LOW \(AL portal\)/.test(lw.line) && lw.warn.length === 0, 'scope into LOW: ' + lw.line);

  // ---- 7. overlay: a ring on each of the 5 holes; holes not used now are grey
  await page.evaluate(() => { __app.settings.box.overlay = true; __app.S.changed(); });
  await sleep(800);
  const rg = await page.evaluate(() => Object.fromEntries(Object.entries(__app.box.rings).map(([k, r]) => [k, r.material.color.getHex()])));
  ok(Object.keys(rg).length === 5 && rg.top === 0x8a8a8a && rg.tam === 0x8a8a8a && rg.al === 0x6bff6b && rg.low === 0x35e0ff,
    `overlay rings: ${Object.entries(rg).map(([k, v]) => k + ' ' + v.toString(16)).join(', ')} (scope in LOW = cyan, TOP / TOP-AM grey)`);
  await page.evaluate(() => { __app.settings.box.overlay = false; __app.S.changed(); });

  // ---- 8. "Calibrate box" again: AL, AM, TOP, then A skips LOW and TOP-AM -> the saved optional holes are kept
  const before = await page.evaluate(() => JSON.stringify(__app.settings.box.cal.extra));
  await page.evaluate(() => __app.box.startCalibrate());
  for (const p of [AL, AM, TOP]) { await pose('right', p, [0, -0.2, -1]); await sleep(900); await press('right', 'trigger'); await sleep(1500); }
  st = await page.evaluate(() => ({ step: __app.box.step, msg: __app.box.msg }));
  ok(st.step === 'low' && /OPTIONAL LOW hole/.test(st.msg) && /A = skip \(keeps the saved one\)/.test(st.msg), 'after TOP: asks for the optional LOW hole: "' + st.msg.slice(0, 90) + '…"');
  await press('right', 'a-button');
  ok(await page.evaluate(() => __app.box.step === 'tam'), 'A = skip LOW -> asks for TOP-AM');
  await press('right', 'a-button');
  st = await page.evaluate(() => ({ step: __app.box.step, ex: JSON.stringify(__app.settings.box.cal.extra), low: !!__app.box.frame.holes.low, tam: !!__app.box.frame.holes.tam }));
  ok(st.step === 'idle' && st.ex === before && st.low && st.tam, 'A = skip TOP-AM -> done; saved LOW / TOP-AM kept (box coordinates)');

  // ---- 9. saved after reload
  await page.evaluate(() => __app.S.save());
  await page.reload();
  await start();
  await enter();
  await useSaved();
  await page.waitForFunction(() => __app.box.kneeT() && __app.kneePose.model && !__app.kneePose.moving(), null, { timeout: 30000 });
  await sleep(500);
  P = await place();
  ok(P.holes.low && P.holes.tam && P.site === 'low', `after reload: LOW + TOP-AM back, figure-of-4 on ${P.ids.al.toUpperCase()} + ${P.ids.am.toUpperCase()}`);

  // ---- 10. forget: positions go back to the front holes (figure-of-4 turned toward TOP as before)
  await page.evaluate(() => __app.box.forgetExtras()); await settle();
  P = await place();
  ok(!P.holes.low && !P.holes.tam && P.site === 'front' && /turned \d+° about the AL hole toward TOP.*Cut a LOW hole 4\.\d cm straight below AL/.test(P.text), 'Forget LOW + TOP-AM: figure-of-4 on AL + AM again, hint: "' + P.text.slice(-120) + '"');

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

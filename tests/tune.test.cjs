// Browser test for Phase 5: the desktop tune page (tune.html, js/tune.js, js/look.js) and the tuned look in the app.
// Checks: page loads with the atlas + soft tissue, scope picture lit, mouse/keys move the scope, views (never in bone),
// sliders + colour pickers drive settings and materials, a synthetic screenshot (circle found), "Match colours",
// built-in presets, Save / Load preset, screenshots kept after reload, the main page uses the look (and imports a
// preset without touching the calibration). Writes tune-*.png (scope pictures; look at them).
// If <repo>/reference-private holds screenshots (never committed), it also matches each to its view and prints the numbers.
// Run: serve the repo (python3 -m http.server 8123), then
//   node tests/tune.test.cjs <dir with pkgs/...> http://localhost:8123/tune.html
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const S = process.argv[2], PAGE = process.argv[3], MAIN = PAGE.replace(/tune\.html.*$/, 'index.html');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
  await ctx.route('https://cdn.jsdelivr.net/npm/**', r => {
    const m = new URL(r.request().url()).pathname.match(/^\/npm\/([^@]+)@([^/]+)\/(.*)$/);
    const dir = m && path.join(S, 'pkgs', `${m[1]}-${m[2]}`, 'package');
    if (!dir || !fs.existsSync(dir)) return r.continue();
    r.fulfill({ path: path.join(dir, m[3]), contentType: m[3].endsWith('.wasm') ? 'application/wasm' : 'application/javascript' });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) errors.push(m.text().slice(0, 400)); });
  page.on('dialog', d => d.accept('Test look'));
  const ready = () => page.waitForFunction(() => window.__tune && __tune.ready && __tune.parts.atlas && __tune.parts.soft.loaded, null, { timeout: 120000 });
  const T = (fn, arg) => page.evaluate(([src, arg]) => new Function('arg', `return (${src})(arg)`)(arg), [fn.toString(), arg]);
  const shot = async name => {
    const png = await page.evaluate(() => {
      const n = 384, buf = __tune.scope.snapshot(n), c = document.createElement('canvas'); c.width = c.height = n;
      const g = c.getContext('2d'), img = g.createImageData(n, n);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const s = ((n - 1 - y) * n + x) * 4; img.data.set([buf[s], buf[s + 1], buf[s + 2], 255], (y * n + x) * 4); }
      g.putImageData(img, 0, 0); return c.toDataURL('image/png');
    });
    fs.writeFileSync(path.join(S, `tune-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
  };

  // fresh start: no saved settings / screenshots; 512 px scope picture (the emulator draws slowly)
  await page.goto(PAGE);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('knee-mr-settings-v1', JSON.stringify({ optics: { res: 512 } })); });
  await page.reload();
  await ready();
  await T(() => [...__tune.refs].forEach(r => __tune.removeRef(r)));

  // ---------- loads, picture lit ----------
  await sleep(3000);
  const L0 = await T(() => ({ s: __tune.simStats(), view: document.getElementById('debug').textContent, n: document.querySelectorAll('#ctl input, #ctl button').length,
    presets: [...document.querySelectorAll('#preset option')].map(o => o.value) }));
  ok(L0.s && L0.s.lum > 0.02, `scope picture lit (mean brightness ${(L0.s.lum * 100).toFixed(1)} %)`);
  ok(/Notch \(ACL\)/.test(L0.view) && /fps/.test(L0.view), 'debug box: version, fps, starts at the notch view');
  ok(L0.n >= 25, `${L0.n} controls on the right`);
  ok(L0.presets.length === 4 && L0.presets[0] === 'Default (v9.0)', `presets: ${L0.presets.join(' | ')}`);

  // ---------- mouse + keys ----------
  const box = await page.locator('#simHit').boundingBox();
  const P0 = await T(() => ({ p: __tune.pose.p.toArray(), q: __tune.pose.q.toArray() }));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 }); await page.mouse.up();
  const P1 = await T(() => ({ p: __tune.pose.p.toArray(), q: __tune.pose.q.toArray() }));
  const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.reduce((s, x, i) => s + x * b[i], 0)))) * 180 / Math.PI;
  ok(Math.abs(angle(P0.q, P1.q) - 10) < 1 && P1.p.every((x, i) => x === P0.p[i]), `drag 40 px = look around ${angle(P0.q, P1.q).toFixed(1)}° (0.25°/px), lens stays`);
  await page.mouse.wheel(0, -100);
  await sleep(200);
  const P2 = await T(() => { const T3 = __tune.THREE, d = new T3.Vector3(0, 0, -1).applyQuaternion(__tune.pose.q); return { p: __tune.pose.p.toArray(), d: d.toArray() }; });
  const mv = P2.p.map((x, i) => (x - P1.p[i]) * 1000), along = mv.reduce((s, x, i) => s + x * P2.d[i], 0);
  ok(Math.abs(along - 0.5) < 0.01, `wheel = 0.5 mm forward along the rod (${along.toFixed(2)} mm)`);
  await page.keyboard.press('w');
  await page.keyboard.press('ArrowRight');
  await sleep(200);
  const K = await T(() => ({ p: __tune.pose.p.toArray(), post: __tune.settings.scope.postDeg }));
  ok(Math.abs(Math.hypot(...K.p.map((x, i) => x - P2.p[i])) * 1000 - 1) < 0.01 && K.post === 10, `W = 1 mm forward, → = light post +10° (${K.post}°)`);
  await T(() => { __tune.settings.scope.postDeg = 0; __tune.S.changed(); });

  // ---------- views: lens in the joint, never in bone ----------
  const vres = [];
  for (const [i, name] of (await T(() => __tune.VIEWS.map(v => v.name))).entries()) {
    await T(i => __tune.setView(__tune.VIEWS[i]), i);
    await sleep(2500);
    const v = await T(() => ({ mm: __tune.scope.lensMM, out: __tune.scope.outside, lum: __tune.simStats().lum }));
    vres.push(`${name}: lens ${v.mm.toFixed(1)} mm from bone, brightness ${(v.lum * 100).toFixed(0)} %`);
    ok(v.mm > 0.3 && !v.out && v.lum > 0.02, `view "${name}": lens ${v.mm.toFixed(1)} mm off bone, in the joint, lit`);
    await shot('view-' + name.replace(/\W+/g, '-').toLowerCase());
  }

  // ---------- sliders, colour pickers -> settings, monitor, materials ----------
  const setInput = (k, v) => page.evaluate(([k, v]) => { const el = document.querySelector(`#ctl input[data-k="${k}"]`); el.value = v; el.dispatchEvent(new Event('input')); }, [k, v]);
  await setInput('look.warm', 50); await setInput('look.tint', -30); await setInput('look.satPct', 130); await setInput('look.contrastPct', 80);
  await setInput('look.vignettePct', 20); await setInput('look.fillPct', 40); await setInput('look.falloff', 1.5); await setInput('look.detailPct', 150);
  await setInput('look.filmPct', 0); await setInput('look.cartilage', '#e0d080'); await setInput('look.synovium', '#ff0000'); await setInput('optics.hazePct', 70);
  const U = await page.evaluate(async () => {
    const o = await import('./js/optics.js'), l = await import('./js/look.js'), u = __tune.scope.screen.material.uniforms, p = __tune.parts;
    const g = l.camGains(50, -30), syn = p.soft.own.synovium.uSyn.value;
    return { wb: u.wb.value.toArray().every((x, i) => Math.abs(x - g[i]) < 1e-6), sat: u.sat.value, con: u.contrast.value, vig: u.vig.value,
      fill: o.OPT_U.uFill.value, fall: o.OPT_U.uFallExp.value, det: o.OPT_U.uDetail.value, haze: o.OPT_U.uHaze.value,
      cart: '#' + p.atlasMeshes.femoral_cartilage.material.color.getHexString(), cc: p.atlasMeshes.femoral_cartilage.material.clearcoat,
      syn: [syn.r, syn.g, syn.b], name: __tune.settings.look.name, sel: document.getElementById('preset').value };
  });
  ok(U.wb && U.sat === 1.3 && U.con === 0.8 && Math.abs(U.vig - 0.2) < 1e-9, 'camera sliders drive the monitor (white balance, saturation, contrast, dark edge)');
  ok(U.fill === 0.4 && U.fall === 1.5 && U.det === 1.5 && U.haze === 0.7, 'fill light, fall-off power, detail, haze sliders drive the shaders');
  ok(U.cart === '#e0d080' && U.cc === 0, `cartilage colour picker + wet film 0 % (colour ${U.cart}, clear coat ${U.cc})`);
  ok(U.syn[0] > 0.9 && U.syn[1] < 0.01 && U.syn[2] < 0.01, 'synovium colour picker drives the soft tissue');
  ok(U.name === 'Custom' && U.sel === 'Custom', 'a changed look is called "Custom"');
  await sleep(2000);
  await shot('sliders');
  ok(await T(() => new Promise(r => setTimeout(() => r(__tune.simStats().lum > 0.01), 500))), 'picture still drawn after all slider changes');

  // ---------- built-in preset, reset ----------
  await page.selectOption('#preset', 'SD camera, olive');
  const B = await T(() => ({ ...__tune.settings.look, light: __tune.settings.scope.lightPct }));
  ok(B.name === 'SD camera, olive' && B.warm === 40 && B.tint === 52 && B.fillPct === 35 && B.light === 80 && B.cartilage === '#f4f3ee',
    'built-in "SD camera, olive": camera colour + fill + brightness set, tissue colours back to default');
  await page.click('#btnReset');
  ok(await T(() => __tune.settings.look.name === 'Default (v9.0)' && __tune.settings.look.warm === 0 && __tune.settings.scope.lightPct === 100), 'Reset look = default (v9.0)');

  // ---------- a synthetic screenshot: circle found, Match colours ----------
  const synth = path.join(S, 'tune-synthetic-screenshot.png');
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 540; c.height = 1000;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 540, 1000);
    g.fillStyle = '#060606'; g.fillRect(0, 200, 540, 560);
    const gr = g.createRadialGradient(270, 480, 10, 270, 480, 262);
    gr.addColorStop(0, '#c4bd84'); gr.addColorStop(0.6, '#9e9862'); gr.addColorStop(1, '#55502f');   // olive, darker edge
    g.fillStyle = gr; g.beginPath(); g.arc(270, 480, 262, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#000'; g.font = 'bold 80px sans-serif'; g.fillText('A', 240, 400);
    g.fillRect(40, 820, 300, 14);
    return c.toDataURL('image/png');
  });
  fs.writeFileSync(synth, Buffer.from(dataUrl.split(',')[1], 'base64'));
  await page.setInputFiles('#fileRef', synth);
  await page.waitForFunction(() => __tune.refs.length === 1 && __tune.cur, null, { timeout: 20000 });
  const F = await T(() => ({ ...__tune.cur.fit, found: __tune.cur.found, st: document.getElementById('status').textContent }));
  ok(F.found && Math.abs(F.cx - 270) < 2 && Math.abs(F.cy - 480) < 2 && Math.abs(F.R - 262) < 2.5,
    `synthetic screenshot: round picture found at ${F.cx.toFixed(1)}, ${F.cy.toFixed(1)}, radius ${F.R.toFixed(1)} px (true 270, 480, 262)`);
  await T(() => __tune.setView(__tune.VIEWS[1]));
  await sleep(3000);
  const before = await T(() => ({ s: __tune.simStats(), r: __tune.refStats() }));
  const M = await T(() => __tune.match(5, 3500));
  await sleep(1500);
  const after = await T(() => ({ s: __tune.simStats(), r: __tune.refStats(), name: __tune.settings.look.name }));
  const ratio = s => [s.mean[0] / s.mean[1], s.mean[2] / s.mean[1]], err = (s, r) => Math.max(...ratio(s).map((x, i) => Math.abs(Math.log(x / ratio(r)[i]))));
  console.log(`   match: ${JSON.stringify(M)}; colour error ${err(before.s, before.r).toFixed(2)} -> ${err(after.s, after.r).toFixed(2)}, brightness ${before.s.lum.toFixed(3)} -> ${after.s.lum.toFixed(3)} (screenshot ${after.r.lum.toFixed(3)})`);
  ok(err(after.s, after.r) < 0.08 && err(after.s, after.r) < err(before.s, before.r) / 3, 'Match colours: scope colour ratios within 8 % of the screenshot');
  ok(Math.abs(Math.log(after.s.lum / after.r.lum)) < 0.2 && M.warm > 0 && M.tint > 0, `brightness within 20 %; olive -> warm ${M.warm}, green ${M.tint}`);
  await shot('matched-synthetic');

  // ---------- Save preset (download) / Load preset ----------
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnSave')]);
  const file = path.join(S, 'tune-preset.json');
  await dl.saveAs(file);
  const pj = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(pj.kind === 'knee-scope-look' && pj.look.name === 'Test look' && pj.look.warm === M.warm && !pj.calib && !pj.reg && !pj.rod,
    `Save preset: ${dl.suggestedFilename()} holds the look only (name "${pj.look.name}")`);
  await page.click('#btnReset');
  await page.setInputFiles('#filePreset', file);
  await page.waitForFunction(() => __tune.settings.look.name === 'Test look', null, { timeout: 20000 }).catch(() => {});   // slow emulator
  ok(await T(w => __tune.settings.look.name === 'Test look' && __tune.settings.look.warm === w, M.warm), 'Load preset: the saved look is back');

  // ---------- screenshots + settings kept after reload ----------
  await page.reload();
  await ready();
  await page.waitForFunction(() => __tune.refs.length === 1, null, { timeout: 20000 }).catch(() => {});
  const R2 = await T(() => ({ n: __tune.refs.length, fit: __tune.cur && __tune.cur.fit, name: __tune.settings.look.name }));
  ok(R2.n === 1 && Math.abs(R2.fit.cx - F.cx) < 1e-6 && R2.name === 'Test look', `after reload: the screenshot (with its circle) and the look are kept in this browser (${R2.n} screenshot, look "${R2.name}")`);
  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));

  // ---------- your screenshots (reference-private, if present): match each at its view ----------
  const refDir = path.join(__dirname, '..', 'reference-private');
  const VIEW_OF = { 'lateral-compartment': 2, 'medial-compartment': 1, 'notch-acl-hd': 0, 'notch-acl-pcl': 0 };
  const own = fs.existsSync(refDir) ? fs.readdirSync(refDir).filter(f => /\.(jpe?g|png)$/i.test(f) && VIEW_OF[f.replace(/\.\w+$/, '')] !== undefined) : [];
  if (own.length) {
    await T(() => [...__tune.refs].forEach(r => __tune.removeRef(r)));
    await page.setInputFiles('#fileRef', own.map(f => path.join(refDir, f)));
    await page.waitForFunction(n => __tune.refs.length === n && /added|not found/.test(document.getElementById('status').textContent), own.length, { timeout: 60000 });
    for (const f of own) {
      await T(([f, v]) => { __tune.applyPreset({ look: { fillPct: 35 } }); __tune.select(__tune.refs.find(r => r.name === f)); __tune.setView(__tune.VIEWS[v]); }, [f, VIEW_OF[f.replace(/\.\w+$/, '')]]);
      await sleep(3000);
      const m = await T(() => __tune.match(5, 3500));
      const st = await T(() => ({ s: __tune.simStats(), r: __tune.refStats(), found: __tune.cur.found }));
      console.log(`   ${f}: circle ${st.found ? 'found' : 'NOT found'}; match ${JSON.stringify(m)}; colour error ${err(st.s, st.r).toFixed(2)}`);
      await shot('own-' + f.replace(/\.\w+$/, ''));
    }
    await T(() => [...__tune.refs].forEach(r => __tune.removeRef(r)));
  } else console.log('   (no reference-private screenshots: skipped)');

  // ---------- the main page uses the tuned look, and imports a preset without touching the calibration ----------
  await T(() => { __tune.applyPreset({ look: { name: 'Main check', cartilage: '#d0c090', warm: 25, tint: 10 } }); });
  await sleep(500);
  const main = await ctx.newPage();
  main.on('pageerror', e => errors.push('main: ' + e.message));
  await main.goto(MAIN);
  await main.waitForFunction(() => document.getElementById('loading').hidden && __app.parts.atlas && __app.parts.soft.loaded, null, { timeout: 120000 });
  await sleep(500);
  const A = await main.evaluate(async () => {
    const l = await import('./js/look.js'), u = __app.scope.screen.material.uniforms, g = l.camGains(25, 10);
    __app.menu.setTab('optics');
    return { cart: __app.parts.atlasMeshes.femoral_cartilage.material.color.getHexString(), wb: u.wb.value.toArray().every((x, i) => Math.abs(x - g[i]) < 1e-6),
      name: __app.settings.look.name, label: __app.panel.items.some(i => typeof i.label === 'function' && /Look: Main check/.test(i.label())) };
  });
  ok(A.cart === 'd0c090' && A.wb && A.name === 'Main check', 'main app (headset scope) uses the tuned look: cartilage colour + camera colour');
  ok(A.label, 'headset Optics tab shows "Look: Main check"');
  await main.evaluate(() => { Object.assign(__app.settings.calib, { hasTip: true, tipM: [0.01, 0.02, -0.15], tipRmsMM: 0.7 }); __app.S.changed(); });
  await sleep(2500);   // the start-up status line ("Enter MR needs…") comes first
  await main.setInputFiles('#fileImport', file);
  await main.waitForFunction(() => /imported/.test(document.getElementById('status').textContent), null, { timeout: 10000 }).catch(() => {});
  const I = await main.evaluate(() => ({ name: __app.settings.look.name, tip: __app.settings.calib.tipM, st: document.getElementById('status').textContent }));
  ok(I.name === 'Test look' && I.tip[2] === -0.15 && /Scope look "Test look" imported/.test(I.st), `main page Import JSON of a preset: "${I.st}"`);
  ok(errors.length === 0, 'no page errors (main page)' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await main.evaluate(() => localStorage.clear());

  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();

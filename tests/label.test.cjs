// Browser test for the label tool (label.html, session 5a), at phone size.
// Run: serve the repo (python3 -m http.server 8123), then
//   node tests/label.test.cjs <dir with pkgs/three-0.176.0, pkgs/three-mesh-bvh-0.9.1> http://localhost:8123/label.html
// Pictures (label-*.png) are written into that dir.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const S = process.argv[2], PAGE = process.argv[3];
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 880 }, acceptDownloads: true });
  await ctx.route('https://cdn.jsdelivr.net/npm/**', r => {
    const m = new URL(r.request().url()).pathname.match(/^\/npm\/([^@]+)@([^/]+)\/(.*)$/);
    r.fulfill({ path: path.join(S, 'pkgs', `${m[1]}-${m[2]}`, 'package', m[3]), contentType: 'application/javascript' });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const loaded = () => page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60000 });
  const counts = () => page.evaluate(() => { const c = new Array(16).fill(0); for (const x of __label.labels) c[x]++; return c; });

  await page.goto(PAGE);
  await loaded();
  const n = await page.evaluate(() => __label.n);
  let c = await counts();
  ok(n === 31260, `scan loaded: ${n} triangles`);
  ok(c[1] > 3000 && c[2] > 1000 && c[9] > 5000, `auto guess: femur ${c[1]}, tibia ${c[2]}, rubber? ${c[9]}, bone? ${c[8]}, ignore ${c[0]}`);
  await page.screenshot({ path: path.join(S, 'label-phone.png') });

  // centre of the scan on screen (a point that hits the mesh)
  const box = await page.evaluate(() => {
    for (let k = 0; k < 400; k++) {
      const x = 80 + (k % 20) * 13, y = 250 + Math.floor(k / 20) * 13;
      if (__label.hitAt(x, y)) return { x, y };
    }
    return null;
  });
  ok(!!box, 'found a spot on the scan to paint');

  // ---------- brush ----------
  await page.click('#mBrush');
  await page.evaluate(() => __label.setLabel(7));            // PCL
  await page.fill('#size', '8'); await page.dispatchEvent('#size', 'input');
  const before = (await counts())[7];
  await page.mouse.move(box.x, box.y); await page.mouse.down();
  await page.mouse.move(box.x + 25, box.y + 10, { steps: 6 }); await page.mouse.up();
  const after = (await counts())[7];
  ok(after > before, `brush paints PCL (${after - before} triangles)`);
  await page.click('#bUndo');
  ok((await counts())[7] === before, 'Undo takes the stroke back');

  // ---------- fill ----------
  await page.click('#mFill');
  const tapped = await page.evaluate(b => { const h = __label.hitAt(b.x, b.y); return h ? __label.labels[h.tri] : -1; }, box);
  const sameBefore = (await counts())[tapped];
  await page.evaluate(() => __label.setLabel(3));            // patella
  await page.mouse.click(box.x, box.y);
  c = await counts();
  ok(c[3] >= 50 && c[tapped] < sameBefore, `fill: one tap renames a connected area (${c[3]} triangles from label ${tapped})`);
  await page.click('#toggle');                               // tools away for a clean picture
  await page.screenshot({ path: path.join(S, 'label-fill.png') });
  await page.click('#toggle');

  // ---------- export, reload, import ----------
  page.once('dialog', d => d.accept());                      // "still to name" question
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bExport')]);
  const file = path.join(S, 'label-export.json');
  await dl.saveAs(file);
  const exp = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(exp.kind === 'knee-open-labels' && exp.triangles === n && exp.labels.length === n && exp.counts.Patella === c[3],
    'Export JSON: one character per triangle, counts included');
  await page.waitForTimeout(600);                            // autosave
  await page.reload();
  await loaded();
  ok((await counts())[3] === c[3], 'labels are still there after a reload');
  page.once('dialog', d => d.accept());
  await page.click('#bAuto');
  ok((await counts())[3] === 0, '"Auto again" goes back to the automatic guess');
  await page.setInputFiles('#file', file);
  await page.waitForFunction(n3 => { const c = new Array(16).fill(0); for (const x of __label.labels) c[x]++; return c[3] === n3; }, c[3], { timeout: 5000 }).catch(() => {});
  ok((await counts())[3] === c[3], 'Import JSON brings the labels back');
  // ---------- new labels (ids 10–14 are letters in the file) + an older digits-only file ----------
  await page.click('#mBrush');
  await page.evaluate(() => __label.setLabel(14));          // Fat pad
  await page.mouse.move(box.x, box.y); await page.mouse.down();
  await page.mouse.move(box.x + 15, box.y + 5, { steps: 4 }); await page.mouse.up();
  const fat = (await counts())[14];
  page.once('dialog', d => d.accept());
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#bExport')]);
  const file2 = path.join(S, 'label-export2.json');
  await dl2.saveAs(file2);
  const exp2 = JSON.parse(fs.readFileSync(file2, 'utf8'));
  ok(fat > 0 && exp2.counts['Fat pad'] === fat && (exp2.labels.match(/e/g) || []).length === fat, `new label "Fat pad" painted and exported (${fat} triangles, letter "e")`);
  const old = JSON.parse(fs.readFileSync(file, 'utf8'));
  old.labels = old.labels.replace(/[a-z]/g, '0');           // like a file from before the new labels
  fs.writeFileSync(path.join(S, 'label-old.json'), JSON.stringify(old));
  await page.setInputFiles('#file', path.join(S, 'label-old.json'));
  await page.waitForTimeout(500);
  ok((await counts())[14] === 0 && (await counts())[3] === c[3], 'an older labels file (digits only) still imports');
  await page.setInputFiles('#file', file2);
  await page.waitForTimeout(500);
  ok((await counts())[14] === fat, 'the file with the new label imports back');
  await page.screenshot({ path: path.join(S, 'label-tools.png') });

  // ---------- the outside scan (knee.glb, patella in place) ----------
  await page.goto(PAGE + '?scan=knee');
  await loaded();
  const nk = await page.evaluate(() => __label.n);
  ok(nk === 40178 && /OUTSIDE/.test(await page.textContent('#title')), `outside scan opens: knee.glb, ${nk} triangles`);
  await page.click('#mFill');
  await page.evaluate(() => __label.setLabel(10));          // Patellar tendon
  const kb = await page.evaluate(() => { for (let k = 0; k < 400; k++) { const x = 80 + (k % 20) * 13, y = 250 + Math.floor(k / 20) * 13; if (__label.hitAt(x, y)) return { x, y }; } return null; });
  await page.mouse.click(kb.x, kb.y);
  page.once('dialog', d => d.accept());
  const [dl3] = await Promise.all([page.waitForEvent('download'), page.click('#bExport')]);
  ok(dl3.suggestedFilename() === 'knee_labels.json', `outside scan exports ${dl3.suggestedFilename()}`);
  await page.goto(PAGE);
  await loaded();
  ok((await counts())[14] === fat, 'inside scan labels are kept separately (switching scans does not mix them)');

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' / ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

# Progress

**Status (28 Nov 2026, end of session): v5.5 on main.** Sessions 1–4 done. Session 5a built: 13 inside parts from both
label files (femur 0.73 mm, tibia+fibula 0.54 mm, patella 1.29 mm), label tool for both scans, Photo view, scope tip
stops at surfaces. Waiting for the user's Quest test of v5.5; then Session 5b (arthroscopic look).
Note: this file lives in the repo root (PROGRESS.md), there is no docs/ folder.

## Session 1 — skeleton + rod: DONE (v1.1)
Orbit viewer of knee.glb (98 × 150 × 187 mm, 40k triangles); MR passthrough; virtual rod on the right grip;
headset panel (left laser); debug box; settings in localStorage + Export/Import JSON. Works on the real Quest 3.

## Session 2 — rod calibration: DONE (v2.0)
Tip by pivot (bottle cap), direction by spin (tube), wander test, One Euro smoothing.
Real Quest 3: tip 2.04 mm RMS (target < 1.5), direction 1.47°, wander max 2.5 mm (target < 2). Accepted for now.

## Session 3 — landmark picking + registration: BUILT (v3.0, 27 Nov 2026)
**Built**
- Page box "Landmarks on the scan": press 1–7, tap the pencil dot on the 3D knee; ruler scale check (dot 1 → 2 vs 50 mm).
- Headset tab "Register": touch dots with the tip + right trigger (0.5 s average, refused if it moves > 1.5 mm);
  Horn rigid fit (no scaling); error per dot, RMS, worst dot, scan size check; redo / skip / start over.
- Live "Tip to bone surface: x.x mm" readout. Surface refine (ICP, dots kept at 20 % weight), keep or discard.
- Knee look off / see-thru / solid. Fit saved + Quest persistent anchor to restore it next MR session.
- New: js/landmarks.js, js/registration.js, js/regmath.js, three-mesh-bvh 0.9.1 (CDN).

**Tested (container only)**
- regmath.test: 1 mm dot noise → pose within 0.6 mm; ICP 3 mm / 2° off → 0.12 mm; refine beats noisy dots (0.65 vs 1.21 mm).
- reg.test (IWER Quest 3 emulator): 29/29 pass — 7-dot RMS 0.5 mm, knee within 0.3 mm of truth, refine 1.7 → 0.3 mm,
  anchor restores the knee in a new MR session, reload / export / import OK. Session 2 tests still pass.
- Real Quest 3: NOT yet tested.

**Open problems**
- Anchor restore on the real Quest Browser is unproven (emulator only).
- "Hold still" limit 1.5 mm (STILL_MM in js/registration.js) may be too strict for a real hand.
- Dot RMS (fiducial error) is not the error inside the joint; measure that in step 8.
- Femur + tibia treated as one rigid piece: if they move on the board, register again.
- Tip calibration 2.04 mm RMS adds directly to registration error; recalibrate if the dot errors are high.

## Session 4 — arthroscope view on a virtual OR monitor: DONE (v4.0, 27 Nov 2026), tested on the real Quest 3
**Built** (new js/scope.js, panel tab "Scope")
- Camera on the calibrated rod tip, 30° lens (button: 30° / 70° / 0°). Right thumbstick X turns the light post
  (120°/s, clock-hour readout, saved). Image "up" stays with the controller, like the camera head.
- Lens looks AWAY from the light post by default; panel button flips it (scopes differ — check yours).
- Scope sees only its own copy of the scan, lit only by a spot light from the tip (room lights do not reach it).
- Fisheye picture (FOV 100°, slider 60–120°), round black mask, vignetting, notch at the light post side.
  Sliders: field of view, light (20–300 %), monitor width (300–1200 mm).
- OR monitor (600 mm wide): appears 1 m in front of you; move it with the left laser + hold LEFT grip; "Monitor here".
  Saved next to the registered knee (comes back with it), else in the room. Corner text: lens, post, FOV,
  tip → bone mm; warnings (rod not calibrated, knee not registered, rod not tracked).
- Right trigger / A do nothing on the Scope tab (no accidental calibration).

**Tested (container only)**
- scope.test (IWER Quest 3 emulator): 20/20 pass — camera on the tip (0.000 mm), view 30.00° off the rod axis,
  stick right turns the post clockwise and the view turns the same angle, away/toward switch flips the view,
  lit bone vs black empty space, light slider works, monitor grab moves it and saves it, back at the same place
  (0.00 mm) after exit + re-enter, settings survive reload + Export JSON.
- Session 2 + 3 tests still pass (they switch the scope off: the software emulator runs ~10 fps with it on).
- Real Quest 3: tested by the user, works (28 Nov 2026).

**Open problems**
- The scan is the outside of the dry Sawbones: the joint space inside may be poorly captured by the photo scan.
- Field of view 100° is a guess; set it to match your real scope (in water it looks narrower).
- If the tip goes into the scan (registration error), the view shows the bone from the inside.

## Session 5a — inside parts from the second scan: BUILT (v5.0, 28 Nov 2026)
Second scan `models/knee_open.glb` (same knee, patella pushed aside, orange rubber menisci/ACL/PCL; 31,260 triangles).
**Built**
- `label.html` (phone): one label per triangle — Femur, Tibia, Patella, Medial/Lateral meniscus, ACL, PCL, Ignore.
  Automatic first guess from the photo colour (orange = "Rubber?", pale = bone; the two biggest bone pieces = Femur,
  Tibia). Brush (1–20 mm), Fill (one tap names a connected area), Undo, photo/label mix, saved in the browser,
  Export / Import `knee_open_labels.json`.
- `tools/parts/build.mjs` (Node, dev only): split by labels; femur and tibia EACH matched to their own piece of
  knee.glb (24 starting turns + trimmed ICP) with ONE shared size factor; menisci move with the tibia;
  ACL/PCL (and auto "rubber") bend between femur and tibia; patella put back where knee.glb shows its front
  (multi-start ICP; fails → sliders). Writes `models/parts/*.glb` in knee.glb's frame + `manifest.json`.
- App: the scope shows the parts instead of the plain bone (simple colours). Panel tab "Parts": show/hide each part,
  "Scope shows: parts / plain bone", "Parts in room" (overlay to check the fit), patella sliders (move ±30 mm,
  turn ±45°, room axes, saved). Page box "Inside parts" with the fit numbers and "Show parts on the knee".

**Results on the real scans (AUTOMATIC labels, until the user's labels arrive)**
- Femur: median 0.69 mm (RMS 0.77 mm of the best 70 %), tibia: median 0.54 mm (RMS 0.63 mm).
  Best start clearly better than the next (femur 1.52 vs 3.22 mm, tibia 1.60 vs 3.95 mm).
- Second scan was 3.0 % too small → corrected (size factor 1.0305).
- IMPORTANT: in the second scan the tibia sat 17.3° (14.9 mm) differently to the femur than in knee.glb, although
  the knee was meant to be fixed. So femur and tibia were placed separately (each follows knee.glb).
- Patella: not done yet (needs the user's Patella label).

**Tested (container only)**
- parts.test.mjs (synthetic, knee.glb moved by known amounts): size 1.0294 found (true 1.0300), femur 0.08 mm,
  tibia 0.11 mm, pushed-aside patch put back 0.11 mm, split keeps every triangle once. All pass.
- label.test (phone size): 11/11 — auto guess, brush, undo, fill, export, reload, auto again, import.
- parts.test.cjs (IWER): 12/12 — parts load, scope sees parts not plain bone, hide → dark, plain-bone switch,
  monitor line, trigger quiet on Parts tab, patella sliders move 10.00 mm / turn 20° about its centre, saved.
- mr / reg / scope tests still pass.

**Open problems**
- Labels are automatic: rubber is one piece; femur/tibia guessed. Needs the user's labels, then re-run the build.
- Knee moved 17° between the two scans: check the knee on the board is still where knee.glb (registration) has it.
- Ligaments are bent by a simple blend between the two bone fits; check they look right in the scope.
- Shading shows facets at texture seams (5b will improve the look).

## Session 5a update — user's labels used: v5.1 (28 Nov 2026)
- Labels from label.html (`models/knee_open_labels.json`): femur 9962, tibia 4198, patella 1103, medial meniscus 1222,
  lateral meniscus 1151, ACL 422, PCL 209 triangles. Still unnamed (treated as Ignore): Rubber? 10822, Bone? 1311.
- Build now drops small stray bits of a part (< 20 % of its main piece): ACL 78 triangles (a 12 mm patch away from
  the notch), lateral meniscus 4.
- Femur: median 0.85 mm (RMS 0.86), tibia: median 0.93 mm (RMS 1.11). Size corrected +3.7 %.
  Knee moved 16.6° (14.7 mm) between the two scans → femur and tibia placed separately (confirmed again).
- Patella: placed automatically. New search: patella-sized windows of knee.glb's "missing" surface within 35 mm of
  the femur (its gap joined a bigger missing area before). RMS 1.15 mm, 80 % within 2 mm, back of the patella
  4.8 mm from the femur (not flipped). Three best windows agree (1.15–1.29 mm).
- Tests: parts.test.cjs 12/12 with the real 7 parts (sliders move 10.00 mm, turn 20°, saved); scope.test passes.

## Session 5a update 2 — five more labels: v5.2 (28 Nov 2026)
- New labels in label.html: Patellar tendon, MCL, LCL, Capsule, Fat pad (15 labels; buttons: real parts first,
  "Bone?"/"Rubber?" last). Labels file: ids 10–14 are letters a–e; older digits-only files still import.
- build.mjs makes up to 12 parts. Soft parts follow the bones they join (each point weighted by 1 / distance to
  each bone): MCL, LCL, ACL, PCL = femur + tibia; patellar tendon = patella (put back) + tibia;
  capsule and fat pad = femur + tibia + patella. MCL/LCL also help the patella search.
- Panel "Parts" tab: 12 on/off buttons (4 per row, short names).
- Tested: label.test 14/14 (incl. new label export/import, old file import), parts.test.cjs with a 12-part test
  build, parts.test.mjs. The current models/parts are unchanged (user's labels have no new labels yet).

## Session 5a update 3 — 11 parts from the user's 3rd labels: v5.3 (28 Nov 2026)
- Labels v3: fibula left as "Bone?" (not shown, not used for the fit; outside the joint anyway). Fat pad not labelled.
- Fit uses only the bone-coloured (pale) triangles inside the Femur/Tibia labels (rubber on a labelled bone made the
  fit worse: 1.24 / 1.36 mm). Now femur median 0.69 mm, tibia 0.62 mm; size +3.7 %; knee moved 17.0° between scans.
- Patella placed automatically: RMS 0.87 mm, 87 % within 2 mm.
- Stray bits: left out only if small (< 20 % of the main piece AND < 15 mm across) AND > 5 mm away. A 35 mm medial
  meniscus strip 11.5 mm from the main piece is kept. Dropped: LCL 98 triangles (14 specks), ACL 1, tendon 1.
- Soft parts follow the bones by distance measured ALONG the part (from where it touches each bone), weight 1/d².
- Patellar tendon: the loose part of the band (> 8 mm from knee.glb's surface after placing) is left out:
  2406 of 4410 triangles; the patella-to-tibia part stays.
- Parts: femur, tibia, patella, medial/lateral meniscus, ACL, PCL, patellar tendon, MCL, LCL, capsule (11).
- Tests: parts.test.cjs with the 11 real parts, parts.test.mjs: all pass.

## Session 5a update 4 — fibula, both scans labelled, Photo view, scope stops at surfaces: v5.4 (28 Nov 2026)
- **Fibula** label (id 15, letter "f"): its own part, moves with the tibia.
- **Label tool, two scans:** `label.html` = inside scan (knee_open.glb) → `knee_open_labels.json`;
  `label.html?scan=knee` (button "Switch to outside scan") = knee.glb, patella in place → `knee_labels.json`.
  Labels on knee.glb are used by the build as anatomical targets: Femur/Tibia (+Fibula) = fit targets; Patella = the
  patella part is fitted straight onto it; Patellar tendon = the inside-scan tendon is fitted onto it
  (rigid fit, then a smooth local nudge; keeps what lies within 8 mm of the label).
- **Brush** now paints only the touched surface and what is joined to it within the brush size (before: everything
  inside the brush sphere, e.g. the bone under a thin rubber sheet, or the far side of a thin part).
- **Scope tip stops at surfaces:** it follows the real tip but never passes through any part the scope shows; it stops
  1.5 mm before the surface and slides along it. Monitor shows "TOUCHING" and the right controller buzzes.
  The rod drawn in the room still follows the real rod. Each part has a BVH for this.
- **Photo view** (Parts tab "Scope view: colours / PHOTO"): the parts with the inside scan's own photo (one shared
  texture in memory). Replaces the old "plain bone" (knee.glb outside surface, which showed the inside of the shell).
- Bug fixed in tools/parts: building a BVH re-ordered knee.glb's triangle list in place, which would have scrambled
  labels made on knee.glb (automatic path was not affected).
- Tests: label.test 17/17 (incl. outside scan, separate storage); parts.test.cjs (real 11 parts): Photo view,
  real tip pushed 10 mm into bone → scope tip 1.40 mm off the surface, outside; slides 1.45 mm off; pulled back 0.00 mm.
  Build with test knee.glb labels: patella onto label 0.61 mm, tendon 2.37 mm, femur/tibia 0.69/0.66 mm.
- The current models/parts use the user's labels v3 (no Fibula label yet, no knee.glb labels yet).

## Session 5a update 5 — 13 parts from BOTH label files: v5.5 (28 Nov 2026)
- Labels: inside scan v4 (Fibula 908 triangles) + first knee.glb labels (femur, tibia, fibula, patella, patellar tendon,
  MCL, LCL, fat pad, some meniscus/ACL/PCL).
- Fit targets = the user's knee.glb femur and tibia + fibula: femur median 0.73 mm, tibia+fibula 0.54 mm
  (90th percentile 5.2 mm, was 13 mm). Size +3.4 %. Knee moved 17.4° between the scans (bones placed separately).
- Patella fitted onto the knee.glb Patella label: 1.29 mm, 78 % within 2 mm (back 6.6 mm from the femur).
- Outside structures fitted onto their knee.glb labels: patellar tendon 1.54 mm, MCL 0.12 mm, LCL 0.26 mm.
- Parts labelled only on knee.glb come straight from it with knee.glb's photo: fat pad (495 triangles).
  Parts manifest says which scan's photo each part uses; the app shares one photo texture per scan.
- 13 parts: femur, tibia, fibula, patella, medial/lateral meniscus, ACL, PCL, patellar tendon, MCL, LCL, capsule, fat pad.
- Tests: parts.test.cjs with the 13 parts: all pass (Photo view; scope tip 1.41 mm outside the bone).

## Next step
1. On the Quest (v5.5): scope the joint; Parts tab → Scope view colours / PHOTO; push against bone (TOUCHING);
   "Parts in room" to check the fit. Report anything misplaced (which part, where).
2. Then Session 5b: arthroscopic look (wet tissue, colours, fluid). Read SPEC.md Step 5 only.

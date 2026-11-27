# Progress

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

## Session 4 — arthroscope view on a virtual OR monitor: BUILT (v4.0, 27 Nov 2026)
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
- Real Quest 3: NOT yet tested. Frame rate with the extra scope render is unknown (watch FPS, target ≥ 72).

**Open problems**
- The scan is the outside of the dry Sawbones: the joint space inside may be poorly captured by the photo scan.
- Field of view 100° is a guess; set it to match your real scope (in water it looks narrower).
- If the tip goes into the scan (registration error), the view shows the bone from the inside.

## Next step
1. On the real Quest: test sessions 3 and 4. Report: FPS with the scope on, does the monitor view follow the rod
   smoothly, light post direction feels right (stick right = clockwise), lens away/toward the post matches your scope,
   monitor stays put after exit + re-enter MR. (Session 3 checks from before still pending.)
2. Fix anything found, then Session 5: soft tissue (Open Knee(s)). Read SPEC.md Step 5 only.

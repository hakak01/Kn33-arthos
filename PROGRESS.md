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

## Next step
1. On the real Quest, test session 3 and report: dot RMS + worst dot, scale check, tip-to-bone on 4–5 bare spots
   (not dots), surface refine before → after, and whether the knee comes back after exit + re-enter MR.
2. Fix anything found, then Session 4: arthroscope view on a virtual OR monitor
   (30° lens turned by right thumbstick X, fisheye, round mask, light from the tip). Read SPEC.md Step 4 only.

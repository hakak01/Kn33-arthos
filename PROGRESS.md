# Progress

## Session 1 — skeleton + rod: DONE (app v1.1, 27 Nov 2026)

**Built**
- index.html + js/ modules, Three.js r176 from CDN, GitHub Pages (main, root). Scan moved to `models/knee.glb`.
- Outside MR: orbit viewer of the knee (98 × 150 × 187 mm, 40,178 triangles).
- MR (immersive-ar passthrough): 4 mm virtual rod on the RIGHT grip.
- Headset panel, used with the LEFT laser + trigger:
  - 6 sliders with −/+ buttons: Length, Turn, Tilt, Shift X/Y/Z.
  - Buttons: Reset rod, Knee on/off, Controllers on/off, Exit MR.
- Controls in MR: X = bring the panel to you; hold B/Y for 1 s = exit.
- Debug (page + panel): FPS, controller and rod-tip positions in mm, rod length and its source, knee size, version.
- Settings saved in localStorage; Export/Import JSON.
- Rod defaults (user's own fit): Length 165 mm, Turn −10°, Tilt −15°, Shift X 28 mm, Shift Y/Z 0.
  Length = landmarks.txt (120 mm from the controller front) + 45 mm (grip point to front).

**Tested**
- Headless browser + Meta IWER Quest 3 emulator: all checks pass. These cover:
  - load and orbit; sliders, save, reload, reset, export, import
  - enter MR and passthrough; both hands found; laser presses panel buttons
  - Exit button and hold-B exit; landmarks.txt length is read
- Real Quest 3 (user): works. The rod overlapped the real rod after adjusting Turn, Tilt, Shift and Length.

**Open problems**
- The rod fit is by eye only; the tip error in mm is not known yet.
- Changes to landmarks.txt are ignored once a browser has saved settings (press Reset rod).
- The knee in MR is not registered (it floats, for a size check only).
- The panel's readability and the FPS on the real headset have not been reported yet.

## Session 2 — rod tip + rod direction calibration: BUILT (app v2.0, 27 Nov 2026)

**Built**
- Rod is now clamped obliquely; its tip and direction are measured, not set by eye.
- Headset panel has 3 tabs: **Calibrate** (big step-by-step text) | **Smoothing** | **Manual rod** (old sliders, fallback).
- Buttons: right trigger = start/stop recording; A = accept / next. Thumbstick untouched (light post). Vibration on start, at 10 s, on stop.
- Step 1 Rod tip (pivot): tip in a bottle cap, swing a cone ~10 s. Least squares + one outlier pass. Shows RMS mm
  (good < 1.5), samples, swing angle. Rejects swing < 15°, < 200 samples, RMS > 5 mm.
- Step 2 Rod direction (spin): rod in a short still tube, twist ~10 s. Axis through the calibrated tip. Shows error in degrees,
  twist range, "tip off the axis" mm. Rejects twist < 60° or a messy twist.
- Rod drawn from the calibrated tip along the axis (visible length = landmarks.txt 120 mm). Tip sphere green = calibrated, yellow = manual.
- Wander test: tip on a pencil dot, tilt around it; live "now / max mm / tilt°", target max < 2 mm.
- One Euro smoothing of the right grip (on/off, Steady 1.5 Hz, Speed response 20). Calibration uses the raw pose.
- Saved in localStorage, loaded on start; Export/Import JSON includes it; Recalibrate (headset), Clear calibration (page).
- New files: js/calibration.js, js/calibmath.js, js/oneeuro.js, js/menu.js, tests/.

**Tested (in the container, not yet on the real Quest)**
- tests/calibmath.test.mjs (made-up poses, known answer): tip found within 0.04 mm with 0.3 mm noise;
  outliers dropped; small cone rejected; oblique axis found within 0.02°; small twist and cone motion rejected.
- tests/mr.test.cjs (Chromium + IWER Quest 3 emulator, scripted motion): all 21 checks pass — rejection, tip RMS 0.5 mm,
  tip sphere on the cap (< 1 mm), drawn rod direction 0.0°, wander 1.0 mm (smoothing off) / 0.6 mm (on),
  saved, reload, export, clear, import, no page errors.

**Real Quest 3 results (user)**
- Run 1 (bottle cap): tip 4.61 mm RMS, direction 1.45°, tip at (55, −38, −169) mm from grip. Cap too flat: tip slid.
- Run 2 (recalibrated): tip 2.04 mm RMS, direction 1.47°, tip at (52, −45, −168) mm from grip.
- The tip moved 7.7 mm between run 1 and run 2: repeatability not yet confirmed.
- Wander test after run 2: max 2.5 mm (target < 2 mm; "max" is the single worst frame). Accepted for now; go on to step 3.

**Open problems**
- Tip RMS 2.0 mm is above the 1.5 mm target. Check repeatability (a 3rd run) and the wander test before step 3.
- Not yet reported: panel readability, FPS.
- Thresholds (15° swing, 60° twist, 2 mm wander) may need tuning after the first real runs.

## Next step: Session 3 — landmark picking + registration
0. First report the real Quest results of session 2 (tip RMS, direction error, wander mm, smoothing on/off).
1. Mark landmarks 1–7 on knee.glb once (click in the orbit viewer), save them.
2. In MR touch each pencil dot with the calibrated tip, trigger to record.
3. Rigid registration (no scaling); show error per point and RMS in mm; lock the model to the real knee.
4. Optional: surface refine with extra tip touches (ICP).

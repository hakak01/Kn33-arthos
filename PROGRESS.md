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

## Next step: Session 2 — rod tip + axis calibration
1. Pivot calibration:
   - Put the rod tip in a small dimple and rock the controller for about 10 s.
   - Solve for the tip position in grip coordinates (least squares) and show the RMS error in mm.
2. Axis calibration: spin the rod inside a tube, then fit the rod axis direction.
3. Save the result in settings; it replaces the manual sliders (keep them as a fallback).
4. Starting guess: the v1.1 defaults. The rod is fixed along the handle and comes out of the front.

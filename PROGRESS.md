# Progress

## Session 1 — skeleton + rod (done, v1)

**What works** (tested in a headless browser, and with Meta's Quest 3 emulator, IWER)
- `models/knee.glb` (moved from `knee3DModel.glb`) loads at true scale: 98 × 150 × 187 mm, 40,178 triangles.
- Phone/computer: 3D viewer. Drag to rotate, pinch or scroll to zoom, two fingers to pan.
- "Enter MR" starts passthrough (immersive-ar) in the Quest Browser. On other devices the button is greyed out, with a note.
- In MR:
  - A thin 4 mm cyan rod with a yellow tip hangs from the RIGHT controller's grip.
  - A floating panel has 6 sliders with −/+ buttons: Length, Turn, Tilt, Shift X/Y/Z (mm and degrees).
  - Point the LEFT controller at the panel and pull the trigger to use it.
  - Panel buttons: Reset rod, Knee on/off (shows the scan in front of you to compare its size), Controllers on/off, Exit MR.
  - Left X = move the panel in front of you again. Hold B (or Y) for 1 s = exit MR.
- Debug (page box and panel): FPS, right/left controller position (mm), rod tip position (mm), rod length and where it came from, knee size, version.
- Rod length: read from `landmarks.txt` ("Controller to rod tip length = 120 mm"). If that line is blank, the default is 250 mm.
  Values saved in the browser win over landmarks.txt. "Reset rod" goes back to landmarks.txt.
  Note: the virtual rod starts at the middle of the handle, not at the front of the controller.
  If you measured 120 mm from the front, the virtual tip may stop short. Fix it with Length or Shift.
- Settings are saved automatically in localStorage. Export/Import JSON move them between devices.

**Not tested yet:** on the real Quest 3 (needs you). In particular:
- Does the rod's default direction (grip −Z, "forward out of the fist") match how you fixed the real rod?
- Is the panel text easy to read?

**Notes**
- The rod starts at the controller's grip point (middle of the handle). Length = grip point to tip.
- The knee in MR is NOT registered yet. It just floats in front of you, for a size check (registration is session 3).

## Next: Session 2 — rod tip + axis calibration
- Pivot calibration: keep the tip in a small dimple and rock the controller. Solve for the tip offset and show the RMS error in mm.
- Axis calibration: spin the rod inside a tube and fit the rod axis.
- Save the result in settings (replaces the manual sliders). Show the tip error in mm.
- Before session 2: write down how the rod is fixed to the controller (along the handle? out of the front?).
- For session 3: landmarks.txt says dots 1–7 all show in the scan texture, and point 1 to point 2 = 50 mm (scale check).

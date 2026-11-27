# SPEC — Knee arthroscopy MR simulator (Meta Quest 3)

One section per build step. Each session reads only its own section.
Units: code in metres. Show mm and degrees to the user.

## Fixed setup (all steps)
- Sawbones knee (femur + tibia, tied with ropes) fixed on a board at 90° flexion.
- Real rod on the RIGHT controller, fixed along the handle, out of the front = arthroscope.
- Right thumbstick X rotates the 30° lens (light post).
- Scan: `models/knee.glb`, true scale, about 98 × 150 × 187 mm, 40k triangles.
- Landmarks 1–7 are pencil dots on the real knee (see `landmarks.txt`).

---

## Step 1 — Skeleton + rod: DONE (v1.1)
See PROGRESS.md.

---

## Step 2 — Rod tip + axis calibration (CURRENT)

**Goal:** know the rod tip position and rod direction in controller coordinates, with an error in mm. This replaces the manual sliders (keep them as a fallback).

**A. Pivot calibration (tip position)**
1. User puts the rod tip in a small dimple on the board and keeps it still.
2. User rocks the controller in all directions for about 10 s.
3. App records the right-grip pose every frame (about 600 samples).
4. App solves by least squares: tip offset in grip coordinates (p_tip) and the fixed pivot point in room coordinates (p_pivot), so that `R_i · p_tip + t_i = p_pivot` for every sample i.
5. Show: tip offset (x, y, z in mm), pivot point, **RMS error in mm**.
6. Reject if samples are too few, or the rocking angle is too small (under 30° spread). Show a clear message.

**B. Axis calibration (rod direction)**
1. User puts the rod in a tube (or any straight hole) and spins the controller around the rod's long axis for about 10 s, keeping the rod in the tube.
2. App finds the one direction a_grip (in grip coordinates) that stays fixed in the room while the controller turns. Solve by least squares (the axis of rotation).
3. Show: axis direction as Turn and Tilt in degrees, **RMS angle error in degrees**.
4. Rod length = distance from grip origin to tip along the axis (from A).

**C. Save and use**
- Save p_tip and a_grip in `js/settings.js` (localStorage). Include them in Export/Import JSON.
- `js/rod.js` uses the calibrated values when present; otherwise the v1.1 slider values.
- Buttons in the page and the headset panel: "Pivot calibrate", "Axis calibrate", "Use calibration on/off", "Clear calibration".
- Debug panel: show calibration status, RMS errors, sample count.

**D. Files**
- New: `js/calibrate.js` (sample recording, least-squares solvers, no UI).
- Edit: `js/rod.js`, `js/settings.js`, `js/main.js` (wiring, panel buttons, bump APP_VERSION), `index.html` (buttons).

**E. Done when**
- Pivot RMS error is shown in mm after a real calibration; target under 2 mm.
- Axis RMS error is shown in degrees; target under 2°.
- Saved values survive a page reload and Export/Import.
- Tested with the IWER emulator using a simulated pivot motion (known answer).
- PROGRESS.md updated.

---

## Step 3 — Landmark picking + registration
- User touches landmarks 1–7 on the real knee with the rod tip. Trigger records each point.
- Matching 7 points on `knee.glb` are marked once (by clicking on the model in the orbit viewer outside MR) and saved.
- Rigid registration of the model to the room (Horn/Kabsch, no scaling). Show fiducial error in mm per point and RMS.
- Optional: surface refine (ICP) using extra tip touches on the bone surface. Show the new error.
- The knee model is then locked to the real knee. Save the registration.
- Done when: RMS error is shown in mm and the model sits on the real knee in MR.

## Step 4 — Arthroscope view on a virtual OR monitor
- Virtual camera at the rod tip, looking along the rod, tilted 30° off-axis; right stick X rotates it around the rod (light post).
- Render to a texture: fisheye distortion, round mask, light cone from the tip.
- Show it on a virtual monitor in the room (movable, saved position).
- Done when: the monitor shows the view from the tip and it follows the real rod.

## Step 5 — Soft tissue
- Add models from Open Knee(s): cartilage, menisci, ACL, PCL, fat pad, synovium.
- Align them to the bone model with the registration from step 3.
- Simple materials and lighting for an arthroscopic look.
- Done when: the structures show in the monitor view and stay aligned.

## Step 6 — Collisions + feedback
- Detect when the rod tip touches or enters a structure (bounding volumes, then triangles if fast enough).
- Feedback: controller vibration, a colour flash on the monitor, a sound.
- Done when: touching tissue gives feedback within 100 ms and FPS stays above 72.

## Step 7 — Diagnostic tour tasks + scores
- Task list: visualise structures in order (for example suprapatellar pouch, medial gutter, ACL, PCL, medial and lateral menisci, lateral gutter).
- A structure counts as seen when it is in the view centre for 1 s at a set distance.
- Scores: total time, camera (tip) path length in mm, number of tissue hits, tasks missed.
- Save results with date; export as JSON.

## Step 8 — Accuracy check
- User touches the landmarks again; the app reports the error in mm against the saved registration.
- Pass or fail against a set limit (suggest 3 mm). Show a drift warning.
- Repeat a pivot check on demand.

---

## Open questions
- Is there a dimple and a tube of the right size for step 2?
- Fiducial limit for step 8: 3 mm OK?
- Source and licence of the Open Knee(s) meshes (step 5).

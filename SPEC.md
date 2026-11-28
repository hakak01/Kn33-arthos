# SPEC — Knee arthroscopy MR simulator (Meta Quest 3)

One section per build step. Each session reads only its own section.
Units: code in metres. Show mm and degrees to the user.

## Fixed setup (all steps)
- Sawbones knee (femur + tibia, tied with ropes) fixed on a board at 90° flexion.
- Real rod clamped OBLIQUELY to the RIGHT controller = arthroscope. Position and direction come from calibration (step 2).
- Right thumbstick X rotates the 30° lens (light post).
- Scan: `models/knee.glb`, true scale, about 98 × 150 × 187 mm, 40k triangles.
- Landmarks 1–7 are pencil dots on the real knee (see `landmarks.txt`).

---

## Step 1 — Skeleton + rod: DONE (v1.1)
See PROGRESS.md.

---

## Step 2 — Rod tip + rod direction calibration: BUILT (v2.0), real-headset test pending

**Setup:** rod clamped OBLIQUELY to the right controller (not parallel). Rough lengths in `landmarks.txt`.
Thumbstick is kept for the light post: calibration uses the right trigger and A only.

**A. Tip (pivot) calibration** — `js/calibmath.js solvePivot`
1. Rod tip in a bottle cap. Right trigger = start. Swing the controller in a cone ~10 s. Trigger = stop.
2. Records the RAW right-grip pose each frame (first/last 0.25 s dropped).
3. Least squares: Rᵢ·tip + tᵢ = pivot. One outlier pass (> 3× median residual, min 2 mm).
4. Shows RMS error in mm (good < 1.5, fair < 3, rejected > 5), samples used, swing angle.
5. Rejected if swing < 15° ("Swing wider") or < 200 samples.

**B. Rod direction (spin)** — `solveAxis`
1. Rod through a short still tube (pen cap / syringe barrel). Trigger, twist the rod on its own axis ~10 s, trigger.
2. Axis = grip direction that stays fixed in the room (smallest eigenvector of Σ(Rᵢ−R̄)ᵀ(Rᵢ−R̄)); line through the calibrated tip.
3. Shows direction error in degrees (good < 1°, fair < 2°), twist range, and "tip off the axis" in mm as a cross-check.
4. Rejected if twist < 60° or not a clean twist (error > 5°).

**C. Use** — rod drawn from the calibrated tip back along the axis; visible length = landmarks.txt length.
Tip sphere: green = calibrated, yellow = manual sliders. "Rod: calibrated/manual" toggle. Sliders stay as fallback.

**D. Wander test** — tip on a pencil dot, trigger, tilt around it, trigger. Live "now / max mm / tilt°". Target max < 2 mm.

**E. Smoothing** — One Euro filter on the right grip pose (`js/oneeuro.js`), on/off, min cutoff (Hz) and beta.
Speed = max(grip speed, turn speed × tip distance). Calibration always uses the raw pose.

**F. Saving** — `settings.calib` and `settings.filter` in localStorage; Export/Import JSON; loaded on start;
"Recalibrate" (headset) and "Clear calibration" (page).

**G. Headset panel** (`js/menu.js`): tabs Calibrate (big step text, live line, coloured result) | Smoothing | Manual rod.

**Done when:** tip RMS shown in mm, direction error in degrees, wander test < 2 mm on the real Quest,
values survive reload and Export/Import. Emulator + maths tests pass (see PROGRESS.md).

---

## Step 3 — Landmark picking + registration: BUILT (v3.0), real-headset test pending
- User touches landmarks 1–7 on the real knee with the rod tip. Trigger records each point.
- Matching 7 points on `knee.glb` are marked once (by clicking on the model in the orbit viewer outside MR) and saved.
- Rigid registration of the model to the room (Horn/Kabsch, no scaling). Show fiducial error in mm per point and RMS.
- Optional: surface refine (ICP) using extra tip touches on the bone surface. Show the new error.
- The knee model is then locked to the real knee. Save the registration.
- Done when: RMS error is shown in mm and the model sits on the real knee in MR.
- As built (v3.0): dots marked by tapping the scan (page box "Landmarks on the scan"); tip averaged 0.5 s per dot,
  refused if it moves > 1.5 mm; Horn fit; surface refine = ICP with the dots kept at 20 % of the weight;
  saved + a Quest persistent anchor at the knee; live "tip to bone surface" mm readout as a check.

## Step 4 — Arthroscope view on a virtual OR monitor: BUILT (v4.0), real-headset test pending
- Virtual camera at the rod tip, looking along the rod, tilted 30° off-axis; right stick X rotates it around the rod (light post).
- Render to a texture: fisheye distortion, round mask, light cone from the tip.
- Show it on a virtual monitor in the room (movable, saved position).
- Done when: the monitor shows the view from the tip and it follows the real rod.
- As built (v4.0, js/scope.js): camera on the rod tip; lens 30° (or 0°/70°), image "up" fixed to the controller
  (like the camera head), so turning the post sweeps the view. Lens looks AWAY from the post by default; a panel
  switch flips it (scopes differ, e.g. "reverse light post" models). Stick right = post clockwise seen from behind,
  120°/s; shown as a clock hour. Scope sees only layer 4: a solid copy of the scan (smooth normals, slight shine)
  lit only by a spot light at the tip (fades out by 120 mm). 1024² texture → equidistant fisheye (FOV 100°,
  60–120°), round mask, vignetting, notch at the post side. Monitor 600 mm wide (300–1200), corner text: lens, post,
  FOV, tip→bone mm, warnings. Move: left laser on it + hold LEFT grip; saved next to the registered knee
  (else in the room). Panel tab "Scope".

## Step 5 — Inside of the knee from the user's second scan (replaces Open Knee(s))
Uses the user's own scanned rubber parts: `models/knee_open.glb` (same knee, patella pushed aside, orange rubber
menisci, ACL, PCL).
- **5a: parts + alignment: BUILT (v5.0; v5.2 adds labels patellar tendon, MCL, LCL, capsule, fat pad).**
  Label tool `label.html` (phone: auto colour guess, brush, fill, undo,
  export JSON) → `tools/parts/build.mjs` splits by labels, fits femur and tibia each to knee.glb (shared size),
  moves menisci with the tibia, bends ACL/PCL between the bones, puts the patella back where knee.glb shows its
  front (else MR sliders) → `models/parts/*.glb` in knee.glb's frame. The scope shows the parts (simple colours),
  following the existing registration. Panel tab "Parts".
- **5a additions (v5.4):** Fibula label; labels on knee.glb too (`label.html?scan=knee` → `knee_labels.json`: anatomical
  targets for femur/tibia fit, patella and patellar tendon); scope tip stops 1.5 mm before any shown surface and
  slides along it (early part of step 6); Photo view = parts with the inside scan's photo.
- **5b: arthroscopic look.** Wet tissue, tissue colours (cartilage, meniscus, ligament, synovium), fluid haze,
  camera effects. Fat pad / synovium may need to be modelled (not in the scan).
- Done when: the structures show in the monitor view, stay aligned, and look arthroscopic.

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
- Fiducial limit for step 8: 3 mm OK?
- Fat pad and synovium: not in the scan; model them in 5b?

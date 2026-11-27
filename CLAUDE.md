# Knee arthroscopy MR simulator (Meta Quest 3)

The user is a surgeon with no coding experience. Use simple English. Explain anything they must do in short numbered steps.
Full build plan and per-step details: SPEC.md (read only the section for the current step).

## Stack
- index.html + small ES-module JS files in /js. No build step, no npm, no bundler.
- Three.js from CDN via the import map in index.html (jsDelivr, pinned three@0.176.0, three-mesh-bvh@0.9.1).
- WebXR `immersive-ar` (passthrough) in the Meta Quest 3 Browser. Hosted on GitHub Pages (main branch, root).
- Reuse XR setup (enter/exit buttons, controllers, in-headset panel) from hakak01/hip-fracture-vr where useful.

## Hard rules
- NEVER open, read or print files in /models (.glb .obj .jpg .png). Load them by path only.
  For mesh info run `python3 tools/glb_summary.py models/knee.glb` (prints size, triangles, bbox only),
  or write a similar tiny script that prints only a summary.
- Code in metres. Show mm (and degrees) to the user, in the UI and in messages.
- Save settings/calibration in localStorage (js/settings.js), with Export/Import JSON buttons.
- Short, commented code. Keep the on-screen debug panel working (FPS, controller position).
- No walking/snap-turn in MR: virtual objects must stay locked to the real room.
- End of every session: update PROGRESS.md (what works, what is next). Bump APP_VERSION in js/main.js.

## Fixed v1 setup
- Sawbones knee (femur + tibia tied with ropes) fixed on a board at 90° flexion.
- Real rod clamped OBLIQUELY to the RIGHT controller = arthroscope. Tip + direction come from calibration (js/calibration.js).
  Right thumbstick X rotates the 30° lens (light post): never use the thumbstick for anything else. Calibration uses right trigger + A.
- Scan: models/knee.glb, true scale in metres (KIRI Engine). Size about 98 × 150 × 187 mm, 40k triangles.
- User notes: landmarks.txt (rod length from controller front, landmarks 1–7, scale check). App rod length = that + 45 mm (GRIP_TO_FRONT_M).
- Quest buttons in code: buttons[0] trigger, [1] grip, [3] stick press, [4] A/X, [5] B/Y; axes[2], axes[3] stick.

## Build plan (one step per session)
1. Skeleton + rod.
2. Rod tip + axis calibration (pivot, and spin in a tube).
3. Landmark picking + registration (points, then surface refine); show error in mm.
4. Arthroscope view on a virtual OR monitor (30° lens, fisheye, round mask, light from tip).
5. Soft tissue (Open Knee(s): cartilage, menisci, ACL, PCL, fat pad, synovium).
6. Collisions + feedback.
7. Diagnostic tour tasks + scores (time, camera path length, tissue hits).
8. Accuracy check.

## Files
- index.html: page, import map, Enter/Exit MR, rod sliders, Export/Import, debug box.
- js/main.js: renderer, scene, frame loop, rod mount (smoothed right grip); wires all modules.
- js/menu.js: headset panel layout, 4 tabs (Calibrate, Register, Smooth, Manual).
- js/viewer.js: loads the knee (BVH for picking + nearest surface point); orbit viewer; knee pose/look helpers.
- js/landmarks.js: dots 1–7 marked on the scan by tapping (outside MR), markers, ruler scale check.
- js/registration.js: MR registration steps (touch dots, fit, surface refine, live tip-to-bone), anchor save/restore.
- js/regmath.js: pure-JS Horn fit, scale check, ICP; testable in Node.
- js/xr.js: enter/exit MR, controllers by handedness, laser to panels, hold B/Y to exit.
- js/panel.js: canvas panel shown in the headset (from hip-fracture-vr).
- js/rod.js: virtual rod; calibrated tip/axis if present, else ROD_PARAMS sliders (page + headset).
- js/calibration.js: calibration steps in MR (tip pivot, rod direction spin, wander test), texts, saving.
- js/calibmath.js: pure-JS solvers (pivot, axis, 3×3 eigen); testable in Node.
- js/oneeuro.js: One Euro filter for the right grip pose.
- js/settings.js: localStorage + Export/Import JSON.  js/debug.js: debug text.
- tools/glb_summary.py: model summary without opening its contents.

## Testing
- The test container cannot reach jsDelivr: serve three and three-mesh-bvh from `npm pack` folders
  (`<dir>/pkgs/<name>-<version>/package`) via Playwright routing.
- Tests: `node tests/calibmath.test.mjs "$PWD/js/calibmath.js"`, `node tests/regmath.test.mjs "$PWD/js/regmath.js"`,
  `node tests/mr.test.cjs <dir> <url>`, `node tests/reg.test.cjs <dir> <url>` (serve the repo with python3 -m http.server).
- IWER's grip pose is offset from the controller pose you set: tests that set the calibration directly must convert
  (see tests/reg.test.cjs).
- Emulate a Quest 3 with IWER (`npm pack iwer`): `new IWER.XRDevice(IWER.metaQuest3).installRuntime({ forceInstall: true })`.
- IWER button ids: 'trigger', 'a-button' (`__dev.controllers.right.updateButtonValue(id, 1)`). Controller models
  load from the internet and fail in the container: ignore ERR_TUNNEL_CONNECTION_FAILED.
- `window.__app` exposes scene, camera, xr, rod, rodMount, calib, menu, panel, settings, S for console checks.

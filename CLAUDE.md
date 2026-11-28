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
5. Inside parts from the user's 2nd scan (5a: label, split, align; 5b: arthroscopic look).
6. Collisions + feedback.
7. Diagnostic tour tasks + scores (time, camera path length, tissue hits).
8. Accuracy check.

## Files
- index.html: page, import map, Enter/Exit MR, rod sliders, Export/Import, debug box.
- js/main.js: renderer, scene, frame loop, rod mount (smoothed right grip); wires all modules.
- js/menu.js: headset panel layout, 6 tabs (Calibrate, Register, Scope, Parts, Smooth, Manual).
- js/scope.js: arthroscope camera at the tip (30° lens, light post, tip spot light, layer 4 only), fisheye OR monitor;
  the scope tip stops 1.5 mm before any shown surface and slides (updateTip).
- js/viewer.js: loads the knee (BVH for picking + nearest surface point); orbit viewer; knee pose/look helpers.
- js/landmarks.js: dots 1–7 tapped on the scan (outside MR), markers, ruler check.  js/regmath.js: Horn fit, scale, ICP.
- js/registration.js: MR registration (touch dots, fit, surface refine, live tip-to-bone), anchor save/restore.
- js/xr.js: enter/exit MR, controllers, laser to panels, hold B/Y to exit, right stick X, left squeeze.  js/panel.js: canvas headset panel.
- js/rod.js: virtual rod; calibrated tip/axis if present, else ROD_PARAMS sliders (page + headset).
- js/calibration.js: calibration steps in MR (tip pivot, rod direction spin, wander test), texts, saving.
- js/calibmath.js: pure-JS solvers (pivot, axis, 3×3 eigen).  js/oneeuro.js: One Euro filter for the right grip.
- js/settings.js: localStorage + Export/Import JSON.  js/debug.js: debug text.  tools/glb_summary.py: model summary.
- label.html + js/label.js: phone label tool, knee_open.glb (-> knee_open_labels.json) or ?scan=knee knee.glb (-> knee_labels.json).
  js/partlabels.js: 16 labels (ids 10+ stored as letters) + colour guess (shared).
- js/parts.js: loads models/parts (manifest + .glb, knee.glb frame), colours / Photo look, BVH per part, patella sliders.  tools/parts/build.mjs (Node,
  `npm install` there): split + align + patella -> models/parts. Prints numbers only.

## Testing
- Container cannot reach jsDelivr: serve three + three-mesh-bvh from `npm pack` folders (`<dir>/pkgs/<name>-<version>/package`)
  via Playwright routing. Serve the repo with `python3 -m http.server`.
- Node: `node tests/calibmath.test.mjs "$PWD/js/calibmath.js"`, same for regmath. Browser: `node tests/mr.test.cjs <dir> <url>`, reg, scope.
  Emulator is software-rendered (~10 fps): mr/reg tests switch the scope view off.
  Session 5a: `node tests/parts.test.mjs` (Node), `tests/label.test.cjs <dir> <url>/label.html`, `tests/parts.test.cjs`.
- Quest 3 emulator IWER (`npm pack iwer`): `new IWER.XRDevice(IWER.metaQuest3).installRuntime({ forceInstall: true })`.
  Buttons 'trigger', 'a-button' (`__dev.controllers.right.updateButtonValue(id, 1)`). IWER's grip is offset from the set
  controller pose (see tests/reg.test.cjs). Ignore ERR_TUNNEL_CONNECTION_FAILED (controller models).
- `window.__app` exposes scene, camera, xr, rod, calib, reg, scope, monitor, parts, landmarks, menu, panel, settings, S.

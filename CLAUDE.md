# Knee arthroscopy MR simulator (Meta Quest 3)
Mixed-reality knee arthroscopy trainer: real rods on the Quest controllers (scope + probe hook) work on a real Sawbones knee
(or through a portal box); the headset shows the scope picture on a virtual OR monitor (atlas knee, soft tissue, disease cases).
The user is a surgeon with no coding experience. Use simple English. Explain anything they must do in short numbered steps.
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
- KEY RULE: what the user sees = what they touch (virtual hard surfaces lie on the real Sawbones / silicone menisci).
- /reference-private (the user's arthroscopy screenshots) is never committed. Medical facts: give sources (journals, guidelines).
## Fixed v1 setup
- Sawbones knee (femur + tibia tied with ropes) fixed on a board at 90° flexion.
- Real rod clamped OBLIQUELY to the RIGHT controller = arthroscope. Tip + direction come from calibration (js/calibration.js).
  Right thumbstick X rotates the 30° lens (light post): never use the thumbstick for anything else. Calibration uses right trigger + A.
- Scan: models/knee.glb, true scale in metres (KIRI Engine). Size about 98 × 150 × 187 mm, 40k triangles.
- User notes: landmarks.txt (rod length from controller front, landmarks 1–7, scale check). App rod length = that + 45 mm (GRIP_TO_FRONT_M).
- Quest buttons in code: buttons[0] trigger, [1] grip, [3] stick press, [4] A/X, [5] B/Y; axes[2], axes[3] stick.
- Probe hand: thumbstick forward = probe hook <-> shaver; trigger = shaver run (only while the shaver is in hand).
"left"/"right" in code are ROLES: xr.left = probe/pointer hand, xr.right = scope hand (settings.hands.swap exchanges them).
## Where to look
- PROGRESS.md = status + next step. SPEC.md = future phases (read only the current phase's section).
- docs/MODULES.md = module details: grep the file name (`grep -n "^## .*js/acl.js" docs/MODULES.md`), read only that section.
- docs/HISTORY.md + docs/SPEC-DONE.md = archive: do NOT read unless the user asks or a bug needs it.
## Token rules
a. Never read a whole js file over 20 KB (menu.js, main.js, parts.js, boxmode.js, aclmath.js, boxmath.js, tearmath.js,
   scope.js, optics.js, tune.js). `grep -n` first, then read only the lines needed.
b. Never open files in models/ (also .json/.bin such as knee_labels.json, tears.json) or package-lock.json. Use a tiny
   script that prints only what is needed.
c. Tests: `bash tests/run.sh node` + only the browser test(s) for the code changed. Full browser set (`bash tests/run.sh all`)
   only before a pull request or when the user asks. Look at max 3 PNG pictures per session.
d. Pipe long output through `tail -n 30` or grep for FAIL.  e. Don't re-read a file already read this session unless it changed.
## File map (one line per group; details: docs/MODULES.md)
- index.html page + import map + debug box. tune.html + js/tune.js desktop look tuner.
- label.html + js/label.js + js/partlabels.js phone label tool.
- js/main.js renderer, frame loop, wires all modules, APP_VERSION. js/menu.js headset panel pages (12 tabs). js/panel.js canvas panel.
- js/xr.js enter/exit MR, controllers, buttons. js/settings.js localStorage + Export/Import.
- js/debug.js debug text. js/perf.js fps + auto speed. js/oneeuro.js One Euro filter.
- js/rod.js virtual scope rod. js/calibration.js + js/calibmath.js rod/probe calibration. js/shaftcal.js probe shaft.
- js/track.js + js/trackguard.js smoothing + tracking-loss freeze. js/hands.js probe/scope hand swap.
- js/viewer.js knee loader + orbit view. js/landmarks.js dots 1–7. js/registration.js + js/regmath.js MR registration.
- js/check.js + js/checkmath.js accuracy check (Check tab).
- js/calnew.js + js/calnewmath.js NEW calibration (Calibration OLD/NEW, own localStorage key; Compare page). Old calib code unchanged.
- js/scope.js scope camera, stop rule, OR monitor. js/sdf.js SDF lookup. js/optics.js wet materials + saline. js/look.js colour maths.
- js/parts.js scanned parts + atlas knee (setPose, aclOwner, tearHook). js/menwarp.js meniscus warp. js/meniscus.js meniscus trace.
- js/soft.js soft tissue that bends. js/tour.js + js/tourmath.js 9-stop diagnostic tour.
- js/probe.js + js/probemath.js probe hook. js/probecheck.js landmark check. js/contact.js + js/contactmath.js contact + buzz.
- js/dent.js + js/dentmath.js meniscus dents. js/tri.js + js/trimath.js triangulation drill.
- js/boxmode.js + js/boxmath.js box mode. js/kneepose.js + js/posemath.js box knee positions.
- js/disease.js + js/tearmath.js meniscal tears. js/acl.js + js/aclmath.js ACL cases (Disease tab).
- js/shaver.js + js/shavermath.js probe hand as a 4.5 mm shaver (Disease tab Shaver page; cut grid + cut wall).
- tools/parts/*.mjs offline builders (Node, `npm ci` there; print numbers only) -> models/. tools/glb_summary.py mesh summary.
## Testing
- `bash tests/setup.sh` once per fresh container: npm packs (three 0.176.0, three-mesh-bvh 0.9.1, iwer 2.8.0) into
  /tmp/knee-tests/pkgs, tools/parts packages, Playwright check, `python3 -m http.server 8123` on the repo. Prints SETUP OK.
- `bash tests/run.sh node` (all *.test.mjs) | `all` (+ every *.test.cjs browser test, ~60 min) | `<name> ...` (tests/<name>.test.*).
  One line per test (PASS/FAIL + s); logs + pictures (*.png) in /tmp/knee-tests. Per-test notes: docs/MODULES.md "## tests/".
- New browser test: copy the harness of tests/acl.test.cjs (Playwright routes jsDelivr to the packs; IWER Quest 3 emulator,
  `new IWER.XRDevice(IWER.metaQuest3).installRuntime({ forceInstall: true })`; saved calibration + registration; `__aim` hand driver).
- IWER: buttons 'trigger', 'a-button' (`__dev.controllers.right.updateButtonValue(id, 1)`); grip is offset from the set pose;
  ignore ERR_TUNNEL_CONNECTION_FAILED. Emulator ~10 fps: set settings.perf.auto off. `window.__app` exposes the modules.
## End of every session
1. PROGRESS.md: REPLACE Status + Next step; keep it under 40 lines. No long entries there.
2. docs/HISTORY.md: full entry for this version at the top (built, tests, sources, Quest steps).
3. docs/MODULES.md: update only the changed module's section.
4. CLAUDE.md: only a new file or rule (one line each); stay under 80 lines.
5. Bump APP_VERSION in js/main.js (app-code sessions only). Commit + push to the session branch.

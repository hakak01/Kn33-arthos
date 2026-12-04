# SPEC — Knee arthroscopy MR simulator (Meta Quest 3)

One section per build step. Each session reads only its own section.
Units: code in metres. Show mm and degrees to the user.

## Fixed setup (all steps)
- Sawbones knee (femur + tibia, tied with ropes) fixed on a board at 90° flexion.
- Real rod clamped OBLIQUELY to the RIGHT controller = arthroscope. Position and direction come from calibration (step 2).
- Right thumbstick X rotates the 30° lens (light post).
- Scan: `models/knee.glb`, true scale, about 98 × 150 × 187 mm, 40k triangles.
- Landmarks 1–7 are pencil dots on the real knee (see `landmarks.txt`).
- Silicone menisci sit on the real tibial plateau.

---

## REALISM PLAN — Phases 1–6 (from 28 Nov 2026; replaces old steps 5b, 6, 7)
**Goal:** the scope view looks like a real knee arthroscopy and never enters bone or cartilage.
Feel comes only from the real model. The view may show a different, more detailed anatomy, as long as its
touchable surfaces sit on the real ones.

**KEY RULE: what I see = what I touch.**
- The OUTER surface of the virtual cartilage lies on the real Sawbones surface (not on the bone under it).
- Virtual menisci lie on the real silicone menisci.
- Tissues with no real counterpart (fat pad, synovium, capsule, plica, ACL, PCL) are soft and bend away from the scope.

**Working rules:** one phase per session, test steps after each; small edits, mesh work in offline scripts,
no big printouts; at session end update CLAUDE.md, PROGRESS.md, SPEC.md, commit, push, tell the user to /clear.

### Phase 1 — Stop rule
1. Rod tip pivot calibration (tip in a small dent, rotate ~10 s, least squares, error in mm, saved). Built in step 2.
2. Alignment refine: after the dot registration, touch 30–40 points on condyles, trochlea, plateau (trigger each).
   ICP to the scan surfaces that match today's setup; show mean error in mm; save.
3. Scope camera near plane 0.5 mm, far 150 mm.
4. Offline script: signed distance field (SDF) of femur, tibia, patella (+ cartilage = the scanned outer surface)
   in the joint region, ~0.5 mm voxels, small binary file. At runtime: lens inside or closer than 0.5 mm →
   pull the virtual camera back along the scope shaft to 0.5 mm outside, smoothed (never jumps).
5. Close all bone meshes; back faces drawn in opaque bone colour (fail-safe).
6. Joint envelope: the view cannot leave the joint space (soft push back).
7. Debug overlay (toggle): tip-to-surface distance, clamped yes/no, registration error.

**As built (v6.0):** `tools/parts/sdf.mjs` closes femur/tibia/patella/fibula (patches: ear clip or fan, ≤ 3 mm edges,
bi-Laplacian fairing; triangles after `capStart` are patches) and writes `models/parts/joint_sdf.bin` (gzip): fields
bones (femur + tibia), patella (follows the patella sliders), menisci (0.5 mm shell: the scans are only their top
surface, so they are not closed). Coarse 2 mm grid + 0.5 mm blocks near surfaces. Side: the scan's own normals within
3 mm of the scanned surface, else the winding number (patches can fold). Runtime `js/sdf.js` + `Scope.updateTip`:
pull back along the shaft to 0.5 mm outside (smoothed 0.04 s in / 0.12 s out), switch "Menisci stop lens", envelope
15 mm (5–25, soft push 0.15 s; > 20 mm beyond = "Scope outside the joint"). Soft parts do not stop the lens.
Point refine replaces the slide refine: trigger per point, ≥ 20 (aim 30–40), ICP onto the scanned bone parts,
mean error before → after and per bone. Debug overlay = Scope tab button, bottom right of the monitor.

### Phase 2 — Atlas knee fitted to the Sawbones
1. One healthy adult knee from Open Knee(s) (simtk.org/projects/openknee): femur, tibia, patella, cartilages,
   both menisci, ACL, PCL. Licence in CREDITS.md. If download is blocked: tell the user which files to upload where.
2. Pose at 90° flexion.
3. Rigid + scale fit to the scan by landmarks, then smooth non-rigid warp (thin-plate spline or CPD) so cartilage
   outer surfaces land on the scan and the touched points. Femoral parts follow the femur warp, tibial the tibia warp.
4. Meniscus trace mode: trace inner and outer rims of each silicone meniscus with the tip; warp atlas menisci to fit.
5. ACL and PCL rebuilt as twisted fibre bands between atlas footprints at 90°.
6. All mesh work offline. Output one Draco GLB with KTX2 textures, < ~250k triangles for the scope view.

**As built (v7.0):** specimen oks001 (right knee, like the Sawbones; public SVN, no login: `tools/atlas/fetch.sh`,
CC BY-SA 3.0 -> CREDITS.md; models/atlas is CC BY-SA too). `tools/parts/atlas.mjs` (after build.mjs + sdf.mjs;
`--quick` skips the SDF, `--stages` saves the medial meniscus after each step): meshoptimizer -> 136k triangles;
femur / tibia / patella groups each: rigid + size fit of the OUTER surface (cartilage outside + bare bone; not the bone
under cartilage, not the MRI cut end) onto the scanned bone (scanned triangles only), started from anatomical axes
(scan frame: +x medial, +y up the tibia, +z anterior; femur shaft -z), 13 starts; then `warp.mjs` non-rigid warp
(Gaussian field, σ 16 -> 2.5 mm, forward + backward pairs with matching normals). 90° flexion comes free (each bone
fitted where the Sawbones bone is). Menisci ride on the tibia but only its smooth part (σ ≥ 6 mm, else they wrinkle),
then rigid ICP onto the scanned silicone menisci + polar rim warp (`js/menwarp.js`, changes ≤ 3 mm: the scan has loose
sheets). ACL/PCL = lofted bands between the warped atlas footprints (ellipse per footprint, waist, rounder middle,
spiral fibre grooves, twist 90° / -60°, path bent ≥ 1.5 mm clear of bone, ends sunk into bone). Output
`models/atlas/atlas.glb` (Draco, NO textures: colours only; Phase 4 draws tissue detail in shaders instead), `manifest.json`
(fit numbers, meniscus frames + profiles), `joint_sdf.bin` (fields bones = femur + tibia + cartilages (union = min of
signed distances), patella, meniscus_m, meniscus_l: all closed solids). App: Parts tab "Scope view: ATLAS / colours /
PHOTO" (ATLAS default; scanned bones/menisci/ACL/PCL hidden, scanned tendon/MCL/LCL/capsule/fat pad/fibula kept);
the stop rule uses the atlas SDF in the ATLAS view. Meniscus trace = new "Menisci" tab (`js/meniscus.js`): hold the
right trigger and slide the tip along a rim (a point per mm, scan frame, saved in settings.meniscus), let go = fit
(polar warp of the atlas profile onto the traced rims, ≤ 8 mm; untraced angles fade back; points > 10 mm from the
meniscus ignored); the meniscus SDF lookups go through the exact inverse warp. Profile = rims found every 1° (innermost /
outermost point), median per 10° bin, inner height = the thin free edge, outer height = top of the outer wall; the app
computes the atlas profile from the loaded mesh (manifest keeps the frame).

### Phase 3 — Missing soft tissue
Infrapatellar fat pad, synovial lining with small vessels, capsule, suprapatellar pouch, medial plica, ligamentum
mucosum, a few floating synovial fronds. Vertices near the scope shaft/tip pushed away (smooth falloff), spring back
slowly (vertex shader). The fat pad partly blocks the view on entry, as in real life.

**As built (v8.0):** `tools/parts/soft.mjs` (after atlas.mjs, ~40 s; prints numbers only) builds around the fitted
atlas, scan frame. SYNOVIUM = one implicit surface (1 mm grid, two-pass sampling, surface nets + Taubin, `isosurf.mjs`;
meshoptimizer -> 40k triangles): joint cavity = smooth union (k 3 mm) of each bone group inflated by a wall gap h(p)
(femur 7 mm, 9 mm on its front = suprapatellar pouch to ~18 mm behind the posterior condyle cartilage end; tibia 6 mm,
attached 13 mm below the joint line, 22 mm in front; patella 6 mm, attached at its equator; menisci 3 mm) + a front
compartment ellipsoid, MINUS the fat pad (lobulated ellipsoid + two alar wings, back = a sloping plane from the
patella's lower pole to 4 mm in front of the plateau's front edge, so the ACL insertion stays clear). Triangles inside
bone are cut away (attachments). Per vertex `_SOFT` (uint8 ×4): free = smoothstep(0.3, 4 mm, distance to bone), fat
(colour weight), phase, sway. MEDIAL PLICA = a thin shelf (≤ 7 mm wide, 0.75 mm thick, free edge ≥ 2 mm off the
condyle) on the capsule wall from the medial pouch around the front of the medial condyle to the fat pad (75 mm).
LIGAMENTUM MUCOSUM = a flat band from the front of the notch (5 mm above the ACL's femoral end) to the fat pad, bent to
stay ≥ 1.5 mm from ACL/PCL. FRONDS = 18 villi (2.5–6 mm) on free wall 5–12 mm from bone. Outputs `models/atlas/soft.glb`
(no Draco: it would drop _SOFT), `soft_cavity.bin` (KSDF, 2 mm coarse only: cavity value G and fat pad distance),
`soft.json`. App `js/soft.js`: vertex shader push out of the scope line (lens -> 100 mm back, radius pushMM 3,
exp(-d / 1.6R) falloff, never inside the current scope), bent normals by finite differences; spring back = 7 past scope
places (one per 2.5 mm, filled in on big jumps) fading exp(-time since left / springS 0.6 s, real clock); fronds/plica
edge sway 0.6 mm. Colour: triplanar canvas texture (vessels R, lobule septa G, mottling B; 24 mm tile). Red-out: lens
beyond the cavity wall -> monitor mixes in pink (up to 85 %), in the fat pad yellow (up to 60 %). Soft parts never stop
the lens. Parts tab: "Soft tissue ON/off", "Scope pushes tissue 2–5 mm"; per-part buttons. ATLAS view hides the scanned
capsule + fat pad.

### Phase 4 — Scope optics
- Round image, black surround; 30° oblique view turned by the light post. Wide angle with barrel distortion
  (tune FOV against the user's screenshots).
- Only light = spot at the lens, strong fall-off with distance, simple auto-exposure.
- Wet look: MeshPhysicalMaterial, clearcoat, tight highlights. Cartilage pearly white, smooth, faint fibrillation;
  menisci whiter with circumferential fibres; synovium pink-red with vessels and villi; fat pad yellow with lobules
  and vessels; ACL/PCL white-pink, longitudinal fibres, sheath vessels.
- Saline: faint warm haze by depth, a few floating particles, occasional small rising bubbles.
- Mild vignette, slight colour fringe, light sensor noise; smooth tracking shake (One-Euro filter).
- Scope view 1024×1024 (lower if fps drops).

**As built (v9.0):** `js/optics.js` + `js/scope.js`, no new files in /models (all detail is drawn in shaders).
LIGHT: only the SpotLight at the lens (no fill). Scope materials replace three's distance fall-off (clamped below 100 mm)
with D0²/max(d², 2 mm²), D0 = 20 mm (inverse square). Intensity LIGHT_BASE 0.6 × gain. AUTO-EXPOSURE: the scope texture
is shrunk to 32×32 (4×4 taps per cell, √luminance), read back without stalling (readRenderTargetPixelsAsync; the
PIXEL_PACK_BUFFER is unbound right after, three leaves it bound); metric = max(centre-weighted mean (Gaussian e^(-2r²)
inside the lens circle), 0.5 × share of cells above 0.6); log-gain steps toward target 0.16 × Light % (τ 0.25 s), gain
0.01–30. Auto off: Light % sets the light. MATERIALS: `scopeLook(mat, kind, ownUniforms, before)`: fall-off; saline haze
(× mix(1, e^(-d/60 mm), haze) + warm veil 0.05 × light × haze × (1 − e^(-d/10 mm))) and a highlight knee (above 0.6:
0.6 + 0.4(1 − e^(-(x−0.6)/0.4))) only while OPT_U.uScope = 1; detail from the object-space position (value noise):
cartilage (#f4f3ee, faint blue/ivory patches, gentle waves, faint fibrillation), bone (ivory, faint pits), meniscus
(#f7f6f1, rings around the manifest frame centre c / axis u = circumferential fibres), ligament (#f1e3dc, fibres along the
PCA main axis, sheath vessels from the shared vessel texture in patches), soft (villi bumps with redder tips on synovium,
lobule bumps on fat pad). Bump: Mikkelsen screen-derivative bump; clear coat normal 60 % bumped. Atlas + soft =
MeshPhysicalMaterial, clear coat 1 (bone 0.6), clear coat roughness 0.07–0.2 ("Wet look" off = clear coat 0). Scanned
parts and the plain knee: fall-off + haze only. SALINE: 90 particles (0.04–0.2 mm, drift ≤ 1 mm/s) in a 30 mm box that
wraps around the lens (room-fixed), additive, lit by 1/d², out of focus < 4 mm; bubbles: a group of 1–4 every 3–10 s,
8–20 mm ahead, radius 0.15–0.6 mm, rise 15–40 mm/s (room up) with a wobble, 1.5–3 s, only where the lens SDF + soft
cavity say joint fluid. MONITOR: lens mapping θ(r): distortion 0 % = rectilinear (tan), 50 % = equidistant (default,
as v4), 100 % = strong barrel (sin, kθmax = 0.8·π/2); colour fringe (R at r(1+0.008r²), B at r(1−0.008r²)); sensor
noise per 540-line pixel, every frame, 0.02·√gain·(0.15 + √col); vignette and notch as before. Picture 1024/768/512 px.
Smooth tracking: the One Euro filter on the right grip (Smooth tab) already does it. `scope.snapshot(n)` returns the
round monitor picture. Panel tab "Optics": Auto-exposure, Wet look, Particles + bubbles, Fringe + noise, Picture px,
Reset optics, live "Exposure ×g", sliders FOV / distortion / haze / Light. settings.optics.

### Phase 5 — Match the real look: BUILT (v10.0)
Desktop tune page (mouse-driven scope, no headset): sliders for colours, shine, fall-off, haze, FOV, distortion;
side-by-side panel with the user's screenshots from /reference-private (in .gitignore, never committed).
Suggest starting values from the screenshots. Presets saved as JSON.

**As built (v10.0):** `tune.html` + `js/tune.js` (page), `js/look.js` (plain JS maths + presets), `settings.look`.
PAGE: one WebGL canvas = the OR-monitor round picture (scope.screen material, same crop as scope.snapshot) on top and an
overview of the knee + rod (orbit, see-through scan) below (scissor). The real Scope class on a fake rod: mount pose in
the scan frame, rod tip = mount origin, -Z = shaft; drag 0.25°/px, wheel 0.5 mm (Shift 0.1), right/Shift-drag slide
0.05 mm/px, W/S A/D R/F 1 mm, Q/E roll 5°, ←/→ light post 10°. VIEWS (scan mm, lens view incl. the 30° tilt aimed at t,
image up scan +y): notch [-12,-38,14]→[-4,-32,0]; medial [14,-44,18]→[18,-52,-6]; lateral [-22,-44,18]→[-24,-52,-6];
patellofemoral [-4,-37,15]→[0,-25,13] (up -z); suprapatellar pouch [-4,4,6]→[-4,2,-30]. Stop rule as in MR.
SCREENSHOTS: file picker, kept only in this browser (IndexedDB), never uploaded; /reference-private is .gitignored (tests
only). fitCircle: per row inside the black frame, the first non-dark pixel (lum ≥ 0.07) from each side = circle edge;
Kåsa least squares, 4 outlier rounds; y0..y1 = frame rows (a big circle cut by the frame: the page is masked). Drawn with
the circle radius = 0.98 × half the square (as the monitor). Drag/wheel adjusts. STATS (r < 0.9 R, pixels with all
channels ≤ 12/255 = void, not measured): linear mean colour, brightness, saturation = mean (max−min)/max after dividing
by the mean colour (cast-free), contrast = std of ln(L + 0.001), edge/centre. MATCH: 4–5 steps, each:
ln(R/G), ln(B/G) gains move 0.8 × the log error (→ warm/tint), Light % × ratio^0.8, saturation × ratio^0.7 (≤ 160 %),
contrast × ratio^0.7 (50–200 %). CAMERA (monitor shader, after red-out): saturation around luminance, then white
balance gains camGains(warm, tint) = e^(0.4w − 0.2t), e^(0.4t), e^(−0.4w − 0.2t), luminance-normalised, then contrast
L' = 0.18 (L/0.18)^c, then vignette (look.vignettePct, default 40 = v9). MATERIALS (applyLook): tissue colour, clear coat
× filmPct (≤ 1), clear coat roughness × spotPct, roughness × roughPct, shader detail × detailPct (colour + bump +
roughness variation), fall-off (D0/d)^falloff (2 = inverse square), FILL = bounce light: + diffuse × fillPct × 0.6/π ×
gain × fall-off (no shine), haze colour; soft tissue: synovium colour (plica/mucosum/fronds keep their ratio), fat pad,
vessels. Fixed on the way: with clear coat 0 ("Wet look off", film 0 %) the v9 shader did not compile (#ifdef USE_CLEARCOAT).
PRESETS: file = { kind 'knee-scope-look', look, optics {autoExp, wet, distortPct, hazePct, saline, camera}, scope
{fovDeg, lightPct} } (never calibration / registration / lens angle); Save (download), Load, built-in list, Reset;
the main page's Import JSON accepts the same file. BUILT-IN (matched to the user's 4 screenshots at the matching views,
fill 35 %): "SD camera, olive" warm 40 green 52 sat 150 contrast 70 light 80; "SD camera, cream" (notch) warm −13 green 10
sat 140 contrast 55 light 145; "HD camera, pink" warm −32 pink 39 sat 150 contrast 60 light 76. Default look = v9.0.
Headset Optics tab shows "Look: <name>".

### Phase 6 — Speed and test: BUILT (v11.0)
Hold 72 fps in the Quest 3 browser. Timed diagnostic tour of 9 landmarks reachable at 90° (patellofemoral joint,
trochlea, notch with ACL, PCL, medial condyle and plateau, medial meniscus anterior and posterior horns, lateral
compartment, lateral meniscus, popliteus hiatus), counting bone hits.
- Speed (js/perf.js): ask the headset for 72 Hz; fps meter (2 s), worst frame, CPU ms of scope + headset view, GPU ms of
  the scope picture where the browser allows it, triangles. Auto speed steps (scope picture only): 0 full, 1 ≤768 px,
  2 512 px, 3 512 px 2× smoothing, 4 + picture every 2nd frame. Down below 92 % of the target (3 s settle), up after 10 s
  at ≥98 % (wait 30 s, doubling, after a step proved slow). Step saved (settings.perf). Shader warm-up before MR
  (scope.prewarm). Panel canvas only redrawn/uploaded when something on it changed.
- Tour (js/tour.js, js/tourmath.js, panel tab "Tour"): 10 target points (MM horns = 2) on the atlas surfaces, found
  offline from the atlas geometry (scan frame mm in STOPS); meniscus points follow the trace warp, the patella point the
  patella sliders. Seen = within 12° of the view centre, 3–25 mm, line of sight clear of bone/menisci, lens not in soft
  tissue, for 1 s (or 2 s). Fixed order; trigger = start, A = skip. Scores: time, real tip path mm, bone/cartilage hits
  (tip < 0.5 mm, re-armed at 1.5 mm), missed. Results (last 50) in settings.tour.results; page button "Export tour results".

---

## PROBE PLAN — second instrument (probe hook), one phase per session
1 model + calibration like the scope (BUILT v13.0–v13.2) · 2 3-landmark accuracy check on the atlas knee (BUILT v14.0) ·
3 1€ filter on the tip + freeze/warning on tracking loss (BUILT v15.0) · 4 tip/shaft collision with the atlas bones, haptic
pulse, cartilage-scuff count (BUILT v16.0) · 5 hook in the scope view at true scale, meniscus dents and lifts (BUILT v17.0) ·
6 triangulation metrics + drill (BUILT v18.0). Probe plan complete; the shaver comes later.

### Probe Phase 2 — 3-landmark check: BUILT (v14.0)
Probe tab -> "Landmark check": touch 3 spots on the atlas femur (trochlear groove, medial condyle front-most point, lateral
notch wall; normals in 3 directions) with the hook tip; optional scope touch on the same spot first. Per spot: gap to the
virtual surface (SDF) + distance to the spot. PASS = |gap| ≤ 2 mm and spot ≤ 5 mm. Cause from the scope touches (probe /
registration / both / knee shifted). "Apply tip shift" = least-squares tip shift from the gaps -> probe fine adjust.
Results with the accuracy checks. Details: PROGRESS.md.

### Probe Phase 3 — smoothing + tracking-loss freeze: BUILT (v15.0)
Probe gets its own One Euro filter (settings.probeFilter; Smooth tab "Sliders for: SCOPE / PROBE"). Tracking guard
(js/trackguard.js, plain JS; js/track.js InstrumentTrack, used for BOTH instruments): a frame is bad when the controller is
not seen, XRPose.emulatedPosition (only after that controller once reported a real position), a glitch jump (tip > 25 mm in
one frame AND > 3 m/s), or a frozen position (grip < 0.2 mm in 0.3 s while turning > 3°). Bad = instrument FROZEN at the last
good pose, drawn red, one buzz, monitor warning ("Scope tracking lost" big / "PROBE TRACKING LOST" corner); back after
0.4 s of good frames (jumps, no slide), light buzz. Raw grips for calibration / registration / checks / probe check only
while trusted. settings.track { guard, instr }. Details: PROGRESS.md.

### Probe Phase 4 — contact, buzz, cartilage scuffs: BUILT (v16.0)
js/contactmath.js (plain): probe = tip (0.7 mm) + hook leg (0.7 mm, last 2.5 mm = tip) + shaft (1.5 mm, from 2 mm behind the
bend); scope = last 20 mm of the 4 mm sheath. segmentGap walks the joint SDF (bone + cartilage + patella + menisci) without
skipping points nearer than touch + 1 mm. ContactTracker: touch < touchMM (settings.contact.touchMM, default 1), ends at
+1 mm; scuffs = probe shaft on cartilage, tip dragged > 50 mm/s (mean over 0.15–0.2 s) on cartilage, scope sheath on
cartilage. js/contact.js: tissue = meniscus / cartilage (parts.cartilageDist, BVH on the atlas cartilage meshes) / bone;
pulses (bone 0.55, cartilage 0.3, meniscus 0.18; scuff 1.0 90 ms), monitor flash "CARTILAGE SCUFF" + "Scuffs n";
Probe tab -> "Contact + scuffs…" (page 'probeContact'); tour results save `scuffs`. Details: PROGRESS.md.

### Probe Phase 5 — hook in the scope view, meniscus dents + lifts: BUILT (v17.0)
js/probe.js: metal copy of the probe on SCOPE_LAYER (scopeLook 'plain'), true scale on the same line as the drawn probe and
contactmath (shaft 3 mm, 2 mm taper to the bend, hook leg 5 mm 1.8 -> 1.4 mm, tip 1.6 mm); hidden when frozen or
settings.probe.inScope off. js/soft.js: probe hook leg + shaft push soft tissue (uPA/uPB, radius 2 mm, no trail;
scope.probeScan()). js/dentmath.js (plain): DentTracker engages when the hook (tip or leg) enters a meniscus field
(parts.menDistKey, through the trace warp): remembers the probe point (hook parameter), entry E and normal n0; V = n0·dn +
Dt·friction (≤ 5 mm), centre = touched surface point + Dt; DENT (from above/side: R 3.5 mm across, T 2.5 mm into the tissue,
friction 0.3) or LIFT (n0·up < −0.3, from below: R 7 mm, T 30 mm, friction 1, outer rim held: 0.35 at free 0); lets go when
backed out 0.3 mm / > 15 mm away / not seen; spring back 0.12 s. js/dent.js: vertex shader patch on the atlas meniscus
materials (`before` of scopeLook; `_free` attribute from freeOfVertices), Dent.update before scope.render, text() ->
monitor/panel/debug. settings.contact.dent; Contact page "In scope" + "Dents". Picture only (stop rule/contact unchanged).

### Probe Phase 6 — triangulation metrics + drill: BUILT (v18.0)
js/trimath.js (plain): inPicture (scope camera frame point -> mm, deg off centre, clock 1–12, why edge/behind/far/close;
2° inside the round picture, 1–60 mm), lineClear (sphere trace on stopDist, last 1.5 mm skipped), segDist, axisAngle,
TriStats (active only with both instruments tracked, scope in the joint, probe tip ≤ 25 mm from bone; in view %, finds =
time until in view + 0.3 s hold, minus the hold; loss = seen then out > 0.5 s; not-seen tip path (jumps > 30 mm ignored);
touches + blind touches with contact hysteresis), TriDrill (5 DRILL targets: see 3–40 mm -> probe tip in view -> tip within
reachMM while seen; holds 0.3 s; skip/stop; result). js/tri.js Triangulation: after contact.update; look() = camera frame
(scope.camera.matrixWorld) + lineClear(stopDist) + softHides (MeshBVH raycast on the js/soft.js meshes as built, hits
within pushMM of the lens or 2 mm of the probe hook/shaft ignored, last 2 mm skipped); red-out = not seen; marker ball
(scope layer); monitor lines via scope.tourLines (bottom left, unless the tour runs); hint "Probe ↙ 52°"
(settings.tri.hint). Page 'probeTri' (Probe tab "Triangulation…"); scope-hand trigger = start, A = skip.
settings.tri { hint, marker, reachMM, results (last 50) }; page box "Triangulation drill results" + export.

## DISEASE PLAN — pathology cases + the probe as a shaver, one phase per session
Asked by the user (4 Dec 2026): a disease module with meniscal tears and ACL pathology; move tears with the hook probe; the
probe should also work as a shaver. Cases are chosen on a new headset tab "Disease" (settings.disease.caseId). Hard surfaces
stay where the real Sawbones is (KEY RULE); a torn piece that moves is virtual only (the silicone menisci have no tear).
### Disease Phase 1 — meniscal tears you can move with the hook: BUILT (v26.0)
- 8 cases (js/tearmath.js TEAR_CASES): normal; MM vertical longitudinal (posterior horn, ~12 mm, 4 mm from the rim, STABLE);
  MM bucket handle in place (~42 mm); MM bucket handle DISPLACED (starts 9 mm toward the notch); MM horizontal cleavage
  (posterior horn + body); MM flap (oblique / parrot-beak, 9 mm cut at 45°); MM posterior root tear (complete radial, LaPrade
  type 2); LM radial (body / posterior horn junction, 60 % of the width).
- Torn meshes built offline (tools/parts/tears.mjs, ~65 s, after atlas.mjs): exact SDF of the atlas meniscus minus a thin slit
  (0.45–2 mm), 0.25 mm grid, surface nets, Taubin, meshopt simplify with the slit lips locked, Draco ->
  models/atlas/tears/<geo>.glb + tears.json (sizes, quality: shape within 0.03 mm away from the cut, slit open, 0 bridges).
- App (js/disease.js): the torn mesh replaces the atlas meniscus (parts.setMeniscusGeometry: same material, trace warp, squash,
  dents). Torn pieces: shift (longitudinal inner fragment, horizontal upper leaf as a local bump, radial edges) or hinge (flap).
  The drawn probe hook presses into a piece = takes hold; the piece follows press + slide (friction), within limits (not into the
  rim / tibia, maxMM; a stable tear slips off the hook at its limit). Bucket handle + flap stay where left (the press ratchets),
  others spring back. Events: Hooked / let go / slipped / UNSTABLE (> 3 mm, longitudinal tears only) / REDUCED.
- Stop rule, contact and box mode use the torn meniscus AS IT IS NOW (parts.tearHook: the part that stays + each moved piece);
  box mode leaves the held piece out so the drawn probe can carry it. Dents wait while a piece is held.
- Disease tab: case list, description, live status (moved mm, most, verdict, last event), Reset case (also A), Show name (on the monitor)
  (off = find it yourself), Buzz. OR monitor: case name + "Hooked inner fragment: x mm".
### Disease Phase 2 — ACL pathology: BUILT (v27.0)
- 5 ACL cases (js/aclmath.js ACL_CASES), chosen on the Disease tab's ACL page (settings.disease.aclId; a meniscus case can be on
  at the same time): normal; complete midsubstance tear (van der List type III: two stumps with frayed "mop" ends + blood, the
  tibial stump fallen forward); proximal avulsion off the femur (type I: empty lateral wall with a few wisps, the ligament lying
  back on the PCL); partial tear (AM bundle torn = two short stumps, PL bundle intact but lax at 90°); chronic tear healed onto
  the PCL (thin pale remnant from the tibia to the PCL, wall empty: false continuity, Crain group 1).
- Built from the atlas ACL band: tools/parts/acl.mjs measures the fitted atlas ACL + PCL tubes (ring topology -> centre line +
  ellipse cross-sections) -> models/atlas/acl.json; the app builds each case's mesh from it (stumps = tapered tube pieces with
  domed torn ends and fibre strands; vertex colours for blood / scar).
- Probe tension test (same hold-and-move idea as the tears): the drawn hook leg behind the ligament / a stump pushes it the way
  it moves. Intact = TAUT, firm end point at 2.5 mm (strong buzz), then the hook slips off and it springs back. Torn = LAX:
  stumps swing about their footprint, stay where left and settle back slowly; femoral avulsion: lift it, "reaches the wall"
  within 5 mm of its footprint; partial PL bundle / chronic remnant: soft end point at 5 / 6 mm.
- Box-mode knee positions: each piece has a femur weight (femoral stump follows the femur, tibial stays).
- Limits: the ACL is virtual soft tissue (the Sawbones has none): it never stops the scope or the probe. The 2.5 / 5 / 6 mm end
  points are simulator choices. The atlas ACL is 21.9 mm long (real mean ~32 mm, Duthon 2006).
### Disease Phase 3 — the probe as a shaver
Probe hand switches probe <-> shaver (button + a controller shortcut), shaver model (4.5 mm, window, 30 mm in view), trigger =
run, window direction from the hand roll. Removes meniscus (torn pieces first) through a removal field + local remesh; the stop
rule follows; sound + debris in the saline; a stable rim is kept or not (scored later).
### Disease Phase 4 — shaver on soft tissue + ACL stumps
Synovium, fat pad, ACL stump debridement; bleeding haze when the soft tissue is shaved; cartilage damage if the window faces it.
### Disease Phase 5 — case scoring
Hidden case (name off), diagnosis quiz on the tab, resection quality (rim kept, smooth edge, how much removed), cartilage hits,
time; results saved like the tour (settings.disease.results) + export.
Sources for the tear types and rules: Weiss CB et al. Non-operative treatment of meniscal tears. J Bone Joint Surg Am
1989;71(6):811-22 (PMID 2745476; stable longitudinal tears, the < 3 mm probing rule); LaPrade CM et al. Meniscal root tears: a
classification system based on tear morphology. Am J Sports Med 2015;43(2):363-9 (PMID 25451789); Anderson AF et al. ISAKOS
classification of meniscal tears. Am J Sports Med 2011;39(5):926-32 (PMID 21411745); Arnoczky SP, Warren RF. Microvasculature
of the human meniscus. Am J Sports Med 1982;10(2):90-5 (PMID 7081532; red-white zones).
ACL sources: van der List JP et al. The location of ACL tears: a prevalence study using MRI. Orthop J Sports Med
2017;5(6):2325967117709966 (doi 10.1177/2325967117709966; types I–V by remnant length, type I 16 %, type III 52 %); Sherman MF
et al. Am J Sports Med 1991;19(3):243-55 (doi 10.1177/036354659101900307; tear location patterns); Crain EH et al. Variation in
ACL scar pattern. Arthroscopy 2005;21(1):19-24 (doi 10.1016/j.arthro.2004.09.015; scar onto the PCL 38 %, roof 8 %, lateral wall
12 %, none 42 %); Sonnery-Cottet B et al. Arthroscopy 2009;25(7):728-32 (doi 10.1016/j.arthro.2008.12.018; isolated AM / PL
bundle tears at arthroscopy); Temponi EF et al. Rev Bras Ortop 2015;50(1):9-15 (doi 10.1016/j.rboe.2015.02.003; partial tears
10–27 %, arthroscopic assessment of the remnant); Duthon VB et al. Anatomy of the ACL. Knee Surg Sports Traumatol Arthrosc
2006;14(3):204-13 (doi 10.1007/s00167-005-0679-9; length ~32 mm, width 7–12 mm, AM tight in flexion).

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
- **5b: arthroscopic look → replaced by REALISM PLAN Phases 2–5.** Wet tissue, tissue colours (cartilage, meniscus, ligament, synovium), fluid haze,
  camera effects. Fat pad / synovium may need to be modelled (not in the scan).
- Done when: the structures show in the monitor view, stay aligned, and look arthroscopic.

## Step 6 — Collisions + feedback (→ REALISM PLAN Phase 1 stop rule + Phase 3 soft tissue)
- Detect when the rod tip touches or enters a structure (bounding volumes, then triangles if fast enough).
- Feedback: controller vibration, a colour flash on the monitor, a sound.
- Done when: touching tissue gives feedback within 100 ms and FPS stays above 72.

## Step 7 — Diagnostic tour tasks + scores (→ REALISM PLAN Phase 6: BUILT v11.0)
- Task list: visualise structures in order (for example suprapatellar pouch, medial gutter, ACL, PCL, medial and lateral menisci, lateral gutter).
- A structure counts as seen when it is in the view centre for 1 s at a set distance.
- Scores: total time, camera (tip) path length in mm, number of tissue hits, tasks missed.
- Save results with date; export as JSON.

## Step 8 — Accuracy check: BUILT (v12.0), real-headset test pending
- User touches the landmarks again; the app reports the error in mm against the saved registration.
- Pass or fail against a set limit (suggest 3 mm). Show a drift warning.
- Repeat a pivot check on demand.
- As built (v12.0, js/check.js + js/checkmath.js, panel tab "Check"): trigger = start, then touch dots (0.5 s still,
  ≤ 1.5 mm, as in Register); each touch vs apply(saved T, scan dot) in mm, shown per dot next to its registration error.
  A = result. PASS = RMS ≤ limit (default 3 mm; button 1.5/2/2.5/3/4/5) and no dot > 1.5 × limit.
  Drift = rigid fit predicted -> touched: common shift (mean dot move) ≥ 2 mm or turn ≥ 2° = warning; also RMS grown
  ≥ 1 mm since the first check of the same registration (settings.reg.stamp). Warning on the OR monitor corner.
  "Register from these dots" = dots-only Horn fit from the check touches (Registrar.solveDots). Pivot check: swing about
  a dent; spread of the SAVED tip (good < 1.5, fair < 3 mm) + new pivot fit; real tip ≥ 2 mm from the saved = "rod moved
  in its clamp"; "Use new tip" saves it. settings.check { limitMM, results (last 50) }; web page box "Accuracy check".

---

## Open questions
- Fiducial limit for step 8: 3 mm OK? (built with 3 mm default, changeable on the Check tab)
- Fat pad and synovium: not in the scan → REALISM PLAN Phase 3.

## Box mode (portal box trainer)

Goal: practise triangulation and full diagnostic knee arthroscopy through a fixed cardboard box. The box holes are real portals: they act as pivots (fulcrum) and give portal friction. A virtual knee sits inside the box. Sawbones mode stays as it is.

Physical setup
- Box taped/clamped to the table. Front wall: AL hole (high, near top edge) and AM hole, spaced like the AL–AM portals on the Sawbones knee.
- TOP hole: on the top surface near the front edge = AM portal for figure-of-4. Its distance from AL should equal the AL–AM distance (±1 cm).
- v25.0 (user's choice, 4 Dec 2026), two OPTIONAL holes so positions look as in theatre:
  - TOP-AM: on the top surface beside TOP, AL–AM apart (suggested: parallel to the front edge, on the same side as AM is from AL).
    Extension and valgus lie on their BACK: TOP = AL portal, TOP-AM = AM portal, front of the knee up. TOP is reused (no extra AL hole).
  - LOW: on the front wall straight BELOW AL, AL–AM apart. Figure-of-4 lies on its LATERAL side: LOW = AL portal, AL = AM portal,
    front of the knee toward the user, shin across toward the AM side.
  - Without them the v24 behaviour stays (extension / valgus stand up on AL + AM; figure-of-4 turns toward TOP).
- Holes covered with slit rubber. Scope rod on right controller, probe rod on left controller (same rods as Sawbones mode).
- Knee side: same as Sawbones mode by default; setting to switch right/left.

Calibration
- Box mode menu → "Calibrate box": touch scope tip to the centre of AL, then AM, then TOP; press trigger for each. Average ~0.5 s of still samples per point.
- v21.0 default = SWING method: scope pushed through each hole, trigger, handle swung in a small circle for 3 s; hole = point closest to all rod lines (needs swing ≥ 5°, lines meet ≤ 2 mm). Touch method kept as an option.
- Box frame: origin = AL; x = AL→AM flattened to horizontal; y = world up; z = x × y.
- Each hole stores its wall's inward direction: front holes = horizontal, perpendicular to AL→AM, pointing away from the user; TOP hole = down.
- Save calibration in localStorage (wrapped in try/catch). On start offer "Use saved calibration".
- After calibration show AL–AM and AL–TOP distances in cm; warn if they differ by more than 1 cm.
- v25.0: after TOP the calibration asks for LOW and TOP-AM (A = skip). Box page "Add LOW hole" / "Add TOP-AM hole" calibrates just
  that hole; "Forget LOW + TOP-AM". They are saved in BOX coordinates (from AL, along AL->AM / up / across), so they stay right after
  AL / AM / TOP are calibrated again or the box comes back by its anchor. Pairs checked vs AL–AM: TOP–TOP-AM, LOW–AL (AL–TOP only
  while there is no LOW hole).

Fulcrum lock
- An instrument is "in" a hole when its rod passes within 1 cm of the hole point and its tip is past that wall. One instrument per hole; either instrument may use any hole.
- While in a hole: H = smoothed rod handle point (controller attach point); L = rod length (handle to tip).
  d = unit(hole − H); depth = max(0, L − |hole − H|); tip = hole + d × depth.
  The virtual rod always passes exactly through the hole.
- Rod roll (rotation around its own axis) still comes from the controller, so the 30° view and light post work as now.
- Instrument leaves the hole when depth < 0.5 cm.
- Smoothing: One-Euro filter on controller position and rotation. Tune: steady when hand is still, no visible lag.

Checks (accuracy targets)
- Live depth readout in cm per instrument (target error ≤ 3 mm against cm marks on the rod).
- Re-touch check: touching a hole shows distance from its saved point in mm (target ≤ 2 mm).
- Passthrough overlay (toggle): rings on holes, virtual rod lines, box outline — must sit on the real box and rods.

Knee placement (step 2)
- Atlas knee from Sawbones mode, placed so its AL and AM portal points sit on the AL and AM holes. Proximal tibia fixed to the box frame.

Positions (step 3) — switched by a free controller button, animated over ~1 s
1. 90° flexion (default)
2. Full extension
3. 20–30° flexion + valgus (medial compartment opens a few mm; tunable)
4. Figure-of-4: ~90° flexion + varus (lateral compartment opens; tunable). Whole knee turned around the AL portal so its AM portal sits under the TOP hole.
- Femur and patella move with position; tibia stays fixed to the box (except the figure-of-4 turn).
- v25.0: each position lies on its hole pair (js/boxmath.js siteFor / kneePlacement(site)): 90° on AL + AM; extension, valgus on
  TOP + TOP-AM (on its back); figure-of-4 on LOW + AL (lateral side down). The knee slides to the new pair in 1 s (blendPlacement).
  Knee position page: where it lies, which hole is which portal, which way the foot points. Monitor: "Scope: use TOP + TOP-AM"
  when an instrument is in a hole that is not a portal in this position.
- v22.0 built: positions on the "Knee position…" page (Box page) or left thumbstick press. 90° = the scan as is (~86°).
  Defaults: valgus at 25° flexion opens the medial side 4 mm; figure-of-4 opens the lateral side 4 mm (sliders 0–8 mm, 20–30°).

Contact (step 4)
- Scope and probe tips cannot pass through bone or cartilage. On contact: short controller vibration, red image edge, count a "cartilage hit". Soft tissue still bends away as in Sawbones mode.
- v23.0 built: the drawn instrument in a hole slides back along its rod so its tip stays on the surface (scope lens 0.5 mm off bone,
  cartilage and menisci; probe hook + round tip on bone / cartilage; the probe may press a meniscus in "Meniscus gives" mm, default 3,
  counted from where it touched, so dents / lifts still work and a thin edge cannot be passed). Push = how far the hand is past the stop
  (no force feedback in a box, so it stands for the force). Touch: buzz (scope here, probe from the contact check), thin red edge.
  Pushing on: red edge + light buzz grow. Cartilage HIT = push ≥ "Hit at" (default 3 mm) on cartilage, once per contact: strong buzz,
  "CARTILAGE HIT" on the monitor, counted (gentle probing is not a hit). Shafts are not stopped (the contact check counts shaft scuffs).
  Box page -> "Contact (n)…". settings.box.contact { on, hitMM, giveMM, buzz, red }.

Tasks and scoring (step 5)
- Drills: image centering, periscoping, triangulation (touch targets with the probe tip as seen in the scope).
- 14-point diagnostic round; a point counts as seen when centred in view at close range for 1 s.
- Metrics: time, scope and probe path length, cartilage hits, missed points.

Build order: one step per session. Step 1 = Calibration + Fulcrum lock + Checks.

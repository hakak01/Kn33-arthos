# Module notes (detailed, moved word for word from CLAUDE.md on 4 Dec 2026)
Grep a file name, e.g. `grep -n "^## .*js/acl.js" docs/MODULES.md`, then read only that section.
After a session, update only the changed module's section.

# Build plan (finished, from the old CLAUDE.md)
## Build plan (one step per session)
Done: 1 skeleton + rod; 2 rod calibration; 3 landmarks + registration; 4 scope view on an OR monitor;
5a inside parts from the user's 2nd scan. Now the REALISM PLAN (SPEC.md), one phase per session:
- Phase 1 stop rule (joint SDF, closed bones, point refine, envelope, debug overlay): BUILT v6.0.
- Phase 2 atlas knee (Open Knee(s) oks001) warped onto the Sawbones; meniscus trace: BUILT v7.0.
- Phase 3 soft tissue that bends (synovium + pouch + fat pad, medial plica, lig. mucosum, fronds; red-out): BUILT v8.0.
- Phase 4 scope optics (wet looks, tip light fall-off, auto-exposure, haze, particles/bubbles, lens, fringe, noise): BUILT v9.0.
- Phase 5 desktop tune page + user screenshots (/reference-private, never committed): BUILT v10.0.
- Phase 6 72 fps (auto speed) + timed 9-landmark diagnostic tour: BUILT v11.0.
- Step 8 accuracy check (dots again vs saved fit, pass/fail, drift, pivot check): BUILT v12.0. Next: real Quest test of v11–v18.

# Second instrument: probe hook (PROBE PLAN, one phase per session; see PROGRESS.md)

## js/probe.js · js/probemath.js · js/shaftcal.js (probe phase 1: model + calibration)
Phase 1 BUILT v13.0 (model + pivot calibration + hand swap); v13.1 shaft by 2 scope-tip touches (js/shaftcal.js);
v13.2 probe calibrated by the SAME js/calibration.js Calibrator as the scope (store/label/hand options -> settings.probe:
tip, shaft roll, wander) + Adjust page (adjDeg tilt/turn, adjMM tip shift, live drift: probe.js LiveWander;
probemath.effective). js/pivotcap.js removed. Tab pages 'probe' + 'probeAdj' + 'probeCheck'.
js/probe.js (model, settings.probe, pointsWorld), js/probemath.js (hook geometry, effective), tab "Probe" (11 tabs). Tests: tests/probe.test.mjs, tests/probe.test.cjs.

## js/probecheck.js (probe phase 2: 3-landmark check)
Phase 2 BUILT v14.0: js/probecheck.js ProbeChecker (page 'probeCheck', Probe tab button "Landmark check…"): 3 atlas femur spots
(probemath PROBE_MARKS, from tools/parts/probemarks.mjs: trochlear groove, medial condyle front, lateral notch wall; normals
in 3 directions), yellow ball (room on top + scope layer), probe-hand trigger = probe touch, scope-hand trigger = optional scope
touch, A = start/result; gap = scope.hardDist at the tip, spot distance; probemath gradeMarks (PASS |gap| ≤ 2, spot ≤ 5 mm;
cause probe/registration/both/spot/unknown) + tipShift (eigen solve of (Rᵀn)·d = gap, -> adjMM "Apply tip shift");
results in settings.check.results kind 'probeMarks' (checkSummary).

## js/trackguard.js · js/track.js (probe phase 3: smoothing + tracking-loss freeze)
Phase 3 BUILT v15.0: js/trackguard.js TrackGuard (plain; states ok/lost/recover; not seen, emulatedPosition after a real
one, jump > 25 mm & > 3 m/s, frozen position) + js/track.js InstrumentTrack (One Euro + guard, mount frozen/red, change
'lost'/'back' -> buzz) for BOTH instruments (main.js rodTrack/probeTrack, trustedGrip(role) feeds every rawGrip);
settings.probeFilter, settings.track { guard, instr }; Smooth tab "Sliders for: SCOPE/PROBE", "Tracking guard", state line.
Tests: tests/track.test.mjs, tests/track.test.cjs (patches XRFrame.getPose: IWER marks every pose emulated).

## js/contactmath.js · js/contact.js (probe phase 4: contact, buzz, scuffs)
Phase 4 BUILT v16.0: js/contactmath.js (plain: segmentGap SDF walk, probeGaps tip/hook/shaft, ContactTracker touches +
scuffs, pulseFor) + js/contact.js Contact (main.js `contact`; drawn probe + scope sheath vs joint SDF incl. menisci; tissue
via parts.cartilageDist = BVH on atlas cartilage meshes; buzz; scuffs = shaft on cartilage / fast tip drag / scope sheath on
cartilage; monitor scope.contactLines + 'CARTILAGE SCUFF' flash; page 'probeContact'; settings.contact { on, buzz, touchMM,
scope }; tour result `scuffs`). Tests: tests/contact.test.mjs, tests/contact.test.cjs.

## js/dentmath.js · js/dent.js (probe phase 5: hook in the scope view, meniscus dents)
Phase 5 BUILT v17.0: probe.js scope copy (metal, SCOPE_LAYER, true scale; settings.probe.inScope; hidden when frozen);
soft.js probe push (uPA/uPB/uPR/uPW, scope.probePoints -> probeScan); js/dentmath.js DentTracker (dent from above, lift from
below; plain) + js/dent.js (meniscus shader patch via scopeLook `before`, `_free` attribute, main.js `dent`, update before
scope.render; settings.contact.dent; Contact page "In scope" / "Dents"; monitor "Med. meniscus: dent x mm").
Tests: tests/dent.test.mjs, tests/hook.test.cjs.

## js/trimath.js · js/tri.js (probe phase 6: triangulation drill)
Phase 6 BUILT v18.0: js/trimath.js (plain: inPicture camera-frame point -> mm/deg/clock, lineClear, segDist, axisAngle,
TriStats in-view %/finds/losses/not-seen path + touches, TriDrill 5 DRILL targets see -> probe in view -> touch) + js/tri.js
Triangulation (main.js `tri`, after contact.update; tip seen = in the round picture, 1–60 mm, clear of bone/menisci
(stopDist) AND soft tissue (MeshBVH ray on the js/soft.js meshes, pushed zones ignored); marker ball on the scope layer;
monitor lines via scope.tourLines; page 'probeTri' (Probe tab "Triangulation…"), scope-hand trigger = start, A = skip;
settings.tri { hint, marker, reachMM, results }; page box "Triangulation drill results"). Tests: tests/tri.test.mjs,
tests/tri.test.cjs. PROBE PLAN COMPLETE. Next: real Quest test of v13–v18. Shaver later.

## js/hands.js (hand swap, v18.1)
"left"/"right" in code are ROLES: xr.left = probe/pointer hand, xr.right = scope hand (settings.hands.swap exchanges them).
v18.1 js/hands.js: swapHands() (Probe tab "Probe hand" -> main.js swapHandsNow) parks the scope calib + probe calibration keys
in settings.hands.other, so each CONTROLLER keeps its rod calibration (first swap copies tip/direction across). Panel TEXTS are
written for the NORMAL setup (scope RIGHT, probe LEFT, A/X); panel.js `words` = swapWords() exchanges LEFT/RIGHT + A/X while swapped.
Tests: tests/hands.test.mjs, probe.test.cjs.

# Box mode (SPEC.md "Box mode", one step per session): steps 1-4 BUILT (v19.0, v20.0, v22.0, v23.0)

## js/boxmath.js · js/boxmode.js (box steps 1–2 + v20.2 anchor, v21.0 swing calibration)
js/boxmath.js (plain: boxFrame, fulcrum, HoleLock, Sampler) + js/boxmode.js (BoxMode: calibration, fulcrum on the smoothed mounts
after js/track.js, depth, re-touch, overlay; main.js `box`, headset page 'box' via Manual tab "Box mode…"; settings.box { on, side,
overlay, cal, results }). Sawbones mode untouched when settings.box.on is false. Tests: tests/box.test.mjs, tests/box.test.cjs. Step 2 BUILT v20.0: kneeT() (boxmath kneePlacement: tibia fixed, portal points on AL/AM; main.js boxKnee() sets reg.T = box pose while box mode is on, Sawbones registration stashed; settings.box.portals). v20.2: Quest anchor at AL for the saved box (settings.box.cal anchorId/relHas/rel, box.sessionStart/updateAnchor), lock in at 8 mm / out < 3 mm, main.js unBoxReg(). v21.0 SWING calibration (default; settings.box.method swing/touch): scope through the hole + 3 s handle swing, hole = boxmath linePivot of the raw rod lines (main.js ctx scopeLine), swingGrade, LineSampler; same for the hole check.

## js/posemath.js · js/kneepose.js · js/parts.js setPose (box step 3: knee positions)
Step 3 BUILT v22.0 (knee positions): js/posemath.js (plain: buildPoseModel = flexion axis from circles on the posterior
condyles (±3 mm sagittal slice), femur shaft -> restFlex (scan ~86°), contact samples + rest gaps vs tibia + menisci, patella
tendon (tubercle T, pole P0); solvePose = turn about the axis, settle along tibia u, balance/valgus/varus tilt about the closed
side's contact (open = medial − lateral gap vs the scan), patella: tendon length + trochlea gap (secant on radial shift,
root nearest 0.7 × knee turn); partialPose/partialTable = part turn about the axis for tissue between the bones) +
js/kneepose.js KneePose (main.js `kneePose`, update before boxKnee; 1 s animation, fast solve while moving; settings.box.pose
{ id flex90|ext|valgus|fig4, valgusMM, varusMM, valgusFlexDeg }; left thumbstick press = next (xr.onLeftStick); page 'boxPos'
"Knee position…" on the Box page). js/parts.js setPose(F, P, pivot): femMat/femInv (atlas femur + femoral cartilage),
patPose (atlas patella = patPose × sliders), deform() soft tissue + ACL/PCL by femurW weights through partialTable,
restPoint() (cavity/fat fields), followPoint() (tour, drill, probe spots), boneFields() = models/atlas/bone_sdf.bin
(tools/parts/bonesdf.mjs: femur + tibia fields apart). scope.hardDist uses the split fields ONLY while posed (Sawbones
mode unchanged). boxmath turnPlacement: figure-of-4 turns the whole knee about its AL portal (AM portal toward TOP).
Tests: tests/pose.test.mjs, tests/pose.test.cjs.

## js/boxmode.js afterKnee · js/boxmath.js stopDepth (box step 4: contact)
Step 4 BUILT v23.0 (contact): box.afterKnee(dt) (main.js, after boxKnee + kneeToRoom; box.update() = fulcrum only): an instrument
in a hole: boxmath stopDepth (prev drawn depth: slide back if a turn put it in, then advance to the hand depth, step = clearance,
never past a surface) on clearance(pts) in the scan frame (main.js ctx kneeSDF = contact.hardDist, parts.menDist, contact.tissue);
scope = lens point, 0.5 mm, menisci if scope.menisciStop; probe = 5 hook points (bend..tip, r 0.7 mm) + giveStop (meniscus hard until
touched, then ENGAGED: that point may go giveMM in along the touch normal, released 0.3 mm back out). Mount slid back by the push.
PushTracker (contact on at push 0.5 mm, off 0.5 mm back out; hit = push ≥ hitMM, once, re-arm < hitMM/2; hits per tissue),
pushPulse, resistance buzz, box.redEdge() -> scope.redEdge -> monitor uniform `red` (rim), box.flash 'CARTILAGE HIT' -> scope.warn,
box.monitorLines() -> scope.contactLines; page 'boxContact' (Box page "Contact (n)…"); settings.box.contact { on, hitMM 3, giveMM 3,
buzz, red }; speed CPU 'box'. Tests: tests/boxstop.test.mjs, tests/boxcontact.test.cjs (~4 min). Next: step 5 (tasks + scoring).

## tools/parts/anatomy.mjs · LEVEL box knee · parts.squashMenisci (v24.0 anatomy fixes)
v24.0 anatomy fixes (user's box test): tools/parts/anatomy.mjs (numbers only: plateau, ACL/PCL footprints in % AP depth, horns,
gaps per compartment, AL portal paths vs ACL; ATLAS_OUT=dir for a trial build). atlas.mjs ACL_TIB_BACK_M 4.5 mm (ACL tibial
footprint moved back along the tibia AP axis, back onto bone; centre 40 %, front edge 10.7 mm; manifest acl.tibialBackMM; rerun
soft.mjs after). Box knee LEVEL (default; settings.box.pose.level; posemath inp.level: gaps femoral -> tibial cartilage, both sides
= the closer side's scan gap, so at 90° the condyles sit alike; kneepose setLevel; page button "Condyles: LEVEL / AS SCANNED";
parts.squashMenisci() after setPose: meniscus vertices down along the tibia up to 0.3 mm under the femur, max 5 mm, then along
the femur gradient; render only, stop-rule fields unchanged). boxmath sideOf + boxmode fig4Text: figure-of-4 lies on its lateral
side only with the TOP hole straight above AL (+ AL–AM spacing). Tests: tests/levelpose.test.mjs, tests/level.test.cjs; pose.test.cjs runs with level OFF.

## js/boxmath.js sites · LOW + TOP-AM holes (v25.0)
v25.0 optional holes (user's answer): LOW (front wall, straight below AL) + TOP-AM (top, beside TOP); boxmath HOLE_IDS al am top low tam,
boxFrame(.., extra) with extra in BOX coordinates (toBox/fromBox; settings.box.cal.extra { low, lowHas, tam, tamHas }), pairCheck;
SITES front (AL+AM) / top (TOP = AL portal, TOP-AM = AM portal, front of the knee up) / low (LOW = AL portal, AL = AM portal, lateral
side down); siteFor(poseId, frame): ext + valgus -> top, fig4 -> low when both holes exist; kneePlacement(frame, tib, portals, site);
blendPlacement (1 s slide, about the portal midpoint); old turnPlacement only when there is no LOW hole. boxmode: kneeT() site +
blend (ctx.poseId), setHole / forgetExtras / aButton (A skips LOW, TOP-AM in "Calibrate box"), placeText, portalWarn (monitor),
depthLine "(AL portal)". Tests: tests/boxsites.test.mjs, tests/boxsites.test.cjs.

# Disease module (DISEASE PLAN in SPEC.md, one phase per session): phase 1 BUILT v26.0, phase 2 BUILT v27.0

## js/tearmath.js · js/disease.js · tools/parts/tears.mjs (disease phase 1: meniscal tears)
Phase 1 meniscal tears: js/tearmath.js (plain, Node + app: TEAR_GEOS cut shapes in the meniscus POLAR frame (js/menwarp.js,
θ 0 ant / 90 med / 180 post; s = 0 free edge … 1 rim; cuts long / horiz (height table hc in tears.json) / radial / flap (flapTri)),
TEAR_CASES (8: none, mm_long STABLE, mm_bucket, mm_bucket_disp (start 9 mm to the notch), mm_horiz, mm_flap, mm_root, lm_radial;
move { maxMM, stays, friction, judge, L, sigma, maxDeg }), cutDist (builder), Tear: weights per piece (shift / hinge), movePoint,
unmove + restOf (inverse, damped from several starts), dist(p, excl) = min(part that stays = intact field with moved pieces'
regions taken out, each moved piece via restOf), constrain, update(g hook) -> events grab / release / slip / unstable (judge only,
> 3 mm) / reduced; stays = press ratchets, let go 1 mm back (TEAR_TRACK)). tools/parts/tears.mjs (after atlas.mjs, ~65 s; prints
numbers only) -> models/atlas/tears/<geo>.glb + tears.json. js/disease.js Disease (main.js `disease`, update before dent.update;
loads the GLB (Draco), parts.setMeniscusGeometry(key, geo|null) (menIntact keeps the atlas mesh; same material / warp / squash),
parts.tearHook { key, dist(p, box) } used by menDist(x, y, z, box) + menDistKey; moves only the piece's vertices from a rest copy
taken when parts.menVersion changes (warp / squash), pushes them out of bone, local normals; buzz on the probe hand; view() /
monitorLines()). Dent waits while a piece is held (main.js probeOK). Box kneeSDF men = menDist(.., true) (held piece left out).
Tab "Disease" (12 tabs, x = 20 + i·47): cases, status, Reset case (= A), Show name (monitor), Buzz. settings.disease { caseId,
showName, buzz }. Tests: tests/tear.test.mjs (Node), tests/disease.test.cjs (emulator; disease-*.png).

## js/aclmath.js · js/acl.js · tools/parts/acl.mjs (disease phase 2: ACL)
Phase 2 ACL BUILT v27.0: tools/parts/acl.mjs (dev, ~0.4 s, after atlas.mjs; numbers only) fits the atlas ACL + PCL tubes by ring
topology -> models/atlas/acl.json (centre line, ellipse rings U/a/b, t 0 tibial footprint … 1 femoral; up/ant/med axes; ACL 21.9 mm).
js/aclmath.js (plain, Node + app): ACL_CASES (intact, acl_mid, acl_fem, acl_partial, acl_chronic), Band (at(t), paramOf), buildAcl
(geometry: tube() stumps with mop fibres(), blood / pale vertex colours + blotch(); pieces: tent = both ends fixed, D·tentShape,
limMM, end firm|soft, laxMM, tauS; hinge = stump turned about its footprint A (maxDeg, slow settle); fixed = wall wisps), AclModel
(one-sided hook contact: 13 leg samples vs the band ellipse, push along the remembered side, release by plain distance, slip
> 3 mm; events hook / release / slip / end / lax / wall; femur weight fw for box-mode knee positions: blendPt/unblendDir).
js/acl.js AclDisease (main.js `acl`, load() after parts.load, update(dt) after disease.update): takes over parts.atlasMeshes.acl
(parts.aclOwner: parts.deform skips the ACL, setPose calls acl.poseChanged()), white color attribute + material.vertexColors,
swaps the geometry per case, buzz on the probe hand, view() / verdict() / monitorLines() ("ACL: <short>", "Hooked <piece>: x mm").
ACL is VIRTUAL soft tissue only (never stops the scope / probe; not in contact.js). Page 'diseaseAcl' (Disease tab group buttons
"Menisci: …" / "ACL: …" at y 78; A = reset). settings.disease.aclId. Tests: tests/acl.test.mjs, tests/acl.test.cjs (acl-*.png).
Next: phase 3 (the probe as a shaver).

## js/shavermath.js · js/shaver.js (disease phase 3: the probe as a shaver)
Phase 3 BUILT v28.0. js/shavermath.js (plain, Node + app): SHAVER (4.5 mm tube R 2.25 mm; round end 1.5 mm past the probe's bend
on the REAL shaft line; side window 2.4–6.9 mm behind the end, ±50°, winDeg from the hook (default 180 = opposite the hook: the
back of the real probe touches); bite sphere 2.2 mm; pass depth 2 mm (torn 3 mm) at 4 (10) mm/s; held still (dwell 1.5 mm)
deeper at 1.5 mm/s up to 6 mm: the silicone meniscus stops the hand), shaverFrame(hookFrame, lenM, winDeg), biteDepth, biteSphere,
CutGrid (BUILT frame of one meniscus, 0.5 mm samples, margin 3 mm, R = distance to the removed tissue capped ±3 mm, men = meniscus
field; bite(c, r) min-union, dist/menAt trilinear, removedMM3/Pct, bytes() RG8 for the shader), CHUNK 16 + chunksOf/chunkCells,
wallMesh(G, cells) surface nets on R = 0 near the meniscus (faces into the removed side, −∇R normals, blocks join exactly),
rimOf (every 3° at half height: outer rim -> first removed point; kept ≥ 2 mm, thin, cut < 0.5 mm = segmental) + rimText.
js/tearmath.js Tear.tissueAt(p) (built point of the tissue, moved piece or not) + tornAt(b). js/shaver.js: shaveUniforms /
shaveBefore (meniscus material patch after the dent patch: `_sb` attribute = built xyz + w (0 surface, 1 cut wall), 3D texture
uCutTex RG = cut / meniscus; surface hidden where cut, wall hidden outside the meniscus, 0.06 mm overlap) + shaveAttr (parts.js
load + setMeniscusGeometry); ShaverModel (js/probe.js: room grey tube + orange window mark (green running, red cutting); scope
steel tube with window, spinning inner blade, dark core; last 30 mm detailed); Shaver (main.js `shaver`, update after acl.update:
grids made when switched on (prepare: menDistBuilt fill), window vs nearest meniscus (menDistKey), facing (cos 60°), contact =
tissue within reach + depth OR window on the uncut meniscus; builtOf: torn case via Tear.tissueAt, else trace warp inverse;
bite in the built frame; texture part upload (renderer.copyTextureToTexture from a never-drawn Data3DTexture sharing the bytes);
dirty wall blocks rebuilt ≤ 3 ms per frame (children of the meniscus mesh, same material, placed built -> now: warp, moved torn
piece, parts.squashPts); rim 0.25 s after the last bite; sound (Web Audio: motor saw 95 Hz, suction hiss, 14 Hz chewing by load;
unlocked by the Enter MR click); debris (InstancedMesh, scope layer, sucked into the window, a third float free); buzz on the probe
hand). parts.js: menCut[key] = CutGrid, cutOf (menDist / menDistKey = max(field, −cut)), menDistCut (torn field, js/disease.js),
squashPts. disease.js: resetN (new case / Reset = whole menisci). Main: hookLive (disease, ACL, dent off while the shaver is in
hand), probe.pushPoints (soft push radius 2.75 mm), contact.js shaverGaps (tip = end + window 5 mm, shaft from 7 mm), box mode
shaver stop points. xr.js: leftTriggerHeld (run), onLeftFlick (probe-hand thumbstick forward). Page 'diseaseShave' (Disease tab
group button "Shaver: …", A = reset shaving). settings.shaver { on, winDeg, sound, vol, debris }. Tests: tests/shaver.test.mjs,
tests/shaver.test.cjs (shaver-*.png).

# Files

## index.html
- index.html: page, import map, Enter/Exit MR, rod sliders, Export/Import, debug box.

## js/main.js
- js/main.js: renderer, scene, frame loop, rod mount (smoothed right grip); wires all modules.

## js/menu.js
- js/menu.js: headset panel layout, 12 tabs (Calib, Register, Scope, Parts, Menisci, Optics, Tour, Check, Probe, Disease, Smooth, Manual);
  Disease tab = 3 pages: 'disease' (menisci), 'diseaseAcl' and 'diseaseShave' (v28.0 shaver).

## js/scope.js
- js/scope.js: arthroscope camera at the tip (30° lens, light post, tip spot light, layer 4 only), fisheye OR monitor;
  near 0.5 mm, far 150 mm. Stop rule (updateTip): lens pulled back along the shaft to 0.5 mm outside bone/menisci
  (smoothed), joint envelope (soft push), "outside the joint"; debug overlay on the monitor.

## js/sdf.js
- js/sdf.js: joint SDF file reader + lookup (coarse 2 mm + fine 0.5 mm blocks), pullBack, gradient. Plain JS.

## js/viewer.js
- js/viewer.js: loads the knee (BVH for picking + nearest surface point); orbit viewer; knee pose/look helpers.

## js/landmarks.js · js/regmath.js
- js/landmarks.js: dots 1–7 tapped on the scan (outside MR), markers, ruler check.  js/regmath.js: Horn fit, scale, ICP.

## js/registration.js
- js/registration.js: MR registration (touch dots, fit, point refine: 30–40 trigger points, ICP onto the scanned
  femur/tibia/patella parts, mean error per bone), live tip-to-bone, anchor save/restore.

## js/xr.js · js/panel.js
- js/xr.js: enter/exit MR, controllers, laser to panels, hold B/Y to exit, right stick X, left squeeze.  js/panel.js: canvas headset panel.

## js/rod.js
- js/rod.js: virtual rod; calibrated tip/axis if present, else ROD_PARAMS sliders (page + headset).

## js/calibration.js
- js/calibration.js: calibration steps in MR (tip pivot, rod direction spin, wander test), texts, saving.

## js/check.js · js/checkmath.js (step 8: accuracy check)
- js/check.js (Step 8, tab Check): touch dots again -> error per dot vs the SAVED fit (reg.T), PASS = RMS ≤ limit (3 mm)
  and no dot > 1.5 × limit; drift = common shift ≥ 2 mm / turn ≥ 2° of all dots, or RMS +1 mm since the first check of
  the same registration (settings.reg.stamp); check.warning() -> OR monitor corner; "Register from these dots"
  (reg.solveDots); pivot check (saved tip spread + new pivot fit, "Use new tip"). js/checkmath.js: checkDots, driftTrend,
  pivotCheck (plain JS). settings.check { limitMM, results last 50 }; page box "Accuracy check" (checkSummary).

## js/calibmath.js · js/oneeuro.js
- js/calibmath.js: pure-JS solvers (pivot, axis, 3×3 eigen).  js/oneeuro.js: One Euro filter for the right grip.

## js/calnew.js · js/calnewmath.js (v29.0: NEW calibration method, tried next to the OLD one)
Setting "Calibration: OLD / NEW" (default OLD; old Calib page button row y 870, or the NEW / Compare pages). The OLD code
(calibration.js, calibmath.js, shaftcal.js, check.js) is NOT changed. Storage: OLD stays in knee-mr-settings-v1; NEW in its own
key knee-mr-calib-new-v1 { mode, radiusMM {scope, probe}, cmpDots, scope, probe (SCOPE/PROBE_CAL_KEYS of hands.js + hasPivot,
pivotTipM, dirDeg, lineMM, travelMM, runs), a (dimple A: room + scan via reg.T), results (Compare rounds, last 30) }. While NEW is
on, its values are copied INTO settings.calib / settings.probe (every module reads those) and OLD is parked in memory;
settings.setSaveView puts OLD back when the main key is saved (export adds calibNew). main.js wraps calib.trigger,
probeCal.trigger, shaft.start, check.useNewTip: in NEW they send you to the NEW page instead. Hand swap blocked in NEW.
Import: beforeImport (OLD back) / afterImport (calibNew from the file, or the mode as before).
calnewmath.js (plain): solvePivotNew = algebraic pivot (6×6 normal equations of R·tip − pivot = −t, one outlier pass, reject
RMS > 1.5 mm, swing ≥ 15°); solveSlide = tube slide (PCA line of the tip points, axis = mean Rᵀd, sign to the tip; ≥ 20 mm
travel, ≥ 5 runs (countRuns, 10 mm), ≤ 2° / 2 mm); trueTip = pivot + radius × axis; gapGrade green ≤ 2 / amber ≤ 4 / red.
calnew.js CalNew: pages 'calNew' (menu setTab('cal') shows it while NEW; steps tip 5 s auto-stop -> dimple A saved, axis
while the trigger is HELD (o.held), check = 0.5 s average of the rod end centre (tip − radius × dir) vs dimple A, radius ±0.25 mm)
and 'calCompare' (both modes: A + 3 dots (Other dot), tip vs reg.T × scan dot, saved per mode + instrument, mean per mode).
Dimple A: room point in the MR session it was found, else through the registration (block on the knee board).
Tests: tests/calnew.test.mjs, tests/calnew.test.cjs.

## js/settings.js · js/debug.js · tools/glb_summary.py
- js/settings.js: localStorage + Export/Import JSON.  js/debug.js: debug text.  tools/glb_summary.py: model summary.

## label.html · js/label.js · js/partlabels.js
- label.html + js/label.js: phone label tool, knee_open.glb (-> knee_open_labels.json) or ?scan=knee knee.glb (-> knee_labels.json).
  js/partlabels.js: 16 labels (ids 10+ stored as letters) + colour guess (shared).

## js/parts.js (scanned parts + atlas)
- js/parts.js: loads models/parts (manifest + .glb, knee.glb frame) + joint_sdf.bin, colours / Photo look, closed bones
  (inside drawn flat bone colour), closestBone (scanned bone only, for the point refine), patella sliders (patInv).
- js/parts.js also loads the atlas (DRACOLoader, decoder from jsDelivr three@0.176.0): settings.parts.atlas = ATLAS view
  (default), parts.sdf = atlas SDF then; menDist() = meniscus distance through the trace warp.

## tools/parts: build.mjs · sdf.mjs · close.mjs · sdfbuild.mjs · atlas.mjs · stl.mjs · warp.mjs
- tools/parts (Node, `npm install` there; print numbers only): build.mjs = split + align + patella -> models/parts;
  THEN sdf.mjs = close bone holes (close.mjs: ear clip / fan, refine, bi-Laplacian fairing) + joint SDF
  (sdfbuild.mjs: exact distance + fast winding-number sign) -> models/parts/joint_sdf.bin (gzip). Rerun after build.mjs.
  THEN atlas.mjs (Phase 2, ~7 min; needs tools/atlas/fetch.sh once: Open Knee(s) oks001 STLs, not committed):
  atlas fitted to the scanned bones (stl.mjs reader, warp.mjs non-rigid warp, js/menwarp.js meniscus warp, ACL/PCL bands)
  -> models/atlas/atlas.glb (Draco) + manifest.json + joint_sdf.bin. Licence CC BY-SA 3.0: CREDITS.md.

## js/menwarp.js
- js/menwarp.js: meniscus polar warp (profile per 10°: rims + top heights; exact inverse). Plain JS, shared with Node.

## js/meniscus.js
- js/meniscus.js: meniscus trace (Menisci tab): hold right trigger, slide the tip along a rim; let go = fit; A = next rim.

## js/soft.js · tools/parts/soft.mjs · isosurf.mjs (realism phase 3: soft tissue)
- Phase 3: tools/parts/soft.mjs (after atlas.mjs, ~40 s; isosurf.mjs = grid sampling + surface nets + Taubin) ->
  models/atlas/soft.glb (synovium = capsule lining + suprapatellar pouch + fat pad as ONE implicit surface; medial plica;
  ligamentum mucosum; fronds; attribute _SOFT = free, fat, phase, sway) + soft_cavity.bin (cavity + fat fields, KSDF 2 mm)
  + soft.json. js/soft.js: vertex shader pushes tissue out of the scope line (radius pushMM, falloff exp(-d/1.6R)),
  spring back = 7 past scope places fading exp(-age/springS) (real clock); triplanar vessel/lobule canvas texture;
  tissueAt() -> red-out (pink) / fat haze (yellow) on the monitor. Scope.updateTip saves lensScan/dirScan for it.
  settings.soft { on, pushMM, springS, sway }; Parts tab: "Soft tissue" + "Scope pushes tissue N mm".
  Soft parts never stop the lens; ATLAS view hides the scanned capsule + fat pad (parts.replaced()).

## js/optics.js (realism phase 4: scope optics)
- Phase 4: js/optics.js: scopeLook(material, kind) patches Standard/Physical materials (onBeforeCompile; js/soft.js passes
  its own patch as `before`): tip-light fall-off (inverse square, 1 at 20 mm, replaces three's clamped one, spot lights only),
  saline haze + highlight roll-off (only while OPT_U.uScope = 1, set around the scope render), shader tissue detail per kind
  (cartilage, bone, meniscus circumferential fibres via manifest frame c/u, ligament fibres along its main axis + vessels,
  soft villi/lobules; bump by screen derivatives). wetMaterial() = MeshPhysicalMaterial clear coat. Saline = GPU particles
  (wrap around the camera) + JS bubbles (real clock, rise room-up, only where scope.isSaline). Meter = 32×32 GPU shrink +
  readRenderTargetPixelsAsync (then UNBIND PIXEL_PACK_BUFFER: three leaves it bound and other reads fail) -> scope.gain.
  js/scope.js: light = LIGHT_BASE × gain (auto) or × Light %; monitor shader: lensUV (distortK/lensTheta, 50 % = equidistant),
  colour fringe, sensor noise ∝ √gain; snapshot(n) = the round monitor picture (tests, Phase 5 tune page).
  settings.optics { autoExp, wet, distortPct, hazePct, saline, camera, res }; panel tab "Optics".

## js/look.js · tune.html · js/tune.js (realism phase 5: look + tune page)
- Phase 5: settings.look (tissue colours, filmPct, spotPct, roughPct, detailPct, falloff power, fillPct = bounce light,
  warm/tint white balance, satPct, contrastPct, vignettePct). js/optics.js applyLook() (via parts.setLook/setWet) + uniforms
  uFallExp/uDetail/uFill; js/soft.js setLook(); monitor shader: saturation -> white balance gains (look.js camGains) ->
  contrast (log, pivot 0.18) -> vignette. js/look.js (plain JS): camGains/warmTintOf, fitCircle (round picture in a
  screenshot, frame rows y0..y1), circleStats (cast-free saturation, near-black = void, not measured), matchStep (damped),
  BUILTIN presets (from the user's 4 screenshots), presetOf/isPreset (kind 'knee-scope-look': look + PRESET_OPTICS/SCOPE keys
  only; main page Import JSON accepts it, calibration untouched). tune.html + js/tune.js: desktop tune page, fake rod on a
  mouse-driven mount (scan-frame pose), 5 VIEWS, monitor picture + overview by scissor in one canvas, screenshots in
  IndexedDB ('knee-tune-refs'), sliders, Match colours (4–5 steps), Save/Load preset. Settings also saved on pagehide.

## js/perf.js · js/tourmath.js · js/tour.js (realism phase 6: speed + tour)
- Phase 6: js/perf.js Speed: asks 72 Hz (session.updateTargetFrameRate), fps (2 s window), worst frame, CPU ms (scope, view),
  GPU ms (EXT_disjoint_timer_query_webgl2 if any), tris. Auto speed LEVELS (scope picture only, scope.applySettings reads
  speed.caps()): 0 full, 1 ≤768 px, 2 512, 3 512 + 2× MSAA, 4 + picture every 2nd frame. Down < 92 % of hz (3 s settle),
  up after 10 s ≥ 98 % (ban 30 s, doubling). settings.perf { auto, level, hz } (level saved quietly with S.save()).
  scope.prewarm() = compileAsync of kneeWrap + saline with the scope light visible and scope.rt bound + one meter pass.
  panel.js draw() skips redraw/upload when its key (all labels/states) is unchanged.
  js/tourmath.js (plain): STOPS (9 stops, 10 points, scan frame mm, from the atlas geometry; follows patella / meniscus
  warp), viewCheck (cone 12°, 3–25 mm, line of sight via stopDist, last 1.5 mm skipped), HitCounter (0.5 / 1.5 mm), clock.
  js/tour.js Tour: state idle/run/done, update(dt) after scope.render (scope.tipScan, hardTipMM, lensScan, toScan),
  hold holdS with 0.25 s grace, path (jumps > 30 mm ignored), results -> settings.tour.results (last 50; merge accepts
  objects only for key 'results'), monitorLines() -> scope.tourLines (bottom left), marker sphere (scope layer).
  Tour tab: trigger = start, A = skip. Page: "Diagnostic tour results" box + Export tour results.

# Testing

## tests/ — every test and how it is called (runner: tests/run.sh)
- Container cannot reach jsDelivr: serve three + three-mesh-bvh from `npm pack` folders (`<dir>/pkgs/<name>-<version>/package`)
  via Playwright routing. Serve the repo with `python3 -m http.server`.
- Node: `node tests/calibmath.test.mjs "$PWD/js/calibmath.js"`, same for regmath. Browser: `node tests/mr.test.cjs <dir> <url>`, reg, scope.
  Emulator is software-rendered (~10 fps): mr/reg tests switch the scope view off.
  Session 5a: `node tests/parts.test.mjs` (Node), `tests/label.test.cjs <dir> <url>/label.html`, `tests/parts.test.cjs`.
  Phase 1: `node tests/sdf.test.mjs` (hole closing, SDF, pull-back); parts.test.cjs has the stop rule checks (scan view).
  Phase 2: `node tests/atlas.test.mjs` (warp + meniscus warp maths), `tests/atlas.test.cjs <dir> <url>` (atlas view,
  stop rule on the atlas, meniscus trace, reload). Draco decoder comes from the three npm pack (examples/jsm/libs/draco).
  Phase 3: `node tests/soft.test.mjs` (surface nets, built files), `tests/soft.test.cjs <dir> <url>` (fat pad on entry,
  push clearance, spring back, red-out, settings; writes soft-*.png scope pictures into <dir>).
  Phase 4: `tests/optics.test.cjs <dir> <url>` (materials, lens maths, fall-off 6 vs 12 mm, auto-exposure, haze, bubbles,
  switches, reload; writes optics-*.png = monitor pictures, look at them).
  Phase 5: `node tests/look.test.mjs` (Node); `tests/tune.test.cjs <dir> <url>/tune.html` (no IWER; mouse, views, sliders,
  synthetic screenshot + match, presets, reload, main page uses the look; matches reference-private/*.jpg if present;
  writes tune-*.png). The tune page runs ~1 fps in the container: the test sets optics.res 512.
  Phase 6: `node tests/tour.test.mjs` (Node: view check, hits, results saving, auto speed steps);
  `tests/tour.test.cjs <dir> <url>` (stops on surfaces, warm-up, full tour with the rod driven to each point (0° lens),
  hits, trigger/A, marker, auto speed on the slow emulator, export, reload; writes tour-*.png). Older browser tests switch
  settings.perf.auto off after loading (the emulator's ~10 fps would make Auto speed shrink the picture).
  Step 8: `node tests/check.test.mjs` (Node: pass/fail, drift by shift / turn, one bad dot is not drift, trend, pivot
  check, saving); `tests/check.test.cjs <dir> <url>` (Check tab, PASS, knee moved 4 mm -> FAIL + drift + monitor warning,
  register from these dots, limit, pivot check with the rod slipped 3 mm + Use new tip, page box, reload; check-*.png).
  Probe: `node tests/probe.test.mjs` (hook maths, phase 2 spots/grade/tip shift); `tests/probe.test.cjs <dir> <url>`
  (calibration, Adjust, 2 touches, swap); `tests/probecheck.test.cjs <dir> <url>` (landmark check: PASS, knee moved =
  registration, probe tip off = probe + Apply tip shift; probecheck-*.png). Phase 4: `node tests/contact.test.mjs`,
  `tests/contact.test.cjs <dir> <url>` (tissue, touch + buzz, shaft / drag / scope scuffs, switches, tour; contact-*.png).
  Phase 5: `node tests/dent.test.mjs`, `tests/hook.test.cjs <dir> <url>` (scope ON, 0° lens: hook in the picture, soft push,
  dent, lift, switches, frozen; hook-*.png; the emulator is ~2 fps with the scope on: glitch jumps must be metres).
  Probe phase 6: `node tests/tri.test.mjs`; `tests/tri.test.cjs <dir> <url>` (scope ON, 0° lens: views planned for the
  5 drill targets, tip in view, clock position vs the pixels of the hook tip ball, soft tissue / bone hide it, loss, find,
  not-seen path, hint, full drill, skip, stop, results, reload; tri-*.png; ~5 min).
  Disease phase 1: `node tests/tear.test.mjs`; `tests/disease.test.cjs <dir> <url>` (cases on the tab, torn mesh swapped, hook +
  pull the bucket handle, stays, Reset, displaced -> reduced, stable tear slips + springs back, other cases, reload; ~5 min).
  Disease phase 2: `node tests/acl.test.mjs` (bands, built cases, probing maths); `tests/acl.test.cjs <dir> <url>` (ACL page, scope
  pictures of the 5 cases, hook pulls the intact ACL = TAUT + firm buzz, midsubstance stump = LAX, A = reset, knee position,
  meniscus + ACL case together, reload; ~2 min).
  Disease phase 3: `node tests/shaver.test.mjs` (shaver frame, cut depth, cut grid on the real medial meniscus, wall blocks, rim
  kept / thin / cut, displaced fragment via Tear.tissueAt); `tests/shaver.test.cjs <dir> <url>` (Shaver page, thumbstick switch,
  window on the meniscus + trigger = cut, stop rule follows, cut wall, picture, rim, window turned away, A = reset, displaced
  bucket handle shaved (torn piece), new case = whole, soft push + contact on the shaver; shaver-*.png; ~1 min).
  Packages: three-0.176.0, three-mesh-bvh-0.9.1, iwer-2.8.0.
- v29.0 `tests/calnew.test.mjs` (pivot, slide, true tip, colours, OLD / NEW keys, compare with a fake hand) and
  `tests/calnew.test.cjs` (~40 s: simulated rod; swirl, slide with `calNew.held` = test switch, check A, Compare NEW + OLD, reload).
- Quest 3 emulator IWER (`npm pack iwer`): `new IWER.XRDevice(IWER.metaQuest3).installRuntime({ forceInstall: true })`.
  Buttons 'trigger', 'a-button' (`__dev.controllers.right.updateButtonValue(id, 1)`). IWER's grip is offset from the set
  controller pose (see tests/reg.test.cjs). Ignore ERR_TUNNEL_CONNECTION_FAILED (controller models).
- `window.__app` exposes scene, camera, xr, rod, calib, reg, scope, monitor, parts, landmarks, menu, panel, settings, S.

# History — every version, newest first (archive)
Moved from PROGRESS.md on 4 Dec 2026, word for word. Read only when asked or a bug needs it: grep the heading,
e.g. `grep -n "^## v24.0" docs/HISTORY.md`, then read that entry only.

## v29.0 (5 Dec 2026): Calibration OLD / NEW (try a new calibration method without losing the old one)
**Asked:** restore point first (commit "restore point: old calibration", 4561126 = v28.0). Do not delete or change the old
calibration. Setting "Calibration: Old / New" in the headset menu, separate localStorage keys, default Old. New method with a
wooden block on the knee board (cone dimple A + a snug straight tube): 1. tip by algebraic pivot, 5 s swirl in A, RMS in mm,
reject > 1.5 mm, + rod radius along the axis; 2. axis: trigger held while the rod slides in and out of the tube 3 times;
3. instruments built from the measured tip + axis; 4. session check at A (green ≤ 2, amber 2–4, red > 4 mm). A Compare page in
both modes: dimple A + the same 3 Sawbones dots, mm error each. Knee lock with dimples B + C and the anchor: later, only if NEW stays.
**Built**
- `js/calnewmath.js` (plain): solvePivotNew (algebraic pivot: 6×6 normal equations of R·tip − pivot = −t; one outlier pass;
  swirl ≥ 15°; REJECTED above 1.5 mm RMS), solveSlide (tip points on the tube line by PCA; axis = mean Rᵀd, so rolling the rod
  in the tube does no harm; ≥ 20 mm travel, ≥ 5 slides, ≤ 2° spread, ≤ 2 mm off the line), trueTip, gapGrade, countRuns, quatToR.
- `js/calnew.js` CalNew: own key `knee-mr-calib-new-v1` (mode, rod radius per instrument (default 2 mm, ±0.25 mm buttons),
  scope + probe NEW values, dimple A, Compare rounds). NEW on: its values are copied into settings.calib / settings.probe
  (so rod, probe, scope, registration, box mode use them without changes) and OLD is parked; `settings.setSaveView` writes
  OLD back into the main key on every save; Export JSON adds `calibNew`; Import puts OLD in the old place.
  NEW page (Calib tab while NEW): Calib: NEW/OLD · Tool: Scope/Probe · Compare…; 1 Tip / 2 Axis / 3 Check A; trigger of the
  hand that holds the tool. Compare page: A + 3 dots (Other dot changes a dot), tip vs dot on the registered scan, A: rod end
  centre vs dimple A; rounds saved per mode; "Scope mean: OLD … · NEW …".
- `js/main.js`: CalNew wired (loaded right after the settings), routes trigger / A on the two pages; old calib.trigger,
  probeCal.trigger, shaft.start and check.useNewTip are blocked while NEW (they open the NEW page); hand swap blocked while NEW.
- `js/menu.js`: old Calib page gets a short row "Calibration: OLD (switch)" + "Compare OLD vs NEW…" (debug line moved down);
  pages calNew + calCompare. `js/settings.js`: setSaveView hook only. Old calibration files unchanged (git diff empty).
**Tested (container):** `tests/calnew.test.mjs` (new, 30 checks): pivot finds the tip within 0.08 mm, slipping 2.5 mm rejected,
5° cone refused; slide axis within 0.07°, 1 cycle / 10 mm / 6° tilt refused; true tip; colours; OLD / NEW keys never mixed
(live change, back to OLD, export, reload, hands swapped refused); session check + compare with a fake hand. ALL PASS.
`tests/calnew.test.cjs` (new, emulator, simulated rod): switch on the panel, 5 s swirl stops by itself and is accepted, slide
with the trigger held, true tip = real rod end, the virtual rod uses it, check at A green / 3 mm amber, old key untouched, old
probe step blocked, Compare NEW 0 mm vs OLD (3 mm off) 3.4 mm, reload keeps NEW, no page errors: ALL PASS.
All 24 Node tests pass; browser mr, probe, check pass. Panel pictures checked (old Calib page, NEW page, Compare page).
**On the Quest (user):**
1. Calib tab: press "Calibration: OLD (switch)" -> the NEW page. Tool: Scope. Set the rod radius (half the rod diameter).
2. 1 Tip: rod tip deep in dimple A, RIGHT trigger once, swirl in a wide cone; it stops after 5 s. Green ACCEPTED or REJECTED.
3. A, then 2 Axis: rod in the tube, HOLD the RIGHT trigger, slide in and out 3 times (about 3 cm), let go.
4. A, then 3 Check A: tip in dimple A, RIGHT trigger: gap in mm (green / amber / red). Tool: Probe and repeat with the LEFT trigger.
5. Compare…: register the knee if needed, then touch dimple A and dots 3, 4, 6 (or "Other dot"), trigger each, hold still.
   Press "Calib: NEW" on the same page to switch to OLD and do the same round. Do a few rounds each; read "Scope mean".
6. Tell me the numbers. NEW stays only if it is better; then dimples B + C and the anchor.

## v28.0 (4 Dec 2026): DISEASE PLAN phase 3, the probe as a shaver
**Built**
- The probe hand can hold a **4.5 mm shaver** instead of the probe hook. Switch: the Disease tab group button
  **Shaver: IN HAND / off**, the big button on the new **Shaver** page, or push the **probe-hand thumbstick FORWARD** (one push =
  one switch, a short buzz). settings.shaver { on, winDeg, sound, vol, debris } (saved, Export / Import).
- Shaver model (`js/shaver.js` ShaverModel): straight 4.5 mm tube on the line of the REAL probe shaft; its round end sits 1.5 mm past
  the probe's bend. Side window 4.5 mm long (2.4–6.9 mm behind the end), 100° wide. In the scope: steel tube, open window, a blade
  that spins while running, dark core; the last 30 mm drawn in detail. In the room: grey tube + window mark (orange; green when
  running; red when cutting).
- **Trigger (probe hand) = run.** Window direction comes from the hand roll (the window turns with the probe). Default window =
  opposite the hook, because the back of the real probe is what touches the silicone meniscus. Window 90° buttons turn it.
- Cutting (`js/shavermath.js` CutGrid): a grid of 0.5 mm points over each meniscus (built shape, before the trace warp, squash and
  moved torn pieces), so the cut follows the meniscus when the knee moves. Running + window facing the meniscus (within 60°) +
  touching = a bite (2.2 mm ball in front of the window): about 2 mm deep at 4 mm/s per pass (torn tissue: 3 mm at 10 mm/s). Hold
  the window still on the tissue (within 1.5 mm) and it goes deeper (1.5 mm/s, up to 6 mm), because the real silicone meniscus
  stops the hand. A displaced torn piece (bucket handle, flap) is found through Tear.tissueAt and goes faster.
- What you see: the meniscus surface is hidden where it is cut (shader + 3D texture), and a new cut wall mesh (surface nets in
  16-point blocks, only the changed blocks rebuilt, at most 3 ms per frame) closes the hole. The stop rule (scope and probe) uses
  the cut meniscus, so you can put the scope into the hole.
- Rim check 0.25 s after the last bite (every 3° at half height): **rim KEPT** (≥ 2 mm of outer rim), **thin** (< 2 mm) or
  **CUT THROUGH** (< 0.5 mm = segmental: loss of hoop tension). Shown on the Shaver page and the OR monitor (thin / cut only).
  Kept for scoring in phase 5 (shaver.rims()).
- Sound (Web Audio, no files): motor hum, suction hiss, chewing when cutting (louder with load). On / off and volume on the
  Shaver page; unlocked by the Enter MR click. Debris: small white bits in the saline, sucked into the window, about a third float
  free. Buzz on the probe hand while cutting.
- Shaver page (Disease tab, third group button): switch, status (RUNNING / CUTTING, removed mm³ and %, rim per meniscus), Window
  90° buttons, Reset shaving (A), Sound, Debris, volume, Buzz, help. A new disease case or Reset case = whole menisci again.
- While the shaver is in hand: the hook moves nothing (meniscal tears, ACL, dents off); contact and the soft-tissue push use the
  shaver tube (radius 2.75 mm); in box mode the drawn shaver stops where its end meets the virtual knee.
**Tested (container):** `node tests/shaver.test.mjs` (new) ALL PASS: shaver frame, cut depth + dwell, bite ball, cut grid on the
real medial meniscus (76 × 52 × 98 points, 2622 mm³), bite + stop field, byte code, a sweep from 120° to 190° = rim KEPT, cut wall
(on the cut, faces the removed side), blocks = whole wall (24 blocks, 1996 triangles), thin rim then cut through, reset,
displaced bucket handle shaved. `tests/shaver.test.cjs` (new, Quest emulator, 64 s) ALL PASS: Shaver page, thumbstick switch (held
= one switch), window on the meniscus + trigger = cut (depth, buzz, debris, removed mm³, stop rule follows, cut wall), scope picture
before / after (2041 pixels changed; looked at: a clean scooped cut), rim KEPT, window turned away = no cut, A = reset, displaced
bucket handle shaved (torn piece, deeper), new case = whole, soft push radius + contact on the shaver, switch back to the hook,
sound running, no page errors. All Node tests pass. All Node tests pass (23). Older browser tests
rerun, all pass: disease, acl, hook, contact, probe, boxcontact (with shaver: 11 passed, 0 failed, 9.5 min).
**Medical sources used (PubMed):** Lee SJ et al. Am J Sports Med 2006;34(8):1334-44 (doi 10.1177/0363546506286786: segmental
meniscectomy (rim cut through, loss of hoop tension) = total meniscectomy for contact stress; keep as much meniscus as possible);
Beaufils P et al. (2016 ESSKA meniscus consensus) Knee Surg Sports Traumatol Arthrosc 2017;25(2):335-346
(doi 10.1007/s00167-016-4407-4: when partial meniscectomy is done, remove as little as possible).
**Limits (phase 3):** the real silicone meniscus is not cut: the shaver goes deeper when you hold it still, but your hand still
meets the full silicone (KEY RULE broken here on purpose). The 2 mm "rim kept" limit is a simulator choice, not a published
value. Phase 4 will add: shaving synovium, fat pad and ACL stumps, bleeding haze, and cartilage damage when the window faces
cartilage. The window turns with the hand roll only (no separate window dial). Debris and sound are simple effects, not real fluid flow.
**On the Quest (user):**
1. Open the app (after the new pull request is merged), enter MR, scope + probe calibrated and the knee registered (or box mode).
2. Open the **Disease** tab and press **Shaver: off** (third button at the top). Press **Probe hand: PROBE HOOK** to switch, or push
   the probe-hand thumbstick FORWARD once. You feel a short buzz; the scope shows the shaver instead of the hook.
3. Put the back of the probe (the window side) on the free edge of the medial meniscus. Look at the window in the scope.
4. Pull the probe-hand trigger: you hear the motor. Sweep slowly along the free edge: you see the meniscus being cut, bits in the
   saline and feel a buzz. Hold still to go deeper. Let go of the trigger to stop.
5. Look at the Shaver page: removed mm³ and the rim (KEPT / thin / CUT THROUGH). Try to cut through the rim on purpose once.
6. Press A (or Reset shaving). Choose a meniscus case with a displaced bucket handle (Menisci page), switch to the shaver and
   shave the torn piece: it goes faster.
7. Press **Window 90° >** twice and back: see the window turn in the scope.
8. Push the thumbstick forward again: back to the probe hook.
9. Tell me: is the cutting speed right? Does the sound feel right (too loud / quiet)? Is the window side right on your rod?

## v27.0 (4 Dec 2026): DISEASE PLAN phase 2, ACL pathology you can probe with the hook
**Built**
- Disease tab now has two pages: the two buttons at the top switch between **Menisci: <case>** and **ACL: <case>**. A meniscus
  case and an ACL case can be on together. settings.disease.aclId (saved, Export / Import).
- 5 ACL cases (`js/aclmath.js`):
  1. **Normal ACL**: the atlas ACL itself.
  2. **Midsubstance tear** (van der List type III, acute): tibial stump 11.7 mm, femoral stump 6.9 mm, torn ends 9.9 mm apart,
     frayed "mop" fibres and blood on the ends; the tibial stump has fallen 6.2 mm forward.
  3. **Femoral avulsion** (type I, acute): lateral wall empty (a few wisps only); the ligament lies back on the PCL, its free end
     9.5 mm from its footprint.
  4. **Partial (AM torn)**: AM bundle = two short stumps; PL bundle intact, thinner, lax at 90° (soft end point).
  5. **Old tear on PCL** (chronic): thin pale remnant from the tibia to the PCL, empty wall: looks continuous, but LAX.
- Probe tension test: put the hook leg behind the ACL (or a stump) and pull. Intact: **TAUT, firm end point at 2.5 mm** (strong
  buzz); pull further and the hook slips off; it springs back. Torn: **LAX**; stumps swing about their footprint, stay where you
  leave them and settle back slowly. Femoral avulsion: lift it back up: "reaches the wall" when its end comes within 5 mm of the
  femoral footprint (repairable?). Partial PL bundle: soft end point at 5 mm; chronic remnant: soft end point at 6 mm.
- Panel: case list, what the case is and what to do, live status ("HOOKED the tibial stump: moved 4.4 mm"), verdict ("Probing:
  TAUT…" / "Probing: LAX…"), last event, Reset case (A), Show name, Buzz. OR monitor: "ACL: <case>" + "Hooked <piece>: x mm".
- Box mode knee positions: the femoral end of each piece follows the femur, the tibial end stays.
- `tools/parts/acl.mjs` (dev, 0.4 s) measures the fitted atlas ACL + PCL -> `models/atlas/acl.json` (5 KB): ACL 21.9 mm long,
  middle 9.8 × 5.1 mm, tibial footprint 27.4 mm in front of the PCL's, femoral footprint 11.0 mm more lateral. `js/acl.js` builds
  each case from it and takes over the atlas ACL mesh (parts.aclOwner).
**Tested (container):** `node tests/acl.test.mjs` (new) ALL PASS: band sizes, footprints on bone, every case's mesh (1762–4184
vertices, faces outward, stumps out of bone), blood / pale colours, intact taut 2.5 mm + slip + spring back, pushed from the
front, lateral miss = no touch, midsubstance LAX (7.6 mm) + stays + settles, avulsion lifted to the wall, partial soft 5 mm,
chronic soft 6 mm, posed knee. `tests/acl.test.cjs` (new, Quest emulator) ALL PASS (23 checks): ACL page, scope pictures of
all 5 cases (acl-*.png, looked at), hook pulls the intact ACL 6.5 mm -> TAUT + firm buzz, midsubstance stump -> LAX, A = reset,
knee position, MM bucket handle + femoral avulsion together, reload. All Node tests pass. Older browser tests all pass
(pose, level, disease, tour, optics, atlas, hook, contact, tri, mr, probe, boxsites, parts, soft); tests/pose.test.cjs now checks
the ACL by its moved vertices (js/acl.js owns it).
**Medical sources used (PubMed):** van der List JP, Mintz DN, DiFelice GS. Orthop J Sports Med 2017;5(6):2325967117709966
(doi 10.1177/2325967117709966: tear types I–V by remnant length; type I 16 %, type III 52 %); Sherman MF et al. Am J Sports Med
1991;19(3):243-55 (doi 10.1177/036354659101900307: tear location patterns); Crain EH et al. Arthroscopy 2005;21(1):19-24
(doi 10.1016/j.arthro.2004.09.015: ACL scar onto the PCL 38 %, roof 8 %, lateral wall 12 %, none 42 %); Sonnery-Cottet B et al.
Arthroscopy 2009;25(7):728-32 (doi 10.1016/j.arthro.2008.12.018: isolated AM / PL bundle tears seen at arthroscopy);
Temponi EF et al. Rev Bras Ortop 2015;50(1):9-15 (doi 10.1016/j.rboe.2015.02.003: partial tears 10–27 %); Duthon VB et al.
Knee Surg Sports Traumatol Arthrosc 2006;14(3):204-13 (doi 10.1007/s00167-005-0679-9: ACL ~32 mm long, 7–12 mm wide; AM bundle
lengthens, PL shortens in flexion).
**Limits (phase 2):** the ACL is virtual soft tissue (the Sawbones has none), so it never stops the scope or the probe and the
hook feels only the buzz. The end point values (2.5 / 5 / 6 mm) are simulator choices, not measured values. The atlas ACL is
short (21.9 mm; real mean ~32 mm) because it is the Open Knee(s) ACL warped onto this Sawbones. Tour stops on the ACL still point
at the normal ACL in the torn cases. The PCL is not torn in any case.
**On the Quest (user):**
1. Open the app (after the new pull request is merged), enter MR, scope + probe calibrated and the knee registered (or box mode).
2. Open the **Disease** tab and press **ACL: Normal ACL** at the top. Look into the notch with the scope.
3. Put the probe hook behind the ACL and pull it forward: it moves about 2.5 mm, a strong buzz, the panel says TAUT.
4. Press **Midsubstance tear**: look at the two frayed stumps. Hook the tibial stump and push it back: it moves far (LAX).
   Press A to reset.
5. Press **Femoral avulsion**: see the empty lateral wall; hook the ligament off the PCL and lift it toward the wall.
6. Try **Partial (AM torn)** and **Old tear on PCL**: they look continuous in parts, but probing shows a soft end point.
7. Turn **Show name** OFF and ask someone to pick a case: find and name it.
8. Tell me: do the ACL cases look and feel right (stump size, colour, how far they move, the end points)? Is 2.5 mm right for a
   normal ACL under the hook?
**Status at the end of v27.0 (moved from PROGRESS.md):**
- v27.0 (DISEASE PLAN phase 2: ACL pathology probed with the hook) BUILT on branch ccr-e47382a1-dn62io. v25.0 + v26.0 are on main
  (pull request #24 merged); the branch was restarted from main. A new pull request is needed to put v27.0 on GitHub Pages.
- Real Quest test pending for v21.0–v27.0 (steps in the entries below).
- Next: DISEASE PLAN phase 3 (the probe as a shaver). Box step 5 (tasks + scoring) still open.

## v26.0 (4 Dec 2026): DISEASE PLAN phase 1, meniscal tears you can move with the hook
**Asked:** a disease module with meniscal tears and ACL pathology (ACL tear); move tears with the hook probe; the probe should also
act as a shaver. Too big for one session, so SPEC.md now has a DISEASE PLAN (one phase per session): 1 meniscal tears (this),
2 ACL pathology, 3 probe as a shaver (meniscus), 4 shaver on soft tissue + ACL stumps, 5 case scoring.
**Built**
- `js/tearmath.js` (plain JS, Node + app): 6 tear shapes cut in the meniscus' own polar frame, 8 cases (Disease tab):
  normal; MM vertical longitudinal (posterior horn, 12 mm, 4 mm from the rim = red-white zone, STABLE: moves ≤ 2.2 mm, the hook
  slips off); MM bucket handle in place (42 mm, unstable, stays where you leave it); MM bucket handle DISPLACED (starts 9 mm
  toward the notch: push it back = "REDUCED"); MM horizontal cleavage (lift the upper leaf: a local bump, springs back); MM flap
  (oblique / parrot-beak, 9 mm cut at 45°: flip it about its base, it stays); MM posterior root tear (complete radial ~6 mm from the
  root, LaPrade type 2: the free end moves); LM radial (60 % of the width: pull an edge, the gap opens). The probe takes hold when
  the drawn hook presses into a torn piece; the piece follows the press + slide (friction 0.7–0.85) within its limits; UNSTABLE
  = moved > 3 mm (longitudinal tears only, the probing rule).
- `tools/parts/tears.mjs` -> `models/atlas/tears/` (6 Draco GLBs, 16–24 k triangles, 35–48 KB each, tears.json): exact distance
  of the atlas meniscus minus a thin slit (0.45–2 mm), 0.25 mm grid, surface nets, smoothing, simplified with the slit lips held.
  Checks: shape within 0.03 mm (median) of the atlas away from the cut, slit open 100 % (horizontal 99.6 %), 0 bridged triangles.
- `js/disease.js` (main.js `disease`): loads a case, swaps the atlas meniscus mesh (js/parts.js setMeniscusGeometry: same wet
  material, fibres, dents, meniscus trace warp, box squash), moves only the torn piece's vertices (pushed out of bone, local
  normals), probe-hand buzz (hooked / slipped / unstable / reduced). parts.tearHook: the scope stop rule, the contact check and
  box mode see the torn meniscus as it is now (moved pieces solid, their old place empty); box mode leaves the held piece out so
  the drawn probe can carry it. Meniscus dents wait while a piece is held.
- Headset tab **Disease** (12 tabs now): case list, what the tear is and what to do, live status (moved mm, most, stable /
  UNSTABLE, last event), Reset case (A does the same), Show name (on the monitor; OFF = find the tear yourself), Buzz. OR monitor: case
  name + "Hooked inner fragment: 7.6 mm". settings.disease { caseId, showName, buzz } (saved, Export / Import).
- CREDITS.md: the torn meshes are made from the atlas, so models/atlas/tears/ is CC BY-SA 3.0 like the atlas.
**Tested (container):** `node tests/tear.test.mjs` (new, real atlas fields): built files + sizes; cut + weights; bucket handle:
hooked, pulled 10 mm -> moved 8.5 mm + UNSTABLE, stop rule sees the moved piece (−0.9 mm) and its empty place (3.1 mm), rim wall
still there (0.9 mm), box mode leaves the held piece out, let go = stays, pushed back = REDUCED; displaced start 9.1 mm; stable
tear: ≤ 2.2 mm, slips off, springs back; no push into the rim (≤ 0.3 mm); flap lifted from below turns 25° and stays; horizontal
leaf lifts 1 mm as a bump (0.40 at 35°), never pushed down; radial edge opens 2.8 mm, stops at the other edge, springs back;
follows the trace warp. ALL PASS. `tests/disease.test.cjs` (new, emulator): all pass (first run, before the cached-mesh fix and the
CPU line were added; re-run still to do). Browser tests hook, probe, contact, mr, check, tour pass; boxcontact and optics were still running. Older Node tests pass (dent,
contact, probe, tri, boxstop, atlas). Browser tests updated for 12 tabs (check, optics, probe, tour).
**Medical sources used:** Weiss CB et al. J Bone Joint Surg Am 1989;71(6):811-22 (PMID 2745476: stable longitudinal tears heal;
the < 3 mm probing rule is in the paper's text); LaPrade CM et al. Am J Sports Med 2015;43(2):363-9 (PMID 25451789,
doi 10.1177/0363546514559684: root tear types, type 2 = complete radial tear within 9 mm of the root); Anderson AF et al. Am J Sports
Med 2011;39(5):926-32 (PMID 21411745: ISAKOS tear classification); Arnoczky SP, Warren RF. Am J Sports Med 1982;10(2):90-5
(PMID 7081532: meniscal blood supply, red-white zones).
**Limits (phase 1):** the real silicone menisci have no tear, so in Sawbones mode a moved piece is virtual only (the hook feels the
intact silicone). The slit itself is not in the stop rule (narrower than any instrument). Torn edges are clean cuts (no fraying).
**On the Quest (user):**
1. Open the app (after the pull request is merged), enter MR, scope + probe calibrated and the knee registered (or box mode).
2. Open the **Disease** tab. Press **MM bucket handle**. Look at the posterior horn of the medial meniscus with the scope: a thin
   dark line about 5 mm in from the rim.
3. With the probe hand, press the hook gently into the inner piece (short buzz, "Hooked: inner fragment"), then pull it toward the
   notch. The monitor shows how far it moved; past 3 mm the tab says UNSTABLE. Lift the hook off: the piece stays displaced.
4. Push it back with the hook until "REDUCED". Press A (or Reset case) to start again.
5. Try **MM longitudinal** (it should move < 3 mm and slip off: STABLE), **MM flap** (hook under the tip, lift and turn it),
   **MM horizontal** (hook into the cleavage at the free edge, lift the upper leaf), **LM radial** / **MM root tear** (pull an edge).
6. Turn **Show name** OFF and ask someone to pick a case: find and name the tear.
7. Tell me: do the tears look right in the scope (position, size, how the pieces move)? Which ACL pictures do you want first in phase 2?

## v25.0 (4 Dec 2026): box mode, LOW + TOP-AM holes (supine extension / valgus, figure-of-4 on its lateral side)
**Asked (user's answers to the v24.0 question):** 1. Yes to holes on the top surface for supine extension / valgus, but use the
existing TOP hole as the AL portal so only ONE new hole is needed (TOP-AM). 2. Instead of moving TOP straight above AL, cut a hole
BELOW AL: in figure-of-4 that LOW hole is the AL portal and the real AL hole is the AM portal.
**Both work.** Figure-of-4 with the lateral side down needs the AM portal straight above the AL portal, front of the knee toward you:
LOW (lower) + AL (upper) on the front wall is exactly that, and the rods still go in from the front as in theatre. Supine: front of the
knee up through the top surface, TOP = AL portal, TOP-AM = AM portal. The leg direction follows from where TOP-AM is cut (right knee:
TOP-AM parallel to the front edge on the AM side -> femur goes into the box, foot toward you, like standing at the foot of the table;
TOP-AM behind TOP -> you stand on the lateral side, foot to your right).
**Built**
- `js/boxmath.js`: HOLE_IDS al am top low tam (HOLE_NAMES LOW, TOP-AM); boxFrame(al, am, top, eye, extra): the optional holes come from
  BOX coordinates (toBox / fromBox: from AL along AL->AM, up, across), so they stay right after a new AL / AM / TOP calibration and with
  the Quest anchor. pairCheck: TOP–TOP-AM and LOW–AL vs AL–AM (AL–TOP only while there is no LOW). SITES front / top / low, sitePair,
  siteFor (ext + valgus -> top, fig4 -> low, only when both holes of the pair exist), kneePlacement(..., site) (front = as before;
  top / low: anterior = out of that wall, medial = AL-portal hole -> AM-portal hole, proximal = anterior × medial), blendPlacement
  (quaternion slerp about the portal midpoint, midpoint on a straight line: 1 s slide), dirWords (foot direction in words), sideOf
  also gives lowIdealMM. HoleLock skips missing holes and lets go of a forgotten one. depthText(id, f, note).
- `js/boxmode.js`: calibration AL, AM, TOP, then OPTIONAL LOW, TOP-AM (A = skip; keeps the saved one); setHole('low'|'tam') for one
  hole; forgetExtras(); aButton(). kneeT(): site from ctx.poseId() (main.js: the position id while positions work, else 90°), 1 s
  slide between pairs; old figure-of-4 turn toward TOP only without a LOW hole. placeText() (where the knee lies, which hole is which
  portal, foot direction, hints), fig4Text() (LOW straight below AL check; without LOW: "cut a LOW hole straight below AL"),
  portalWarn() -> OR monitor "Scope: use TOP + TOP-AM" when an instrument is in a hole that is not a portal now, depthLine
  "in TOP (AL portal)" / "(not a portal now)". Overlay rings on all holes; holes not used in this position are grey.
- `js/menu.js`: Box page: "Add LOW hole" / "Add TOP-AM hole" (then "LOW ✓ (redo)"), "Forget LOW + TOP-AM", 5 hole-check buttons
  (AL AM TOP LOW TOP-AM). Knee position page: placement line (pink). `js/settings.js` box.cal.extra { low, lowHas, tam, tamHas }.
- Sawbones mode untouched; a box without the new holes behaves as v24.0.
**Tested (container):** `node tests/boxsites.test.mjs` (new: box coordinates round trip and after a 30° box move, pair checks + text,
sites, top: front of the knee up / tibia level / foot toward you / portals on TOP + TOP-AM 0.00 mm; low: medial straight up = lateral
side down 0.0°, foot to your right; LOW 20° off -> 20.0° off lying; TOP-AM behind TOP -> foot to your right; blend rigid, midpoint on
a straight line, ≤ 3.3 mm per 5 % step; quaternion round trips; LOW / TOP-AM fulcrum lock; forgotten hole) ALL PASS.
`tests/boxsites.test.cjs` (new, emulator, real atlas): no extra holes = as v24 + hint; Add LOW / Add TOP-AM by touch (saved in box
coordinates, localStorage); extension slides there (mid-move seen), on its back with portals 0.00 mm on TOP / TOP-AM, registration =
box knee, femur straight; scope through TOP locked "(AL portal)", contact stop 0.51 mm off with 6.1 mm push; valgus on TOP + TOP-AM;
figure-of-4 on LOW + AL, 0.0° off lying on its lateral side, foot to your right; scope left in TOP -> monitor "Scope: use LOW + AL",
scope into LOW "(AL portal)"; overlay 5 rings (unused grey); full calibration with A skipping LOW and TOP-AM keeps them; reload;
Forget -> front again + "cut a LOW hole" hint; no page errors: ALL PASS.
Older tests updated for the new flow: box.test.cjs (after TOP the calibration asks for LOW; A, A = skip; depth line "(AL portal)"),
level.test.cjs (hint now "Cut a LOW hole 4.8 cm straight below AL"). All Node tests pass; browser box, boxsites, level, pose,
boxcontact, mr pass. Panel screenshots checked: Box page (4-line message, 3-line distances, new buttons) and Knee position page
(placement line, sliders moved down so their labels do not cover it) fit; long texts were shortened (the panel cuts extra lines).
**On the Quest (user):**
1. Cut the two holes (box, front view, right knee: AL on your LEFT):
   1. LOW: front wall, straight BELOW the AL hole, 4.8 cm lower (centre to centre = your AL–AM spacing). Same rubber slit cover.
   2. TOP-AM: top surface, 4.8 cm from the TOP hole, in a line parallel to the front edge, on the same side as AM (to the right of TOP).
2. Enter MR, Box page: "Use saved" (or Calibrate box: after TOP it asks for LOW and TOP-AM; A = skip).
   With a saved box: press "Add LOW hole", scope through LOW, trigger, swing 3 s; then "Add TOP-AM hole" the same way.
3. Check the distances line: TOP–TOP-AM and LOW–AL should be within 1 cm of AL–AM. Run the hole check on LOW and TOP-AM (≤ 2 mm).
4. Knee position page: Extension -> the knee slides to the TOP holes, "lying on its back… Foot points toward you". Scope into TOP,
   probe into TOP-AM. Valgus: same holes. Figure-of-4 -> "lying on its lateral side", scope into LOW, probe into AL.
5. Tell me: does each position look and feel right (where the femur / foot go, the view from each portal)?

## v24.0 (3 Dec 2026): anatomy fixes from the box test
**Asked (user, after trying the box):** 1. How can the arthroscopic anatomy be made more accurate (steps)? 2. The ACL is inserted too far
anterior: to enter the medial compartment the scope has to pass through the ACL. 3. At 90° the lateral compartment is too roomy.
4. From the AL portal you normally land in the notch. 5. Positions should look supine, not standing; figure-of-4 should lie with the
lateral side of the knee on the bed.
**Measured first** (new `tools/parts/anatomy.mjs`: numbers only, tibia frame [medial, proximal, anterior] mm from the joint centre;
`ATLAS_OUT=dir` checks a trial build):
- ACL tibial footprint centre at 34 % of the plateau AP depth (52 mm), front edge only 7 mm behind the front of the plateau
  (published: front edge 12–15 mm, Stäubli & Rauschning 1994 KSSTA 2:138, doi 10.1007/BF01467915; centre 37 ± 5 %, Werner 2016 Knee
  23:478, doi 10.1016/j.knee.2015.10.009). The straight path AL portal -> medial compartment passed 0.5–1.3 mm from the ACL:
  a 4 mm scope (2 mm radius) had to go THROUGH it. Confirmed the user's report.
- At 90° (the scan) the lateral condyle sits 5–7 mm higher than the medial: cartilage gap femur -> tibia medial 2.9 mm, lateral 8.6 mm.
  The Sawbones femur is turned ~8° on the tibia (at 90° a turn about the AP axis = turning the femur about its own shaft; the ropes
  allow it). Normal knee: the lateral side opens only under varus stress, 6.7 ± 1.9 mm at 90° (Tokuhara 2004 JBJS Br 86:1133,
  doi 10.1302/0301-620x.86b8.15246).
- AL portal default [-24, 12, 32] fits the textbook (1 cm lateral to the tendon, 1 cm above the joint line). The notch (ACL middle)
  is 34° medial of straight back from it; straight back hits the lateral femoral condyle at 36 mm (before: the scope slid into the
  too-open lateral compartment). Nothing changed here: aim ~35° toward the AM side, as in theatre.
**Built**
- **ACL** (`tools/parts/atlas.mjs`, ACL_TIB_BACK_M = 4.5 mm): the tibial footprint points slide 4.5 mm back along the tibia's AP
  axis, then back onto the bone; the band is rebuilt (23.8 mm long, path bent 3.6 mm to stay 1.5 mm off bone). Now centre at 40 %,
  front edge 10.7 mm behind the plateau front; AL -> medial compartment clears the ACL by 3.0 mm (centre path) / 3.9 mm (front path).
  The rebuild is deterministic: every other atlas mesh is unchanged (0.000 mm). joint_sdf.bin rebuilt (same solids; its box includes
  the ACL, so the grid moved a little); manifest keeps boneSdf; soft.mjs rerun: only the ligamentum mucosum moved (≤ 0.7 mm,
  now 2.4 mm off the cruciates). Tour stop "Notch with ACL" moved 0.4 mm onto the new band (`js/tourmath.js`).
  Scope pictures from the AL portal toward the medial compartment, old vs new (tune page, 32 mm in): the ACL band covers clearly less
  of the view; the medial plateau and meniscus show.
- **Box mode: condyles LEVEL** (default ON; `js/posemath.js` inp.level, `js/kneepose.js` setLevel, settings.box.pose.level):
  the knee model measures gaps femoral cartilage -> TIBIAL cartilage (menisci left out) and both sides must have the closer side's
  scan gap (3.0 mm). So at 90° the femur turns back until both condyles sit alike: atlas 90° = flexion 87°, gaps 3.0 / 3.0 mm
  (before 2.9 / 8.6). Extension, valgus and figure-of-4 start from level: valgus opens medial 4 mm, figure-of-4 opens lateral 4 mm
  (lateral 7.0 vs medial 3.0 mm, close to Tokuhara's 6.7 mm). Menisci: where the femur now presses on them they are SQUASHED
  (`js/parts.js` squashMenisci: vertices pushed down along the tibia's up axis to 0.3 mm under the femur, max 5 mm, then out along
  the femur normal on steep sides; from the trace-warped shape each time; restored when the femur is as scanned / box mode off).
  The meniscus stop-rule field is not squashed (the femur is in front of it there anyway).
  Knee position page: new button **"Condyles: LEVEL (both sit on the tibia) / AS SCANNED (lateral lifted)"**; status line shows
  "gaps med x / lat y mm".
- **Figure-of-4 hint** (`js/boxmath.js` sideOf, `js/boxmode.js` fig4Text, Knee position page in figure-of-4): the knee can only lie
  on its lateral side if its AM portal is straight above AL, i.e. the TOP hole straight above the AL hole, 4.8 cm higher (AL–AM
  spacing). The page says how many degrees short of lying the knee is and how far the TOP hole is from that spot.
**Not built (needs the user's choice): "supine" extension / valgus.** With the AL / AM holes in the FRONT wall the front of the
knee must face the user (the wall is the skin), so a straight knee has to stand up. Lying it flat (kneecap up) would put the joint
line 1–3 cm outside the front wall, where the scope cannot reach. Real theatre: the portals face the ceiling in extension. To make
extension / valgus supine, the box needs a second AL / AM pair on the TOP surface (calibrated like the others) and the app would use
those holes for those positions. Asked the user.
**Tested (container):** `node tests/levelpose.test.mjs` (new: made-up knee with the lateral condyle 5 mm high: as scanned stays 5 mm
open, LEVEL 0.53 / 0.53 mm, extension alike, figure-of-4 + 4.00 mm, valgus + 4.00 mm; TOP straight above AL -> lies on its side 0°,
TOP beside AL -> 74° off + hint) and `tests/level.test.cjs` (new, emulator, real atlas: default LEVEL, 90° gaps 3.03 / 3.03 mm,
1046 meniscus vertices pushed, < 1 % left > 0.1 mm inside the femur (deepest 0.35 mm; before up to ~2 mm), lateral meniscus moved
≤ 6.5 mm; figure-of-4 lateral +4 mm; hint 23° short with this test box, "lies on its lateral side" with TOP straight above AL;
AS SCANNED = old behaviour (nothing moved, menisci as built); panel button; saved after reload; box off = Sawbones unchanged) pass.
pose.test.cjs now runs with level OFF (the as-scanned checks). boxcontact.test.cjs: the 90° wait accepts the LEVEL pose; its probe /
meniscus-give sections (8-9) run AS SCANNED (with LEVEL the lowered femur covers the open meniscus spots that test picks; the give
logic does not depend on the knee position: 2.99 mm in, dent 2.9 mm), then LEVEL again. All Node tests pass; browser level, tour,
pose (its known flaky "tour target on the femur" check failed once, passed on the rerun), box, boxcontact, mr, atlas pass.
**Limit:** the meniscus STOP field is not squashed (only the drawn meniscus is). Where the levelled lateral condyle now sits on the
lateral meniscus, the probe meets the femoral cartilage there first, which is what a real 90° knee does too.
**On the Quest (user):**
1. Box mode, Parts tab: Scope view ATLAS. Box page -> Knee position…: the new button should read "Condyles: LEVEL".
2. 90°: scope through AL into the lateral compartment: the lateral condyle should now sit on the meniscus / plateau (tight).
   Press the button to compare with AS SCANNED (the old roomy one).
3. Scope through AL, aim toward the medial compartment (about 35° toward AM, along the front of the tibia): you should pass in
   front of the ACL, not through it.
4. Figure-of-4: read the line on the page. If it says "x° short of lying on its lateral side", the TOP hole must move (straight
   above AL, 4.8 cm higher) for the knee to lie on its side.
5. Tell me: lateral compartment tight enough? ACL still in the way? Answer the box-hole question (top-surface holes for supine).

## v23.0 (3 Dec 2026): box mode STEP 4, contact
**Asked:** SPEC "Contact (step 4)": scope and probe tips cannot pass through bone or cartilage; on contact a short buzz, a red picture
edge and a "cartilage hit" count; soft tissue still bends away.
**The problem:** in the box nothing real is inside, so the real rods go straight through the virtual knee (in Sawbones mode the real
Sawbones stops them). **The fix:** the DRAWN instrument stops; your hand may go on. Because the rod is held in its hole, it can only
slide along the line hole -> tip: the drawn rod slides back along that line so its tip stays on the surface. PUSH = how far your hand
is past the stop. With no force feedback in a box, the push stands for the force you would use.
**Built** (`js/boxmath.js` STOP, clearance, nearestPart, stopDepth, giveStop, PushTracker, pushPulse; `js/boxmode.js` afterKnee, _stop,
redEdge, contactLine, monitorLines, contactView; `js/main.js`, `js/menu.js`, `js/scope.js`, `js/settings.js`, `js/perf.js`)
- **Stop**, every frame, for each instrument in a hole (after the knee is placed, so it also follows the knee positions):
  - scope: the lens stays 0.5 mm off bone, cartilage, patella and the menisci (same gap as the scope stop rule, which now has nothing left to do);
  - probe: the bend, 3 points of the hook leg and the round tip (0.7 mm) stop on bone / cartilage / patella. A meniscus is hard until the
    probe touches it; then it GIVES up to "Meniscus gives" (default 3 mm) along the surface normal, counted from where it touched, so the
    meniscus dent / lift (v17.0) still works and a thin free edge cannot be pushed through. Back out 0.3 mm = let go.
  - Each frame starts from the last drawn depth: if a swing (or the knee moving) put the tip into something, it slides back along the rod;
    then it goes on toward the hand's depth and stops at the first contact (steps never longer than the free space: it cannot jump through).
  - Shafts are not stopped (a straight rod through a fixed hole can only be freed by turning it): the Probe tab contact check still counts
    shaft-on-cartilage scuffs and scope-sheath scuffs.
- **Feedback:** contact starts when the hand is 0.5 mm past the stop, ends when its tip is 0.5 mm back in front (no on/off buzzing from tremor).
  Touch: buzz on the scope hand (bone firm 0.55, cartilage 0.35, meniscus 0.2); the probe gets its touch buzz from the contact check (v16.0).
  Thin red rim on the OR monitor picture (30 %). Pushing more than 1 mm: a light buzz that grows (0.1 -> 0.5) and the red rim grows
  (full at the hit limit). **Cartilage HIT** = pushing on cartilage as far as "Hit at" (default 3 mm), counted once per contact (again only
  after the push went below half): strong buzz (1.0, 90 ms), "CARTILAGE HIT" on the monitor for 1.5 s, full red rim 0.5 s. Hard pushes on
  bone / meniscus are counted too (shown, not as damage). Gentle probing of cartilage is not a hit.
- **OR monitor** top right: "Scope push 4 mm" / "Probe push 2 mm" while pushing, "Cartilage hits n".
- **Headset:** Box page -> **"Contact (n)…"** (new page): live lines (Scope: ON cartilage · push 1.2 mm / free 4.0 mm / not in a hole),
  counts (cartilage hits scope / probe, hard pushes on bone / meniscus, deepest push, last hit), buttons Contact stop ON/OFF, Hit at 1–5 mm,
  Push buzz ON/OFF, Red edge ON/OFF, Meniscus gives 0–5 mm, Reset counts, Back. The Box page bottom row is now Knee position… · Contact (n)… · Back.
- settings.box.contact { on, hitMM 3, giveMM 3, buzz, red } (saved, Export/Import). Counts last until "Reset counts" (not saved; step 5 will save scores).
  Debug line "Box: Scope … · Probe … · cartilage hits n"; speed line "+ box x ms" when it costs more than 0.05 ms.
**Tested (container):** `node tests/boxstop.test.mjs` (made-up floor / wall / meniscus with known answers: straight and 45° stop exact,
hand in and out 200 frames never inside, rod turned into a wall slides back, flat 2° approach stops before the surface, probe hook stops
on the meniscus, give 3 mm = 3 mm past the touch, a 1 mm thin meniscus cannot be pushed through (hand 23 mm past), release, give 0 hard,
bone under the hook; push tracker: start at 0.5 mm, tremor keeps the contact, one hit per contact, re-arm, end, per tissue) and
`tests/boxcontact.test.cjs` (emulator, real atlas in the box: scope through AL onto cartilage with the hand 8 mm further -> lens 0.55 mm
off, rod still through the hole 0.00 mm, push 8.1 mm, 1 cartilage hit, buzzes touch / hit / resistance, monitor lines + flash, red rim in
the scope picture (boxcontact-red.png); hand back -> free; 1 mm push -> contact, no hit; 6° swing while pressed for 4 s -> never closer
than 0.50 mm; knee moved to extension while pressed -> 0.51 mm; Red edge / Push buzz / Contact stop OFF; probe through AM stops on
cartilage 0.03 mm + contact-check touch; probe on the medial meniscus: give 0 -> on its surface, give 3 -> 2.98 mm in, dent 2.9 mm;
panel page; reload keeps settings; box off -> nothing) all pass. Older tests: box.test.cjs, mr.test.cjs, contact.test.cjs pass; Node
box, pose, contact, dent, tour, tri, probe, check, track, hands, look, sdf, calibmath, regmath pass.
pose.test.cjs: fixed a race in the test (it copied the knee pose before the knee was placed). One older check, "tour target on the femur
follows it", fails about 1 run in 3 (4.33 mm instead of 0.00) WITH OR WITHOUT the v23.0 code: a v22.0 timing issue to look at later.
**Limits:** no force feedback (only buzz and picture); the drawn handle sits behind the real one by the push (that is the signal); a
very fast swing across a bony edge can make the tip jump back onto the edge (it never goes inside); shafts are not stopped.
**On the Quest (user):**
1. Box mode ON, box calibrated (or "Use saved"), Parts tab: Scope view ATLAS. Box page -> "Contact (0)…".
2. Scope through AL, slowly forward onto the femoral condyle: you feel a buzz, the monitor gets a thin red rim, the picture stops moving
   forward. Push on 3 mm: strong buzz, "CARTILAGE HIT", count 1.
3. Probe through AM: touch cartilage gently (buzz, no hit), then press on a meniscus: it dents up to 3 mm, then stops.
4. Tell me: is 3 mm a fair "Hit at"? Is the resistance buzz helpful or annoying (Push buzz OFF)? Does anything pass through the knee?

## v22.0 (2 Dec 2026): box mode STEP 3, knee positions
**Asked:** SPEC "Positions (step 3)": 90° flexion, full extension, 20–30° flexion + valgus (medial opens), figure-of-4 (90° + varus,
lateral opens, whole knee turned about AL so AM is under TOP); free controller button; ~1 s animation; tibia fixed, femur + patella move.
**Built**
- `tools/parts/bonesdf.mjs` -> `models/atlas/bone_sdf.bin` (3.0 MB): femur and tibia distance fields APART (the joint SDF has them as one
  field 'bones'), mean error 0.02 mm, 99 % ≤ 0.18 mm, side right 100 %. Manifest key `boneSdf`.
- `js/posemath.js` (plain maths): flexion axis = line through circles fitted to the posterior medial / lateral condyles (atlas: r 25 mm);
  the scan is at ~86° flexion = the "90°" position (exactly as scanned, nothing moves). Femur turns about the axis, then slides along
  the tibial axis to sit on tibia + menisci with the scan's gap; then tilts (about the closed side's contact) so (medial − lateral gap)
  = the scan's + the opening (0 = balanced, + valgus, − varus). Patella: keeps the patellar tendon length (inferior pole -> tibial
  tubercle) and its gap on the femur. Tissue between the bones follows part way (`js/parts.js` deform / followWeights):
  synovium (+ fat pad) and plica turn part of the way about the flexion axis (synovium weights smoothed over the sheet, so it bends
  instead of folding), fronds move as whole pieces, ACL / PCL / ligamentum mucosum are straight bands from the tibial to the femoral
  end, the scanned patellar tendon a band from the tibia to the moved patella. When the knee arrives, tissue that ended inside bone
  is pushed back out (0.3 mm) — not during the 1 s move (it costs ~80 ms).
  Bug found and fixed on the way: soft.glb stores positions interleaved with its other vertex data; they are made a plain array
  before moving (writing them as x,y,z scrambled the tissue).
- `js/kneepose.js`: positions, 1 s smooth animation (quick solve while moving, full at the end), saved in settings.box.pose
  { id, valgusMM 4, varusMM 4, valgusFlexDeg 25 }. Box page -> **"Knee position…"** page: 4 buttons, status line (flexion, which side
  open, mm), sliders (valgus opening 0–8 mm, valgus flexion 20–30°, figure-of-4 opening 0–8 mm). **Left thumbstick press = next
  position** (box mode only; the right thumbstick stays the light post).
- `js/parts.js` setPose: atlas femur + femoral cartilage move (femMat), atlas patella = position × sliders; stop rule (scope.hardDist),
  cartilage check, contact, probe, soft tissue red-out, tour stops, drill targets and probe landmark spots all follow the moved femur.
  Sawbones mode is unchanged: the split fields are used only while the femur is moved.
- `js/boxmath.js` turnPlacement: figure-of-4 turns the whole knee about its AL portal so its AM portal points at the TOP hole
  (atlas test box: 86°), animated with the rest.
**Tested (container):** `node tests/pose.test.mjs` (made-up knee with known answers: axis, 90°, extension contact, valgus 4 mm,
figure-of-4 4 mm, patella tendon + gap, part move, box turn) and `tests/pose.test.cjs` (real atlas in the emulator: scan 85.8°,
extension −0.9° both sides in contact, stop rule at the moved femoral cartilage 0.02 mm, soft tissue follows, tour target follows,
tibia / knee in the box unmoved, valgus 3.99 mm and slider 6 mm, figure-of-4 4.00 mm + AM portal on the AL–TOP line 0.00 mm,
left thumbstick, back to 90° exact, saved after reload, box off) pass; after the soft tissue fix pose.test.cjs, box.test.cjs and mr.test.cjs all pass again.
Scope pictures checked by eye (0° lens, emulator): 90° trochlea; extension trochlea, extension PCL view (PCL band in front of the
condyles), valgus medial wall — clean (one small strip at the edge of the valgus view). Synovium inside bone after a move: 0 %.
**Limits (simple model):** no screw-home rotation, no femoral roll-back other than the condyle shape, menisci do not move, the patella
tendon length comes from the atlas (65 mm, measured pole to tubercle). Tune on the Quest.
**On the Quest (user):** 1. Box page -> "Knee position…". 2. Try each position (or press the left thumbstick): the knee moves in
about 1 s. 3. Extension: suprapatellar pouch and patellofemoral joint; valgus: medial compartment opens; figure-of-4: lateral compartment
opens and the knee turns so the TOP hole is the AM portal. 4. Tell me what looks wrong (too much / too little opening: use the sliders).

## v21.0 (2 Dec 2026): box mode, SWING calibration (rod through the hole)
**Asked:** new box calibration from the review idea: find each hole by putting the rod through it and swinging the handle.
**Built** (`js/boxmath.js` linePivot / swingGrade / LineSampler / SWING, `js/boxmode.js` method, _swung, _gotPoint, toggleMethod;
`js/main.js` ctx scopeLine = raw rod line from the unsmoothed grip; `js/menu.js` Box page; settings.box.method, settings.box.cal.method)
- Box page row 2: **Calibrate box · Method: SWING / touch · Use saved**. SWING is the default; touch = the old way (tip on the hole centre).
- Swing: for AL, then AM, then TOP: push the scope through the hole (tip 2–5 cm inside), scope-hand trigger, swing the handle in a small
  circle for 3 s (live text: seconds + swing degrees). Each frame gives one rod line; the hole = the point closest to all lines (least squares,
  3×3 eigen solve from js/calibmath.js). Refused with the reason: swing < 5°, lines do not meet within 2 mm RMS (box or rod slipped),
  turning point not between handle and tip (tip < 5 mm inside), < 15 lines (tracking lost). A = cancel.
- Why better: finds the real fulcrum; an error in the scope TIP LENGTH does not change the hole point (only the rod line is used).
  The rod DIRECTION calibration still matters. NOTE (correction of the review): the wall angle is NOT measured; the front inward direction
  is still horizontal and perpendicular to AL->AM (SPEC), TOP = down.
- Hole check (the AL / AM / TOP buttons) uses the same method; results store `method`. Saved line shows "swing" / "touch".
**Tested (container):** `node tests/box.test.mjs` (cone and one-plane swings exact, 0.5 mm hand noise -> 0.19 mm, rod 10 mm too long -> same
point, too small / slipping / tip not inside / no swing refused, sampler) and `tests/box.test.cjs` (the emulated rod swung 8° through each hole:
holes found 0.00 mm, hole check AM at another angle/depth PASS, 2° swing refused, A cancels; the touch part now sets method 'touch') pass;
mr.test.cjs passes. The emulator runs ~2 fps with the knee drawn, so the test records 10 s instead of 3 s (Quest 72 fps: ~200 lines in 3 s).
**On the Quest (user):** 1. Box page: Method shows SWING. 2. Calibrate box: for each hole push the scope in 2–5 cm, trigger, swing ~1 circle
per second for 3 s. 3. If refused, read the reason. 4. Hole check AL, AM, TOP (same swing): tell me the mm. 5. Exit MR, enter again
(anchor), hole check again. 6. Scope depth vs the cm marks again (still depends on the tip length: table-edge test from v20.2).

## v20.2 (2 Dec 2026): box mode review fixes
**Asked:** review the whole box trainer code, then fix what was found. Findings and fixes:
1. **Saved box moved after restarting MR** (likely cause of the failed re-touch on the Quest): the holes were saved as plain room positions,
   but the Quest room origin changes each MR session. **Fixed:** after "Calibrate box" a Quest anchor is made at AL (like the Sawbones
   registration); the holes are stored in its frame (settings.box.cal anchorId / relHas / rel). Next MR session the box comes back by the
   anchor (message "Saved box found by its Quest anchor"; Box page line "Quest anchor: found / looking / NOT found / no Quest anchor (old save)").
   Room positions from the last session are no longer used by themselves on entering MR; "Use saved calibration" still loads them, with a warning.
   The new calibration is saved at once (S.save), not after the 300 ms timer.
2. **Scope depth 1 cm off (Quest):** NOT a box maths error. Depth = (tip - handle) - (hole - handle), so only the scope TIP along the rod
   (calibration) or the hole point can make it. The same tip error also makes re-touch fail when the rod angle differs (10 mm tip error × 15° ≈ 2.6 mm).
   User check on the Quest: overlay ON, touch the real scope tip to a table edge: does the blue line end on the real tip? If not, redo the Calib tab.
3. **On/off buzzing at the hole:** "in" and "out" were both 5 mm. Now in = tip 8 mm past the wall, out = depth < 3 mm (boxmath PAST_WALL_M, LEAVE_DEPTH_M).
4. **Knee L button** now says "Knee: L (not built)"; overlay button says "walls = rough guess".
5. **Sawbones registration safety:** main.js unBoxReg() gives reg.update the real (Sawbones) pose every frame, so a new Sawbones anchor
   made while box mode is on can never save the box pose. boxKnee() then puts the box pose back.
**Tested (container):** `node tests/box.test.mjs` (new: in/out gap, anchor frame maths) and `tests/box.test.cjs` (new: anchor made and saved,
exit + re-enter MR -> box back by the anchor 0.00 mm, registration never sees the box pose) all pass; mr.test.cjs, hands, probe, check, track pass.
**On the Quest (user):** 1. Box mode ON, Calibrate box. 2. Line under the distances: "Quest anchor: saved". 3. Exit MR, enter again: message
"Saved box found by its Quest anchor". 4. Re-touch AL, AM, TOP: tell me the mm. 5. Table-edge tip test above (item 2) and the scope depth again.
**Idea for the next box session:** find each hole by pushing the rod through it and swinging the handle ~3 s (point closest to all rod lines,
like the pivot calibration in js/calibmath.js): more exact than touching by eye, not affected by tip length errors, and gives each wall's real angle.

## v20.1 (1 Dec 2026): box mode, atlas knee now visible in the room
**Quest report:** "Nothing is visible inside the box." Cause: in v20.0 the atlas knee was only drawn in the scope picture, and the scanned knee is hidden in box mode.
**Fix:** while box mode is on and the box is calibrated, the atlas parts are also drawn in the room (js/parts.js `forceRoom`, set by main.js boxKnee()). Test added (box.test.cjs) and passes.
Not tested on the Quest. If the scope picture on the OR monitor is also empty, tell me what the monitor corner says (e.g. "outside the joint", "Rod not calibrated").

## v20.0 (30 Nov 2026): BOX MODE step 2 (atlas knee in the box)
**Asked:** SPEC.md "Knee placement (step 2)": atlas knee placed so its AL and AM portal points sit on the AL and AM holes; proximal tibia fixed to the box frame.
**Built** (`js/boxmath.js` kneePlacement / tibiaFrame / tibPoint, `js/boxmode.js` kneeT() + overlay balls, small hooks in `js/main.js`, `js/menu.js`, `js/settings.js`)
- Box mode ON and box calibrated: the app sets `reg.T` = the box pose of the knee every frame ("virtual registration"), so scope view, stop rule,
  tour, probe, contact all work on the atlas knee in the box without changes. The real Sawbones registration is kept aside and comes back when box mode is off.
  The scanned Sawbones knee is NOT drawn in box mode (only the atlas, in the scope).
- Pose: tibial plateau level (tibia proximal = up), front of the knee toward the user (opposite to the holes' inward direction), medial toward AM
  (right knee: AL must be on the LEFT as seen from the front). Midpoint of the knee's two portal points on the midpoint of the AL / AM holes;
  if the box spacing differs from the knee's, the error is shared (shown per hole in mm; WARNING above 8 mm). Wrong sides: message "AL and AM are on the wrong sides".
- Knee portal points (settings.box.portals, tibia frame, mm: medial, proximal, anterior from the joint centre; default AL [-24, 12, 32], AM [24, 12, 32] = 48 mm apart,
  12 mm above the joint line). My estimate, NOT measured: the user should check it in the scope (see below) and tell me the numbers to change.
- Headset Box page: purple line at the bottom with the placement text. Passthrough overlay: magenta balls = the knee's own AL / AM points (must sit inside the green rings).
- Left knee (settings.box.side = left) is still not built (the atlas is a right knee).
**Tested (container):** `node tests/box.test.mjs` (placement maths: det +1, plateau up, front toward user, 6 mm shared error, warnings) and `tests/box.test.cjs`
(emulator: reg.T from the box, portal points 0.00 mm on the holes, hole points 16 / 19 mm outside bone, straight path hole -> joint clear of bone, warnings, overlay balls, box off) pass; mr.test.cjs passes.
Real Quest 3: NOT yet tested.
**On the Quest (user):** 1. Box page: Box mode ON, Calibrate box (AL on the LEFT as you face the box). 2. Check the purple text (should say AL / AM about 0 mm; if the holes are not 48 mm apart it shows the mm).
3. Parts tab: Scope view ATLAS. Put the scope in AL: you should see the joint from the front, like a real AL portal. Try AM. 4. Tell me: is the view too high / low / deep, and which portal is off.
**Next = Step 3:** positions (flexion, extension, valgus, figure-of-4) switched by a controller button.

## v19.0 (30 Nov 2026): BOX MODE step 1 (calibration + fulcrum lock + checks)
**Asked:** portal box trainer (SPEC.md "Box mode"). Step 1 only: no knee in the box yet.
**Built** (`js/boxmath.js` plain maths, `js/boxmode.js` BoxMode; small hooks in `js/main.js`, `js/menu.js`, `js/settings.js`,
`index.html`; tests `tests/box.test.mjs`, `tests/box.test.cjs`)
- Start menu: web page button **"Mode: Sawbones knee / Box (portal trainer)"** (settings.box.on, default OFF = Sawbones exactly as before).
  Headset: Manual tab → "Box mode…" opens the Box page (entering MR in box mode opens it directly).
- **Calibrate box**: scope tip on AL, AM, TOP + scope-hand trigger each (0.5 s average, refused if the tip moves > 3 mm). Frame as in SPEC;
  front holes face away from the headset, TOP faces down. Saved in settings.box.cal (localStorage). **"Use saved calibration"** button
  (the room can shift between sessions: do a Re-touch check after loading). AL–AM and AL–TOP shown in cm, warning if they differ > 1 cm.
- **Fulcrum lock**, BOTH instruments (scope rod and probe both exist): in a hole when the rod line is within 1 cm of the hole and the tip is
  ≥ 5 mm past the wall; leaves when depth < 5 mm; one instrument per hole; either may use any hole. The smoothed mount is turned about the
  handle point by the shortest turn so the rod passes exactly through the hole (roll stays with the hand). Handle point H = rod base (pink
  ball) and L = visible rod length for the scope; probe: base and the shaft end (the bend) — NOT the hook tip.
- **Smoothing**: the existing One Euro filters (js/track.js, Smooth tab) run before the fulcrum, no new filter. Tune on the Quest.
- **Checks**: live depth per instrument (cm + mm), Re-touch AL / AM / TOP (trigger, PASS ≤ 2 mm, last results shown, settings.box.results),
  passthrough overlay toggle (rings on holes, hole axes, virtual rod lines, rough wall outlines sized from the holes, NOT the real box size).
- Knee side switch (R/L) stored in settings.box.side; not used yet.
**Tested (container):** `node tests/box.test.mjs` (maths) and `tests/box.test.cjs` (emulator: calibration, saved, lock, rod through hole
0.00 mm, depth, handle wobble, leave, scope AL + probe TOP, re-touch, overlay, box off) all pass; mr.test.cjs, hands, probe, track, contact pass.
Real Quest 3: NOT yet tested.
**Note:** the git tag `before-box-mode` exists LOCALLY only: pushing tags is blocked (HTTP 403) in this environment.
**Quest test of v19.0 (30 Nov 2026, user report):** probe depth error 2 mm (OK, target ≤ 3 mm). Scope depth error 1 cm (FAIL).
Re-touch of AL, AM and TOP all FAILED (> 2 mm; exact mm values and whether it was after a reload: not given yet). Rod feels steady,
no shake and no lag (One Euro settings fine).
Ideas, not built yet (waiting for the user's numbers): per-instrument "Set depth zero" button (rod at its 0 cm mark at a hole);
longer averaging / stricter stillness for hole touches; warn when saved calibration is used after a reload (room may have shifted).
Ask: re-touch right after calibrating (no reload) to separate hand noise from room shift; scope depth too big or too small; where the mark was read.

**Next = Step 2:** atlas knee placed on the AL / AM holes, tibia fixed to the box frame.

## v18.1 (30 Nov 2026): swap hands without moving the rods
**Asked:** the rod on the RIGHT controller becomes the probe hook and the rod on the LEFT controller becomes the scope,
without changing the controllers between hands.
**Built** (`js/hands.js`, `tests/hands.test.mjs` new; `js/main.js`, `js/menu.js`, `js/panel.js`, `js/probecheck.js`,
`js/settings.js`, `tests/probe.test.cjs` changed)
- Probe tab → **"Probe hand: LEFT"** button (it was already there since v13.0). Press it: the scope moves to the LEFT
  controller and the hook to the RIGHT controller. Press again to go back. The button lights up while swapped.
- **New: each controller keeps its own rod calibration.** Before, the calibration stayed with the job, so after a swap
  the right rod's scope tip was used on the left controller (wrong by the difference between the two rods). Now:
  - FIRST swap: each controller keeps its rod tip and direction under its new job (the left rod's probe calibration
    becomes the scope calibration; the right rod's scope calibration becomes the probe calibration). Recalibrate both
    ONCE in the swapped setup (Calib tab = scope on the left, Probe tab = hook on the right) for best accuracy.
  - After that, swapping back and forth brings each setup's own calibrations back exactly (settings.hands.other,
    saved in localStorage and in Export JSON). The registration (knee in the room) is not touched.
- **Panel texts follow the hands.** All texts are written for the normal setup; while swapped the headset panel shows
  LEFT/RIGHT exchanged and A/X exchanged (the scope-hand A button is X on the left controller; the panel-here button is
  A on the right). Thumbstick (light post) = the scope hand's thumbstick. Monitor move = the probe hand's grip button.
- Cannot swap while a calibration records, during registration, a tour or a triangulation drill.
**Tested (container):** `node tests/hands.test.mjs` (24 checks: copy on first swap, exact restore both ways, fine adjust
baked in, panel words incl. "A touch of bone" and "Turn (right +)" unchanged); `tests/probe.test.cjs` (swap by the
button path: scope gets the left rod tip, probe the right rod tip; panel says "Probe hand: RIGHT" and RIGHT TRIGGER for
the probe; the LEFT trigger records the scope calibration and the text says LEFT TRIGGER; swap back = both calibrations
exactly back; swap again = the right-controller probe calibration back; reload) all pass. Node probe, calibmath, regmath,
check, track, contact, tri and browser mr pass. probecheck.test.cjs failed once ("after the tip shift" gap 1.19 mm,
emulator timing) and passed in 3 reruns.
Real Quest 3: NOT yet tested.
**On the Quest:** 1. Probe tab → press "Probe hand: LEFT" (it turns to RIGHT). 2. Calib tab: recalibrate the scope with
the LEFT trigger, X = next. 3. Probe tab: Recalibrate the probe with the RIGHT trigger. 4. Landmark check (Probe tab)
should pass. From then on the button swaps both ways with no recalibration.

**Status (29 Nov 2026, end of session): v18.0 BUILT on branch ccr-db570e1b-bd0cvj** (probe phase 6, the LAST probe phase:
triangulation metrics + a timed 5-target triangulation drill). Pull request #14 (v17.0) is MERGED, so v17.0 is on
GitHub Pages. v18.0 is in pull request #15 (https://github.com/hakak01/Kn33-arthos/pull/15), open: it goes live when merged to main.
All container tests pass (see the Phase 6 section).
Next: Quest test of v13.2–v18.0 (probe phases 1–6). Then the shaver (a new plan).
Sessions 1–5a done; Phase 1 stop rule (v6.0), Phase 2 atlas knee + meniscus trace (v7.0), Phase 3 soft tissue (v8.0),
Phase 4 scope optics (v9.0), Phase 5 look tuning (v10.0), Phase 6 speed + tour (v11.0), Step 8 accuracy check (v12.0),
probe phases 1–6 (v13.0–v18.0).
Note: this file lives in the repo root (PROGRESS.md), there is no docs/ folder.
Tip: after an update the Quest Browser may still show the old version (saved copy). Close the tab and reopen; if still
old: Settings -> Privacy -> Clear browsing data -> ONLY "Cached images and files" (not cookies/site data: calibration
and registration live there).

## PROBE HOOK — Phase 6 of 6: triangulation metrics + drill: BUILT (v18.0, 29 Nov 2026)
**Why:** triangulation (finding the probe tip with the scope and bringing it onto a structure, without looking at the
knee) is the core two-hand skill of arthroscopy. Simulator studies measure it as time to bring the instrument into view,
"visualisation loss" (instrument lost from the picture), instrument movement while not seen, and efficiency of motion.
Sources (PubMed):
- Rose & Pedowitz 2015: VR modules "Steady and Probe" (basic triangulation) and "Track a moving target"; speed, accuracy
  and efficiency metrics. Arthroscopy 31:299. https://doi.org/10.1016/j.arthro.2014.08.016
- Braman et al. 2015: basic arthroscopy skills box with a triangulation module; time to completion and errors.
  Arthroscopy 31:104. https://doi.org/10.1016/j.arthro.2014.07.012
- Bhashyam et al. 2017: triangulation simulator scored by visualisation loss and "lookdowns". Arch Bone Jt Surg 5:82
  (PMID 28497097).
- Koehler et al. 2013: ASSET (field of view, camera dexterity, instrument dexterity, bimanual dexterity, safety).
  Am J Sports Med 41:1229. https://doi.org/10.1177/0363546513483535
The limits below (0.3 s hold, 0.5 s loss, 3 mm reach) are my choices, NOT validated benchmarks: compare a trainee with
their own earlier drills, and with experts on the same rig.

**Built** (`js/trimath.js`, `js/tri.js`, `tests/tri.test.mjs`, `tests/tri.test.cjs` new; `js/main.js`, `js/menu.js`,
`js/settings.js`, `index.html` changed)
- **Probe tab → "Triangulation…"** (new page). The bottom row of the Probe tab is now: Landmark check… · Contact (n)… ·
  Triangulation….
- **Live line:** "Tip IN VIEW · 12 mm from lens · 6° off centre", or "Tip NOT in view: ↙ 7 o'clock, 52° off centre" /
  "behind bone / meniscus" / "behind soft tissue" / "too far" / "lens in soft tissue". IN VIEW = the drawn probe tip is
  inside the round picture (2° inside its edge), 1–60 mm from the lens, and the line from the lens to it is clear of bone,
  cartilage and menisci AND of soft tissue (synovium + fat pad, plica, lig. mucosum, fronds: a ray against those meshes)
  except where the scope (3 mm around the lens) or the probe (2 mm around the hook and shaft) push it aside.
  So "in view" = what the picture shows (the test checks it against the pixels).
- **Session numbers** (counted only while both instruments are tracked, the scope is in the joint and the probe tip is
  within 25 mm of bone; "Reset counts" starts again):
  in view % of the time · LOSSES (tip seen, then out of the picture > 0.5 s) · FIND TIME (from the start, or from going
  out of view, until the tip is back in view and stays 0.3 s; last + mean) · NOT SEEN: tip path (mm) while not in the
  picture, and touches of bone / cartilage / meniscus while not in the picture (monitor flash "Probe touched, not seen")
  · scope–probe angle (angle between the two shafts, mean while seen).
- **Drill** (scope-hand trigger on the page = start, A = skip, "Stop drill"): 5 targets on the atlas knee: trochlear
  groove, medial femoral condyle (front), medial meniscus anterior horn, lateral wall of the notch, lateral meniscus body
  (the probe landmark-check spots + the tour meniscus points; meniscus targets follow the meniscus trace). A yellow ball
  marks the target in the scope picture only (green when it is time to touch). Each target: 1 SEE it (in the picture,
  3–40 mm, clear line, 0.3 s), 2 bring the probe tip INTO VIEW (0.3 s), 3 TOUCH it with the tip (tip centre within Reach,
  default 3 mm, tip seen, 0.3 s). Buzz at each step. Row per target: see · probe · touch seconds (each includes the 0.3 s).
  Result saved (last 50, settings.tri.results, in Export JSON): time, targets done / skipped, mean find time (seen →
  probe in view), in view %, losses, not-seen path + touches, angle, cartilage scuffs (from the Contact check).
- OR monitor (bottom left, where the tour lines go): "Tri 2/5 Med. condyle", "0:41 · losses 1", the step ("2 Bring the
  probe tip into view"); "Drill done 1:12" after. **Monitor hint** button (default OFF): shows "Probe ↙ 52°" when the tip
  is not in the picture (where it is); keep it OFF to train without help.
- Buttons: Start/Restart drill, Skip target (A), Stop drill, Monitor hint, Reach 2/3/4/5 mm, Target ball ON/OFF, Reset
  counts, Back. Settings: settings.tri { hint, marker, reachMM, results }.
- Web page: new box "Triangulation drill results (probe phase 6)" (last 5) + "Export triangulation results (JSON)".

**Tested (container):** `node tests/tri.test.mjs` (33 checks: picture position + clock, edge / behind / far / close, line
of sight, angle; session: paused when not active, find time 2.0 s, a short drop is not a loss, 1.2 s out = a loss, find
time = time out of view, not-seen path 10 of 20 mm with a jump ignored, blind touch counted once; drill: steps, tip on
the target but not seen does not count, skip, stop, result; targets = the checked spots) and `tests/tri.test.cjs`
(emulator, scope ON, 0° lens): all 5 targets have a view from 12 mm clear of bone and soft tissue; tip on the medial
condyle = IN VIEW 11.6 mm, 5.6° off centre; at 4 spots 30° off the centre, the hook tip ball shows in the picture at the
same clock position and 60 % out (= 30°) as the app says (3 spots), and the 4th spot, hidden by a synovium flap, is
"behind soft tissue"; tip 4 mm inside the condyle = "behind bone"; out of view → loss, found again, not-seen path 35 mm;
monitor hint; the whole drill with all 5 targets seen + touched; A = skip; Stop; results on the panel, monitor and page
box; buttons; reload keeps them: all pass. Pictures tri-*.png.
Older tests after this change all pass: Node calibmath, regmath, probe, check, tour, sdf, look, atlas, parts, soft,
track, contact, dent; browser mr, probe, probecheck, contact, hook, tour, scope. (contact.test.cjs was changed: the
Probe tab button is now "Contact (n)…".)
Real Quest 3: NOT yet tested.

**What to do on the Quest (short)**
1. Register the knee, calibrate scope + probe (Landmark check passes), Parts tab: Scope view ATLAS.
2. Probe tab → "Triangulation…". Put the scope in the knee, bring the probe in: the live line should say "IN VIEW" exactly
   when you see the hook tip on the OR monitor. If it says IN VIEW but you cannot see the tip (or the opposite), note where.
3. Press the scope-hand trigger: the drill starts. Find the yellow ball, bring the probe tip into the picture, touch the
   ball. 5 targets. Look at the times and the "Not seen" numbers.
4. Try once with "Monitor hint" ON to see the arrow, then switch it OFF again.

## PROBE HOOK — Phase 5 of 6: hook in the scope view, meniscus dents + lifts: BUILT (v17.0, 29 Nov 2026)
**Why:** in a real arthroscopy you see the probe in the picture and you see the meniscus give way when you press or hook
it (probing for tears, testing stability). Until v16.0 the probe was drawn only in the room, not in the scope picture.
**Built** (`js/dentmath.js`, `js/dent.js`, `tests/dent.test.mjs`, `tests/hook.test.cjs` new; `js/probe.js`, `js/soft.js`,
`js/scope.js`, `js/parts.js`, `js/main.js`, `js/menu.js`, `js/settings.js` changed)
- **Hook in the scope picture:** a second copy of the probe that only the scope camera sees, satin steel, lit by the scope
  light (fall-off, haze like the tissue). TRUE SCALE and on exactly the same line as the drawn probe and the contact check:
  shaft 3 mm, narrowing over the last 2 mm to the bend, hook leg 5 mm (1.8 → 1.4 mm thick), round tip 1.6 mm.
  Hidden while the probe tracking is lost (frozen probe), and with the new button "In scope: OFF".
- **Soft tissue moves out of the probe's way** (synovium, fat pad, plica, fronds): the hook leg and shaft push it 2 mm
  from their centre line (like the scope does, js/soft.js), so the hook is not lost inside the fat pad.
- **Meniscus DENT:** when the drawn hook tip (or the hook leg) goes into the virtual meniscus from above or the side, the
  meniscus surface there is pushed in by the same depth (a smooth bowl, 3.5 mm radius; its base on the tibia hardly
  moves), so the tip sits in a dent instead of disappearing. If you slide while pressing, the dent travels with the tip.
- **Meniscus LIFT:** when the hook enters from BELOW (hook under the free edge) and you raise it, the rim is lifted with
  the hook: a wide lift (7 mm of rim, the whole thickness); the outer rim (held by the capsule) moves only 35 %.
  It also follows the hook sideways (hooked), so pulling the meniscus toward the middle shows too.
- Both at most 5 mm. When the probe backs out (0.3 mm), slips away (> 15 mm), is lost or Dents is OFF, the meniscus springs
  back in about 0.3 s. Works with the meniscus trace (the traced shape is the one that dents).
- Shown: OR monitor top right "Med. meniscus: dent 1.3 mm" / "Lat. meniscus: lifted 1.8 mm"; Contact page line; debug line.
- **Probe tab → "Contact + scuffs…"**: new buttons "In scope: ON/OFF" and "Dents: ON/OFF".
  Settings: settings.probe.inScope, settings.contact.dent (saved, Export/Import).
- Only the PICTURE changes: the stop rule and the contact check still use the meniscus as built (a dent is a few mm).

**Tested (container):** `node tests/dent.test.mjs` (flat slab: 0.5 mm above = nothing; pressed 2 mm = dent 2.00 mm, the
surface under the tip moves 2.00 mm, the base 0.18 mm, 5 mm aside 0.26 mm; slide 2 mm = dent follows, tissue dragged 0.6 mm;
pressed 10 mm = 5 mm max; let go = back in 0.54 s; tracking jump / probe lost = lets go; lift from below 2 mm = 2.00 mm,
the top surface 1.64 mm, 6 mm along the rim 0.79 mm, outer rim 35 %; hook leg deepest point; free edge 1 / outer rim 0;
real atlas menisci: dent 1.31 / 1.45 mm for 1.5 mm pressed, lift 1.6–1.8 mm for 2 mm raised) and `tests/hook.test.cjs`
(emulator, scope ON: scope copy on the scope layer only, on the drawn probe within 0.001 mm, true sizes; the hook changes
27,000 pixels of the scope picture; 12 soft-tissue vertices next to the probe all pushed ≥ 2 mm·free; pressed 1.5 mm into
the medial meniscus = "dent 1.3 mm", the surface vertex under the tip moved 1.26 mm, monitor line, the dent changes
12,500 pixels; springs back; hook under the free edge raised 2 mm = "lifted 1.8 mm"; In scope OFF (no tissue push), Dents
OFF, frozen probe hidden + no dent; reload keeps both settings): all pass. Pictures: hook-*.png.
Older tests all pass after this change: Node calibmath, regmath, probe, check, tour, sdf, look, atlas, parts, soft, track,
contact; browser contact, soft, atlas, optics, probe, scope, tune.
Real Quest 3: NOT yet tested.

**What to do on the Quest (short)**
1. Register the knee, calibrate scope + probe, Parts tab: Scope view ATLAS. Put the scope in the medial compartment.
2. Bring the probe into view: is the hook in the picture where the real one is, and the same size? (If it is a few mm
   off, that is the calibration/registration: Landmark check on the Probe tab.)
3. Press the hook tip on the top of the real meniscus: the picture should show a dent under the tip, and the monitor
   "Med. meniscus: dent x mm". Let go: it springs back.
4. Put the hook under the free edge of the meniscus and lift: the picture should show the rim lifting ("lifted x mm").
5. Go through the fat pad: does the hook stay visible (tissue pushed aside)?
6. Tell me: is the dent too deep / too shallow compared with the real silicone? Is the lift too wide / too narrow? Is the
   steel colour right (too bright / too dark)? If the hook is distracting, "In scope: OFF" on the Contact page.

**Open problems / notes**
- The dent / lift sizes (3.5 mm bowl, 7 mm lift, 5 mm max, 0.3 s spring back) are first guesses: tune them on the Quest.
- The dent uses the drawn probe: with 1–2 mm registration error it starts a little early or late. The real silicone
  meniscus decides how far the real probe goes in.
- The scope does not push the menisci (the stop rule keeps the lens 0.5 mm off them); only the probe dents them.
- The hook has no laser marks; if your real probe has 5 mm marks on the hook or shaft, tell me and I will draw them.

## PROBE HOOK — Phase 4 of 6: contact with the atlas knee, buzz, cartilage-scuff count: BUILT (v16.0, 29 Nov 2026)
**Why:** to know when the probe (and the scope) touches the virtual bone, cartilage or meniscus, to feel it, and to count
cartilage damage ("scuffs"), as VR arthroscopy simulators do (their "cartilage damage" score).
**Built** (`js/contactmath.js`, `js/contact.js`, `tests/contact.test.mjs`, `tests/contact.test.cjs` new; `js/parts.js`,
`js/probe.js`, `js/main.js`, `js/menu.js`, `js/settings.js`, `js/scope.js`, `js/tour.js`, `js/perf.js` changed)
- **Every frame** (MR, ATLAS view, knee registered) the DRAWN probe is checked in 3 parts: the round TIP (0.7 mm), the
  HOOK leg (except its last 2.5 mm, which count as the tip) and the SHAFT (from 2 mm behind the bend to the clamp, 3 mm
  thick). Also the last 20 mm of the SCOPE sheath (4 mm). Gap = distance from the part's surface to the joint SDF (bone +
  cartilage, patella, both menisci): + free, − inside. The walk along each segment never skips a point nearer than the
  touch distance + 1 mm (Node test: same smallest gap as a dense 0.1 mm walk within 0.23 mm, ~74 lookups per shaft).
  Cost on the emulator: 0.06 ms a frame. A frozen (tracking lost) or OFF instrument is not checked.
- **Which tissue:** meniscus if its field is nearer than the bone's; else CARTILAGE if an atlas cartilage surface is as near
  as the hard surface (new: a BVH on the 4 atlas cartilage meshes, `parts.cartilageDist`), else bare BONE.
- **Touch** = a part closer than the "Touch distance" (default 1 mm; 0.5 / 1 / 1.5 / 2). It counts once; it ends when the
  part is 1 mm further away. Each new probe touch gives a pulse on the probe hand: bone firm (0.55, 30 ms), cartilage light
  (0.3, 20 ms), meniscus lightest (0.18, 15 ms).
- **Cartilage scuff** (strong pulse 1.0, 90 ms on that hand + "CARTILAGE SCUFF" for 1.5 s in the OR monitor warnings):
  1. the probe SHAFT on cartilage; 2. the probe TIP dragged over cartilage faster than 50 mm/s (average over 0.15–0.2 s,
  along the surface; slow probing and one uneven frame do not count); 3. the SCOPE sheath on cartilage (button "Scope
  scuffs"). Probing cartilage with the round tip, the hook on a meniscus, the shaft on a meniscus = touches only.
- **Probe tab → "Contact + scuffs (n)…"** (page 'probeContact'; "Landmark check…" is now the left half of that row):
  live lines Tip / Hook side / Shaft / Scope sheath ("ON cartilage +0.3 mm", "free +4.2 mm"), the counts, the last scuff
  reason, buttons Contact ON/OFF, Buzz ON/OFF, Scope scuffs ON/OFF, Touch distance, Reset counts, Back.
- OR monitor, top right under "Tip → bone": "Probe shaft on cartilage" (while touching) and "Scuffs n".
- **Tour:** the result saves the scuffs made during it (`scuffs`), shown on the Tour tab and in the web page tour box.
- The drawn probe is NOT moved or stopped: it must stay on the real probe (the real Sawbones stops the real one).
- settings.contact { on, buzz, touchMM, scope } (saved, Export/Import). Counts last until "Reset counts" (not saved).
  Debug line "Contact: tip … · shaft … mm · scuffs n"; Speed line "+ contact x ms".

**Tested (container):** `node tests/contact.test.mjs` (flat floor: tip/hook/shaft gaps, hook pointing down is not a hook
touch, a small ball under a long shaft is found; tracker: one touch per contact, 1.6 mm lift no new touch, 2.5 mm yes;
fast drag 80 mm/s 0.2 s = 1 scuff, flick 0.11 s / slow 30 mm/s / over bone / a 9000 mm/s tracking jump = none, uneven
frames averaging 80 mm/s = scuff; shaft on cartilage = scuff once, on meniscus = no; scope sheath on bone no, on cartilage
yes; real atlas SDF: tip on the 3 landmark spots gap within 0.03 mm, walk vs dense walk) and `tests/contact.test.cjs`
(emulator: 45 cartilage / 320 bone surface samples told apart, the 3 landmark spots = cartilage; tip on the trochlea =
1 touch + light buzz, hook and shaft clear; shaft flat on the medial condyle = scuff + strong buzz + monitor flash 1.5 s;
slow slide 25 mm/s no scuff, fast 100 mm/s scuff; scope sheath on the trochlea = scope scuff + buzz on the scope hand;
Buzz OFF, Contact OFF, touch distance 0.5 vs 1.5 mm with the tip 1.2 mm above, frozen probe ignored, tour saves 1 scuff,
web page box, Reset, Back, reload): all pass (twice). Older tests: see the line below.
Older tests: Node all pass (calibmath, regmath, probe, check, tour, sdf, look, atlas, parts, soft, track); browser probe,
probecheck (5 of 5), track, tour, check, mr, reg (3 of 3), scope, atlas, parts, soft, optics, tune, label all pass.
Three fixes found by these runs:
- Touch recording (registration, accuracy check, probe landmark check): on slow frames (< 5 samples in the 0.5 s hold) it now
  records up to 1 s longer instead of saying "Controller not seen" (the reg test failed this way on the ~10 fps emulator).
- Probe landmark check, tip shift: when a touch is > 1.5 mm off the surface, the surface direction is now taken at the marked
  spot, not at the touch. In the notch, 4 mm off the lateral wall, the nearest bone can be another wall, which gave a wrong
  tip shift in about half the runs (2.7 mm off; now 0.4–0.5 mm, 5 of 5).
- tests/parts.test.cjs: "inside the bone = flat colour" now asks for ≥ 95 % flat pixels (98.8 % found) instead of a spread
  limit that a small fold of the scan surface (~1 % of the picture) pushed just over (it failed the same way on v15.0).
Real Quest 3: NOT yet tested.

**What to do on the Quest (short)**
1. Register the knee, calibrate the probe, Parts tab: Scope view ATLAS. Probe tab → "Contact + scuffs (0)…".
2. Touch the real femoral cartilage with the hook tip: the Tip line should say "ON cartilage" and you feel a light buzz.
   Touch the bare bone in the notch: "ON bone", a firmer buzz. Touch a meniscus with the hook: "ON meniscus".
3. If the real tip is on the Sawbones but the line says "free +1.5 mm": raise "Touch distance" (or redo the Landmark check).
   If it says "ON" while the tip is still in the air: lower it.
4. Lay the shaft on the condyle: strong buzz, "CARTILAGE SCUFF" on the monitor. Sweep the tip fast over the cartilage: scuff.
   Touch cartilage with the scope sheath: scuff on the scope hand.
5. Tell me: are the buzzes too strong / too weak? Did a scuff come when you did nothing wrong (false alarm)? Did one miss?

**Open problems / notes**
- Contact uses the virtual knee: its accuracy = registration + probe calibration (~1–2 mm). That is why the touch distance
  can be changed. The real probe is stopped by the real Sawbones; the drawn one is never pushed out.
- The hook is not yet in the scope picture (phase 5). ACL/PCL/soft tissue are not checked (no hard surface).
- Literature on the score: commercial simulators report "cartilage damage", but it did not always separate novices from
  experts (Cychosz 2019, J Hip Preserv Surg, doi 10.1093/jhps/hnz059; Garfjeld Roberts 2017, KSSTA, doi
  10.1007/s00167-016-4114-1), so the counts here are kept simple and shown by kind.

## PROBE HOOK — Phase 3 of 6: smoothing + freeze on tracking loss: BUILT (v15.0, 29 Nov 2026)
**Why:** the probe hung on the RAW left grip (shaky), and when a controller loses tracking (out of the headset cameras'
view, hidden by the other hand, a glitch) the instrument used to vanish or jump through the knee.
**Built** (`js/trackguard.js`, `js/track.js`, `tests/track.test.mjs`, `tests/track.test.cjs` new; `js/main.js`,
`js/menu.js`, `js/settings.js`, `js/rod.js`, `js/probe.js`, `js/scope.js`, `js/probecheck.js` changed)
- **Probe smoothing:** its own One Euro filter (same maths as the scope's), default ON, 1.5 Hz, beta 20
  (`settings.probeFilter`). Emulator: drawn tip shake 0.4 mm vs raw 0.95 mm with 1 mm tracking noise.
- **Smooth tab:** "Sliders for: SCOPE / PROBE" picks which instrument the Smoothing button and the two sliders change.
- **Tracking guard (both instruments, default ON, button "Tracking guard" on the Smooth tab).** A frame is "bad" when:
  1. the controller is not seen at all;
  2. the browser says its position is only guessed (`XRPose.emulatedPosition`). Used only after that controller has once
     reported a real position, because some browsers/emulators mark every pose as guessed (the IWER emulator does);
  3. a glitch jump: the tip moved > 25 mm in one frame AND faster than 3 m/s (a real hand at 1.5 m/s is not flagged);
  4. a frozen position: the grip point moved < 0.2 mm in 0.3 s while the controller turned > 3° (only the gyro works).
- **What you see when it is bad:** the instrument STOPS where it was last seen and turns RED, that controller gives one
  firm buzz, the OR monitor shows "Scope tracking lost" (big, picture dimmed) or "PROBE TRACKING LOST" (bottom-left corner),
  the Smooth tab line says e.g. "Probe LOST (jumped)". When tracking is good again for 0.4 s, it jumps to the real place
  (no slide through the knee) with a light buzz. Not seen for 5 s (controller put down): the frozen instrument hides.
- **No bad data:** calibration, registration, accuracy check, probe shaft touches and the probe landmark check now read the
  raw grip only while the guard trusts it (lost frames are skipped). The landmark check now uses the RAW probe pose
  (not the smoothed one). The meniscus trace and tour ignore a frozen scope.
- Debug lines: "Smoothing scope … · probe …" and "Tracking: scope ok · probe ok · lost n× / n×".

**Tested (container):** `node tests/track.test.mjs` (slow and fast real hands not flagged; not seen / guessed / jump /
frozen position flagged; 0.4 s recovery; a browser that marks every pose guessed is ignored; a loss while coming back is
counted once) and `tests/track.test.cjs` (emulator: smoothing ON/OFF, 0.2 s glitch 500 mm away = frozen in place
(0.1 mm), red, buzz, monitor warning, raw pose refused, back + light buzz; guessed position; frozen position while
turning; the scope the same (big monitor text, raw tip refused); guard OFF; Smooth tab buttons; reload): all pass.
Older tests all pass: browser mr, reg, check, scope, probe, probecheck, tour, atlas, soft, optics, parts; Node calibmath,
regmath, probe, check, tour, sdf, look, atlas, parts, soft. Test changes: probe/probecheck switch the probe smoothing off
(they test calibration); reg's "tip slips" path now slides back and forth (its old 39 mm one-frame jump back is a
tracking glitch now); scope switches the probe OFF before grabbing the monitor with the left grip (that test had been
failing since v13.0). check and parts each failed once while two browser tests ran at the same time, and passed alone.
Real Quest 3: NOT yet tested.

**What to do on the Quest (short)**
1. Open the Smooth tab. "Sliders for: PROBE": is the drawn probe steadier? If it lags when you move fast, raise "Speed
   response"; if it still shakes when still, lower "Steady".
2. Hold the probe so the other hand hides it from the headset (or put it behind your back): does it stop, turn red, buzz,
   and the monitor say "PROBE TRACKING LOST"? Bring it back: does it follow again after about half a second?
3. Same with the scope: hide the scope controller → "Scope tracking lost" on the monitor.
4. Tell me: did it ever freeze when tracking was actually fine (false alarm)? Did the Smooth tab line ever say "guessed"
   or "position frozen"? If false alarms happen, switch "Tracking guard" OFF and tell me what you were doing.

**Open problems / notes**
- The Quest Browser's real behaviour on tracking loss (null pose, guessed position, or a held position) is not known yet:
  the four checks cover all three. The thresholds (25 mm / 3 m/s, 0.2 mm / 3°, 0.4 s) are first guesses.
- The "frozen position" test watches the GRIP point; if the Quest holds another point of the controller still, only the
  other checks will catch it.

## PROBE HOOK — Phase 2 of 6: 3-landmark check on the atlas knee: BUILT (v14.0, 29 Nov 2026)
**Why:** to check that the drawn probe tip lies where the real hook tip touches the real Sawbones ("what I see = what I
touch"), and if not, whether the PROBE calibration or the REGISTRATION is to blame.
**Built** (`js/probecheck.js`, `tools/parts/probemarks.mjs`, `tests/probecheck.test.cjs` new; `js/probemath.js`, `js/menu.js`,
`js/main.js`, `js/check.js`, `tests/probe.test.mjs` changed)
- **Probe tab → "Landmark check: 3 spots on the knee…"** (page 'probeCheck'). 3 spots on the ATLAS femur, each facing a
  different way so the check sees tip errors in all 3 directions: 1 Trochlear groove (faces up), 2 Medial femoral condyle,
  front-most point (faces you), 3 Lateral wall of the notch, front part (faces the middle). Found offline from the atlas
  mesh + SDF (`tools/parts/probemarks.mjs`, prints numbers only). The lateral plateau centre was tried: only ~1.7 mm room
  for a 3 mm probe under the condyle at 90°, so it was dropped.
- A **yellow ball** marks the current spot on the real knee (drawn on top) and in the scope picture.
- **Touch:** hook tip on the REAL bone at the ball, hold still, LEFT (probe-hand) trigger: 0.5 s average, refused if the tip
  moves > 1.5 mm. Optional, first: the SCOPE tip on the same spot, RIGHT trigger. A = result. Skip / tap a row = redo.
- **Measured per spot:** gap = probe tip to the virtual bone/cartilage surface (atlas SDF: + above, − inside; expect about
  +0.7 mm = the round end of the hook) and distance to the marked spot. **PASS** = every |gap| ≤ 2 mm and every spot ≤ 5 mm.
- **Why it failed** (needs the scope touches): scope on the surface but probe not = PROBE calibration; both off the same
  way (within 1 mm of each other) = REGISTRATION; both off differently = both; on the surface but far from the spot = knee
  shifted along the bone. Without scope touches it asks for them.
- **"Apply tip shift":** the tip shift (probe controller frame) that best removes the gaps (probe minus scope gap per spot,
  or minus 0.7 mm), added to the Adjust page values (settings.probe.adjMM). Only shown when ≥ 0.5 mm; refused > 8 mm.
- Live line: "Probe tip to surface +x mm · spot y mm". Results saved with the accuracy checks (settings.check.results,
  kind 'probeMarks', last 50) and listed in the web page box "Accuracy check".
**Tested (container):** probe.test.mjs (spots on the atlas surface within 0.02 mm, clear of the menisci, normals > 45°
apart; pass / probe / registration / spot / unknown causes; tip shift recovers a (1.5, −1, 2) mm error exactly; one
direction only; > 8 mm refused) and probecheck.test.cjs (emulator, both hands driven: all good PASS gaps 0.6–0.7 mm;
knee moved 3 mm → FAIL "registration"; probe tip off (2, −1.5, 2.5) mm → FAIL "probe", shift found (2.0, −1.9, 2.6),
applied → PASS; skip, Back, page box, reload) pass. probe, mr, check browser tests and check/calibmath/regmath Node pass.
Real Quest: NOT yet tested.
**On the Quest (short)**
1. Register the knee (Register tab) and calibrate the probe (Probe tab) as usual. Parts tab: Scope view ATLAS.
2. Probe tab → "Landmark check…" → A. The yellow ball shows spot 1.
3. Optional: scope tip on the real bone at the ball, RIGHT trigger. Then the hook tip on it, LEFT trigger. Repeat for spots 2, 3.
4. A = result. Tell me: PASS/FAIL, the gaps, and the cause line. If it says "probe", try "Apply tip shift" and check again.
**Open problems / notes**
- The 3 spots are all on the femur (the registration is one rigid fit, the dot check covers the tibia).
- If ropes run through the notch on the Sawbones, skip spot 3 (2 spots still give a result, but no tip shift).
- The ball shows where the REGISTRATION puts the spot; touch the real anatomical spot (a few mm away is fine).

## PROBE HOOK — Phase 1c: probe calibrated exactly like the scope + fine adjust (v13.2, 29 Nov 2026)
**Why:** the user wanted the same calibration as the scope (steps, angle, drift), with a way to adjust angle and drift.
**Built** (`js/calibration.js` now serves both instruments; `js/pivotcap.js` REMOVED; `js/probe.js`, `js/probemath.js`,
`js/menu.js`, `js/main.js`, `js/settings.js`, `js/shaftcal.js` changed)
- **Probe tab = the Calib tab flow for the probe:** Step 1 Probe tip (hook tip in a dent, LEFT trigger, cone ~10 s,
  RMS mm) → A → Step 2 Shaft direction (lay the shaft in a short tube or V-notch, LEFT trigger, ROLL the probe about its
  shaft both ways ~10 s; result in degrees) → A → "Calibration saved" → A = Wander test (hook tip on a pencil dot, LEFT
  trigger, tilt around it: "Probe tip moved at most x mm", aim < 2 mm). Buttons: Recalibrate, Wander test, Adjust….
  Calibrator takes store/label/hand options: rod → settings.calib (RIGHT), probe → settings.probe (LEFT, or RIGHT when
  swapped). "No tube: 2 touches" (scope tip, right trigger) is still there as the other way to do step 2.
- **Adjust… page (fine adjust, like the scope's Manual sliders but on top of the calibration):** − / + for Tilt (up +),
  Turn (right +) in 0.5° steps (shaft turns about the tip), Tip X / Y / Z in 0.5 mm steps (probe controller frame), Hook turn
  15°. A LIVE drift line: hook tip on a dot, tilt wide (30°+): "Drift x mm · tilt y°" over the last 3 s (green < 2 mm).
  Reset adjust, Back. settings.probe.adjDeg / adjMM; a new tip / shaft calibration zeroes them. probemath.effective().
- Probe settings renamed to the scope's names (tipRmsMM, tipSamples, axisErrDeg, twistDeg, offAxisMM, use; + axisBy).
  A v13.0 save keeps the tip but shows "0.00 mm RMS" until the next tip calibration.
- Scope: the "Calibrate: SCOPE" button on the Probe tab is gone (the Calib tab is the same code).
**Note:** a tip error shows as smaller drift: drift ≈ error × sin(tilt). 3 mm off at 20° tilt ≈ 1 mm drift. Tilt wide.
**Tested (container):** probe.test.mjs (+ tilt/turn/shift maths) and probe.test.cjs (emulator: tip 0.5 mm RMS, roll
shaft 0.00° error and drawn shaft on the real one, wander 1.1 mm, Adjust live drift, +6 mm tip → drift rises, tilt +4° →
shaft 4.00°, panel +/−, reset, 2 touches 0.1°, hand swap, reload) pass; mr, check browser tests and calibmath pass.
Real Quest: NOT yet tested.
**On the Quest:** Probe tab → step 1 tip → A → step 2 roll in a tube / V-notch (or "No tube: 2 touches") → A → A wander
test. If the drawn probe still looks off: Adjust… → tilt/turn until the shaft lies on the real one; tip X/Y/Z until the
live drift is smallest (tilt 30°+); hook turn until the bent part matches.

## PROBE HOOK — Phase 1b: shaft direction (v13.1, 29 Nov 2026)
**Why:** on the Quest the probe TIP was right but the drawn shaft did not line up with the real probe. Phase 1 only
measured the tip; the shaft was guessed as a line from the controller grip point to the tip, which is wrong when the
probe is clamped at an angle.
**Built** (`js/shaftcal.js` new; `js/probemath.js` shaftFromTouches + hookFrame(axis), `js/probe.js`, `js/menu.js`,
`js/main.js`, `js/settings.js` changed)
- Probe tab button **"Shaft: 2 touches"**: hold the probe still, put the calibrated SCOPE rod tip on the probe shaft just
  behind the hook, right trigger; then on the shaft near the clamp, right trigger. Each touch = average of 15 frames,
  stored in the probe grip's frame (so the probe may move between touches); refused if the tips moved > 1.5 mm RMS.
  Needs ≥ 40 mm between touches, hook touch first, the tip within 20 mm of the touched line.
- Saved: settings.probe.hasAxis, axis (grip frame, towards the tip), lenM (shaft drawn back to the clamp touch + 10 mm).
  The drawn shaft then runs along the measured line through the hook corner. "Hook" turn is still set by eye.
  Result shows how far the old guess was off (degrees). "Clear probe calibration" clears it too. A / "Back" = leave.
- Needs a calibrated scope tip (Calib tab or Probe tab "Calibrate: SCOPE").
**Tested (container):** probe.test.mjs (exact direction from surface touches; wrong order, too close, far from the
tip refused) and probe.test.cjs (emulator: true shaft 12° off the guess, measured within 1.5°, drawn shaft follows,
kept after reload) pass twice; mr.test passes. Real Quest: NOT yet tested.
**On the Quest:** Probe tab → "Shaft: 2 touches" → touch 1 behind the hook, touch 2 near the clamp (right trigger
each) → check the drawn shaft lies on the real one → turn "Hook" until the bent part matches. Then go on to phase 2.

## PROBE HOOK — Phase 1 of 6: BUILT (v13.0, 29 Nov 2026) — stop here and test on the Quest
Plan (one phase per session): 1 model + pivot calibration (this one) · 2 3-landmark accuracy check on the atlas knee ·
3 1€ filter on the tip + freeze/warning on tracking loss · 4 tip/shaft collision with the atlas bones, haptic pulse,
cartilage-scuff count · 5 hook visible in the scope view at true scale, meniscus dents and lifts · 6 triangulation metrics
panel. The shaver comes later.

**Built** (`js/probe.js`, `js/probemath.js`, `js/pivotcap.js` new; `js/xr.js`, `js/menu.js`, `js/main.js`, `js/settings.js` changed)
- **Probe model** (true scale): shaft 3 mm, hook leg 5 mm bent 90°, tip sphere. Grey shaft, tip ORANGE = not calibrated,
  GREEN = calibrated. It hangs on the LEFT controller grip (raw pose for now; the filter comes in phase 3).
  Hook direction: 0° = pointing down. Buttons "Hook −15° / +15°" turn it about the shaft (tap the middle button = 0°).
  Set it to match how the real hook points.
- **New tab "Probe"** (11 tabs now; tab buttons are slightly narrower).
- **Pivot calibration, one step:** tip in a dent, press the LEFT trigger (laser not on the panel), swing a wide cone ~10 s
  (buzz at 10 s), trigger again. Shows RMS error in mm (green < 1.5, orange < 3, red = refused/poor), samples, swing, tip
  distance from grip. Saved in localStorage (`settings.probe`) and in Export JSON. Solver = the algebraic one-step
  least-squares pivot fit already in `js/calibmath.js` (solvePivot, one outlier pass), shared with the scope.
- **Same tool for the scope:** button "Calibrate: PROBE / SCOPE". With SCOPE the RIGHT trigger starts it and the result is
  saved as the scope tip (`settings.calib`, the rod direction stays). Then register again. The old Calib tab still works.
- **Hand swap:** button "Probe hand: LEFT/RIGHT" (`settings.hands.swap`). In the code "left" and "right" are ROLES
  (`xr.left` = probe/pointer hand, `xr.right` = scope hand); swap exchanges which real controller has which role at once.
  Scope buttons (trigger, A, thumbstick) then belong to the other controller. Probe ON/OFF button too.
- With the probe ON: the left laser shows only when it points at the panel, and the left grip no longer grabs the OR
  monitor (the probe hand squeezes the grip while holding). Use the Scope tab "Monitor here" to move the monitor.

**Tested (container only)**
- `node tests/probe.test.mjs` (hook geometry, pivot fit): all pass.
- `tests/probe.test.cjs <dir> <url>` (IWER Quest 3 emulator, 0.3 mm noise): 11 tabs; orange model; small swing refused;
  10 s swing RMS 0.5 mm; tip sphere 0.0 mm from the dent; green; saved; hook leg 5.00 mm; scope target (right trigger,
  left trigger ignored); hand swap (probe follows the real RIGHT controller, capture works); reload keeps it; no errors.
  Writes probe-panel.png.
- Older tests pass: mr, reg, check (browser; check.test/optics.test/tour.test now expect 11 tabs), calibmath, regmath,
  check, tour (Node). The check browser test failed twice once under load (timing) and passed on rerun.
- Real Quest 3: NOT yet tested.

**What to do on the Quest (short)**
1. Clamp the probe hook to the LEFT controller (like the scope rod on the right). Open the Probe tab.
2. Put the hook tip in a small dent. Press the LEFT trigger, swing a wide cone ~10 s, trigger again.
3. Note the RMS error (aim < 1.5 mm). Do it twice: do the two tips agree within ~1 mm?
4. Look at the model in the room: does the green tip sit on the real hook tip? Turn "Hook" until the bent part matches.
5. Try "Calibrate: SCOPE" once (right trigger). Try "Probe hand" swap if you want the probe in the right hand.
6. Tell me: RMS values, and whether the drawn probe lines up with the real one. Then phase 2.

**Open problems / notes**
- Only the TIP is calibrated. The shaft is drawn from the grip point to the tip (a guess); if the real probe is clamped
  at an angle the drawn shaft may differ from the real one. Phase 4 collision uses tip + shaft, so we may add a
  direction step (twist, like the scope) then.
- The probe is on the default layer: it is not in the scope picture yet (phase 5).

## Step 8 — accuracy check: BUILT (v12.0, 29 Nov 2026)
**Built** (`js/check.js`, `js/checkmath.js` new; `js/menu.js`, `js/main.js`, `js/registration.js`, `js/calibration.js`,
`js/settings.js`, `index.html` changed)
- New headset tab **Check** (10 tabs now: Calib, Register, Scope, Parts, Menisci, Optics, Tour, **Check**, Smooth, Manual).
- **Dot check:** right trigger = start. Touch the pencil dots again (tip on the dot, hold still, right trigger; same rules as
  the Register tab: 0.5 s average, refused if the tip moves > 1.5 mm). Each touch is compared with where the SAVED
  registration puts that dot. Each row shows the error now and at registration, e.g. "1.2 mm (reg 0.4)".
  Skip a dot if you cannot reach it (at least 3 dots). A = result.
- **Pass / fail:** PASS when the mean error (RMS) is within the limit AND no single dot is over 1.5 × the limit.
  Limit 3 mm by default; button "Limit" changes it: 1.5 / 2 / 2.5 / 3 / 4 / 5 mm.
- **Drift warning:**
  - "Common shift": the app finds the one rigid move that best takes the dots from where they should be to where you
    touched them. If all dots moved together by ≥ 2 mm (or turned ≥ 2°), the knee moved on the board or the headset
    lost the room: DRIFT. The error left after that move is shown too (= touch error, not drift). One bad touch is not
    drift (test: one dot 6 mm off gives a shift of only 1 mm).
  - Over time: if the RMS grew by ≥ 1 mm since the first check of the same registration, DRIFT.
  - The OR monitor corner shows "Knee moved? drift x mm", "Accuracy drift +x mm" or "Check failed, register again" until
    a new registration is made.
- **"Register from these dots":** one press makes a new registration (dots fit) from the touches you just made; the
  warning goes away. Then check again with new touches (a check with the same touches would always pass).
- **Pivot check** (button "Pivot check"): tip in a small dent, right trigger, swing the controller in a cone ~10 s,
  trigger. Shows how far the SAVED tip wanders while you swing (good < 1.5 mm, fair < 3 mm) and how far the real tip is
  from the saved tip. ≥ 2 mm = "rod moved in its clamp?". "Use new tip" saves the new tip (then register again).
  Needs only the calibration (no registration).
- Results (last 50: dots and pivot checks) are saved in this browser and in Export JSON. Web page: new box
  **"Accuracy check (step 8)"** with the last 5 results.
- The live line on the Check tab shows "Tip to bone surface" and the distance to a dot when the tip is within 10 mm of it.

**Tested (container only)**
- tests/check.test.mjs (Node, new): all pass. 0.8 mm touch noise: PASS, no drift; knee moved 4 mm: FAIL + drift (shift
  3.9 mm, left after it 0.3 mm); knee turned 3°: drift (3.1°); one dot 6 mm off: FAIL by the worst dot, not drift;
  limit 5 mm; 2 dots refused; trend +1.3 mm in 10 min = drift; pivot: same tip 0.05 mm, rod slipped 3.6 mm found 3.7 mm;
  results + limit kept after reload.
- tests/check.test.cjs (browser, IWER Quest 3 emulator, new): all 27 pass. 10 tabs; trigger starts without recording;
  7 dots touched: PASS RMS 0.5 mm; real knee moved 4.1 mm: FAIL + drift 4.2 mm, monitor warning; "Register from these
  dots": new fit 0.5 mm, the knee is drawn on the moved knee (worst dot 0.2 mm), warning gone, check again PASS;
  limit button; pivot check: rod slipped 3.0 mm, found 3.0 mm, Use new tip saves it; page box; results kept after reload.
- All older tests pass: mr, reg, scope, tour, optics (browser; tour + optics now expect 10 tabs) and calibmath, regmath,
  tour, sdf, atlas, parts, soft, look (Node).
- Real Quest 3: NOT yet tested.

**What to do on the Quest (short)**
1. Calib tab and Register tab as usual (or use the saved ones).
2. Check tab: right trigger = start. Touch the dots in order (trigger on each). A = result. Note PASS/FAIL and the RMS.
3. Use the scope for a while (or a tour), then check again: does the error stay the same? (that is the drift test).
4. Optional: gently push the knee 3–5 mm on the board and check again: it should say FAIL + drift.
   Then "Register from these dots", then check again.
5. Pivot check (button): tip in the bottle cap, swing ~10 s. "Real tip x mm from the saved tip" should be under 2 mm.
6. Also from v11.0 (not tested yet): the Optics tab bottom line ("72/72 fps"), the auto speed step it settles on, and one
   full Tour.

**Open problems**
- The dot check measures error AT the dots (on the outside of the bones). The error inside the joint (where the scope
  works) is not measured directly; it should be similar if the dots surround the joint (they do: femur + tibia).
- "Register from these dots" uses the dots only (no point refine): after it, a point refine on the Register tab can
  still improve the fit.
- A check right after "Use new tip" compares new-tip touches with a registration made with the old tip: register again.

## REALISM PLAN Phase 6 — speed + timed diagnostic tour: BUILT (v11.0, 29 Nov 2026)
**Built** (`js/perf.js`, `js/tour.js`, `js/tourmath.js` new; `js/scope.js`, `js/panel.js`, `js/menu.js`, `js/main.js`,
`js/settings.js`, `js/parts.js`, `index.html` changed)
- **Speed (72 fps):**
  - The app asks the headset for 72 frames per second (the Quest Browser can run 90, which leaves less time per frame).
  - Speed meter: frames per second, worst frame, time spent on the scope picture and on the headset view, triangles.
    Shown in the debug lines, on the Optics tab (bottom) and on the Tour tab (bottom).
  - **Auto speed** (Optics tab, ON by default): if the frame rate stays below 92 % of 72, the scope picture gets cheaper
    one step at a time: 1 = picture at most 768 px, 2 = 512 px, 3 = 512 px with less edge smoothing, 4 = the scope
    picture is drawn every 2nd frame (36 per second; the stop rule and tour still run every frame). After 10 s at full
    speed it tries one step better (waits 30 s, then longer, if that step was too slow before). The step is remembered
    for the next MR session. "Speed step back to full" resets it. Nothing else (look, calibration) is changed.
  - Shader warm-up: the scope's shaders are prepared while the page loads (~0.4 s), so entering MR does not freeze.
  - The headset panel is only redrawn when something on it changed (each redraw sends a big picture to the graphics card).
- **Diagnostic tour** (new panel tab **Tour**; 9 tabs now, "Calibrate" is shortened to "Calib"):
  - 9 stops in order: 1 patellofemoral joint (patella undersurface), 2 trochlea, 3 notch with ACL, 4 PCL, 5 medial condyle
    and plateau, 6 medial meniscus anterior horn THEN posterior horn, 7 lateral compartment, 8 lateral meniscus (body),
    9 popliteus hiatus (posterolateral corner of the lateral meniscus).
  - Each target point lies on the atlas knee surface (found from the atlas shapes; checked: within 0.1 mm). Meniscus points
    follow your meniscus trace; the patella point follows the patella sliders.
  - A stop counts when its point stays in the CENTRE of the scope picture (within 12°), 3–25 mm from the lens, with
    nothing hard in between (bone, cartilage, menisci) and the lens not in soft tissue, for 1 s (button: 1 s / 2 s).
  - Right trigger = start the timer, A = skip a stop; buttons Start/Restart, Skip stop, Stop tour, Target marker
    (a small green ball on the target, to learn the places; off by default).
  - The OR monitor shows (bottom left): stop number + name, time, hits, and why it does not count yet ("Not centred 18°",
    "Too far", "View blocked", "Lens in soft tissue"…); "✓ name" when a stop is done; a buzz on each stop.
  - Scores: total time, path of the real tip (mm), **bone hits** (the real tip touches bone or cartilage: within 0.5 mm;
    counts again only after lifting 1.5 mm), stops missed, time of each stop. Saved with the date (last 50 tours, in this
    browser + Export JSON). Web page: box "Diagnostic tour results" with the last 5 and **Export tour results (JSON)**.
- Found by the tour test: at the popliteus hiatus the scanned LCL (from your second scan) showed inside the joint as a
  flat beige patch. MCL and LCL lie outside the joint wall, so the ATLAS view now hides them (like the scanned capsule).

**Tested (container only)**
- tests/tour.test.mjs (Node, new): all pass. View check (centre 11° in / 13° out, too far / close, bone in between
  blocks, the surface under the target does not), hit counter, clock, results saved + broken files, auto speed steps
  (72 fps stays, 55 fps steps down, waits 30 s, the same slow step waits 60 s next time, settings saved, off = full).
- tests/tour.test.cjs (browser, IWER, new): all pass. All 10 points within 0.1 mm of their surface; after warm-up the
  first scope picture needs no new shaders; 9 tabs; panel skips unchanged redraws. **Full tour**: the rod was driven to a
  place 6–11 mm from each point (0° lens): all 9 stops seen in order, result saved (time, path, time per stop); monitor
  lines; bone hits 2 touches = 2; A skips; target marker; auto speed on the slow emulator steps down (768 px), step 3 =
  512 px + 2× smoothing, step 4 = picture every 2nd frame; export file; results kept after reload.
- Scope pictures at stops 1, 3, 6, 9 (tour-stop*.png) checked by eye: patella cartilage, notch, medial meniscus,
  lateral meniscus corner.
- All older tests pass: mr, reg, scope, atlas, soft, optics, label, tune (browser) and calibmath, regmath, sdf, parts,
  atlas, soft, look (Node). They now switch Auto speed off (the emulator's 2–10 fps would shrink the picture).
  atlas.test.cjs updated: MCL + LCL now hidden in the ATLAS view (Parts tab lists 17 parts).
  parts.test.cjs: 22 pass, 1 fail = "camera 6 mm inside the femur: flat bone colour" at spread 10.0–10.2 (limit 10). The
  same result on the v10.0 code (checked), so it is not caused by Phase 6; it is the borderline check noted last session.
- Real Quest 3: NOT yet tested. The emulator is software-rendered (2–10 fps), so the real Quest speed is still unknown.

**What to do on the Quest (short)**
1. Open the app, Enter MR, register as usual. Look at the Optics tab bottom line: "72/72 fps" is the goal.
2. Use the scope for 1 minute. If Auto speed moves to step 1–2 that is fine. Tell me the step it settles on and the
   "worst … ms" number. If it reaches step 4, tell me (then the scope picture itself needs a lighter shader).
3. Tour tab: right trigger = start. Do the 9 stops. If a stop seems impossible to "count", switch Target marker ON to see
   where the point is, and tell me which stop.
4. Export tour results on the web page (after Exit MR) if you want to keep them.

**Open problems**
- The tour points are fixed places on this atlas fit (scan frame). If the atlas is rebuilt (tools/parts/atlas.mjs), the
  test checks they are still on the surface; if not, they must be found again.
- The tour "seen" rule does not check soft tissue in the way (ACL in front of the PCL, fronds): only bone, cartilage and
  menisci block the view.
- The reachability check used straight lines from the front; whether every stop is comfortable through your real portals at
  90° needs the real Quest test (popliteus hiatus and the posterior horn are the hard ones, as in real knees).

## REALISM PLAN Phase 5 — match the real look: BUILT (v10.0, 29 Nov 2026)
**Built** (`tune.html`, `js/tune.js`, `js/look.js` new; `js/optics.js`, `js/scope.js`, `js/soft.js`, `js/parts.js`,
`js/settings.js`, `js/menu.js`, `js/main.js`, `index.html` changed; `.gitignore` has `reference-private/`)
- **Tune page** `tune.html` (button "Tune the scope look" on the main page; desktop or laptop, mouse, no headset):
  - Left: the scope picture exactly as on the OR monitor (same scope code as in MR: atlas knee, soft tissue, optics,
    stop rule). Drag = look around, wheel = in/out, right-drag = slide, W/S 1 mm, Q/E roll, ←/→ light post.
    Buttons for 5 views: notch (ACL), medial compartment, lateral compartment, patellofemoral joint, suprapatellar pouch.
    Below it a small overview: where the scope is in the knee (yellow tip, green = view direction).
  - Middle: your screenshot. "Add screenshots…" (several at once). The round picture is found automatically and cropped
    the same way as the scope picture. Screenshots stay only in that browser (never uploaded, never committed).
    A table compares scope vs screenshot: brightness, red/green, blue/green, saturation, contrast, edge/centre.
    **"Match colours to this picture"**: sets camera colour, brightness, saturation and contrast to the screenshot.
  - Right: sliders. Camera colour (cool↔warm, pink↔green, saturation, contrast, brightness, dark edge, auto-exposure);
    tissue colours (cartilage, menisci, ACL/PCL, synovium, fat pad, vessels, bare bone); shine (wet film, highlight size,
    roughness, fibres + bumps); light + saline (NEW fill light = light bouncing around the joint, fall-off power, haze,
    haze colour, particles, fringe + noise); lens (field of view, distortion, light post, lens angle).
  - Presets: built-in list, **Save preset** (JSON file), **Load preset**, **Reset look**. Everything is also saved in the
    browser at once. A preset file holds only the look (never calibration/registration); the main page's
    **Import JSON** accepts it, so: save on the computer, copy to the Quest, Import JSON there.
- **Starting values from your 4 screenshots** (matched at the same views; built-in presets):
  - "SD camera, olive" (medial + lateral compartment pictures): warm 40, green 52, saturation 150 %, contrast 70 %,
    brightness 80 %, fill 35 %.  - "SD camera, cream" (ACL + PCL notch picture): warm −13, green 10, saturation 140 %,
    contrast 55 %, brightness 145 %, fill 35 %.  - "HD camera, pink" (ACL notch, HD): cool 32, pink 39, saturation 150 %,
    contrast 60 %, brightness 76 %, fill 35 %.  The default look stays as v9.0 until you pick one.
  - What the screenshots showed: real pictures have a strong camera colour cast (olive for the older camera, pink for the
    HD one) where v9 was neutral white; much softer shadows (light bounces around inside the joint: new fill light);
    lower contrast; and they are more zoomed in (anatomy fills more of the circle): tune "Field of view" by eye.
- Headset: the Optics tab shows "Look: <name>". The look (colours, shine, camera colour) is used in MR automatically.
- **Bug fixed** (was in v9.0 too): "Wet look: off" (or wet film 0 %) made the tissue shaders fail (parts not drawn).

**Tested (container only)**
- tests/look.test.mjs (Node, new): white balance maths (exact inverse), circle finder on a synthetic screenshot
  (centre/radius within 0.5 px, cut off by the frame), stats (mean colour, cast-free saturation, darker edge), 6 match
  steps converge, presets use known keys only, Import JSON of a preset leaves the calibration alone.
- tests/tune.test.cjs (browser, new): all 31 pass. Scope picture lit; drag 40 px = 10.0° look, wheel = 0.5 mm, W = 1 mm,
  → = post +10°; all 5 views: lens 1.3–10 mm off bone, in the joint, lit (tune-view-*.png checked by eye); every slider and
  colour picker reaches the monitor / shaders / materials (synovium too); built-in preset + Reset; synthetic screenshot:
  circle found within 0.5 px, Match colours brings the colour error 0.68 -> 0.06; Save preset (download) holds the look
  only; Load preset; after reload the screenshot (with its circle) and the look are kept; the main page uses the tuned
  look (cartilage + camera colour) and the Optics tab shows "Look: …"; main page Import JSON of a preset keeps the
  calibration.
- Your 4 screenshots (reference-private, not committed): round picture found in all 4; after "Match colours" the colour
  ratios agree within 1 %.
- All older tests pass: mr, reg, scope, parts, atlas, soft, optics, label (browser) and calibmath, regmath, sdf, parts,
  atlas, soft, look (Node). parts.test.cjs "inside the femur: flat colour" sits on its limit (spread 10.0, limit 10; the
  floating particles add a little): failed once at 10.1, passed on re-run. Not touched by this session.
- Real Quest 3 / real desktop: NOT yet tested.

**Open problems**
- The match fixes the camera colour, not the anatomy: real views are more zoomed in, shadows still deeper in the notch
  (contrast stays at its 50 % limit there), and the cartilage is more uniform than in real knees (saturation hits its limit
  in the compartment views). Tune tissue colours, fill light and field of view by eye.
- Speed: the fill light and colour steps are cheap; the Quest speed is still unknown (Phase 6).
- On a phone the tune page works but is cramped (made for a computer screen).

## REALISM PLAN Phase 4 — scope optics: BUILT (v9.0, 29 Nov 2026)
**Built** (`js/optics.js` new; `js/scope.js`, `js/parts.js`, `js/soft.js`, `js/menu.js`, `js/settings.js` changed; no new
model files: all tissue detail is drawn by the graphics card from the 3D position)
- **Light:** the only light is the tip light. It now falls off like a real light (inverse square: 4× brighter at 10 mm,
  ¼ at 40 mm, compared with 20 mm). Before, it hardly changed with distance (three.js caps it below 100 mm).
- **Auto-exposure** (like the camera control unit): the scope picture is measured every frame on the graphics card
  (32 × 32 cells, centre-weighted, read back without stopping the frame) and the light is turned up or down to keep it
  equally bright. Very close bright surfaces (much near-white) turn it down further. "Light %" = the brightness it aims for.
  Auto-exposure off: "Light %" sets the light power as before.
- **Wet tissue** (clear coat = film of saline, tight highlights from the tip light):
  cartilage pearly white, smooth, faint blue/ivory patches, very faint fibrillation; menisci whiter with circumferential
  fibres; ACL/PCL white-pink with fibres along their length and small sheath vessels in patches; bare bone ivory;
  synovium pink with vessels and small villi (bumps with redder tips); fat pad yellow with lobules and vessels.
- **Saline:** faint warm haze by depth; ~90 tiny floating particles around the lens (they stay in the room, drift
  slowly, near the lens they are out of focus); now and then (every 3–10 s) 1–4 small bubbles (0.15–0.6 mm) rise
  through the view (only where there is joint fluid).
- **Lens + camera:** distortion slider (0 % = none, 50 % = fisheye as before = default, 100 % = strong barrel); slight colour
  fringe at the edge of the circle; light sensor noise (more when the gain is high, i.e. far away / dark); mild
  vignette and the light-post notch as before; highlights roll off softly instead of clipping hard.
- **Picture size** 1024 / 768 / 512 px (lower = faster on the Quest).
- Tracking shake: the One Euro filter on the right grip (Smooth tab) already smooths it; nothing new needed.
- **New panel tab "Optics"** (8 tabs now): Auto-exposure ON/off, Wet look ON/off, Particles + bubbles ON/off,
  Fringe + noise ON/off, Picture 1024/768/512 px, Reset optics, live "Exposure ×g", sliders Field of view, Lens distortion,
  Saline haze, Light. Saved in the settings (Export/Import too). Debug overlay shows "Exposure ×g".

**Tested (container only)**
- tests/optics.test.cjs (new, IWER): all pass. 11 atlas parts + 4 soft parts are wet physical materials, each with its
  look; lens maths (edge always = half angle; 0 % rectilinear: half radius sees 62 % of the edge angle, 50 % fisheye 50 %,
  100 % barrel 39 %); 8 panel tabs. Light fall-off: centre 6 mm vs 12 mm from the cartilage = 3.9× darker (inverse
  square 4×). Haze 100 % darkens 12 mm a little. Auto-exposure: 4 mm gain ×0.09, 12 mm gain ×1.13, metered mean
  0.156 / 0.170 (target 0.16); Light 200 % = brighter. 90 particles (scope only); bubbles start in the fluid, rise, end.
  Distortion / fringe + noise / 512–1024 px / wet off-on / particles off switches; debug overlay shows the gain; reload
  keeps the settings. Monitor pictures (optics-*.png) checked by eye: round picture, wet highlights, villi, fibres.
- Fixed on the way: three.js leaves its async read buffer bound, which made every other pixel read fail during MR
  (the meter now unbinds it).
- Older tests updated for the slower emulator (auto-exposure needs frames to settle): soft.test.cjs waits for the exposure
  before each picture (entry: 38 % fat-pad yellow, deeper in 1 %), scope.test.cjs checks the Light slider with
  auto-exposure off, atlas.test.cjs waits for the trace to be saved.
- All tests pass: mr, reg, scope, parts, atlas, soft, optics, label (browser) and calibmath, regmath, sdf, parts, atlas,
  soft (Node).
- Real Quest 3: NOT yet tested.

**Open problems**
- Speed on the Quest is unknown: the wet materials (MeshPhysical + clear coat + shader detail) cost more per pixel.
  If the FPS drops: Optics tab "Picture 768 px" or "512 px"; Phase 6 will tune it.
- Colours / shine / haze / field of view / distortion are reasonable guesses: Phase 5 tunes them against your screenshots.
- A very close, straight-on view of wet cartilage still shows a big white glare (as in real life, but maybe too much).
- The meniscus fibres use the meniscus as built; after a meniscus trace they follow the new shape only roughly.

## REALISM PLAN Phase 3 — soft tissue that bends: BUILT (v8.0, 29 Nov 2026)
**Built**
- `tools/parts/soft.mjs` (run after atlas.mjs, ~40 s; `isosurf.mjs` = grid sampling, surface nets, clean-up, Taubin):
  everything is made around the FITTED atlas, so it sits on the Sawbones like the atlas does.
  - **Synovium + suprapatellar pouch + infrapatellar fat pad = one surface** (the wall of the joint cavity): each bone
    "inflated" by a wall gap that falls to 0 where the capsule attaches (tibia ~13 mm below the joint line, femur just
    behind the posterior condyles, the pouch in front of the femur, the patella's equator), smooth union, plus the
    front compartment, minus the fat pad (lobulated, two alar wings; its back slopes so the ACL insertion stays clear:
    0 % of the ACL inside it). 1 mm grid, closed (0 open points), 40 000 triangles; 7 % of it is fat pad.
    Joint space (saline, bones left out) ≈ 162 ml.
  - **Medial plica**: thin shelf (≤ 7 mm wide, 0.75 mm thick) on the medial wall, from the pouch around the front of the
    medial condyle down to the fat pad, 75 mm long, free edge ≥ 2 mm off the condyle.
  - **Ligamentum mucosum**: flat band from the front of the notch (above the ACL's femoral end) to the fat pad, 24 mm,
    ≥ 2.2 mm from the ACL/PCL.  **Fronds**: 18 small floating villi (2.5–6 mm) on the free wall.
  - Files: `models/atlas/soft.glb` (45 026 triangles, 0.64 MB), `soft_cavity.bin` (138 kB: cavity + fat pad, 2 mm grid),
    `soft.json`. CC BY-SA 3.0 like the atlas (CREDITS.md).
- App (`js/soft.js`, v8.0), ATLAS view:
  - The scope pushes tissue out of its way (GPU vertex shader): nothing stays within 3 mm of the scope's centre line
    (setting 2–5 mm), with a smooth bulge around it. Tissue fixed to bone does not move.
  - **Spring back**: where the scope has just been keeps pushing and fades (0.6 s time constant, real clock), so a
    tunnel through the fat pad closes slowly after you pull back.
  - Fronds and the plica edge float a little (0.6 mm) in the saline.
  - Colours: pink synovium with small vessels, yellow fat pad with lobules (picture drawn at start, no texture file).
  - **On entry** through an anterolateral portal the fat pad fills part of the view (yellow), then the joint opens.
  - **Red-out**: lens pushed beyond the synovial wall -> the monitor turns pink; inside the fat pad a yellow haze
    (≤ 60 %, you still see a little). Debug overlay line "Soft tissue IN x mm (fat pad)".
  - Soft tissue never stops the lens (no "TOUCHING"); only bone/cartilage/menisci do (Phase 1).
  - Parts tab: "Soft tissue: ON/off", "Scope pushes tissue 3 mm" (2/3/4/5), and an on/off button per soft part
    (Synovium, Med plica, Lig mucos, Fronds). The scanned capsule + fat pad are hidden in the ATLAS view (replaced).

**Tested (container only)**
- tests/soft.test.mjs (Node): surface nets on a sphere (closed, faces inward, ≤ 0.04 mm error, Taubin no shrink),
  clean-up; built files: 4 parts, plica/mucosum clearances, the cavity field holds the joint space (59 of 59 points).
- tests/soft.test.cjs (IWER): all pass. Loaded (4 parts, _soft attribute), scanned capsule/fat pad hidden, 19 part
  buttons. Entry from the portal: 42 % of the view yellow, deeper in 0 % (joint open, 100 % lit), never "TOUCHING",
  yellow haze 0.60 in the fat pad, none in the joint. Scope 2 mm through the wall: 134 free wall vertices near it, all
  ≥ 3.00 mm from its centre line, touched vertex moved 3.00 mm, pink red-out 0.84. Spring back (set to 1.5 s for the slow
  emulator): 1.73 mm right after pulling back, 0.25 mm 6 s later. Push 5 mm, sway off, soft tissue off/on, reload.
  Scope pictures (soft-*.png) checked by eye.
- tests/atlas.test.cjs updated (19 parts in the list). All tests pass: mr, reg, scope, parts, atlas, soft, label
  (browser) and calibmath, regmath, sdf, parts, atlas, soft (Node).
- Real Quest 3: NOT yet tested. Speed on the Quest unknown (the vertex shader does 24 line checks per vertex for
  ~23 000 vertices; only in the scope view).

**Open problems**
- The soft tissue does not follow the patella sliders (built for the patella as fitted).
- The suprapatellar pouch reaches beyond the atlas SDF box (z < -34 mm): the joint envelope keeps the lens out of its
  far end (you see it from a distance).
- The push uses the tissue's resting shape (no real physics): tissue straight in front of the lens tents ahead of it,
  then flips to the side when the lens passes its resting place.
- Looks are plain (Phase 4: wet shine, haze, better synovium villi; Phase 5: tune against your screenshots).
- The capsule shape (wall gap 6–9 mm, attachment levels) is a reasonable guess, not measured: tell me if the gutters,
  pouch or fat pad look too big or too small in the scope.

## REALISM PLAN Phase 2 — atlas knee fitted to the Sawbones: BUILT (v7.0, 28 Nov 2026)
**Source:** Open Knee(s) specimen **oks001** (right knee, male 71 y; the Sawbones is a right knee too: in the scan
frame +x = medial (medial meniscus), −x = lateral (fibula), +y = up the tibia, +z = front (patella)). simtk.org was
blocked by the container network: a personal cloud environment "kn33-arthos" that allows simtk.org was made (user
approved). The file release page needs a login, but the project's public SVN does not: `tools/atlas/fetch.sh` downloads
11 smoothed STL surfaces (femur, femoral cartilage, tibia, medial/lateral tibial cartilage, patella, patellar cartilage,
medial/lateral meniscus, ACL, PCL), all closed and clean. Licence CC BY-SA 3.0 (share-alike): CREDITS.md; the files in
models/atlas carry the same licence. Raw STLs are not committed.

**Built**
- `tools/parts/atlas.mjs` (+ `stl.mjs`, `warp.mjs`; run after build.mjs and sdf.mjs; ~7 min; `--quick` skips the SDF):
  - meshoptimizer: 135 640 triangles in total (limit 250 000).
  - Femur, tibia, patella each: rigid + size fit of the atlas OUTER surface (outside of the cartilage + bare bone) onto
    the scanned Sawbones bone (scanned triangles only, not the guessed patches), from anatomical axes, 13 starts.
    The atlas is bigger than the Sawbones: size ×0.862 (femur), ×0.879 (tibia), ×0.963 (patella).
    Then a smooth non-rigid warp (Gaussian field, coarse 16 mm -> fine 2.5 mm; Coherent Point Drift / non-rigid ICP idea).
  - Result (cartilage/bone outer surface to the scan, where the scan has surface): femur median 1.32 -> 0.07 mm
    (90 % within 0.34 mm), tibia 1.48 -> 0.18 mm (90 % within 0.72 mm), patella 0.72 -> 0.14 mm (90 % within 0.48 mm).
    Folded triangles 0.08 / 0.24 / 0.06 %. In the joint box 91 % of the scanned bone is within 1 mm of the atlas; the
    rest is mostly the outer sides of the tibia > 5 mm below the joint line (metaphysis, outside the joint).
  - 90° flexion comes free: each bone is fitted where the Sawbones bone is.
  - Menisci: ride on the tibia (only its smooth part: the fine levels wrinkled them), rigid ICP onto the scanned silicone
    menisci, then the polar rim warp (`js/menwarp.js`) limited to 3 mm (the scanned menisci include loose sheets).
    Top surface to the scan (median): medial 1.71 -> 0.77 mm, lateral 0.63 -> 0.53 mm (90 % within 3.1 / 2.0 mm).
    The scanned menisci are noisy: only 29 % / 44 % of their scan lies within 1 mm of the atlas menisci.
  - ACL and PCL: twisted fibre bands between the atlas footprints (they follow the femur / tibia warps): ACL 26.8 mm long,
    footprints 97 / 68 mm²; PCL 41.9 mm, 22 / 31 mm²; path ≥ 1.5 mm clear of bone; ends sunk into the bone.
  - Output `models/atlas/atlas.glb` (Draco, 0.31 MB; colours only, NO textures yet: KTX2 comes with the looks in
    Phase 4/5), `manifest.json` (all fit numbers, meniscus frames + profiles), `joint_sdf.bin` (2.9 MB gzip; fields:
    bones = femur + tibia + their cartilage, patella (+ cartilage, follows the patella sliders), each meniscus; all closed
    solids now: no guessed patches, menisci solid). SDF check: stored vs exact mean 0.024 mm, 99 % within 0.18 mm,
    inside/outside right 100 %.
- App (v7.0): Parts tab "Scope view: ATLAS / colours / PHOTO" (ATLAS is the default). ATLAS view: the atlas parts
  replace the scanned femur, tibia, patella, menisci, ACL, PCL; the scanned patellar tendon, MCL, LCL, capsule, fat pad,
  fibula stay. Per-part on/off buttons (17). The stop rule uses the atlas SDF in the ATLAS view.
- **Meniscus trace** (new panel tab "Menisci", `js/meniscus.js`): pick a rim (medial/lateral, inner/outer), put the
  tip on the rim of the REAL silicone meniscus, HOLD the right trigger and slide slowly along it, let go. A point per mm
  (scan frame, saved in the settings, survives a new registration, in Export/Import). Letting go fits the meniscus: its
  profile (per 10°: inner/outer rim radius + rim heights) is stretched onto the traced rims (changes ≤ 8 mm, angles not
  traced fade back). The stop rule follows the new shape (exact inverse warp). Dots show the trace on the knee in the
  room. A = next rim. "Use trace" on/off, "Clear this rim", "Clear all".

**Tested (container only)**
- tests/atlas.test.mjs (Node): sphere -> ellipsoid warp median 0.78 -> 0 mm, no folds; riders follow the coarse warp
  only; meniscus warp: traced rims reached within 0.2 mm, heights moved, base kept, untraced angles fade back, exact
  inverse (error 3.5e-11 µm), 3 mm limit works.
- tests/atlas.test.cjs (IWER): all pass. 11 atlas parts, 135 640 triangles, Draco decoded; ATLAS view default, scanned
  bones/menisci/ACL hidden, MCL kept; 17 part buttons; monitor says "Atlas"; tip 10 mm above the medial femoral cartilage:
  free, scope sees the atlas; pushed 5 mm in (1 mm steps): lens held 0.50 mm outside the atlas cartilage, pulled back
  5.50 mm, lowest 0.42 mm during the push (smoothing lag), never inside; all hidden -> dark; back to colours -> scan SDF.
  Meniscus trace: a synthetic inner rim 2 mm beyond the atlas edge (33 points, trigger held on the Menisci tab), let go
  -> rims moved ≤ 2.8 mm, trace points to the meniscus (stop-rule field) 1.42 -> 0.14 mm; lateral untouched; saved;
  A = next rim; "Use trace" off/on; after reload the trace and the fitted meniscus come back.
- tests/scope.test.cjs, mr.test.cjs, reg.test.cjs, label.test.cjs: all pass.
- tests/parts.test.cjs (scan view, Phase 1 checks): all pass. sdf, calibmath, regmath, parts.test.mjs: pass.
- Real Quest 3: NOT yet tested.

**Open problems**
- Inside overlapping solids (cartilage on bone) the SDF depth reads too small (lower bound): the lens stop is right,
  but the debug "real tip" number is shallower than the true depth by up to the cartilage thickness.
- The scanned silicone menisci are noisy (loose sheets): the offline meniscus fit is rough (see numbers above).
  Trace the rims in the headset.
- No textures yet (plain colours): cartilage/bone/meniscus look comes in Phase 4–5.
- The atlas ACL/PCL bands are smooth shapes (no synovium, no vessels) and do not bend yet (Phase 3).
- The meniscus base sinks ~8 % into the tibial cartilage (hidden; the stop rule uses separate fields).
- Patella: the atlas patella follows the scanned patella (and its sliders); check it sits right in the trochlea at 90°.
- Trace fitting: stray points > 10 mm from the meniscus are ignored; the ends of the C (horns) fit less well (≤ 0.8 mm).
- Cloud environment "kn33-arthos" (personal, allows simtk.org) was created for this; later sessions can use it.

## REALISM PLAN Phase 1 — stop rule: BUILT (v6.0, 28 Nov 2026)
**Built**
- `tools/parts/sdf.mjs` (run after build.mjs; prints numbers only):
  - Closes the bone meshes (close.mjs): femur 10 holes (2380 mm² of patches; biggest 2364 mm² = where the condyles sat
    on the menisci in scan 2), tibia 16 holes (8940 mm²; biggest 8444 mm², mostly down the shaft), patella 2
    (1259 mm²), fibula 2 (1401 mm²). Patches: ear clipping (or a fan), edges ≤ 3 mm, Delaunay flips, bi-Laplacian
    fairing (Liepa 2003). All face outward. Femur/patella/fibula 0 open or doubled edges; tibia 12 doubled edges.
  - Menisci are NOT closed: each scan is only their top surface (a ring) -> a 0.5 mm thin shell in the SDF.
  - Joint SDF `models/parts/joint_sdf.bin` (gzip, ~3.2 MB): 2 mm coarse grid + 0.5 mm fine blocks within ~6 mm of a
    surface. Fields: bones (femur + tibia, joint box 124 × 118 × 98 mm), patella (follows the patella sliders), menisci.
    Side (inside/outside): within 3 mm of the scanned surface its own normals (not at its open border), elsewhere
    the winding number (the guessed patches fold through the bone in places; the tibia's big patch the most).
  - Checks: inside/outside right at 99.7 % of points within 3 mm of the scanned bone (92 % near the patches);
    stored SDF vs exact: mean 0.013 mm, 99 % within 0.15 mm. Coarse samples breaking the distance rule (a sign that
    the side is wrong): bones 1203 of 199 104 (0.6 %: 785 near patches, 156 near scanned bone, 262 deep/far),
    patella 0, menisci 0 (normals-only rule had 11 %). Build time ~2.5 min.
- Scope (js/scope.js, js/sdf.js): near 0.5 mm, far 150 mm. Lens inside / closer than 0.5 mm to bone (or a meniscus,
  switch "Menisci stop lens") -> pulled back ALONG THE SHAFT to 0.5 mm outside; smoothed (0.04 s in, 0.12 s out).
  Buzz + "TOUCHING" when it starts. Soft parts (ACL, PCL, capsule, fat pad, tendon, MCL, LCL) no longer stop it.
- Joint envelope: lens kept within 15 mm of bone (slider 5–25 mm, Scope tab) and in the joint box; outside it the view
  is pushed back softly (0.15 s). Real tip > 20 mm beyond: monitor says "Scope outside the joint" (dimmed).
- Closed bones: front faces normal; back faces (seen only from inside a bone) flat opaque bone colour (fail-safe).
- Point refine (replaces "slide over bone"): Register tab, after the dots: trigger per point (0.5 s still, 1.5 mm),
  counter per bone, "Undo point", A = fit from 20 points (aim 30–40). ICP onto the SCANNED femur/tibia/patella parts
  (the surfaces the scope shows, not the guessed patches). Shows mean error before → after, femur points and tibia
  points separately ("knee moved on the board?" if they differ > 1 mm). Keep (A) saves it. Live "tip to bone" uses
  the parts too.
- Debug overlay (Scope tab button, on the monitor, bottom right): lens → surface, real tip → surface (negative =
  real tip inside the virtual bone = registration error), clamped + pull-back mm, envelope, reg error, calib error.
- Pivot calibration (item 1) was already built in session 2; text now says "small dent".

**Tested (container only)**
- tests/sdf.test.mjs (Node): cut sphere closed (0 open edges), patch never outside the true sphere (max 0.00 mm out,
  3.7 mm in for a 35 mm hole); SDF within 0.025 mm of exact; 0 sign errors; pull-back: 2 mm deep -> lens 0.52 mm
  outside (straight), 0.51 mm (45°); shell. Older Node tests pass (calibmath, regmath, parts).
- parts.test.cjs (IWER, real parts): all pass. Camera near 0.5 / far 150 mm; SDF loaded, bones front-side + inside
  colour; real tip pushed 5 mm into the femur (1 mm steps): lens held 0.54 mm outside, pulled back 5.5 mm exactly
  along the shaft, never below 0.50 mm; slid 3 mm sideways: still outside; pulled out: back on the real tip; camera
  6 mm inside the femur (stop off): flat bone colour; tip 25 mm from bone: pushed back to the 15 mm envelope; 40 mm:
  "Scope outside the joint"; debug overlay; menisci switch; the patella field follows the patella sliders.
- reg.test.cjs (IWER): all pass. Point refine after a poor dot fit (2 mm touch errors, knee 1.2 mm / 2.75° off):
  34 points (18 femur, 16 tibia), "Undo point", mean 1.5 → 0.1 mm, femur 0.1 / tibia 0.1 mm, knee back within 1 mm
  of the truth; saved, survives reload / export / import, anchor restore.
- scope.test.cjs and mr.test.cjs: all pass (camera on the tip, 30° view, light post, monitor; calibration 0.52 mm).
- Node: sdf.test, calibmath, regmath, parts.test.mjs: all pass.
- Speed: one SDF lookup 0.075 µs in Node; the stop rule needs ~100 per frame (≈ 0.01 ms). File parse 3 ms.
- Real Quest 3: NOT yet tested.

**Open problems**
- The guessed patches are not real bone: femur condyle contact zone, posterior tibia. Phase 2 (atlas) replaces them.
- Tibia: the big patch folds through the bone; deep inside the tibia (> 3 mm under the scanned surface, near the
  patch) the SDF may say "outside". Only matters if the registration is > 3 mm off.
- Menisci shell: the lens cannot pass the scanned top surface, but if it is already under it, it is not pushed out.
- SDF file 3.2 MB (gzip): fine on GitHub Pages; check the load time on the Quest.
- Smoothing makes the lens lag ~0.1 s; a fast push can show the flat inside colour for a frame or two.

## Session 5a update 5 — 13 parts from BOTH label files: v5.5 (28 Nov 2026)
- Labels: inside scan v4 (Fibula 908 triangles) + first knee.glb labels (femur, tibia, fibula, patella, patellar tendon,
  MCL, LCL, fat pad, some meniscus/ACL/PCL).
- Fit targets = the user's knee.glb femur and tibia + fibula: femur median 0.73 mm, tibia+fibula 0.54 mm
  (90th percentile 5.2 mm, was 13 mm). Size +3.4 %. Knee moved 17.4° between the scans (bones placed separately).
- Patella fitted onto the knee.glb Patella label: 1.29 mm, 78 % within 2 mm (back 6.6 mm from the femur).
- Outside structures fitted onto their knee.glb labels: patellar tendon 1.54 mm, MCL 0.12 mm, LCL 0.26 mm.
- Parts labelled only on knee.glb come straight from it with knee.glb's photo: fat pad (495 triangles).
  Parts manifest says which scan's photo each part uses; the app shares one photo texture per scan.
- 13 parts: femur, tibia, fibula, patella, medial/lateral meniscus, ACL, PCL, patellar tendon, MCL, LCL, capsule, fat pad.
- Tests: parts.test.cjs with the 13 parts: all pass (Photo view; scope tip 1.41 mm outside the bone).

## Session 5a update 4 — fibula, both scans labelled, Photo view, scope stops at surfaces: v5.4 (28 Nov 2026)
- **Fibula** label (id 15, letter "f"): its own part, moves with the tibia.
- **Label tool, two scans:** `label.html` = inside scan (knee_open.glb) → `knee_open_labels.json`;
  `label.html?scan=knee` (button "Switch to outside scan") = knee.glb, patella in place → `knee_labels.json`.
  Labels on knee.glb are used by the build as anatomical targets: Femur/Tibia (+Fibula) = fit targets; Patella = the
  patella part is fitted straight onto it; Patellar tendon = the inside-scan tendon is fitted onto it
  (rigid fit, then a smooth local nudge; keeps what lies within 8 mm of the label).
- **Brush** now paints only the touched surface and what is joined to it within the brush size (before: everything
  inside the brush sphere, e.g. the bone under a thin rubber sheet, or the far side of a thin part).
- **Scope tip stops at surfaces:** it follows the real tip but never passes through any part the scope shows; it stops
  1.5 mm before the surface and slides along it. Monitor shows "TOUCHING" and the right controller buzzes.
  The rod drawn in the room still follows the real rod. Each part has a BVH for this.
- **Photo view** (Parts tab "Scope view: colours / PHOTO"): the parts with the inside scan's own photo (one shared
  texture in memory). Replaces the old "plain bone" (knee.glb outside surface, which showed the inside of the shell).
- Bug fixed in tools/parts: building a BVH re-ordered knee.glb's triangle list in place, which would have scrambled
  labels made on knee.glb (automatic path was not affected).
- Tests: label.test 17/17 (incl. outside scan, separate storage); parts.test.cjs (real 11 parts): Photo view,
  real tip pushed 10 mm into bone → scope tip 1.40 mm off the surface, outside; slides 1.45 mm off; pulled back 0.00 mm.
  Build with test knee.glb labels: patella onto label 0.61 mm, tendon 2.37 mm, femur/tibia 0.69/0.66 mm.
- The current models/parts use the user's labels v3 (no Fibula label yet, no knee.glb labels yet).

## Session 5a update 3 — 11 parts from the user's 3rd labels: v5.3 (28 Nov 2026)
- Labels v3: fibula left as "Bone?" (not shown, not used for the fit; outside the joint anyway). Fat pad not labelled.
- Fit uses only the bone-coloured (pale) triangles inside the Femur/Tibia labels (rubber on a labelled bone made the
  fit worse: 1.24 / 1.36 mm). Now femur median 0.69 mm, tibia 0.62 mm; size +3.7 %; knee moved 17.0° between scans.
- Patella placed automatically: RMS 0.87 mm, 87 % within 2 mm.
- Stray bits: left out only if small (< 20 % of the main piece AND < 15 mm across) AND > 5 mm away. A 35 mm medial
  meniscus strip 11.5 mm from the main piece is kept. Dropped: LCL 98 triangles (14 specks), ACL 1, tendon 1.
- Soft parts follow the bones by distance measured ALONG the part (from where it touches each bone), weight 1/d².
- Patellar tendon: the loose part of the band (> 8 mm from knee.glb's surface after placing) is left out:
  2406 of 4410 triangles; the patella-to-tibia part stays.
- Parts: femur, tibia, patella, medial/lateral meniscus, ACL, PCL, patellar tendon, MCL, LCL, capsule (11).
- Tests: parts.test.cjs with the 11 real parts, parts.test.mjs: all pass.

## Session 5a update 2 — five more labels: v5.2 (28 Nov 2026)
- New labels in label.html: Patellar tendon, MCL, LCL, Capsule, Fat pad (15 labels; buttons: real parts first,
  "Bone?"/"Rubber?" last). Labels file: ids 10–14 are letters a–e; older digits-only files still import.
- build.mjs makes up to 12 parts. Soft parts follow the bones they join (each point weighted by 1 / distance to
  each bone): MCL, LCL, ACL, PCL = femur + tibia; patellar tendon = patella (put back) + tibia;
  capsule and fat pad = femur + tibia + patella. MCL/LCL also help the patella search.
- Panel "Parts" tab: 12 on/off buttons (4 per row, short names).
- Tested: label.test 14/14 (incl. new label export/import, old file import), parts.test.cjs with a 12-part test
  build, parts.test.mjs. The current models/parts are unchanged (user's labels have no new labels yet).

## Session 5a update — user's labels used: v5.1 (28 Nov 2026)
- Labels from label.html (`models/knee_open_labels.json`): femur 9962, tibia 4198, patella 1103, medial meniscus 1222,
  lateral meniscus 1151, ACL 422, PCL 209 triangles. Still unnamed (treated as Ignore): Rubber? 10822, Bone? 1311.
- Build now drops small stray bits of a part (< 20 % of its main piece): ACL 78 triangles (a 12 mm patch away from
  the notch), lateral meniscus 4.
- Femur: median 0.85 mm (RMS 0.86), tibia: median 0.93 mm (RMS 1.11). Size corrected +3.7 %.
  Knee moved 16.6° (14.7 mm) between the two scans → femur and tibia placed separately (confirmed again).
- Patella: placed automatically. New search: patella-sized windows of knee.glb's "missing" surface within 35 mm of
  the femur (its gap joined a bigger missing area before). RMS 1.15 mm, 80 % within 2 mm, back of the patella
  4.8 mm from the femur (not flipped). Three best windows agree (1.15–1.29 mm).
- Tests: parts.test.cjs 12/12 with the real 7 parts (sliders move 10.00 mm, turn 20°, saved); scope.test passes.

## Session 5a — inside parts from the second scan: BUILT (v5.0, 28 Nov 2026)
Second scan `models/knee_open.glb` (same knee, patella pushed aside, orange rubber menisci/ACL/PCL; 31,260 triangles).
**Built**
- `label.html` (phone): one label per triangle — Femur, Tibia, Patella, Medial/Lateral meniscus, ACL, PCL, Ignore.
  Automatic first guess from the photo colour (orange = "Rubber?", pale = bone; the two biggest bone pieces = Femur,
  Tibia). Brush (1–20 mm), Fill (one tap names a connected area), Undo, photo/label mix, saved in the browser,
  Export / Import `knee_open_labels.json`.
- `tools/parts/build.mjs` (Node, dev only): split by labels; femur and tibia EACH matched to their own piece of
  knee.glb (24 starting turns + trimmed ICP) with ONE shared size factor; menisci move with the tibia;
  ACL/PCL (and auto "rubber") bend between femur and tibia; patella put back where knee.glb shows its front
  (multi-start ICP; fails → sliders). Writes `models/parts/*.glb` in knee.glb's frame + `manifest.json`.
- App: the scope shows the parts instead of the plain bone (simple colours). Panel tab "Parts": show/hide each part,
  "Scope shows: parts / plain bone", "Parts in room" (overlay to check the fit), patella sliders (move ±30 mm,
  turn ±45°, room axes, saved). Page box "Inside parts" with the fit numbers and "Show parts on the knee".

**Results on the real scans (AUTOMATIC labels, until the user's labels arrive)**
- Femur: median 0.69 mm (RMS 0.77 mm of the best 70 %), tibia: median 0.54 mm (RMS 0.63 mm).
  Best start clearly better than the next (femur 1.52 vs 3.22 mm, tibia 1.60 vs 3.95 mm).
- Second scan was 3.0 % too small → corrected (size factor 1.0305).
- IMPORTANT: in the second scan the tibia sat 17.3° (14.9 mm) differently to the femur than in knee.glb, although
  the knee was meant to be fixed. So femur and tibia were placed separately (each follows knee.glb).
- Patella: not done yet (needs the user's Patella label).

**Tested (container only)**
- parts.test.mjs (synthetic, knee.glb moved by known amounts): size 1.0294 found (true 1.0300), femur 0.08 mm,
  tibia 0.11 mm, pushed-aside patch put back 0.11 mm, split keeps every triangle once. All pass.
- label.test (phone size): 11/11 — auto guess, brush, undo, fill, export, reload, auto again, import.
- parts.test.cjs (IWER): 12/12 — parts load, scope sees parts not plain bone, hide → dark, plain-bone switch,
  monitor line, trigger quiet on Parts tab, patella sliders move 10.00 mm / turn 20° about its centre, saved.
- mr / reg / scope tests still pass.

**Open problems**
- Labels are automatic: rubber is one piece; femur/tibia guessed. Needs the user's labels, then re-run the build.
- Knee moved 17° between the two scans: check the knee on the board is still where knee.glb (registration) has it.
- Ligaments are bent by a simple blend between the two bone fits; check they look right in the scope.
- Shading shows facets at texture seams (5b will improve the look).

## Session 4 — arthroscope view on a virtual OR monitor: DONE (v4.0, 27 Nov 2026), tested on the real Quest 3
**Built** (new js/scope.js, panel tab "Scope")
- Camera on the calibrated rod tip, 30° lens (button: 30° / 70° / 0°). Right thumbstick X turns the light post
  (120°/s, clock-hour readout, saved). Image "up" stays with the controller, like the camera head.
- Lens looks AWAY from the light post by default; panel button flips it (scopes differ — check yours).
- Scope sees only its own copy of the scan, lit only by a spot light from the tip (room lights do not reach it).
- Fisheye picture (FOV 100°, slider 60–120°), round black mask, vignetting, notch at the light post side.
  Sliders: field of view, light (20–300 %), monitor width (300–1200 mm).
- OR monitor (600 mm wide): appears 1 m in front of you; move it with the left laser + hold LEFT grip; "Monitor here".
  Saved next to the registered knee (comes back with it), else in the room. Corner text: lens, post, FOV,
  tip → bone mm; warnings (rod not calibrated, knee not registered, rod not tracked).
- Right trigger / A do nothing on the Scope tab (no accidental calibration).

**Tested (container only)**
- scope.test (IWER Quest 3 emulator): 20/20 pass — camera on the tip (0.000 mm), view 30.00° off the rod axis,
  stick right turns the post clockwise and the view turns the same angle, away/toward switch flips the view,
  lit bone vs black empty space, light slider works, monitor grab moves it and saves it, back at the same place
  (0.00 mm) after exit + re-enter, settings survive reload + Export JSON.
- Session 2 + 3 tests still pass (they switch the scope off: the software emulator runs ~10 fps with it on).
- Real Quest 3: tested by the user, works (28 Nov 2026).

**Open problems**
- The scan is the outside of the dry Sawbones: the joint space inside may be poorly captured by the photo scan.
- Field of view 100° is a guess; set it to match your real scope (in water it looks narrower).
- If the tip goes into the scan (registration error), the view shows the bone from the inside.

## Session 3 — landmark picking + registration: BUILT (v3.0, 27 Nov 2026)
**Built**
- Page box "Landmarks on the scan": press 1–7, tap the pencil dot on the 3D knee; ruler scale check (dot 1 → 2 vs 50 mm).
- Headset tab "Register": touch dots with the tip + right trigger (0.5 s average, refused if it moves > 1.5 mm);
  Horn rigid fit (no scaling); error per dot, RMS, worst dot, scan size check; redo / skip / start over.
- Live "Tip to bone surface: x.x mm" readout. Surface refine (ICP, dots kept at 20 % weight), keep or discard.
- Knee look off / see-thru / solid. Fit saved + Quest persistent anchor to restore it next MR session.
- New: js/landmarks.js, js/registration.js, js/regmath.js, three-mesh-bvh 0.9.1 (CDN).

**Tested (container only)**
- regmath.test: 1 mm dot noise → pose within 0.6 mm; ICP 3 mm / 2° off → 0.12 mm; refine beats noisy dots (0.65 vs 1.21 mm).
- reg.test (IWER Quest 3 emulator): 29/29 pass — 7-dot RMS 0.5 mm, knee within 0.3 mm of truth, refine 1.7 → 0.3 mm,
  anchor restores the knee in a new MR session, reload / export / import OK. Session 2 tests still pass.
- Real Quest 3: NOT yet tested.

**Open problems**
- Anchor restore on the real Quest Browser is unproven (emulator only).
- "Hold still" limit 1.5 mm (STILL_MM in js/registration.js) may be too strict for a real hand.
- Dot RMS (fiducial error) is not the error inside the joint; measure that in step 8.
- Femur + tibia treated as one rigid piece: if they move on the board, register again.
- Tip calibration 2.04 mm RMS adds directly to registration error; recalibrate if the dot errors are high.

## Session 2 — rod calibration: DONE (v2.0)
Tip by pivot (bottle cap), direction by spin (tube), wander test, One Euro smoothing.
Real Quest 3: tip 2.04 mm RMS (target < 1.5), direction 1.47°, wander max 2.5 mm (target < 2). Accepted for now.

## Session 1 — skeleton + rod: DONE (v1.1)
Orbit viewer of knee.glb (98 × 150 × 187 mm, 40k triangles); MR passthrough; virtual rod on the right grip;
headset panel (left laser); debug box; settings in localStorage + Export/Import JSON. Works on the real Quest 3.

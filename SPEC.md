Finished phases: docs/SPEC-DONE.md (archive).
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

## DISEASE PLAN — pathology cases + the probe as a shaver, one phase per session
Asked by the user (4 Dec 2026): a disease module with meniscal tears and ACL pathology; move tears with the hook probe; the
probe should also work as a shaver. Cases are chosen on a new headset tab "Disease" (settings.disease.caseId). Hard surfaces
stay where the real Sawbones is (KEY RULE); a torn piece that moves is virtual only (the silicone menisci have no tear).
Phases 1–2 BUILT (v26.0 meniscal tears, v27.0 ACL): docs/SPEC-DONE.md.
### Disease Phase 3 — the probe as a shaver
Probe hand switches probe <-> shaver (button + a controller shortcut), shaver model (4.5 mm, window, 30 mm in view), trigger =
run, window direction from the hand roll. Removes meniscus (torn pieces first) through a removal field + local remesh; the stop
rule follows; sound + debris in the saline; a stable rim is kept or not (scored later).
### Disease Phase 4 — shaver on soft tissue + ACL stumps
Synovium, fat pad, ACL stump debridement; bleeding haze when the soft tissue is shaved; cartilage damage if the window faces it.
### Disease Phase 5 — case scoring
Hidden case (name off), diagnosis quiz on the tab, resection quality (rim kept, smooth edge, how much removed), cartilage hits,
time; results saved like the tour (settings.disease.results) + export.

## Box mode (portal box trainer)

Goal: practise triangulation and full diagnostic knee arthroscopy through a fixed cardboard box. The box holes are real portals: they act as pivots (fulcrum) and give portal friction. A virtual knee sits inside the box. Sawbones mode stays as it is.

Steps 1–4 BUILT (v19.0–v25.0: physical setup, calibration, fulcrum lock, checks, knee placement, positions, contact): docs/SPEC-DONE.md.

Tasks and scoring (step 5)
- Drills: image centering, periscoping, triangulation (touch targets with the probe tip as seen in the scope).
- 14-point diagnostic round; a point counts as seen when centred in view at close range for 1 s.
- Metrics: time, scope and probe path length, cartilage hits, missed points.

Build order: one step per session. Step 1 = Calibration + Fulcrum lock + Checks.

## Open questions
- Fiducial limit for step 8: 3 mm OK? (built with 3 mm default, changeable on the Check tab)
- Fat pad and synovium: not in the scan → REALISM PLAN Phase 3.

# Progress
Short on purpose (keep under 40 lines). Full entries for every version: docs/HISTORY.md (archive, newest first).

## Status (5 Dec 2026)
- Version: v29.0 (Calibration OLD / NEW: a new calibration method to TRY next to the old one).
- Restore point before this work: commit "restore point: old calibration" (4561126 = v28.0).
- Branch: ccr-e47382a1-dn62io (v27.0 + v28.0 + v29.0). On main / GitHub Pages: up to v26.0 (pull request #26 = v27.0).
- Calib tab: "Calibration: OLD (switch)" (default OLD). OLD code unchanged, OLD saved in its own key; NEW in
  knee-mr-calib-new-v1. NEW = 5 s algebraic pivot in dimple A (reject > 1.5 mm RMS) + rod radius, axis by sliding in the
  tube (trigger held), session check at A (green ≤ 2, amber 2–4, red > 4 mm). Compare page works in both modes
  (dimple A + 3 dots, mm each, mean per mode). Registration is shared by both modes.
- Tests (container): 24 Node tests pass; browser calnew, mr, probe, check pass. Full browser set not run this session.

## Quest tests pending (nothing from v21.0 on has been tried on the headset yet)
- v29.0 Calibration OLD / NEW + Compare. Steps: docs/HISTORY.md ## v29.0  <- DO THIS FIRST
- v28.0 Disease tab Shaver page: probe hand as a shaver. Steps: docs/HISTORY.md ## v28.0
- v27.0 Disease tab ACL page: 5 ACL cases, hook tension test. Steps: docs/HISTORY.md ## v27.0
- v26.0 Disease tab: meniscal tears moved by the hook. Steps: docs/HISTORY.md ## v26.0
- v25.0 box mode: optional LOW + TOP-AM holes. Steps: docs/HISTORY.md ## v25.0
- v21.0–v24.0 box mode (swing calibration, positions, contact, anatomy fixes). Steps: docs/HISTORY.md

## Next step
1. User: Quest test of v29.0. Compare OLD vs NEW (a few rounds each, scope and probe); send the means.
2. Only if NEW is kept: knee lock with dimples B + C on the board and the persistent anchor (then NEW may get its own
   registration). If OLD wins: switch back to OLD; nothing else to undo.
3. Then: Quest test of v21.0–v28.0; DISEASE PLAN phase 4; box mode step 5 (tasks + scoring).

# Progress
Short on purpose (keep under 40 lines). Full entries for every version: docs/HISTORY.md (archive, newest first).

## Status (4 Dec 2026)
- Version: v28.0 (DISEASE PLAN phase 3: the probe as a 4.5 mm shaver; Disease tab, Shaver page).
- Branch: ccr-e47382a1-dn62io (v27.0 + v28.0). On main / GitHub Pages: up to v26.0.
- Pull request #26 (v27.0 + docs cleanup) was open at the start of this session: merge it (or a new pull request with v28.0)
  to put v27.0 and v28.0 on GitHub Pages.
- Shaver: thumbstick FORWARD (probe hand) = probe hook <-> shaver; probe-hand trigger = run; window opposite the hook (turn it
  90° on the Shaver page). Cuts the menisci (torn pieces faster), cut wall + stop rule follow, sound + debris, rim KEPT / thin /
  CUT THROUGH. Known limit: the real silicone meniscus is not cut (hold still to go deeper).
- Tests (container): 23 Node tests pass; browser shaver, disease, acl, hook, contact, probe, boxcontact pass
  (11 passed, 0 failed). Full browser set (`bash tests/run.sh all`) not run this session: run it before a pull request.

## Quest tests pending (nothing from v21.0 on has been tried on the headset yet)
- v28.0 Disease tab Shaver page: probe hand as a shaver. Steps: docs/HISTORY.md ## v28.0
- v27.0 Disease tab ACL page: 5 ACL cases, hook tension test. Steps: docs/HISTORY.md ## v27.0
- v26.0 Disease tab: meniscal tears moved by the hook. Steps: docs/HISTORY.md ## v26.0
- v25.0 box mode: optional LOW + TOP-AM holes. Steps: docs/HISTORY.md ## v25.0
- v24.0 anatomy fixes (ACL footprint, LEVEL box knee). Steps: docs/HISTORY.md ## v24.0
- v23.0 box mode step 4: contact. Steps: docs/HISTORY.md ## v23.0
- v22.0 box mode step 3: knee positions. Steps: docs/HISTORY.md ## v22.0
- v21.0 box mode: SWING calibration. Steps: docs/HISTORY.md ## v21.0

## Next step
1. Real Quest test of v21.0–v28.0 (steps above); fix what the headset shows (shaver: cutting speed, sound, window side).
2. DISEASE PLAN phase 4 (SPEC.md "Disease Phase 4"): shaver on synovium, fat pad, ACL stumps; bleeding; cartilage damage.
3. Box mode step 5 (tasks + scoring) is still open (SPEC.md "Box mode"). Shaver rim result is ready for scoring (shaver.rims()).

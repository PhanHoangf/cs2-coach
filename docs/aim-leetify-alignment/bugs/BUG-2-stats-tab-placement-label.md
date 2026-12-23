# BUG-2: Stats tab labels the placement stat "Placement", not "Crosshair placement"

Status: Fixed-verified
Severity: Minor
Found: 2026-12-23 · Scenario: TS-214 (step 3) · Requirement: FR-18 (spec "User-facing behavior" item 2: "Crosshair placement: median degrees")
Level: browser

## Steps to reproduce
1. Start the backend on the real database and the frontend as in BUG-1.
2. Open http://localhost:4310/match/b613b969282fd665 and click **Stats**.
3. Read the first stat tile label. Then open http://localhost:4310/overview and read the first label in the Aim section.

## Expected
The first stat is labelled "Crosshair placement" with the tooltip from spec "User-facing behavior" item 2 (plan TS-214 step 3 also lists "Crosshair placement" first). The label must match everywhere the stat appears.

## Actual
- Stats tab tile label: "Placement" (rendered uppercase by CSS as "PLACEMENT"). The weapon-class table header reads "PLACEMENT °".
- Insights aim card label: "Crosshair placement".
The two screens use different names for the same stat. The developer's dev-log T-29 deviation (1) records this choice.

## Evidence
- DOM text on the Stats tab: "PLACEMENT" tile label, tooltip "Angle the player's aim moved between first seeing the enemy and the first hit. ...".
- DOM text on /overview: "Crosshair placement | 4.6° | , | 115 duels".

## Environment
Real database and data/ (user-approved live run). Demo b613b969282fd665. Browser Chrome, window 1936x1048.

## Suspected area (hint only, not a fix)
`frontend/src/app/components/aim-tab/aim-tab.component.ts` (`label: 'Placement'`).

## Triage & fix — 2026-12-23
Classification: Confirmed defect
Expected per: spec: the first stat is named "Crosshair placement"
Root cause: aim-tab.component.ts:70: the tile label was 'Placement'.
Fix: Renamed the tile label to 'Crosshair placement', matching the Insights strip.
Also fixed: none (the Insights strip already used "Crosshair placement" and the note)
Files changed: frontend/src/app/components/aim-tab/aim-tab.component.html, frontend/src/app/components/aim-tab/aim-tab.component.ts, frontend/e2e/aim.spec.ts
Regression test: "BUG-1 and BUG-2: Stats tab shows the approximate note and \"Crosshair placement\"" in frontend/e2e/aim.spec.ts (written together with the fix; not run red first). TS-207 label assertion updated.
Verification: frontend npm run build OK; npm run e2e:typecheck OK; npm run e2e 89 passed (isolated, port 4311, faked API).
Escalation: none

## Re-verification — 2026-12-23 (QA round 2)
- Playwright: `npm run e2e -- -g "BUG-1 and BUG-2"` passed (1/1). Full `npm run e2e`: 89 passed, 0 failed (port 4311).
- Chrome on the real backend (read only, 1936x1048 window): Stats tab `dt` labels are `Crosshair placement, Time to damage, Accuracy (enemy spotted), Spray accuracy, Headshot accuracy, Counter-strafing`.
- Verdict: Fixed-verified.

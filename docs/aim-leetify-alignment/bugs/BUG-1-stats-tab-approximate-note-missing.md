# BUG-1: Stats tab does not show the muted note "Approximate values from the demo."

Status: Fixed-verified
Severity: Minor
Found: 2026-12-23 · Scenario: TS-214 (step 3) · Requirement: FR-18 (spec "User-facing behavior" item 2: "The muted note stays")
Level: browser

## Steps to reproduce
1. Start the backend on the real database (`cd backend && npm run dev`) and the frontend (`cd frontend && npm start`).
2. Open http://localhost:4310/match/b613b969282fd665 (Anubis).
3. Click the **Stats** tab.
4. Read the page text (`document.body.innerText`) and look at the six stat tiles (screenshot taken at 1920 px window width).

## Expected
The muted note "Approximate values from the demo." is shown on the Stats tab, next to the six aim stat tiles (spec "User-facing behavior" item 2, plan TS-214 step 3).

## Actual
The Stats tab shows the six tiles (Placement, Time to damage, Accuracy (enemy spotted), Spray accuracy, Headshot accuracy, Counter-strafing) with sub-lines such as "match avg 4.8°" and "66 of 251 shots", but the text "Approximate values from the demo." does not appear anywhere on the page. The same note does appear on the Insights page, in the pooled aim card.

## Evidence
- Screenshot: taken in the browser session (not saved to the report folder); shows six tiles and no muted note.
- Console: no errors.
- Command output: `innerText.includes('Approximate values from the demo.')` returned `false` on the Stats tab, `true` on /overview.

## Environment
Isolated DATA_DIR not used: real database and data/ (user-approved live run, PQ-2 = a). Demo b613b969282fd665 (de_anubis). Browser Chrome, window 1936x1048 (the window could not be resized).

## Suspected area (hint only, not a fix)
`frontend/src/app/components/aim-tab/aim-tab.component.html` (the redesigned Stats tab). The note exists only in `frontend/src/app/components/aim-summary/aim-summary.component.html:88`, which the Stats tab no longer uses.

## Triage & fix — 2026-12-23
Classification: Confirmed defect
Expected per: FR-18 / spec "User-facing behavior" item 2: "The muted note stays"
Root cause: aim-tab.component.html: the redesigned Stats tab dropped the note that only aim-summary.component.html carried.
Fix: Added a muted line "Approximate values from the demo." under the six tiles.
Also fixed: none (the Insights strip already used "Crosshair placement" and the note)
Files changed: frontend/src/app/components/aim-tab/aim-tab.component.html, frontend/src/app/components/aim-tab/aim-tab.component.ts, frontend/e2e/aim.spec.ts
Regression test: "BUG-1 and BUG-2: Stats tab shows the approximate note and \"Crosshair placement\"" in frontend/e2e/aim.spec.ts (written together with the fix; not run red first). TS-207 label assertion updated.
Verification: frontend npm run build OK; npm run e2e:typecheck OK; npm run e2e 89 passed (isolated, port 4311, faked API).
Escalation: none

## Re-verification — 2026-12-23 (QA round 2)
- Playwright: `npm run e2e -- -g "BUG-1 and BUG-2"` passed (1/1). Full `npm run e2e`: 89 passed, 0 failed (port 4311).
- Chrome on the real backend (read only, 1936x1048 window): `/match/b613b969282fd665`, Stats tab. `app-aim-tab` innerText contains "Approximate values from the demo.": true.
- Verdict: Fixed-verified.

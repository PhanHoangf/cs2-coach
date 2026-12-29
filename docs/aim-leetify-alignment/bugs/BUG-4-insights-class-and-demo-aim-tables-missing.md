# BUG-4: Insights shows only the pooled aim card, not the class table or per-demo aim table

Status: Rejected
Severity: Major
Found: 2026-12-23 · Scenario: TS-214 (step 8) · Requirement: spec "User-facing behavior" item 5 ("Insights: the pooled card, the pooled class table and the per-demo table show the same six values")
Level: browser

## Steps to reproduce
1. Start the backend on the real database and the frontend.
2. Open http://localhost:4310/overview.
3. Read the Aim section (text from "Aim" through "Are you improving?").

## Expected
The Insights aim section shows the pooled card with six values, a pooled class table and a per-demo table, each with the six columns (spec item 5, plan TS-214 step 8).

## Actual
The Insights aim section shows only the pooled card: Crosshair placement, Time to damage, Accuracy (enemy spotted), Spray accuracy, Headshot accuracy and Counter-strafing with their values and "Approximate values from the demo.". There is no class table and no per-demo aim table. The developer's dev-log T-28 deviation (3) says "Insights has only the pooled app-aim-summary card (no class table or per-demo aim table)". That change was not signed off by the user, so it is filed for a decision.

## Evidence
- DOM text after "Aim" on /overview: "Aim | Crosshair placement | 4.6° | , | 115 duels | Time to damage | 516 ms | ... | Approximate values from the demo. | Are you improving? | ...".
- Console: no errors on the page.

## Environment
Real database and data/ (user-approved live run). Browser Chrome, window 1936x1048.

## Suspected area (hint only, not a fix)
`frontend/src/app/pages/insights/insights.component.html` (only `app-aim-summary` rendered in the aim section).

## Decision needed
The user should say whether the pooled card alone is accepted for Insights. If it is, the spec wording must change. If not, the class and per-demo tables must be added.

## Triage — 2026-12-23
Classification: Accepted deviation (no code change)
Expected per: the spec's class and per-demo aim tables on Insights
Decision: On 2026-12-23 the user accepted this gap. The Stats-tab redesign to stat tiles replaced those tables. The pooled Insights aim card shows all six values with match averages.
Fix: none. Status set to Rejected (accepted known deviation); the user may reopen it.
Escalation: none

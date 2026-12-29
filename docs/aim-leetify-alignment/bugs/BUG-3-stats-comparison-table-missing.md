# BUG-3: Stats tab has no player comparison table with the six aim columns

Status: Rejected
Severity: Major
Found: 2026-12-23 · Scenario: TS-214 (step 6) · Requirement: FR-18 / spec "Acceptance criteria" line "The Aim tab, class table, comparison table and Insights show the six stats" and "User-facing behavior" item 4 ("The comparison table (every player plus the "match" row) has the same six columns")
Level: browser

## Steps to reproduce
1. Start the backend on the real database and the frontend.
2. Open http://localhost:4310/match/b613b969282fd665 and click **Stats**.
3. Scroll through the whole tab. Read the section headings and table headers.

## Expected
A comparison table with one row per player (10 rows) plus a pinned "Match" row, with six aim columns (Placement, TTD ms, Accuracy %, Spray %, HS acc %, Strafed %). Clicking a column header sorts the rows, with Match kept last (plan TS-214 step 6).

## Actual
The Stats tab shows six summary tiles, an "Aim by weapon" table (Rifle and Pistol rows, six columns) and an "Economy" table. A "Duels and trades" table lists each player with a single extra column "AIM: TIME TO DAMAGE". There is no table with all six aim columns per player, and no "Match" row for the six values. The developer's dev-log T-29 deviation (2) says "No comparison table exists in the tab". That change was not signed off by the user, so it is filed for a decision.

## Evidence
- DOM headers on the Stats tab: WEAPON, PLACEMENT °, TTD MS, ACCURACY %, SPRAY %, HS ACC %, STRAFED %, BUY, ROUNDS, WON, WIN %, PLAYER, OPENING WON, OPENING LOST, DEATHS TRADED, AIM: TIME TO DAMAGE.
- Screenshot showed the same layout (Aim by weapon, Economy, Duels and trades).

## Environment
Real database and data/ (user-approved live run). Demo b613b969282fd665. Browser Chrome, window 1936x1048.

## Suspected area (hint only, not a fix)
`frontend/src/app/components/aim-tab/aim-tab.component.html` (the redesigned tab dropped the comparison table from the plan's T-28 step).

## Decision needed
The user should say whether the redesigned Stats tab (no per-player six-column table) is accepted. If it is, the spec and plan wording must be changed by the user or the parent session. If not, the table must be restored.

## Triage — 2026-12-23
Classification: Accepted deviation (no code change)
Expected per: the spec's six-column per-player comparison table with a Match row
Decision: On 2026-12-23 the user accepted this gap. The Stats-tab redesign to stat tiles replaced that table. The six tiles show all six values for the viewed player, each with a match average sub-line.
Fix: none. Status set to Rejected (accepted known deviation); the user may reopen it.
Escalation: none

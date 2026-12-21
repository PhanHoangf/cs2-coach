# BUG-3: A newly uploaded demo doesn't appear until it is parsed, so "Queued" and "Parsing…" are never shown

Status: Fixed-verified
Severity: Minor
Found: 2026-12-21 · Scenario: TS-44 (upload part) · Requirement: FR-10
Level: browser
Origin: Probably pre-existing: the parse queue and the Library refresh code are unchanged from d37ff54. The old frontend was not run.

## Steps to reproduce
1. Sign in and open the Library.
2. Drop one valid `.dem` (273 MB).
3. Watch the list after "Uploading…" disappears.

## Expected
TS-44: a row moves from Queued to Parsing… to a score.

## Actual
After the upload text disappears, the list stays as it was for about 2 seconds. Then the row appears already finished, with its score. On an empty library the page says "No demos yet." during that time.

## Evidence
- DOM changes, time in ms:
  - One file: `53606 "Drop CS2 demos here"` with no new row, then `55620 "single.dem: 8 : 13"`.
  - Four files: `11617` no rows, then `13479` all four rows with scores.
- Reproduced in 3 of 3 uploads. No row with "Queued" or "Parsing…" was ever recorded.

## Environment
Isolated DATA_DIR, `3a064b52e02dbaab.dem` (273 MB) uploaded under new names, parse time 1.6 to 1.9 s, Chrome.

## Suspected area (hint only, not a fix)
Parsing is synchronous (`DemosService.parse`), so `GET /api/demos` is not answered until parsing ends.

## Decision — 2026-12-21
The user accepted this bug for now. No fix is planned at this time, and the status stays Open.

## Verification — 2026-12-21 (side effect of T-24)
Result: **Fixed-verified**. Checked in Chrome through Playwright, with the real frontend and backend and real 273 MB demos. Page changes, time in ms:
- One file (2 of 2 runs): `1520 "Drop CS2 demos here"`, `1530 one.dem: Parsing…`, `3234 one.dem: 13 : 8`.
- Two files: `2886 three.dem: Queued, two.dem: Parsing…`, `4566 three.dem: Parsing…, two.dem: 13 : 8`, `6063` both with scores.
- During a parse, every `GET /api/demos` answered within 7 ms.

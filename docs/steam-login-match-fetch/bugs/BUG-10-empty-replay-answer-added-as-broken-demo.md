# BUG-10: An empty answer from the replay server is added as a broken demo instead of failing with a retry

Status: Open
Severity: Minor
Found: 2026-12-21 · Scenario: Exploratory (M3, gap reported in `dev-log.md`, T-16) · Requirement: FR-18
Level: api

## Steps to reproduce
1. Run a local web server that answers `GET /empty` with HTTP 200 and no body (`content-length: 0`).
2. In a throwaway `DATA_DIR` (live setup in the `plan.md` Overview), add a match to `steam.json` with `"status":"available"` and a `demoUrl` that points to `/empty`. Start the backend on port 3187.
3. `curl -s -X POST http://127.0.0.1:3187/api/valve/matches/<shareCode>/download`
4. Read `GET /api/valve/status` and `GET /api/demos`.
5. Repeat step 3.
6. Delete the demo with `DELETE /api/demos/<demoId>`, make the server send a valid replay, and repeat step 3.

## Expected
The match becomes `failed` with a message, and step 5 downloads it again. FR-18: "Other network or decompression errors set `failed` with the message", and the Retry button calls the same route.

## Actual
- Step 4: the match is `added`. Its demo is a file of 0 bytes with the status `error`, "File is too small to be a CS2 demo".
- Step 5: 409 "This match is added".
- Step 6: the match is now `skipped`, and the download answers 409 "This match is skipped", although the server has the replay again.
- Two matches with an empty answer share one demo, because the demo ID comes from the content. Deleting it sets both to `skipped`.

## Evidence
- Reproduced with two matches over HTTP, on the unmodified build
- `downloadDemo` alone: of 281 cut-off lengths of a 9,668-byte bz2 file, only length 0 is accepted. All others give "Decompression failed"

## Environment
Commit d42ed20 plus the uncommitted T-10 to T-17, `node dist/main.js`, isolated `DATA_DIR`, Node v26.11.1

## Impact
Low likelihood: it needs an empty answer with status 200, and whether Valve's servers ever send one is unknown. If it happens, the app can't download that match again. Workarounds: download the replay in CS2 and upload it by hand, or sign out and redo the Valve setup.

## Suspected area (hint only, not a fix)
`backend/src/steam/download.ts`: `unbzip2-stream` ends without an error when it gets no input.

## Decision — 2026-12-21
The user accepted this bug for now. No fix is planned at this time, and the status stays Open.

# BUG-12: After a start with a locked steam.json, a new download can be shown as "available" while it runs

Status: Open
Severity: Minor
Found: 2026-12-21 · Scenario: Exploratory (M3, locked files) · Requirement: FR-17, FR-19
Level: api

## Steps to reproduce
1. In a throwaway `DATA_DIR` (live setup in the `plan.md` Overview), add two matches to `steam.json`: M1 with `"status":"downloading"`, and M2 with `"status":"available"` and a `demoUrl` on a slow local server.
2. Lock `steam.json` for writing, for example in PowerShell: `$f=[IO.File]::Open('<path>','Open','Read','Read')`.
3. Start the backend on port 3187, then release the lock with `$f.Close()`.
4. Within one second, `POST /api/valve/matches/<M2>/download`. It answers `downloading`.
5. Read `GET /api/valve/status` for the next second, then repeat step 4 while the download runs.

## Expected
Only M1 goes back to `available`. M2 stays `downloading` until it ends, and step 5 answers 409, because a download works only for `available` or `failed` matches (FR-17).

## Actual
- M2 changes to `available`, while `download` in the same answer shows that M2 is still being downloaded.
- The second request is accepted (201, `queued`), and the replay is downloaded twice.
- The end result is right: M2 is `added`, with one demo in the library.

## Evidence
3 of 3 tries, each with 2 requests to the local replay server

## Environment
Commit d42ed20 plus the uncommitted T-10 to T-17, `node dist/main.js`, isolated `DATA_DIR`, Windows 11, Node v26.11.1

## Impact
Low: it needs a file lock at the start, an interrupted download and a click within one second after the lock ends. It costs a second download at most.

## Suspected area (hint only, not a fix)
The startup recovery in the constructor in `backend/src/steam/valve.service.ts`. Its delayed save resets every `downloading` or `queued` match, also those that were requested after the start.

## Decision — 2026-12-21
The user accepted this bug for now. No fix is planned at this time, and the status stays Open.

# BUG-5: A finished AI review or chat answer is lost without a message when its file is locked

Status: Open
Severity: Minor
Found: 2026-12-21 · Scenario: Exploratory (T-24 deviation) · Requirement: none in this feature (existing coach function)
Level: api
Origin: pre-existing by code comparison. `backend/src/coach/` is unchanged from d37ff54. The old version was not run.

Severity reason: it needs a file lock at the moment of saving. The user then has to pay for the answer again.

## Steps to reproduce
Use a throwaway `DATA_DIR` with a parsed demo and one stored review.
1. Lock `<DATA_DIR>/reports/<id>.chat.json` from PowerShell: `$f=[IO.File]::Open('<file>','Open','Read','ReadWrite')`.
2. `POST /api/demos/<id>/coach/report`, or `POST /api/demos/<id>/coach/chat` with a message.
3. Release the lock and call `GET /api/demos/<id>/coach`.

## Expected
The answer is stored, or the stream ends with an `error` event.

## Actual
The stream sends the full text and then `done`, as in a normal run. The answer is not stored: after the chat request, `GET .../coach` still returns `"chat":[]`. The only sign is an `EPERM` stack trace in the backend console. The backend keeps running.

## Evidence
- Chat: 2 of 2 runs, nothing stored.
- Report: the same `done` answer in 2 of 2 runs. The fake report text was always the same, so the stored file can't show whether the new report was lost. That it was lost follows from the code, which uses the same `writeJson` call.
- Console: `EPERM: operation not permitted, rename '...chat.json.tmp' -> '...chat.json'` at `CoachService.chat`.

## Environment
Isolated DATA_DIR, demo `3a064b52e02dbaab.dem`, Windows 11, `node dist/main.js`. The Claude API was faked by a preload script, so no paid request was made.

## Suspected area (hint only, not a fix)
`CoachService.run()` sends `done` before `report()` and `chat()` call `writeJson`, which has no retry.

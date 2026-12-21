# BUG-5: A finished AI review or chat answer is lost without a message when its file is locked

Status: Fixed-verified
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

## Triage & fix — 2026-12-21
Classification: Confirmed defect. It is pre-existing, and the user approved fixing it in this feature.
Expected per: no FR covers it. `CLAUDE.md` says `reports/<id>.chat.json` holds the coach output and that the stream ends with `done` or `error`. An answer that wasn't stored must therefore not end with `done`.
Root cause: `backend/src/coach/coach.service.ts`, `run()`: it sent `done`, which also closes the stream, before `report()` and `chat()` saved the answer. An error while saving could no longer reach the browser. `writeJson` also had no retry.
Fix: `run()` now saves the answer before it sends `done`. If saving fails, the stream ends with "The answer could not be saved. Another program may be using its file. Try again." Short locks are covered by the retry in `writeJson` (see BUG-4).
Also fixed: a failure to write `reports/<id>.md` is only logged. The app never reads that copy, and the review itself is already stored by then.
Files changed: `backend/src/coach/coach.service.ts`, `backend/src/storage.ts`, `backend/test/coach.test.ts` (new), `backend/test/helpers/lock-file.ts` (new)
Regression test: four `BUG-5:` tests in `coach.test.ts` (failed before, pass after)
Verification:
- `npm test` → pass (73/73). `npm run build` → pass.
- Live with a real lock on the `.chat.json` file and a faked Claude API: chat and report both end with `error`, and the stored review is unchanged. Without the lock both end with `done` and are stored.
- Not run in the browser. By reading `coach-tab.component.ts`: after the error, a review stays on the page, but a chat question and its answer are removed, as with any other chat error.

Escalation: `feature-analyst`, not blocking. With a lock longer than about 100 ms the user is now told, but the answer is still lost and has to be paid for again. Options: a) accept it; b) keep an unsaved chat answer on the page with the error; c) keep trying to save for several seconds before giving up. Recommendation: a, because it is rare.

## Verification — 2026-12-21
Result: **Fixed-verified**. `node dist/main.js`, port 3187, throwaway `DATA_DIR`, real Windows locks. The Claude API was faked, with a different text for every answer. No paid request was made.
- Chat and report with the `.chat.json` file locked, 2 runs each: the stream ends with `error` ("The answer could not be saved…"), and the stored review and chat are unchanged.
- Without a lock, and with a lock of about 50 ms (chat only): the stream ends with `done` and exactly that answer is stored. A new report also updates the `.md` copy.
- Control: a build of commit 0aa3722 sends `done` in the locked cases. This time the changing texts also show that the new report was lost.
- The four `BUG-5:` unit tests pass. Not checked in the browser.

# BUG-6: A demo stays "Queued" when index.json is locked for longer than the retry during its upload

Status: Fixed-verified
Severity: Minor
Found: 2026-12-21 · Scenario: Exploratory (T-24 deviation, near TS-59) · Requirement: FR-10, FR-29
Level: api
Origin: M1b code (T-24, `enqueue`). The original commit was not tested with a locked file.

Severity reason: the lock must last through all 10 retries (about 100 ms). By reading the code, a backend restart parses the demo, and deleting it and uploading it again should work too. Neither was tested.

## Steps to reproduce
Use a throwaway `DATA_DIR` with at least one demo.
1. Start the backend.
2. Lock the file from PowerShell: `$f=[IO.File]::Open('<DATA_DIR>/index.json','Open','Read','ReadWrite')`.
3. Upload a `.dem`.
4. Release the lock and call `GET /api/demos`.
5. Upload the same file again and wait.

## Expected
The demo is parsed, or the upload fails and leaves no entry. Uploading it again starts a parse.

## Actual
The upload answers 500, but the demo is in the list as `queued` and is never parsed. Uploading it again changes nothing. Other demos uploaded later are parsed normally.

## Evidence
- 2 of 2 runs: `text.dem: queued` after the lock was released, and still `queued` 1.5 s after the second upload and after a later `crash.dem` had finished.

## Environment
Isolated DATA_DIR, 4 KB text file named `text.dem`, Windows 11, `node dist/main.js`.

## Suspected area (hint only, not a fix)
`DemosService.enqueue` in `backend/src/demos/demos.service.ts` saves the index before it adds the demo to the queue, so an exception skips the queue. `add` only re-queues demos with status `error`.

## Triage & fix — 2026-12-21
Classification: Confirmed defect
Expected per: FR-10 ("Manual upload … works unchanged"), FR-29 ("the next queued demo is parsed") and the design's Parser isolation section: a demo set to `queued` is always chained to the queue.
Root cause: `backend/src/demos/demos.service.ts`, `enqueue()`: it set `queued` in memory and then called `save()`. When `save()` threw, the line that adds the demo to the queue never ran. A second upload didn't help, because `add()` only re-queues demos with status `error`.
Fix: `save()` no longer throws. The index in memory is what the app works with, so a lock only delays the save: it is logged and tried again every second until it works. The upload answers 201 and the demo is parsed.
Also fixed, same cause:
- The backend didn't start if `index.json` was locked while a demo had to be re-queued.
- A valid demo ended as `error` if the lock hit when its parse started.
- Deleting a demo answered 500 after its files were already gone.

Files changed: `backend/src/demos/demos.service.ts`, `backend/src/storage.ts`, `backend/test/demos.test.ts`, `backend/test/helpers/lock-file.ts` (new)
Regression test: three `BUG-6:` tests in `demos.test.ts` (upload, repeated upload, start; failed before, pass after). The parse-start and delete cases have no test of their own.
Verification:
- `npm test` → pass (73/73). `npm run build` → pass.
- Live with a real lock on `index.json` for over 2.5 s: `text.dem` uploads with 201 and is parsed during the lock. It ends as `error`, which is right for a text file. `index.json` contains it within 1.5 s after the lock ends. Uploading it again answers 201 and it is `error` again; the unit test shows that a second upload starts a new parse.

Not covered: if the backend stops while `index.json` is still locked, the changes since the last save are lost. A new upload is then missing from the list and has to be uploaded again.
Escalation: none

## Verification — 2026-12-21
Result: **Fixed-verified**. `node dist/main.js`, port 3187, throwaway `DATA_DIR`, real Windows locks on `index.json`.
- Repro steps, 2 of 2 runs: the upload answers 201, the text file is parsed during the lock and ends as `error` (correct for a text file). `index.json` has it within 1.5 s after the lock. A second upload starts exactly one new parse.
- A real demo uploaded during the lock ends as `ready`, and this is saved after the lock.
- Parse start (no own test), 2 of 2 runs: `index.json` was locked while a valid demo waited behind another parse. Both demos end as `ready`, in the list and on disk.
- Delete (no own test), 2 of 2 runs, plus once during a parse: 200, gone from the list, all its files deleted, gone from `index.json` after the lock. Still gone after a restart (checked after the second run).
- Start during the lock: the backend starts and parses the waiting demo.
- Control: a build of commit 0aa3722 fails all of these.
- The three `BUG-6:` unit tests pass.

Known limit, delete variant (tested once): if the backend is killed while `index.json` is still locked after a delete, the demo is back after a restart, as `error` with an `ENOENT` text, because its files are gone.

Related, but a different cause: BUG-7 (the file can't be read at start).

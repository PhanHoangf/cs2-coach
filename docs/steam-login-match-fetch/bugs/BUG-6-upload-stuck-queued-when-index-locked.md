# BUG-6: A demo stays "Queued" when index.json is locked for longer than the retry during its upload

Status: Open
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

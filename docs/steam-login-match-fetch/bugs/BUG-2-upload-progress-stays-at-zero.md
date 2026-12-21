# BUG-2: Upload progress stays at "Uploading… 0%" until the upload finishes

Status: Open
Severity: Minor
Found: 2026-12-21 · Scenario: TS-44 (upload part) · Requirement: FR-10
Level: browser
Origin: Pre-existing by code comparison: the upload code and `withFetch()` are the same in d37ff54. The old frontend was not run.

## Steps to reproduce
1. Sign in and open the Library.
2. Drop a large `.dem` (tested with 273 MB, and with four such files at once).
3. Watch the text in the drop zone.

## Expected
TS-44: "Uploading… n%", with the percentage advancing.

## Actual
The text is "Uploading… 0%" for the whole upload, then the drop zone returns to normal. The upload itself succeeds.

## Evidence
- DOM changes recorded with a MutationObserver, time in ms:
  - Four files: `979 "Uploading… 0%"`, then `11617 "Drop CS2 demos here"`. No other value in 10.6 s.
  - One file: `51551 "Uploading… 0%"`, then `53606 "Drop CS2 demos here"`.
- Reproduced in 3 of 3 uploads.
- Console: no errors.

## Environment
Isolated DATA_DIR, `3a064b52e02dbaab.dem` (273 MB) uploaded under new names, Chrome, dev server.

## Suspected area (hint only, not a fix)
`frontend/src/app/app.config.ts` (`withFetch()`) with `Api.upload()`. Angular's own source says "The FetchBackend does not support upload progress reporting".

## Decision — 2026-12-21
The user accepted this bug for now. No fix is planned at this time, and the status stays Open.

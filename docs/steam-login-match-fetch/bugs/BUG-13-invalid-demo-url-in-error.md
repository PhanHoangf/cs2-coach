# BUG-13: A malformed demo URL appears in the error of a failed download

Status: Open
Severity: Trivial
Found: 2026-12-21 · Scenario: Exploratory (M3, secrets) · Requirement: design, "Data model" (`demoUrl` is backend-only, never in the API)
Level: api

## Steps to reproduce
1. In a throwaway `DATA_DIR` (live setup in the `plan.md` Overview), add a match to `steam.json` with `"status":"available"` and `"demoUrl":"not a url SECRETURLPART"`. Start the backend on port 3187.
2. `curl -s -X POST http://127.0.0.1:3187/api/valve/matches/<shareCode>/download`
3. `curl -s http://127.0.0.1:3187/api/valve/status`

## Expected
The match is `failed` with a message that doesn't contain the demo URL.

## Actual
The match is `failed` with `"error":"Failed to parse URL from not a url SECRETURLPART"`.

## Evidence
3 of 3 runs over HTTP. Valid URLs don't appear: with HTTP 404, HTTP 500, a dropped connection and a refused connection, no response or log line contains the URL.

## Environment
Commit d42ed20 plus the uncommitted T-10 to T-17, `node dist/main.js`, isolated `DATA_DIR`, Node v26.11.1

## Impact
Very low: the URL comes only from the CS2 servers, so it would have to be malformed there. It contains no token, code or key.

## Suspected area (hint only, not a fix)
The `catch` in `downloadMatch()` in `backend/src/steam/valve.service.ts` stores the message that Node's `fetch` gives for an invalid URL.

## Decision — 2026-12-21
The user accepted this bug for now. No fix is planned at this time, and the status stays Open.

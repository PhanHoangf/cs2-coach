# BUG-8: The coach prompt route answers 500 when the player isn't in the match

Status: Open
Severity: Minor
Found: 2026-12-21 · Scenario: Exploratory (regression after merge d42ed20) · Requirement: none in the spec, the route came with commit a73b3bf
Level: api

## Steps to reproduce
1. Start the backend with a throwaway `DATA_DIR` on port 3187, signed in as an account that didn't play in the demo (live setup in the `plan.md` Overview).
2. Upload a demo and wait until it is `ready`.
3. Run `curl -i http://127.0.0.1:3187/api/demos/<id>/coach/prompt`, the form the README names.
4. Repeat with `?steamId=abc`.

## Expected
A 4xx answer that says the player isn't in this match. No document defines this case. The expectation comes from the route's other errors, which are clear 4xx answers: 404 "Demo not found", and 400 "Pick your player first" in the code. A demo without the signed-in account is a normal case, because the match page supports it with "View as".

## Actual
`500 {"statusCode":500,"message":"Internal server error"}`. The reason appears only in the backend terminal.

## Evidence
- Network: `GET /api/demos/<id>/coach/prompt` → 500, in 3 of 3 tries: no `steamId`, `steamId=abc`, and `steamId` given twice
- Terminal: `Error: Player not in this match`, three times
- For comparison: `GET /api/demos/<id>/deaths` for the same account → 200 with no deaths. The prompt route → 200 for each of the 10 players in the match

## Environment
Commit d42ed20, `node dist/main.js`, isolated `DATA_DIR`, demo `1bdc6da8df585b41.dem`

## Impact
Low today: no page calls this route, so only someone who opens it by hand sees the error.

## Suspected area (hint only, not a fix)
`buildDigest` in `backend/src/coach/digest.ts` throws a plain `Error`, and `prompt` in `backend/src/coach/coach.controller.ts` doesn't handle it.

## Decision — 2026-12-21
The user accepted this bug for now. No fix is planned at this time, and the status stays Open.

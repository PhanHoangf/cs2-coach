# BUG-9: A malformed config request gets the unmasked match-history code back in the error

Status: Open
Severity: Minor
Found: 2026-12-21 · Scenario: Exploratory (M2, malformed bodies) · Requirement: FR-23
Level: api

## Steps to reproduce
1. Start the backend with a throwaway `DATA_DIR` on port 3187 (live setup in the `plan.md` Overview). No Steam key is needed.
2. Send the code without JSON around it:
   `curl -s -X PUT -H "Content-Type: application/json" -d 'ABCD-EFGHI-JKYZ' http://127.0.0.1:3187/api/valve/config`
3. Send JSON with the quotes missing around the code:
   `curl -s -X PUT -H "Content-Type: application/json" -d '{"shareCode":"x","authCode":ABCD-EFGHI-JKYZ}' http://127.0.0.1:3187/api/valve/config`

## Expected
A 400 that doesn't repeat the code. FR-23: "No API response, log line or error message contains the refresh token, unmasked auth code or `STEAM_API_KEY`."

## Actual
Both answer 400, and the message quotes the body:
- Step 2, the whole code: `Unexpected token 'A', "ABCD-EFGHI-JKYZ" is not valid JSON`
- Step 3, the first 10 characters: `Unexpected token 'A', ..."authCode":ABCD-EFGHI"... is not valid JSON`

## Evidence
- Network: `PUT /api/valve/config` → 400, the same in every try, with curl against the unmodified build and with a script
- The backend log doesn't contain the code
- Other malformed bodies (missing closing brace, single quotes) and correctly formed JSON with a wrong code don't repeat it

## Environment
Commit d42ed20 plus the uncommitted T-10 to T-12, `node dist/main.js`, isolated `DATA_DIR`, Node v26.11.1

## Impact
Low: the code goes back only to the caller that just sent it, and only for invalid JSON. A page that sends its form as normal JSON doesn't trigger it. A stored code is never returned this way.

## Suspected area (hint only, not a fix)
The JSON body parser that NestJS sets up in `backend/src/main.ts`. Its error message, which quotes the input, becomes the 400 message. It runs before the sign-in guard and the controller.

## Decision — 2026-12-21
The user accepted this bug for now. No fix is planned at this time, and the status stays Open.

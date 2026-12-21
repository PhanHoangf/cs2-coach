# BUG-11: A check with a refused old token also removes a login that was approved during the check

Status: Open
Severity: Minor
Found: 2026-12-21 · Scenario: Exploratory (M3, gap reported in `dev-log.md`, T-15) · Requirement: FR-16
Level: api

## Steps to reproduce
Steam has to be faked for this. The test used the real build and the real `withGcSession`, with only `steam-user`, `globaloffensive`, `LoginSession` and the web calls to Steam replaced.
1. Complete the setup with token A, with at least one `pending` match.
2. `POST /api/valve/check`. The fake Steam client doesn't answer the logon yet.
3. `POST /api/valve/connect`, and approve the QR login as the signed-in account with token B. It answers `approved`, and `gc` in `steam.json` holds token B.
4. Let the fake Steam client refuse the logon of the check (`error` event with the result `Revoked`).
5. Read `GET /api/valve/status`.

## Expected
Token B stays stored and `setup.account` stays true, because Steam refused token A. FR-16 is about "an expired or revoked refresh token", and B is neither.

## Actual
`gc` is null, `setup.account` is false and `lastError` is "Reconnect your Steam account". The user has to scan a QR code again right after a successful login.

## Evidence
- 3 of 3 tries over HTTP
- For comparison: if the check ends with another error, such as `NoConnection`, token B stays stored

## Environment
Commit d42ed20 plus the uncommitted T-10 to T-17, isolated `DATA_DIR`, Node v26.11.1

## Impact
Low: the approval has to arrive while the check is still logging on, which takes 30 seconds at most. Scanning once more fixes it.

## Suspected area (hint only, not a fix)
The error handler of `startCheck()` in `backend/src/steam/valve.service.ts` clears `gc` without checking which token the check used.

## Decision — 2026-12-21
The user accepted this bug for now. No fix is planned at this time, and the status stays Open.

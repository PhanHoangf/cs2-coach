# BUG-4: Sign-out or sign-in can end half done when Windows briefly locks steam.json or settings.json

Status: Open
Severity: Minor
Found: 2026-12-21 · Scenario: Exploratory (T-24 deviation, near TS-37 and TS-65) · Requirement: FR-2, FR-7, FR-27
Level: api
Origin: feature code (`SteamStore` is new in M1). The missing retry was noted in `dev-log.md`, T-24.

Severity reason: it needs a file lock at the wrong moment, and repeating the action works. In M1b no Steam token or auth code is stored yet. **Reassess before T-11 and T-12:** from then on, a failed sign-out leaves real credentials on disk.

## Steps to reproduce
Use a throwaway `DATA_DIR` with a signed-in `steam.json` that also has a fake `gc`, `fetch` and `matches`.
1. Start the backend.
2. Lock the file from PowerShell: `$f=[IO.File]::Open('<DATA_DIR>/steam.json','Open','Read','ReadWrite')`.
3. `curl -X POST http://127.0.0.1:3187/api/auth/steam/logout`
4. Release the lock (`$f.Close()`), then call `GET /api/auth/status`.
5. Restart the backend and call `GET /api/auth/status` again.

For the other two cases, replace step 3 with a sign-in as another account, with `steam.json` or `settings.json` locked. This needs Steam's answers to be faked.

## Expected
- FR-7: sign-out deletes the stored credentials. If it can't, the user is told.
- FR-27: a rejected sign-in changes nothing, and an accepted one switches completely.

## Actual
| Action | Locked file | Answer | Right after | After a restart |
|---|---|---|---|---|
| Sign out | `steam.json` | 500 | signed out in memory; the file still has identity, token, auth code and matches | **signed in again** |
| Sign in as another account | `steam.json` | `/?signin=failed` | signed out | signed in as the old account |
| Sign in as another account | `settings.json` | `/?signin=failed` | signed in as the new account, but `settings.json` has the old one | same mismatch |

By reading the code: after a failed sign-out the frontend reloads the auth status, which says "signed out". The user would see the normal sign-in page and no error.

In the third case, "me" for deaths and insights comes from `settings.json`, so it is the wrong account.

## Evidence
- Each case reproduced 2 of 2 times with a forced lock.
- It also happens without a forced lock, when writes follow each other quickly:
  - 400 account switches without a pause: 4 failed, all with `/?signin=failed`. Memory, `steam.json` and `settings.json` disagreed in 3 of them.
  - 60 switches and 30 sign-outs, one every 500 ms: 0 failed.
  - 200 sign-outs without a pause: 0 failed.
  - `writeJson` alone: 50 `EPERM` in 3,000 writes without a pause, 0 in 650 writes with 20 ms or 200 ms between them.
- One account switch writes `steam.json` twice in a row.

## Environment
Isolated DATA_DIR, Node 24.16.0, Windows 11, `node dist/main.js`. Steam's network answers were faked by a preload script.

## Suspected area (hint only, not a fix)
`SteamStore.clear()` and `update()` change memory before `writeJson` runs. `writeJson` in `backend/src/storage.ts` has no retry, unlike the writes in `DemosService`.

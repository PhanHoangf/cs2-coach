# BUG-4: Sign-out or sign-in can end half done when Windows briefly locks steam.json or settings.json

Status: Fixed-verified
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

## Triage & fix — 2026-12-21
Classification: Confirmed defect
Expected per: FR-2 ("Otherwise it redirects to `/?signin=failed` and changes nothing"), FR-3 (`settings.json` is "set to the same values"), FR-7, FR-27, and design flow 1 ("Any failure redirects to `/?signin=failed` and changes nothing").
Root cause:
- `backend/src/steam/steam-store.ts`, `update()` and `clear()`: they changed memory before the file was saved, so a failed save left the two different.
- `backend/src/steam/auth.service.ts`, `handleReturn()` and `logout()`: a switch saved `steam.json` twice (empty, then the new identity) and then `settings.json`. Nothing was undone when a later save failed.
- `backend/src/storage.ts`, `writeJson()`: no retry, so even a lock of a few milliseconds counted as a failure.

Fix:
- `SteamStore` saves a changed copy first, and only then uses it in memory.
- A switch clears the old account and stores the new identity in one save.
- Sign-in and sign-out save `settings.json` first, then `steam.json`. If `steam.json` fails, `settings.json` is put back.
- The retry from `DemosService` (up to 10 tries, 10 ms apart) moved into `writeJson`, so it covers every JSON file. It blocks the server for about 100 ms at most per save, as it already did for demos.

With a longer lock, the action fails and nothing changes: memory, both files and the state after a restart still show the old account. Repeating it works.
Also fixed: signing in again with the same account had the same problem.
Files changed: `backend/src/storage.ts`, `backend/src/steam/steam-store.ts`, `backend/src/steam/auth.service.ts`, `backend/src/demos/demos.service.ts` (its own retry removed), `backend/test/steam.test.ts`, `backend/test/helpers/lock-file.ts` (new)
Regression test: five `BUG-4:` tests in `steam.test.ts` (failed before, pass after)
Verification:
- `npm test` → pass (73/73, 7 runs in a row). `npm run build` → pass.
- Live with a real Windows lock, port 3187 and a throwaway `DATA_DIR`: sign-out and switch, each with `steam.json` and `settings.json` locked → 500 or `/?signin=failed`, old account kept everywhere, also after a restart. Repeating the action after the lock → complete.
- 400 account switches without a pause → 0 failed (4 failed before, per the report).

Not covered:
- If `settings.json` gets locked in the moment between its save and its undo, or the backend is killed between the two saves, the two files can still differ. Signing in again repairs it.
- After a failed sign-out the page still shows the user as signed in, which is true, but there is no error text.

Escalation: `feature-analyst`, not blocking. Should the page show an error when sign-out fails? FR-7 doesn't say. Options: a) show "Sign-out failed, try again"; b) leave it as it is. Recommendation: a, before M2 stores real credentials.

For T-12: `clearAccount()` now takes the next identity and passes it to `store.clear(next)`. Keep that when adding `qr.cancel()` and `valve.reset()`, or a switch goes back to two saves.

## Verification — 2026-12-21
Result: **Fixed-verified**. `node dist/main.js`, port 3187, throwaway `DATA_DIR`, real Windows locks, Steam's answers faked.
- Sign out, switch account, and sign in again with the same account, each with `steam.json` and with `settings.json` locked, 2 runs each (12 runs): the action fails with 500 or `/?signin=failed`. Both files are byte-identical, and the old account is still signed in, also after a restart. Repeating the action after the lock completes it.
- A lock of about 50 ms on either file: sign-out and switch succeed.
- 400 account switches without a pause: 0 failed, 0 mismatches. 200 sign-outs without a pause: 0 failed.
- Control: a build of commit 0aa3722 (before the fix) fails the same checks, including 3 of 400 rapid switches.
- The five `BUG-4:` unit tests pass. TS-37 and TS-65 pass live and TS-65 in the unit tests.
- Not tested: a lock that starts between the save and the undo of `settings.json` (a known limit, see above).

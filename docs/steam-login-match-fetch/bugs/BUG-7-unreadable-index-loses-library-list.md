# BUG-7: The library list is lost if index.json can't be read when the backend starts

Status: Fixed-verified
Severity: Major
Found: 2026-12-21 · Scenario: Exploratory (near BUG-6) · Requirement: none in this feature (existing library function); FR-2 and FR-7 for the `steam.json` variant
Level: api
Origin: pre-existing. `readJson` is the same in the first commit (d37ff54), and a build of commit 0aa3722 behaves the same. It is not caused by the BUG-4 to BUG-6 fixes.

Severity reason: list data is lost permanently and without any message. It is not rated Blocker, because the demo and report files stay on disk, and it needs another program to block reading at the moment of the start.

This differs from BUG-6: there, other programs could still read the file and only the save failed. Here the file is opened exclusively, so reading fails too.

## Steps to reproduce
Use a throwaway `DATA_DIR` with one parsed demo, signed in.
1. Stop the backend.
2. Lock the file exclusively from PowerShell: `$f=[IO.File]::Open('<DATA_DIR>/index.json','Open','Read','None')`.
3. Start the backend, then release the lock (`$f.Close()`).
4. Call `GET /api/demos`.
5. Upload another file, restart the backend and call `GET /api/demos` again.

## Expected
The existing demos are listed once the file can be read, or the backend reports the problem and doesn't overwrite the file.

## Actual
- Step 4: the list is empty, although the lock has ended. `GET /api/demos/<id>` answers 404. Nothing is logged.
- Step 5: only the new file is listed. `index.json` was overwritten, and the earlier demo is gone from the list.
- Restarting before anything is uploaded brings the list back.
- After the loss, uploading the same demo again lists it again, with a new name and upload date.

`steam.json` has the same problem (1 run): with an exclusive lock at the start, the app shows "signed out". Signing in again with the same account then clears the stored Valve token, auth code and matches. Before M2 no such values exist, so **this part matters from T-11 and T-12 on**.

## Evidence
- 2 of 2 runs for `index.json`: `listed=0`, `GET demo=404`; after another upload and a restart only `other.dem`. The `.dem` file is still in `demos/`.
- `steam.json`: `signedIn: false`; after signing in again, `gc` and `authCode` are null and `matches` is empty.

## Environment
Isolated DATA_DIR, real 273 MB demo, Windows 11, `node dist/main.js`, port 3187. Steam's answers were faked.

## Suspected area (hint only, not a fix)
`readJson` in `backend/src/storage.ts` returns the fallback for every error, so "can't be read" looks the same as "doesn't exist". `DemosService` and `SteamStore` read their file only once, at start.

## Triage & fix — 2026-12-21
Classification: Confirmed defect. The `index.json` part is pre-existing and was fixed on request.
Expected per: spec.md line 59 ("The sign-in persists across backend restarts until the user signs out"), FR-7 (only sign-out deletes the account data, and it keeps `index.json`), FR-27 (signing in again with the same account keeps the data). The docs don't say what the backend does when a file stays unreadable. The fix uses the second option in "Expected" above: report the problem and don't overwrite the file.
Root cause: `backend/src/storage.ts`, `readJson()`: `catch { return fallback; }` treated every error like a missing file. `DemosService` and `SteamStore` read their file once, at the start, so they kept the empty default and wrote it back with the next save.
Fix: `readJson` returns the default only when the file doesn't exist. It retries a locked file like `writeJson` does, then throws an error that names the file and says whether it is locked or damaged. The error never quotes the content, because `steam.json` holds secrets.

| File | When it can't be read |
|---|---|
| `index.json`, `steam.json`, `settings.json` | The start waits 5 to 9 seconds for a lock to end. After that, or at once if the file is damaged, the backend stops with the message (exit code 1). |
| `settings.json` while running | The request fails with 500. Sign-out changes nothing. |
| `parsed/<id>.json` | Locked at the start: the demo stays `ready` and is read again when it is opened. Damaged or missing: it is parsed again from the `.dem` file, as before. |
| `reports/<id>.chat.json` | Loading answers 500. A new review or chat question ends with the message before Claude is called, and the file is kept. |

Also fixed, same cause:
- The AI coach tab offered "Generate review" as if none existed when the saved review couldn't be read, and generating replaced the review and its chat. The tab now says that the saved review could not be loaded.
- A `ready` demo whose parsed file was locked at the start was parsed again, and could end as `error`.

Files changed: `backend/src/storage.ts`, `backend/src/demos/demos.service.ts`, `backend/src/steam/steam-store.ts`, `backend/src/settings/settings.service.ts`, `backend/src/coach/coach.service.ts`, `frontend/src/app/components/coach-tab/coach-tab.component.ts`, `backend/test/storage.test.ts` (new), `backend/test/demos.test.ts`, `backend/test/coach.test.ts`, `backend/test/helpers/lock-file.ts`, `frontend/e2e/match.spec.ts`
Regression test: seven `BUG-7:` backend tests and one `BUG-7:` Playwright test (all failed before, pass after)
Verification:
- `cd backend && npm test` → pass (80/80, 3 runs in a row with the final code); `npm run build` → pass.
- `cd frontend && npm run build`, `npm run e2e:typecheck`, `npm run e2e` → pass (23/23; the BUG-2 test is still `test.fail`).
- Live, `node dist/main.js`, port 3187, throwaway `DATA_DIR`, real demo, real exclusive Windows locks, one run per case:
  - Each of the three files locked for longer than the wait: exit code 1 after about 9 s, file unchanged. After the lock, the next start has all the data.
  - Each locked for 2 s: the backend starts when the lock ends, with the demo listed and signed in.
  - Each damaged: exit code 1 at once, file unchanged, no secret in the log. Also checked for `index.json` under ts-node-dev.
  - Another upload and a restart: both demos are listed.
  - Parsed file, coach file, and `settings.json` while running: as in the table. An empty data folder still starts normally.
- Not tested live: signing in again with the same account after a `steam.json` lock. The backend no longer runs without that file, so the step can't be reached.

Known limits:
- If the parsed file is locked at the start and also comes from an older `MATCH_DATA_VERSION`, it is parsed again only at the next start.
- While one parsed file is locked, Insights fails as a whole, as before (now 500 instead of 404).

Escalation: none needed for the fix. Optional decision for the user: should the backend stop when a file stays locked or is damaged (current), or start anyway and show the problem in the app? The second needs a design by `feature-architect`. Recommendation: keep the current behavior.

## Verification — 2026-12-21
Result: **Fixed-verified**. Live with real exclusive Windows locks, port 3187, throwaway `DATA_DIR`, real demo, faked Steam and Claude. `node dist/main.js` unless "dev" (ts-node-dev) is named. The cases ran in two passes, except the empty data folder, the parsed file and the search of all logs and responses for secrets (one pass each).

| Case | Result |
|---|---|
| `index.json`, `steam.json` or `settings.json` locked longer than the wait | Stops after about 9 s with exit code 1 and a message naming the file. No file changed. The next start has the demo, the sign-in and the Valve data. `index.json` also checked in dev |
| Each locked for 2 s | Starts when the lock ends, nothing lost |
| Reproduction step 5: upload another file, then restart | Both demos are listed |
| Signing in again with the same account after a short `steam.json` lock (not tested by the fix) | Valve token, auth code and matches are kept |
| Each damaged: cut off, not JSON, or empty | Stops within 1 s with exit code 1, file unchanged |
| Each missing, and an empty data folder (dist and dev) | Starts normally |
| `settings.json` locked while running | Requests answer 500, sign-out changes nothing |
| Parsed file at the start | Locked: the demo stays `ready` and opens after the lock. Damaged or missing: parsed again |
| Secrets | Fake token, auth code and share code never appear in a log or response, also when the damaged `steam.json` starts with them |

The seven backend tests and the Playwright test named `BUG-7:` pass.

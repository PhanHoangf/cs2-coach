# Aim and mechanics stats — Test report
Verdict: BLOCKED
Date: 2026-12-22 · Commit: 2459a41 (+ uncommitted changes: yes)

## Summary
- Scenarios (TS-110..TS-143, 34 total): **32 passed**, **1 partial** (TS-130: restart step not re-run), **1 BLOCKED** (TS-140: manual walkthrough, only part runnable).
- Bugs: **0 filed**. Open bugs by severity: none.
- Automated results: backend `npm test` 321/321 pass, both builds pass, e2e typecheck pass, Playwright 75/75 pass, `git grep` for "time to damage|TTD" empty.
- Why BLOCKED: the DoD item "TS-140 walked through" is not met. Steps 2, 3 and 10 could not be run (see TS-140 below). Once those are walked through and pass, the verdict would be PASS.

## Scenario results
| TS | Level | Result | Evidence / Bug |
|---|---|---|---|
| TS-110 | unit | pass | `backend/test/aim.test.ts` (run alone: 19/19) |
| TS-111 | unit | pass | aim.test.ts |
| TS-112 | unit | pass | `backend/test/parse-aim.test.ts` (2/2) |
| TS-113 | unit | pass | parse-aim.test.ts |
| TS-114 | unit | pass | aim.test.ts |
| TS-115 | unit | pass | aim.test.ts (incl. TS-115b) |
| TS-116 | unit | pass | aim.test.ts (incl. TS-116b) |
| TS-117 | unit | pass | aim.test.ts |
| TS-118 | unit | pass | aim.test.ts |
| TS-119 | unit | pass | aim.test.ts |
| TS-120 | unit | pass | aim.test.ts |
| TS-121 | unit | pass | aim.test.ts (incl. TS-121b) |
| TS-122 | unit | pass | aim.test.ts |
| TS-123 | unit | pass | aim.test.ts |
| TS-124 | unit | pass | aim.test.ts |
| TS-125 | unit | pass | aim.test.ts |
| TS-126 | unit | pass | `backend/test/aim-api.test.ts` (2/2) |
| TS-127 | unit | pass | aim-api.test.ts |
| TS-128 | api | pass | Live `:3100`: `/aim` → 200, `status ready`, 10 players, `match` set, `viewed.overall.accuracy.shots` 289, `placement.n` 28, `firstHit` key present, no `ttd` key. `?steamId=76561199523420622` → that player's breakdown. `/api/demos/zzzz/aim` → 404. |
| TS-129 | unit | pass | `backend/test/demos.test.ts` (46/46) |
| TS-130 | api | partial | Live DB (read-only SELECT via `pg`): `parsed_matches` has 3 rows, all `version = 3`; `/api/demos` shows all 3 demos `ready`. Restart + "no re-queue" step **not re-run** (the `:3100` backend belongs to the user and was not restarted). Developer's dev-log reports it passed. |
| TS-131 | unit | pass | `backend/test/digest.test.ts` (3/3) |
| TS-132 | ui | pass | Playwright `aim.spec.ts`. Also repeated against the real app at `:4310` + `:3100` (throwaway read-only Playwright script): tabs `Overview, My deaths, Aim, AI coach`; no `/aim` before click; labels and values as spec; `title` texts match; 2 class rows (Rifle, Pistol); 11 comparison rows (10 players + Match); one `tr.me`; no TTD text. |
| TS-133 | ui | pass | Playwright (`aim.spec.ts`) |
| TS-134 | ui | pass | Playwright |
| TS-135 | ui | pass | Playwright (outsider view, `steamId=<BOB>`, no you/your in visible text) |
| TS-136 | ui | pass | Playwright |
| TS-137 | ui | pass | Playwright `insights.spec.ts`. Real app: Aim card heading, pooled values, per-match table with Open links to `/match/<id>`; Open navigates correctly. |
| TS-138 | ui | pass | Playwright `insights.spec.ts` |
| TS-139 | ui | pass | Playwright `aim.spec.ts` |
| TS-140 | manual-ui | **BLOCKED (partial)** | See the walkthrough table below. |
| TS-141 | api | pass | Live numbers: `parseMs` 3070 ms (limit 300 000). Baseline v2 1197 ms → delta 1873 ms (limit 60 000). `octet_length(data::text)` for `b613b969282fd665` = 1 088 182 bytes; (1 088 182 − 554 295) × 30/24 = 667 359 bytes (limit 2 097 152). Caveat: the v2 baseline (554 295) is a file measure from T-1, while the live value is a DB text measure. The dev-log records the same comparison. `VIS_STEP` = 2 (dev-log). |
| TS-142 | unit | pass | aim.test.ts |
| TS-143 | unit | pass | aim.test.ts |

### TS-140 walkthrough (real app, `:4310` + `:3100`, read-only)
The Claude in Chrome extension is not in this agent's tool set, so I drove the real app with a throwaway Playwright script (installed Chrome, read-only clicks, no uploads). Nothing was written to the library.

| Step | Result |
|---|---|
| 1. Library state, backend restart | Not re-run. Library state read: 3 demos `ready`, `parseMs` 3014 / 3070 / 3719; versions 3. |
| 2. Queued demo → "This demo is queued.", no Aim tab | **BLOCKED**: no queued demo in the real library. Creating one needs an upload into the real library, which I did not do. Covered by TS-139 (Playwright). |
| 3. Insights with a queued demo → "Re-analysing" line | **BLOCKED**: same reason. Covered by TS-138 (Playwright). |
| 4. Tabs Overview / My deaths / Aim / AI coach | Pass: `['Overview','My deaths','Aim','AI coach']`. |
| 5. Aim summary (5 rows), class table, comparison table with own row | Pass: dt = Crosshair placement (approximate), Time to first hit, Time to kill, Accuracy, Counter-strafing. Classes Rifle, Pistol only. Own row `LoremIpsum` highlighted. Match row present. Screenshot `ts140_aim_me.png` (layout checked, clean). |
| 6. Tooltips; no "time to damage" / "TTD" text | Pass: placement `title` contains "Approximate: based on the demo's spotted flag"; first-hit `title` contains "Not reaction time."; no TTD text on the tab or the page. |
| 7. Plausibility | Pass: placement 2.3° (n 28), first hit 94 ms (n 35), TTK 109 ms (n 24), accuracy 25 % (71/289), counter-strafe 55 % (median 68 u/s). Inside the plan's ranges. Per-player: placement 2.1–4.8°, accuracy 14–30 %, TTK 94–625 ms, strafe 46–89 %. |
| 8. Another player in the picker | **Not applicable to this demo**: the user is in all three demos in the library (`teamA`/`teamB` both contain the signed-in steamId), and no `.pbtn` picker is shown on a demo the user is in. Covered at API level (`?steamId=` check in TS-128) and by TS-135 (Playwright outsider flow). |
| 9. Insights Aim card, per-match Open link | Pass: Aim heading, per-match table (Dust2, Anubis, Inferno), `Open` href `/match/2d12d40e8645e03a` leads to that match. |
| 10. AI coach review and the chat question | **BLOCKED**: `ANTHROPIC_API_KEY` is not set in `backend/.env`. Digest line itself is covered by TS-131. |
| 11. Restart, no demo re-queued | Not re-run (would restart the user's shared backend). Dev-log reports it passed. |

## Build & unit results
| Command | Result |
|---|---|
| `cd backend && npm test` | pass: 321 tests, 0 fail (the known flaky "database: concurrent startup migrates once [TS-6]" did not show) |
| `node --test` per file: aim, parse-aim, aim-api, digest, demos | pass: 19/19, 2/2, 2/2, 3/3, 46/46 |
| `cd backend && npm run build` | pass |
| `cd frontend && npm run build` | pass (no warnings in output) |
| `cd frontend && npm run e2e:typecheck` | pass |
| `cd frontend && npm run e2e` | pass: 75 passed |
| `git grep -n -i -E "time to damage\|\bttd\b" -- backend/src frontend/src` | no output (as expected) |

## Definition of Done
| Item | Status | Note |
|---|---|---|
| Every task's "Done when" met | not verifiable (re-checked only where a test covers it) | Per dev-log. Not independently re-verified task by task. |
| TS-110..TS-139, TS-142, TS-143 pass; TS-140 and TS-141 walked through / measured | not met | TS-140 BLOCKED (partial); TS-130 restart step not re-run. TS-141 measured. |
| backend test + build; frontend build; e2e typecheck; e2e pass | met | See Build & unit results. |
| Shared types match in both `types.ts` files | met | Names present in both copies; structure not diffed. |
| `MATCH_DATA_VERSION` = 3; all `parsed_matches.version` = 3 | met | constants.ts line 1 = 3; DB rows 3/3/3. |
| FR-12 / FR-13 numbers in dev-log | met | Re-derived live (see TS-141). |
| Stored sightings: no positions or duck flags, on the grid, between opponents | met (partly re-checked) | 351 sightings for b613: keys only `end,yaw,enemy,pitch,round,start,player,weapon`; 0 off-grid (VIS_STEP 2); 0 self-pairs. Same-team check not re-run (dev-log: 0). |
| `git grep` for "time to damage" / TTD prints nothing | met | |
| Crosshair placement labelled approximate (summary, header, digest) | met | Summary dt, `Placement °` header title "Approximate", digest "Aim (approximate; …)". |
| No death-tag or `THRESHOLDS` change; digest has one aim line | met | No diff in `death-analyzer.ts`; no tag lines in digest diff; TS-131. |
| No new files under `data/`; `DemosService.remove` unchanged | met (remove); not verifiable (data/) | `demos.service.ts` not in git status, so unchanged. `data/` is gitignored, so git can't show it. |
| Loading / error / re-analysing / not-enough-data / empty states | met | TS-133..TS-139 (Playwright). |
| No good/bad colouring, no engagement list | met | Screenshot shows neutral styling and no engagement list. |
| CLAUDE.md and README.md updated | met | Both appear as modified in git status. Content not re-read. |
| Every spec acceptance criterion checked off | met | No unchecked `- [ ]` in spec.md. |
| TS-140 walkthrough done | **not met** | Steps 2, 3, 10 BLOCKED; 1 and 11 not re-run; 8 not applicable. |

## Exploratory findings
- Narrow window (800 px): page has no horizontal overflow; the Aim tab and class/comparison tables render cleanly (screenshot `ts140_aim_800.png`).
- Reload on `/match/:id` while on the Aim tab: the page returns to Overview. The tab is not stored in the URL. The other match tabs behave the same way, so this is not filed.
- Console: no errors and no failed (4xx/5xx) responses during the real-app runs on the Aim tab, the Insights page and the Open link.
- Frontend at `:4310` proxies `/api` to the real backend correctly (`/aim` answered through the proxy).
- Tooltip wording follows the accepted deviation (neutral "the player's"). Not filed.
- Library page (`/`) returns 200; its content was not walked through in this run (covered by the existing e2e suite).

## Bugs
No bugs filed in this run. No bugs open.

## Environment notes
- Backend `:3100` (pid 12208) and frontend `:4310` (pid 32496, IPv6 `[::1]` listener) were already running and belong to the user. I reused them and did not stop them. My own `npm start` for the frontend exited immediately because the port was in use, so I started nothing.
- Playwright e2e started and stopped its own server on `:4311`; nothing is left listening there.
- No browser extension tools available; the real-app walkthrough used a throwaway Playwright script (read-only).
- `psql` is not installed; DB reads used a read-only SELECT through the backend's `pg` package.
- `backend/.env` has an inline comment after `DATABASE_SCHEMA=public` (`# optional, default public`). The app runs with it, so no action taken. Noted only.
- Frontend `npm run build` writes `frontend/dist` (gitignored). The `git status` snapshot before and after the run is identical, so no changes were made in the repo.

## Run history
- 2026-12-22: BLOCKED, 0 bugs open (automated checks all pass; TS-140 partial, TS-130 restart step not re-run)

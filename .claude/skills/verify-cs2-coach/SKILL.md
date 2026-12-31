---
name: verify-cs2-coach
description: Drive the real cs2-coach web app (Angular UI, NestJS backend, PostgreSQL) in Chrome to prove a change works end to end, such as uploading a demo and reviewing the match. Use when behavior must be proven against the real backend, not the faked API of frontend/e2e.
---

# Verify cs2-coach

Starts a second, isolated copy of the app and drives it with Playwright. `frontend/e2e/` fakes every API call, so use it for UI states, and this skill when the backend, parser or database must be real.

All commands run from the repo root. `S=.claude/skills/verify-cs2-coach`.

A run has its own ports (from 3190 and 4390), a temp `DATA_DIR` with a copy of `data/maps`, a `cs2coach_verify_<runId>` schema in `TEST_DATABASE_URL`, and a seeded signed-in player named `verify-<runId>`. It never uses the user's `data/`, database, port 3100 or port 4310. Runs can go side by side.

Needs: `npm run setup` done, `TEST_DATABASE_URL` in `backend/.env`, PostgreSQL running, Google Chrome.

## Launch

```sh
node $S/scripts/verify.cjs launch --demo data/demos/<file>.dem
```

Ready when it prints JSON with `runId`, `url` and `evidence` (about a minute). The demo is parsed once to pick its first player as the signed-in account, and is not preloaded, so the upload is driven through the UI. Copy a real demo path from `ls -S data/demos` (the last one is the smallest). Repeat `--demo` to seed a player who is in all of them. Without `--demo`, the player is in no match, which suits empty states only.

`--coach` keeps the Anthropic key. Every review then costs real money, so ask the user first.

## Doctor

```sh
node $S/scripts/verify.cjs doctor <runId>
```

Read-only. Run it first when anything looks off. All lines must be `ok`. The server logs are `backend.log` and `frontend.log` in the `cs2coach-verify/<runId>/` folder of the system temp dir.

The backend does not reload. After a code change, stop and launch again.

## Drive

```sh
node $S/scripts/drive.cjs $S/journeys/upload-and-review.cjs <runId>
```

For another feature, write a journey file (put one-off journeys in your scratch folder) and take the steps from [features/README.md](features/README.md):

```js
module.exports = async ({ page, expect, run, shot, log }) => {
  await page.goto('/overview');
  await expect(page.getByRole('heading', { name: 'Player overview' })).toBeVisible();
  await shot('overview');
};
```

A journey fails on a console error or any HTTP status of 400 or more.

## Evidence

In `test-results/verify/<runId>/<journey>/` (gitignored): numbered screenshots with ARIA snapshots, `trace.zip`, `result.txt`.

- Go through the UI as a user would. Use `page.request` only to read back a result.
- Take a shot before the action and after it.
- Check side effects too: the API's answer, files under `run.dataDir`.
- Open the screenshots and look at them. A passing assertion on a broken page is not proof.
- Say which journey and demo you ran, and which features you did not drive.

## Cleanup

```sh
node $S/scripts/verify.cjs stop <runId>
```

Stops only this run's processes, drops its schema, deletes its temp dir and copies the server logs next to the evidence. Run it after failures too. A failed launch cleans up by itself.

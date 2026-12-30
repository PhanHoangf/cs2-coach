# CS2 Coach

Review your CS2 demos without starting the game:

- **My deaths**: every death tagged with why it likely happened (untraded, isolated, crossfired, flashed by enemy or by your own team, opening, early/late, moving, unused utility, lost to a cheaper buy, never saw the killer), shown with a top-down freeze frame of everyone's position.
- **Aim stats**: crosshair placement, time to damage, accuracy (enemy in sight), spray accuracy, headshot accuracy and counter-strafing, per weapon class and compared with the other players, on the match page (Aim tab) and pooled across demos in Insights.
- **Utility report**: enemies and teammates flashed, how long they were blind, flashes that led to kills, and HE and molotov damage, for every player on the match page (Utility tab) and per match and map on the Player overview page.
- **Round win report** (match page, Overview tab): how many of the match's rounds your team won by side, by buy (pistol, eco, force, full), after your plants and on retakes per site.
- **Callout report** (match page, Team play tab): your kills and deaths per place in the match, for both sides or one.
- **Team play**: how often you trade a teammate's death, how often a close one goes untraded, and your clutches, on the match page (Team play tab, with every player) and over all matches on the Player overview page.
- **Map briefing** (Today page): what to read before you queue a map you have played: rounds won there, your weaker side, the callouts where you die and kill most, and your most common mistake.
- **Heat map** (match page, Heat map tab): where you spent your time alive in the match, on the map's radar image, with filters for side and level.
- **2D breakdown** (match page, 2D breakdown tab): any round played back from above, with where everyone was and looked, the grenades that landed and the kills to jump to.
- **Utility map** (match page, Utility tab): where your grenades landed in the match, on the map's radar image, with filters for side, grenade type and level.
- **AI coach**: Claude reads the match from your point of view and writes a game-sense review that cites round numbers. You can ask follow-up questions.
- **Insights**: your death patterns across every demo you've added.

Everything runs locally. Only the text summary of a match is sent to Claude, and only when you click "Generate review".

## Database

The backend stores the library, the parsed matches, the reviews and the Steam login in PostgreSQL 14 or newer, on your own machine. It also needs Node 22.13 or newer.

1. Start a PostgreSQL server, either a local install or Docker. With Docker, bind it to `127.0.0.1` only:
   ```powershell
   docker run -d --name cs2coach-db -e POSTGRES_PASSWORD=<password> -p 127.0.0.1:5432:5432 postgres:17
   ```
2. Create two databases, one for the app and one for the tests:
   ```powershell
   createdb cs2coach
   createdb cs2coach_test
   ```
   (With Docker: `docker exec cs2coach-db createdb -U postgres cs2coach`, and the same for `cs2coach_test`.)
3. Generate the key that encrypts the stored Steam login, and copy the output:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
4. Put these in `backend/.env` (see "AI coach setup" below for the other keys):
   ```
   DATABASE_URL=postgres://postgres:<password>@127.0.0.1:5432/cs2coach
   DATABASE_SCHEMA=public             # optional, default public
   STEAM_SECRET_KEY=<the key from step 3>
   TEST_DATABASE_URL=postgres://postgres:<password>@127.0.0.1:5432/cs2coach_test
   ```

The tables are created when the backend starts. Without `DATABASE_URL` or `STEAM_SECRET_KEY` it refuses to start and names the missing setting.

**First start with old data.** If `data/` holds files from an older version (`index.json`, `parsed/`, `steam.json`, `settings.json`, `reports/*.chat.json`), the first start imports them into the database and moves them to `data/legacy-json/`. That folder holds plaintext Steam secrets, so keep it private, and delete it once you have checked that everything is in the new database.

**Lost `STEAM_SECRET_KEY`.** The stored Valve login can no longer be read. With a database tool, set `refresh_token_enc`, `auth_code_enc`, `gc_connected_at` and `gc_logon_id` to NULL in the `steam_state` table. Then reconnect the Valve account by QR and enter the authentication code again. Your library, reviews and sign-in are not affected.

**Failed parse.** Re-upload a demo whose parse failed to retry it.

Two backends on one database are not supported. Stop `npm run dev` before starting another backend on the same `DATABASE_URL`.

### Upgrading

A new version may change the database on its first start, and there is no automatic way back. **Take the dump before the new version is started.** `npm run dev` restarts the backend when files change, so stop the app before you even update the code.

The commands below are for PowerShell, run from the repo root. `DATABASE_URL` lives in `backend/.env` and is not a shell variable, so the first line reads it from there. (In Git Bash or another POSIX shell, write `url=$(node -e "...")` with the same `node` command, and use `"$url"`.) If `pg_dump` is not found, call it by its full path, for example `& "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe"`.

1. Stop the app (Ctrl+C).
2. Take the dump. It is saved in your home folder, outside the repo:
   ```powershell
   $url = node -e "process.loadEnvFile('backend/.env'); process.stdout.write(process.env.DATABASE_URL)"
   pg_dump -Fc -f "$HOME/cs2coach-before-relational.dump" "$url"
   ```
3. Update the code and start the app.

Take a new dump before every upgrade, under a new file name so that an earlier dump is kept. This also applies if you already upgraded to the first version of the relational tables.

**First start after the parsed matches moved into tables.** The upgrade drops the old parsed data, so every ready demo is parsed again, once, from its `.dem` file. The demos show as queued or parsing and become ready one at a time. Insights counts only ready demos, so it fills up gradually. A demo whose `.dem` file is no longer in `data/demos/` ends as `error` ("The demo file is missing"); upload the file again. The updates that added the utility map and the heat map parse every demo again in the same way. Your demos, reviews, chats, Valve matches and sign-in are kept.

The dump holds your Steam account data and the encrypted Steam login, so keep it private. With PostgreSQL in Docker and no local client tools:
```powershell
docker exec cs2coach-db pg_dump -U postgres -Fc -f /tmp/cs2coach-before-relational.dump cs2coach
docker cp cs2coach-db:/tmp/cs2coach-before-relational.dump "$HOME/"
```

**Restore** (to go back to the old version). Stop the app and check out the old code first. Then recreate the database **empty** and load the dump into it. This removes everything in that database, including all changes made since the dump. Use the host, user and database name from your `DATABASE_URL`:
```powershell
dropdb -h 127.0.0.1 -U postgres cs2coach
createdb -h 127.0.0.1 -U postgres cs2coach
$url = node -e "process.loadEnvFile('backend/.env'); process.stdout.write(process.env.DATABASE_URL)"
pg_restore -d "$url" "$HOME/cs2coach-before-relational.dump"
```
Do not restore over the upgraded database with `pg_restore --clean`: it drops only what is in the dump, so the tables added by the upgrade stay behind and block both the restore and the next upgrade. With Docker, `docker cp` the dump into the container and run the same three tools with `docker exec cs2coach-db ... -U postgres`.

**Disk size.** Typed rows are not compressed like the JSON used before, so expect the database to grow, up to about 2 to 4 times.

**"Could not convert the stored data: table …, row …, field …".** The upgrade found a stored value it does not understand, and stopped without changing anything, so the tables still have their old layout. Look at that row in psql (`psql "$url"`), fix or delete it, and start again. Take the dump first.

| Table in the message | Look at the value | Delete it |
|---|---|---|
| `demos` | `SELECT jsonb_pretty(meta) FROM demos WHERE id = '<row>';` | `DELETE FROM demos WHERE id = '<row>';` (also deletes its parsed data and review; upload the file again) |
| `coach_states` | `SELECT jsonb_pretty(state) FROM coach_states WHERE demo_id = '<row>';` | `DELETE FROM coach_states WHERE demo_id = '<row>';` |
| `steam_state` | `SELECT jsonb_pretty(state) FROM steam_state;` | `DELETE FROM steam_state;` (sign in and set up Valve matches again) |
| `valve_matches` (the row is a share code; the data is still in `steam_state`) | `SELECT jsonb_pretty(state #> '{matches,<row>}') FROM steam_state;` | `UPDATE steam_state SET state = state #- '{matches,<row>}';` |
| `json_import` | `SELECT counts FROM json_import;` | Do not delete it, or old JSON files may be imported again. Fix the field as below. |

`field` is the key inside that value; dots mean nesting (`chat.0.role`). To change one value instead of deleting the row, for example a demo status:
```sql
UPDATE demos SET meta = jsonb_set(meta, '{status}', '"error"') WHERE id = '<row>';
```

## Map data setup
The aim stats that depend on line of sight (all but headshot accuracy) need map geometry. Without it a map shows "–" for those five stats and the page says why.

```powershell
cd backend
npm run maps:setup
```
This downloads the geometry once (about 1 minute, 47 MB, needs the network) from awpy-data, checks its sha256 and stores it in `data/maps/`. Then restart the backend: demos parsed without geometry, or with older geometry, are re-parsed on start.

- Radar images: the same command also downloads `images.zip` (3 MB) into `data/maps/radars/`. The Deaths tab then draws each death on the real radar image, like Leetify's 2D replay, and the heat map and the utility map draw on it too. Without the images the Deaths tab draws a plain outline of the map instead, and the heat map and utility map show only their filters and figures.
- Offline: `npm run maps:setup -- --zip <geometry.zip> --manifest <manifest.json> [--images <images.zip>]` installs from files you downloaded yourself. `--manifest <manifest.json> --images <images.zip>` installs only the radar images. All files are on the awpy-data release page.
- Optional: set `CS2_DIR` in `backend/.env` to your CS2 install folder (read only). Setup then records the game version, and `npm run maps:status` can tell when a CS2 update makes the data stale.
- `npm run maps:status` prints the installed data and warns when it may be stale. `npm run maps:status -- --online` also checks for a newer awpy-data release. It only warns and never changes anything.
- Fallback if the download is not available: run awpy-data's `pipeline.py` with Source2Viewer-CLI 21.2, installed outside this repo, then `npm run maps:setup -- --dir <output folder>`.

Terms: the awpy-data scripts are MIT licensed. The meshes are derived from Valve's maps, so use them locally only. They are never committed (`data/` is gitignored).

## Run

```powershell
npm install       # first time only
npm run setup     # first time only: installs backend and frontend
npm run dev       # backend on http://localhost:3100, frontend on http://localhost:4310
```

`npm run dev` runs both servers in one terminal and reloads them when the code changes. Ctrl+C stops both. Restart it after changing `backend/.env`. To run one server on its own, use `npm run dev` in `backend/` or `npm start` in `frontend/`.

Open http://localhost:4310 and sign in through Steam (see below). Then drag in `.dem` files, or fetch your matches from Valve. Downloading demos by hand from CS2 (Watch → Your Matches → Download, saved in `...\Counter-Strike Global Offensive\game\csgo\replays`) is now optional.

The backend binds to `127.0.0.1` only, so other devices on your network can't reach it. Requests with an unexpected `Host` or `Origin` header get 403.

### Steam sign-in
The app opens on a "Sign in through Steam" card. Click it and approve on Steam. You are then "Playing as <name>" and your deaths are shown for your account in every demo you are in. If you open a demo you're not in, you can pick a player for that view only. The choice is not saved.

### Valve matches (optional)
The **Valve matches** page fetches your Premier and Competitive matches and downloads their replays. It needs three steps, shown as a checklist on the page:
1. `STEAM_API_KEY` in `backend/.env`. Create one at https://steamcommunity.com/dev/apikey, then restart the backend.
2. Your match history authentication code and your latest share code. The page has a help link that says where to find them.
3. A Steam login for the GC connection: tick the warning checkbox, click Connect, and approve the QR code in the Steam mobile app.

Warnings: this uses an unofficial route to Valve's servers, so Valve could change or block it (R-1). The stored Steam login lets this app act as your account on Valve's game servers, so keep the database and `data/legacy-json/` private (R-2). The login expires after a while, and then the page asks for a new QR code. If CS2 is running on your account, a check is refused and CS2 is not kicked: close the game and try again.

Switching to a different Steam account clears the Valve setup (steps 2 and 3).

### AI coach setup
Create `backend/.env`:
```
ANTHROPIC_API_KEY=sk-ant-...
STEAM_API_KEY=...                  # for Valve matches and player names
APP_ORIGIN=http://localhost:4310   # optional: the address the browser uses
HOST=127.0.0.1                     # optional: bind address, keep the default
DATABASE_URL=postgres://...        # required, see "Database"
STEAM_SECRET_KEY=...               # required, see "Database"
```
Then restart the backend. The coach uses `claude-haiku-5-5`, chosen to keep the cost low. Follow-up questions reuse the cached match summary.

No API key? In the AI coach tab, click **Copy prompt for Claude.ai** and paste it into a new chat at claude.ai. It contains the same instructions and match summary the app would send (`GET /api/demos/:id/coach/prompt`).

## Layout
- `backend/src/parser/parse-demo.ts` parses a `.dem` (via `@laihoe/demoparser2`) into `MatchData`, cached in the database (`parsed_matches` and its child tables, see `docs/relational-data-model/schema.md`).
- `backend/src/parser/parse-runner.ts` runs each parse in its own child process (`parse-child.ts`, one per demo). A parse that takes longer than `PARSE_TIMEOUT_MS` (5 minutes) is stopped and the demo ends as `error`.
- `backend/src/analysis/` holds the death tagging rules (`THRESHOLDS` in `death-analyzer.ts`) and the stats.
- `backend/src/coach/` builds the match summary for Claude (`digest.ts`) and handles the review and chat streaming.
- `backend/src/steam/` holds Steam sign-in, the request guard and the Valve match fetch.
- `frontend/` is the Angular app (Library, Match: Overview / My deaths / Stats / Utility / Coach, Insights, Valve matches).
- `backend/src/db/` holds the PostgreSQL connection, the tables and the one-time import of old JSON files.
- `data/` holds the uploaded demos (`demos/`), temporary files (`tmp/`), the report texts (`reports/*.md`) and `legacy-json/`. It is gitignored. Everything else is in the database.

## Tests
- `cd backend && npm test` runs all backend tests (`test/*.test.ts` and `test/<area>/*.test.ts`). Each test file imports `test/helpers/temp-data-dir` first, so `DATA_DIR` points to a temp folder and your real `data/` is never touched. They also need `TEST_DATABASE_URL` (see "Database"): each test process creates its own throwaway schema there and drops it afterwards. Tests never connect with `DATABASE_URL`, and refuse to run if both point to the same database.
- `cd frontend && npm run e2e` runs the Playwright UI tests. They fake every `/api` call in the browser, so no backend runs. `npm run e2e:typecheck` typechecks them.

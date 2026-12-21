# BUG-1: An empty or tiny .dem file crashes the backend, and it crashes again on every restart

Status: Fixed-verified
Severity: Critical
Found: 2026-12-21 · Scenario: Exploratory (error state of upload, near TS-44) · Requirement: FR-10
Level: api
Origin: **Pre-existing, not introduced by M1.** Reproduced on the original commit d37ff54. Not counted in the M1 verdict.

Severity reason: the whole app stays down after a restart, and there is no way to recover from the UI. The trigger is unusual (a file under 16 bytes, for example a failed or empty download).

## Steps to reproduce
Use a throwaway `DATA_DIR`. This makes that folder unusable until `index.json` is edited by hand.
1. Start the backend and sign in (on d37ff54 no sign-in is needed).
2. `printf 'not a demo' > broken.dem`
3. `curl -F "files=@broken.dem" http://127.0.0.1:3100/api/demos`, or drop the file on the Library page.
4. `curl http://127.0.0.1:3100/api/demos`
5. Start the backend again.

## Expected
The demo gets status `error` and the Library shows "Parse failed", as it does for other invalid files. A 4 KB garbage file gives "Parse failed / UnknownFile". FR-10: manual upload keeps working.

## Actual
- The upload answers with status `queued`, then the backend process exits with code 127.
- `index.json` keeps the demo as `parsing`. Startup re-queues interrupted parses, so every start crashes the same way (2 of 2 restarts).
- The Library shows "Backend not reachable. Is it running on port 3100?".

## Evidence
- Command output:
  ```
  thread '<unnamed>' panicked at demoparser\src\parser\src\first_pass\parser.rs:82:63:
  range end index 16 out of range for slice of length 10
  ```
- Network: `curl` exit 7 (connection refused) after the upload.
- `parseDemo` run directly in a child process:

  | Input | Result |
  |---|---|
  | 0 bytes | process exit 127 |
  | 10 bytes | process exit 127 |
  | 4 KB of text | normal error `UnknownFile` |
  | 1 MB random | normal error `MalformedMessage` |
  | real demo cut at 1 MB / 50 MB / 200 MB | no crash |

## Environment
Isolated DATA_DIR, `broken.dem` (10 bytes), Node 24.16.0, Windows 11. Browser Chrome, window 1568x744.

## Suspected area (hint only, not a fix)
Native panic inside `@laihoe/demoparser2`, reached from `parse()` in `backend/src/demos/demos.service.ts`. The `try/catch` there can't catch it. Relevant to M3, where downloaded files go through the same path.

## Triage & fix — 2026-12-21
Classification: Confirmed defect for files under 16 bytes (fixed). Design flaw for the remaining cases: the native parser runs inside the server process (escalated). The bug is pre-existing; the user decided on 2026-12-21 to fix it in this feature.

Expected per: FR-10, "Manual upload (`POST /api/demos`, `pages/library.ts` drop zone) works unchanged once signed in", and `DemosService.parse`, whose `catch` sets status `error` for any file that fails to parse.

Root cause: `parseDemo` in `backend/src/parser/parse-demo.ts` passed any buffer straight to `parseHeader`. The native parser reads a 16-byte header without checking the length (`parser.rs:82`). Its Rust panic aborts the whole process, so no JavaScript `catch` runs. The demo stays `parsing` in `index.json`, and the `DemosService` constructor re-queues it on every start.

Fix: `parseDemo` throws "File is too small to be a CS2 demo" when the buffer is under 16 bytes, before any native call. Uploads and startup re-queues both go through `parseDemo`, so one check covers both. An `index.json` already stuck this way recovers on the next start, without manual edits.

Also fixed: none. `parseDemo` is the only entry to the native parser, and `DemosService.parse` is its only caller.

Files changed: `backend/src/parser/parse-demo.ts`, `backend/test/demos.test.ts`. `MATCH_DATA_VERSION` is not bumped, because the output for files that parse is unchanged.

Regression test: "BUG-1: demos under 16 bytes end as error, on upload and on restart" (failed before with exit 3221226505, passes after).

Verification:
- `npm test` → pass (39/39). `npm run build` → pass.
- Live server, throwaway `DATA_DIR`, port 3187, synthetic identity. Old code with a stuck 10-byte demo → server exits at startup. Fixed code on the same folder → starts, demo is `error`.
- Uploads of 0, 10 and 15 bytes and of 4 KB of text → 201, status `error`, server stays up, restart is normal.
- Not checked: parsing a real demo after the fix. The only copy found is in `data/`, which was off limits for this run.

### Other malformed files
**Files of 16 bytes or more can still crash the backend, and still crash it on every restart.** Reproduced through the API with the 1,331-byte file below:
```
panicked at demoparser\src\parser\src\first_pass\parser.rs:400:26:
index out of bounds: the len is 7 but the index is 5000
```
The file has a valid `PBDEMS2` header and a class-info message with an out-of-range class id.

| Input (each crash isolated in a child process) | Result |
|---|---|
| 0, 1, 7, 8, 10, 15 bytes (zeros, text, partial header) | abort before the fix |
| 16 to 64 bytes (zeros, text, header plus zeros or 0xFF), 4 KB text, 1 MB random, header plus 64 KB random, Source 1 header | normal error |
| Header plus a single empty, random or malformed message of 18 command types, cut-off frames, oversized length | normal error |
| About 12,000 generated demos with random, often invalid contents | about 190 aborts, all at `parser.rs:400`; the rest parsed or gave a normal error |
| 5 well-formed synthetic demos: every truncation, and 3 altered values for every byte (about 15,000 inputs) | no abort |

An ordinary cut-off or slightly damaged file is therefore unlikely to trigger it, but this is not proof: the synthetic demos are small and don't reach all of the parser, and no real demo was mutated.

To recreate the file: `node -e "fs.writeFileSync('crash16plus.dem', zlib.gunzipSync(Buffer.from('<base64>', 'base64')))"` with
```
H4sIAAAAAAACCm1SbUxTVxg+t71tD9cCl0OBemFyGTgYm8IQkWWApRehIYMVq3ysFGjpVbq1vVDKV5jxjgGRKJiiJRbYRAKbJvsD8yONMpRMByYkOhE2KQkxgUGmS4yLYcumm2WwyDg/3vM+z3nOm5PnOWplxr4cTQJYW1iBPyFRr5KxuJEtrcfjuoTEKaFDSOAQkIDAIeatAm8VkoCAECeBHJNjBA5FJEC+DKNRm/UNrE2tr7OiwHXIcFa7jTObWRuSMIzmAKu3IDFTwNnMRuTHKDljA8NZKjkra7WjAIbRZOkt7P4aM1uttnH1DcjHUmpSsXqzvQIRllLTy+u5NRYkMlntuxKQ5JCZ079scAPHmVEgc9BuzmfL7ZwthfYq6DQkZVR6q9HMptCFdBoS15is9qREJF6VIXFeuvWwmUU+5RV6m/adhGQd2sbksvY6zvbx+jClvpr9b+DGV0NLaS1brk3UIVE5x9mMCCCxV6tFgpQ0yh+GkEFyn+0A8KPxmIqgfCFGYvLtO/4h9qowSgwRGaIiKBJKSORVrZ5soQKhPymRU14Y75csUPmoA0SxExhBw42GU69C4m2IbZoBtRlJyKBgPRxqrSEQFK4lRf27E5HwWPRGA6gNmIiBok2ipP5Pwb1FVMHMJ/SKQlqG8/jSAU97wOjRzNsP5+0foAfhy5pDWQ3SJ4YfAOJZIIqSKxT5z1rq2sVjIhzLBCrer7kxcfe2Xy5kjdt7FvwJ6VB2NKytYO35mqejUPwZRvFY73yMYsA9ebfF3e5sa5l0Dg26nenvlwFe3gev40uFZ5bFLo3sq0edyxex+p7wRvp0mFpSR2MKrNLWDxyLSVkhi0n5bwQnFdzqWswX5/EYQHwCCOzTqOM+SirpwIHoTrbRwyutxLXzpw2NiRE5I1n3F5K/CMy8mPX0ghDqujDqFKb5OaaSxlXx14daFpwTRxzOlrvnTDE0qZJPTTonBh1vGmmoihofue92HHG6HaYYWqqSewbdbudEzTAPQHpf3nzqtwcNN306BRnds2G6M7OFrsIfi7dqu7VbmwWZAOIEkPIdbZE68p7vjt6jfzjPh6cy07I5T2vIr5ERqZeePwg/W/bYKG8Lvrcnej+QAXGQjEAEabJW2/XWctagr2bNJisL322kGma+o+cVeBngwVLvnReX6x7mnPzyz50rHZdKJANk//d8fnGV8fnK5bnp98Yja6/8ztzYLbIlDKza1faKXQFgmFcCYV8gmtry5PGVR99MRdXeHHldVW3QT10dgKGSfWhgLPh26Vu/NclAEICxDozqwGbwCJmC9P4Jjzz7eEfG4WOZ6uG/0vdUG17cmj1+1Ve7HDf9de7ZxpC8E3Wd59pyrul2fViws6yqf/KE1DQa9KxHUvbqr5mp6hBIlDwuDNMWlrg8IUVF8te6WwWCT5vT54pdxZRLKW7iM5o885+H/lTgCnW1Csb45hu67h6tKwykgr8B2mz7xzMFAAA=
```

Escalation: `feature-architect`, with a user decision. How should the backend survive native parser aborts on files of 16 bytes or more?
- **A. Parse in a child process (recommended).** A crash only ends the child, and the demo becomes `error`. It covers upload, restart and the M3 downloads, and keeps the server responsive during parsing, which may also resolve BUG-3. Cost: a new process entry point, passing the result back (for example through the `parsed/<id>.json` file), and a changed parse queue. A worker thread is not enough: tested, and the abort still kills the main process.
- **B. Don't re-queue a demo that was `parsing` when the server stopped; mark it `error`.** Very small, and it ends the restart loop. The first crash still happens, and a demo interrupted by a normal shutdown also needs a second upload to retry. It changes the re-queue behavior documented in `CLAUDE.md`.
- **C. Accept the remaining risk.** Recovery means editing `index.json` by hand.

Recommendation: A, before M3, because downloaded files use the same path. B is a reasonable stopgap.

## Verification — 2026-12-21 (M1b, T-23 to T-25)
Result: **Fixed-verified**. The user chose option A, and the parser now runs in a child process.
- Regression tests: all three `BUG-1:` tests pass (`npm test`, 61/61).
- Live, on port 3187 with a throwaway `DATA_DIR`, under ts-node-dev and under `node dist/main.js`: files of 0 and 10 bytes, 4 KB of text and the 1,331-byte crash file end as `error`. A real demo uploaded after them ends as `ready`. The backend's process ID stays the same.
- The crash file stored as `parsing` ends as `error` after a restart. The next restart doesn't parse it again (no panic in the output).
- In the real UI, `crash.dem` and `ten.dem` uploaded together both show "Parse failed".
- Not repeated: the 12,000 generated files. The one known crash site was tested, and any other abort would also end only the child process.

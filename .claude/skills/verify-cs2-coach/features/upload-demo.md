# Upload a demo

The user adds `.dem` files, watches them parse and finds them in the match history.

## Sub-features

- `upload-pick` adds files with the file picker.
- `upload-queue` shows the queue while parsing.
- `upload-dedupe` keeps one row when the same file is added twice.
- `upload-delete` removes a match.

## How to get to it (user POV)

- Sidebar `Matches`, or `Add a match` on an empty Today or Leak map page.
- Drop files anywhere, click the drop area, or `Choose files`.

## Driving it with Playwright

Preconditions: a fresh run.

- **Pick a file.** `page.goto('/matches')`, then `page.locator('input[type=file]').setInputFiles(run.demo)`. A `Processing queue` heading appears, then a row with a link named `Open <map>, <date>`.
- **Dedupe.** Set the same file again. `GET /api/demos` still returns one demo.
- **Delete.** Click the button named `Delete <file name>`. It asks to confirm, so set `page.once('dialog', (d) => d.accept())` first. `No demos yet.` returns and `run.dataDir/demos/<id>.dem` is gone.
- **Proof.** `journeys/upload-and-review.cjs` covers the picker, the stored file and the `ready` status.

## Gotchas

- A demo is 150 to 200 MB. Parsing takes a while, so wait up to 6 minutes on the `Open` link.
- The same file twice is one demo (the id is its SHA-1).
- Drag and drop is not driven by `setInputFiles`. Do not report it as verified.

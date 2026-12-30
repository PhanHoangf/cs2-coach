# cs2-coach verification map

Read this before driving the app, then use the feature file.

## Baseline

- A run from `verify.cjs launch --demo <file.dem>`, with `doctor` all `ok`.
- A new run has no demos. Every feature except upload needs `upload-and-review.cjs` run first.
- Prefer roles and accessible names over CSS classes.

## Features

- [Upload a demo](./upload-demo.md)
- [Review a match](./review-match.md): overview, deaths, stats, utility, team play
- [Cross-match pages](./insights.md): Today, Player overview
- [AI coach](./coach.md): needs `--coach`

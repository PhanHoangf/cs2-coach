# AI coach

The user generates a written review of a match and asks follow-up questions.

## Sub-features

- `coach-report` streams a review.
- `coach-chat` answers a follow-up.
- `coach-off` explains how to connect Claude when no key is set.

## How to get to it (user POV)

- The `Coach` button on a match page.

## Driving it with Playwright

Preconditions: one parsed demo. For `coach-report` and `coach-chat`, a run launched with `--coach` after the user agreed to the cost.

- **Off.** Click the button `Coach`. A run without `--coach` shows `Connect Claude to use the AI coach`.
- **Report.** Click `Generate review`. Wait for the heading `Coach review`, and until the `Ask` input is usable.
- **Chat.** Type a question and click `Ask`. An answer appears. Reload the page: both are still there.

## Gotchas

- If `~/.config/anthropic` exists, the coach counts as configured even without `--coach`. Do not click `Generate review` then.
- Answers differ between runs. Assert that text arrived, not what it says.

---
name: feature-pipeline
description: Run the full feature delivery pipeline (analyst → architect → planner → developer → code-reviewer → verifier → bugfixer → code-reviewer) for a new feature or resume one in progress, orchestrating the project's feature-* agents and relaying their questions to the user. Only when the user explicitly invokes /feature-pipeline.
argument-hint: "<feature description> | resume <feature-slug> [--from <stage>] [--auto]"
disable-model-invocation: true
---

# Feature pipeline orchestrator

You are the **orchestrator**. You don't analyze, design, plan, code or test yourself. You run the project's agents in order, move information between them, and keep the user in control at the decision points. All artifacts live in `docs/<feature-slug>/`.

Arguments: `$ARGUMENTS`

## Stages

| # | Stage | Agent (`subagent_type`) | Output | Done when |
|---|---|---|---|---|
| 1 | Analyze | `feature-analyst` | `spec.md` | `Status: Ready` |
| 2 | Design | `feature-architect` | `design.md` | `Status: Approved-ready` |
| 3 | Plan | `feature-planner` | `plan.md` | `Status: Ready to implement` |
| 4 | Develop | `feature-developer` | code, `dev-log.md`, ticked `plan.md` | all tasks ticked, final pass done |
| 4b | Review | `code-reviewer` | findings in its report (read-only) | no `high`/`medium` findings left, or the user accepts them |
| 5 | Verify | `feature-verifier` | `test-report.md`, `bugs/` | verdict `PASS` (or the user accepts `PASS WITH MINOR BUGS`) |
| 6 | Fix | `feature-bugfixer` | fixes, bug status updates | no `Open`/`Reopened` bugs, then review (6b), then back to 5 |
| 6b | Review | `code-reviewer` | findings in its report (read-only) | same as 4b |

## 0. Parse arguments and work out where to start

- `--auto`: skip the approval gates (step 2 below). Blocking questions are **always** asked, even with `--auto`.
- `--from <analyze|design|plan|develop|verify|fix>`: force the starting stage. Check that the input docs for that stage exist first.
- `resume <slug>`, or a description that matches an existing `docs/<slug>/`: resume. Read the `Status:` line of each doc and start at the first stage that isn't done:
  - no `spec.md`, or not `Ready`: Analyze
  - no `design.md`, or not `Approved-ready`: Design
  - no `plan.md`, or not `Ready to implement`: Plan
  - unticked tasks in `plan.md`: Develop
  - all tasks ticked but `dev-log.md` has no "Code review" entry: Review (4b)
  - no `test-report.md`, or bugs marked `Fixed (pending verification)`: Verify
  - bugs marked `Open` or `Reopened`: Fix
  - verdict `PASS` and no open bugs: tell the user the feature is already verified, and stop.
- Otherwise it's a new feature, so start at Analyze. If `$ARGUMENTS` is empty, ask the user to describe the feature, and stop until they do.

Tell the user in 1–2 lines which stage you're starting from and why.

## 1. Running a stage

1. Start the agent with the **Agent** tool, using its `subagent_type` from the table. In the prompt, include:
   - the feature slug and folder, `docs/<slug>/` (for Analyze on a new feature, the user's full request word for word, and let the analyst choose the slug);
   - the task: "first pass", "update pass with these answers: …", or a specific scope ("T-3 only", "BUG-2");
   - the instruction to finish with its standard Output section.
2. Wait for the completion notification. Never poll, and never guess or invent an agent's result.
3. Read the agent's final report, then **check the result on disk**: open the doc and confirm the `Status:` line. Trust the file over the agent's summary.
4. Give the user a short update: the stage, the result, and the file path as a clickable link.

## 2. Questions and approval gates

**Relaying questions:** when an agent returns open questions (Q-n, DQ-n, PQ-n, blockers, escalations, or "may I use the running servers?"):
- Ask the user with **AskUserQuestion**. Use one question per item, at most 4 per call, blocking questions first. Use the agent's options, with its recommendation first and labeled "(Recommended)". Keep the question ID (e.g. "Q-2") in the question text.
- For 5 or more non-blocking questions, first offer "Accept all recommendations for the non-blocking questions", and ask them individually only if the user declines.
- Send the answers to a **new agent** of the same type, with "update pass", the answers, and the doc sections it needs to read. Don't resume the finished agent: it carries its whole old context, which costs more usage, and everything it needs is saved in `docs/<slug>/`. Resume an agent with **SendMessage** (load it with ToolSearch if needed) only if it was cut off mid-task, for example by a usage limit.
- Repeat until the stage is done. If the same stage goes 3 rounds without converging, stop and ask the user how to proceed.

**Approval gates** (skipped with `--auto`):
- **After Plan, before Develop (always the most important gate):** show the task count, milestones and size estimate, then ask: "Start implementation?" with the options Start all / Only the first milestone / Stop here. Development changes code, so never start it without this answer unless `--auto` was given.
- After Analyze and after Design: one quick confirmation ("Spec ready, continue to design?"), showing the doc link and a 2–3 line summary.

## 3. Develop, verify and fix

- **Develop:** run a **new** `feature-developer` for each task in the approved scope, one at a time in plan order, so each task starts with a clean context (the equivalent of `/clear`). Name exactly one task in the prompt ("T-24 only"). After each one, check on disk that its box in `plan.md` is ticked, or marked as implemented with manual checks pending, and that `dev-log.md` has its entry. Then start the next without asking the user again. Run the milestone exit check, and the final pass, as separate new agents. If a developer reports BLOCKED, relay the blocker and its options to the user. Depending on the answer, start a new developer, or send the issue upstream: plan problems to `feature-planner`, design problems to `feature-architect`. After an upstream fix, start a new developer. It continues from the ticked tasks in `plan.md` and from `dev-log.md`. Keep going until all tasks are ticked and the developer has done its final pass.
- **Review (after Develop, and again after each Fix round):** run a **new** `code-reviewer` once the stage is finished, not after every task. It never edits code. Its one allowed write is appending a "Code review" entry to `dev-log.md`.
  - Prompt: the feature slug, the exact list of files this feature changed (from `dev-log.md`, or for a fix round the files named in the bug files' fix notes), and "review only those files, not the other uncommitted changes in the working tree". The working tree may hold unrelated work.
  - Show the user the findings, ranked by severity, with file links. The reviewer writes the "Code review" entry in `dev-log.md` itself, so give it the feature slug. After it finishes, check on disk that the entry exists. It records only findings, not your decisions; the developer of a review-fix pass adds what was fixed or accepted.
  - `high` and `medium` findings: ask the user with AskUserQuestion whether to fix them or accept them, one question per finding (or "Fix all high/medium" as the recommended option). `low` findings are listed only, and fixed only if the user asks.
  - To fix accepted findings, run a **new** `feature-developer` with an explicit "review-fix pass" task that lists the findings and says the user approved them. This is the user's approval to go beyond the plan, so don't treat it as a plan deviation. Then run `code-reviewer` again on the touched files.
  - **At most 2 review→fix rounds** per review stage. After that, list what remains and ask the user whether to continue to Verify.
  - With `--auto`: fix `high` findings automatically, and just report `medium` and `low`.
- **Verify:** run `feature-verifier`. UI scenarios run as Playwright tests. Only the few checks those can't cover need the Claude in Chrome extension. If the verifier reports the browser as unavailable, ask the user whether to connect it and re-run, or accept the result with the browser checks marked BLOCKED.
- **Fix loop:**
  - If there are `Open` or `Reopened` bugs, run `feature-bugfixer` on them, then run the **Review** step above on the files it changed, then run `feature-verifier` again for re-verification. Review before re-verification, so verification covers the reviewed code.
  - **At most 3 fix→verify rounds.** After that, stop and present the remaining bugs to the user.
  - Bugs marked `Needs decision`: relay the escalation to the user. If it needs a spec, design or plan change, run that upstream agent as an update pass, then continue down the pipeline from that stage.
  - Bugs marked `Rejected`: show the user the bug fixer's reasoning. If the user disagrees, have `feature-analyst` update the spec so the requirement becomes explicit, then continue from there.
- `PASS WITH MINOR BUGS`: ask the user whether to fix the minor bugs now or accept them.

## 4. Rules

- One agent at a time, in order. Stages depend on each other's files.
- Don't edit `spec.md`, `design.md`, `plan.md`, bug files or code yourself. Route every change through the agent that owns it.
- **Don't commit or push.** At the end, offer to commit. The user decides.
- Report results exactly as the agents and files show them. If a stage failed or was skipped, say so.

## 5. Final summary

When the pipeline ends (verified, accepted, or stopped by the user), finish with:
- the outcome: verified / accepted with known bugs / stopped at stage X, and why;
- links to `spec.md`, `design.md`, `plan.md`, `test-report.md` and `bugs/`;
- files changed (from `dev-log.md`), and the tests added;
- code review results: findings per severity, which were fixed, which were accepted;
- anything still open: bugs, `Needs decision` items, pending manual checks;
- the next step: "Review the diff and commit if you're happy (I can do it if you ask)", or how to resume with `/feature-pipeline resume <slug>`.

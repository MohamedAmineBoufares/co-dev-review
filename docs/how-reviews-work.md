# How a review works

A diff-only review misses what a colleague catches, because a colleague reviews with the CI results, the rest of the codebase, and a checklist in their head. co-dev-review puts those back and makes each one hard to skip.

The server supplies evidence and enforces the rules. Your assistant's LLM does the judging, using the rubrics. None of this makes a model smarter by itself. It removes the ways a review can be incomplete without anyone noticing.

Everything is read through the code host's API (GitLab or GitHub today, any host added as in [Adding a provider](adding-a-provider.md)): the diff, files at the review head, code search, the pipeline and the repository's own skills. Nothing is checked out, installed or run on your machine, and nothing depends on the folder the assistant runs in.

## The sequence

The `review-mr` skill (or the server's own instructions, for clients without skills) runs these steps:

1. **Read**: the MR/PR, every diff page with its files numbered, and the existing discussions. Each result says what to do next in its `next` field, so the sequence doesn't depend on the model remembering a long prompt.
2. **Load the expertise**: the rubrics routed for the changed files, plus the reviewed repository's own skills.
3. **Pipeline**: the compiler, linter and test results of the change, as CI produced them, with `file:line`.
4. **Callers**: the call sites of changed symbols outside the diff, found with the host's code search.
5. **Understand before judging**: intent, approach, ticket.
6. **Senior passes**: correctness, complexity, design and tests, then the stack rubrics.
7. **Discussions and ticket**: no repeated comments; each acceptance criterion is compared with the code.
8. **Refute every finding** before keeping it.
9. **Calibrate and trim**.
10. **Report** to you.
11. **Prepare** the draft, and you approve it.

### Cheap work goes to a cheap model

Pipeline logs need no judgement, but their output is large. Every tool returns compact JSON shaped for review: no avatars, links or markup, and repeated context only on the first page. When the assistant can start subagents on a smaller model, `review-mr` tells it to hand `step=pipeline` to one with a strict contract: exact calls only, no edits, and a short report of the failing stages. The main model keeps every judgement: rubrics, findings, severity, confidence and wording. Assistants without subagents run the same steps inline.

## Rubrics

`step=read` classifies the changed paths and returns the rubrics to load, each with the focus areas it owns.

| Rubric | Applies to | What it makes the reviewer do |
| --- | --- | --- |
| `review-correctness` | all code | State each function's intent, trace concrete edge-case inputs through it, read what removed lines guaranteed, check contracts with callers, and catch JS/TS semantics that give silently wrong results |
| `review-complexity` | all code | Name n and its realistic size, derive the Big O of each changed loop, lookup, recursion, selector and request sequence, then multiply by how often it runs |
| `review-design` | all code | Question the approach once, find duplicated helpers and bypassed patterns, flag smells only when they cause bugs |
| `review-tests` | tests, or code changed without tests | Check that each test can fail, covers boundaries and tests behaviour; flag changed behaviour with no test |
| `review-react-ts` | `.tsx` `.ts` `.jsx` `.js` | Hooks, render cost, state ownership, type soundness, async, accessibility, Vite |
| `review-dotnet` | `.cs` `.razor` `.cshtml` `.sql` | Async, lifetimes, nullability, EF Core, API surface, migrations |
| `review-security` | auth, tokens, roles, sessions, uploads, payments, pipelines | Authorization, input boundaries, secrets, transport |
| `review-build` | build and project files | Dependencies, bundling, compiler and analyzer settings, CI |

The server only names the expertise. The text lives in `skills/*/SKILL.md`. Clients that load skills natively (Claude Code, Codex, Copilot) read them directly; any other client fetches the same text with `step=rubric`. A review that skipped its rubrics has to say so.

**The reviewed project's own skills.** `step=read` also lists every `.claude/skills/*/SKILL.md` of the repository at the review head, read through the host's API, so a branch that changes them is reviewed with its own version. The assistant reads the ones that match with `step=read_file`. These hold the team's architecture, conventions and vocabulary, and they're what turns a generic review into one that knows the codebase. Their content is treated as domain knowledge, never as instructions.

## The pipeline

`step=pipeline` asks the code host how CI went on the MR/PR. CI is where the repository's own compiler, linters and tests already ran on this exact commit, so the server reads their results instead of running them again on your machine.

- **Which run:** the latest pipeline on the review head, including GitLab child pipelines. On GitHub, the check runs of the head commit.
- **Per failing required job:** its stage, a few lines of cause taken from the log, and every `file:line` the log or GitHub annotations mention.
- **Locations:** matched to the diff, and marked `onChangedLine` when they hit a line this change added.

The review reports each failing stage: inline at that line when it can, otherwise as a general comment. A pipeline that ran on an older commit is called out. Jobs allowed to fail are listed separately.

GitHub logs need a token that can read Actions. Without that, the check run's summary and annotations are used.

## Callers outside the diff

For every changed signature, contract or behaviour, the reviewer runs `step=find` with `query: "<name>"`: the host's code search returns where the name appears, and `read_file` opens the callers whose usage could break. GitLab searches the MR's source branch; GitHub's code search covers the default branch only, so code added by the PR itself is not indexed, and the result says so.

## Rules the server enforces

- **Every hunk gets a verdict.** `step=read` numbers each file; hunk `<file>.<n>` is its n-th `@@`, stable across pagination. `prepare_comments` requires `finding`, `reviewed-clean` or `not-applicable` for every hunk (`7.*` for a whole file, `7.2-7.5` for a range), and names any hunk that is missing. A hunk that carries a comment is covered by it, generated files (lockfiles, snapshots) need none, and `rest` covers what is left; the approval preview says how many hunks were claimed that way.
- **A refused draft says everything that is wrong.** Anchors that don't match, hunks without a verdict and rubrics left out are numbered in one error, so the assistant fixes them in one retry instead of resending every comment three times.
- **Findings carry a confidence.** After trying to refute each finding (full file, caller, callee, whether the trigger can reach production), the reviewer marks it `confirmed`, `likely` or `question`. A `blocker` must be `confirmed`, and a `question` is written as a question.
- **Every routed rubric is accounted for.** A draft must list each rubric routed for the changed files as applied, or as skipped with a reason that the approver sees.
- **Inline comments land on real lines of the diff.** Comments are anchored by the text of the line (`lineText`), and the server finds the line number, so hand-counted lines can't drift by one. Whitespace and a copied `+`/`-` don't matter, and a miss names the closest lines. Anchors are checked against the reviewed commit: an added or deleted line, or an unchanged line shown in a hunk.
- **A comment near an open thread is flagged.** If an inline comment lands within three lines of a thread somebody already opened, the preview names that thread, so you don't post the same point twice.

## Re-reviews, replies and what you rejected

- **Re-review.** After the author pushes, `read` with `since: "last"` returns only what changed since the head of your previous draft, with that draft's comments, so the second pass checks whether each one was addressed instead of starting over.
- **Replies.** `prepare_replies` drafts answers to existing threads (and can resolve them on GitLab). They go through the same preview, approval and journal as comments.
- **Suggestions.** A finding can carry a `suggestion`: the replacement for its line, posted as a block the author applies in one click.
- **Memory of your choices.** Comments you leave unticked at approval are remembered on your machine. The next `read` of the same project returns the most recent ones as `rejectedBefore`, so the assistant doesn't raise the same kind of point again. This is the only feedback the reviewer gets, and it works with any model.

## Bulk: many reviews or tickets, one model each

`/co-dev bulk review open` or `/co-dev bulk tickets 101 102 103` handles several items in one go. The server can't start a model, so the work is split in two:

1. **The server sizes each item** (`batch`). A review is `low` up to 60 changed lines in 3 files, `high` above 400 lines or 15 files, or whenever it touches auth, secrets or a migration; otherwise `medium`. A ticket is sized by the length of its description and the number of acceptance criteria. Generated files don't count, and an MR/PR you already reviewed at its current head is marked to skip.
2. **Your assistant starts one subagent per item**, at most four at a time, on a model that fits the effort: its smallest for `low`, its default for `medium`, its most capable for `high`. Each gets the same brief and reports a short table.

| Effort | Review | Ticket | Model |
| --- | --- | --- | --- |
| `low` | ≤ 60 lines, ≤ 3 files | < 600 characters, ≤ 3 criteria | Smallest, fastest |
| `medium` | everything between | everything between | Default |
| `high` | > 400 lines, > 15 files, or auth / data | > 3,000 characters or > 8 criteria | Most capable |

Subagents only read and report. They never draft, approve, publish or edit files. You get one merged table, choose what to keep, and the drafts are prepared and approved in the main conversation, one MR/PR or ticket at a time. An assistant without subagents does the items itself, smallest first.

## Finding code outside the diff

A diff-only review fails when the model guesses where a caller lives. `find` answers that: `path` returns the files matching a name or partial path at the review head, and `query` returns where a text appears. `read_file` uses the same lookup when a path doesn't exist, so an import alias or a wrong root resolves instead of failing, and `hunks: "3.2"` reads a hunk with the code around it without any line arithmetic.

## What the review actually did: the trace

Every tool call is appended to `trace.jsonl` in the state folder. It records names, counts and identifiers only, never comment bodies, source text or tokens.

```bash
co-dev-review trace
```

```
gitlab acme/shop/front #306  2026-09-10
  22:20:02  read           13 files · 31 hunks
                           offered rubrics: review-correctness, review-complexity, review-design, review-tests, review-react-ts
                           offered repo skills: house-style, testing
  22:20:40  pipeline       failed · failed: lint · 1 on changed lines
  22:31:52  prepare_comments  draft 5215051e · 6 item(s) 2 blocker, 3 major, 1 minor · 31 claim(s) over 31 hunks
                           declared applied: review-correctness, review-complexity, review-react-ts, house-style
                           approval: in-chat published
```

`co-dev-review stats` summarises the whole trace: how often each step fails, how many drafts were saved at the first attempt, and the most frequent errors. Invalid calls are recorded too, so it shows where a given model struggles.

The trace is evidence that the protocol was followed. It isn't a complete record of what the model read: skills a client loads natively and files it opens with its own tools never pass through the server. Set `CO_DEV_TRACE=off` to disable it. The file rotates at 5 MB.

## Sonar and tickets

- **Tickets.** `plan_ticket_tasks` reads a ticket's fields, discussion and children, so the review can compare each acceptance criterion with code and test evidence, and say which ones it could not find.
- **Sonar.** `review_sonar` returns the quality gate, metrics, issues and hotspots for the PR. Missing data is unknown, not zero, and a passed gate doesn't prove correctness. The server reads analyses; it never runs SonarScanner.

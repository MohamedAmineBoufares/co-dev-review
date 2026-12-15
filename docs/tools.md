# Tool reference

The server exposes three MCP tools. The two workflow tools take flat arguments, `{ "step": "...", ...fields }`, where `step` selects a stage of the workflow, so the tool list stays small and stable. The server's MCP `instructions`, and each tool description, name the version and every step, so a client holding an older schema is easy to spot. The instructions also carry one line, built from the configuration, naming the code host and tracker of this install (`This install: Code host: GitLab; a bare number is a GitLab merge request of group/app. Tickets: Jira (issue keys such as PROJ-123). Never ask which host or tracker.`), and the tool descriptions name only those.

## Calls are forgiving

Models don't all call tools the same way, and a rejected call costs a round trip. The server accepts what they actually send:

| The model sends | The server reads it as |
| --- | --- |
| `target: "https://gitlab.example.com/group/app/-/merge_requests/12"` | `{ provider: "gitlab", project: "group/app", number: 12 }` |
| `target: 12` or `"12"` | That MR/PR on the configured host (the first one configured when there are several), in its configured project |
| `"!12"` / `"#12"` | A GitLab merge request / a GitHub pull request, when that host is configured |
| `"group/app!12"`, `"owner/repo#12"` | That MR/PR in that project |
| `{ "request": { "step": "read", … } }` (the 1.4 shape) or the arguments as a JSON string | The same call, unwrapped |
| `null` for a field it doesn't want | The field left out |
| `draftId: "5215051e"` | The draft whose id starts that way |
| `line: "42"`, `page: "2"` | Numbers |

The published schema has no `anyOf`, `oneOf`, `const` or `$ref`: Gemini-based clients and some Copilot models reject or flatten those.

When a call is still wrong, the error says how to fix it and lists every problem at once, and the failed call is recorded in the trace (`co-dev-review stats`).

Every result of a review step carries **`next`**: what to do after it, in order. The workflow lives there rather than in a long prompt.

## `review_work`

Reviews a merge/pull request on any registered code host (GitLab and GitHub today; see [Adding a provider](adding-a-provider.md)) through the host's API, and publishes only approved comments. Nothing is checked out, installed or run on your machine. To check unpushed local changes, the assistant uses its own git tools and the same rubrics.

| Step | Parameters | Returns |
| --- | --- | --- |
| `read` | `target`, `page`, `since?` | The diff page: each file with its number `n`, path, status, patch and hunk count; existing discussions without system notes; `designLinks`; `hunkCount`; `nextPage`. Page 1 adds `rubrics` (`requiredSkills`, the list to copy into `rubricsApplied`), `repoSkills` (the repository's own `.claude/skills` at the review head, read with `read_file`), `pipeline` (when the host reports it with the MR, as GitLab does), and `rejectedBefore`: comments the approver left out of earlier reviews of this project |
| `read` with `since` | `target`, `since: "last"` or a commit sha | A re-review: only what changed since the head of your previous draft of this MR/PR (or since that commit), plus `previous`, that draft's comments and whether each was posted |
| `read_file` | `target`, `path`, `paths` (≤ 20) or `hunks`, `lines?`, `context?`, `ref?` | A file at the review head, or `files` for several (one failing path is reported in its own entry). `hunks: "3.2"` reads each hunk with `context` lines around it (default 30). A path that doesn't exist is looked up by name in the file list at the head, then, when that list was cut (GitLab lists 3,000 entries), with the host's `filename:` search: a unique match is returned with `resolvedFrom`, several are listed. `lines` (`"120-220"`, `"120-"`, `"-80"`) returns a range; without it, files over 1,500 lines are cut with a continuation hint |
| `find` | `target`, `path?`, `query?` | `path`: the paths at the review head that match a file name or partial path. `query`: where an exact text appears, from the host's code search (GitHub searches the default branch only); use it to find callers outside the diff |
| `pipeline` | `target` | The MR/PR's latest pipeline (GitLab, including child pipelines) or check runs (GitHub): status, whether it ran on the review head, and for each failing required job its stage, cause (the meaningful log lines) and `file:line` locations, marked `inDiff` / `onChangedLine` |
| `rubric` | `names` (≤ 8) | Full text of packaged skills, for clients that cannot load skill files |
| `batch` | `targets?` (≤ 20) | Sizes several MRs/PRs for a bulk review; without `targets`, the open ones of the configured project. Each item has its files and changed lines (generated files excluded), risk flags, pipeline status, whether you already reviewed it at this head, an `effort` (`low`/`medium`/`high`), the model tier that fits, and the `read` arguments to start with. One `brief` for the subagents comes with the list. An item that can't be read is reported in its own entry |
| `prepare_comments` | `target`, `language` (`fr`/`en`), `items`, `coverage`, `rubricsApplied`, `rubricsSkipped?`, `approval?` | The saved draft and the approval outcome |
| `prepare_replies` | `target`, `language`, `replies` (`threadId`, `body`, `resolve?`), `approval?` | A draft of replies to existing threads, approved and published like comments. `resolve` also resolves the thread, on hosts that allow it (GitLab) |
| `request_approval` | `draftId`, `approval?` | Asks for approval of an existing draft again (in conversation mode, returns the preview to show) |
| `approve` | `draftId`, `selectedIds`, `userWords`, `publish` (default `true`) | Records the approval the user typed in the conversation and publishes it. Only for a draft whose preview was shown and is unchanged; disabled unless `REVIEW_APPROVAL` is `conversation` |
| `revise` | `draftId`, `itemId`, `text` | Rewords one item at the user's request; returns its new preview, and voids any earlier approval |
| `view_draft` | `draftId` | The draft, its stored approval and its publication journal |
| `publish` | `draftId` | Posts the approved items; refuses without a valid approval |

### Files, hunks and generated code

Each file of a diff has a number `n`. Hunk `n.k` is the k-th `@@` of that file's patch, and the numbering continues across pages. There is no separate list repeating every hunk header.

Lockfiles, snapshots, source maps, minified files and generated C# (`*.Designer.cs`, `*.g.cs`, model snapshots) come back with their size instead of their patch, and their hunks need no verdict. `read_file` shows one when it matters.

### The parameters of `prepare_comments`

- **`items`**: up to 100 findings, each with:
  - `body`: final Markdown text
  - `severity`: `blocker`, `major`, `minor` or `suggestion`
  - `confidence`: `confirmed`, `likely` or `question`; a blocker must be confirmed
  - for an inline comment: `path` plus `lineText`, the text of a line shown in the patch. The server finds its line number. Whitespace is ignored, a copied `+`/`-` marker is dropped, part of a line is enough when only one line contains it, and a miss names the three closest lines. `line` only chooses between identical lines. A path missing its root is matched to the changed file
  - an unchanged line shown in a hunk is a valid anchor too; the preview marks it `(unchanged line)`
  - `suggestion`: the replacement for the anchored line, posted as a suggestion block the author applies in one click
- **`coverage`**: `{ hunks, verdict, note? }` claims that give every hunk a verdict:
  - `hunks`: `7.2`, `7.*`, `7.2-7.5`, a comma-separated mix, or `rest` for every hunk not named elsewhere
  - `verdict`: `finding`, `reviewed-clean` or `not-applicable`
  - a hunk that carries a comment is a finding without being claimed, and generated files need no claim
  - the preview tells the approver how many hunks were claimed in bulk with `rest`
- **`rubricsApplied`** and **`rubricsSkipped`**: every rubric skill routed by `read` must be in one of them; a skip needs a reason (15+ characters). Both are shown to the approver.
- **`approval`**: `default` (the `REVIEW_APPROVAL` setting, `conversation` unless changed), `conversation`, `in-chat`, `browser`, `terminal` or `auto`.

A draft with several problems is refused once, with all of them numbered, so one retry fixes it.

Before the draft is saved, each inline comment is compared with the open threads of the review: one within three lines of an open thread is flagged `nearExisting`, and the preview shows whose thread it is.

The result confirms the draft by id, severity, confidence and anchor without repeating the bodies you sent; `view_draft` shows everything.

`approval.status` in the result is one of:

| Status | Meaning |
| --- | --- |
| `pending` with a `preview` | Conversation mode: show the preview, then call `approve` with the user's reply |
| `published` | Approved and posted; `journal` lists what was created |
| `approved` | Approved; publish when the user asks |
| `pending` | The user is deciding in the browser or terminal |
| `declined`, `cancelled`, `nothing-selected` | Nothing was approved |
| `timed-out` | The in-chat form wasn't answered |

## `plan_ticket_tasks`

Turns a ticket into estimated child tasks, in Azure DevOps (child Tasks), Jira (sub-tasks) or GitHub Issues (sub-issues). The tracker is inferred from the id (`42`, `PROJ-123`, `owner/repo#45`), else `TICKET_TRACKER`; pass `tracker` to force one.

| Step | Parameters | Returns |
| --- | --- | --- |
| `search` | `query` (WIQL, JQL or GitHub issue search) or `queryId` (Azure saved query, Jira filter), `tracker?` | Up to 200 tickets: id, title, type, state, assignee, tags, area, iteration |
| `read` | `ticketId`, `continuationToken?`, `full?` | Reviewer-relevant fields with HTML converted to text (description, acceptance criteria, repro steps), parent, children, related items, linked pull requests and attachments, `designLinks` (Figma URLs found in the ticket and its comments), and the discussion. `full: true` returns the raw work item |
| `batch` | `ticketIds` (≤ 20), `tracker?` | Sizes several tickets for a bulk decomposition: description length, number of acceptance criteria, existing children, `effort`, model tier and `read` arguments, plus one `brief` for the subagents |
| `prepare` | `ticketId`, `language`, `tasks`, `approval?` | The saved draft, the total hours and the approval outcome |
| `prepare_updates` | `ticketId`, `language`, `updates`, `approval?` | A draft that corrects the title or description of the ticket's existing child tasks. Each update has a `taskId`, and optionally a `title`, a `description` and the `reason` for the change; a `taskId` alone is only tracked |
| `track` | `draftId`, `itemId`, `status` (`in-progress` or `done`), `spentHours?`, `state?` | Moves one approved task and, when done, logs the time since it was started |
| `request_approval`, `approve`, `revise`, `view_draft`, `publish` | `draftId`… | As for reviews; task ids are `T1`, `T2`… |

Each task has a `title`, a `description` in Azure HTML (scope, completion criteria, dependencies, estimate assumptions), `estimatedHours` and an optional `assignedTo`, which defaults to `AZURE_DEVOPS_ASSIGNEE`.

Tasks inherit the parent's area and iteration, link to it as children, and get Original Estimate and Remaining Work set. Estimates are effort, not deadlines. WIQL supports `@project` and `@Me`.

### Keeping existing tasks up to date

While a ticket is being implemented, `prepare_updates` and `track` keep its child tasks accurate. The tasks are not the spec: the assistant plans from the acceptance criteria and the code, then corrects the tasks that say something else. One approval covers the corrected texts and the later status changes of the tasks you ticked, for 24 hours.

| Tracker | In progress, done | Time when done |
| --- | --- | --- |
| Azure DevOps | The project's own state in the In Progress or Completed category | Added to Completed Work, or written as a comment when the Task type has no such field (Scrum); Remaining Work set to 0 (or left to the process when it refuses) |
| Jira | The workflow's own transition to that status category, through in progress when done cannot be reached directly | A worklog on the sub-task; remaining estimate set to 0 |
| GitHub | Done closes the issue; there is no in-progress state | Not supported |

- The original estimate never changes, including the estimate line in a rewritten description.
- Time is the clock time between `in-progress` and `done`, breaks included; `spentHours` replaces it.
- A task that is already done is never reopened and never gets its time logged twice.
- When several states fit, the error lists them and `state` picks one.

## `review_sonar`

Takes `target`, an optional Sonar `project`, `page`, `ruleKey`, `filePath`, `lines` and `full`. It returns the review's title, head and branches, together with the quality gate, metrics, issues and hotspots for that PR number. Issues and hotspots carry their key, rule, severity, path, line and message; `full: true` returns the raw Sonar responses. `ruleKey` adds the rule's remediation guidance as text, and `filePath` (optionally with `lines`) adds the file's source at the PR head. For the diff itself, use `review_work` `read`.

The tool only reads. Fixes are made with the assistant's own editing tools, and a fresh analysis is needed to confirm them.

## Output size

Every response is compact JSON, and each tool returns what a reviewer or planner uses rather than the providers' raw payloads: no avatars, links, hashes or styling markup. Repeated context (rubrics, repository skills) comes once, on page 1, and rubrics are named rather than described: the skills hold the detail. The server instructions are about 3,000 characters, short enough that no client cuts them, with the approval rules first. Where more detail can matter, an explicit option returns it: `lines`, `full: true` and `view_draft`.

## Prompt

`review_workflow` (argument: `language`) returns the full workflow as a prompt. Every template in `templates/` is also a prompt (`co-dev`, `review-mr`, `address-threads`, `plan-ticket`, `explain-ticket`, `qa-ticket`, `fix-sonar`, `fix-pipeline`, `work-ticket`, and your own); see [Templates](templates.md).

## Pagination and partial data

- Review reads return `nextPage`: keep reading until it is `null`.
- Sonar issues and hotspots keep their paging fields.
- Ticket discussions return a `continuationToken`.
- Sections that failed are reported as errors next to the data that loaded, never silently dropped.

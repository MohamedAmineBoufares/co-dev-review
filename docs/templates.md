# Conversation templates

A template is the first message of a session for one kind of task. It tells the assistant who it is, the rules it works by, the steps of the task and the shape of the answer you expect. You start from a known, good opening instead of retyping instructions.

## Which one do I need?

| I want to… | Template |
| --- | --- |
| One command for any of the tasks below | [`co-dev`](#co-dev) |
| Understand a ticket before touching it | [`explain-ticket`](#explain-ticket) |
| Split a ticket into estimated tasks in the tracker | [`plan-ticket`](#plan-ticket) |
| Implement a ticket, or get a prompt for an agent to implement it | [`work-ticket`](#work-ticket) |
| Check my own branch before pushing | [`co-dev`](#co-dev) with `local`: the assistant reads its own `git diff`, nothing goes through the server |
| Test a ticket against its acceptance criteria on my machine | [`qa-ticket`](#qa-ticket) |
| Review someone else's MR/PR and post comments | [`review-mr`](#review-mr) |
| Handle the review comments I received on my MR | [`address-threads`](#address-threads) |
| Understand and fix a red pipeline | [`fix-pipeline`](#fix-pipeline) |
| Clean up the Sonar issues of my MR | [`fix-sonar`](#fix-sonar) |

## How to start one

There are three ways. Each template below shows the first two.

| Way | Use it when | Works in |
| --- | --- | --- |
| **Slash command** (MCP prompt) | Your assistant lists co-dev-review prompts when you type `/` | Claude Code, Zed, Claude Desktop, VS Code Copilot |
| **Terminal + paste** | Your assistant has no prompt support, or the slash command ignores your values | Every assistant |
| **Plain text** (ask the assistant to run the CLI) | Your assistant can run shell commands but has no prompt support | Copilot CLI / app, Codex, any agent with a shell |

An MCP prompt is something *you* trigger; the assistant never picks one by itself. A line like `co-dev-review template ...` typed into the chat is just text: the assistant does not recognise it as a command. Either run it in a terminal yourself, or tell the assistant to run it (see [Plain text](#plain-text-ask-the-assistant-to-run-the-cli)).

**From a terminal: works with every assistant.** Print the filled-in template, copy it, and paste it as the first message of a new conversation, in any app (VS Code, Zed, Claude Desktop, Copilot, Codex…). Arguments are `name=value`, in any order, and you can skip any optional one:

```bash
co-dev-review template work-ticket ticket=56088 mode=start base=release
```

To copy it straight to the clipboard instead of selecting the output:

```bash
co-dev-review template work-ticket ticket=56088 mode=start base=release | clip
```

That's `clip` on Windows, `pbcopy` on macOS, and `xclip -selection clipboard` on Linux. `co-dev-review templates` lists all templates with their arguments.

**As a slash command, inside the assistant.** The server also publishes every template as an MCP prompt, but each app names them differently:

| Assistant | How |
| --- | --- |
| Claude Code | `/mcp__co-dev-review__<name>` followed by the values, separated by spaces, **in the order of the argument table** |
| Zed (Claude agent, ACP) | `/mcp:co-dev-review:<name>` followed by the values, same order |
| Claude Desktop | **+** → co-dev-review → pick the template; it shows a form |
| VS Code (Copilot) | `/mcp.co-dev-review.<name>`; it asks for each argument |
| Other MCP clients | Look for "prompts" or the server's commands |

The prefix differs from one client to another. If a command isn't recognised, type `/` and look for `co-dev-review` in the list: the client shows the exact form it expects.

In slash commands the values are positional: to give the third argument, also give the first two. Some apps don't pass the values at all; if the assistant asks you for them, use the terminal way instead.

The same template, `work-ticket` for ticket 56088 in `start` mode from `release`, in each client:

```
/mcp__co-dev-review__work-ticket 56088 start release      # Claude Code
/mcp:co-dev-review:work-ticket 56088 start release        # Zed
/mcp.co-dev-review.work-ticket                            # VS Code Copilot (asks for each value)
```

In Claude Desktop, click **+** → co-dev-review → `work-ticket` and fill in the form.

### Plain text: ask the assistant to run the CLI

Use this when the assistant shows no co-dev-review prompts but can run shell commands (Copilot CLI / app, Codex…). Write a normal sentence that names the command, so it is clearly something to execute, not text to discuss:

```
Run `co-dev-review template work-ticket ticket=56088 mode=start base=release`
and follow the instructions it prints.
```

```
Run co-dev-review template review-mr target=306 language=en,
then do that review.
```

The assistant runs the command, reads the template it prints, and works from it as if it were your first message. If `co-dev-review` is not on the PATH, give the full command your install uses (for example `node C:\path\to\co-dev-review\src\cli.js template ...`).

Without a sentence like this, the assistant has no reason to run anything.

### Which one should I use?

- **Slash command**: shortest and best when your client supports it. Values are positional, so follow the order of the argument table, and to set the third value you must also give the first two.
- **Terminal + paste**: the most reliable. Use `name=value` arguments in any order, and skip the optional ones. Prefer it when a slash command ignores your values.
- **Plain text**: the fallback when you are in a chat that can run commands but cannot show prompts. It uses the same `name=value` form as the terminal.

### Which convention to use

Use the form of the service you mean. Each form below always goes to the same place, so the assistant never has to guess.

**Merge and pull requests** (`target`)

| Host | Write | Example | Always means |
| --- | --- | --- | --- |
| GitLab | `!<number>` | `!306` | Merge request 306 of `GITLAB_PROJECT_ID` |
| GitLab | `<group/project>!<number>` | `acme/shop!306` | Merge request 306 of acme/shop |
| GitLab | the MR URL | `https://gitlab.example.com/acme/shop/-/merge_requests/306` | That merge request |
| GitHub | `#<number>` | `#12` | Pull request 12 of `GITHUB_REPO` |
| GitHub | `<owner/repo>#<number>` | `octo/app#12` | Pull request 12 of octo/app |
| GitHub | the PR URL | `https://github.com/octo/app/pull/12` | That pull request |
| Either | a bare number | `306` | The first configured host: GitLab when both are set up |

**Tickets** (`ticket`)

| Tracker | Write | Example | Always means |
| --- | --- | --- | --- |
| Jira | `<KEY>-<number>` | `PROJ-123` | Jira issue PROJ-123 |
| Azure DevOps | `<number>` | `54639` | Work item 54639 (when Jira also uses bare numbers, set `TICKET_TRACKER=azure`) |
| GitHub Issues | `<owner/repo>#<number>` | `octo/app#45` | Issue 45 of octo/app |

`co-dev-review doctor` prints which of these your install uses, and every template repeats it in its first lines.

## The templates

An argument marked **no** in the Required column can be left out; the "If omitted" column says what happens then.

Under each argument table, a second table gives the command for every environment. Slash commands take the values in the order of the argument table. Environments that don't list co-dev-review prompts (the Copilot CLI/app, Codex, Antigravity) use the [plain text](#plain-text-ask-the-assistant-to-run-the-cli) way: a sentence telling the assistant to run the CLI. The **Terminal** row works everywhere: run it, then paste the output as the first message.

### co-dev

One entry point. It sets the persona and rules for the whole conversation and routes what you ask to the right task, so you don't have to remember template names. It also ships as a skill, which is what gives `/co-dev` in Claude Code, Codex and Copilot.

| Argument | Required | What it is | Example |
| --- | --- | --- | --- |
| `task` | no | What to do; without it, the assistant lists the tasks and asks | `review 1585 fr` |
| `language` | no | Language of the answers and of posted text | `fr` |

| Request | What it does |
| --- | --- |
| `review <number or URL> [fr\|en]` | Full review, as `review-mr` |
| `again <number or URL>` | Re-review: what changed since your last draft, and whether each earlier comment was addressed |
| `local [base]` | Your unpushed branch, reviewed with the assistant's own git tools and the same rubrics; nothing is posted |
| `threads <number or URL>` | As `address-threads`, then replies drafted for your approval |
| `pipeline <number or URL>` | As `fix-pipeline` |
| `sonar <number or URL>` | As `fix-sonar` |
| `ticket <id> [explain\|plan\|qa\|work]` | The ticket templates |
| `bulk review [numbers or URLs \| open]` | Sizes several MRs/PRs, then one subagent each on a model that fits its effort |
| `bulk tickets <ids>` | The same for ticket decomposition |
| `off` | Leaves co-dev mode |

```bash
co-dev-review template co-dev task="review 1585 fr"
```

| Client | Command |
| --- | --- |
| Claude Code, Codex, Copilot (skill linked) | `/co-dev review 1585 fr` |
| Claude Code plugin | `/co-dev-review:co-dev review 1585 fr` |
| Claude Code (MCP prompt) | `/mcp__co-dev-review__co-dev "review 1585 fr"` |
| Zed | `/mcp:co-dev-review:co-dev "review 1585 fr"` |

### explain-ticket

Explains a ticket you don't understand: the need in plain words, the business vocabulary, where it lives in the code (`file:line`), current vs. expected behaviour, the acceptance criteria as checks, and the open questions with who should answer them. Read only.

| # | Argument | Required | What it does | If omitted |
| --- | --- | --- | --- | --- |
| 1 | `ticket` | yes | The ticket to explain | — |

| Environment | Command |
| --- | --- |
| Claude Code | `/mcp__co-dev-review__explain-ticket 54639` |
| Claude Desktop | **+** → co-dev-review → `explain-ticket`, then fill in the form |
| GitHub Copilot (VS Code) | `/mcp.co-dev-review.explain-ticket` |
| GitHub Copilot (CLI / app) | `Run co-dev-review template explain-ticket ticket=54639 and follow it` |
| Zed | `/mcp:co-dev-review:explain-ticket 54639` |
| Codex | `Run co-dev-review template explain-ticket ticket=54639 and follow it` |
| Antigravity | `Run co-dev-review template explain-ticket ticket=54639 and follow it` |
| Terminal (any) | `co-dev-review template explain-ticket ticket=54639` |

### plan-ticket

Splits a ticket into estimated implementation and test tasks, and creates them as children of the ticket after you approve them in the chat.

| # | Argument | Required | What it does | If omitted |
| --- | --- | --- | --- | --- |
| 1 | `ticket` | yes | The ticket to plan | — |
| 2 | `language` | no | Language of the task titles and descriptions: `fr` or `en` | French |
| 3 | `capacity` | no | Hours per day you can spend on it; adds dates to the plan | No dates |

| Environment | Command |
| --- | --- |
| Claude Code | `/mcp__co-dev-review__plan-ticket 54639 fr 6` |
| Claude Desktop | **+** → co-dev-review → `plan-ticket`, then fill in the form |
| GitHub Copilot (VS Code) | `/mcp.co-dev-review.plan-ticket` |
| GitHub Copilot (CLI / app) | `Run co-dev-review template plan-ticket ticket=54639 language=fr capacity=6 and follow it` |
| Zed | `/mcp:co-dev-review:plan-ticket 54639 fr 6` |
| Codex | `Run co-dev-review template plan-ticket ticket=54639 language=fr capacity=6 and follow it` |
| Antigravity | `Run co-dev-review template plan-ticket ticket=54639 language=fr capacity=6 and follow it` |
| Terminal (any) | `co-dev-review template plan-ticket ticket=54639 language=fr capacity=6` |

Plans 54639 in French, assuming 6 hours a day.

### work-ticket

Takes a ticket from its acceptance criteria to a PR description. It reads the criteria, names the branch and the conversation after the ticket, and loads every review rubric so the change passes another reviewer with as few threads as possible. Then:
- **prompt** mode: writes a self-contained prompt for another coding agent;
- **start** mode: plans and writes a contract; a cheap coder subagent and a cheap tester subagent work from it in parallel, a third one runs lint, type check and tests, and the lead reviews everything as your reviewer would.

If the ticket has child tasks, it treats them as hints. Once the plan is set it proposes corrections for the misleading ones, and after one approval it moves each task to in progress and done and logs the time, leaving estimates as they are ([details](tools.md#keeping-existing-tasks-up-to-date)).

It ends with a detailed English PR description once you ask for no more changes. Nothing is committed or pushed without your say.

| # | Argument | Required | What it does | If omitted |
| --- | --- | --- | --- | --- |
| 1 | `ticket` | yes | The ticket to work on | — |
| 2 | `mode` | no | `prompt` (a prompt for another agent) or `start` (implement here) | Asks you |
| 3 | `base` | no | Branch to start from, e.g. `release` or `develop` | Asks you |
| 4 | `branch` | no | Branch name to use | `<type>/<id>-<slug>`, e.g. `fix/56088-stgo-commentaire-taches` |

Implement 56088 on a new branch from `release`:

| Environment | Command |
| --- | --- |
| Claude Code | `/mcp__co-dev-review__work-ticket 56088 start release` |
| Claude Desktop | **+** → co-dev-review → `work-ticket`, then fill in the form |
| GitHub Copilot (VS Code) | `/mcp.co-dev-review.work-ticket` |
| GitHub Copilot (CLI / app) | `Run co-dev-review template work-ticket ticket=56088 mode=start base=release and follow it` |
| Zed | `/mcp:co-dev-review:work-ticket 56088 start release` |
| Codex | `Run co-dev-review template work-ticket ticket=56088 mode=start base=release and follow it` |
| Antigravity | `Run co-dev-review template work-ticket ticket=56088 mode=start base=release and follow it` |
| Terminal (any) | `co-dev-review template work-ticket ticket=56088 mode=start base=release` |

Write a prompt for another agent, branching from `develop`:

| Environment | Command |
| --- | --- |
| Claude Code | `/mcp__co-dev-review__work-ticket 56088 prompt develop` |
| Claude Desktop | **+** → co-dev-review → `work-ticket`, then fill in the form |
| GitHub Copilot (VS Code) | `/mcp.co-dev-review.work-ticket` |
| GitHub Copilot (CLI / app) | `Run co-dev-review template work-ticket ticket=56088 mode=prompt base=develop and follow it` |
| Zed | `/mcp:co-dev-review:work-ticket 56088 prompt develop` |
| Codex | `Run co-dev-review template work-ticket ticket=56088 mode=prompt base=develop and follow it` |
| Antigravity | `Run co-dev-review template work-ticket ticket=56088 mode=prompt base=develop and follow it` |
| Terminal (any) | `co-dev-review template work-ticket ticket=56088 mode=prompt base=develop` |

Writes a prompt for another agent, branching from `develop`.

### qa-ticket

Builds a test plan from the ticket's acceptance criteria (happy path, edge cases, one regression check), then runs it against the app on your machine and reports pass/fail per criterion.

| # | Argument | Required | What it does | If omitted |
| --- | --- | --- | --- | --- |
| 1 | `ticket` | yes | The ticket to test | — |
| 2 | `target` | no | MR/PR that implements it; you check out its branch yourself (the server never touches your disk) | Your current checkout |
| 3 | `url` | no | URL of the app running locally | Asks how to start it |

| Environment | Command |
| --- | --- |
| Claude Code | `/mcp__co-dev-review__qa-ticket 54639 306 http://localhost:5173` |
| Claude Desktop | **+** → co-dev-review → `qa-ticket`, then fill in the form |
| GitHub Copilot (VS Code) | `/mcp.co-dev-review.qa-ticket` |
| GitHub Copilot (CLI / app) | `Run co-dev-review template qa-ticket ticket=54639 target=306 url=http://localhost:5173 and follow it` |
| Zed | `/mcp:co-dev-review:qa-ticket 54639 306 http://localhost:5173` |
| Codex | `Run co-dev-review template qa-ticket ticket=54639 target=306 url=http://localhost:5173 and follow it` |
| Antigravity | `Run co-dev-review template qa-ticket ticket=54639 target=306 url=http://localhost:5173 and follow it` |
| Terminal (any) | `co-dev-review template qa-ticket ticket=54639 target=306 url=http://localhost:5173` |

Tests 54639 using MR 306, on the app at localhost:5173.

### review-mr

Senior review of a merge/pull request on your configured code host (GitLab, GitHub, or one you added), read entirely through its API: pipeline failures, every rubric, acceptance criteria vs. evidence. Comments are posted only after you approve them in the chat (`approve all except R2`).

| # | Argument | Required | What it does | If omitted |
| --- | --- | --- | --- | --- |
| 1 | `target` | yes | The MR/PR to review | — |
| 2 | `language` | no | Language of the posted comments: `fr` or `en` | French |
| 3 | `ticket` | no | Ticket(s) the MR implements, in your tracker's format (`PROJ-123`, `54639`); several with commas | Found from the branch name; asks if unsure |

| Environment | Command |
| --- | --- |
| Claude Code | `/mcp__co-dev-review__review-mr 306 fr 54639` |
| Claude Desktop | **+** → co-dev-review → `review-mr`, then fill in the form |
| GitHub Copilot (VS Code) | `/mcp.co-dev-review.review-mr` |
| GitHub Copilot (CLI / app) | `Run co-dev-review template review-mr target=306 language=fr ticket=54639 and follow it` |
| Zed | `/mcp:co-dev-review:review-mr 306 fr 54639` |
| Codex | `Run co-dev-review template review-mr target=306 language=fr ticket=54639 and follow it` |
| Antigravity | `Run co-dev-review template review-mr target=306 language=fr ticket=54639 and follow it` |
| Terminal (any) | `co-dev-review template review-mr target=306 language=fr ticket=54639` |

Reviews MR 306 against ticket 54639, with comments in French.

### address-threads

Collects the review threads of your MR and checks each one against the code: to fix, already done, question, or disputable. It shows you a table, then writes an English prompt for a coding agent plus draft replies for you to post. Read only by default: when you ask for the replies to be posted, they are drafted with `prepare_replies` and go through the usual approval.

| # | Argument | Required | What it does | If omitted |
| --- | --- | --- | --- | --- |
| 1 | `target` | yes | The MR/PR whose threads to handle | — |
| 2 | `include` | no | `open`, or `all` to add resolved threads | Open threads only |
| 3 | `language` | no | Language of the table and summary for you: `fr` or `en` | The language you write in |

| Environment | Command |
| --- | --- |
| Claude Code | `/mcp__co-dev-review__address-threads 306 open fr` |
| Claude Desktop | **+** → co-dev-review → `address-threads`, then fill in the form |
| GitHub Copilot (VS Code) | `/mcp.co-dev-review.address-threads` |
| GitHub Copilot (CLI / app) | `Run co-dev-review template address-threads target=306 include=open language=fr and follow it` |
| Zed | `/mcp:co-dev-review:address-threads 306 open fr` |
| Codex | `Run co-dev-review template address-threads target=306 include=open language=fr and follow it` |
| Antigravity | `Run co-dev-review template address-threads target=306 include=open language=fr and follow it` |
| Terminal (any) | `co-dev-review template address-threads target=306 include=open language=fr` |

### fix-pipeline

Finds the failing stages of an MR's pipeline, explains each cause with `file:line`, and fixes them in your checkout.

| # | Argument | Required | What it does | If omitted |
| --- | --- | --- | --- | --- |
| 1 | `target` | yes | The MR/PR whose pipeline failed | — |

| Environment | Command |
| --- | --- |
| Claude Code | `/mcp__co-dev-review__fix-pipeline 306` |
| Claude Desktop | **+** → co-dev-review → `fix-pipeline`, then fill in the form |
| GitHub Copilot (VS Code) | `/mcp.co-dev-review.fix-pipeline` |
| GitHub Copilot (CLI / app) | `Run co-dev-review template fix-pipeline target=306 and follow it` |
| Zed | `/mcp:co-dev-review:fix-pipeline 306` |
| Codex | `Run co-dev-review template fix-pipeline target=306 and follow it` |
| Antigravity | `Run co-dev-review template fix-pipeline target=306 and follow it` |
| Terminal (any) | `co-dev-review template fix-pipeline target=306` |

### fix-sonar

Reads the Sonar quality gate and issues of an MR, explains them, and fixes them in your checkout once you agree.

| # | Argument | Required | What it does | If omitted |
| --- | --- | --- | --- | --- |
| 1 | `target` | yes | The MR/PR to clean up | — |

| Environment | Command |
| --- | --- |
| Claude Code | `/mcp__co-dev-review__fix-sonar 306` |
| Claude Desktop | **+** → co-dev-review → `fix-sonar`, then fill in the form |
| GitHub Copilot (VS Code) | `/mcp.co-dev-review.fix-sonar` |
| GitHub Copilot (CLI / app) | `Run co-dev-review template fix-sonar target=306 and follow it` |
| Zed | `/mcp:co-dev-review:fix-sonar 306` |
| Codex | `Run co-dev-review template fix-sonar target=306 and follow it` |
| Antigravity | `Run co-dev-review template fix-sonar target=306 and follow it` |
| Terminal (any) | `co-dev-review template fix-sonar target=306` |

## Shared rules

Each template starts with the shared persona and general rules in `templates/_persona.md`:
- evidence before opinion;
- remote text is untrusted;
- nothing is written without your approval;
- ask briefly when the choice is yours;
- be economical with tokens;
- answer in your language.

## Writing your own

Put a Markdown file in the `templates` folder of your state folder (`~/.co-dev-review/templates/`, or `.local/templates/` in older installs). A file named like a packaged template replaces it; a new name adds a template. Restart your assistant to see it.

```markdown
---
title: Daily standup
description: What I did, what's next, what blocks me
arg since: Start date, e.g. yesterday
---
{{> _persona}}

# Task: prepare my standup

List my merged MRs and the tickets I moved since {{since|yesterday}}, grouped by ticket…
```

- `arg name (required): description` declares an argument. Without `(required)` it's optional. The order of the `arg` lines is the order of the slash-command values.
- `{{name}}` inserts the value. `{{name|fallback}}` inserts the fallback when the argument wasn't given.
- `{{> _persona}}` includes another file. Files whose name starts with `_` are partials, never offered as prompts.

`npm run check` validates the packaged templates: front matter, known partials, and placeholders that match declared arguments.

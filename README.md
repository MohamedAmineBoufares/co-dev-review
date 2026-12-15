# co-dev-review

**A senior code reviewer for your AI assistant.** co-dev-review is an MCP server that lets Claude Code, Codex, GitHub Copilot, Cursor, Antigravity or any other MCP client review merge requests the way an experienced colleague would. It reads the change, its pipeline and the callers outside the diff, traces edge cases and algorithmic cost, and posts only the comments you approve.

It also turns tickets into estimated tasks and helps triage SonarQube results.

## Works with

| | Supported | How the assistant knows which one |
| --- | --- | --- |
| **Code hosts** (merge/pull requests) | **GitLab** (gitlab.com or self-managed), **GitHub** (github.com or Enterprise) | The token you configure. With both, a bare MR/PR number goes to GitLab, `#42` to GitHub; a URL always says which. |
| **Ticket trackers** | **Azure DevOps**, **Jira** (Cloud or Server/Data Center), **GitHub Issues** | The token you configure, or `TICKET_TRACKER`. `PROJ-123` is always Jira, `owner/repo#45` always GitHub. |
| **Quality gate** | SonarQube, SonarCloud | `SONAR_TOKEN` |

At startup the server tells the assistant what this install uses, in one line of its instructions, for example *"Code host: GitLab; a bare number is a GitLab merge request of group/app. Tickets: Jira (issue keys such as PROJ-123)."* So the assistant never has to guess, or ask, whether 306 is a GitLab MR or a GitHub PR. `co-dev-review doctor` prints the same line.

Which form to write for each (`!306`, `#12`, `PROJ-123`, `54639`…): [Which convention to use](docs/templates.md#which-convention-to-use).

Bitbucket, Gitea, Azure Repos, Linear, YouTrack…? A code host is one file and a tracker is one function: see [Adding a provider](docs/adding-a-provider.md).

```
You:        Review MR 306 against ticket PROJ-123, comments in French.
Assistant:  reads MR 306 on GitLab · its failing pipeline stage with file:line · 14 callers outside the diff
            · reviews 31 hunks with the correctness, complexity, design, test and React rubrics
            → 2 blockers (confirmed), 3 majors, 1 question
            [approval form: tick what to post] → 5 comments posted on GitLab
```

## Why it is different

- **Remote only: it never touches your disk.** Everything is read through the code host's API: the diff, files at the review head, code search, the pipeline and the repository's own `.claude/skills`. Nothing is checked out, installed or run, and there is no project path to configure, so one install works for every repository you can reach with your token, from any folder.
- **It checks the evidence, not only the diff.** The CI pipeline is the compiler, linters and tests of the change: each failing stage comes back with its cause and `file:line`, marked when it lands on a changed line. Callers outside the diff are found with the host's code search.
- **It's light on context.** Responses are compact and shaped for review, without the providers' raw payloads. Tool descriptions and templates name only the host and tracker you configured.
- **It reviews like a senior.** Rubrics for correctness (edge cases traced through each function, guarantees lost in removed lines), complexity (realistic n, derived Big O), design (duplicated helpers, smells that cause bugs) and tests are applied to every change. React/TypeScript, .NET, security and build rubrics add the specifics.
- **It can't skip work silently.** Every changed hunk needs a verdict, every routed rubric is applied or skipped with a reason, and a blocker must be `confirmed`.
- **Nothing is posted without you.** You approve each draft in the chat (`approve all except R2`), or, if you prefer, in a form, a local browser page or the terminal. Your words are recorded with the approval.
- **It works with any LLM.** The server has no model dependency, and every MCP client works. Tool arguments are flat and forgiving (an MR URL, a bare number or a short draft id are all accepted), the schema avoids the constructs Gemini-based clients reject, and every result says what to do next, so a smaller model doesn't have to remember a long prompt.
- **It wastes few calls.** A wrong call gets one error listing everything to fix. A guessed file path is resolved to the file that exists.

## Quick start

Requirements: Node.js 20.20.2 or later.

```bash
git clone https://github.com/MohamedAmineBoufares/co-dev-review.git
cd co-dev-review
npm ci
npm run setup
```

`npm run setup` asks for your tokens, checks them, registers the server in every assistant it finds on your machine, and links the review skills. Restart your assistant, then ask:

> List the tools from co-dev-review.

You should see `review_work`, `plan_ticket_tasks` and `review_sonar`. Details: [Configuration](docs/configuration.md).

### What you need to configure

Fill in only what you use:

| To… | Configure |
| --- | --- |
| Review GitLab merge requests | `GITLAB_TOKEN` (api scope); `GITLAB_PROJECT_ID` lets you type a bare MR number |
| Review GitHub pull requests | `GITHUB_TOKEN`; `GITHUB_REPO` lets you type a bare PR number |
| Read tickets and create tasks in Azure DevOps | `AZURE_DEVOPS_ORG_URL`, `AZURE_DEVOPS_PROJECT`, `AZURE_DEVOPS_TOKEN` |
| … in Jira | `JIRA_URL`, `JIRA_TOKEN` (+ `JIRA_EMAIL` on Jira Cloud) |
| … in GitHub Issues | `GITHUB_TOKEN`, `GITHUB_REPO` |
| Read Sonar results | `SONAR_TOKEN`, `SONAR_PROJECT_KEY` |

## Use it

### `/co-dev`: one command for everything

Type `/co-dev` followed by what you want. The assistant becomes **co-dev** for the rest of the conversation, until you say `co-dev off`.

| You type | What happens |
| --- | --- |
| `/co-dev review 123 fr` | Full review of MR/PR 123, comments in French (a URL works too) |
| `/co-dev again 123` | Re-review: only what changed since your last draft, and whether each earlier comment was addressed |
| `/co-dev local` | Review your unpushed branch with the assistant's own git tools and the same rubrics; nothing is posted |
| `/co-dev threads 123` | Sort the open review threads, then draft your replies |
| `/co-dev pipeline 123` | Why the pipeline is red, with `file:line` |
| `/co-dev sonar 123` | Quality gate, issues and hotspots |
| `/co-dev ticket 456 plan` | Explain, plan, test (`qa`) or implement (`work`) a ticket |
| `/co-dev bulk review open` | Every open MR/PR (or the numbers you list): each is sized, then reviewed by its own subagent on a model that fits its effort |
| `/co-dev bulk tickets 101 102 103` | Several tickets decomposed the same way, one merged table of tasks |
| `/co-dev` | Lists the above and asks |

In bulk mode the subagents only read and report; you still approve every draft yourself. See [Bulk](docs/how-reviews-work.md#bulk-many-reviews-or-tickets-one-model-each).

It is `/co-dev` in Claude Code, Codex and Copilot, where the skills are linked; `/co-dev-review:co-dev` when loaded as a Claude Code plugin; and the `co-dev` prompt in any other MCP client (`/mcp__co-dev-review__co-dev` in Claude Code, **+** → co-dev-review in Claude Desktop).

### Or just ask

Talk to your assistant normally:

> Review MR 123 against ticket 456. Comments in French; let me skip non-blockers.

> Re-review MR 123: what changed since my last comments?

> Reply to the open threads on my MR 130 and resolve the ones I fixed.

> Review my local branch against origin/develop before I push. Don't post anything.

> Split ticket 456 into implementation and test tasks with hour estimates.

> Implement ticket 456. Correct its tasks where they are wrong, and move them to in progress and done as you go.

> List my open Azure tickets in the current iteration.

> Check Sonar for MR 123 and fix the issues in my checkout.

In assistants that load skills (Claude Code, Codex, Copilot), the `review-mr` skill runs the complete sequence: just ask for a review, or invoke it directly (`/review-mr 123 fr`; `/co-dev-review:review-mr 123 fr` when loaded as a Claude Code plugin).

### Starting a session from a template

Each task has a ready-made opening message: who the assistant is, its rules, the steps and the expected answer. Use them as slash commands (`/mcp__co-dev-review__review-mr 306 fr` in Claude Code), or print one to paste anywhere:

```bash
co-dev-review template explain-ticket ticket=PROJ-123
```

The templates: `co-dev`, `review-mr`, `address-threads`, `plan-ticket`, `explain-ticket`, `qa-ticket`, `fix-sonar`, `fix-pipeline` and `work-ticket`. You can override them or add your own: see [Templates](docs/templates.md).

### Approving what gets posted

When the comments or tasks are ready, the assistant shows them right in the chat. Each one shows its severity, `file:line`, the code it lands on and the text. You reply:

> approve all except R2

Only what you named is posted. You can also say `approve R1 R3`, add `later` to approve without posting, or ask to reword an item first. The preview also tells you which rubrics were applied, how many hunks were claimed clean in bulk, and whether a comment sits next to a thread someone already opened. What you leave out is remembered, so the next review of the project doesn't raise the same kind of point. If you'd rather approve outside the chat (a form, a local browser page or the terminal), set `REVIEW_APPROVAL`. See [Approval and safety](docs/approval-and-safety.md).

## Supported assistants

`npm run setup` registers the server automatically in:

| Assistant | Skills linked |
| --- | --- |
| Claude Code (CLI and IDE extensions) | yes |
| Claude Desktop | no (rubrics are served over MCP) |
| Codex (CLI, app, IDE extension) | yes |
| VS Code with GitHub Copilot | yes |
| GitHub Copilot CLI | yes |
| Cursor | no (rubrics are served over MCP) |
| Windsurf | no (rubrics are served over MCP) |
| Google Antigravity | no (rubrics are served over MCP) |
| Gemini CLI | no (rubrics are served over MCP) |

Any other MCP client works with a manual entry from [`examples/`](examples/).

## Commands

| Command | What it does |
| --- | --- |
| `npm run setup` / `co-dev-review init` | Configure, check, register in assistants, link skills |
| `co-dev-review doctor` | Check credentials and connectivity (read-only), and print what the assistant is told about your hosts and trackers |
| `co-dev-review approve [draft]` | Approve a draft in the terminal |
| `co-dev-review pending` | List drafts and their state |
| `co-dev-review template <name> k=v…` | Print a conversation template, filled in |
| `co-dev-review trace` | Show what the last reviews actually did |
| `co-dev-review stats` | Failure rate of each step, drafts saved at the first attempt, most frequent errors |
| `co-dev-review uninstall` | Remove the registrations and skill links |
| `co-dev-review help` | All commands and options |

`co-dev-review` becomes available in any terminal once installed globally; `setup` offers to do it. In this folder, `npm run doctor` and `npm run approve` work too.

## Documentation

- [How a review works](docs/how-reviews-work.md): rubrics, pipeline, callers, coverage ledger, evidence rules, trace
- [Configuration](docs/configuration.md): every setting, where state lives, assistant registration, corporate proxies
- [Approval and safety](docs/approval-and-safety.md): approval modes, what the model can and cannot do, failure recovery
- [Templates](docs/templates.md): conversation starters per task, and how to write your own
- [Tool reference](docs/tools.md): the MCP tools and their steps, for client implementers
- [Adding a provider](docs/adding-a-provider.md): add a code host (Bitbucket, Gitea…) or a ticket tracker

## Project layout

```
src/          MCP server, CLI, trackers (Azure DevOps, Jira, GitHub Issues) and Sonar
src/hosts/    code hosts, one file each (gitlab.js, github.js) and their registry (index.js)
skills/       review rubrics as SKILL.md files (review-mr is the entry point)
templates/    conversation starters per task, served as MCP prompts
docs/         documentation
examples/     manual MCP client configuration
test/         node:test suite; never calls real services
```

## Development

```bash
npm run verify    # static checks, then the test suite
npm run tools     # start a temporary server and list its tools and steps
npm run schema    # also report the JSON Schema constructs each tool uses
```

Tests cover MCP stdio discovery and validation, provider request contracts against mock HTTP, approval selection, expiry and tampering, the in-chat and browser approval paths, stale heads, uncertain writes, locks, diff anchors, the hunk ledger, coverage gaps, rubric routing, and the contract every code host must implement.

## License

[MIT](LICENSE)

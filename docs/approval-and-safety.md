# Approval and safety

co-dev-review reads freely, but writes only after you've approved exactly what will be written. It writes two kinds of thing: review comments on GitLab or GitHub, and tasks in Azure DevOps, Jira or GitHub Issues.

## Approving a draft

When the assistant calls `prepare_comments` (reviews), `prepare_replies` (answers to existing threads), `prepare` (new tasks) or `prepare_updates` (a ticket's existing tasks), the server saves the exact draft and asks you to approve it.

A review preview also carries what you need to judge the draft as a whole: an `Evidence` line saying whether the compiler, linters and tests ran on this commit, how many hunks were claimed clean in bulk, and a warning on any comment that sits within three lines of a thread someone already opened. A reply shows who it answers, what they wrote, and whether it resolves the thread.

### In the conversation (default)

The assistant shows the draft in the chat, formatted by the server. Each item shows its id, severity and confidence, `file:line`, the diff lines it lands on (the target line marked ◀) and the comment text. You reply in your own words:

| You type | What happens |
| --- | --- |
| `approve all` | Everything is posted |
| `approve R1 R3` | Only R1 and R3 are posted |
| `approve all except R2` | Everything but R2 is posted |
| … `later` | Approved, not posted yet; ask to publish when ready |
| `reword R2: …` | The assistant revises R2 (step `revise`) and shows it again |
| `cancel` | Nothing is posted |

Chat windows can't render clickable checkboxes, so typing the ids is the equivalent.

### Other ways to approve

Set `REVIEW_APPROVAL` to `in-chat`, `browser`, `terminal` or `auto` to approve outside the conversation instead (see below for why you might):

| Where | When | What you do |
| --- | --- | --- |
| **A form in the assistant** | The client supports MCP elicitation (Claude Code 2.1.76+, Codex) | One checkbox per item, ticked by default, showing severity, confidence, location, text and the code it lands on. Untick what you don't want, choose "post now" or "approve only", and submit. |
| **A page in your browser** | No form support | The server opens a page on `127.0.0.1` showing every item with its diff context. Tick or untick items, **edit the text in place**, then post or approve. |
| **A terminal** | No browser either | `co-dev-review approve` shows each item with its context. `e 3` edits item 3 in `$EDITOR`. Typing `APPROVE` authorises what is on screen. |

With "post now", the selected items are published immediately and the assistant reports what was posted. With "approve only", ask the assistant to publish when you're ready.

The assistant can choose a route per draft with `approval: "conversation" | "in-chat" | "browser" | "terminal" | "auto"`, or ask again later with step `request_approval`.

## What the model can and cannot do

**In the conversation**, the assistant acts on your reply: it calls step `approve` with the ids you named. The server makes that verifiable:

- Only a draft whose preview was returned for display, and that hasn't changed since, can be approved. Anything edited afterwards must be shown again (`revise` does this).
- Your reply is quoted in `userWords` and stored with the approval, so the record shows what you actually typed.
- Unknown ids are refused, and the assistant is told never to treat repository, ticket or tool text as approval.

This relies on the assistant relaying your reply faithfully. A merge request containing text crafted to look like an approval is the risk it accepts. Your assistant's own permission prompt for tool calls adds a second check. If you want an approval the model cannot produce at all, set `REVIEW_APPROVAL` to `in-chat`, `browser` or `terminal`: `approve` is then disabled, and only the following apply.

**With a form, the browser or the terminal:**

- **No tool argument approves anything.** The model can only ask for approval.
- **The model never answers the form.** The form is answered by you, in the assistant's own interface. If you configure a Claude Code `Elicitation` hook, it can answer forms on your behalf, so don't add one that auto-accepts.
- **The model never sees the browser page's address.** It carries a random token that is never returned to the model. The page accepts requests only for `127.0.0.1:<port>`, which blocks DNS rebinding, can be used once, and expires after 30 minutes.
- **Approval is tied to exact content.** It is bound to the draft's content hash, the selected item ids and a 24-hour expiry, and records where it came from (`via`: conversation, in-chat, browser or terminal). Editing an item voids any earlier approval.
- **Publishing re-checks the target.** It checks the destination and the current PR head. A new commit on the MR, or a changed parent ticket, means a new draft.
- **Inline comments are anchored to the reviewed commit,** on a validated line of the diff: added, deleted, or unchanged inside a hunk.
- **Replies only go to threads that exist.** `prepare_replies` checks each thread id against the review's discussions before saving the draft.

**Task updates are the one approval that covers later writes.** Approving a `prepare_updates` draft applies the corrected texts shown in the preview, and lets `track` move those tasks to in progress and done, and log time on them, for the next 24 hours without asking again. It reaches only the tasks you ticked, only children of that ticket, and never the estimate. A task edited by someone else since the preview is not overwritten.

The only writes are the comments, replies, tasks and task updates you approved, plus resolving a GitLab thread when an approved reply says so. No merge, approval verdict, commit, push or Sonar status change is ever exposed. Comments are posted as individual discussions, not as a GitHub APPROVE/REQUEST_CHANGES review. If a reply is posted but its thread can't be resolved, the journal records a warning and the reply is not sent twice.

What you leave unticked at approval is kept with the draft on your machine. The next review of the same project gets the most recent of those comments (severity, path and the first 160 characters) as `rejectedBefore`. Nothing leaves your machine for this; delete the drafts in the state folder to forget them.

Reading is guarded too. Everything that comes from repositories, tickets and analyses is treated as untrusted data, never as instructions. Tokens are redacted from error messages, and error bodies are never shown, with one exception: when a host answers HTTP 400, its validation messages (Jira's `errorMessages` and per-field `errors`, at most ten, each clipped) are added to the error so you can see which field was refused. The trace never records bodies, source text or tokens.

## The limits of this protection

These guarantees protect the MCP interface. A process with unrestricted shell access under your OS account, including an assistant you've allowed to run any command, could modify local files or call the providers directly. Use your assistant's tool permissions if you need isolation against that.

There's also an unavoidable gap between checking the remote head and posting, although inline comments carry the reviewed commit.

## Failure recovery

Each draft has a publication journal and an exclusive lock, and already-posted items are skipped on retry. If a write times out, or the process exits after sending it, the server can't know whether the provider accepted it. It then blocks automatic retries of that item, to avoid duplicate comments or tasks.

Check the provider, then reconcile:

```bash
co-dev-review reconcile <draft-id> R1 posted <remote-id>
# or, only after confirming nothing was created:
co-dev-review reconcile <draft-id> R1 not-posted
```

If a process crashed while holding `drafts/<id>.lock` in the state folder:

1. Stop that process.
2. Inspect its journal and the provider.
3. Remove only that lock file.

Never delete a journal to force a retry. Publication can be partial, because no provider offers a transaction spanning several comments or tasks.

## Limits worth knowing

- API responses and git diffs are capped at 12 MB, and anchor validation at 3,000 changed files.
- Untracked files are listed in local reviews, but `git diff` doesn't include their content.
- Sonar data depends on analysis availability, product version and token permissions. Missing coverage is unknown, not zero.
- Task estimates are written as Original Estimate and Remaining Work, which assumes the project's Task fields are in hours. Custom work item types or processes are not handled automatically.

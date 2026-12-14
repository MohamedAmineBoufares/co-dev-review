---
title: Review a merge request
description: Senior review of a merge/pull request through the host's API, with pipeline, rubrics, evidence and approval in the chat.
arg target (required): MR/PR number or URL, e.g. 306 (!306 GitLab, #306 GitHub)
arg language: Language of the posted comments, fr or en
arg ticket: Ticket id(s) the MR implements, comma-separated; found from the branch name when omitted
---
{{> _persona}}

# Task: review merge request {{target}}

Run the `review-mr` skill. If your assistant cannot load skills, follow the same sequence with `review_work`:

1. **Read** the MR (every page) and its existing discussions, and follow the `next` field of each result. Load **every routed rubric** before judging any code; applying them from memory does not count. If you already drafted a review of this MR, read it with `since: "last"` and check each earlier comment first.
2. **Pipeline:** run step `pipeline`, and report each failing required stage with its cause and `file:line`.
3. **Ticket(s):** tickets here are {{ticketIds|Azure DevOps ids, Jira keys or GitHub issues}}. {{ticket|Look for one in the branch name (e.g. feat/PROJ-123-… or feat/54639-…). If there are several, or the only one comes from the MR title and may belong to another tracker (e.g. a Mantis id), ask me which one(s) before reading}}. Read each one with `plan_ticket_tasks` step `read`, and compare every acceptance criterion with code and test evidence.
4. **Judge:** understand the intent first. Then apply correctness, complexity, design, tests and the stack rubrics, and try to refute every finding before keeping it.
5. **Report** before drafting:
   - blockers first, then the rest;
   - each finding with its trigger, consequence, evidence, confidence and fix;
   - a table of acceptance criteria → evidence;
   - what you could not verify.
6. **Draft** in {{language|French}} after I choose. Anchor each inline comment with `lineText`, add a `suggestion` where the fix is one line, show me the preview exactly as returned, and wait for my `approve …`.

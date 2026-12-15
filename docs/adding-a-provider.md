# Adding a provider

co-dev-review talks to two kinds of service:

| Kind | Used by | Today | Lives in |
| --- | --- | --- | --- |
| **Code host**: where merge/pull requests live | `review_work`, `review_sonar` | GitLab, GitHub | `src/hosts/<name>.js`, one file each |
| **Ticket tracker**: where tickets and tasks live | `plan_ticket_tasks` | Azure DevOps, Jira, GitHub Issues | `src/trackers.js`, one function each |

Everything else (the review steps, hunk ids, anchoring, coverage, approval, publishing, the setup line the assistant reads) works for any provider that follows the contracts below. Adding one does not touch the server, the service or the templates.

## Add a code host (Bitbucket, Gitea, Azure Repos…)

1. Copy `src/hosts/github.js` to `src/hosts/bitbucket.js` and rewrite each field for the new API.
2. Register it in `src/hosts/index.js`:
   ```js
   import bitbucket from './bitbucket.js';
   export const hosts = { gitlab, github, bitbucket };
   ```
3. Add its settings (for example `BITBUCKET_URL`, `BITBUCKET_TOKEN`, `BITBUCKET_REPO`) to `configKeys` in `src/config.js`, and to the prompts in `src/init.js` if `co-dev-review init` should ask for them.
4. Run `npm test`. `test/hosts.test.js` checks that every registered host has every field below, and that its settings are listed in `configKeys`.

That's all. The `provider` value of a target, the URL parsing, `doctor`, the server instructions and the tool descriptions all read from the registry.

### The host contract

Every method gets a context `{ api, repo, target, config }` as its first argument: `api` is the `Http` client from `client()`, `repo` the path from `repo()`, `target` is `{ provider, project, number }`.

**Identity and setup**

| Field | Example (GitHub) | Purpose |
| --- | --- | --- |
| `name` | `'github'` | The `provider` value in a target. Must equal the registry key. |
| `label` | `'GitHub'` | Shown to the user and the assistant. |
| `noun` | `'pull request'` | Used in the setup line: "a bare number is a GitHub pull request". |
| `configKeys` | `['GITHUB_API_URL', 'GITHUB_TOKEN', 'GITHUB_REPO']` | Its settings. The first one containing `PROJECT` or `REPO` is named in the "project required" error. |
| `configured(config)` | `Boolean(config.GITHUB_TOKEN)` | Whether this install uses it. The first configured host in the registry takes bare MR/PR numbers. |
| `defaultProject(config)` | `config.GITHUB_REPO` | The project a bare number belongs to, or `undefined`. |
| `separator` | `'#'` | The short form `owner/repo#12`. Optional. |
| `parseUrl(text)` | `{ project: 'o/r', number: 12 }` or `null` | Recognizes the web URL of one of its MRs/PRs. |
| `client(config, fetch)` | `new Http(baseUrl, headers, fetch)` | Authenticated API client. Use `required(config, KEY)` for mandatory settings. |
| `whoami` | `'/user'` | A cheap authenticated GET that `doctor` calls. |
| `repo(project)` | `/repos/o/r` | API path prefix of a project. Throw if the project is malformed. |
| `canResolve` | `false` | Whether review threads can be resolved through the API. |
| `suggestionFence` | ```` ```suggestion ```` | Opening line of a one-click suggestion block. Optional. |
| `searchScope(branch)` | `'GitHub code search: default branch only…'` | Tells the assistant what `find` with `query` searched. |

**Reading a review**

| Method | Returns |
| --- | --- |
| `listReviews(ctx, page)` | The open MRs/PRs, each with `number` (or `iid`). |
| `review(ctx)` | `{ target, title, description, url, head, sourceBranch, targetBranch, refs, state, pipeline?, raw }`. `head` is the head commit sha; `state` is `'open'` (or `'opened'`) while it can be reviewed; `pipeline` (`{ status, sha }`) is optional and saves a call when the host already returns it. |
| `diffs(ctx, page)` | Up to 100 changed files per page: `{ path, oldPath?, status, patch }`, where `patch` is the unified diff starting at the first `@@`. Set `too_large: true` when the host withheld the patch. GitLab's and GitHub's native shapes are also accepted. |
| `discussions(ctx, page)` | Up to 100 review comments per page, shaped like GitHub's: `{ id, in_reply_to_id?, user: { login }, body, path?, line?, created_at }`. |
| `thread(discussion)` | `{ first, replyTo }`: the first comment of a thread and the id a reply is posted to. |
| `source(ctx, path, ref)` | The file's text at `ref`. Let a 404 `ApiError` through: the server turns it into "did you mean…". |
| `compare(ctx, from, to)` | Changed files between two commits, same shape as `diffs`. Used by re-reviews (`since`). |
| `tree(ctx, ref, folder?)` | Every file path at `ref`, or only those under `folder` (used to find `.claude/skills` at every review start, so list just that folder rather than filtering the whole repository). Return `[]` when the folder does not exist. A cut list is fine: a path it misses is looked up with `search` and `filename:<name>`. |
| `search(ctx, query, branch)` | `[{ path, line?, text? }]`, at most 30. Used by `find` to locate callers outside the diff, and with `filename:<name>` to find a file the tree missed. |

**Writing** (only ever called after the user approved the draft)

| Method | Does |
| --- | --- |
| `postFinding(ctx, snapshot, finding)` | Posts one item. `finding.replyTo` set: a reply to that thread (resolve it too when `finding.resolve`). `finding.path` set: an inline comment at `finding.line` on `finding.side` (`RIGHT` new file, `LEFT` old file) of commit `snapshot.head`; `finding.unchanged` with `finding.oldLine` marks a context line. Neither: a general comment. Return the created object; the journal records its `id`. |
| `draftProblems(snapshot, items)` | Optional. Strings that block saving a draft, e.g. GitLab refuses inline comments until its diff refs are computed. |

**CI**

| Method | Returns |
| --- | --- |
| `pipeline(ctx, review, locate)` | `{ status, sha, matchesHead, reported, running?, allowedFailures?, moreFailedJobs? }` where `status` is `none`, `running`, `success` or `failed`, and `reported` lists failed jobs `{ stage, job, status, url, cause, locations }`. Build `locations` with `locate(rawLocations, repoName)`, which maps CI paths to repository paths and marks the ones on changed lines. `cleanLog`, `failureCause`, `findLocations` and `MAX_JOBS` from `src/pipeline.js` turn a raw job log into `cause` and raw locations. Return `{ status: 'none', note }` when no CI ran. |

### A skeleton

```js
// src/hosts/bitbucket.js: Bitbucket Cloud pull requests.
import { Http } from '../http.js';
import { required } from '../config.js';

export default {
  name: 'bitbucket',
  label: 'Bitbucket',
  noun: 'pull request',
  configKeys: ['BITBUCKET_TOKEN', 'BITBUCKET_REPO'],
  configured: config => Boolean(config.BITBUCKET_TOKEN),
  defaultProject: config => config.BITBUCKET_REPO,
  parseUrl(text) {
    const match = /^https?:\/\/bitbucket\.org\/([\w.-]+\/[\w.-]+)\/pull-requests\/(\d+)/i.exec(text);
    return match && { project: match[1], number: Number(match[2]) };
  },
  client: (config, fetchImpl) => new Http('https://api.bitbucket.org/2.0', { Authorization: `Bearer ${required(config, 'BITBUCKET_TOKEN')}` }, fetchImpl),
  whoami: '/user',
  repo: project => `/repositories/${project}`,
  canResolve: true,
  searchScope: () => 'Bitbucket code search',

  async review({ api, repo, target }) {
    const raw = await api.request(`${repo}/pullrequests/${target.number}`);
    return { target, title: raw.title, description: raw.description, url: raw.links.html.href, head: raw.source.commit.hash,
      sourceBranch: raw.source.branch.name, targetBranch: raw.destination.branch.name, refs: {}, state: raw.state === 'OPEN' ? 'open' : raw.state.toLowerCase(), raw };
  },
  // ...listReviews, diffs, discussions, thread, source, compare, tree, search, postFinding, pipeline
};
```

Bitbucket returns the whole diff as one text: `splitUnifiedDiff` from `src/hunks.js` cuts it into `{ path, patch }` per file. Each patch still starts with the `diff --git` header lines: read `oldPath` and `status` from them (`rename from`, `new file mode`, `deleted file mode`) and keep the patch from its first `@@`.

## Add a ticket tracker (Linear, YouTrack…)

Trackers are smaller and live together in `src/trackers.js`:

1. Add a row to `trackerInfo`: `label`, `ids` (how its ids look, shown to the assistant) and `configured(config)`.
2. Write a function `linear(providers)` that returns the tracker interface documented at the top of the file: `search`, `read`, `loadParent`, `createTask`, `loadTask`, `updateTask`, `setStatus`, `destination`, `format` and `estimateLine`. The `jira` function is the closest example.
3. Add it to `makeTrackers`, and teach `resolveTicket` the shape of its ids (as `PROJ-123` is Jira).
4. Add its API client to `Providers.client` in `src/providers.js`, and its settings to `configKeys`.
5. Add a case to `test/trackers.test.js` with a mocked `fetch`, as the existing ones do.

## What the assistant is told

Nothing to do here: `describeSetup` in `src/instructions.js` builds one line from the registry and `trackerInfo`, for example *"Code host: Bitbucket; a bare number is a Bitbucket pull request of team/app. Tickets: Linear (…)"*. It goes into the server instructions, the tool descriptions and the templates (`{{reviews}}` and `{{ticketIds}}`), and `co-dev-review doctor` prints it. Check it there after adding a provider.

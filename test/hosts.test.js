import test from 'node:test';
import assert from 'node:assert/strict';
import { hosts } from '../src/hosts/index.js';
import { describeSetup } from '../src/instructions.js';
import { parseTarget } from '../src/target.js';
import { configKeys } from '../src/config.js';
import { Providers } from '../src/providers.js';
import { Finder } from '../src/find.js';

function github(routes) {
  const urls = [];
  const fetch = async url => { const u = new URL(url); urls.push(u.pathname); const body = routes[u.pathname]; return new Response(JSON.stringify(body ?? { message: 'Not Found' }), { status: body ? 200 : 404 }); };
  return { providers: new Providers({ GITHUB_TOKEN: 'g', GITHUB_REPO: 'o/r' }, fetch), urls };
}

// What docs/adding-a-provider.md promises: a host with these fields works everywhere else without edits.
const FIELDS = { name: 'string', label: 'string', noun: 'string', configKeys: 'object', configured: 'function', defaultProject: 'function', parseUrl: 'function', client: 'function', whoami: 'string', repo: 'function', canResolve: 'boolean', searchScope: 'function',
  listReviews: 'function', review: 'function', diffs: 'function', discussions: 'function', thread: 'function', source: 'function', compare: 'function', tree: 'function', search: 'function', postFinding: 'function', pipeline: 'function' };

test('every registered code host implements the adapter contract', () => {
  for (const [key, host] of Object.entries(hosts)) {
    for (const [field, type] of Object.entries(FIELDS)) assert.equal(typeof host[field], type, `${key}.${field} must be a ${type}`);
    assert.equal(host.name, key, 'the registry key is the host name');
    for (const configKey of host.configKeys) assert.ok(configKeys.includes(configKey), `${configKey} must be listed in config.js configKeys`);
  }
});

test('the setup line names the configured host and tracker, so the assistant does not guess', () => {
  const jira = describeSetup({ GITLAB_TOKEN: 't', GITLAB_PROJECT_ID: 'g/app', JIRA_TOKEN: 'j' });
  assert.equal(jira.line, 'Code host: GitLab; a bare number is a GitLab merge request of g/app. Tickets: Jira (issue keys such as PROJ-123).');
  assert.equal(jira.reviews, 'GitLab merge requests');
  const both = describeSetup({ GITLAB_TOKEN: 't', GITHUB_TOKEN: 'g', AZURE_DEVOPS_TOKEN: 'a', JIRA_TOKEN: 'j', TICKET_TRACKER: 'jira' });
  assert.match(both.line, /^Code host: GitLab and GitHub; a bare number is a GitLab merge request, !12 a GitLab one, #12 a GitHub one\. Tickets: Azure DevOps .*, Jira .*; a bare number goes to Jira\.$/);
  assert.match(describeSetup({ GITHUB_TOKEN: 'g', GITHUB_REPO: 'o/r' }).line, /^Code host: GitHub; a bare number is a GitHub pull request of o\/r\. Tickets: GitHub Issues/);
  assert.match(describeSetup({}).line, /No code host is configured yet.*No ticket tracker is configured\./);
});

test('targets resolve through the registry: URLs, short forms and bare numbers', () => {
  assert.deepEqual(parseTarget('https://gitlab.example.com/g/app/-/merge_requests/12'), { provider: 'gitlab', project: 'g/app', number: 12 });
  assert.deepEqual(parseTarget('https://github.com/o/r/pull/7'), { provider: 'github', project: 'o/r', number: 7 });
  assert.deepEqual(parseTarget('g/app!12'), { provider: 'gitlab', project: 'g/app', number: 12 });
  assert.deepEqual(parseTarget('o/r#7'), { provider: 'github', project: 'o/r', number: 7 });
  assert.deepEqual(parseTarget('github o/r 7'), { provider: 'github', project: 'o/r', number: 7 });
  assert.deepEqual(parseTarget('306', { GITHUB_TOKEN: 'g', GITHUB_REPO: 'o/r' }), { provider: 'github', project: 'o/r', number: 306 });
  assert.deepEqual(parseTarget('306', { GITLAB_TOKEN: 't', GITHUB_TOKEN: 'g' }), { provider: 'gitlab', number: 306 }, 'with both hosts, the first configured one takes bare numbers');
  const both = { GITLAB_TOKEN: 't', GITLAB_PROJECT_ID: 'g/app', GITHUB_TOKEN: 'g', GITHUB_REPO: 'o/r' };
  assert.deepEqual(parseTarget('#42', both), { provider: 'github', project: 'o/r', number: 42 }, '# is GitHub');
  assert.deepEqual(parseTarget('!42', both), { provider: 'gitlab', project: 'g/app', number: 42 }, '! is GitLab');
  assert.equal(parseTarget('#42', { GITLAB_TOKEN: 't' }).provider, 'gitlab', 'a prefix for a host that is not configured falls back to the default');
});

test('a target without a project reaches the adapter with the configured one', async () => {
  const { providers, urls } = github({ '/search/code': { items: [{ path: 'a.js' }] } });
  await providers.search({ provider: 'github', number: 7 }, 'useThing');
  assert.equal(urls[0], '/search/code');
  assert.equal(providers.context({ provider: 'github', number: 7 }).target.project, 'o/r');
});

test('GitHub lists one folder through its tree sha, not the whole repository', async () => {
  const { providers, urls } = github({
    '/repos/o/r/contents/.claude': [{ type: 'dir', path: '.claude/skills', sha: 'abc' }],
    '/repos/o/r/git/trees/abc': { tree: [{ type: 'tree', path: 'style' }, { type: 'blob', path: 'style/SKILL.md' }] },
  });
  assert.deepEqual(await providers.tree({ provider: 'github', project: 'o/r', number: 1 }, 'head', '.claude/skills'), ['.claude/skills/style/SKILL.md']);
  assert.deepEqual(urls, ['/repos/o/r/contents/.claude', '/repos/o/r/git/trees/abc']);
  assert.deepEqual(await github({}).providers.tree({ provider: 'github', project: 'o/r', number: 1 }, 'head', '.claude/skills'), [], 'no folder, no skills');
});

test('a path missing from a cut tree is found through the host search by file name', async () => {
  const asked = [];
  const finder = new Finder({ tree: async () => ['src/a.ts'], search: async (target, query) => { asked.push(query); return [{ path: 'packages/z/src/utils/date.ts' }, { path: 'other/date.ts' }]; } });
  assert.deepEqual(await finder.resolve({ provider: 'gitlab' }, 'h', 'z/src/utils/date.ts'), ['packages/z/src/utils/date.ts']);
  assert.deepEqual(asked, ['filename:date.ts']);
  assert.deepEqual(await finder.resolve({ provider: 'gitlab' }, 'h', 'src/a.ts'), ['src/a.ts'], 'a tree hit needs no search');
  assert.equal(asked.length, 1);
});

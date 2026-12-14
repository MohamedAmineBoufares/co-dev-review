import { Http, ApiError } from '../http.js';
import { required } from '../config.js';
import { cleanLog, failureCause, findLocations, MAX_JOBS } from '../pipeline.js';

const e = encodeURIComponent;

// GitHub pull requests. Its file and comment shapes are the ones a new host should return (docs/adding-a-provider.md).
export default {
  name: 'github',
  label: 'GitHub',
  noun: 'pull request',
  configKeys: ['GITHUB_API_URL', 'GITHUB_TOKEN', 'GITHUB_REPO'],
  configured: config => Boolean(config.GITHUB_TOKEN),
  defaultProject: config => config.GITHUB_REPO,
  // "owner/repo#12" is GitHub's own short form.
  separator: '#',
  parseUrl(text) {
    const match = /^https?:\/\/[^/]+\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i.exec(text);
    return match && { project: match[1], number: Number(match[2]) };
  },
  client: (config, fetchImpl) => new Http(config.GITHUB_API_URL || 'https://api.github.com', { Authorization: `Bearer ${required(config, 'GITHUB_TOKEN')}`, 'X-GitHub-Api-Version': '2022-11-28' }, fetchImpl),
  whoami: '/user',
  repo(project) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(project)) throw new Error('GitHub project must be owner/repository');
    return `/repos/${project.split('/').map(e).join('/')}`;
  },
  canResolve: false,
  suggestionFence: '```suggestion',
  searchScope: () => 'GitHub code search: default branch only, so code added by this PR is not indexed',

  listReviews: ({ api, repo }, page = 1) => api.request(`${repo}/pulls`, { query: { state: 'open', per_page: 50, page } }),
  async review({ api, repo, target }) {
    const raw = await api.request(`${repo}/pulls/${target.number}`);
    return { target, title: raw.title, description: raw.body, url: raw.html_url, head: raw.head.sha, sourceBranch: raw.head?.ref, targetBranch: raw.base?.ref, refs: { base_sha: raw.base.sha, head_sha: raw.head.sha }, state: raw.state, raw };
  },
  diffs: ({ api, repo, target }, page = 1) => api.request(`${repo}/pulls/${target.number}/files`, { query: { per_page: 100, page } }),
  discussions: ({ api, repo, target }, page = 1) => api.request(`${repo}/pulls/${target.number}/comments`, { query: { per_page: 100, page } }),
  thread: comment => ({ first: comment, replyTo: comment.in_reply_to_id ?? comment.id }),
  async source({ api, repo }, file, ref) {
    const raw = await api.request(`${repo}/contents/${file.split('/').map(e).join('/')}`, { query: { ref } });
    if (raw.encoding !== 'base64' || typeof raw.content !== 'string') throw new Error('File is too large, a directory, or not available as base64');
    return Buffer.from(raw.content, 'base64').toString('utf8');
  },
  compare: async ({ api, repo }, from, to) => (await api.request(`${repo}/compare/${e(from)}...${e(to)}`)).files ?? [],
  async tree({ api, repo }, ref, path) {
    const blobs = async sha => ((await api.request(`${repo}/git/trees/${e(sha)}`, { query: { recursive: 1 } })).tree ?? []).filter(x => x.type === 'blob').map(x => x.path);
    if (!path) return blobs(ref);
    // Only that folder: the whole tree of a large repository is megabytes. Its parent's listing gives the folder's tree sha.
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    let entries;
    try { entries = await api.request(`${repo}/contents${parent ? '/' + parent.split('/').map(e).join('/') : ''}`, { query: { ref } }); }
    catch (error) { if (error instanceof ApiError && error.status === 404) return []; throw error; }
    const folder = Array.isArray(entries) ? entries.find(x => x.type === 'dir' && x.path === path) : undefined;
    return folder ? (await blobs(folder.sha)).map(p => `${path}/${p}`) : [];
  },
  search: async ({ api, target }, query) => ((await api.request('/search/code', { query: { q: `${query} repo:${target.project}`, per_page: 30 } })).items ?? []).map(x => ({ path: x.path })),
  async postFinding({ api, repo, target }, snapshot, finding) {
    if (finding.replyTo) return api.request(`${repo}/pulls/${target.number}/comments/${e(finding.replyTo)}/replies`, { method: 'POST', body: { body: finding.body } });
    if (!finding.path) return api.request(`${repo}/issues/${target.number}/comments`, { method: 'POST', body: { body: finding.body } });
    return api.request(`${repo}/pulls/${target.number}/comments`, { method: 'POST', body: { body: finding.body, commit_id: snapshot.head, path: finding.path, line: finding.line, side: finding.side } });
  },

  async pipeline({ api, repo, target }, review, locate) {
    const { check_runs: runs = [] } = await api.request(`${repo}/commits/${review.head}/check-runs`, { query: { per_page: 100 } });
    if (!runs.length) return { status: 'none', sha: review.head, matchesHead: true, note: 'No checks have run on the head commit.' };
    const failed = runs.filter(run => ['failure', 'timed_out', 'startup_failure'].includes(run.conclusion));
    const running = runs.filter(run => run.status !== 'completed');
    const repoName = target.project.split('/')[1];
    const reported = [];
    for (const run of failed.slice(0, MAX_JOBS)) {
      let raw = [];
      // Annotations carry the exact file and line; the log fills in when a tool printed none.
      try {
        raw = (await api.request(`${repo}/check-runs/${run.id}/annotations`, { query: { per_page: 50 } }))
          .filter(a => a.annotation_level === 'failure' && a.path && a.path !== '.github')
          .map(a => ({ path: a.path, line: a.start_line, message: [a.title, a.message].filter(Boolean).join(': ').slice(0, 300) }));
      } catch { /* no annotations */ }
      let lines = [];
      if (run.app?.slug === 'github-actions') { try { lines = cleanLog(await api.text(`${repo}/actions/jobs/${run.id}/logs`)); } catch { /* logs expire or need Actions: read */ } }
      const summary = [run.output?.title, run.output?.summary].filter(Boolean).join(' — ');
      reported.push({ stage: run.app?.name ?? 'checks', job: run.name, status: run.conclusion, url: run.html_url,
        cause: lines.length ? failureCause(lines) : summary ? [summary.slice(0, 600)] : ['failed (no log available)'],
        locations: locate([...raw, ...findLocations(lines)], repoName) });
    }
    return {
      status: failed.length ? 'failed' : running.length ? 'running' : 'success', sha: review.head, matchesHead: true,
      reported, moreFailedJobs: Math.max(0, failed.length - MAX_JOBS) || undefined,
      running: running.map(run => run.name),
    };
  },
};

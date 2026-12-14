import { Http, ApiError } from '../http.js';
import { required } from '../config.js';
import { cleanLog, failureCause, findLocations, MAX_JOBS } from '../pipeline.js';

const e = encodeURIComponent;

// GitLab merge requests. docs/adding-a-provider.md describes every field; github.js is the other example.
export default {
  name: 'gitlab',
  label: 'GitLab',
  noun: 'merge request',
  configKeys: ['GITLAB_URL', 'GITLAB_TOKEN', 'GITLAB_PROJECT_ID'],
  configured: config => Boolean(config.GITLAB_TOKEN),
  defaultProject: config => config.GITLAB_PROJECT_ID,
  // "group/app!12" is GitLab's own short form.
  separator: '!',
  parseUrl(text) {
    const match = /^https?:\/\/[^/]+\/(.+?)\/-\/merge_requests\/(\d+)/i.exec(text);
    return match && { project: decodeURIComponent(match[1]), number: Number(match[2]) };
  },
  client: (config, fetchImpl) => new Http((config.GITLAB_URL || 'https://gitlab.com').replace(/\/$/, '') + '/api/v4', { 'PRIVATE-TOKEN': required(config, 'GITLAB_TOKEN') }, fetchImpl),
  whoami: '/user',
  repo: project => `/projects/${e(project)}`,
  canResolve: true,
  // -0+0 is GitLab's "this line only".
  suggestionFence: '```suggestion:-0+0',
  searchScope: branch => `GitLab search on ${branch}`,

  listReviews: ({ api, repo }, page = 1) => api.request(`${repo}/merge_requests`, { query: { state: 'opened', per_page: 50, page } }),
  async review({ api, repo, target }) {
    const raw = await api.request(`${repo}/merge_requests/${target.number}`);
    // GitLab already says how the head pipeline went; no extra call.
    const pipeline = raw.head_pipeline ? { status: raw.head_pipeline.status, sha: raw.head_pipeline.sha } : undefined;
    return { target, title: raw.title, description: raw.description, url: raw.web_url, head: raw.sha, sourceBranch: raw.source_branch, targetBranch: raw.target_branch, refs: raw.diff_refs, state: raw.state, pipeline, raw };
  },
  diffs: ({ api, repo, target }, page = 1) => api.request(`${repo}/merge_requests/${target.number}/diffs`, { query: { per_page: 100, page } }),
  discussions: ({ api, repo, target }, page = 1) => api.request(`${repo}/merge_requests/${target.number}/discussions`, { query: { per_page: 100, page } }),
  // The first real note of a thread, and the id a reply is posted to.
  thread: discussion => ({ first: discussion.notes?.find(note => !note.system), replyTo: discussion.id }),
  async source({ api, repo }, file, ref) {
    const raw = await api.request(`${repo}/repository/files/${e(file)}`, { query: { ref } });
    if (raw.encoding !== 'base64' || typeof raw.content !== 'string') throw new Error('File is too large, a directory, or not available as base64');
    return Buffer.from(raw.content, 'base64').toString('utf8');
  },
  compare: async ({ api, repo }, from, to) => (await api.request(`${repo}/repository/compare`, { query: { from, to } })).diffs ?? [],
  // GitLab pages its tree, so a very large repository is cut at 3000 files.
  async tree({ api, repo }, ref, path) {
    const paths = [];
    for (let page = 1; page <= 30; page++) {
      let batch;
      try { batch = await api.request(`${repo}/repository/tree`, { query: { ref, recursive: true, per_page: 100, page, ...(path ? { path } : {}) } }); }
      catch (error) { if (path && error instanceof ApiError && error.status === 404) return []; throw error; }
      paths.push(...batch.filter(x => x.type === 'blob').map(x => x.path));
      if (batch.length < 100) break;
    }
    return paths;
  },
  search: async ({ api, repo }, query, ref) => (await api.request(`${repo}/search`, { query: { scope: 'blobs', search: query, ref, per_page: 30 } })).map(x => ({ path: x.path, line: x.startline, text: String(x.data ?? '').trim().slice(0, 300) })),
  // GitLab computes diff refs asynchronously; an inline comment needs all three.
  draftProblems: (snapshot, items) => (items.some(x => x.path) && (!snapshot.refs?.base_sha || !snapshot.refs?.start_sha || snapshot.refs.head_sha !== snapshot.head) ? ['GitLab diff refs are unavailable or still being calculated; retry in a moment'] : []),
  async postFinding({ api, repo, target }, snapshot, finding) {
    if (finding.replyTo) {
      const thread = `${repo}/merge_requests/${target.number}/discussions/${e(finding.replyTo)}`;
      const note = await api.request(`${thread}/notes`, { method: 'POST', body: { body: finding.body } });
      // The reply is posted either way; a failed resolve is reported, not retried, so the reply is never doubled.
      if (finding.resolve) { try { await api.request(thread, { method: 'PUT', body: { resolved: true } }); } catch { note.warning = 'Reply posted, but the thread could not be resolved'; } }
      return note;
    }
    // GitLab wants both line numbers for an unchanged line and exactly one for a changed line.
    const lines = finding.unchanged ? { old_line: finding.oldLine, new_line: finding.line } : { [finding.side === 'LEFT' ? 'old_line' : 'new_line']: finding.line };
    const position = finding.path ? { position_type: 'text', base_sha: snapshot.refs.base_sha, start_sha: snapshot.refs.start_sha, head_sha: snapshot.head, old_path: finding.oldPath || finding.path, new_path: finding.path, ...lines } : undefined;
    return api.request(`${repo}/merge_requests/${target.number}/discussions`, { method: 'POST', body: { body: finding.body, ...(position ? { position } : {}) } });
  },

  async pipeline({ api, repo, target }, review, locate) {
    const pipelines = await api.request(`${repo}/merge_requests/${target.number}/pipelines`, { query: { per_page: 20 } });
    const pick = pipelines.find(p => p.sha === review.head) ?? pipelines[0];
    if (!pick) return { status: 'none', note: 'No pipeline has run for this merge request.' };
    const repoName = /\/([^/]+)\/-\/merge_requests\//.exec(review.url ?? '')?.[1];
    const jobsOf = async id => api.request(`${repo}/pipelines/${id}/jobs`, { query: { per_page: 100 } });
    let jobs = await jobsOf(pick.id);
    // Child pipelines (trigger jobs) are where monorepos usually run their per-application stages.
    try {
      for (const bridge of await api.request(`${repo}/pipelines/${pick.id}/bridges`, { query: { per_page: 100 } })) {
        const child = bridge.downstream_pipeline;
        // Only child pipelines of this project: a multi-project trigger lives in a repository this review is not about.
        if (bridge.status !== 'failed' || !child?.id || (child.project_id && pick.project_id && child.project_id !== pick.project_id)) continue;
        jobs = jobs.concat((await jobsOf(child.id)).map(job => ({ ...job, stage: `${bridge.name} › ${job.stage}` })));
      }
    } catch { /* no bridges endpoint or no access: the parent pipeline still reports */ }
    const failed = jobs.filter(job => job.status === 'failed');
    const required = failed.filter(job => !job.allow_failure);
    const reported = [];
    for (const job of required.slice(0, MAX_JOBS)) {
      let lines = [];
      try { lines = cleanLog(await api.text(`${repo}/jobs/${job.id}/trace`)); } catch { /* the job header still says which stage failed */ }
      reported.push({ stage: job.stage, job: job.name, status: job.status, failureReason: job.failure_reason, url: job.web_url, durationS: job.duration ? Math.round(job.duration) : undefined,
        cause: lines.length ? failureCause(lines) : [`${job.failure_reason ?? 'failed'} (log unavailable)`], locations: locate(findLocations(lines), repoName) });
    }
    return {
      status: pick.status, id: pick.id, sha: pick.sha, matchesHead: pick.sha === review.head, url: pick.web_url, ref: pick.ref,
      reported, moreFailedJobs: Math.max(0, required.length - MAX_JOBS) || undefined,
      allowedFailures: failed.filter(job => job.allow_failure).map(job => `${job.stage}/${job.name}`),
      running: jobs.filter(job => ['running', 'pending', 'created'].includes(job.status)).map(job => `${job.stage}/${job.name}`),
    };
  },
};

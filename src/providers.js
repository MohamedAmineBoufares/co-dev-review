import { Http, ApiError } from './http.js';
import { required } from './config.js';
import { hosts, hostOf } from './hosts/index.js';

const e = encodeURIComponent;
// Code hosts (GitLab, GitHub, ...) live in src/hosts; trackers and Sonar are reached through client() below.
export class Providers {
  constructor(config, fetchImpl) { this.config = config; this.fetch = fetchImpl; }
  host(target) { return hostOf(target); }
  // What a host adapter's methods receive. The project is filled in, so adapters never see { provider, number } alone.
  context(target) {
    return { api: this.client(target.provider), repo: this.repo(target), target: { ...target, project: target.project || this.host(target).defaultProject(this.config) }, config: this.config };
  }
  destination(target) { return target ? this.client(target.provider).base + this.repo(target) : this.client('azure').base + '/' + this.azureProject(); }
  client(provider) {
    const c = this.config;
    if (hosts[provider]) return hosts[provider].client(c, this.fetch);
    if (provider === 'azure') return new Http(required(c, 'AZURE_DEVOPS_ORG_URL'), { Authorization: `Basic ${Buffer.from(':' + required(c, 'AZURE_DEVOPS_TOKEN')).toString('base64')}` }, this.fetch);
    // Jira Cloud authenticates with email + API token (Basic); Server/Data Center with a personal access token (Bearer).
    if (provider === 'jira') return new Http(required(c, 'JIRA_URL').replace(/\/$/, ''), { Authorization: c.JIRA_EMAIL ? `Basic ${Buffer.from(`${c.JIRA_EMAIL}:${required(c, 'JIRA_TOKEN')}`).toString('base64')}` : `Bearer ${required(c, 'JIRA_TOKEN')}` }, this.fetch);
    if (provider === 'sonar') return new Http(c.SONAR_URL || 'https://sonarcloud.io', { Authorization: `Bearer ${required(c, 'SONAR_TOKEN')}` }, this.fetch);
    throw new Error('Unsupported provider');
  }
  repo(target) {
    const host = this.host(target);
    const project = target.project || host.defaultProject(this.config);
    if (!project) throw new Error(`A repository/project identifier is required: pass the ${host.noun} URL, or set ${host.configKeys.find(key => /PROJECT|REPO/.test(key))}`);
    return host.repo(project);
  }
  listReviews(target, page = 1) { return this.host(target).listReviews(this.context(target), page); }
  review(target) { return this.host(target).review(this.context(target)); }
  diffs(target, page = 1) { return this.host(target).diffs(this.context(target), page); }
  discussions(target, page = 1) { return this.host(target).discussions(this.context(target), page); }
  async source(target, file, ref) {
    if (file.split('/').some(x => x === '..' || x === '.') || file.startsWith('/')) throw new Error('File path must be repository-relative without traversal');
    try { return { file, ref, content: await this.host(target).source(this.context(target), file, ref) }; }
    catch (error) {
      // One call in eight asked for a file the API did not have; notFound lets the caller look the name up in the tree.
      if (error instanceof ApiError && error.status === 404) throw Object.assign(new Error(`No file ${file} at ${String(ref).slice(0, 12)}. Deleted files have none at the head; step=find with path lists the paths that exist.`), { notFound: true });
      throw error;
    }
  }
  // What changed between two commits of a review: the diff of a re-review.
  compare(target, from, to) { return this.host(target).compare(this.context(target), from, to); }
  // Every file path at a commit, or under one folder of it.
  tree(target, ref, path) { return this.host(target).tree(this.context(target), ref, path); }
  search(target, query, ref) { return this.host(target).search(this.context(target), query, ref); }
  postFinding(target, snapshot, finding) { return this.host(target).postFinding(this.context(target), snapshot, finding); }
  azureProject() { return e(required(this.config, 'AZURE_DEVOPS_PROJECT')); }
  async ticket(id) {
    return this.client('azure').request(`/${this.azureProject()}/_apis/wit/workitems/${id}`, { query: { '$expand': 'all', 'api-version': '7.1' } });
  }
  async ticketComments(id, continuationToken) {
    return this.client('azure').request(`/${this.azureProject()}/_apis/wit/workItems/${id}/comments`, { query: { 'api-version': '7.1-preview.4', '$top': 100, continuationToken } });
  }
  async queryTickets(wiql) {
    return this.client('azure').request(`/${this.azureProject()}/_apis/wit/wiql`, { method: 'POST', query: { 'api-version': '7.1' }, body: { query: wiql } });
  }
  async runSavedQuery(queryId) {
    return this.client('azure').request(`/${this.azureProject()}/_apis/wit/wiql/${e(queryId)}`, { query: { 'api-version': '7.1' } });
  }
  async ticketsByIds(ids) {
    if (!ids.length) return { value: [] };
    const fields = ['System.Id', 'System.Title', 'System.WorkItemType', 'System.State', 'System.AssignedTo', 'System.Tags', 'System.AreaPath', 'System.IterationPath', 'System.ChangedDate'];
    return this.client('azure').request(`/${this.azureProject()}/_apis/wit/workitems`, { query: { ids: ids.join(','), fields: fields.join(','), 'api-version': '7.1' } });
  }
  async createTask(parent, task) {
    const body = [
      { op: 'add', path: '/fields/System.Title', value: task.title },
      { op: 'add', path: '/fields/System.Description', value: task.description },
      { op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Hierarchy-Reverse', url: `${this.config.AZURE_DEVOPS_ORG_URL.replace(/\/$/, '')}/_apis/wit/workItems/${parent.id}` } },
    ];
    for (const key of ['System.AreaPath', 'System.IterationPath']) if (parent.fields[key]) body.push({ op: 'add', path: `/fields/${key}`, value: parent.fields[key] });
    if (task.estimatedHours !== undefined) {
      body.push({ op: 'add', path: '/fields/Microsoft.VSTS.Scheduling.OriginalEstimate', value: task.estimatedHours });
      body.push({ op: 'add', path: '/fields/Microsoft.VSTS.Scheduling.RemainingWork', value: task.estimatedHours });
    }
    const assignedTo = task.assignedTo || this.config.AZURE_DEVOPS_ASSIGNEE;
    if (assignedTo) body.push({ op: 'add', path: '/fields/System.AssignedTo', value: assignedTo });
    return this.client('azure').request(`/${this.azureProject()}/_apis/wit/workitems/$Task`, { method: 'POST', contentType: 'application/json-patch+json', query: { 'api-version': '7.1' }, body });
  }
  async taskStates(type) {
    return (await this.client('azure').request(`/${this.azureProject()}/_apis/wit/workitemtypes/${e(type)}/states`, { query: { 'api-version': '7.1' } })).value ?? [];
  }
  async taskFields(type) {
    return (await this.client('azure').request(`/${this.azureProject()}/_apis/wit/workitemtypes/${e(type)}/fields`, { query: { 'api-version': '7.1' } })).value ?? [];
  }
  // The rev test refuses the write when someone changed the work item since it was read.
  async updateTicket(id, rev, fields) {
    const body = [{ op: 'test', path: '/rev', value: rev }, ...Object.entries(fields).map(([key, value]) => ({ op: 'add', path: `/fields/${key}`, value }))];
    return this.client('azure').request(`/${this.azureProject()}/_apis/wit/workitems/${id}`, { method: 'PATCH', contentType: 'application/json-patch+json', query: { 'api-version': '7.1' }, body });
  }
  async sonar(kind, { project, pullRequest, branch, page = 1 }) {
    if (pullRequest && branch) throw new Error('Choose pullRequest or branch, not both');
    const key = project || required(this.config, 'SONAR_PROJECT_KEY');
    const scope = { pullRequest, branch };
    const routes = {
      metrics: ['/api/measures/component', { component: key, metricKeys: 'bugs,vulnerabilities,code_smells,coverage,duplicated_lines_density,new_coverage,new_duplicated_lines_density,security_hotspots', ...scope }],
      gate: ['/api/qualitygates/project_status', { projectKey: key, ...scope }],
      issues: ['/api/issues/search', { componentKeys: key, resolved: false, p: page, ps: 100, ...scope }],
      hotspots: ['/api/hotspots/search', { projectKey: key, p: page, ps: 100, ...scope }],
    };
    return this.client('sonar').request(routes[kind][0], { query: routes[kind][1] });
  }
  async sonarRule(key) { return this.client('sonar').request('/api/rules/show', { query: { key } }); }
}

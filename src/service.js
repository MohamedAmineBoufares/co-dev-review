import { Store, digest } from './store.js';
import { Providers } from './providers.js';
import { ledger, resolveCoverage, anchorContext, changedPaths, findChangedLine, hunkAt } from './hunks.js';
import { suggestRubrics } from './rubrics.js';
import { makeTrackers, resolveTicket, snapshotChanged } from './trackers.js';
import { compactDiscussions, keepTiming } from './compact.js';
import { hostOf } from './hosts/index.js';

// Lines a comment can land on: added (RIGHT) and deleted (LEFT) ones, plus the unchanged lines shown in a hunk
// (CONTEXT, new line number to old), which providers accept as long as they are inside the diff.
export function anchors(patch = '') {
  let oldLine = 0, newLine = 0;
  let active = false;
  const left = new Set(), right = new Set(), context = new Map();
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { active = true; oldLine = Number(hunk[1]); newLine = Number(hunk[2]); continue; }
    if (!active) continue;
    if (line.startsWith('+')) right.add(newLine++);
    else if (line.startsWith('-')) left.add(oldLine++);
    else if (line.startsWith(' ')) context.set(newLine++, oldLine++);
  }
  return { LEFT: left, RIGHT: right, CONTEXT: context };
}
const pathOf = file => file.new_path || file.filename || file.path;
const isOpen = review => ['opened', 'open'].includes(review.state);
// One error naming everything wrong: a draft that fails three checks should cost one retry, not three.
function failWith(problems) {
  if (problems.length === 1) throw new Error(problems[0]);
  if (problems.length) throw new Error(`${problems.length} problems; fix them all in one call:\n${problems.map((x, i) => `${i + 1}. ${x}`).join('\n')}`);
}

export class Service {
  constructor(config, { providers = new Providers(config), store = new Store(), trackers = makeTrackers(providers), routeRubrics = paths => suggestRubrics(paths).rubrics } = {}) { this.providers = providers; this.store = store; this.trackers = trackers; this.routeRubrics = routeRubrics; }
  // Tasks belong to whichever tracker holds the parent ticket; drafts saved before trackers existed are Azure.
  tracker(draft) { return this.trackers[draft.tracker ?? 'azure']; }
  destinationOf(draft) { return draft.kind === 'review' ? this.providers.destination(draft.target) : this.tracker(draft).destination(draft.parent); }
  withProject(target) { return { ...target, project: target.project || hostOf(target).defaultProject(this.providers.config ?? {}) }; }
  async allDiffs(target) {
    const files = [];
    for (let page = 1; page <= 30; page++) {
      const batch = await this.providers.diffs(target, page);
      files.push(...batch);
      if (batch.length < 100) return files;
    }
    throw new Error('Diff exceeds 3000-file limit; review a smaller change');
  }
  async openReview(target) {
    const snapshot = await this.providers.review(target);
    if (!isOpen(snapshot)) throw new Error('Review is not open');
    if (!snapshot.head) throw new Error('Review has no head commit');
    return snapshot;
  }
  async reviewDraft({ target, language, items, coverage = [], rubricsApplied = [], rubricsSkipped = [] }) {
    target = this.withProject(target);
    const snapshot = await this.openReview(target);
    const problems = [];
    const files = await this.allDiffs(target);
    const entries = ledger(files);
    // The skill says to load every routed rubric; a declared list that leaves some out is how a review
    // quietly loses its correctness or complexity pass. Each one is applied, or skipped with a reason the approver sees.
    const routed = [...new Set(this.routeRubrics(changedPaths(files)).map(r => r.skill).filter(Boolean))];
    const accounted = new Set([...rubricsApplied, ...rubricsSkipped.map(x => x.name)]);
    const missing = routed.filter(skill => !accounted.has(skill));
    if (missing.length) problems.push(`Rubrics routed for this change but neither applied nor skipped: ${missing.join(', ')}. Load each skill (or fetch it with step=rubric), review the change against it, and list it in rubricsApplied; or declare it in rubricsSkipped with a reason.`);
    const host = hostOf(target);
    problems.push(...(host.draftProblems?.(snapshot, items) ?? []));
    const findingIds = [];
    for (const item of items) {
      if (!item.path) {
        if (item.suggestion !== undefined) problems.push('A suggestion replaces a line, so it needs an inline comment: give path and lineText');
        continue;
      }
      let file = files.find(f => pathOf(f) === item.path);
      if (!file) {
        // A path typed from memory: same file name, wrong root or case.
        const wanted = item.path.toLowerCase();
        const close = files.filter(f => { const have = String(pathOf(f)).toLowerCase(); return have === wanted || have.endsWith('/' + wanted) || wanted.endsWith('/' + have); });
        if (close.length === 1) { file = close[0]; item.path = pathOf(file); }
      }
      const patch = file?.diff ?? file?.patch;
      if (!file || file.too_large || file.collapsed || !patch) { problems.push(`No diff available for ${item.path}: comment on a file of this change, or make it a general comment (no path) naming the file`); continue; }
      if (item.lineText) {
        const found = findChangedLine(patch, item.side, item.lineText, item.line);
        if (found.error) { problems.push(`Cannot anchor on ${item.path}: ${found.error}`); continue; }
        if (item.line && item.line !== found.line) item.lineCorrectedFrom = item.line;
        item.line = found.line;
        if (found.unchanged) Object.assign(item, { unchanged: true, oldLine: found.oldLine, side: 'RIGHT' });
      } else {
        const valid = anchors(patch);
        if (item.side === 'RIGHT' && !valid.RIGHT.has(item.line) && valid.CONTEXT.has(item.line)) Object.assign(item, { unchanged: true, oldLine: valid.CONTEXT.get(item.line) });
        else if (!valid[item.side].has(item.line)) { problems.push(`Invalid or unavailable changed-line anchor: ${item.path}:${item.line} is not a line of the diff. Anchor with lineText, the exact text of a line shown in the patch.`); continue; }
      }
      if (item.suggestion !== undefined) {
        if (item.side !== 'RIGHT') { problems.push(`A suggestion replaces a line of the new file; ${item.path}:${item.line} is anchored on a removed line`); continue; }
        // The block the author applies with one click.
        item.body += `\n\n${host.suggestionFence ?? '```suggestion'}\n${item.suggestion}\n\`\`\``;
      }
      const oldPath = file.old_path ?? file.oldPath;
      if (oldPath) item.oldPath = oldPath;
      findingIds.push(hunkAt(entries, item.path, item.side, item.line));
    }
    // A review that never looked at part of the diff is the most common way findings are missed.
    const covered = resolveCoverage(entries, coverage, findingIds);
    problems.push(...covered.problems);
    failWith(problems);
    // A second reviewer repeating an open thread is noise the approver should see before posting.
    try {
      const open = compactDiscussions(await this.providers.discussions(target, 1)).filter(d => d.resolved !== true).map(d => d.notes?.[0] ?? d).filter(n => n.path && n.line);
      for (const item of items.filter(x => x.path)) {
        const near = open.find(n => n.path === item.path && Math.abs(n.line - item.line) <= 3);
        if (near) item.nearExisting = `${near.author ?? 'someone'} at line ${near.line}: ${String(near.body).replace(/\s+/g, ' ').slice(0, 120)}`;
      }
    } catch { /* the duplicate check is a courtesy; the draft does not depend on it */ }
    const current = await this.providers.review(target);
    if (current.head !== snapshot.head) throw new Error('Review changed while loading diffs; retry');
    return this.store.create({ kind: 'review', language, target, destination: this.providers.destination(target),
      snapshot: { head: snapshot.head, refs: snapshot.refs, title: snapshot.title, url: snapshot.url },
      coverage: { hunkCount: entries.length, claims: coverage, summary: covered.summary, bulk: covered.bulk }, rubricsApplied, rubricsSkipped,
      // Captured now so approval can show the code a comment lands on, without a second fetch.
      items: items.map(({ lineText, suggestion, ...x }, i) => ({ ...x, id: `R${i + 1}`, context: x.path ? anchorContext(files, x.path, x.line, x.side) : undefined })) });
  }
  // Replies to existing threads, for the author answering a review. Same draft, approval and journal as comments.
  async replyDraft({ target, language, replies }) {
    target = this.withProject(target);
    const snapshot = await this.openReview(target);
    const host = hostOf(target);
    const threads = [];
    for (let page = 1; page <= 5; page++) {
      const batch = await this.providers.discussions(target, page);
      threads.push(...batch);
      if (batch.length < 100) break;
    }
    const problems = [];
    const items = replies.map((reply, i) => {
      const thread = threads.find(t => String(t.id) === String(reply.threadId));
      if (!thread) { problems.push(`Unknown thread ${reply.threadId}: use the id of a discussion returned by step=read`); return null; }
      if (reply.resolve && !host.canResolve) { problems.push(`Thread ${reply.threadId}: ${host.label} threads cannot be resolved through this API; reply, and resolve it in the browser`); return null; }
      const { first, replyTo } = host.thread(thread);
      return { id: `R${i + 1}`, severity: 'reply', body: reply.body, replyTo: String(replyTo), resolve: reply.resolve || undefined,
        thread: { author: first?.author?.username ?? first?.user?.login, path: first?.position?.new_path ?? first?.path, line: first?.position?.new_line ?? first?.line, said: String(first?.body ?? '').replace(/\s+/g, ' ').slice(0, 200) } };
    });
    failWith(problems);
    return this.store.create({ kind: 'review', language, target, destination: this.providers.destination(target), snapshot: { head: snapshot.head, refs: snapshot.refs, title: snapshot.title, url: snapshot.url }, items });
  }
  async taskDraft({ parentId, tracker, language, items }) {
    const ref = resolveTicket(this.providers.config ?? {}, parentId, tracker);
    const parent = await this.trackers[ref.tracker].loadParent(ref);
    return this.store.create({ kind: 'tasks', tracker: ref.tracker, language, destination: this.trackers[ref.tracker].destination(parent), parent, items: items.map((x, i) => ({ ...x, id: `T${i + 1}` })) });
  }
  // Corrected texts for a ticket's existing tasks, and the approval that lets track() move them while the work goes on.
  async updateDraft({ ticketId, tracker, language, updates }) {
    const config = this.providers.config ?? {};
    const ref = resolveTicket(config, ticketId, tracker);
    const api = this.trackers[ref.tracker];
    const parent = await api.loadParent(ref);
    const problems = [];
    const items = [];
    for (const { taskId, title, description, reason } of updates) {
      try {
        const task = await api.loadTask(parent, resolveTicket(config, taskId, ref.tracker));
        if (items.some(x => x.taskId === task.id)) throw new Error(`${taskId} is listed twice`);
        if ((title || description) && !reason) throw new Error(`${taskId}: say in reason what is wrong with the current text`);
        items.push({ id: `T${items.length + 1}`, taskId: task.id, title: title ?? task.title, description: description && keepTiming(task.description, description), reason,
          before: { title: task.title, description: task.description, state: task.state } });
      } catch (error) { problems.push(error.message); }
    }
    failWith(problems);
    return this.store.create({ kind: 'updates', tracker: ref.tracker, language, destination: api.destination(parent), parent, items });
  }
  loadDraftTask(draft, item) {
    return this.tracker(draft).loadTask(draft.parent, resolveTicket(this.providers.config ?? {}, item.taskId, draft.tracker));
  }
  async applyUpdate(draft, item, task) {
    if (item.title !== item.before.title || item.description !== undefined) await this.tracker(draft).updateTask(task, item);
    return { id: task.id, url: task.web_url };
  }
  // Moves one approved task. Time is what passed since it was started, unless the caller knows better.
  // One at a time: an assistant starting two tasks sends both calls at once, and they share one draft.
  track(id, change) {
    const run = () => this.trackOne(id, change);
    return (this.tracking = (this.tracking ?? Promise.resolve()).then(run, run));
  }
  async trackOne(id, { itemId, status, spentHours, state }) {
    if (spentHours !== undefined && status !== 'done') throw new Error('spentHours goes with status "done"');
    return this.store.withLock(id, async () => {
      const draft = await this.store.read(id);
      const approval = await this.store.approved(draft);
      const item = draft.items.find(x => x.id === itemId);
      if (!item || !approval.selectedIds.includes(itemId)) throw new Error(`The user did not approve updates to ${itemId}`);
      if (draft.destination !== this.destinationOf(draft)) throw new Error('Destination configuration changed. Create and approve a fresh draft.');
      const journal = await this.store.journal(id);
      const entry = journal[itemId];
      if (entry?.state !== 'posted') throw new Error(`${itemId} is approved but not applied yet. Use step=publish first.`);
      const now = Date.now();
      const hours = status !== 'done' ? undefined : spentHours ?? (entry.startedAt && Math.max(0.01, Number(((now - Date.parse(entry.startedAt)) / 3600000).toFixed(2))));
      // Saved first: the work has started even when the tracker refuses the state.
      if (status === 'in-progress' && !entry.startedAt) {
        entry.startedAt = new Date(now).toISOString();
        await this.store.saveJournal(id, journal);
      }
      const result = await this.tracker(draft).setStatus(await this.loadDraftTask(draft, item), status, { hours, state, language: draft.language });
      entry.status = result.state;
      await this.store.saveJournal(id, journal);
      return { itemId, taskId: item.taskId, ...result, ...(status === 'done' && hours === undefined ? { note: 'No time logged: the task was never marked in-progress. Pass spentHours if the user gives it.' } : {}) };
    });
  }
  async publish(id) {
    return this.store.withLock(id, async () => {
      const draft = await this.store.read(id);
      const approval = await this.store.approved(draft);
      if (draft.destination !== this.destinationOf(draft)) throw new Error('Destination configuration changed. Create and approve a fresh draft.');
      const journal = await this.store.journal(id);
      for (const item of draft.items.filter(x => approval.selectedIds.includes(x.id))) {
        if (journal[item.id]?.state === 'posted') continue;
        if (journal[item.id]) throw new Error(`Item ${item.id} has an uncertain previous attempt. Inspect the provider and reconcile using the local CLI before retrying.`);
        let task;
        if (draft.kind === 'updates') {
          task = await this.loadDraftTask(draft, item);
          if (task.title !== item.before.title || task.description !== item.before.description) throw new Error(`Task ${item.taskId} was edited since the draft. Create and approve a fresh draft.`);
        } else if (draft.kind === 'review') {
          const current = await this.providers.review(draft.target);
          if (current.head !== draft.snapshot.head || !['opened', 'open'].includes(current.state)) throw new Error('PR/MR changed or closed since draft creation. Create and approve a fresh draft.');
        } else {
          const ref = resolveTicket(this.providers.config ?? {}, draft.parent.id, draft.tracker ?? 'azure');
          const current = await this.tracker(draft).loadParent(ref);
          if (snapshotChanged(draft.parent, current)) throw new Error('Parent ticket changed. Create and approve a fresh task draft.');
        }
        journal[item.id] = { state: 'attempting', at: new Date().toISOString() };
        await this.store.saveJournal(id, journal);
        try {
          const result = draft.kind === 'review' ? await this.providers.postFinding(draft.target, draft.snapshot, item) : task ? await this.applyUpdate(draft, item, task) : await this.tracker(draft).createTask(draft.parent, item);
          journal[item.id] = { state: 'posted', remoteId: result.id, url: result.web_url || result.html_url || result.url, at: new Date().toISOString(), ...(result.warning ? { warning: result.warning } : {}) };
          await this.store.saveJournal(id, journal);
        } catch (error) {
          journal[item.id] = { state: 'uncertain', at: new Date().toISOString() };
          await this.store.saveJournal(id, journal);
          throw error;
        }
      }
      return { draftId: id, journal };
    });
  }
}

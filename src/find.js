// Paths that read like the one asked for. Import aliases and wrong roots are the usual cause of a miss:
// "@/utils/date" or "componentslibrary/src/utils/date.ts" for applications/componentsLibrary/src/utils/date.ts.
export function matchPaths(paths, wanted) {
  const want = String(wanted).replaceAll('\\', '/').replace(/^(\.{0,2}\/|@\/|~\/)+/, '').toLowerCase();
  const lower = paths.map(path => [path, path.toLowerCase()]);
  const extensionless = !/\.\w+$/.test(want);
  const parts = want.split('/');
  for (let i = 0; i < parts.length; i++) {
    const tail = parts.slice(i).join('/');
    const hits = lower.filter(([, have]) => {
      if (have === tail || have.endsWith('/' + tail)) return true;
      if (!extensionless) return false;
      const bare = have.replace(/\.\w+$/, '');
      return bare === tail || bare.endsWith('/' + tail) || bare.endsWith('/' + tail + '/index');
    });
    if (hits.length) return hits.map(([path]) => path);
  }
  return [];
}

// Finds files and text at the review head through the host's API.
export class Finder {
  constructor(providers) { this.providers = providers; this.cache = new Map(); }
  async paths(target, ref) {
    const key = `${target.provider}:${target.project ?? ''}:${ref}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const paths = await this.providers.tree(target, ref);
    if (this.cache.size > 20) this.cache.clear();
    this.cache.set(key, paths);
    return paths;
  }
  async resolve(target, ref, wanted) {
    const hits = matchPaths(await this.paths(target, ref), wanted);
    if (hits.length) return hits;
    // A large repository's tree is cut (GitLab stops at 3000 entries), so ask the host's search for the file name.
    // shortcut: an extensionless alias ("@/utils/date") only matches where the host's filename: search does prefixes; list paths with step=find if that bites.
    const name = String(wanted).replaceAll('\\', '/').split('/').pop();
    if (!name) return [];
    const found = await this.providers.search(target, `filename:${name}`, ref).catch(() => []);
    return matchPaths([...new Set(found.map(x => x.path))], wanted);
  }
  async find(target, review, { query, path }) {
    const result = { head: review.head };
    if (path) {
      const all = await this.resolve(target, review.head, path);
      result.paths = all.slice(0, 40);
      if (all.length > 40) result.morePaths = all.length - 40;
    }
    if (query) {
      result.matches = await this.providers.search(target, query, review.sourceBranch);
      result.source = this.providers.host(target).searchScope(review.sourceBranch);
    }
    return result;
  }
}

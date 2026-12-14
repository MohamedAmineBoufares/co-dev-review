import gitlab from './gitlab.js';
import github from './github.js';

// The code hosts review_work can review. To add one (Bitbucket, Gitea, Azure Repos...), write a file like
// github.js and list it here; docs/adding-a-provider.md says what each field must return.
// Order matters only when several are configured: a bare MR/PR number goes to the first configured one.
export const hosts = { gitlab, github };
export const hostNames = Object.keys(hosts);

export function defaultHost(config) {
  return Object.values(hosts).find(host => host.configured(config)) ?? gitlab;
}

export function hostOf(target) {
  const host = hosts[target?.provider];
  if (!host) throw new Error(`Unknown code host "${target?.provider}". Supported: ${hostNames.join(', ')}`);
  return host;
}

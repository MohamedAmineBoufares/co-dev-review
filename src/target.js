import { hosts, hostNames, defaultHost } from './hosts/index.js';

// Models paste what the user gave them: a URL, "!306", "owner/repo#12", or a bare number.
// Accepting those removes a whole class of rejected first calls.
export const defaultProvider = config => defaultHost(config).name;

const separators = Object.values(hosts).map(host => host.separator).filter(Boolean).map(s => s.replace(/[\\\]^-]/g, '\\$&')).join('');
const SHORT = new RegExp(`^(?:(${hostNames.join('|')})\\s+)?([\\w.-]+(?:\\/[\\w.-]+)+)\\s*([${separators}\\s])\\s*(\\d+)$`, 'i');

export function parseTarget(value, config = {}) {
  if (value === undefined || value === null) return value;
  if (typeof value === 'number' || (typeof value === 'string' && /^\s*[!#]?\d+\s*$/.test(value))) {
    // "!12" is GitLab's form and "#12" GitHub's: the prefix names the host when that host is configured.
    const prefix = /^\s*([!#])/.exec(String(value))?.[1];
    const host = Object.values(hosts).find(h => prefix && h.separator === prefix && h.configured(config)) ?? defaultHost(config);
    const project = host.defaultProject(config);
    return { provider: host.name, ...(project ? { project } : {}), number: Number(String(value).replace(/[^\d]/g, '')) };
  }
  if (typeof value === 'string') {
    const text = value.trim();
    for (const host of Object.values(hosts)) {
      const found = host.parseUrl(text);
      if (found) return { provider: host.name, ...found };
    }
    const short = SHORT.exec(text);
    if (short) {
      const bySeparator = Object.values(hosts).find(host => host.separator === short[3])?.name;
      return { provider: (short[1] ?? bySeparator ?? defaultProvider(config)).toLowerCase(), project: short[2], number: Number(short[4]) };
    }
    try { return parseTarget(JSON.parse(text), config); } catch { return value; }
  }
  if (typeof value === 'object') {
    const number = typeof value.number === 'string' && /^\d+$/.test(value.number.trim()) ? Number(value.number) : value.number;
    return { ...value, provider: typeof value.provider === 'string' ? value.provider.toLowerCase() : defaultProvider(config), number };
  }
  return value;
}

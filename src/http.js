export class ApiError extends Error {
  constructor(status, method, details = []) {
    const base = `Remote API returned HTTP ${status} for ${method}.`;
    super(details.length ? `${base} The server said: ${details.join('; ')}` : `${base} Check access, identifiers, and provider configuration.`);
    this.status = status;
    this.details = details;
  }
}

// A 400 names what the request got wrong. Only Jira's validation shape is read: errorMessages (strings)
// and errors (field -> string). Anything else in the body is dropped, and each message is clipped.
const clean = value => String(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200);
export async function validationDetails(response) {
  if (response.status !== 400) return [];
  let body;
  try { body = JSON.parse((await response.text()).slice(0, 20_000)); } catch { return []; }
  if (!body || typeof body !== 'object') return [];
  const messages = Array.isArray(body.errorMessages) ? body.errorMessages.filter(m => typeof m === 'string').map(clean) : [];
  const fields = body.errors && typeof body.errors === 'object' && !Array.isArray(body.errors)
    ? Object.entries(body.errors).filter(([, m]) => typeof m === 'string').map(([field, m]) => `${clean(field).slice(0, 60)}: ${clean(m)}`) : [];
  return [...messages, ...fields].filter(Boolean).slice(0, 10);
}

// OpenSSL verification failures. Corporate proxies and endpoint antivirus (Zscaler, Kaspersky, Netskope…)
// re-sign HTTPS with their own CA, which Windows trusts but Node's bundled store does not.
const CERT_CODES = new Set(['SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED', 'CERT_UNTRUSTED', 'ERR_TLS_CERT_ALTNAME_INVALID']);
export const TLS_HINT = 'Node rejected the TLS certificate: something on this machine intercepts HTTPS. Export its root CA to a .pem file and start the server with NODE_EXTRA_CA_CERTS=<path>; verify with co-dev-review doctor.';

// Only the error code is exposed: the message and cause can carry the URL.
export class NetworkError extends Error {
  constructor(method, error) {
    const code = error?.cause?.code || (error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'TIMEOUT' : error?.code || 'UNKNOWN');
    const parts = [`Remote ${method} request failed (${code}).`];
    if (CERT_CODES.has(code)) parts.push(TLS_HINT);
    if (method !== 'GET') parts.push('A write may have succeeded; reconcile before retrying.');
    super(parts.join(' '));
    this.code = code;
  }
}

// Never return raw error bodies or request headers: they may contain credentials. A 400's field
// validation messages are the one exception (see validationDetails).
export class Http {
  constructor(base, headers = {}, fetchImpl = globalThis.fetch) {
    const url = new URL(base);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('API base URL must be HTTPS without embedded credentials, query, or fragment.');
    }
    this.base = base.replace(/\/$/, '');
    this.headers = headers;
    this.fetch = fetchImpl;
  }
  async request(route, { method = 'GET', body, query = {}, contentType = 'application/json' } = {}) {
    if (!route.startsWith('/') || route.startsWith('//')) throw new Error('Invalid API route');
    const url = new URL(this.base + route);
    if (url.origin !== new URL(this.base).origin) throw new Error('Cross-origin API request rejected');
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    let response;
    try {
      response = await this.fetch(url, {
        method, redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { Accept: 'application/json', ...this.headers, ...(body === undefined ? {} : { 'Content-Type': contentType }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) { throw new NetworkError(method, error); }
    if (!response.ok) throw new ApiError(response.status, method, await validationDetails(response));
    if (response.status === 204) return null;
    const text = await response.text();
    if (text.length > 12_000_000) throw new Error('API response exceeds 12 MB limit; narrow the request.');
    try { return JSON.parse(text); } catch { throw new Error('API returned an invalid JSON response'); }
  }

  // Plain-text endpoints such as CI job logs; only the tail is kept, which is where a failure is explained.
  // GitHub answers log requests with a redirect to a signed storage URL: it is followed once, over HTTPS,
  // without this client's credentials, which must never travel to another host.
  async text(route, { query = {}, tail = 200_000 } = {}) {
    if (!route.startsWith('/') || route.startsWith('//')) throw new Error('Invalid API route');
    const url = new URL(this.base + route);
    if (url.origin !== new URL(this.base).origin) throw new Error('Cross-origin API request rejected');
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    let response;
    try {
      response = await this.fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(30000), headers: { Accept: 'text/plain', ...this.headers } });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = new URL(response.headers.get('location') ?? '', url);
        if (location.protocol !== 'https:') throw new Error('Refusing a non-HTTPS log redirect');
        response = await this.fetch(location, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(30000) });
      }
    } catch (error) { throw error instanceof ApiError || /non-HTTPS/.test(error.message) ? error : new NetworkError('GET', error); }
    if (!response.ok) throw new ApiError(response.status, 'GET');
    const text = await response.text();
    return text.length > tail ? text.slice(-tail) : text;
  }
}

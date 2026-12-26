'use strict';

const dns = require('node:dns/promises');
const net = require('node:net');

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_USER_AGENT = 'TIKUM-Ops-Bot/1.0 (+https://tikum.app; read-only verification)';

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(p => !Number.isInteger(p) || p < 0 || p > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function inCidrV4(ipInt, baseStr, prefixLen) {
  const base = ipv4ToInt(baseStr);
  if (ipInt === null || base === null) return true;
  const mask = prefixLen === 0 ? 0 : ((0xffffffff << (32 - prefixLen)) >>> 0);
  return ((ipInt & mask) >>> 0) === ((base & mask) >>> 0);
}

function isBlockedIpv4(ip) {
  const n = ipv4ToInt(ip);
  if (n === null) return true;
  return (
    inCidrV4(n, '0.0.0.0', 8) ||       // "This" network / unspecified
    inCidrV4(n, '10.0.0.0', 8) ||      // RFC1918 private
    inCidrV4(n, '100.64.0.0', 10) ||   // CGNAT shared address space
    inCidrV4(n, '127.0.0.0', 8) ||     // Loopback
    inCidrV4(n, '169.254.0.0', 16) ||  // Link-local & cloud metadata (169.254.169.254)
    inCidrV4(n, '172.16.0.0', 12) ||   // RFC1918 private
    inCidrV4(n, '192.0.0.0', 24) ||    // IETF protocol assignments
    inCidrV4(n, '192.0.2.0', 24) ||    // TEST-NET-1
    inCidrV4(n, '192.168.0.0', 16) ||  // RFC1918 private
    inCidrV4(n, '198.18.0.0', 15) ||   // Benchmarking
    inCidrV4(n, '198.51.100.0', 24) || // TEST-NET-2
    inCidrV4(n, '203.0.113.0', 24) ||  // TEST-NET-3
    inCidrV4(n, '224.0.0.0', 4) ||     // Multicast
    inCidrV4(n, '240.0.0.0', 4)        // Reserved / broadcast
  );
}

function expandIpv6(raw) {
  const clean = String(raw || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!clean) return null;
  if (clean.includes('.')) {
    const lastColon = clean.lastIndexOf(':');
    if (lastColon === -1) return null;
    const v4Part = clean.slice(lastColon + 1);
    if (net.isIPv4(v4Part)) {
      const octets = v4Part.split('.').map(Number);
      const hi = ((octets[0] << 8) | octets[1]).toString(16);
      const lo = ((octets[2] << 8) | octets[3]).toString(16);
      return expandIpv6(`${clean.slice(0, lastColon + 1)}${hi}:${lo}`);
    }
    return null;
  }
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) {
    return null;
  }
  const groups = halves.length === 2 ? [...left, ...Array(missing).fill('0'), ...right] : left;
  if (groups.length !== 8) return null;
  const nums = groups.map(g => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return nums.some(Number.isNaN) ? null : nums;
}

function isBlockedIpv6(ip) {
  const g = expandIpv6(ip);
  if (!g) return true;
  const allZero = g.every(v => v === 0);
  if (allZero) return true;                                             // ::
  if (g.slice(0, 7).every(v => v === 0) && g[7] === 1) return true;     // ::1 loopback
  if (g.slice(0, 5).every(v => v === 0) && g[5] === 0xffff) {           // ::ffff:a.b.c.d
    const v4 = `${g[6] >>> 8}.${g[6] & 0xff}.${g[7] >>> 8}.${g[7] & 0xff}`;
    return isBlockedIpv4(v4);
  }
  if (g.slice(0, 6).every(v => v === 0)) {                              // Deprecated IPv4-compatible
    const v4 = `${g[6] >>> 8}.${g[6] & 0xff}.${g[7] >>> 8}.${g[7] & 0xff}`;
    return isBlockedIpv4(v4);
  }
  if ((g[0] & 0xfe00) === 0xfc00) return true;                          // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true;                          // fe80::/10 link-local
  if ((g[0] & 0xff00) === 0xff00) return true;                          // ff00::/8 multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;                  // 2001:db8::/32 doc
  if (g[0] === 0x0064 && g[1] === 0xff9b) {                             // NAT64 64:ff9b::/96
    const v4 = `${g[6] >>> 8}.${g[6] & 0xff}.${g[7] >>> 8}.${g[7] & 0xff}`;
    return isBlockedIpv4(v4);
  }
  return false;
}

function isBlockedIpAddress(ip) {
  const clean = String(ip || '').trim().replace(/^\[|\]$/g, '');
  const kind = net.isIP(clean);
  if (kind === 4) return isBlockedIpv4(clean);
  if (kind === 6) return isBlockedIpv6(clean);
  return true;
}

function validateUrlSyntax(rawUrl, baseUrl = undefined) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, reason: 'EMPTY_URL' };
  }
  let parsed;
  try {
    parsed = baseUrl ? new URL(rawUrl.trim(), baseUrl) : new URL(rawUrl.trim());
  } catch (_) {
    return { ok: false, reason: 'INVALID_URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'HTTPS_REQUIRED' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'CREDENTIALS_FORBIDDEN' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, reason: 'CUSTOM_PORT_FORBIDDEN' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || !hostname.includes('.') || hostname.endsWith('.')) {
    return { ok: false, reason: 'INVALID_HOSTNAME' };
  }
  if (hostname.startsWith('[') || net.isIP(hostname) !== 0) {
    return { ok: false, reason: 'IP_LITERAL_FORBIDDEN' };
  }
  if (
    hostname === 'localhost' ||
    /\.(?:localhost|local|internal|test|invalid|home\.arpa)$/i.test(hostname) ||
    hostname === 'metadata.google.internal' ||
    hostname === 'metadata'
  ) {
    return { ok: false, reason: 'BLOCKED_HOSTNAME' };
  }
  parsed.hash = '';
  return { ok: true, url: parsed };
}

async function validateExternalUrl(rawUrl, { baseUrl = undefined, lookupImpl = null } = {}) {
  const syntax = validateUrlSyntax(rawUrl, baseUrl);
  if (!syntax.ok) return syntax;

  const lookup = lookupImpl || ((hostname) => dns.lookup(hostname, { all: true, verbatim: true }));
  let addresses;
  try {
    addresses = await lookup(syntax.url.hostname);
  } catch (_) {
    return { ok: false, reason: 'DNS_LOOKUP_FAILED' };
  }
  if (!Array.isArray(addresses) || addresses.length === 0) {
    return { ok: false, reason: 'DNS_NO_RECORDS' };
  }
  for (const entry of addresses) {
    const addr = typeof entry === 'string' ? entry : entry?.address;
    if (!addr || isBlockedIpAddress(addr)) {
      return { ok: false, reason: 'SSRF_BLOCKED_IP' };
    }
  }
  return { ok: true, url: syntax.url, addresses };
}

async function readBodyWithLimit(response, maxBytes) {
  if (maxBytes <= 0) {
    if (response.body && typeof response.body.cancel === 'function') {
      await response.body.cancel().catch(() => {});
    }
    return { buffer: Buffer.alloc(0), truncated: false };
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const arrBuf = await response.arrayBuffer();
    if (arrBuf.byteLength > maxBytes) {
      const err = new Error('RESPONSE_SIZE_LIMIT_EXCEEDED');
      err.code = 'RESPONSE_SIZE_LIMIT_EXCEEDED';
      throw err;
    }
    return { buffer: Buffer.from(arrBuf), truncated: false };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        const err = new Error('RESPONSE_SIZE_LIMIT_EXCEEDED');
        err.code = 'RESPONSE_SIZE_LIMIT_EXCEEDED';
        throw err;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    if (typeof reader.releaseLock === 'function') {
      try { reader.releaseLock(); } catch (_) {}
    }
  }
  return { buffer: Buffer.concat(chunks), truncated: false };
}

async function safeFetch(rawUrl, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body = undefined,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    fetchImpl = globalThis.fetch,
    lookupImpl = null,
    allowedHostPredicate = null
  } = options;

  let currentUrl = rawUrl;
  const deadline = AbortSignal.timeout(timeoutMs);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await validateExternalUrl(currentUrl, { lookupImpl });
    if (!check.ok) {
      const err = new Error(`SSRF_REJECTED:${check.reason}`);
      err.code = 'SSRF_REJECTED';
      err.reason = check.reason;
      throw err;
    }
    if (allowedHostPredicate && !allowedHostPredicate(check.url)) {
      const err = new Error('HOST_NOT_ALLOWED');
      err.code = 'HOST_NOT_ALLOWED';
      throw err;
    }

    const reqHeaders = {
      'user-agent': DEFAULT_USER_AGENT,
      ...headers
    };

    const res = await fetchImpl(check.url.href, {
      method,
      headers: reqHeaders,
      body,
      redirect: 'manual',
      signal: deadline
    });

    const status = res.status;
    const location = res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : null;
    if ([301, 302, 303, 307, 308].includes(status) && location) {
      if (res.body && typeof res.body.cancel === 'function') {
        await res.body.cancel().catch(() => {});
      }
      if (hop === maxRedirects) {
        const err = new Error('REDIRECT_LIMIT_EXCEEDED');
        err.code = 'REDIRECT_LIMIT_EXCEEDED';
        throw err;
      }
      const nextCheck = validateUrlSyntax(location, check.url.href);
      if (!nextCheck.ok) {
        const err = new Error(`SSRF_REJECTED_REDIRECT:${nextCheck.reason}`);
        err.code = 'SSRF_REJECTED';
        err.reason = nextCheck.reason;
        throw err;
      }
      currentUrl = nextCheck.url.href;
      continue;
    }

    const contentType = (res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '') || '';
    const { buffer } = await readBodyWithLimit(res, method === 'HEAD' ? 0 : maxBytes);
    return {
      ok: res.ok,
      status,
      url: check.url.href,
      hostname: check.url.hostname,
      contentType: contentType.split(';')[0].trim().toLowerCase(),
      headers: res.headers,
      buffer,
      text: () => buffer.toString('utf8')
    };
  }

  const err = new Error('REDIRECT_LIMIT_EXCEEDED');
  err.code = 'REDIRECT_LIMIT_EXCEEDED';
  throw err;
}

function redactErrorMessage(err) {
  const raw = String(err && (err.code || err.message) ? `${err.code ? err.code + ': ' : ''}${err.message || ''}` : err);
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/(token|api[_-]?key|secret|password)=[^&\s]+/gi, '$1=[REDACTED]')
    .slice(0, 240);
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_USER_AGENT,
  isBlockedIpAddress,
  validateUrlSyntax,
  validateExternalUrl,
  safeFetch,
  redactErrorMessage
};

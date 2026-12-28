'use strict';

/**
 * TIKUM — Multi-Source Automatic Event Image Resolver
 *
 * Respects official event pages, open knowledge APIs, ToS, and copyright:
 * - Tier 1: Official event/promoter/ticket page metadata (JSON-LD Event.image -> og:image -> twitter:image)
 * - Tier 2a: Official Ticketmaster Discovery API (when TICKETMASTER_API_KEY is configured)
 * - Tier 2b: Wikipedia / Wikimedia Commons API with strict anti-false-positive context matching & attribution
 * - Zero CAPTCHA/Cloudflare bypass, zero watermarked stock domains, zero ephemeral local downloads.
 */

const dns = require('node:dns/promises');
const net = require('node:net');

const USER_AGENT = 'TikumEventImageResolver/1.0 (+https://tikum.app; admin@tikum.app)';
const MIN_IMAGE_WIDTH_PX = 400;
const MIN_IMAGE_BYTES = 4096;
const DEFAULT_TIMEOUT_MS = 8000;

const WATERMARKED_OR_BLOCKED_DOMAINS = Object.freeze([
  'gettyimages.', 'shutterstock.', 'alamy.', 'istockphoto.', 'dreamstime.',
  '123rf.', 'depositphotos.', 'vecteezy.', 'bigstockphoto.', 'stock.adobe.com',
  'corbisimages.', 'pond5.', 'canstockphoto.', 'viagogo.', 'stubhub.'
]);

const NON_CONTENT_PATH_RE = /(?:^|[\/_.-])(?:favicon|apple-touch-icon|logo|wordmark|logotype|horizontal_rgb|default|placeholder|no[-_]?image|pixel|spacer|blank|1x1|sprite)(?:[\/_.-]|$)|\.svgz?$/i;
const MAX_ASPECT_RATIO = 4.0;
const MIN_ASPECT_RATIO = 0.35;

const IMAGE_SOURCE_TYPE_MAP = Object.freeze({
  official_jsonld: 'OFFICIAL_JSONLD',
  official_og: 'OFFICIAL_OG',
  ticketmaster_api: 'TICKETMASTER_API',
  wikimedia: 'WIKIMEDIA',
  manual: 'MANUAL'
});

function isPrivateIp(address) {
  if (!address || typeof address !== 'string') return true;
  const clean = address.toLowerCase().replace(/^::ffff:/, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    if (clean === '::1' || clean === '::') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80')) return true;
    return false;
  }
  return true;
}

function isWatermarkedDomain(rawUrl) {
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    return WATERMARKED_OR_BLOCKED_DOMAINS.some(d => h.includes(d));
  } catch (_) {
    return true;
  }
}

async function assertSafeHttpsUrl(rawUrl, lookupImpl = dns.lookup) {
  if (!rawUrl || typeof rawUrl !== 'string') return { ok: false, reason: 'EMPTY_URL' };
  let u;
  try {
    u = new URL(rawUrl.trim());
  } catch (_) {
    return { ok: false, reason: 'INVALID_URL' };
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'NON_HTTPS' };
  if (u.username || u.password || u.port) return { ok: false, reason: 'FORBIDDEN_URL_PARTS' };
  const host = u.hostname.toLowerCase();
  if (!host.includes('.') || host === 'localhost' || /\.(?:localhost|local|internal|test)$/.test(host)) {
    return { ok: false, reason: 'LOCAL_HOST_BLOCKED' };
  }
  if (net.isIP(host)) return { ok: false, reason: 'IP_LITERAL_BLOCKED' };
  if (isWatermarkedDomain(u.href)) return { ok: false, reason: 'WATERMARKED_OR_BLOCKED_DOMAIN' };

  if (typeof lookupImpl === 'function') {
    try {
      const records = await lookupImpl(host, { all: true });
      const list = Array.isArray(records) ? records : [records];
      if (!list.length || list.some(r => isPrivateIp(r.address))) {
        return { ok: false, reason: 'PRIVATE_IP_BLOCKED' };
      }
    } catch (_) {
      return { ok: false, reason: 'DNS_LOOKUP_FAILED' };
    }
  }
  u.hash = '';
  return { ok: true, url: u };
}

function decodeEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .trim();
}

function normalizeCandidateUrl(raw, baseUrl) {
  if (!raw) return null;
  const val = typeof raw === 'string' ? raw : (raw.url || raw.contentUrl || null);
  if (!val || typeof val !== 'string') return null;
  try {
    const resolved = new URL(decodeEntities(val), baseUrl);
    if (resolved.protocol !== 'https:') return null;
    resolved.hash = '';
    return resolved.href;
  } catch (_) {
    return null;
  }
}

function collectJsonLdImages(node, out = [], baseUrl) {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdImages(item, out, baseUrl);
    return out;
  }
  if (typeof node !== 'object') return out;
  const rawType = node['@type'];
  const types = Array.isArray(rawType) ? rawType : [rawType];
  if (types.some(t => typeof t === 'string' && /event$/i.test(t))) {
    const imgs = Array.isArray(node.image) ? node.image : (node.image ? [node.image] : []);
    for (const img of imgs) {
      const normalized = normalizeCandidateUrl(img, baseUrl);
      if (normalized) out.push(normalized);
    }
  }
  if (node['@graph']) collectJsonLdImages(node['@graph'], out, baseUrl);
  if (node.subEvent) collectJsonLdImages(node.subEvent, out, baseUrl);
  return out;
}

/**
 * Extracts prioritized image candidates from HTML metadata:
 * 1. JSON-LD (@type: Event -> image) -> source_type: official_jsonld
 * 2. <meta property="og:image:secure_url"|"og:image"> -> source_type: official_og
 * 3. <meta name="twitter:image"|"twitter:image:src"> -> source_type: official_og
 */
function extractMetadataImageCandidates(html, baseUrl) {
  const candidates = [];
  const seen = new Set();
  const push = (raw, sourceType) => {
    const url = normalizeCandidateUrl(raw, baseUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    candidates.push({ url, sourceType });
  };

  const jsonLdMatches = String(html || '').matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of jsonLdMatches) {
    try {
      const parsed = JSON.parse(m[1].trim());
      for (const imgUrl of collectJsonLdImages(parsed, [], baseUrl)) {
        push(imgUrl, 'official_jsonld');
      }
    } catch (_) {
      // Ignore malformed JSON-LD blocks
    }
  }

  const metaMap = {};
  for (const [tag] of String(html || '').matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attrs = {};
    for (const [, k, a, b, c] of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs[k.toLowerCase()] = decodeEntities(a ?? b ?? c);
    }
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content) {
      if (!metaMap[key]) metaMap[key] = [];
      metaMap[key].push(attrs.content);
    }
  }

  for (const key of ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']) {
    for (const val of (metaMap[key] || [])) {
      push(val, 'official_og');
    }
  }

  return candidates;
}

/**
 * Pure-Node image dimensions parser (PNG, JPEG, WebP, GIF) — zero external dependencies.
 */
function parseImageDimensions(buffer, contentType = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return { width: null, height: null };
  const ct = String(contentType || '').toLowerCase();

  // PNG
  if (ct.includes('png') || (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47)) {
    if (buffer.length >= 24) {
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }
  }

  // GIF
  if (ct.includes('gif') || buffer.toString('ascii', 0, 3) === 'GIF') {
    if (buffer.length >= 10) {
      return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
    }
  }

  // WebP
  if (ct.includes('webp') || (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP')) {
    if (buffer.length >= 30) {
      const chunk = buffer.toString('ascii', 12, 16);
      if (chunk === 'VP8X') {
        return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
      }
      if (chunk === 'VP8 ') {
        return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
      }
      if (chunk === 'VP8L') {
        const bits = buffer.readUInt32LE(21);
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
      }
    }
  }

  // JPEG
  if (ct.includes('jpeg') || ct.includes('jpg') || (buffer[0] === 0xff && buffer[1] === 0xd8)) {
    let i = 2;
    while (i + 9 < buffer.length) {
      if (buffer[i] !== 0xff) { i++; continue; }
      const marker = buffer[i + 1];
      if (marker === 0xd8 || marker === 0xd9) { i += 2; continue; }
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { width: buffer.readUInt16BE(i + 7), height: buffer.readUInt16BE(i + 5) };
      }
      const segLen = buffer.readUInt16BE(i + 2);
      if (segLen < 2) break;
      i += 2 + segLen;
    }
  }

  return { width: null, height: null };
}

async function fetchWithTimeout(url, { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}, method = 'GET' } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method,
      redirect: 'follow',
      signal: ctrl.signal,
      referrerPolicy: 'no-referrer',
      headers: { 'user-agent': USER_AGENT, ...headers }
    });
  } finally {
    clearTimeout(timer);
  }
}

async function validateRemoteImage(rawUrl, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    lookupImpl = dns.lookup,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    minWidth = MIN_IMAGE_WIDTH_PX,
    minBytes = MIN_IMAGE_BYTES
  } = options;

  const safe = await assertSafeHttpsUrl(rawUrl, lookupImpl);
  if (!safe.ok) return { ok: false, url: rawUrl, reason: safe.reason };

  if (NON_CONTENT_PATH_RE.test(safe.url.pathname)) {
    return { ok: false, url: safe.url.href, reason: 'REJECTED_LOGO_OR_SVG_PATH' };
  }

  try {
    // Request WITHOUT Referer so hotlink-blocked URLs fail here instead of breaking in browsers
    const res = await fetchWithTimeout(safe.url.href, {
      fetchImpl,
      timeoutMs,
      headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' }
    });
    if (!res.ok) return { ok: false, url: safe.url.href, status: res.status, reason: `HTTP_${res.status}` };

    const finalSafe = await assertSafeHttpsUrl(res.url || safe.url.href, lookupImpl);
    if (!finalSafe.ok) return { ok: false, url: res.url || safe.url.href, reason: `REDIRECT_${finalSafe.reason}` };

    const ct = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ct.startsWith('image/') || ct === 'image/svg+xml' || ct.includes('icon')) {
      return { ok: false, url: finalSafe.url.href, status: res.status, contentType: ct, reason: 'INVALID_CONTENT_TYPE' };
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < minBytes) {
      return { ok: false, url: finalSafe.url.href, status: res.status, contentType: ct, byteLength: buf.length, reason: 'IMAGE_TOO_SMALL_BYTES' };
    }

    const { width, height } = parseImageDimensions(buf, ct);
    if (width !== null && width < minWidth) {
      return { ok: false, url: finalSafe.url.href, status: res.status, contentType: ct, width, height, byteLength: buf.length, reason: 'IMAGE_WIDTH_BELOW_MIN' };
    }
    const aspectRatio = (width && height) ? Number((width / height).toFixed(3)) : null;
    if (aspectRatio !== null && (aspectRatio > MAX_ASPECT_RATIO || aspectRatio < MIN_ASPECT_RATIO)) {
      return { ok: false, url: finalSafe.url.href, status: res.status, contentType: ct, width, height, aspectRatio, byteLength: buf.length, reason: 'EXTREME_ASPECT_RATIO_LOGO_OR_BANNER' };
    }

    return {
      ok: true,
      url: finalSafe.url.href,
      status: res.status,
      contentType: ct,
      byteLength: buf.length,
      width,
      height,
      aspectRatio,
      reason: 'VERIFIED_PUBLIC_IMAGE'
    };
  } catch (err) {
    return {
      ok: false,
      url: safe.url.href,
      reason: err?.name === 'AbortError' ? 'TIMEOUT' : 'FETCH_ERROR'
    };
  }
}

function buildWikiQueries(event) {
  const name = String(event.canonical_name || event.title || event.name || '').trim();
  const cat = String(event.category || event.event_type || '').toUpperCase();
  const queries = [];

  if (/hsbc\s+svns|singapore\s+sevens/i.test(name)) {
    queries.push('Singapore Sevens rugby', 'SVNS rugby');
  } else if (/motogp.*thailand|grand prix of thailand/i.test(name)) {
    queries.push('Thailand motorcycle Grand Prix', 'Chang International Circuit MotoGP');
  } else if (/motogp.*malaysia|sepang/i.test(name)) {
    queries.push('Malaysian motorcycle Grand Prix', 'Sepang International Circuit');
  } else if (/motogp.*indonesia|mandalika/i.test(name)) {
    queries.push('Indonesian motorcycle Grand Prix', 'Pertamina Mandalika International Street Circuit');
  } else if (/formula 1.*singapore|singapore grand prix/i.test(name)) {
    queries.push('Singapore Grand Prix Formula One');
  } else if (/\btomorrow x together\b|\btxt\b/i.test(name)) {
    queries.push('Tomorrow X Together band');
  } else if (/\bakmu\b/i.test(name)) {
    queries.push('AKMU duo');
  } else if (/\bkehlani\b/i.test(name)) {
    queries.push('Kehlani singer');
  } else if (/\bthe script\b/i.test(name)) {
    queries.push('The Script band');
  } else if (/\bblue\b/i.test(name) && /CONCERT|MUSIC|KONSER/i.test(cat)) {
    queries.push('Blue (English group)');
  } else if (/rinjani\s*100/i.test(name)) {
    queries.push('Mount Rinjani');
  } else if (/bts100|bromo tengger semeru/i.test(name)) {
    queries.push('Bromo Tengger Semeru National Park');
  } else if (/rossa.*afgan/i.test(name)) {
    queries.push('Rossa singer Indonesia');
  } else if (/\bkumar\b/i.test(name) && /COMEDY/i.test(cat)) {
    queries.push('Kumar (Singaporean comedian)');
  } else {
    const cleaned = name
      .replace(/\b(20\d{2}|world tour|asia tour|live in|tour|in jakarta|singapore|manila|kuala lumpur|bangkok|bali|pasay|buriram)\b/gi, ' ')
      .replace(/['"\[\]()<>:,-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 3) {
      const hint = /SPORT/i.test(cat) ? 'sports' : (/COMEDY/i.test(cat) ? 'comedian' : 'music band singer');
      queries.push(`${cleaned} ${hint}`);
    }
  }
  return [...new Set(queries)];
}

function isRelevantWikiResult(page, event) {
  const title = String(page?.title || '');
  const titleLower = title.toLowerCase();
  const desc = String(page?.description || '').toLowerCase();
  const extract = String(page?.extract || '').toLowerCase();
  const combined = `${titleLower} ${desc} ${extract}`;

  if (/may refer to|disambiguation/i.test(combined)) return false;

  const name = String(event.canonical_name || event.title || event.name || '').toLowerCase();
  const cat = String(event.category || event.event_type || '').toUpperCase();

  // Require title token overlap with the event entity so unrelated celebrities never slip through
  const stopwords = new Set(['live', 'tour', 'world', 'asia', 'only', 'can', 'the', 'and', 'for', 'with', 'from', 'singapore', 'jakarta', 'manila', 'pasay', 'bali', 'bangkok', 'kuala', 'lumpur', 'buriram', 'compound', 'interest', 'anniversary', 'presents', 'festival', 'official', 'grand', 'prix', 'ultra', 'marvelous', 'trail', 'steal', 'wind', 'arena']);
  const tokens = name
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 3 && !/^\d+$/.test(t) && !stopwords.has(t));
  const aliasMatch =
    (/svns/i.test(name) && /sevens|svns/.test(titleLower)) ||
    (/motogp.*thailand|grand prix of thailand/i.test(name) && /thailand.*grand prix|chang international circuit/.test(titleLower)) ||
    (/motogp.*malaysia|sepang/i.test(name) && /malaysian.*grand prix|sepang international circuit/.test(titleLower)) ||
    (/motogp.*indonesia|mandalika/i.test(name) && /indonesian.*grand prix|mandalika/.test(titleLower)) ||
    (/\btxt\b|tomorrow x together/i.test(name) && /tomorrow x together/.test(titleLower)) ||
    (/bts100|bromo tengger semeru/i.test(name) && /bromo tengger semeru/.test(titleLower)) ||
    (/rinjani/i.test(name) && /rinjani/.test(titleLower));
  const hasTokenOverlap = aliasMatch || (tokens.length > 0 && tokens.some(t => titleLower.includes(t)));
  if (!hasTokenOverlap) return false;

  // Guard short ambiguous words like "Blue"
  if (/\bblue\b/i.test(name) && !/\b(group|band|boy band|singer|pop|music|vocal)\b/i.test(desc + ' ' + extract)) {
    return false;
  }
  if (/\btxt\b|tomorrow x together/i.test(name) && !/\b(band|boy band|k-pop|music|group|south korean)\b/i.test(combined)) {
    return false;
  }
  if (/svns/i.test(name) && !/\b(rugby|sevens|tournament|world series)\b/i.test(combined)) {
    return false;
  }

  if (/SPORT/i.test(cat)) {
    return /\b(rugby|sevens|grand prix|motogp|motorcycle|formula one|racing|circuit|stadium|marathon|trail|mountain|volcano|national park|badminton|football|basketball|championship)\b/i.test(combined);
  }
  if (/COMEDY/i.test(cat)) {
    return /\b(comedian|comedy|stand-up|actor|entertainer|performer)\b/i.test(combined);
  }
  return /\b(singer|songwriter|band|boy band|girl group|duo|musician|rapper|music|vocal|group|k-pop|pop|rock|concert|festival|entertainer)\b/i.test(combined);
}

async function resolveFromTicketmasterApi(event, options = {}) {
  const apiKey = options.ticketmasterApiKey ?? process.env.TICKETMASTER_API_KEY ?? '';
  if (!apiKey || !String(apiKey).trim()) return null;
  const keyword = String(event.canonical_name || event.title || event.name || '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .trim()
    .slice(0, 80);
  if (!keyword) return null;

  const endpoint = `https://app.ticketmaster.com/discovery/v2/events.json?keyword=${encodeURIComponent(keyword)}&size=5&apikey=${encodeURIComponent(apiKey.trim())}`;
  try {
    const res = await fetchWithTimeout(endpoint, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs || DEFAULT_TIMEOUT_MS });
    if (!res.ok) return null;
    const data = await res.json();
    const events = data?._embedded?.events || [];
    for (const tm of events) {
      const images = (tm.images || [])
        .filter(img => img && !img.fallback && typeof img.url === 'string' && img.ratio === '16_9')
        .sort((a, b) => (b.width || 0) - (a.width || 0));
      for (const candidate of images) {
        const check = await validateRemoteImage(candidate.url, options);
        if (check.ok) {
          return {
            image_url: check.url,
            image_source_url: tm.url || 'https://developer.ticketmaster.com/',
            image_source_type: 'ticketmaster_api',
            image_origin_type: IMAGE_SOURCE_TYPE_MAP.ticketmaster_api,
            image_credit: `Ticketmaster Discovery API (${tm.name || keyword})`,
            width: check.width,
            height: check.height,
            aspectRatio: check.aspectRatio
          };
        }
      }
    }
  } catch (_) {
    return null;
  }
  return null;
}

async function resolveFromWikimedia(event, options = {}) {
  const queries = buildWikiQueries(event);
  for (const query of queries) {
    const apiUrl = `https://en.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=5&prop=pageimages|description|extracts|info&inprop=url&piprop=original|thumbnail&pithumbsize=1280&exintro=1&explaintext=1&exchars=280`;
    try {
      const res = await fetchWithTimeout(apiUrl, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs || DEFAULT_TIMEOUT_MS });
      if (!res.ok) continue;
      const data = await res.json();
      const pages = Object.values(data?.query?.pages || {}).sort((a, b) => (a.index || 99) - (b.index || 99));
      for (const page of pages) {
        if (!isRelevantWikiResult(page, event)) continue;
        const imgUrl = page.thumbnail?.source || page.original?.source || null;
        if (!imgUrl || /\.svgz?(?:[?#]|$)/i.test(imgUrl)) continue;
        const check = await validateRemoteImage(imgUrl, options);
        if (!check.ok) continue;
        const wikiPageUrl = page.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(String(page.title || '').replace(/\s+/g, '_'))}`;
        return {
          image_url: check.url,
          image_source_url: wikiPageUrl,
          image_source_type: 'wikimedia',
          image_origin_type: IMAGE_SOURCE_TYPE_MAP.wikimedia,
          image_credit: `Wikimedia / Wikipedia — ${page.title} (CC/Public Domain; verify file license at source)`,
          width: check.width,
          height: check.height,
          aspectRatio: check.aspectRatio,
          matched_title: page.title
        };
      }
    } catch (_) {
      // Try next disambiguated query
    }
  }
  return null;
}

function isProtectedFromOverwrite(event) {
  const m = event?.metadata || {};
  const srcType = String(event?.image_source_type || m.image_source_type || '').toLowerCase();
  const status = String(event?.image_status || m.image_status || '').toLowerCase();
  if (srcType === 'manual' || status === 'manual') return true;
  if (status === 'verified' && /^https:\/\//i.test(String(event?.image_url || m.image_url || ''))) return true;
  return false;
}

/**
 * Multi-source automatic event image resolver.
 * Never throws; returns structured resolution status & metadata.
 */
async function resolveEventImage(event, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    lookupImpl = dns.lookup,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    forceRecheck = false,
    allowWikimedia = true,
    ticketmasterApiKey = process.env.TICKETMASTER_API_KEY || ''
  } = options;
  const checkedAt = (options.now instanceof Date ? options.now : new Date()).toISOString();

  if (!event || typeof event !== 'object') {
    return { action: 'MISSING', image_status: 'missing', reason: 'NULL_EVENT', image_checked_at: checkedAt };
  }

  if (!forceRecheck && isProtectedFromOverwrite(event)) {
    return {
      action: 'SKIP_PROTECTED',
      image_status: event.image_status || event.metadata?.image_status || 'manual',
      image_source_type: event.image_source_type || event.metadata?.image_source_type || 'manual',
      image_url: event.image_url || event.metadata?.image_url || null,
      reason: 'MANUAL_OR_ALREADY_VERIFIED',
      image_checked_at: checkedAt
    };
  }

  const validatorOpts = { fetchImpl, lookupImpl, timeoutMs, ticketmasterApiKey };
  const attempts = [];

  // Tier 1: Official event / promoter / ticketing pages
  const pageUrls = [...new Set([
    event.official_event_url,
    event.official_ticket_url,
    event.source_url,
    event.metadata?.source_url
  ].filter(u => typeof u === 'string' && /^https:\/\//i.test(u) && !/tikum\.id|tikum\.app/i.test(u)))];

  for (const pageUrl of pageUrls) {
    const safePage = await assertSafeHttpsUrl(pageUrl, lookupImpl);
    if (!safePage.ok) {
      attempts.push({ source: pageUrl, tier: 1, reason: safePage.reason });
      continue;
    }
    try {
      const res = await fetchWithTimeout(safePage.url.href, {
        fetchImpl,
        timeoutMs,
        headers: { accept: 'text/html,application/xhtml+xml' }
      });
      if (!res.ok) {
        attempts.push({ source: safePage.url.href, tier: 1, reason: `PAGE_HTTP_${res.status}` });
        continue;
      }
      const html = await res.text();
      if (/cf-challenge|challenge-platform|just a moment\.\.\./i.test(html.slice(0, 6000))) {
        attempts.push({ source: safePage.url.href, tier: 1, reason: 'ANTIBOT_CHALLENGE' });
        continue;
      }
      const candidates = extractMetadataImageCandidates(html, res.url || safePage.url.href);
      for (const cand of candidates) {
        const check = await validateRemoteImage(cand.url, validatorOpts);
        if (check.ok) {
          return {
            action: 'RESOLVED',
            image_url: check.url,
            image_source_url: safePage.url.href,
            image_source_type: cand.sourceType,
            image_origin_type: IMAGE_SOURCE_TYPE_MAP[cand.sourceType],
            image_credit: `Official Source (${new URL(safePage.url.href).hostname})`,
            image_status: 'verified',
            image_checked_at: checkedAt,
            width: check.width,
            height: check.height,
            aspectRatio: check.aspectRatio,
            attempts
          };
        }
        attempts.push({ source: cand.url, tier: 1, reason: check.reason });
      }
      if (candidates.length === 0) {
        attempts.push({ source: safePage.url.href, tier: 1, reason: 'NO_META_IMAGE_FOUND' });
      }
    } catch (err) {
      attempts.push({ source: safePage.url.href, tier: 1, reason: err?.name === 'AbortError' ? 'PAGE_TIMEOUT' : 'PAGE_FETCH_ERROR' });
    }
  }

  // Tier 2a: Ticketmaster Discovery API (if configured)
  const tmHit = await resolveFromTicketmasterApi(event, validatorOpts);
  if (tmHit) {
    return {
      action: 'RESOLVED',
      ...tmHit,
      image_status: 'verified',
      image_checked_at: checkedAt,
      attempts
    };
  }

  // Tier 2b: Wikipedia / Wikimedia Commons REST API (with strict disambiguation & attribution)
  if (allowWikimedia) {
    const wikiHit = await resolveFromWikimedia(event, validatorOpts);
    if (wikiHit) {
      return {
        action: 'RESOLVED',
        ...wikiHit,
        image_status: 'verified',
        image_checked_at: checkedAt,
        attempts
      };
    }
    attempts.push({ source: 'en.wikipedia.org', tier: 2, reason: 'NO_RELEVANT_WIKIMEDIA_IMAGE' });
  }

  return {
    action: 'MISSING',
    image_url: null,
    image_source_url: pageUrls[0] || null,
    image_source_type: null,
    image_origin_type: 'SVG_FALLBACK',
    image_credit: null,
    image_status: 'missing',
    image_checked_at: checkedAt,
    reason: attempts[0]?.reason || 'NO_VALID_IMAGE_FOUND',
    attempts
  };
}

module.exports = {
  USER_AGENT,
  MIN_IMAGE_WIDTH_PX,
  MIN_IMAGE_BYTES,
  WATERMARKED_OR_BLOCKED_DOMAINS,
  IMAGE_SOURCE_TYPE_MAP,
  isPrivateIp,
  isWatermarkedDomain,
  assertSafeHttpsUrl,
  extractMetadataImageCandidates,
  parseImageDimensions,
  validateRemoteImage,
  buildWikiQueries,
  isRelevantWikiResult,
  isProtectedFromOverwrite,
  resolveFromTicketmasterApi,
  resolveFromWikimedia,
  resolveEventImage
};

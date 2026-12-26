'use strict';

const fs = require('node:fs');
const path = require('node:path');
const hygiene = require('../../src/discovery/CatalogHygienePolicy');
const {
  CuratedCatalogPolicy,
  OFFICIAL_MIN_TICKET_PRICE
} = require('../../src/discovery/CuratedCatalogPolicy');
const posterPolicy = require('../../src/discovery/OfficialPosterPolicy');
const { APMI_MEMBERS } = require('../../src/discovery/ApmiPromoterRegistry');
const { EventDeduplicationService } = require('../../src/discovery/EventDeduplicationService');
const { safeFetch, validateExternalUrl, redactErrorMessage } = require('./safe_http');

const TIKUM_LIVE_EVENTS_URL = 'https://tikum.app/api/events';
const TIKUM_ARCHIVED_EVENTS_URL = 'https://tikum.app/api/events/archived';
const JINA_READER_PREFIX = 'https://r.jina.ai/';
const DEFAULT_APIFY_IG_ACTOR_ID = 'apify~instagram-scraper';
const RADAR_IG_ACCOUNTS = Object.freeze(['infokonser', 'love_gbk', 'pkentertainment.id']);
const APIFY_RESULTS_LIMIT_PER_ACCOUNT = 8; // Hard cap within 5-10 posts to protect $5/mo free tier
const MAX_SERPER_QUERIES = 5;
const MAX_CANDIDATE_URLS = 25;

const SERPER_FOCUSED_QUERIES = Object.freeze([
  'site:loket.com konser OR festival jakarta 2027',
  'site:tiket.com konser OR festival jakarta 2027',
  'site:ticketmaster.sg OR site:sistic.com.sg concert 2027 sold out',
  'site:golive-asia.com OR site:megatix.co.id concert 2027',
  '("sold out" OR "tiket habis") ("GBK" OR "ICE BSD" OR "JIS" OR "Jakarta") konser 2027'
]);

const APMI_PROMOTER_HOSTS = Object.freeze(new Set(
  APMI_MEMBERS
    .map(m => m.website || m.website_url)
    .filter(Boolean)
    .map(raw => {
      try { return new URL(raw).hostname.toLowerCase().replace(/^www\./, ''); } catch (_) { return null; }
    })
    .filter(Boolean)
));

const MONTH_MAP = Object.freeze({
  jan: '01', januari: '01', january: '01',
  feb: '02', februari: '02', february: '02',
  mar: '03', maret: '03', march: '03',
  apr: '04', april: '04',
  mei: '05', may: '05',
  jun: '06', juni: '06', june: '06',
  jul: '07', juli: '07', july: '07',
  agu: '08', agustus: '08', aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  okt: '10', oktober: '10', oct: '10', october: '10',
  nov: '11', november: '11',
  des: '12', desember: '12', dec: '12', december: '12'
});

function formatWibTimestamp(now = new Date()) {
  const wibDate = new Date(now.getTime() + 7 * 3600 * 1000);
  return wibDate.toISOString().replace('Z', '+07:00');
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/gi, '&')
    .replace(/&#x26;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(str) {
  return decodeHtmlEntities(String(str || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '));
}

function slugify(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function normalizeTextKey(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseUrlList(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const items = raw
    .split(/[\s,;]+/)
    .map(s => s.trim())
    .filter(Boolean);
  return [...new Set(items)];
}

function normalizeActorId(raw) {
  const candidate = String(raw || DEFAULT_APIFY_IG_ACTOR_ID).trim().replace(/\//g, '~');
  return /^[a-zA-Z0-9._-]+~[a-zA-Z0-9._-]+$/.test(candidate)
    ? candidate
    : DEFAULT_APIFY_IG_ACTOR_ID;
}

function hostMatchesSet(hostname, hostSet) {
  const clean = String(hostname || '').toLowerCase().replace(/^www\./, '');
  if (!clean) return false;
  for (const allowed of hostSet) {
    if (clean === allowed || clean.endsWith(`.${allowed}`)) return true;
  }
  return false;
}

function evaluateHostProvenance(urlStr) {
  let hostname = '';
  try {
    hostname = new URL(urlStr).hostname.toLowerCase();
  } catch (_) {
    return { hostname: '', provenance_status: 'HOST_REVIEW_REQUIRED', allowlist_match: null };
  }
  if (posterPolicy.isTicketing(hostname)) {
    return { hostname, provenance_status: 'ALLOWLISTED_PRIMARY', allowlist_match: 'OFFICIAL_POSTER_POLICY_TICKETING' };
  }
  if (hostMatchesSet(hostname, APMI_PROMOTER_HOSTS)) {
    return { hostname, provenance_status: 'ALLOWLISTED_PRIMARY', allowlist_match: 'APMI_PROMOTER_REGISTRY' };
  }
  return { hostname, provenance_status: 'HOST_REVIEW_REQUIRED', allowlist_match: null };
}

function classifyTransferPolicy(text) {
  const s = String(text || '');
  if (/\b(?:non[\s-]?transferable|id\s+must\s+match|matching\s+(?:photo\s+)?id|name\s+on\s+ticket\s+cannot\s+be\s+changed|tidak\s+dapat\s+dipindahtangankan|tidak\s+boleh\s+dipindahtangankan|wajib\s+sesuai\s+ktp|nama\s+(?:di\s+tiket\s+)?tidak\s+(?:bisa|dapat)\s+diganti|strict\s+id\s+check)\b/i.test(s)) {
    return 'NON_TRANSFERABLE_ID_LOCK';
  }
  if (/\b(?:resale\s+above\s+face\s+value\s+(?:is\s+)?prohibited|face\s+value\s+or\s+less|below\s+face\s+value|no\s+profit\s+resale|capped\s+at\s+face\s+value|dilarang\s+menjual\s+di\s+atas\s+harga\s+resmi|maksimal\s+harga\s+resmi)\b/i.test(s)) {
    return 'BELOW_FACE_VALUE_ONLY';
  }
  if (/\b(?:loket\s*x\s*transfer|ticketmaster\s*transfer|official\s+(?:ticket\s+)?transfer|transfer\s+via\s+(?:app|aplikasi)|tiket\s+dapat\s+ditransfer\s+melalui\s+aplikasi)\b/i.test(s)) {
    return 'OFFICIAL_APP_TRANSFER';
  }
  if (/\b(?:surat\s+kuasa|power\s+of\s+attorney|letter\s+of\s+authorization|penukaran\s+(?:tiket\s+)?dapat\s+diwakilkan|dapat\s+diwakilkan\s+dengan\s+surat\s+kuasa)\b/i.test(s)) {
    return 'ALLOWED_WITH_POA';
  }
  return 'UNKNOWN_REVIEW_REQUIRED';
}

function classifyTicketStatusSignal(text, jsonLdAvailability = '') {
  const combined = `${jsonLdAvailability} ${text || ''}`;
  if (/schema\.org\/SoldOut|\bsold\s*out\b|\btiket\s+(?:telah\s+|sudah\s+)?habis\b|\bterjual\s+habis\b|\bhabis\s+terjual\b/i.test(combined)) {
    if (/\b(?:few|some|limited|sebagian|beberapa|kategori\s+tertentu|partial)\b/i.test(text || '')) {
      return 'PARTIAL_SOLD_OUT_HIGH_DEMAND';
    }
    return 'SOLD_OUT';
  }
  if (/\b(?:limited\s+availability|almost\s+sold\s*out|low\s+ticket|hampir\s+habis|sisa\s+sedikit|high\s+demand|waiting\s+list|waitlist)\b/i.test(combined)) {
    return 'PARTIAL_SOLD_OUT_HIGH_DEMAND';
  }
  if (/\b(?:on\s*sale|available|beli\s+tiket|buy\s+tickets|in\s+stock)\b|schema\.org\/InStock/i.test(combined)) {
    return 'AVAILABLE';
  }
  return null;
}

function mapPicCoverageStatus(eventLike) {
  const coverage = hygiene.classifyEventCoverage(eventLike);
  if (coverage.countryCode === 'ID' && coverage.isRegularPicArea) {
    return 'ACTIVE_JAKARTA';
  }
  if (coverage.countryCode && coverage.countryCode !== 'ID') {
    return 'PARTNER_PENDING_SEA';
  }
  return 'NOT_SUPPORTED';
}

function inferCategory(text, urlStr) {
  const s = `${text || ''} ${urlStr || ''}`;
  if (/\b(?:k-?pop|bts|blackpink|bigbang|nct|seventeen|stray\s*kids|twice|exo|babymonster|ive|aespa|txt|enhypen)\b/i.test(s)) return 'KPOP';
  if (/\b(?:stand[\s-]?up|comedy|komedi|komika)\b/i.test(s)) return 'COMEDY';
  if (/\b(?:badminton|basketball|football|soccer|tennis|marathon|championship|finals|league|svns|f1|motogp|boxing|sports?|olahraga)\b/i.test(s)) return 'SPORTS';
  if (/\b(?:teater|theater|musical|opera|broadway|ballet)\b/i.test(s)) return 'THEATER';
  if (/\b(?:festival|fest\b|dwp|we\s+the\s+fest|pestapora|synchronize|lalala|hammersonic|joyland)\b/i.test(s)) return 'FESTIVAL';
  return 'CONCERT';
}

function parseMetaTags(html) {
  const meta = {};
  for (const [tag] of String(html || '').matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attrs = Object.fromEntries(
      [...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
        .map(([, k, x, y, z]) => [k.toLowerCase(), decodeHtmlEntities(x ?? y ?? z)])
    );
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content && !meta[key]) {
      meta[key] = attrs.content;
    }
  }
  return meta;
}

function collectJsonLdEvents(node, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdEvents(item, out);
    return out;
  }
  if (typeof node !== 'object') return out;

  const type = node['@type'];
  const types = Array.isArray(type) ? type : [type];
  if (types.some(t => typeof t === 'string' && /event$/i.test(t))) {
    out.push(node);
  }
  if (node['@graph']) collectJsonLdEvents(node['@graph'], out);
  if (node.subEvent) collectJsonLdEvents(node.subEvent, out);
  return out;
}

function parseJsonLdEvents(html) {
  const events = [];
  const matches = String(html || '').matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of matches) {
    try {
      const parsed = JSON.parse(m[1].trim());
      collectJsonLdEvents(parsed, events);
    } catch (_) {
      // Ignore malformed JSON-LD block
    }
  }
  return events;
}

function parseIsoDateCandidate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  const isoMatch = s.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch && hygiene.isValidIsoDate(isoMatch[1])) return isoMatch[1];

  const monthNames = Object.keys(MONTH_MAP).join('|');
  const dmyRe = new RegExp(`\\b(\\d{1,2})\\s+(${monthNames})\\s+(20\\d{2})\\b`, 'i');
  const m = s.match(dmyRe);
  if (m) {
    const mm = MONTH_MAP[m[2].toLowerCase()];
    const dd = m[1].padStart(2, '0');
    const iso = mm ? `${m[3]}-${mm}-${dd}` : null;
    if (iso && hygiene.isValidIsoDate(iso)) return iso;
  }
  return null;
}

function extractAllTextDates(text) {
  const found = new Set();
  const s = String(text || '');
  for (const m of s.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)) {
    if (hygiene.isValidIsoDate(m[1])) found.add(m[1]);
  }
  const monthNames = Object.keys(MONTH_MAP).join('|');
  const dmyRe = new RegExp(`\\b(\\d{1,2})\\s+(${monthNames})\\s+(20\\d{2})\\b`, 'gi');
  for (const m of s.matchAll(dmyRe)) {
    const mm = MONTH_MAP[m[2].toLowerCase()];
    const dd = m[1].padStart(2, '0');
    const iso = mm ? `${m[3]}-${mm}-${dd}` : null;
    if (iso && hygiene.isValidIsoDate(iso)) found.add(iso);
  }
  return Array.from(found).sort();
}

function extractPriceFromText(text) {
  const s = String(text || '');
  const idrPrices = [];
  for (const m of s.matchAll(/\b(?:Rp\.?|IDR)\s*([\d.,]+)/gi)) {
    const rawNum = m[1].replace(/\./g, '').replace(/,(\d{1,2})$/, '.$1').replace(/,/g, '');
    const val = Number(rawNum);
    if (Number.isFinite(val) && val >= 50000 && val <= 100000000) {
      idrPrices.push(Math.round(val));
    }
  }
  if (idrPrices.length > 0) {
    return {
      currency: 'IDR',
      min: Math.min(...idrPrices),
      max: Math.max(...idrPrices)
    };
  }
  const fxPatterns = [
    { currency: 'SGD', re: /\b(?:SGD|S\$)\s*([\d,]+(?:\.\d{1,2})?)/gi, min: 5, max: 10000 },
    { currency: 'MYR', re: /\b(?:MYR|RM)\s*([\d,]+(?:\.\d{1,2})?)/gi, min: 10, max: 20000 },
    { currency: 'THB', re: /\b(?:THB|฿)\s*([\d,]+(?:\.\d{1,2})?)/gi, min: 100, max: 100000 },
    { currency: 'PHP', re: /\b(?:PHP|₱)\s*([\d,]+(?:\.\d{1,2})?)/gi, min: 100, max: 200000 },
    { currency: 'VND', re: /\b(?:VND|₫)\s*([\d.,]+)/gi, min: 10000, max: 100000000 }
  ];
  for (const { currency, re, min, max } of fxPatterns) {
    const vals = [];
    for (const m of s.matchAll(re)) {
      const cleaned = currency === 'VND'
        ? m[1].replace(/[.,]/g, '')
        : m[1].replace(/,/g, '');
      const val = Number(cleaned);
      if (Number.isFinite(val) && val >= min && val <= max) vals.push(val);
    }
    if (vals.length > 0) {
      return { currency, min: Math.min(...vals), max: Math.max(...vals) };
    }
  }
  return null;
}

function extractOffersPrice(jsonLdEvents) {
  const prices = [];
  let currency = null;
  let availability = '';
  for (const ev of jsonLdEvents) {
    const offersList = Array.isArray(ev.offers) ? ev.offers : (ev.offers ? [ev.offers] : []);
    for (const off of offersList) {
      if (!off || typeof off !== 'object') continue;
      if (!currency && off.priceCurrency) currency = String(off.priceCurrency).trim().toUpperCase();
      if (off.availability) availability += ` ${String(off.availability)}`;
      for (const k of ['lowPrice', 'price', 'highPrice']) {
        const val = Number(off[k]);
        if (Number.isFinite(val) && val > 0) prices.push(val);
      }
    }
  }
  if (prices.length === 0) return { price: null, availability: availability.trim() };
  return {
    price: {
      currency: currency || 'IDR',
      min: Math.min(...prices),
      max: Math.max(...prices)
    },
    availability: availability.trim()
  };
}

function extractHtmlMetadata(html, sourceUrl) {
  const meta = parseMetaTags(html);
  const titleMatch = String(html || '').match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const titleTag = titleMatch ? decodeHtmlEntities(titleMatch[1]) : '';
  const jsonLdEvents = parseJsonLdEvents(html);
  const primaryJsonLd = jsonLdEvents[0] || null;

  const images = [];
  for (const candidate of [
    meta['og:image:secure_url'],
    meta['og:image'],
    meta['twitter:image'],
    meta['twitter:image:src']
  ]) {
    if (candidate) images.push(candidate);
  }
  for (const ev of jsonLdEvents) {
    if (typeof ev.image === 'string') images.push(ev.image);
    else if (Array.isArray(ev.image)) images.push(...ev.image.filter(x => typeof x === 'string'));
    else if (ev.image && typeof ev.image.url === 'string') images.push(ev.image.url);
  }

  const showDateSet = new Set();
  for (const ev of jsonLdEvents) {
    const start = parseIsoDateCandidate(ev.startDate);
    if (start) showDateSet.add(start);
  }

  const loc = primaryJsonLd?.location;
  const venue = typeof loc === 'string' ? loc : (loc?.name || '');
  const address = loc?.address;
  const city = typeof address === 'string'
    ? address
    : (address?.addressLocality || address?.addressRegion || '');
  const country = typeof address === 'object' ? (address?.addressCountry || '') : '';

  const offerInfo = extractOffersPrice(jsonLdEvents);

  return {
    title: primaryJsonLd?.name || meta['og:title'] || titleTag || '',
    description: meta['og:description'] || meta.description || primaryJsonLd?.description || '',
    images: [...new Set(images)],
    show_dates: Array.from(showDateSet).sort(),
    venue: decodeHtmlEntities(venue),
    city: decodeHtmlEntities(city),
    country: decodeHtmlEntities(typeof country === 'string' ? country : (country?.name || '')),
    offer_price: offerInfo.price,
    availability: offerInfo.availability,
    plain_text: stripTags(html).slice(0, 60000),
    source_url: sourceUrl
  };
}

function evaluatePriceQualification(priceInfo, biFxSnapshot = null) {
  if (!priceInfo || !Number.isFinite(priceInfo.min) || priceInfo.min <= 0) {
    return {
      status: 'PRICE_REVIEW_REQUIRED',
      qualified: false,
      min_face_value_idr: null,
      max_face_value_idr: null,
      original_currency: priceInfo?.currency || null,
      original_min_price: null,
      original_max_price: null,
      reason: 'PRICE_UNANNOUNCED_OR_MISSING'
    };
  }

  const prevEnv = process.env.TIKUM_BI_FX_JSON;
  try {
    if (biFxSnapshot) {
      process.env.TIKUM_BI_FX_JSON = typeof biFxSnapshot === 'string'
        ? biFxSnapshot
        : JSON.stringify(biFxSnapshot);
    }
    const currency = String(priceInfo.currency || 'IDR').toUpperCase();
    const evalResult = CuratedCatalogPolicy.evaluateOfficialPriceQualification({
      min_price: priceInfo.min,
      max_price: priceInfo.max,
      currency
    });
    const minIdr = currency === 'IDR'
      ? Math.round(priceInfo.min)
      : (() => {
        const converted = CuratedCatalogPolicy.getComparablePriceIdr(priceInfo.min, currency);
        return Number.isFinite(converted) ? Math.round(converted) : null;
      })();
    const maxIdr = currency === 'IDR'
      ? Math.round(priceInfo.max ?? priceInfo.min)
      : (() => {
        const converted = CuratedCatalogPolicy.getComparablePriceIdr(priceInfo.max ?? priceInfo.min, currency);
        return Number.isFinite(converted) ? Math.round(converted) : null;
      })();

    return {
      status: evalResult.status,
      qualified: evalResult.qualified === true,
      min_face_value_idr: minIdr,
      max_face_value_idr: maxIdr,
      original_currency: currency,
      original_min_price: priceInfo.min,
      original_max_price: priceInfo.max ?? priceInfo.min,
      reason: evalResult.reason
    };
  } finally {
    if (biFxSnapshot) {
      if (prevEnv === undefined) delete process.env.TIKUM_BI_FX_JSON;
      else process.env.TIKUM_BI_FX_JSON = prevEnv;
    }
  }
}

async function verifyPosterImage(imageCandidates, sourceUrl, { fetchImpl = globalThis.fetch, lookupImpl = null, now = new Date() } = {}) {
  const srcUrlObj = posterPolicy.httpsUrl(sourceUrl);
  if (!srcUrlObj) {
    return {
      image_url: '/assets/placeholder-event.svg',
      image_source: null,
      image_origin_type: 'SVG_FALLBACK',
      image_verified_at: null,
      poster_check_status: 'INVALID_SOURCE_URL'
    };
  }

  for (const rawCandidate of imageCandidates) {
    const imgUrlObj = posterPolicy.posterUrl(rawCandidate, srcUrlObj.href);
    if (!imgUrlObj) continue;
    if (!posterPolicy.imageHostAllowed(imgUrlObj, srcUrlObj)) continue;

    // 0 bytes written to disk: HEAD first, Range GET (max 64 bytes) fallback only on 403/405.
    try {
      let res = await safeFetch(imgUrlObj.href, {
        method: 'HEAD',
        fetchImpl,
        lookupImpl,
        timeoutMs: 10000,
        maxBytes: 0,
        headers: { accept: 'image/*' }
      });

      if (res.status === 403 || res.status === 405) {
        res = await safeFetch(imgUrlObj.href, {
          method: 'GET',
          fetchImpl,
          lookupImpl,
          timeoutMs: 10000,
          maxBytes: 0,
          headers: { accept: 'image/*', range: 'bytes=0-63' }
        });
      }

      const isOkStatus = res.status === 200 || res.status === 206;
      const isImageType = /^image\/(?!svg\+xml)/i.test(res.contentType);
      if (isOkStatus && isImageType) {
        const originType = posterPolicy.isTicketing(imgUrlObj.hostname)
          ? 'PRIMARY_TICKETING'
          : 'OFFICIAL_PROMOTER';
        return {
          image_url: res.url,
          image_source: imgUrlObj.hostname,
          image_origin_type: originType,
          image_verified_at: formatWibTimestamp(now),
          poster_check_status: 'VERIFIED_IMAGE_HEADERS'
        };
      }
    } catch (_) {
      // Try next poster candidate safely
    }
  }

  return {
    image_url: '/assets/placeholder-event.svg',
    image_source: null,
    image_origin_type: 'SVG_FALLBACK',
    image_verified_at: null,
    poster_check_status: imageCandidates.length > 0 ? 'HOST_NOT_ALLOWED_OR_UNREACHABLE' : 'NO_POSTER_FOUND'
  };
}

function classifyAgainstCatalog(candidate, liveEvents, archivedEvents) {
  const candUrl = String(candidate.source_url || '').replace(/\/$/, '').toLowerCase();
  const candTitle = normalizeTextKey(candidate.canonical_name);
  const candDate = candidate.start_date || null;
  const candCity = normalizeTextKey(candidate.city);

  const matchesRow = (row) => {
    const urls = [row.source_url, row.official_event_url, row.official_ticket_url, row.metadata?.source_url]
      .filter(Boolean)
      .map(u => String(u).replace(/\/$/, '').toLowerCase());
    if (candUrl && urls.includes(candUrl)) return true;

    const rowDate = hygiene.getEffectiveEventDateWib(row);
    const rowTitle = normalizeTextKey(row.canonical_name || row.title || row.name);
    const rowCity = normalizeTextKey(row.city || row.venue_city);
    if (candTitle && rowTitle && candDate && rowDate === candDate) {
      if (candTitle === rowTitle) return true;
      const dedup = EventDeduplicationService.findDuplicateCandidate(
        { canonical_name: candTitle, city: candCity, start_date: candDate, venue_name: normalizeTextKey(candidate.venue) },
        [{ canonical_name: rowTitle, city: rowCity, start_date: rowDate, venue_name: normalizeTextKey(row.venue_name || row.venue) }]
      );
      if (dedup && dedup.isMatch) return true;
    }
    return false;
  };

  const liveMatch = (liveEvents || []).find(matchesRow);
  if (liveMatch) {
    const liveTicketStatus = liveMatch.ticket_status || liveMatch.metadata?.ticket_status || null;
    const liveShowDates = hygiene.normalizeShowDates(liveMatch);
    const hasNewShowDate = candidate.show_dates.some(d => !liveShowDates.includes(d) && d !== hygiene.getEffectiveEventDateWib(liveMatch));
    const soldOutChanged = candidate.ticket_status_signal &&
      ['SOLD_OUT', 'PARTIAL_SOLD_OUT_HIGH_DEMAND'].includes(candidate.ticket_status_signal) &&
      candidate.ticket_status_signal !== liveTicketStatus;

    if (hasNewShowDate || soldOutChanged) {
      return {
        dedup_status: 'EXISTING_UPDATE_SIGNAL',
        matched_event_id: liveMatch.id || liveMatch.event_id || null,
        update_reasons: [
          ...(hasNewShowDate ? ['NEW_SHOW_DATE_DETECTED'] : []),
          ...(soldOutChanged ? [`TICKET_STATUS_SIGNAL_${candidate.ticket_status_signal}`] : [])
        ]
      };
    }
    return {
      dedup_status: 'ALREADY_LIVE',
      matched_event_id: liveMatch.id || liveMatch.event_id || null,
      update_reasons: []
    };
  }

  const archivedMatch = (archivedEvents || []).find(matchesRow);
  if (archivedMatch) {
    return {
      dedup_status: 'ALREADY_ARCHIVED',
      matched_event_id: archivedMatch.id || archivedMatch.event_id || null,
      update_reasons: []
    };
  }

  return {
    dedup_status: 'NEW_CANDIDATE',
    matched_event_id: null,
    update_reasons: []
  };
}

async function fetchTikumCatalog(url, { fetchImpl = globalThis.fetch, lookupImpl = null } = {}) {
  try {
    const res = await safeFetch(url, {
      fetchImpl,
      lookupImpl,
      timeoutMs: 15000,
      maxBytes: 2 * 1024 * 1024,
      headers: { accept: 'application/json' }
    });
    if (!res.ok) return { ok: false, events: [], error: `HTTP_${res.status}` };
    const json = JSON.parse(res.text());
    const events = Array.isArray(json?.events) ? json.events : (Array.isArray(json) ? json : []);
    return { ok: true, events, error: null };
  } catch (err) {
    return { ok: false, events: [], error: redactErrorMessage(err) };
  }
}

async function collectApifyUrls({ apifyToken, actorId, fetchImpl = globalThis.fetch, lookupImpl = null }) {
  if (!apifyToken || !String(apifyToken).trim()) {
    return { enabled: false, urls: [], error: null };
  }
  const safeActor = normalizeActorId(actorId);
  const endpoint = `https://api.apify.com/v2/acts/${encodeURIComponent(safeActor)}/run-sync-get-dataset-items?timeout=60`;
  const payload = {
    directUrls: RADAR_IG_ACCOUNTS.map(handle => `https://www.instagram.com/${handle}/`),
    resultsType: 'posts',
    resultsLimit: APIFY_RESULTS_LIMIT_PER_ACCOUNT
  };
  try {
    const res = await safeFetch(endpoint, {
      method: 'POST',
      fetchImpl,
      lookupImpl,
      timeoutMs: 70000,
      maxBytes: 2 * 1024 * 1024,
      headers: {
        authorization: `Bearer ${String(apifyToken).trim()}`,
        'content-type': 'application/json',
        accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) return { enabled: true, urls: [], error: `APIFY_HTTP_${res.status}` };
    const items = JSON.parse(res.text());
    const urlSet = new Set();
    for (const item of Array.isArray(items) ? items : []) {
      const texts = [item?.externalUrl, item?.caption, item?.url].filter(Boolean).join(' ');
      for (const m of texts.matchAll(/https:\/\/[^\s"'<>)]+/gi)) {
        const clean = m[0].replace(/[.,;:!?]+$/, '');
        if (!/instagram\.com\/(?:p|reel|tv)\//i.test(clean)) {
          urlSet.add(clean);
        }
      }
    }
    return { enabled: true, urls: Array.from(urlSet).slice(0, 15), error: null };
  } catch (err) {
    return { enabled: true, urls: [], error: redactErrorMessage(err) };
  }
}

async function collectSerperUrls({ serperApiKey, fetchImpl = globalThis.fetch, lookupImpl = null }) {
  if (!serperApiKey || !String(serperApiKey).trim()) {
    return { enabled: false, urls: [], error: null };
  }
  const urlSet = new Set();
  const errors = [];
  for (const query of SERPER_FOCUSED_QUERIES.slice(0, MAX_SERPER_QUERIES)) {
    try {
      const res = await safeFetch('https://google.serper.dev/search', {
        method: 'POST',
        fetchImpl,
        lookupImpl,
        timeoutMs: 12000,
        maxBytes: 512 * 1024,
        headers: {
          'x-api-key': String(serperApiKey).trim(),
          'content-type': 'application/json',
          accept: 'application/json'
        },
        body: JSON.stringify({ q: query, num: 5 })
      });
      if (!res.ok) {
        errors.push(`SERPER_HTTP_${res.status}`);
        continue;
      }
      const data = JSON.parse(res.text());
      for (const item of Array.isArray(data?.organic) ? data.organic : []) {
        if (typeof item?.link === 'string' && item.link.startsWith('https://')) {
          urlSet.add(item.link.trim());
        }
      }
    } catch (err) {
      errors.push(redactErrorMessage(err));
    }
  }
  return {
    enabled: true,
    urls: Array.from(urlSet).slice(0, 20),
    error: errors.length ? errors.join('; ') : null
  };
}

async function inspectCandidateUrl(rawUrl, context) {
  const {
    todayWib,
    now,
    liveEvents,
    archivedEvents,
    fetchImpl = globalThis.fetch,
    lookupImpl = null,
    jinaApiKey = process.env.JINA_API_KEY,
    biFxSnapshot = null,
    sourceChannel = 'MANUAL_URL'
  } = context;

  // Step 1: Strict SSRF check before any network activity
  const ssrf = await validateExternalUrl(rawUrl, { lookupImpl });
  if (!ssrf.ok) {
    return {
      source_url: String(rawUrl || '').slice(0, 300),
      source_channel: sourceChannel,
      radar_status: 'SKIPPED_SSRF_REJECTED',
      ssrf_reason: ssrf.reason,
      provenance_status: 'HOST_REVIEW_REQUIRED',
      hero_page: false,
      hero_approved: false,
      hero_candidate: false,
      resale_listing_enabled: false,
      routing_bucket: 'STANDARD_CATALOG',
      review_flags: ['SSRF_REJECTED', ssrf.reason]
    };
  }

  const normalizedUrl = ssrf.url.href;
  const hostProv = evaluateHostProvenance(normalizedUrl);
  const reviewFlags = [];
  if (hostProv.provenance_status === 'HOST_REVIEW_REQUIRED') {
    reviewFlags.push('HOST_REVIEW_REQUIRED');
  }

  // Step 2: Direct SSRF-safe HTML fetch
  let htmlMeta = {
    title: '', description: '', images: [], show_dates: [],
    venue: '', city: '', country: '', offer_price: null, availability: '', plain_text: ''
  };
  let directOk = false;
  try {
    const res = await safeFetch(normalizedUrl, {
      fetchImpl,
      lookupImpl,
      timeoutMs: 12000,
      maxBytes: 1500 * 1024,
      headers: { accept: 'text/html,application/xhtml+xml' }
    });
    if (res.ok && res.text()) {
      htmlMeta = extractHtmlMetadata(res.text(), normalizedUrl);
      directOk = true;
    }
  } catch (_) {
    // Fallback to Jina Reader below
  }

  // Step 3: Jina Reader fallback/enrichment when direct fetch blocked or sparse
  let jinaText = '';
  const needsJina = !directOk || htmlMeta.plain_text.length < 300 || !htmlMeta.offer_price;
  if (needsJina) {
    try {
      const headers = { accept: 'text/plain,text/markdown' };
      if (jinaApiKey && String(jinaApiKey).trim()) {
        headers.authorization = `Bearer ${String(jinaApiKey).trim()}`;
      }
      const jinaRes = await safeFetch(`${JINA_READER_PREFIX}${normalizedUrl}`, {
        fetchImpl,
        lookupImpl,
        timeoutMs: 15000,
        maxBytes: 512 * 1024,
        headers
      });
      if (jinaRes.ok) {
        jinaText = jinaRes.text().slice(0, 40000);
      }
    } catch (_) {
      // Non-fatal; continue with direct metadata if available
    }
  }

  const combinedText = [htmlMeta.title, htmlMeta.description, htmlMeta.plain_text, jinaText].filter(Boolean).join('\n');
  const titleFromJina = (() => {
    const m = jinaText.match(/^Title:\s*(.+)$/m);
    return m ? m[1].trim() : '';
  })();
  const canonicalName = (htmlMeta.title || titleFromJina || hostProv.hostname).slice(0, 200);

  // Extract show dates (multi-day preserved; never fabricate date range!)
  const showDates = htmlMeta.show_dates.length > 0
    ? htmlMeta.show_dates
    : extractAllTextDates(combinedText).slice(0, 10);
  const startDate = showDates[0] || null;
  const eligibleShowDates = startDate
    ? hygiene.getEligibleShowDates({ start_date: startDate, show_dates: showDates }, todayWib)
    : [];
  const inWindow = eligibleShowDates.length > 0;
  if (!startDate) reviewFlags.push('DATE_REVIEW_REQUIRED');
  else if (!inWindow) reviewFlags.push('OUT_OF_WINDOW');

  // Price evaluation against OFFICIAL_MIN_TICKET_PRICE (Rp 300.000)
  const rawPrice = htmlMeta.offer_price || extractPriceFromText(combinedText);
  const priceEval = evaluatePriceQualification(rawPrice, biFxSnapshot);
  if (priceEval.status === 'PRICE_REVIEW_REQUIRED' || priceEval.status === 'PENDING_VERIFICATION') {
    reviewFlags.push('PRICE_REVIEW_REQUIRED');
  }

  // Transfer policy & ticket demand signals
  const transferSignal = classifyTransferPolicy(combinedText);
  const transferPolicyField = ['ALLOWED_WITH_POA', 'OFFICIAL_APP_TRANSFER', 'BELOW_FACE_VALUE_ONLY', 'NON_TRANSFERABLE_ID_LOCK'].includes(transferSignal)
    ? transferSignal
    : null;
  if (transferSignal === 'UNKNOWN_REVIEW_REQUIRED') {
    reviewFlags.push('TRANSFER_POLICY_REVIEW_REQUIRED');
  }

  const ticketStatusSignal = classifyTicketStatusSignal(combinedText, htmlMeta.availability);
  const picCoverageStatus = mapPicCoverageStatus({
    city: htmlMeta.city || '',
    venue_name: htmlMeta.venue || '',
    country: htmlMeta.country || ''
  });

  // Step 4: Verify poster image via HEAD / Range GET (0 bytes written to disk)
  const poster = await verifyPosterImage(htmlMeta.images, normalizedUrl, { fetchImpl, lookupImpl, now });
  if (poster.image_origin_type === 'SVG_FALLBACK') {
    reviewFlags.push('POSTER_REVIEW_REQUIRED');
  }

  // Step 5: Deduplicate against live & archived catalog
  const dedup = classifyAgainstCatalog({
    source_url: normalizedUrl,
    canonical_name: canonicalName,
    start_date: startDate,
    show_dates: showDates,
    venue: htmlMeta.venue,
    city: htmlMeta.city,
    ticket_status_signal: ticketStatusSignal
  }, liveEvents, archivedEvents);

  // Determine radar_status
  let radarStatus = dedup.dedup_status;
  if (startDate && !inWindow && dedup.dedup_status === 'NEW_CANDIDATE') {
    radarStatus = 'SKIPPED_OUT_OF_WINDOW';
  } else if (priceEval.status === 'EXCLUDED_PRICE_TOO_LOW' && dedup.dedup_status === 'NEW_CANDIDATE') {
    radarStatus = 'SKIPPED_PRICE_TOO_LOW';
  }

  // Safety lock: NEVER auto-approve hero_page or resale_listing_enabled!
  const heroEligibleTransfer = transferSignal !== 'NON_TRANSFERABLE_ID_LOCK' && transferSignal !== 'BELOW_FACE_VALUE_ONLY';
  const isSoldOutSignal = ticketStatusSignal === 'SOLD_OUT' || ticketStatusSignal === 'PARTIAL_SOLD_OUT_HIGH_DEMAND';
  const heroCandidate = Boolean(
    ['NEW_CANDIDATE', 'EXISTING_UPDATE_SIGNAL'].includes(radarStatus) &&
    inWindow &&
    priceEval.qualified &&
    heroEligibleTransfer &&
    isSoldOutSignal &&
    picCoverageStatus === 'ACTIVE_JAKARTA'
  );

  const eventId = `${slugify(canonicalName).slice(0, 52)}${startDate ? '-' + startDate : ''}`.slice(0, 64);

  return {
    event_id: eventId,
    slug: eventId,
    canonical_name: canonicalName,
    category: hygiene.normalizeCategory(inferCategory(combinedText, normalizedUrl)),
    venue: htmlMeta.venue || null,
    city: htmlMeta.city || null,
    country: htmlMeta.country || hygiene.classifyEventCoverage({ city: htmlMeta.city, venue_name: htmlMeta.venue, country: htmlMeta.country }).countryCode,
    start_date: startDate,
    show_dates: showDates,
    eligible_show_dates: eligibleShowDates,
    in_window: inWindow,
    min_face_value_idr: priceEval.min_face_value_idr,
    max_face_value_idr: priceEval.max_face_value_idr,
    original_currency: priceEval.original_currency,
    original_min_price: priceEval.original_min_price,
    original_max_price: priceEval.original_max_price,
    price_qualification_status: priceEval.status,
    price_qualification_reason: priceEval.reason,
    transfer_policy: transferPolicyField,
    transfer_policy_signal: transferSignal,
    ticket_status_signal: ticketStatusSignal,
    ticket_status_verified: false,
    pic_coverage_status: picCoverageStatus,
    hero_candidate: heroCandidate,
    hero_page: false,
    hero_approved: false,
    resale_listing_enabled: false,
    routing_bucket: 'STANDARD_CATALOG',
    image_url: poster.image_url,
    image_source: poster.image_source,
    image_origin_type: poster.image_origin_type,
    image_verified_at: poster.image_verified_at,
    poster_check_status: poster.poster_check_status,
    source_url: normalizedUrl,
    source_channel: sourceChannel,
    source_host: hostProv.hostname,
    provenance_status: hostProv.provenance_status,
    allowlist_match: hostProv.allowlist_match,
    radar_status: radarStatus,
    matched_event_id: dedup.matched_event_id,
    update_reasons: dedup.update_reasons,
    review_flags: [...new Set(reviewFlags)]
  };
}

function buildMarkdownSummary(report) {
  const s = report.summary;
  const lines = [
    '## TIKUM Event Radar Report ($0 Human-in-the-Loop)',
    '',
    `- **Scanned at (WIB):** \`${report.scanned_at_wib}\``,
    `- **Active Window (WIB H+7..H+120):** \`${report.event_window.from}\` s.d. \`${report.event_window.through}\``,
    `- **Scanner Status:** \`${report.scanner_status}\``,
    `- **Collectors:** manual=\`${report.collectors.manual_urls}\`, apify=\`${report.collectors.apify_enabled ? 'ON' : 'OFF'}\`, serper=\`${report.collectors.serper_enabled ? 'ON' : 'OFF'}\`, jina_key=\`${report.collectors.jina_key_configured ? 'SET' : 'FREE_TIER'}\``,
    `- **Live Baseline:** active=\`${report.live_catalog.active_count}\`, archived=\`${report.live_catalog.archived_count}\``,
    `- **Counts:** NEW=\`${s.new_candidates}\`, UPDATE_SIGNAL=\`${s.update_signals}\`, ALREADY_LIVE=\`${s.already_live}\`, SKIPPED=\`${s.skipped}\`, HOST_REVIEW_REQUIRED=\`${s.host_review_required}\`, SSRF_REJECTED=\`${s.ssrf_rejected}\``,
    ''
  ];

  if (report.scanner_status === 'DEGRADED_AWAITING_OPTIONAL_KEYS') {
    lines.push('> **Graceful Degradation ($0):** Neither `APIFY_TOKEN` nor `SERPER_API_KEY` is configured and no `--candidate-urls` were provided. Configure optional secrets in GitHub Settings or run via `workflow_dispatch` with `candidate_urls` to verify specific event URLs.');
    lines.push('');
  }

  const actionable = report.candidates.filter(c => ['NEW_CANDIDATE', 'EXISTING_UPDATE_SIGNAL'].includes(c.radar_status));
  const others = report.candidates.filter(c => !['NEW_CANDIDATE', 'EXISTING_UPDATE_SIGNAL'].includes(c.radar_status));

  if (actionable.length > 0) {
    lines.push('### Actionable Candidates (Manual Review Required — `hero_page=false`, `resale_listing_enabled=false`)');
    lines.push('');
    lines.push('| Status | Event | Date(s) | Min Price (IDR) | Transfer Signal | PIC | Provenance | Poster | Flags |');
    lines.push('| --- | --- | --- | ---: | --- | --- | --- | --- | --- |');
    for (const c of actionable) {
      lines.push(`| ${c.radar_status} | [${c.canonical_name}](${c.source_url}) | ${c.show_dates.join(', ') || 'TBD'} | ${c.min_face_value_idr ?? '-'} | ${c.transfer_policy_signal} | ${c.pic_coverage_status} | ${c.provenance_status} | ${c.image_origin_type} | ${c.review_flags.join(', ') || '-'} |`);
    }
    lines.push('');
  }

  if (others.length > 0) {
    lines.push('### Already Live / Skipped / Rejected');
    lines.push('');
    lines.push('| Status | URL / Event | Date(s) | Price Status | Provenance | Flags |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const c of others) {
      lines.push(`| ${c.radar_status} | ${c.canonical_name || c.source_url} | ${(c.show_dates || []).join(', ') || '-'} | ${c.price_qualification_status || '-'} | ${c.provenance_status} | ${(c.review_flags || []).join(', ') || '-'} |`);
    }
    lines.push('');
  }

  lines.push('> **Safety Lock:** This scanner performs zero database writes, downloads zero image bytes to disk, never calls the scheduled archive endpoint, and never activates `hero_page` or `resale_listing_enabled`.');
  lines.push('');
  return lines.join('\n');
}

async function runScan(options = {}) {
  const {
    now = new Date(),
    candidateUrls = [],
    seedUrls = parseUrlList(process.env.RADAR_SEED_URLS || ''),
    apifyToken = process.env.APIFY_TOKEN || '',
    apifyActorId = process.env.APIFY_IG_ACTOR_ID || DEFAULT_APIFY_IG_ACTOR_ID,
    serperApiKey = process.env.SERPER_API_KEY || '',
    jinaApiKey = process.env.JINA_API_KEY || '',
    biFxSnapshot = null,
    fetchImpl = globalThis.fetch,
    lookupImpl = null
  } = options;

  const todayWib = hygiene.getTodayWibIso(now);
  const windowRange = hygiene.eventWindow(todayWib);
  const manualUrls = [...new Set(candidateUrls.filter(Boolean))];
  const apifyEnabled = Boolean(apifyToken && String(apifyToken).trim());
  const serperEnabled = Boolean(serperApiKey && String(serperApiKey).trim());

  const [liveCatalog, archivedCatalog, apifyResult, serperResult] = await Promise.all([
    fetchTikumCatalog(TIKUM_LIVE_EVENTS_URL, { fetchImpl, lookupImpl }),
    fetchTikumCatalog(TIKUM_ARCHIVED_EVENTS_URL, { fetchImpl, lookupImpl }),
    collectApifyUrls({ apifyToken, actorId: apifyActorId, fetchImpl, lookupImpl }),
    collectSerperUrls({ serperApiKey, fetchImpl, lookupImpl })
  ]);

  const tagged = [];
  const seenUrls = new Set();
  const pushUrls = (urls, channel) => {
    for (const u of urls) {
      const trimmed = String(u || '').trim();
      if (!trimmed || seenUrls.has(trimmed)) continue;
      seenUrls.add(trimmed);
      tagged.push({ url: trimmed, channel });
    }
  };
  pushUrls(manualUrls, 'MANUAL_URL');
  pushUrls(apifyResult.urls, 'APIFY_INSTAGRAM');
  pushUrls(serperResult.urls, 'SERPER_SEARCH');
  pushUrls(seedUrls, 'SEED_URL');

  const toInspect = tagged.slice(0, MAX_CANDIDATE_URLS);
  const candidates = [];
  for (const item of toInspect) {
    const inspected = await inspectCandidateUrl(item.url, {
      todayWib,
      now,
      liveEvents: liveCatalog.events,
      archivedEvents: archivedCatalog.events,
      fetchImpl,
      lookupImpl,
      jinaApiKey,
      biFxSnapshot,
      sourceChannel: item.channel
    });
    candidates.push(inspected);
  }

  const summary = {
    total_inspected: candidates.length,
    new_candidates: candidates.filter(c => c.radar_status === 'NEW_CANDIDATE').length,
    update_signals: candidates.filter(c => c.radar_status === 'EXISTING_UPDATE_SIGNAL').length,
    already_live: candidates.filter(c => c.radar_status === 'ALREADY_LIVE').length,
    already_archived: candidates.filter(c => c.radar_status === 'ALREADY_ARCHIVED').length,
    skipped: candidates.filter(c => c.radar_status.startsWith('SKIPPED_')).length,
    host_review_required: candidates.filter(c => c.provenance_status === 'HOST_REVIEW_REQUIRED').length,
    ssrf_rejected: candidates.filter(c => c.radar_status === 'SKIPPED_SSRF_REJECTED').length
  };

  let scannerStatus = 'OK';
  if (!apifyEnabled && !serperEnabled && manualUrls.length === 0 && seedUrls.length === 0) {
    scannerStatus = 'DEGRADED_AWAITING_OPTIONAL_KEYS';
  }

  const report = {
    scanned_at_wib: formatWibTimestamp(now),
    today_wib: todayWib,
    event_window: windowRange,
    min_ticket_price_idr: OFFICIAL_MIN_TICKET_PRICE,
    scanner_status: scannerStatus,
    collectors: {
      manual_urls: manualUrls.length,
      seed_urls: seedUrls.length,
      apify_enabled: apifyEnabled,
      apify_urls_found: apifyResult.urls.length,
      apify_error: apifyResult.error,
      serper_enabled: serperEnabled,
      serper_urls_found: serperResult.urls.length,
      serper_error: serperResult.error,
      jina_key_configured: Boolean(jinaApiKey && String(jinaApiKey).trim())
    },
    live_catalog: {
      ok: liveCatalog.ok,
      active_count: liveCatalog.events.length,
      archived_ok: archivedCatalog.ok,
      archived_count: archivedCatalog.events.length,
      error: liveCatalog.error || archivedCatalog.error || null
    },
    summary,
    candidates
  };

  return {
    report,
    markdown: buildMarkdownSummary(report)
  };
}

function parseCliArgs(argv) {
  const args = { dryRun: false, candidateUrls: [], outputJson: null, outputMd: null };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--candidate-urls' && i + 1 < argv.length) {
      args.candidateUrls.push(...parseUrlList(argv[++i]));
    } else if (token === '--output-json' && argv[i + 1]) {
      args.outputJson = argv[++i];
    } else if (token === '--output-md' && argv[i + 1]) {
      args.outputMd = argv[++i];
    } else {
      throw new Error(`UNKNOWN_ARG:${token}`);
    }
  }
  if (args.candidateUrls.length === 0 && process.env.CANDIDATE_URLS) {
    args.candidateUrls.push(...parseUrlList(process.env.CANDIDATE_URLS));
  }
  return args;
}

function writeFileEnsureDir(filePath, content) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf8');
}

async function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  const { report, markdown } = await runScan({ candidateUrls: args.candidateUrls });

  if (args.outputJson) {
    writeFileEnsureDir(args.outputJson, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (args.outputMd) {
    writeFileEnsureDir(args.outputMd, `${markdown}\n`);
  }

  if (args.dryRun || (!args.outputJson && !args.outputMd)) {
    console.log(markdown);
    console.log(JSON.stringify({
      scanner_status: report.scanner_status,
      summary: report.summary
    }, null, 2));
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(`EVENT_RADAR_FAILED: ${redactErrorMessage(err)}`);
    process.exitCode = 1;
  });
}

module.exports = {
  SERPER_FOCUSED_QUERIES,
  RADAR_IG_ACCOUNTS,
  APMI_PROMOTER_HOSTS,
  parseUrlList,
  evaluateHostProvenance,
  classifyTransferPolicy,
  classifyTicketStatusSignal,
  mapPicCoverageStatus,
  extractHtmlMetadata,
  extractPriceFromText,
  evaluatePriceQualification,
  verifyPosterImage,
  classifyAgainstCatalog,
  inspectCandidateUrl,
  buildMarkdownSummary,
  runScan,
  parseCliArgs
};

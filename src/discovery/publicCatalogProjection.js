'use strict';

/**
 * Public Read-Only Event Projection & GEO Query Layer
 *
 * Strict allowlist-only projection for /api/public/*, /events/kota/:city,
 * /llms.txt, /llms-full.txt, and /sitemap.xml.
 *
 * Privacy / Security Invariant:
 *   NEVER exposes emails, phone numbers, PIC contacts, private evidence,
 *   account data, buyer/seller IDs, admin notes, or unpublished/draft events.
 */

const { canonicalRegistry } = require('./CanonicalEventRegistry');
const { isUnverifiedLead } = require('./CatalogSafety');
const { isDuplicateMergedRecord, deduplicateEvents, getTodayWibIso } = require('./CatalogHygienePolicy');
const { EventTemporalLifecycleEngine } = require('./EventTemporalLifecycleEngine');
const { CuratedCatalogPolicy } = require('./CuratedCatalogPolicy');

const CANONICAL_ORIGIN = 'https://tikum.app';
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;
const MAX_QUERY_LEN = 100;

const ALLOWED_PUBLIC_FIELDS = Object.freeze([
  'slug',
  'title',
  'summary',
  'category',
  'city',
  'venue_name',
  'venue_address_public',
  'start_at',
  'end_at',
  'price_min_idr',
  'price_max_idr',
  'currency',
  'availability_status',
  'organizer_name',
  'organizer_verified',
  'canonical_url',
  'updated_at'
]);

const CITY_DISPLAY_MAP = Object.freeze({
  jakarta: 'Jakarta',
  bandung: 'Bandung',
  surabaya: 'Surabaya',
  yogyakarta: 'Yogyakarta',
  tangerang: 'Tangerang',
  bekasi: 'Bekasi',
  bogor: 'Bogor',
  depok: 'Depok',
  bali: 'Bali',
  denpasar: 'Denpasar',
  malang: 'Malang',
  semarang: 'Semarang',
  medan: 'Medan',
  makassar: 'Makassar',
  singapore: 'Singapore',
  'kuala-lumpur': 'Kuala Lumpur',
  bangkok: 'Bangkok',
  pasay: 'Pasay',
  manila: 'Manila',
  'ho-chi-minh-city': 'Ho Chi Minh City',
  'lombok-tengah': 'Lombok Tengah',
  'lombok-timur': 'Lombok Timur',
  buriram: 'Buriram',
  pattaya: 'Pattaya',
  sepang: 'Sepang'
});

function slugifyCity(rawCity) {
  if (!rawCity || typeof rawCity !== 'string') return '';
  const primary = rawCity.split(',')[0].trim();
  return primary
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeCityDisplay(rawCity) {
  if (!rawCity || typeof rawCity !== 'string') return '';
  const slug = slugifyCity(rawCity);
  if (CITY_DISPLAY_MAP[slug]) return CITY_DISPLAY_MAP[slug];
  return rawCity.split(',')[0].trim();
}

/**
 * Formats a date/timestamp string into ISO 8601 WIB (+07:00).
 * Returns null if missing or unparseable.
 */
function toWibIso(value) {
  if (!value) return null;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    return formatMsAsWib(value.getTime());
  }
  const str = String(value).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return `${str}T00:00:00+07:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?\+07:00$/.test(str)) {
    return str.length === 22 ? `${str.slice(0, 16)}:00+07:00` : str;
  }
  const ms = Date.parse(str);
  if (!Number.isFinite(ms)) return null;
  return formatMsAsWib(ms);
}

function formatMsAsWib(ms) {
  const shifted = new Date(ms + 7 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}+07:00`;
}

function positiveIntOrNull(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

/**
 * Strips any potential contact strings (email / phone) from free-text summary/address
 * as defense-in-depth before exposing publicly.
 */
function sanitizePublicText(value, maxLen = 320) {
  if (!value || typeof value !== 'string') return '';
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '')
    .replace(/(?:\+62|62|0)\s*8[\d\s\-()]{7,15}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function isPubliclyPublishedEvent(event) {
  if (!event || typeof event !== 'object') return false;
  if (isUnverifiedLead(event)) return false;
  if (isDuplicateMergedRecord(event)) return false;
  if (event.public_visibility === false) return false;
  if (event.metadata?.public_visibility === false) return false;

  const statusUpper = String(event.status || event.event_status || '').toUpperCase();
  const lifecycleUpper = String(event.lifecycle_status || '').toUpperCase();
  const archiveUpper = String(event.archive_status || '').toUpperCase();
  if (['DRAFT', 'PRIVATE', 'UNPUBLISHED', 'REJECTED', 'CANCELLED', 'CANCELED', 'DIBATALKAN', 'DUPLICATE_MERGED'].includes(statusUpper)) {
    return false;
  }
  if (['DRAFT', 'PRIVATE', 'UNPUBLISHED', 'REJECTED', 'CANCELLED', 'CANCELED', 'DUPLICATE_MERGED'].includes(lifecycleUpper)) {
    return false;
  }
  if (['ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(archiveUpper)) {
    return false;
  }

  const verStatus = String(event.verification_status || '').toUpperCase();
  const isVerified = event.is_verified === true &&
    ['VERIFIED', 'PRIMARY_SOURCE_VERIFIED', 'PARTIALLY_VERIFIED'].includes(verStatus);
  if (!isVerified) return false;
  if (!event.slug || typeof event.slug !== 'string') return false;

  // Enforce official price qualification gate when event carries price info
  const hasPriceSignal = Boolean(event.min_price || event.lowest_official_price || event.original_min_price || event.min_face_value_idr);
  if (hasPriceSignal) {
    try {
      const qual = CuratedCatalogPolicy.evaluateOfficialPriceQualification(event);
      if (qual && qual.qualified === false) return false;
    } catch (_) {}
  }

  return true;
}

function resolveAvailabilityStatus(event, now = new Date()) {
  const statusUpper = String(event.status || event.event_status || '').toUpperCase();
  const lifecycleUpper = String(event.lifecycle_status || '').toUpperCase();
  const ticketUpper = String(event.ticket_status || event.metadata?.ticket_status || event.primary_ticket_status || '').toUpperCase();
  const expired = EventTemporalLifecycleEngine.isEventExpired(event, now) ||
    ['PAST', 'PAST_EVENT', 'COMPLETED', 'EXPIRED', 'ARCHIVED'].includes(lifecycleUpper) ||
    ['PAST', 'PAST_EVENT', 'COMPLETED', 'EXPIRED', 'ARCHIVED'].includes(statusUpper);

  if (expired) return 'ended';
  if (ticketUpper === 'SOLD_OUT') return 'sold_out';
  if (ticketUpper === 'PARTIAL_SOLD_OUT' || ticketUpper === 'PARTIAL_SOLD_OUT_HIGH_DEMAND' || ticketUpper === 'LIMITED') return 'limited';
  return 'available';
}

/**
 * Projects a canonical event into the strict public allowlist schema.
 */
function projectPublicEvent(event, now = new Date()) {
  const slug = String(event.slug).trim();
  const title = sanitizePublicText(String(event.canonical_name || event.title || event.name || ''), 200);
  const rawCity = String(event.city || event.venue_city || '').trim();
  const city = normalizeCityDisplay(rawCity);
  const venueName = sanitizePublicText(String(event.venue_name || event.venue || ''), 200);
  const province = sanitizePublicText(String(event.province || ''), 100);
  const rawAddress = event.venue_address || event.street_address || event.metadata?.venue_address || '';
  const venueAddressPublic = sanitizePublicText(
    rawAddress || [venueName, city, province].filter(Boolean).join(', '),
    240
  );

  const rawStart = event.start_datetime || event.event_start_at || event.start_at || event.start_date || event.date || null;
  const rawEnd = event.end_datetime || event.event_end_at || event.end_at || event.end_date || null;
  const startAt = toWibIso(rawStart);
  const endAt = toWibIso(rawEnd);

  const origCurrency = String(event.original_currency || event.currency || event.metadata?.original_currency || 'IDR').toUpperCase();
  const minPriceRaw = origCurrency === 'IDR'
    ? (event.min_face_value_idr ?? event.min_price ?? event.lowest_official_price ?? event.original_min_price)
    : (event.min_face_value_idr ?? (event.currency === 'IDR' ? event.min_price : null));
  const maxPriceRaw = origCurrency === 'IDR'
    ? (event.max_price ?? event.original_max_price ?? minPriceRaw)
    : (event.currency === 'IDR' ? event.max_price : minPriceRaw);

  const priceMinIdr = positiveIntOrNull(minPriceRaw);
  const priceMaxIdr = positiveIntOrNull(maxPriceRaw) || priceMinIdr;

  const rawCategory = String(event.category || event.event_type || 'EVENT').trim().toUpperCase();
  const organizerName = sanitizePublicText(String(event.organizer_name || event.promoter || ''), 160) || null;
  const organizerVerified = Boolean(
    event.is_verified === true &&
    ['PRIMARY_SOURCE_VERIFIED', 'VERIFIED'].includes(String(event.verification_status || '').toUpperCase())
  );

  const rawDesc = event.description || '';
  const summary = sanitizePublicText(
    rawDesc || `${title}${venueName ? ` di ${venueName}` : ''}${city ? `, ${city}` : ''}. Informasi jadwal resmi dan ketersediaan tiket terverifikasi di TIKUM.`,
    320
  );

  const updatedAt = toWibIso(event.updated_at || event.last_verified_at || event.verified_at) || formatMsAsWib(now.getTime());

  // Strict allowlist construction — no spread of raw event or metadata!
  return {
    slug,
    title,
    summary,
    category: rawCategory,
    city,
    venue_name: venueName,
    venue_address_public: venueAddressPublic,
    start_at: startAt,
    end_at: endAt,
    price_min_idr: priceMinIdr,
    price_max_idr: priceMaxIdr,
    currency: 'IDR',
    availability_status: resolveAvailabilityStatus(event, now),
    organizer_name: organizerName,
    organizer_verified: organizerVerified,
    canonical_url: `${CANONICAL_ORIGIN}/events/${encodeURIComponent(slug)}`,
    updated_at: updatedAt
  };
}

function loadRawEvents(sourceEvents) {
  if (Array.isArray(sourceEvents)) return sourceEvents;
  return canonicalRegistry.getAllEvents();
}

function getAllPublicProjectedEvents({ events = null, status = 'upcoming', now = new Date() } = {}) {
  const raw = loadRawEvents(events).filter(isPubliclyPublishedEvent);
  const deduped = deduplicateEvents(raw);
  const todayWib = getTodayWibIso(now);

  const projected = deduped
    .map(ev => ({ raw: ev, pub: projectPublicEvent(ev, now) }))
    .filter(({ raw: ev, pub }) => {
      if (status === 'all') return true;
      const dateStr = pub.start_at ? pub.start_at.slice(0, 10) : '';
      if (dateStr && dateStr < todayWib) return false;
      return pub.availability_status !== 'ended';
    })
    .map(({ pub }) => pub);

  projected.sort((a, b) => {
    const da = a.start_at || '9999-12-31T00:00:00+07:00';
    const db = b.start_at || '9999-12-31T00:00:00+07:00';
    if (da !== db) return da.localeCompare(db);
    return a.slug.localeCompare(b.slug);
  });

  return projected;
}

function parseDateFilter(val) {
  if (!val || typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  return trimmed;
}

function clampInt(val, fallback, min, max) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number.parseInt(String(val), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function getPublicEvents(params = {}, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const statusParam = String(params.status || 'upcoming').trim().toLowerCase() === 'all' ? 'all' : 'upcoming';
  const cityFilter = typeof params.city === 'string' ? slugifyCity(params.city.slice(0, 80)) : '';
  const categoryFilter = typeof params.category === 'string' ? params.category.slice(0, 60).trim().toUpperCase().replace(/-/g, '_') : '';
  const queryFilter = typeof params.q === 'string' ? params.q.slice(0, MAX_QUERY_LEN).trim().toLowerCase() : '';
  const fromDate = parseDateFilter(params.from);
  const toDate = parseDateFilter(params.to);
  const limit = clampInt(params.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
  const offset = clampInt(params.offset, 0, 0, 10000);

  let items = getAllPublicProjectedEvents({ events: options.events, status: statusParam, now });

  if (cityFilter) {
    items = items.filter(e => slugifyCity(e.city) === cityFilter);
  }
  if (categoryFilter) {
    items = items.filter(e => e.category.toUpperCase() === categoryFilter || e.category.toUpperCase().includes(categoryFilter));
  }
  if (queryFilter) {
    items = items.filter(e =>
      `${e.title} ${e.summary} ${e.venue_name} ${e.city} ${e.organizer_name || ''}`.toLowerCase().includes(queryFilter)
    );
  }
  if (fromDate) {
    items = items.filter(e => e.start_at && e.start_at.slice(0, 10) >= fromDate);
  }
  if (toDate) {
    items = items.filter(e => e.start_at && e.start_at.slice(0, 10) <= toDate);
  }

  const total = items.length;
  const page = items.slice(offset, offset + limit);

  return {
    source: 'tikum.app',
    generated_at: formatMsAsWib(now.getTime()),
    total,
    limit,
    offset,
    events: page
  };
}

function getPublicEventBySlug(slug, options = {}) {
  if (!slug || typeof slug !== 'string') return null;
  const safeSlug = slug.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9\-_]{0,160}$/i.test(safeSlug)) return null;
  const now = options.now instanceof Date ? options.now : new Date();
  const all = getAllPublicProjectedEvents({ events: options.events, status: 'all', now });
  return all.find(e => e.slug.toLowerCase() === safeSlug) || null;
}

function getPublicCities(options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const all = getAllPublicProjectedEvents({ events: options.events, status: 'all', now });
  const upcomingSet = new Set(getAllPublicProjectedEvents({ events: options.events, status: 'upcoming', now }).map(e => e.slug));
  const map = new Map();

  for (const ev of all) {
    const slug = slugifyCity(ev.city);
    if (!slug) continue;
    if (!map.has(slug)) {
      map.set(slug, {
        slug,
        name: normalizeCityDisplay(ev.city),
        upcoming_count: 0,
        total_count: 0,
        url: `${CANONICAL_ORIGIN}/events/kota/${encodeURIComponent(slug)}`
      });
    }
    const entry = map.get(slug);
    entry.total_count += 1;
    if (upcomingSet.has(ev.slug)) entry.upcoming_count += 1;
  }

  const cities = Array.from(map.values())
    .sort((a, b) => (b.upcoming_count - a.upcoming_count) || (b.total_count - a.total_count) || a.name.localeCompare(b.name));

  return {
    source: 'tikum.app',
    generated_at: formatMsAsWib(now.getTime()),
    total: cities.length,
    cities
  };
}

function buildOpenApiSpec() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'TIKUM Public Read-Only Events API',
      version: '1.0.0',
      description: 'Read-only, privacy-safe public catalog API for verified live events indexed on tikum.app. No authentication required. Exposes public event metadata only (no personal data, contacts, or internal records).'
    },
    servers: [{ url: CANONICAL_ORIGIN, description: 'TIKUM Production' }],
    paths: {
      '/api/public/events': {
        get: {
          operationId: 'listPublicEvents',
          summary: 'List published public events',
          parameters: [
            { name: 'city', in: 'query', schema: { type: 'string' }, description: 'City slug filter (e.g. jakarta, bandung, surabaya)' },
            { name: 'category', in: 'query', schema: { type: 'string' }, description: 'Category filter (e.g. CONCERT, FESTIVAL, SPORTS, COMEDY)' },
            { name: 'q', in: 'query', schema: { type: 'string', maxLength: MAX_QUERY_LEN }, description: 'Free-text search across title, venue, city, and organizer' },
            { name: 'from', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Start date lower bound (YYYY-MM-DD)' },
            { name: 'to', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Start date upper bound (YYYY-MM-DD)' },
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['upcoming', 'all'], default: 'upcoming' }, description: 'Filter upcoming events or include past events' },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, default: DEFAULT_LIMIT } },
            { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } }
          ],
          responses: {
            '200': {
              description: 'Paginated list of public events',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['source', 'generated_at', 'total', 'limit', 'offset', 'events'],
                    properties: {
                      source: { type: 'string', const: 'tikum.app' },
                      generated_at: { type: 'string', format: 'date-time' },
                      total: { type: 'integer' },
                      limit: { type: 'integer' },
                      offset: { type: 'integer' },
                      events: { type: 'array', items: { $ref: '#/components/schemas/PublicEvent' } }
                    }
                  }
                }
              }
            }
          }
        }
      },
      '/api/public/events/{slug}': {
        get: {
          operationId: 'getPublicEventBySlug',
          summary: 'Get a single published public event by slug',
          parameters: [
            { name: 'slug', in: 'path', required: true, schema: { type: 'string' } }
          ],
          responses: {
            '200': {
              description: 'Public event detail',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['source', 'generated_at', 'event'],
                    properties: {
                      source: { type: 'string', const: 'tikum.app' },
                      generated_at: { type: 'string', format: 'date-time' },
                      event: { $ref: '#/components/schemas/PublicEvent' }
                    }
                  }
                }
              }
            },
            '404': { description: 'Event not found or not publicly published' }
          }
        }
      },
      '/api/public/cities': {
        get: {
          operationId: 'listPublicCities',
          summary: 'List cities with published public events',
          responses: {
            '200': {
              description: 'Active cities with upcoming event counts',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['source', 'generated_at', 'total', 'cities'],
                    properties: {
                      source: { type: 'string', const: 'tikum.app' },
                      generated_at: { type: 'string', format: 'date-time' },
                      total: { type: 'integer' },
                      cities: { type: 'array', items: { $ref: '#/components/schemas/PublicCity' } }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    components: {
      schemas: {
        PublicEvent: {
          type: 'object',
          additionalProperties: false,
          properties: {
            slug: { type: 'string' },
            title: { type: 'string' },
            summary: { type: 'string' },
            category: { type: 'string' },
            city: { type: 'string' },
            venue_name: { type: 'string' },
            venue_address_public: { type: 'string' },
            start_at: { type: ['string', 'null'], format: 'date-time' },
            end_at: { type: ['string', 'null'], format: 'date-time' },
            price_min_idr: { type: ['integer', 'null'] },
            price_max_idr: { type: ['integer', 'null'] },
            currency: { type: 'string', const: 'IDR' },
            availability_status: { type: 'string', enum: ['available', 'limited', 'sold_out', 'ended'] },
            organizer_name: { type: ['string', 'null'] },
            organizer_verified: { type: 'boolean' },
            canonical_url: { type: 'string', format: 'uri' },
            updated_at: { type: 'string', format: 'date-time' }
          }
        },
        PublicCity: {
          type: 'object',
          additionalProperties: false,
          properties: {
            slug: { type: 'string' },
            name: { type: 'string' },
            upcoming_count: { type: 'integer' },
            total_count: { type: 'integer' },
            url: { type: 'string', format: 'uri' }
          }
        }
      }
    }
  };
}

module.exports = {
  CANONICAL_ORIGIN,
  ALLOWED_PUBLIC_FIELDS,
  MAX_LIMIT,
  DEFAULT_LIMIT,
  slugifyCity,
  normalizeCityDisplay,
  toWibIso,
  isPubliclyPublishedEvent,
  projectPublicEvent,
  getAllPublicProjectedEvents,
  getPublicEvents,
  getPublicEventBySlug,
  getPublicCities,
  buildOpenApiSpec
};

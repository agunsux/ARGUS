'use strict';

/**
 * GtmFunnelRepository
 * Dual-mode (PostgreSQL + In-Memory fallback) repository for privacy-safe
 * first-party GTM funnel telemetry (zero PII persisted).
 */

const { v4: uuidv4 } = require('uuid');

const ALLOWED_EVENT_TYPES = Object.freeze([
  'CALCULATOR_USED',
  'SHARE_CLICKED',
  'SELL_CTA_CLICKED',
  'WAITLIST_OPENED',
  'WAITLIST_SUBMITTED',
  'WHATSAPP_SUPPORT_CLICKED'
]);

const ALLOWED_LOCALES = Object.freeze(['id', 'en', 'ms', 'tl', 'th']);

const FORBIDDEN_PII_KEYS = new Set([
  'email', 'phone', 'whatsapp', 'wa', 'contact', 'contact_whatsapp',
  'mobile', 'tel', 'no_hp', 'hp', 'nik', 'ktp', 'password', 'token',
  'session_token', 'bookingcode', 'booking_code', 'rawbarcode', 'barcode',
  'raw_code', 'ticketreference', 'ticket_reference', 'name', 'full_name',
  'address', 'ip', 'ip_address'
]);

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_STRING_PATTERN = /(?:\+?\b(?:628|08|65|60|66|63|84)\d{6,12}\b|\b\d{3,4}[-\s]\d{3,4}[-\s]\d{3,5}\b)/;

const inMemoryEvents = [];

function isTestMode() {
  if (process.env.NODE_ENV === 'test' || process.env.TIKUM_FORCE_INMEMORY === 'true') return true;
  if (typeof process.argv?.[1] === 'string' && /(?:^|[\\/])test_[^\\/]+\.js$/i.test(process.argv[1])) return true;
  return false;
}

let testPool = null;
function setTestPool(pool) {
  if (process.env.NODE_ENV !== 'test') throw new Error('Test only');
  testPool = pool;
}

function getPgPoolIfAvailable() {
  if (testPool && process.env.NODE_ENV === 'test') return testPool;
  if (isTestMode()) return null;
  const hasDbUrl = Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.SUPABASE_DB_URL);
  if (!hasDbUrl) return null;
  try {
    const { getSharedPool } = require('./connectionPool');
    return getSharedPool();
  } catch (_) {
    return null;
  }
}

function normalizeLocale(raw) {
  const val = String(raw || 'id').trim().toLowerCase();
  if (val === 'fil' || val === 'fil-ph' || val === 'tl-ph') return 'tl';
  const short = val.split('-')[0];
  return ALLOWED_LOCALES.includes(short) ? short : 'id';
}

function containsPiiString(str) {
  if (typeof str !== 'string') return false;
  return EMAIL_PATTERN.test(str) || PHONE_STRING_PATTERN.test(str);
}

/**
 * Validates and sanitizes non-PII metadata object.
 * Rejects payloads containing PII keys, emails, or phone strings.
 */
function sanitizeMeta(rawMeta) {
  if (rawMeta == null) return {};
  if (typeof rawMeta !== 'object' || Array.isArray(rawMeta)) throw invalidInput();
  const enums = {
    fulfillment_type: ['TIKUM_VENUE_PIC', 'SELLER_MANAGED'],
    verdict: ['FAIR', 'UPPER_FAIR', 'OVERPRICE'],
    channel: ['whatsapp', 'x', 'copy'],
    surface: ['calculator', 'event_detail', 'events_list', 'deal_create', 'waitlist']
  };
  const result = {};
  for (const [key, value] of Object.entries(rawMeta)) {
    if (Object.hasOwn(enums, key) && enums[key].includes(value)) result[key] = value;
    else if (key === 'ticket_qty' && Number.isInteger(value) && value >= 1 && value <= 10) result[key] = value;
    else if (key === 'below_min_floor' && typeof value === 'boolean') result[key] = value;
    else throw invalidInput();
  }
  return result;
}

function invalidInput() {
  const err = new Error('Invalid telemetry field');
  err.code = 'INVALID_TELEMETRY';
  err.status = 400;
  return err;
}

function validateField(value, pattern, stripQuery = false) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') throw invalidInput();
  const clean = stripQuery ? value.split(/[?#]/, 1)[0] : value;
  if (!pattern.test(clean) || containsPiiString(clean)) throw invalidInput();
  return clean;
}

/**
 * Records a validated non-PII GTM funnel event.
 */
async function trackFunnelEvent(payload = {}) {
  const eventType = String(payload.event_type || payload.eventType || '').trim().toUpperCase();
  if (!ALLOWED_EVENT_TYPES.includes(eventType)) {
    const err = new Error(`Invalid event_type. Allowed: ${ALLOWED_EVENT_TYPES.join(', ')}`);
    err.code = 'INVALID_EVENT_TYPE';
    err.status = 400;
    throw err;
  }

  // Reject top-level PII fields if sent explicitly
  for (const k of Object.keys(payload || {})) {
    if (FORBIDDEN_PII_KEYS.has(String(k).toLowerCase())) {
      const err = new Error('PII fields are not permitted in GTM telemetry');
      err.code = 'PII_NOT_ALLOWED';
      err.status = 400;
      throw err;
    }
  }

  const eventId = validateField(payload.event_id ?? payload.eventId, /^[a-zA-Z0-9_-]{1,80}$/);
  const utmSource = validateField(payload.utm_source ?? payload.utmSource, /^[a-z0-9_-]{1,40}$/);
  const utmMedium = validateField(payload.utm_medium ?? payload.utmMedium, /^[a-z0-9_-]{1,40}$/);
  const utmCampaign = validateField(payload.utm_campaign ?? payload.utmCampaign, /^[a-z0-9_-]{1,40}$/);
  const referrerPath = validateField(payload.referrer_path ?? payload.referrerPath, /^\/[a-zA-Z0-9/_-]{0,120}$/, true);
  const locale = normalizeLocale(payload.locale);

  const metaJson = sanitizeMeta(payload.meta_json ?? payload.meta ?? {});
  const id = `gtm-${uuidv4()}`;
  const createdAt = new Date().toISOString();

  const pool = getPgPoolIfAvailable();
  if (pool) {
    try {
      const res = await pool.query(
        `INSERT INTO public.gtm_funnel_events
           (id, event_type, event_id, utm_source, utm_medium, utm_campaign, referrer_path, locale, meta_json, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, NOW())
         RETURNING id, event_type, event_id, utm_source, utm_medium, utm_campaign, referrer_path, locale, meta_json, created_at`,
        [id, eventType, eventId, utmSource, utmMedium, utmCampaign, referrerPath, locale, JSON.stringify(metaJson)]
      );
      return res.rows[0];
    } catch (err) {
      if (err.code === '42P01' || err.code === '42703') return null;
      throw err;
    }
  }

  const record = {
    id,
    event_type: eventType,
    event_id: eventId,
    utm_source: utmSource,
    utm_medium: utmMedium,
    utm_campaign: utmCampaign,
    referrer_path: referrerPath,
    locale,
    meta_json: metaJson,
    created_at: createdAt
  };
  inMemoryEvents.push(record);
  if (inMemoryEvents.length > 5000) {
    inMemoryEvents.splice(0, inMemoryEvents.length - 5000);
  }
  return record;
}

/**
 * Lists GTM funnel events within the requested lookback window (days).
 */
async function listFunnelEvents(days = 30) {
  const safeDays = Math.max(1, Math.min(90, parseInt(days, 10) || 30));
  const cutoffMs = Date.now() - safeDays * 86400000;
  const pool = getPgPoolIfAvailable();

  if (pool) {
    try {
      const res = await pool.query(
        `SELECT id, event_type, event_id, utm_source, utm_medium, utm_campaign, referrer_path, locale, meta_json, created_at
           FROM public.gtm_funnel_events
          WHERE created_at >= NOW() - ($1::int * INTERVAL '1 day')
          ORDER BY created_at DESC
          LIMIT 5000`,
        [safeDays]
      );
      return res.rows || [];
    } catch (err) {
      if (err.code === '42P01' || err.code === '42703') { const rows = []; rows.migrationPending = true; return rows; }
      throw err;
    }
  }

  return inMemoryEvents
    .filter(ev => new Date(ev.created_at).getTime() >= cutoffMs)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

function resetInMemory() {
  inMemoryEvents.length = 0;
}

module.exports = {
  setTestPool,
  ALLOWED_EVENT_TYPES,
  ALLOWED_LOCALES,
  trackFunnelEvent,
  listFunnelEvents,
  resetInMemory
};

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
let schemaEnsured = false;
let schemaEnsurePromise = null;

function isTestMode() {
  if (process.env.NODE_ENV === 'test' || process.env.TIKUM_FORCE_INMEMORY === 'true') return true;
  if (typeof process.argv?.[1] === 'string' && /(?:^|[\\/])test_[^\\/]+\.js$/i.test(process.argv[1])) return true;
  return false;
}

function getPgPoolIfAvailable() {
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

async function ensureTables(pool) {
  if (!pool || schemaEnsured) return;
  if (schemaEnsurePromise) return schemaEnsurePromise;

  schemaEnsurePromise = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.gtm_funnel_events (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        event_id TEXT,
        utm_source TEXT,
        utm_medium TEXT,
        utm_campaign TEXT,
        referrer_path TEXT,
        locale TEXT NOT NULL DEFAULT 'id',
        meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_gtm_funnel_events_type_created
        ON public.gtm_funnel_events (event_type, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_gtm_funnel_events_utm_event
        ON public.gtm_funnel_events (utm_source, event_id);
      ALTER TABLE public.gtm_funnel_events ENABLE ROW LEVEL SECURITY;
    `);
    schemaEnsured = true;
  })().catch(err => {
    schemaEnsurePromise = null;
    throw err;
  });

  return schemaEnsurePromise;
}

function sanitizeToken(raw, maxLen = 80) {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).replace(/[\r\n\t\0]/g, ' ').trim();
  if (!str) return null;
  return str.slice(0, maxLen);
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
  if (rawMeta === undefined || rawMeta === null) return {};
  if (typeof rawMeta !== 'object' || Array.isArray(rawMeta)) {
    const err = new Error('meta_json must be a plain object');
    err.code = 'INVALID_META';
    err.status = 400;
    throw err;
  }

  const sanitized = {};
  const entries = Object.entries(rawMeta).slice(0, 12);
  for (const [k, v] of entries) {
    const keyLower = String(k || '').trim().toLowerCase();
    if (!keyLower || keyLower.length > 48) continue;
    if (FORBIDDEN_PII_KEYS.has(keyLower)) {
      const err = new Error('PII or sensitive ticket credentials are not permitted in telemetry');
      err.code = 'PII_NOT_ALLOWED';
      err.status = 400;
      throw err;
    }
    if (typeof v === 'number' && Number.isFinite(v)) {
      sanitized[keyLower] = v;
    } else if (typeof v === 'boolean') {
      sanitized[keyLower] = v;
    } else if (typeof v === 'string') {
      const cleanVal = sanitizeToken(v, 120);
      if (cleanVal && containsPiiString(cleanVal)) {
        const err = new Error('PII patterns are not permitted in telemetry');
        err.code = 'PII_NOT_ALLOWED';
        err.status = 400;
        throw err;
      }
      if (cleanVal !== null) sanitized[keyLower] = cleanVal;
    }
  }
  return sanitized;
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

  const eventId = sanitizeToken(payload.event_id ?? payload.eventId, 120);
  const utmSource = sanitizeToken(payload.utm_source ?? payload.utmSource, 80);
  const utmMedium = sanitizeToken(payload.utm_medium ?? payload.utmMedium, 80);
  const utmCampaign = sanitizeToken(payload.utm_campaign ?? payload.utmCampaign, 80);
  const referrerPath = sanitizeToken(payload.referrer_path ?? payload.referrerPath, 180);
  const locale = normalizeLocale(payload.locale);

  for (const fieldVal of [eventId, utmSource, utmMedium, utmCampaign, referrerPath]) {
    if (fieldVal && containsPiiString(fieldVal)) {
      const err = new Error('PII patterns are not permitted in GTM telemetry');
      err.code = 'PII_NOT_ALLOWED';
      err.status = 400;
      throw err;
    }
  }

  const metaJson = sanitizeMeta(payload.meta_json ?? payload.meta ?? {});
  const id = `gtm-${uuidv4()}`;
  const createdAt = new Date().toISOString();

  const pool = getPgPoolIfAvailable();
  if (pool) {
    try {
      await ensureTables(pool);
      const res = await pool.query(
        `INSERT INTO public.gtm_funnel_events
           (id, event_type, event_id, utm_source, utm_medium, utm_campaign, referrer_path, locale, meta_json, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, NOW())
         RETURNING id, event_type, event_id, utm_source, utm_medium, utm_campaign, referrer_path, locale, meta_json, created_at`,
        [id, eventType, eventId, utmSource, utmMedium, utmCampaign, referrerPath, locale, JSON.stringify(metaJson)]
      );
      return res.rows[0];
    } catch (err) {
      console.warn('[GtmFunnelRepo] Postgres insert fallback to in-memory:', err.message);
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
      await ensureTables(pool);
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
      console.warn('[GtmFunnelRepo] Postgres query fallback to in-memory:', err.message);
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
  ALLOWED_EVENT_TYPES,
  ALLOWED_LOCALES,
  sanitizeToken,
  trackFunnelEvent,
  listFunnelEvents,
  resetInMemory
};

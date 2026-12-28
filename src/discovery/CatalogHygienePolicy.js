'use strict';

const EXCLUDED = new Set(['PAST', 'COMPLETED', 'CANCELLED', 'DIBATALKAN', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS', 'DUPLICATE_MERGED', 'EXPIRED']);
const TERMINAL_STATUSES = Object.freeze(['PAST', 'ARCHIVED', 'DUPLICATE_MERGED', 'CANCELLED', 'COMPLETED']);
const PRESERVED_TERMINAL_REASONS = Object.freeze(['DUPLICATE_MERGED', 'CANCELLED', 'COMPLETED']);
const PRESERVED_TERMINAL_REASON_SET = new Set(PRESERVED_TERMINAL_REASONS);
const ACTIVE = new Set(['UPCOMING', 'PUBLISHED', 'ON_SALE', 'ACTIVE', 'VERIFIED_ACTIVE']);
const CANONICAL_DATE_OVERRIDES = Object.freeze({
  'event-mcr-jakarta-2026': '2026-11-22',
  'evt_songkick-mcr-jakarta-2026': '2026-11-22',
  'ev-can-afa-id-2026': '2026-08-15'
});
const SUPPRESSED_FALLBACK_IDS = Object.freeze(new Set([
  // Duplicate non-survivors
  'ev-can-36de50c4',
  'evt_bigbang-jakarta-2027',
  'evt_celestix_the_15th_efestaphoria_539',
  // Unverified legacy seed claims & flagged NYE placeholders
  'event-joyland-2026',
  'event-teater-koma-desember-2026',
  'event-tulus-bandung',
  'event-java-jazz-on-the-move-2026',
  'event-big-bang-2026',
  'ev-can-midnight-soul-garden-2027',
  'ev-can-odyssey-nye-2027'
]));
function isTerminalEvent(event) {
  return Boolean(event?.metadata?.merged_into || event?.merged_into) ||
    ['status', 'lifecycle_status', 'archive_status'].some(key => EXCLUDED.has(String(event?.[key] || '').toUpperCase())) ||
    EXCLUDED.has(String(event?.metadata?.status || '').toUpperCase());
}
function preserveTerminalStates(collections, fn) {
  const fields = ['status', 'lifecycle_status', 'archive_status', 'public_visibility', 'homepage_visibility', 'public_upcoming', 'resale_enabled'];
  const lists = collections.map(collection => collection instanceof Map ? Array.from(collection.values()) : Array.isArray(collection) ? collection : Array.from(collection?.events?.values() || []));
  const records = lists.flat().filter(event => event && typeof event === 'object');
  const terminalIds = new Set(records.filter(isTerminalEvent).map(event => event.id || event.event_id).filter(Boolean));
  const snapshots = records.filter(event => isTerminalEvent(event) || terminalIds.has(event.id || event.event_id)).map(event => ({
    event,
    fields: fields.map(key => ({ key, present: Object.prototype.hasOwnProperty.call(event, key), value: event[key] }))
  }));
  try {
    return fn();
  } finally {
    for (const snapshot of snapshots) {
      for (const { key, present, value } of snapshot.fields) {
        if (present) snapshot.event[key] = value;
        else delete snapshot.event[key];
      }
    }
  }
}
function canTransitionStatus(currentStatus, nextStatus, { allowAdminOverride = false } = {}) {
  return allowAdminOverride || !TERMINAL_STATUSES.includes(String(currentStatus || '').toUpperCase()) || TERMINAL_STATUSES.includes(String(nextStatus || '').toUpperCase());
}

const wibDateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' });

function getTodayWibIso(now = new Date()) {
  const parts = Object.fromEntries(wibDateFormatter.formatToParts(now).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function isValidIsoDate(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const ms = Date.parse(`${trimmed}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === trimmed;
}

function toWibIsoDate(candidate) {
  if (!candidate) return null;
  if (candidate instanceof Date && !Number.isNaN(candidate.getTime())) {
    return getTodayWibIso(candidate);
  }
  const raw = String(candidate).trim();
  if (isValidIsoDate(raw)) return raw;
  if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return getTodayWibIso(parsed);
  }
  return null;
}

function normalizeShowDates(event) {
  if (!event || typeof event !== 'object') return [];
  const rawList = Array.isArray(event.show_dates)
    ? event.show_dates
    : (Array.isArray(event.metadata?.show_dates) ? event.metadata.show_dates : null);
  if (!rawList || rawList.length === 0) return [];
  const unique = new Set();
  for (const item of rawList) {
    const iso = toWibIsoDate(item);
    if (iso && isValidIsoDate(iso)) unique.add(iso);
  }
  return Array.from(unique).sort();
}

function getEligibleShowDates(event, todayWib = getTodayWibIso()) {
  const { from, through } = eventWindow(todayWib);
  const explicitDates = normalizeShowDates(event);
  if (explicitDates.length > 0) {
    return explicitDates.filter(d => d >= from && d <= through);
  }
  const singleDate = getEffectiveEventDateWib(event);
  if (!singleDate || !isValidIsoDate(singleDate)) return [];
  return singleDate >= from && singleDate <= through ? [singleDate] : [];
}

function getLastShowDateWib(event) {
  if (!event || typeof event !== 'object') return null;
  const explicitDates = normalizeShowDates(event);
  if (explicitDates.length > 0) {
    return explicitDates[explicitDates.length - 1];
  }
  const candidates = [
    getEffectiveEventDateWib(event),
    toWibIsoDate(event.end_date),
    toWibIsoDate(event.end_datetime)
  ].filter(d => d && isValidIsoDate(d)).sort();
  return candidates.length > 0 ? candidates[candidates.length - 1] : null;
}

function isDuplicateMergedRecord(record) {
  if (!record || typeof record !== 'object') return false;
  if (record.merged_into || record.metadata?.merged_into) return true;
  const statuses = [record.archive_status, record.lifecycle_status, record.status, record.metadata?.status]
    .filter(Boolean)
    .map(s => String(s).trim().toUpperCase());
  return statuses.includes('DUPLICATE_MERGED');
}

const MAX_HORIZON_DAYS = 120;
function eventWindow(todayWib = getTodayWibIso()) {
  const configured = Number(process.env.MIN_EVENT_LEAD_DAYS);
  const lead = Number.isInteger(configured) && configured >= 7 && configured <= MAX_HORIZON_DAYS ? configured : 7;
  const shift = days => new Date(Date.parse(`${todayWib}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  return { from: shift(lead), through: shift(MAX_HORIZON_DAYS) };
}

function isInEventWindow(event, todayWib = getTodayWibIso()) {
  return getEligibleShowDates(event, todayWib).length > 0;
}

function isPublicWindowEvent(event, todayWib = getTodayWibIso()) {
  return isEligibleForActiveResale(event, todayWib) && isInEventWindow(event, todayWib) && event.public_visibility !== false;
}

function isReadOnlyWindowEvent(event, todayWib = getTodayWibIso()) {
  if (!event || typeof event !== 'object') return false;
  if (event.public_visibility === false) return false;
  if (!isEligibleForActiveResale(event, todayWib)) return false;
  if (isInEventWindow(event, todayWib)) return false;
  const startDate = getEffectiveEventDateWib(event);
  const lastDate = getLastShowDateWib(event);
  if (!startDate || !lastDate || !isValidIsoDate(lastDate)) return false;
  const { from } = eventWindow(todayWib);
  return lastDate >= todayWib && startDate < from;
}

function getEffectiveEventDateWib(event) {
  if (!event || typeof event !== 'object') return null;
  for (const candidate of [event.start_date, event.event_date, event.date]) {
    if (!candidate) continue;
    if (candidate instanceof Date && !Number.isNaN(candidate.getTime())) {
      return getTodayWibIso(candidate);
    }
    const raw = String(candidate).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) return getTodayWibIso(parsed);
      return null;
    }
  }
  if (event.start_datetime) {
    const parsed = event.start_datetime instanceof Date ? event.start_datetime : new Date(event.start_datetime);
    if (!Number.isNaN(parsed.getTime())) return getTodayWibIso(parsed);
  }
  return null;
}

function resolvePreservedTerminalReason(event) {
  if (!event || typeof event !== 'object') return null;
  for (const candidate of [event.lifecycle_status, event.status, event.metadata?.status]) {
    const upper = String(candidate || '').trim().toUpperCase();
    if (PRESERVED_TERMINAL_REASON_SET.has(upper)) return upper;
  }
  if (event.merged_into || event.metadata?.merged_into) {
    return 'DUPLICATE_MERGED';
  }
  return null;
}

const ARCHIVE_STRIP_METADATA_KEYS = Object.freeze([
  'raw_observations',
  'evidence_blobs',
  'debug_logs',
  'raw_payload',
  'temp_logs'
]);

function stripArchivedMetadata(meta) {
  const clean = meta && typeof meta === 'object' ? { ...meta } : {};
  for (const key of ARCHIVE_STRIP_METADATA_KEYS) {
    delete clean[key];
  }
  return clean;
}

function applyPastArchiveFieldsToRecord(record, { nowIso = new Date().toISOString(), archivedLifecycle = null } = {}) {
  if (!record || typeof record !== 'object') return record;
  const requestedLifecycle = archivedLifecycle ? String(archivedLifecycle).toUpperCase() : null;
  const resolvedLifecycle = (requestedLifecycle && (PRESERVED_TERMINAL_REASON_SET.has(requestedLifecycle) || requestedLifecycle === 'ARCHIVED_WITH_OPEN_OPERATIONS'))
    ? requestedLifecycle
    : (resolvePreservedTerminalReason(record) || 'PAST');
  const nextMeta = {
    ...stripArchivedMetadata(record.metadata),
    status: resolvedLifecycle,
    hero_page: false,
    hero_approved: false,
    resale_listing_enabled: false,
    auto_archived_at: nowIso,
    auto_archive_reason: 'WIB_DATE_PASSED',
    source_updated_at: nowIso
  };
  record.lifecycle_status = resolvedLifecycle;
  record.status = resolvedLifecycle;
  record.archive_status = 'ARCHIVED';
  record.archived_at = record.archived_at || nowIso;
  record.public_visibility = false;
  record.homepage_visibility = false;
  record.public_upcoming = false;
  record.hero_page = false;
  record.hero_approved = false;
  record.resale_enabled = false;
  record.resale_listing_enabled = false;
  record.updated_at = nowIso;
  record.source_updated_at = nowIso;
  record.metadata = nextMeta;
  return record;
}

function syncArchivedEventsInMemory(archivedEntries, { canonicalRegistry = null, stateEvents = null, nowIso = new Date().toISOString() } = {}) {
  if (!Array.isArray(archivedEntries) || archivedEntries.length === 0) return 0;
  const lifecycleById = new Map();
  for (const entry of archivedEntries) {
    if (typeof entry === 'string' && entry) {
      lifecycleById.set(entry, null);
    } else if (entry && (entry.id || entry.event_id)) {
      lifecycleById.set(entry.id || entry.event_id, entry.lifecycle_status || null);
    }
  }
  if (lifecycleById.size === 0) return 0;

  let synced = 0;
  const registryEvents = canonicalRegistry?.events instanceof Map ? canonicalRegistry.events : null;
  if (registryEvents) {
    for (const [id, archivedLifecycle] of lifecycleById.entries()) {
      const existing = registryEvents.get(id);
      if (existing) {
        applyPastArchiveFieldsToRecord(existing, { nowIso, archivedLifecycle });
        synced++;
      }
    }
  }
  if (Array.isArray(stateEvents)) {
    for (const ev of stateEvents) {
      const id = ev?.id || ev?.event_id;
      if (id && lifecycleById.has(id)) {
        applyPastArchiveFieldsToRecord(ev, { nowIso, archivedLifecycle: lifecycleById.get(id) });
        synced++;
      }
    }
  }
  return synced;
}

function normalizeCategory(raw) {
  const value = String(raw || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  const aliases = {
    KONSER: 'CONCERT',
    MUSIC: 'CONCERT',
    SPORT: 'SPORTS',
    OLAHRAGA: 'SPORTS',
    STANDUP: 'COMEDY',
    STAND_UP: 'COMEDY',
    STAND_UP_COMEDY: 'COMEDY',
    STANDUP_COMEDY: 'COMEDY',
    SHOWS_COMEDY: 'COMEDY',
    KOMEDI: 'COMEDY',
    TEATER: 'THEATER',
    LAINNYA: 'OTHER'
  };
  return aliases[value] || value;
}

function normalizeEventForCatalog(event) {
  const copy = { ...event };
  const id = String(copy.id || copy.event_id || '');
  const override = CANONICAL_DATE_OVERRIDES[id];
  if (override) {
    copy.start_date = override;
    copy.date = override;
    copy.lifecycle_status = 'PAST';
    copy.archive_status = 'ARCHIVED';
  }
  return copy;
}

function isEligibleForActiveResale(event, todayWib = getTodayWibIso()) {
  const e = normalizeEventForCatalog(event);
  if (isTerminalEvent(e)) return false;
  const id = String(e.id || e.event_id || '');
  if (id && SUPPRESSED_FALLBACK_IDS.has(id)) return false;
  const statuses = [e.status, e.lifecycle_status, e.archive_status, e.metadata?.status].filter(Boolean).map(s => String(s).toUpperCase());
  if (statuses.some(s => EXCLUDED.has(s))) return false;
  if (!statuses.some(s => ACTIVE.has(s))) return false;
  const date = normalizeShowDates(e).length > 0 ? getLastShowDateWib(e) : getEffectiveEventDateWib(e);
  return Boolean(date && date >= todayWib);
}

function deduplicateEvents(events) {
  const result = new Map();
  for (const event of events) {
    // A similar title/date is not proof of identity: it may be a separate session.
    // Only collapse repeated references to the same canonical ID; leave all other
    // candidates visible for provenance review.
    const id = event.id || event.event_id;
    const key = id ? `id:${id}` : Symbol('unidentified event');
    const score = (Number(event.active_listing_count || 0) > 0 ? 100 : 0) + (event.is_verified ? 10 : 0);
    const existing = result.get(key);
    if (!existing || score > existing.score) result.set(key, { event, score });
  }
  return Array.from(result.values(), entry => entry.event);
}

const picCoverage = require('../../public/js/pic-coverage');

function isArchivedOrPastRecord(record, todayWib = getTodayWibIso()) {
  if (!record || typeof record !== 'object') return false;
  if (isDuplicateMergedRecord(record)) {
    return false;
  }
  const archiveUpper = String(record.archive_status || '').trim().toUpperCase();
  const lifecycleUpper = String(record.lifecycle_status || '').trim().toUpperCase();
  const statusUpper = String(record.status || '').trim().toUpperCase();
  const metaStatusUpper = String(record.metadata?.status || '').trim().toUpperCase();
  const statuses = [archiveUpper, lifecycleUpper, statusUpper, metaStatusUpper].filter(Boolean);

  if (statuses.some(s => s === 'DUPLICATE_MERGED' || s === 'DELETED')) {
    return false;
  }

  const archivedSet = new Set([
    'ARCHIVED',
    'ARCHIVED_WITH_OPEN_OPERATIONS',
    'PAST',
    'PAST_EVENT',
    'COMPLETED',
    'CANCELLED',
    'DIBATALKAN'
  ]);
  if (statuses.some(s => archivedSet.has(s))) {
    return true;
  }

  const effectiveDate = getLastShowDateWib(record);
  return Boolean(effectiveDate && effectiveDate < todayWib);
}

module.exports = {
  TERMINAL_STATUSES,
  PRESERVED_TERMINAL_REASONS,
  ARCHIVE_STRIP_METADATA_KEYS,
  stripArchivedMetadata,
  isTerminalEvent,
  preserveTerminalStates,
  canTransitionStatus,
  CANONICAL_DATE_OVERRIDES,
  SUPPRESSED_FALLBACK_IDS,
  getTodayWibIso,
  isValidIsoDate,
  normalizeShowDates,
  getEligibleShowDates,
  getLastShowDateWib,
  isDuplicateMergedRecord,
  eventWindow,
  isInEventWindow,
  isPublicWindowEvent,
  isReadOnlyWindowEvent,
  getEffectiveEventDateWib,
  resolvePreservedTerminalReason,
  applyPastArchiveFieldsToRecord,
  isArchivedOrPastRecord,
  syncArchivedEventsInMemory,
  normalizeCategory,
  normalizeEventForCatalog,
  isEligibleForActiveResale,
  deduplicateEvents,
  COUNTRY_LABELS: picCoverage.COUNTRY_LABELS,
  resolveCountryCode: picCoverage.resolveCountryCode,
  isRegularCity: picCoverage.isRegularCity,
  isRegularPicArea: picCoverage.isRegularPicArea,
  classifyEventCoverage: picCoverage.classifyEventCoverage,
  matchesRegionFilter: picCoverage.matchesRegionFilter
};

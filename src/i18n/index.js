'use strict';

/**
 * TIKUM — Centralized i18n Dictionary Hub (Phase 1: 7 Languages)
 * Single source of truth configured in ./config.js:
 *   id (id-ID), en (en), th (th-TH), vi (vi-VN), tl (fil-PH adapter), ms (ms-MY), zh-Hans (zh-Hans)
 * Reserved future locales (NOT active in Phase 1): km-KH, my-MM, lo-LA
 */

const config = require('./config');

const DICTIONARY_LOADERS = {
  id: () => require('./dictionaries/id'),
  en: () => require('./dictionaries/en'),
  th: () => require('./dictionaries/th'),
  vi: () => require('./dictionaries/vi'),
  tl: () => require('./dictionaries/tl'),
  ms: () => require('./dictionaries/ms'),
  'zh-Hans': () => require('./dictionaries/zh-Hans')
};

const _loadedCache = Object.create(null);

function loadDictionary(locale) {
  const code = config.normalizeLocale(locale);
  if (!_loadedCache[code]) {
    const loader = DICTIONARY_LOADERS[code] || DICTIONARY_LOADERS.id;
    _loadedCache[code] = loader();
  }
  return _loadedCache[code];
}

// Lazy dictionary map preserves `dictionaries[code]` compatibility without eager loading unused locales.
const dictionaries = new Proxy({}, {
  get(_target, prop) {
    if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(DICTIONARY_LOADERS, prop)) {
      return loadDictionary(prop);
    }
    return undefined;
  },
  ownKeys() {
    return [...config.CANONICAL_LOCALES];
  },
  getOwnPropertyDescriptor(_target, prop) {
    if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(DICTIONARY_LOADERS, prop)) {
      return { enumerable: true, configurable: true, value: loadDictionary(prop) };
    }
    return undefined;
  },
  has(_target, prop) {
    return typeof prop === 'string' && Object.prototype.hasOwnProperty.call(DICTIONARY_LOADERS, prop);
  }
});

/**
 * Resolves Express request locale with deterministic precedence:
 *   1. URL query (?lang= / ?locale=) — explicit user choice
 *   2. Cookie (tikum_locale / tikum_lang) — persisted user choice
 *   3. Authenticated user saved preference (req.user.metadata.preferred_locale)
 *   4. Country indicator (ID -> 'id', other -> 'en') or Accept-Language (id/in -> 'id', other -> 'en')
 *   5. Safe default fallback ('id') when no geo/header signal is present
 */
function resolveRequestLocale(req) {
  if (!req) return 'id';
  const q = req.query || {};
  const fromQuery = config.parseStrictLocale(q.lang || q.locale);
  if (fromQuery) return fromQuery;

  const cookieHeader = String((req.headers && req.headers.cookie) || '');
  const match = cookieHeader.match(/(?:^|;\s*)(?:tikum_locale|tikum_lang)=([^;]+)/);
  if (match && match[1]) {
    try {
      const fromCookie = config.parseStrictLocale(decodeURIComponent(match[1]));
      if (fromCookie) return fromCookie;
    } catch (_) { /* ignore malformed cookie */ }
  }

  const userPref = req.user && req.user.metadata && req.user.metadata.preferred_locale;
  const fromUser = config.parseStrictLocale(userPref);
  if (fromUser) return fromUser;

  return config.resolveDefaultLocaleFromRequest(req, 'id');
}

function lookupPath(source, key) {
  const parts = key.split('.');
  let current = source;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in current) {
      current = current[part];
    } else {
      return undefined;
    }
  }
  return typeof current === 'string' ? current : undefined;
}

/**
 * Resolves translation by dot-path key with deterministic fallback hierarchy:
 *   requested locale -> en -> id -> fallback/key
 * Emits deduplicated console warning in dev/test when missing in requested locale.
 */
function t(key, locale = 'id', fallback = '') {
  if (!key || typeof key !== 'string') return fallback;
  const lang = config.normalizeLocale(locale);
  const primaryDict = loadDictionary(lang);
  const primary = lookupPath(primaryDict, key);
  if (primary !== undefined) return primary;

  config.warnMissingKey(lang, key);

  if (lang !== 'en') {
    const enVal = lookupPath(loadDictionary('en'), key);
    if (enVal !== undefined) return enVal;
  }
  if (lang !== 'id') {
    const idVal = lookupPath(loadDictionary('id'), key);
    if (idVal !== undefined) return idVal;
  }
  return fallback || key;
}

/**
 * Formats integer IDR currency without ever converting currencies:
 *   - Indonesian ('id'): Rp 3.000.000
 *   - International (en, th, vi, tl/fil-PH, ms, zh-Hans): IDR 3,000,000
 */
function formatCurrency(amount, locale = 'id', currency = 'IDR') {
  const n = Number(amount);
  const safeNum = Number.isFinite(n) ? n : 0;
  const lang = config.normalizeLocale(locale);
  const curr = String(currency || 'IDR').toUpperCase();

  if (curr === 'IDR') {
    const rounded = Math.round(safeNum);
    if (lang !== 'id') {
      return 'IDR ' + rounded.toLocaleString('en-US');
    }
    return 'Rp ' + rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  const tag = config.LOCALE_INTL_TAGS[lang] || 'en-US';
  try {
    return new Intl.NumberFormat(tag, {
      style: 'currency',
      currency: curr,
      maximumFractionDigits: curr === 'VND' ? 0 : 2,
      minimumFractionDigits: 0
    }).format(safeNum).replace(/\u00a0/g, ' ');
  } catch (_) {
    return `${curr} ${safeNum.toLocaleString('en-US')}`;
  }
}

function formatNumber(value, locale = 'id', options) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  const lang = config.normalizeLocale(locale);
  const tag = config.LOCALE_INTL_TAGS[lang] || 'id-ID';
  try {
    return new Intl.NumberFormat(tag, options).format(n);
  } catch (_) {
    return String(n);
  }
}

/**
 * Formats Date/Time with explicit timezone clarity (WIB / Asia/Jakarta)
 */
function formatDateTime(dateInput, locale = 'id', includeTime = false) {
  if (!dateInput) return '-';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return String(dateInput);

  const lang = config.normalizeLocale(locale);
  const tag = config.LOCALE_INTL_TAGS[lang] || 'id-ID';

  const dateStr = new Intl.DateTimeFormat(tag, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta'
  }).format(d);

  if (!includeTime) return dateStr;

  const timeParts = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta'
  }).format(d);
  const timeSeparator = lang === 'id' ? '.' : ':';
  return `${dateStr}, ${timeParts.replace(':', timeSeparator)} WIB`;
}

function getNamespaceBundle(namespace, locale = 'id') {
  const sections = config.NAMESPACES[namespace];
  if (!sections) return {};
  const dict = loadDictionary(locale);
  const bundle = {};
  for (const sec of sections) {
    if (dict && Object.prototype.hasOwnProperty.call(dict, sec)) {
      bundle[sec] = dict[sec];
    }
  }
  return bundle;
}

const exported = {
  CANONICAL_LOCALES: config.CANONICAL_LOCALES,
  PHASE1_LOCALES: config.PHASE1_LOCALES,
  FUTURE_LOCALES: config.FUTURE_LOCALES,
  LOCALE_INTL_TAGS: config.LOCALE_INTL_TAGS,
  LOCALE_BCP47_TAGS: config.LOCALE_BCP47_TAGS,
  FILIPINO_ADAPTER_MAP: config.FILIPINO_ADAPTER_MAP,
  NAMESPACES: config.NAMESPACES,
  SECTION_TO_NAMESPACE: config.SECTION_TO_NAMESPACE,
  dictionaries,
  loadDictionary,
  getNamespaceBundle,
  getNamespaceForKey: config.getNamespaceForKey,
  getLocaleMeta: config.getLocaleMeta,
  getSupportedLocales: () => config.PHASE1_LOCALES.map(l => ({ ...l })),
  getFutureLocales: () => config.FUTURE_LOCALES.map(l => ({ ...l })),
  t,
  normalizeLocale: config.normalizeLocale,
  parseStrictLocale: config.parseStrictLocale,
  resolveRequestLocale,
  resolveDefaultLocaleFromRequest: config.resolveDefaultLocaleFromRequest,
  formatCurrency,
  formatNumber,
  formatDateTime,
  getMissingKeyWarnings: config.getMissingKeyWarnings,
  clearMissingKeyWarnings: config.clearMissingKeyWarnings
};

// Backwards-compatible lazy getters for direct dictionary imports: const { id, en } = require('./i18n')
for (const code of config.CANONICAL_LOCALES) {
  Object.defineProperty(exported, code, {
    enumerable: true,
    configurable: false,
    get: () => loadDictionary(code)
  });
}

module.exports = exported;

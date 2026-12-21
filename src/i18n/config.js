'use strict';

/**
 * TIKUM — Single Source of Truth for Multilingual Configuration (Phase 1: 7 Languages)
 *
 * Canonical internal codes preserve existing dictionary files and avoid duplication:
 *   - 'id'      -> BCP-47 'id-ID'   (Bahasa Indonesia)
 *   - 'en'      -> BCP-47 'en'      (English)
 *   - 'th'      -> BCP-47 'th-TH'   (ไทย)
 *   - 'vi'      -> BCP-47 'vi-VN'   (Tiếng Việt)
 *   - 'tl'      -> BCP-47 'fil-PH'  (Filipino — explicit single-adapter mapping to tl.js)
 *   - 'ms'      -> BCP-47 'ms-MY'   (Bahasa Melayu)
 *   - 'zh-Hans' -> BCP-47 'zh-Hans' (简体中文)
 *
 * Future-compatible locales are reserved for Phase 2 and MUST NOT be active in Phase 1:
 *   - 'km-KH' (ភាសាខ្មែរ), 'my-MM' (မြန်မာ), 'lo-LA' (ລາວ)
 */

const PHASE1_LOCALES = [
  {
    code: 'id',
    bcp47: 'id-ID',
    hreflang: 'id-ID',
    intlTag: 'id-ID',
    name: 'Indonesian',
    native: 'Bahasa Indonesia',
    short: 'ID',
    pill: 'ID',
    dir: 'ltr',
    dictionaryFile: 'id.js',
    aliases: ['id', 'id-id', 'in', 'in-id']
  },
  {
    code: 'en',
    bcp47: 'en',
    hreflang: 'en',
    intlTag: 'en-US',
    name: 'English',
    native: 'English',
    short: 'EN',
    pill: 'EN',
    dir: 'ltr',
    dictionaryFile: 'en.js',
    aliases: ['en', 'en-us', 'en-gb', 'en-sg', 'en-ph', 'en-my', 'en-au']
  },
  {
    code: 'th',
    bcp47: 'th-TH',
    hreflang: 'th-TH',
    intlTag: 'th-TH',
    name: 'Thai',
    native: 'ไทย',
    short: 'TH',
    pill: 'TH',
    dir: 'ltr',
    dictionaryFile: 'th.js',
    aliases: ['th', 'th-th']
  },
  {
    code: 'vi',
    bcp47: 'vi-VN',
    hreflang: 'vi-VN',
    intlTag: 'vi-VN',
    name: 'Vietnamese',
    native: 'Tiếng Việt',
    short: 'VI',
    pill: 'VI',
    dir: 'ltr',
    dictionaryFile: 'vi.js',
    aliases: ['vi', 'vi-vn']
  },
  {
    code: 'tl',
    bcp47: 'fil-PH',
    hreflang: 'fil-PH',
    intlTag: 'fil-PH',
    name: 'Filipino',
    native: 'Filipino',
    short: 'FIL',
    pill: 'FIL',
    dir: 'ltr',
    dictionaryFile: 'tl.js',
    aliases: ['tl', 'tl-ph', 'fil', 'fil-ph']
  },
  {
    code: 'ms',
    bcp47: 'ms-MY',
    hreflang: 'ms-MY',
    intlTag: 'ms-MY',
    name: 'Malay',
    native: 'Bahasa Melayu',
    short: 'MS',
    pill: 'MS',
    dir: 'ltr',
    dictionaryFile: 'ms.js',
    aliases: ['ms', 'ms-my', 'ms-sg', 'ms-bn']
  },
  {
    code: 'zh-Hans',
    bcp47: 'zh-Hans',
    hreflang: 'zh-Hans',
    intlTag: 'zh-Hans',
    name: 'Simplified Chinese',
    native: '简体中文',
    short: '中文',
    pill: '中文',
    dir: 'ltr',
    dictionaryFile: 'zh-Hans.js',
    aliases: ['zh-hans', 'zh-cn', 'zh-sg', 'zh', 'zh-hans-cn', 'zh-hans-sg']
  }
];

const FUTURE_LOCALES = [
  { code: 'km-KH', bcp47: 'km-KH', name: 'Khmer', native: 'ភាសាខ្មែរ', dir: 'ltr', status: 'RESERVED_FUTURE' },
  { code: 'my-MM', bcp47: 'my-MM', name: 'Burmese', native: 'မြန်မာ', dir: 'ltr', status: 'RESERVED_FUTURE' },
  { code: 'lo-LA', bcp47: 'lo-LA', name: 'Lao', native: 'ລາວ', dir: 'ltr', status: 'RESERVED_FUTURE' }
];

const CANONICAL_LOCALES = PHASE1_LOCALES.map(l => l.code);
const LOCALE_META_BY_CODE = Object.freeze(Object.fromEntries(PHASE1_LOCALES.map(l => [l.code, l])));
const LOCALE_INTL_TAGS = Object.freeze(Object.fromEntries(PHASE1_LOCALES.map(l => [l.code, l.intlTag])));
const LOCALE_BCP47_TAGS = Object.freeze(Object.fromEntries(PHASE1_LOCALES.map(l => [l.code, l.bcp47])));
const FILIPINO_ADAPTER_MAP = Object.freeze({
  publicTag: 'fil-PH',
  canonicalKey: 'tl',
  dictionaryFile: 'src/i18n/dictionaries/tl.js',
  acceptedAliases: ['fil', 'fil-PH', 'tl', 'tl-PH']
});

/**
 * 18 canonical architectural namespaces mapped cleanly onto the 84 existing
 * top-level dictionary sections (preserving backwards compatibility with zero key renames).
 */
const NAMESPACES = Object.freeze({
  common: ['common', 'brand', 'meta', 'status', 'accessibility', 'validation', 'errors', 'domain', 'modals', 'share'],
  navigation: ['nav', 'search', 'regionFilter'],
  homepage: ['hero', 'home', 'landing', 'discoveryRails', 'spotlight', 'howItWorksSection', 'trustArchitectureSection', 'venuePicSection', 'sellerExperienceSection', 'faqPreviewSection', 'finalCtaSection', 'prelaunch'],
  events: ['events', 'discovery', 'pastEvents', 'blog', 'seo'],
  'event-details': ['ticket', 'waitlist', 'coverage', 'pricing', 'comparison', 'calculator'],
  marketplace: ['offers', 'listing', 'services', 'dealHub', 'dealRoom', 'track'],
  seller: ['seller', 'sell', 'create', 'dealCreate', 'sellerSection'],
  buyer: ['buyer', 'buyerProtectionPage'],
  checkout: ['checkout', 'pay', 'orders', 'transactions', 'refunds'],
  'trust-and-safety': ['trust', 'trustStates', 'verification', 'evidenceBundle', 'principles', 'operations', 'howItWorks', 'admin'],
  venue: ['venue', 'venueSupportSection', 'pic', 'picCoverage', 'picOps', 'handoff', 'entry'],
  authentication: ['auth'],
  account: ['account', 'profile', 'settings', 'dashboard'],
  notifications: ['notifications'],
  disputes: ['disputes', 'dispute', 'incidents'],
  faq: ['faq', 'support'],
  legal: ['terms', 'privacy', 'refundPolicy'],
  footer: ['footer']
});

const SECTION_TO_NAMESPACE = Object.freeze((() => {
  const map = {};
  for (const [ns, sections] of Object.entries(NAMESPACES)) {
    for (const sec of sections) map[sec] = ns;
  }
  return map;
})());

function getNamespaceForKey(key) {
  if (!key || typeof key !== 'string') return 'common';
  const top = key.split('.')[0];
  return SECTION_TO_NAMESPACE[top] || 'common';
}

const RESERVED_FUTURE_SET = new Set(FUTURE_LOCALES.map(l => l.code.toLowerCase()));

/**
 * Strictly parses a locale string into one of the 7 Phase 1 canonical codes.
 * Rejects reserved future locales (km-KH, my-MM, lo-LA) and unknown values with null.
 */
function parseStrictLocale(code) {
  if (!code || typeof code !== 'string') return null;
  const clean = code.trim().toLowerCase().replace(/_/g, '-');
  if (!clean) return null;

  // Reject reserved Phase 2 locales explicitly
  if (RESERVED_FUTURE_SET.has(clean) || clean === 'km' || clean.startsWith('km-') ||
      clean === 'my' || clean.startsWith('my-') || clean === 'lo' || clean.startsWith('lo-')) {
    return null;
  }

  for (const entry of PHASE1_LOCALES) {
    if (entry.aliases.includes(clean)) return entry.code;
  }
  if (clean.startsWith('id-') || clean.startsWith('in-')) return 'id';
  if (clean.startsWith('en-')) return 'en';
  if (clean.startsWith('th-')) return 'th';
  if (clean.startsWith('vi-')) return 'vi';
  if (clean.startsWith('tl-') || clean.startsWith('fil-')) return 'tl';
  if (clean.startsWith('ms-')) return 'ms';
  if (clean === 'zh' || clean.startsWith('zh-hans') || clean === 'zh-cn' || clean === 'zh-sg') return 'zh-Hans';
  return null;
}

/**
 * Normalizes a locale string to a Phase 1 canonical code, falling back to `fallback` (default 'id').
 */
function normalizeLocale(code, fallback = 'id') {
  return parseStrictLocale(code) || fallback;
}

/**
 * Resolves the visitor's default locale strictly from country indicator or Accept-Language:
 *   - Visitors from Indonesia ('ID' or Accept-Language starting with id/in) -> 'id'
 *   - Visitors with any other explicit country or non-Indonesian Accept-Language -> 'en'
 *   - When neither signal is present -> fallback ('id' for backwards compatibility)
 */
function resolveDefaultLocaleFromRequest(req, emptyFallback = 'id') {
  const headers = (req && req.headers) || {};
  const countryRaw = headers['cf-ipcountry'] || headers['x-vercel-ip-country'] || headers['x-country-code'] || '';
  const country = String(countryRaw).trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(country) && country !== 'XX' && country !== 'T1') {
    return country === 'ID' ? 'id' : 'en';
  }
  const acceptLang = String(headers['accept-language'] || '').trim();
  if (acceptLang) {
    const firstTag = acceptLang.split(',')[0].split(';')[0].trim().toLowerCase().replace(/_/g, '-');
    if (firstTag === 'id' || firstTag.startsWith('id-') || firstTag === 'in' || firstTag.startsWith('in-')) {
      return 'id';
    }
    if (firstTag && firstTag !== '*') {
      return 'en';
    }
  }
  return emptyFallback;
}

function getLocaleMeta(code) {
  const norm = normalizeLocale(code);
  return LOCALE_META_BY_CODE[norm] || LOCALE_META_BY_CODE.id;
}

const _warnedMissingKeys = new Set();
function warnMissingKey(locale, key) {
  if (process.env.NODE_ENV === 'production') return;
  const sig = `${locale}:${key}`;
  if (_warnedMissingKeys.has(sig)) return;
  _warnedMissingKeys.add(sig);
  console.warn(`[i18n missing key] locale="${locale}" ns="${getNamespaceForKey(key)}" key="${key}"`);
}

function getMissingKeyWarnings() {
  return Array.from(_warnedMissingKeys);
}

function clearMissingKeyWarnings() {
  _warnedMissingKeys.clear();
}

module.exports = {
  PHASE1_LOCALES,
  FUTURE_LOCALES,
  CANONICAL_LOCALES,
  LOCALE_META_BY_CODE,
  LOCALE_INTL_TAGS,
  LOCALE_BCP47_TAGS,
  FILIPINO_ADAPTER_MAP,
  NAMESPACES,
  SECTION_TO_NAMESPACE,
  getNamespaceForKey,
  parseStrictLocale,
  normalizeLocale,
  resolveDefaultLocaleFromRequest,
  getLocaleMeta,
  warnMissingKey,
  getMissingKeyWarnings,
  clearMissingKeyWarnings
};

'use strict';

/**
 * TIKUM — Catalog Event Localization Separator
 *
 * Keeps immutable canonical catalog fields strictly separated from localized
 * display fields. Guarantees:
 *   1. Official artist names, dates, show_dates, prices/FX, transfer_policy,
 *      provenance, and official source URLs are NEVER altered by translation.
 *   2. Localized copy is read solely from optional `event.metadata.translations[locale]`
 *      with deterministic fallback: requested locale -> 'en' -> canonical event text.
 *   3. `fil-PH` resolves through the canonical `tl` dictionary adapter cleanly.
 */

const { normalizeLocale, getLocaleMeta } = require('../i18n/config');

const CANONICAL_IMMUTABLE_FIELDS = Object.freeze([
  'event_id',
  'artist_name',
  'event_date',
  'show_dates',
  'venue',
  'city',
  'country',
  'original_currency',
  'face_value',
  'promoter',
  'primary_ticketing_url',
  'official_source_url',
  'transfer_policy',
  'provenance',
  'event_status'
]);

const LOCALIZED_DISPLAY_FIELDS = Object.freeze([
  'event_title',
  'event_description',
  'venue_display_name',
  'city_display_name',
  'category_label',
  'accessibility_information',
  'localized_seo_description'
]);

const CATEGORY_LABELS = Object.freeze({
  CONCERT: {
    id: 'Konser',
    en: 'Concert',
    th: 'คอนเสิร์ต',
    vi: 'Buổi hòa nhạc',
    tl: 'Konsiyerto',
    ms: 'Konsert',
    'zh-Hans': '演唱会'
  },
  MUSIC: {
    id: 'Musik & Konser',
    en: 'Music & Concert',
    th: 'ดนตรีและคอนเสิร์ต',
    vi: 'Âm nhạc & Hòa nhạc',
    tl: 'Musika at Konsiyerto',
    ms: 'Muzik & Konsert',
    'zh-Hans': '音乐与演唱会'
  },
  FESTIVAL: {
    id: 'Festival',
    en: 'Festival',
    th: 'เทศกาล',
    vi: 'Lễ hội',
    tl: 'Festival',
    ms: 'Festival',
    'zh-Hans': '音乐节'
  },
  SPORTS: {
    id: 'Olahraga',
    en: 'Sports',
    th: 'กีฬา',
    vi: 'Thể thao',
    tl: 'Palakasan',
    ms: 'Sukan',
    'zh-Hans': '体育赛事'
  },
  COMEDY: {
    id: 'Stand-Up Comedy',
    en: 'Stand-Up Comedy',
    th: 'สแตนด์อัปคอเมดี้',
    vi: 'Hài độc thoại',
    tl: 'Stand-Up Comedy',
    ms: 'Komedi Berdiri',
    'zh-Hans': '脱口秀'
  },
  THEATER: {
    id: 'Teater',
    en: 'Theater',
    th: 'ละครเวที',
    vi: 'Sân khấu kịch',
    tl: 'Teatro',
    ms: 'Teater',
    'zh-Hans': '戏剧'
  }
});

function pickTranslationBucket(metadata, locale) {
  const tr = metadata && typeof metadata.translations === 'object' ? metadata.translations : null;
  if (!tr) return null;
  const meta = getLocaleMeta(locale);
  const candidates = [locale, meta.code, meta.bcp47];
  if (meta.code === 'tl') candidates.push('fil', 'fil-PH', 'tl-PH');
  if (meta.code === 'zh-Hans') candidates.push('zh', 'zh-CN', 'zh-SG');
  for (const key of candidates) {
    if (key && tr[key] && typeof tr[key] === 'object') return tr[key];
  }
  return null;
}

function pickLocalizedString(event, fieldKeys, locale, fallbackValue) {
  const metadata = event && event.metadata && typeof event.metadata === 'object' ? event.metadata : {};
  const primary = pickTranslationBucket(metadata, locale);
  const english = locale !== 'en' ? pickTranslationBucket(metadata, 'en') : null;

  for (const bucket of [primary, english]) {
    if (!bucket) continue;
    for (const k of fieldKeys) {
      if (typeof bucket[k] === 'string' && bucket[k].trim().length > 0) {
        return bucket[k].trim();
      }
    }
  }
  return fallbackValue;
}

function resolveCategoryLabel(event, locale) {
  const raw = String((event && (event.event_type || event.category || event.category_group)) || '').toUpperCase().trim();
  const key = raw.includes('SPORT') || raw.includes('FOOTBALL') || raw.includes('BADMINTON') || raw.includes('RUGBY') || raw.includes('MOTO')
    ? 'SPORTS'
    : raw.includes('FESTIVAL')
      ? 'FESTIVAL'
      : raw.includes('COMEDY') || raw.includes('STANDUP')
        ? 'COMEDY'
        : raw.includes('THEATER') || raw.includes('THEATRE')
          ? 'THEATER'
          : raw.includes('CONCERT')
            ? 'CONCERT'
            : raw.includes('MUSIC')
              ? 'MUSIC'
              : null;

  if (!key) return raw || 'EVENT';
  const entry = CATEGORY_LABELS[key];
  return entry[locale] || entry.en || entry.id;
}

function extractCanonicalFields(event) {
  const meta = event && event.metadata && typeof event.metadata === 'object' ? event.metadata : {};
  const officialCurrency = event.original_currency || event.currency || event.currency_code || meta.currency || null;
  const minPrice = event.face_value ?? event.min_face_value ?? event.min_face_value_idr ?? event.min_price ?? event.price_min ?? null;
  const maxPrice = event.max_face_value ?? event.max_face_value_idr ?? event.max_price ?? event.price_max ?? null;

  return {
    event_id: event.event_id || event.id || null,
    artist_name: event.artist_name || event.artist || (Array.isArray(event.artists) ? event.artists[0] : null) || null,
    event_date: event.event_date || event.start_date || event.date || null,
    show_dates: Array.isArray(event.show_dates)
      ? [...event.show_dates]
      : (Array.isArray(meta.show_dates) ? [...meta.show_dates] : []),
    venue: event.venue_name || event.venue || null,
    city: event.city || event.venue_city || null,
    country: event.country_code || event.country || null,
    original_currency: officialCurrency,
    face_value: minPrice !== null ? { min: minPrice, max: maxPrice ?? minPrice, currency: officialCurrency } : null,
    promoter: event.organizer_name || event.promoter || meta.promoter || null,
    primary_ticketing_url: event.official_ticket_url || event.ticketing_official_url || meta.primary_ticketing_url || null,
    official_source_url: event.official_event_url || event.source_url || meta.official_source_url || null,
    transfer_policy: event.transfer_policy || meta.transfer_policy || null,
    provenance: event.provenance || meta.provenance || (Array.isArray(event.sources) ? { sources: event.sources } : null),
    event_status: event.lifecycle_status || event.status || meta.status || null
  };
}

function buildLocalizedEventView(event, requestedLocale = 'id') {
  if (!event || typeof event !== 'object') return null;
  const locale = normalizeLocale(requestedLocale, 'en');
  const meta = getLocaleMeta(locale);

  const canonical = extractCanonicalFields(event);
  const canonicalTitle = event.canonical_name || event.title || event.name || event.slug || '';
  const canonicalDesc = event.description || '';
  const canonicalVenue = event.venue_name || event.venue || '';
  const canonicalCity = event.city || event.venue_city || '';
  const canonicalSeoDesc = event.seo_description || (event.metadata && event.metadata.seo_description) || canonicalDesc;
  const canonicalAccessibility = event.accessibility_information || (event.metadata && event.metadata.accessibility_information) || '';

  const hasExactLocale = Boolean(pickTranslationBucket(event.metadata, locale));
  const hasEnglishLocale = Boolean(pickTranslationBucket(event.metadata, 'en'));

  const localized = {
    event_title: pickLocalizedString(event, ['event_title', 'title'], locale, canonicalTitle),
    event_description: pickLocalizedString(event, ['event_description', 'description'], locale, canonicalDesc),
    venue_display_name: pickLocalizedString(event, ['venue_display_name', 'venue'], locale, canonicalVenue),
    city_display_name: pickLocalizedString(event, ['city_display_name', 'city'], locale, canonicalCity),
    category_label: pickLocalizedString(event, ['category_label'], locale, resolveCategoryLabel(event, locale)),
    accessibility_information: pickLocalizedString(event, ['accessibility_information'], locale, canonicalAccessibility),
    localized_seo_description: pickLocalizedString(event, ['localized_seo_description', 'seo_description'], locale, canonicalSeoDesc)
  };

  return {
    locale: meta.bcp47,
    locale_key: meta.code,
    fallback_applied: !hasExactLocale,
    fallback_source: hasExactLocale ? meta.bcp47 : (hasEnglishLocale ? 'en' : 'canonical'),
    canonical,
    localized
  };
}

function attachLocalization(event, requestedLocale = 'id') {
  const view = buildLocalizedEventView(event, requestedLocale);
  if (!view) return event;
  return {
    ...event,
    // Keep canonical fields untouched while exposing clean separated structures
    canonical_fields: view.canonical,
    localized_fields: view.localized,
    localization_meta: {
      locale: view.locale,
      locale_key: view.locale_key,
      fallback_applied: view.fallback_applied,
      fallback_source: view.fallback_source
    }
  };
}

module.exports = {
  CANONICAL_IMMUTABLE_FIELDS,
  LOCALIZED_DISPLAY_FIELDS,
  CATEGORY_LABELS,
  extractCanonicalFields,
  buildLocalizedEventView,
  attachLocalization,
  resolveCategoryLabel
};

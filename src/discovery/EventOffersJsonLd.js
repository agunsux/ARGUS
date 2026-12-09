'use strict';

const { getMarketplaceMode, isPaymentGatewayFrozen } = require('../config/marketplaceMode');
const { EventTemporalLifecycleEngine } = require('./EventTemporalLifecycleEngine');

const currencies = new Set(['IDR', 'SGD', 'MYR', 'THB', 'PHP', 'VND']);
const countryCurrencies = { ID: 'IDR', SG: 'SGD', MY: 'MYR', TH: 'THB', PH: 'PHP', VN: 'VND', Indonesia: 'IDR', Singapore: 'SGD', Malaysia: 'MYR', Thailand: 'THB', Philippines: 'PHP', Vietnam: 'VND' };
const closed = new Set(['PAST', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS', 'DUPLICATE_MERGED', 'EXPIRED', 'CANCELLED', 'CANCELED', 'DIBATALKAN', 'POSTPONED', 'SCHEDULE_PENDING', 'UNVERIFIED_DATE']);

function positivePrice(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()))) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 && amount <= Number.MAX_SAFE_INTEGER ? amount : null;
}

function timestamp(value) {
  if (value instanceof Date) return Number.isFinite(+value) ? value.toISOString() : undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) return undefined;
  return new Date(value).toISOString();
}

const listingCurrency = listing => listing.currency || listing.priceCurrency || listing.currency_code;
const isPurchasableListing = listing => listing?.status === 'ACTIVE' && listing.verification_status === 'VERIFIED' &&
  listing.is_purchasable === true && currencies.has(listingCurrency(listing)) &&
  positivePrice(listing.available_quantity) !== null && Number.isSafeInteger(Number(listing.available_quantity)) &&
  positivePrice(listing.price) !== null;

function canShowOffers(event, now) {
  return !['status', 'lifecycle_status', 'archive_status'].some(key =>
    [event[key], event.metadata?.[key]].some(value => closed.has(String(value || '').toUpperCase()))) &&
    EventTemporalLifecycleEngine.isEventUpcoming(event, now);
}

function officialReferencePrice(event) {
  const data = { ...event.metadata, ...event };
  if (data.is_verified !== true || !['VERIFIED', 'PRIMARY_SOURCE_VERIFIED'].includes(data.verification_status) ||
    data.official_price_verified === false || data.price_verified === false) return null;
  const reviewedImport = ['PROMOTER', 'OFFICIAL_TICKETING'].includes(data.provenance?.type) &&
    typeof data.provenance.reviewer === 'string' && data.provenance.reviewer.trim() &&
    /^[a-f\d]{64}$/i.test(data.evidence_hash || '') && timestamp(data.verified_at);
  const source = data.official_price_verified === true ? data.official_price_source_url :
    reviewedImport ? data.provenance.official_source : null;
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
  } catch (_) { return null; }

  const currency = data.currency || data.currency_code || countryCurrencies[data.country_code] || countryCurrencies[data.country];
  const pairs = [
    [data.min_face_value, data.max_face_value, currency],
    [data.min_face_value_idr, data.max_face_value_idr, 'IDR'],
    [data.official_min_ticket_price, data.official_max_ticket_price, currency],
    [data.min_price ?? data.price_min ?? data.lowest_official_price, data.max_price ?? data.price_max ?? data.highest_official_price, currency]
  ];
  for (const [min, max, code] of pairs) {
    const low = positivePrice(min), high = positivePrice(max);
    if (low && currencies.has(code)) return { low, high: high >= low ? high : low, currency: code };
  }
  const tiers = (Array.isArray(data.price_tiers) ? data.price_tiers : []).map(tier => ({ price: positivePrice(tier?.price ?? tier?.face_value), currency: tier?.currency || currency })).filter(tier => tier.price);
  const code = tiers[0]?.currency;
  if (!currencies.has(code) || tiers.some(tier => tier.currency !== code)) return null;
  return { low: Math.min(...tiers.map(t => t.price)), high: Math.max(...tiers.map(t => t.price)), currency: code };
}

function buildEventOffersJsonLd(event, listings = [], options = {}) {
  if (!event.slug || !canShowOffers(event, options.now)) return undefined;
  if ((options.mode ?? getMarketplaceMode()) !== 'LIVE' || (options.paymentFrozen ?? isPaymentGatewayFrozen())) return undefined;

  // Official reference prices are informational HTML only. No TIKUM inventory
  // does not mean the promoter is sold out, so omit offers rather than emit SoldOut.
  const active = listings.filter(isPurchasableListing);
  if (!active.length) return undefined;
  const currency = listingCurrency(active[0]);
  if (active.some(l => listingCurrency(l) !== currency)) return undefined;
  const prices = active.map(l => positivePrice(l.price));
  const validFrom = active.map(l => timestamp(l.created_at)).filter(Boolean).sort()[0] || timestamp(event.created_at);
  return {
    ...(active.length === 1 ? { '@type': 'Offer', price: prices[0] } : {
      '@type': 'AggregateOffer', lowPrice: Math.min(...prices), highPrice: Math.max(...prices), offerCount: active.length
    }),
    url: `https://tikum.app/events/${encodeURIComponent(event.slug)}`,
    priceCurrency: currency, availability: 'https://schema.org/InStock', ...(validFrom && { validFrom })
  };
}

module.exports = { buildEventOffersJsonLd, canShowOffers, officialReferencePrice, listingCurrency, isPurchasableListing, positivePrice };
'use strict';

process.env.NODE_ENV = 'test';
process.env.MIN_EVENT_LEAD_DAYS = '7';
delete process.env.TEST_DATABASE_URL;
const assert = require('node:assert/strict');
const hygiene = require('./src/discovery/CatalogHygienePolicy');
const { controls, posterFields } = require('./src/discovery/EventMerchandisingPolicy');
const { CuratedCatalogPolicy } = require('./src/discovery/CuratedCatalogPolicy');
const { HeroSelectionService } = require('./src/discovery/HeroSelectionService');

const now = new Date('2026-12-07T17:00:00Z');
const today = hygiene.getTodayWibIso(now);
assert.equal(today, '2026-12-08');
assert.equal(hygiene.getTodayWibIso(new Date(+now - 1)), '2026-12-07');
assert.deepEqual(hygiene.eventWindow(today), { from: '2026-12-15', through: '2027-04-07' });
for (const [start_date, expected] of [
  ['2026-12-08', false], ['2026-12-14', false], ['2026-12-15', true],
  ['2027-04-07', true], ['2027-04-08', false], ['2027-02-29', false]
]) assert.equal(hygiene.isInEventWindow({ start_date }, today), expected);
assert(hygiene.isInEventWindow({ start_datetime: '2026-12-14T17:00:00Z' }, today));

const event = { id: 'fixture-hero', title: 'Verified Concert', category: 'CONCERT', start_date: '2026-12-15',
  status: 'UPCOMING', lifecycle_status: 'UPCOMING', is_verified: true, verification_status: 'PRIMARY_SOURCE_VERIFIED',
  official_event_url: 'https://promoter.example/concert', min_price: 300000, country: 'Indonesia',
  metadata: { ticket_status: 'SOLD_OUT', ticket_status_verified: true, hero_approved: true, pic_coverage_status: 'ACTIVE_JAKARTA',
    transfer_policy: 'OFFICIAL_APP_TRANSFER', resale_listing_enabled: true } };
assert.equal(controls(event, today).routing_bucket, 'HERO_PAGE');
assert.equal(controls(event, '2026-12-09').resale_listing_enabled, false);
for (const delta of [{ ticket_status: 'AVAILABLE' }, { ticket_status: 'PARTIAL_SOLD_OUT' },
  { ticket_status_verified: false }, { hero_approved: false }, { transfer_policy: 'NON_TRANSFERABLE_ID_LOCK' },
  { transfer_policy: null }, { pic_coverage_status: 'PARTNER_PENDING_SEA' }]) {
  const result = controls({ ...event, ...delta }, today);
  assert.equal(result.routing_bucket, 'STANDARD_CATALOG');
}
assert.equal(controls({ ...event, hero_approved: false }, today).hero_candidate, true);
assert.equal(controls({ ...event, ticket_status: 'PARTIAL_SOLD_OUT_HIGH_DEMAND' }, today).hero_page, true);
const cards = HeroSelectionService.selectHeroConcerts(now, [event]).heroes;
assert.equal(cards.length, 1);
assert.equal(cards[0].image_origin_type, 'SVG_FALLBACK');
assert.equal(HeroSelectionService.selectHeroConcerts(new Date(+now + 86400000), [event]).count, 0);

const image = { image_url: 'https://cdn.promoter.example/poster.webp', image_verified: true,
  image_source_type: 'OFFICIAL_PROMOTER_WEB', image_source_url: event.official_event_url,
  image_verified_at: '2026-12-07T20:00:00Z' };
assert.equal(posterFields(image, event).image_verified_at, '2026-12-08T03:00:00.000+07:00');
assert.equal(posterFields(image, event).image_source, 'promoter.example');
assert.equal(posterFields({ ...image, image_verified_at: null }, event).image_origin_type, 'SVG_FALLBACK');
assert.equal(posterFields({ ...image, image_url: 'https://cdn.example/poster.webp' }, event).image_origin_type, 'SVG_FALLBACK');
process.env.TIKUM_BI_FX_JSON = JSON.stringify({ date: hygiene.getTodayWibIso(), rates: { SGD: { buy: 9900, sell: 10100, unit: 1 } } });
assert(CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 30, currency: 'SGD' }).qualified);
assert(!CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 29.99, currency: 'SGD' }).qualified);
delete process.env.TIKUM_BI_FX_JSON;
assert.equal(CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 100, currency: 'SGD' }).reason, 'BI_FX_REQUIRED');
console.log('WIB boundaries, merchandising, BI price gate, and poster provenance PASS');
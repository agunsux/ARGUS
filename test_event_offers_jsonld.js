'use strict';

process.env.NODE_ENV = 'test';
process.env.MARKETPLACE_MODE = 'PRELAUNCH_LISTING_ONLY';
process.env.PAYMENT_GATEWAY_FROZEN = 'true';
process.env.SIMULATE_NOW = '2026-12-09T00:00:00+07:00';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');
const { buildEventOffersJsonLd, officialReferencePrice } = require('./src/discovery/EventOffersJsonLd');
const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');
const { ListingService } = require('./src/services/listingService');
const { setMarketplaceModeForTesting, setPaymentGatewayFrozenForTesting } = require('./src/config/marketplaceMode');

// Representative test data only; not facts about the named events.
const cases = [
  ['katseye-wildworld-tour-manila-2027', 'Philippines', 'PH', 'Manila', 'PHP', 5000, 8000, '+08:00'],
  ['stray-kids-run-it-singapore-2027', 'Singapore', 'SG', 'Singapore', 'SGD', 138.50, 298, '+08:00'],
  ['westlife-25-kuala-lumpur-2027', 'Malaysia', 'MY', 'Kuala Lumpur', 'MYR', 250, 450, '+08:00'],
  ['bruno-mars-the-romantic-tour-bangkok-2027', 'Thailand', 'TH', 'Bangkok', 'THB', 2400, 2400, '+07:00'],
  ['maroon-5-asia-2027-singapore', 'Singapore', 'SG', 'Singapore', 'SGD', 110, 210, '+08:00'],
  ['bruno-mars-the-romantic-tour-singapore-2027', 'Singapore', 'SG', 'Singapore', 'SGD', 155, null, '+08:00']
];
const rows = cases.map(([slug, country, country_code, city, currency, min_face_value, max_face_value, offset], i) => ({
  id: `schema-test-${i}`, event_id: `schema-test-${i}`, slug, country, country_code, city, currency,
  min_face_value, max_face_value, min_price: min_face_value, start_date: `2027-02-${10 + i}`,
  start_datetime: `2027-02-${10 + i}T20:00:00${offset}`, canonical_name: `Fixture ${slug}`,
  artist: `Fixture artist ${i}`, organizer_name: 'Fixture promoter', venue_name: `Fixture venue ${i}`, venue_address: 'Fixture street',
  status: 'UPCOMING', event_type: 'CONCERT', is_verified: true, verification_status: 'PRIMARY_SOURCE_VERIFIED',
  source_url: 'https://tickets.example/fixtures', created_at: '2026-12-08T08:00:00+07:00',
  official_price_verified: true, official_price_source_url: 'https://tickets.example/fixtures',
  resale_listing_enabled: true, transfer_policy: 'OFFICIAL_APP_TRANSFER'
}));
const active = { id: 'schema-listing-1', status: 'ACTIVE', verification_status: 'VERIFIED', is_purchasable: true, currency: 'IDR', price: 750000, available_quantity: 1, created_at: '2026-12-09T07:00:00+07:00' };
const live = { mode: 'LIVE', paymentFrozen: false };
const base = rows[0];

test('live offers use canonical URL, real inventory, price range and first listing timestamp', () => {
  assert.deepEqual(buildEventOffersJsonLd(base, [active, { ...active, price: '900000', created_at: '2026-12-08T21:00:00Z' }, { ...active, price: 1, available_quantity: 0 }], live), {
    '@type': 'AggregateOffer', lowPrice: 750000, highPrice: 900000, offerCount: 2,
    url: `https://tikum.app/events/${base.slug}`, priceCurrency: 'IDR', availability: 'https://schema.org/InStock', validFrom: '2026-12-08T21:00:00.000Z'
  });
  const offer = buildEventOffersJsonLd(base, [{ ...active, created_at: null }], live);
  assert.equal(offer['@type'], 'Offer');
  assert.equal(offer.price, active.price);
  assert.equal(offer.validFrom, '2026-12-08T01:00:00.000Z');
  assert.equal(buildEventOffersJsonLd(base, [active, active], live)['@type'], 'AggregateOffer');
  assert.equal(buildEventOffersJsonLd(base, [active, { ...active, currency: 'SGD' }], live), undefined);
});

test('official prices never substitute for purchasable inventory, even in LIVE', () => {
  for (const event of rows) {
    assert.equal(officialReferencePrice(event)?.currency, event.currency);
    for (const listing of [
      { ...active, status: 'APPROVED_PRELAUNCH' }, { ...active, available_quantity: 0 },
      { ...active, available_quantity: undefined, quantity: 10 }, { ...active, available_quantity: 1.5 },
      { ...active, price: null }, { ...active, price: 0 }, { ...active, price: -1 }
    ]) assert.equal(buildEventOffersJsonLd(event, [listing], live), undefined);
    assert.equal(buildEventOffersJsonLd(event, [], live), undefined);
  }
});

test('freeze and prelaunch fail closed; invalid prices and terminal events omit offers', () => {
  for (const [listings, options] of [[[], live], [[active], { ...live, paymentFrozen: true }], [[active], { ...live, mode: 'PRELAUNCH_LISTING_ONLY' }], [[{ ...active, is_purchasable: false }], live]]) {
    assert.equal(buildEventOffersJsonLd(base, listings, options), undefined);
  }
  const unpriced = { ...base, min_price: 0, min_face_value: NaN, price_tiers: [{ price: -10 }, { price: Infinity }, { price: true }] };
  assert.equal(buildEventOffersJsonLd({ ...unpriced, official_ticket_url: 'https://tickets.example' }), undefined);
  assert.equal(buildEventOffersJsonLd({ ...base, price_verified: false }), undefined);
  const withIdr = { ...base, min_face_value: null, max_face_value: null, metadata: { min_face_value_idr: 1819574, official_price_valid_from: '2026-12-09T00:00:00+07:00' } };
  assert.deepEqual(officialReferencePrice(withIdr), { low: 1819574, high: 1819574, currency: 'IDR' });
  assert.equal(buildEventOffersJsonLd(withIdr), undefined);
  assert.equal(buildEventOffersJsonLd(base, [{ ...active, verification_status: 'PENDING' }], live), undefined);
  assert.equal(buildEventOffersJsonLd(base, [{ ...active, currency: undefined }], live), undefined);
  assert.equal(buildEventOffersJsonLd(base, [{ ...active, currency: 'XXX' }], live), undefined);
  assert.equal(officialReferencePrice({ ...base, official_price_verified: undefined }), null, 'General event provenance does not prove its price');
  assert.deepEqual(officialReferencePrice({ ...base, official_price_verified: undefined, metadata: {
    provenance: { type: 'PROMOTER', reviewer: 'Test reviewer', official_source: base.source_url },
    evidence_hash: 'a'.repeat(64), verified_at: '2026-12-08T10:00:00Z'
  } }), { low: 5000, high: 8000, currency: 'PHP' });
  for (const status of ['ARCHIVED', 'CANCELLED', 'POSTPONED']) assert.equal(buildEventOffersJsonLd({ ...base, lifecycle_status: status }, [active], live), undefined);
  assert.equal(buildEventOffersJsonLd(base, [active], { ...live, now: new Date('2027-03-01T00:00:00Z') }), undefined);
});

test('real Express detail route renders matching, parseable JSON-LD on six representative slugs', async () => {
  const { getTodayWibIso } = require('./src/discovery/CatalogHygienePolicy');
  process.env.TIKUM_BI_FX_JSON = JSON.stringify({ date: getTodayWibIso(), rates: Object.fromEntries(['SGD', 'MYR', 'THB', 'PHP'].map(code => [code, { buy: 10000, sell: 11000, unit: 1 }])) });
  const app = express().use(require('./src/discovery/discoveryRouter'));
  for (const event of rows) {
    canonicalRegistry.events.set(event.event_id, event);
    canonicalRegistry.slugMap.set(event.slug, event.event_id);
  }
  const original = ListingService.getActiveListings;
  ListingService.getActiveListings = () => [active];
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  async function page(event, query = '') {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/events/${event.slug}${query}`);
    const html = await res.text();
    assert.equal(res.status, 200, event.slug);
    const raw = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
    assert.ok(raw, event.slug);
    return { html, schema: JSON.parse(raw) };
  }
  try {
    for (const event of rows) {
      const { html, schema } = await page(event);
      assert.equal(Object.hasOwn(schema, 'offers'), false);
      const card = html.match(/<p class="event-official-reference-price">([\s\S]*?)<\/p>/)?.[1];
      assert.ok(card.includes(`${event.currency} ${event.min_face_value.toLocaleString('id-ID')}`));
      if (event.max_face_value > event.min_face_value) assert.ok(card.includes(`${event.currency} ${event.max_face_value.toLocaleString('id-ID')}`));
      assert.equal(schema.startDate, event.start_datetime);
      assert.equal(schema.location.address.addressCountry, event.country_code);
      assert.ok(!html.includes(`/pay/${active.id}`));
    }
    setMarketplaceModeForTesting('LIVE');
    setPaymentGatewayFrozenForTesting(false);
    const { html, schema } = await page(base);
    assert.equal(schema.offers.availability, 'https://schema.org/InStock');
    assert.ok(html.includes('IDR 750.000') && html.includes(`/pay/${active.id}`));
    setPaymentGatewayFrozenForTesting(true);
    const frozen = await page(base);
    assert.equal(frozen.schema.offers, undefined);
    assert.ok(frozen.html.includes('PHP 5.000') && !frozen.html.includes(`/pay/${active.id}`));
    base.min_face_value = null;
    base.min_price = null;
    assert.equal((await page(base, '?include_past=true')).schema.offers, undefined);
    base.lifecycle_status = 'POSTPONED';
    const postponed = (await page(base, '?include_past=true')).schema;
    assert.equal(postponed.eventStatus, 'https://schema.org/EventPostponed');
    assert.equal(postponed.offers, undefined);
  } finally {
    setMarketplaceModeForTesting(null);
    setPaymentGatewayFrozenForTesting(null);
    ListingService.getActiveListings = original;
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
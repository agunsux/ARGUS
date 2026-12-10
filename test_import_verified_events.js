'use strict';
const assert = require('node:assert/strict');
const { validateInput, planImport } = require('./scripts/import_verified_events');
const { InMemoryCatalogRepository } = require('./src/discovery/repository/InMemoryCatalogRepository');
const { controls } = require('./src/discovery/EventMerchandisingPolicy');
const { parseScope } = require('./scripts/backfill-event-posters');

(async () => {
  const options = { now: new Date('2026-11-28T02:00:00+07:00'), trustedHosts: new Set(['promoter.example']) };
  const sports = { id: 'fixture-sports', canonical_name: 'Jakarta Basketball Final', category: 'OLAHRAGA', venue: 'Indoor Arena',
    city: 'Jakarta', start_date: '2026-12-05', min_price: 500000, source_url: 'https://promoter.example/basketball',
    provenance: { type: 'PROMOTER', reviewer: 'Fixture Reviewer', verified_at: '2026-11-27T10:00:00Z', evidence_sha256: 'a'.repeat(64) } };
  const comedy = { ...sports, id: 'fixture-comedy', canonical_name: 'Jakarta Stand-up Night', category: 'STAND-UP COMEDY',
    source_url: 'https://promoter.example/comedy' };
  const repo = new InMemoryCatalogRepository();
  let reads = 0;
  const read = repo.getAllEvents.bind(repo);
  repo.getAllEvents = async () => { reads++; return read(); };
  for (const [delta, code] of [
    [{ start_date: '2026-11-27' }, 'INVALID_OR_PAST_WIB_DATE'],
    [{ start_date: '2026-11-28' }, 'OUTSIDE_PUBLIC_WINDOW'],
    [{ start_date: '2026-12-04' }, 'OUTSIDE_PUBLIC_WINDOW'],
    [{ start_date: '2027-03-29' }, 'OUTSIDE_PUBLIC_WINDOW'],
    [{ start_date: '2027-02-29' }, 'INVALID_OR_PAST_WIB_DATE'],
    [{ source_url: '' }, 'OFFICIAL_PROVENANCE_REQUIRED'],
    [{ source_url: 'https://promoter.example.invalid/basketball' }, 'OFFICIAL_PROVENANCE_REQUIRED'],
    [{ poster_url: '/assets/posters/fixture-sports.svg' }, 'INVALID_OR_MISSING_POSTER']
  ]) {
    const plan = await planImport(validateInput([{ ...sports, ...delta }], options), repo);
    assert.equal(plan.results[0].code, code);
    assert.equal(plan.ok, false);
  }
  assert.equal(reads, 0);
  const input = validateInput([sports, comedy], options);
  const plan = await planImport(input, repo);
  assert.equal(plan.ok, true, JSON.stringify(plan.results));
  assert.deepEqual(plan.inserts.map(event => event.category), ['SPORTS', 'COMEDY']);
  assert.match(plan.results[0].poster, /\/fixture-sports\/poster\.svg$/);
  assert.deepEqual(await read(), []);
  await repo.upsertCanonicalEvent(plan.inserts[0]);
  assert.equal((await planImport(input, repo)).results[0].code, 'UNCHANGED');
  const dupe = validateInput([{ ...sports, id: 'fixture-copy' }], options);
  assert.equal((await planImport(dupe, repo)).results[0].code, 'SKIPPED_EXISTING');
  await repo.archivePastEvents({ todayWib: '2026-12-06' });
  assert.equal((await planImport(input, repo)).results[0].code, 'TERMINAL_ID_OR_SLUG_COLLISION');
  const pairs = [
    ['bts-world-tour-arirang-jakarta-2026', 'bts-jakarta-copy', 'BTS WORLD TOUR ARIRANG IN JAKARTA', 'Jakarta', 'Jakarta'],
    ['blue-25th-anniversary-kuala-lumpur-2027', 'blue-kl-copy', 'Blue 25th Anniversary Tour', 'Kuala Lumpur', 'Kuala Lumpur, Malaysia'],
    ['maroon-5-asia-2027-manila', 'maroon-manila-copy', 'Maroon 5 Asia 2027 in Manila', 'Pasay', 'Pasay, Philippines'],
    ['maroon-5-asia-2027-singapore', 'maroon-singapore-copy', 'Maroon 5 Asia 2027 in Singapore', 'Singapore', 'Singapore']
  ];
  const oldRows = pairs.map(([id,,name,,city]) => ({ ...sports, id, slug:id, canonical_name:name, city, metadata:{ image_verified:true, poster_url:'https://promoter.example/poster.jpg' } }));
  const guards = pairs.map(([,id,name,city]) => ({ ...sports, id, canonical_name:name, city, expect_existing:true, provenance:null }));
  const guarded = await planImport(validateInput(guards, options), { getAllEvents: async () => oldRows });
  assert(guarded.ok);
  assert.deepEqual(guarded.inserts, []);
  assert.deepEqual(guarded.results.map(r => r.existingId), oldRows.map(row => row.id));
  assert(oldRows.every(row => row.metadata.image_verified));
  assert.equal((await planImport(validateInput(guards, options), { getAllEvents: async () => [] })).ok, false);
  assert.equal((await planImport(validateInput([sports, { ...sports, id:'another-id' }], options), { getAllEvents: async () => [] })).ok, false);
  for (const [id, transfer, candidate] of [
    ['the-hayley-williams-show-singapore-2027-02-26', 'BELOW_FACE_VALUE_ONLY', false],
    ['maroon-5-asia-pak-kret-2027-02-09', 'NON_TRANSFERABLE_ID_LOCK', false],
    ['fixture-hero', 'ALLOWED_WITH_POA', true]
  ]) {
    const { entries, results } = validateInput([{ ...sports, id, transfer_policy:transfer, hero_candidate:true, hero_approved:true,
      resale_listing_enabled:true, ticket_status:'SOLD_OUT', ticket_status_verified:true, pic_coverage_status:'ACTIVE_JAKARTA' }], options);
    assert.deepEqual(results, []);
    const { event } = entries[0];
    assert.equal(event.metadata.transfer_policy, transfer);
    assert.equal(event.metadata.hero_approved, false);
    assert.equal(controls(event, input.todayWib).resale_listing_enabled, false);
    assert.equal(controls(event, input.todayWib).hero_page, false);
    assert.equal(controls(event, input.todayWib).hero_candidate, candidate);
  }
  assert.throws(() => parseScope(['--apply']), /REQUIRE_MODE_AND_EXPLICIT_IMPORT_IDS/);
  assert.throws(() => parseScope(['--apply', '--ids=one,one']), /REQUIRE_MODE_AND_EXPLICIT_IMPORT_IDS/);
  assert.deepEqual(parseScope(['--dry-run', '--ids=one,two']), { apply:false, ids:['one','two'] });
  console.log('Verified importer: window, provenance, dedupe, transfer, Hero, and scoped backfill PASS');
})().catch(error => { console.error(error); process.exitCode = 1; });
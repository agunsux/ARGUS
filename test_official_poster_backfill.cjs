'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { findPoster, metaImages, imageDimensions, get } = require('./scripts/backfill-event-posters');
const { posterFields } = require('./src/discovery/EventMerchandisingPolicy');
const { EventVisualProvenanceService: visual } = require('./src/discovery/EventVisualProvenanceService');

const source = 'https://megatix.co.id/events/test';
const image = 'https://media.megatix.com.au/e/test.jpg';
const row = { id:'test', is_verified:true, official_ticket_url:source, metadata:{ image_url:'/uploads/dead.jpg' } };
// Minimal PNG header fixture used only to exercise dimension parsing, not browser rendering.
const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000500000002d00802000000000000','hex');

test('rejects non-public hosts before HTTP; handles common metadata attribute order and encoding', async () => {
  for (const url of ['http://example.com/a', 'https://localhost/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://www.viagogo.com/a', 'https://www.stubhub.com/a']) {
    assert.equal((await get(url, () => true, 1024, 'image/*')).status, 'HOST_REJECTED');
  }
  assert.deepEqual(metaImages(`<meta content='/a.webp?x=1&amp;y=2' property='og:image'><meta name="twitter:image" content="/b.jpg">`), ['/a.webp?x=1&y=2','/b.jpg']);
  assert.deepEqual(imageDimensions(png), [1280,720]);
  assert.equal(imageDimensions(Buffer.from('<html>not an image</html>')), null);
});

test('prefers a working official URL without Referer, then keeps the checked URL on rerun', async () => {
  const request = async (url, allow, _limit, _mime, ref) => {
    assert.equal(ref, undefined);
    assert.ok(allow(new URL(url)));
    assert.ok(!allow(new URL('https://stubhub.com/fake.jpg')));
    return { status:200, url:new URL(url), ...(url === source ? { type:'text/html', body:Buffer.from(`<meta property="og:image" content="${image}">`) } : { type:'image/png', body:png }) };
  };
  assert.equal((await findPoster(row,request)).status,'DIRECT');
  const metadata = { image_url:image, image_source_url:source, image_source_type:'OFFICIAL_TICKETING', image_origin_type:'PRIMARY_TICKETING',
    image_verified:true, image_verified_at:'2026-12-09T12:00:00Z', image_verified_by:'TIKUM_POSTER_BACKFILL_V1' };
  const event = { ...row, metadata };
  assert.equal(posterFields(visual.resolveCatalogEventImageProvenance(event,metadata),event).image_url,image);
  assert.equal((await findPoster(event,request)).status,'KEEP');
});

test('flags a Referer-dependent source for mirroring, never as a direct URL', async () => {
  const request = async (url, _allow, _limit, _mime, ref) => ({ url:new URL(url), ...(url === source
    ? { status:200, body:Buffer.from(`<meta property="og:image" content="${image}">`) }
    : ref === source ? { status:200, type:'image/png', body:png } : { status:403 }) });
  assert.equal((await findPoster(row,request)).status,'MIRROR_REQUIRED');
});
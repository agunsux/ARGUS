'use strict';

process.env.NODE_ENV = 'test';
process.env.MIN_EVENT_LEAD_DAYS = '7';
delete process.env.TIKUM_BI_FX_JSON;
delete process.env.APIFY_TOKEN;
delete process.env.SERPER_API_KEY;
delete process.env.JINA_API_KEY;

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { validateExternalUrl, isBlockedIpAddress, safeFetch } = require('./scripts/ops/safe_http');
const biFx = require('./scripts/ops/check_bi_fx_freshness');
const radar = require('./scripts/ops/event_radar_scan');
const { CuratedCatalogPolicy } = require('./src/discovery/CuratedCatalogPolicy');
const hygiene = require('./src/discovery/CatalogHygienePolicy');

const PUBLIC_LOOKUP = async () => [{ address: '203.0.113.10', family: 4 }].map(() => ({ address: '93.184.216.34', family: 4 }));

function makeResponse({ status = 200, body = '', headers = {} } = {}) {
  const hdrs = new Headers(headers);
  const bytes = Buffer.from(body, 'utf8');
  let consumed = false;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: hdrs,
    body: {
      getReader() {
        return {
          async read() {
            if (consumed) return { done: true, value: undefined };
            consumed = true;
            return { done: false, value: bytes };
          },
          async cancel() { consumed = true; },
          releaseLock() {}
        };
      },
      async cancel() { consumed = true; }
    },
    async arrayBuffer() { return bytes; }
  };
}

const SAMPLE_BI_HTML_VND100 = `
<!doctype html>
<html>
<body>
  <div>Update Terakhir: 24 Desember 2026</div>
  <table>
    <thead>
      <tr><th>Mata Uang</th><th>Nilai</th><th>Kurs Jual</th><th>Kurs Beli</th></tr>
    </thead>
    <tbody>
      <tr><td>SGD</td><td>1</td><td>14.217,98</td><td>14.074,34</td></tr>
      <tr><td>MYR</td><td>1</td><td>4.425,93</td><td>4.377,72</td></tr>
      <tr><td>THB</td><td>1</td><td>543,54</td><td>537,82</td></tr>
      <tr><td>PHP</td><td>1</td><td>288,95</td><td>285,86</td></tr>
      <tr><td>VND</td><td>100</td><td>71,00</td><td>70,00</td></tr>
    </tbody>
  </table>
</body>
</html>
`;

const SAMPLE_BI_MARKDOWN_VND1 = `
Title: Kurs Transaksi BI
Update Terakhir 26 Desember 2026

| Mata Uang | Nilai | Kurs Jual | Kurs Beli |
| --- | --- | --- | --- |
| SGD | 1 | 14.250,00 | 14.100,00 |
| MYR | 1 | 4.440,00 | 4.390,00 |
| THB | 1 | 545,00 | 539,00 |
| PHP | 1 | 290,00 | 286,00 |
| VND | 1 | 0,72 | 0,70 |
`;

test('BI FX HTML parser normalizes VND unit=100 to unit=1 and parses Indonesian numbers accurately', () => {
  const parsed = biFx.parseBiFxHtml(SAMPLE_BI_HTML_VND100);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.bi_release_date, '2026-12-24');
  assert.deepEqual(parsed.rates.SGD, { buy: 14074.34, sell: 14217.98, unit: 1 });
  assert.deepEqual(parsed.rates.MYR, { buy: 4377.72, sell: 4425.93, unit: 1 });
  assert.deepEqual(parsed.rates.THB, { buy: 537.82, sell: 543.54, unit: 1 });
  assert.deepEqual(parsed.rates.PHP, { buy: 285.86, sell: 288.95, unit: 1 });
  assert.deepEqual(parsed.rates.VND, { buy: 0.7, sell: 0.71, unit: 1 });
  assert.equal(parsed.details.VND.raw_unit, 100);
  assert.equal(parsed.details.VND.mid_idr_per_unit, 0.705);
});

test('BI FX Markdown parser normalizes VND unit=1 and passes CuratedCatalogPolicy for all 5 currencies', () => {
  const parsed = biFx.parseBiFxMarkdown(SAMPLE_BI_MARKDOWN_VND1);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.bi_release_date, '2026-12-26');
  assert.deepEqual(parsed.rates.VND, { buy: 0.7, sell: 0.72, unit: 1 });

  const payload = { date: parsed.bi_release_date, rates: parsed.rates };
  const validation = biFx.verifyAgainstCuratedCatalogPolicy(payload, '2026-12-27');
  assert.equal(validation.ok, true, JSON.stringify(validation));
  for (const ccy of ['SGD', 'MYR', 'THB', 'PHP', 'VND']) {
    assert.equal(validation.per_currency[ccy].ok, true, `${ccy} should pass`);
    assert.equal(validation.per_currency[ccy].above_check, 'QUALIFIED');
    assert.equal(validation.per_currency[ccy].below_check, 'EXCLUDED_PRICE_TOO_LOW');
  }
  assert.equal(process.env.TIKUM_BI_FX_JSON, undefined, 'Must restore process.env.TIKUM_BI_FX_JSON');
});

test('BI FX sanity bounds reject unit=100 unnormalized VND and sell < buy inversion', () => {
  const badVnd = biFx.buildNormalizedRate('VND', '1', '71,00', '70,00');
  assert.match(badVnd.error, /SANITY_BOUND_VIOLATION_VND/);

  const inverted = biFx.buildNormalizedRate('SGD', '1', '14.000,00', '14.200,00');
  assert.equal(inverted.error, 'SELL_BELOW_BUY_SGD');

  const bogusSgd = biFx.buildNormalizedRate('SGD', '1', '999999', '999000');
  assert.match(bogusSgd.error, /SANITY_BOUND_VIOLATION_SGD/);
});

test('BI FX check falls back to Jina Reader when direct BI fetch fails and flags ALERT_SEA_DROP', async () => {
  const seenCalls = [];
  const fetchImpl = async (url, init) => {
    seenCalls.push({ url, headers: init?.headers || {} });
    if (url === biFx.BI_FX_URL) {
      return makeResponse({ status: 403, body: 'Forbidden' });
    }
    if (url === `https://r.jina.ai/${biFx.BI_FX_URL}`) {
      return makeResponse({
        status: 200,
        body: SAMPLE_BI_MARKDOWN_VND1,
        headers: { 'content-type': 'text/markdown' }
      });
    }
    if (url === biFx.TIKUM_LIVE_EVENTS_URL) {
      return makeResponse({
        status: 200,
        body: JSON.stringify({
          events: [
            { id: 'id-1', country: 'Indonesia', city: 'Jakarta' },
            { id: 'id-2', country: 'Indonesia', city: 'Bandung' }
          ]
        }),
        headers: { 'content-type': 'application/json' }
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const { report, markdown } = await biFx.runCheck({
    now: new Date('2026-12-27T04:00:00Z'),
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP,
    jinaApiKey: 'test-jina-secret-do-not-leak'
  });

  assert.equal(report.bi_source_used, 'JINA_READER');
  assert.equal(report.bi_release_date, '2026-12-26');
  assert.equal(report.policy_validation_ok, true);
  assert.equal(report.sea_health_status, 'ALERT_SEA_DROP');
  assert.equal(report.needs_attention, true);
  assert.ok(report.attention_reasons.includes('ALERT_SEA_DROP'));
  assert.ok(!markdown.includes('test-jina-secret-do-not-leak'), 'Secret must never appear in Markdown');
  assert.ok(!JSON.stringify(report).includes('test-jina-secret-do-not-leak'), 'Secret must never appear in report JSON');

  const jinaCall = seenCalls.find(c => c.url.startsWith('https://r.jina.ai/'));
  assert.equal(jinaCall.headers.authorization, 'Bearer test-jina-secret-do-not-leak');

  // Verify compact payload passes CuratedCatalogPolicy directly
  const saved = process.env.TIKUM_BI_FX_JSON;
  try {
    process.env.TIKUM_BI_FX_JSON = report.tikum_bi_fx_json_compact;
    const ok = CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 500000, currency: 'VND' });
    assert.equal(ok.qualified, true);
  } finally {
    if (saved === undefined) delete process.env.TIKUM_BI_FX_JSON;
    else process.env.TIKUM_BI_FX_JSON = saved;
  }
});

test('SSRF validator rejects http://, loopback, link-local metadata, RFC1918, IPv6 loopback, and private DNS resolutions', async () => {
  const blockedUrls = [
    'http://www.loket.com/event/test',
    'https://127.0.0.1/admin',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.1/internal',
    'https://192.168.1.5/router',
    'https://172.16.0.10/private',
    'https://[::1]/loopback',
    'https://localhost/test',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://user:pass@www.loket.com/event/test',
    'https://www.loket.com:8443/event/test'
  ];
  for (const url of blockedUrls) {
    const res = await validateExternalUrl(url, { lookupImpl: PUBLIC_LOOKUP });
    assert.equal(res.ok, false, `Expected SSRF reject for ${url}`);
  }

  assert.equal(isBlockedIpAddress('127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('10.0.0.1'), true);
  assert.equal(isBlockedIpAddress('93.184.216.34'), false);

  const dnsRebindRes = await validateExternalUrl('https://evil.example.com/test', {
    lookupImpl: async () => [{ address: '169.254.169.254', family: 4 }]
  });
  assert.equal(dnsRebindRes.ok, false);
  assert.equal(dnsRebindRes.reason, 'SSRF_BLOCKED_IP');

  // Redirect to internal IP must be rejected
  await assert.rejects(
    () => safeFetch('https://www.loket.com/redirect', {
      lookupImpl: PUBLIC_LOOKUP,
      fetchImpl: async () => makeResponse({
        status: 302,
        headers: { location: 'https://169.254.169.254/latest/meta-data/' }
      })
    }),
    /SSRF_REJECTED/
  );
});

test('Event radar enforces H+7..H+120 WIB (including multi-day), >= Rp 300k, transfer policy, HOST_REVIEW_REQUIRED, HEAD 200 image/* with 0 disk writes, and safety locks', async () => {
  const now = new Date('2026-12-27T02:00:00Z'); // 2026-12-27 WIB -> window 2027-01-03..2027-04-26
  const todayWib = hygiene.getTodayWibIso(now);
  assert.equal(todayWib, '2026-12-27');

  const pages = {
    'https://www.loket.com/event/westlife-gbk-2027': {
      html: `<html><head>
        <title>Westlife Jakarta 2027</title>
        <meta property="og:image" content="https://www.loket.com/assets/westlife-poster.jpg">
        <script type="application/ld+json">${JSON.stringify([
          {
            '@type': 'MusicEvent',
            name: 'Westlife Jakarta 2027',
            startDate: '2026-12-30',
            location: { name: 'Gelora Bung Karno', address: { addressLocality: 'Jakarta', addressCountry: 'ID' } },
            offers: { price: 1500000, priceCurrency: 'IDR', availability: 'https://schema.org/SoldOut' }
          },
          {
            '@type': 'MusicEvent',
            name: 'Westlife Jakarta 2027',
            startDate: '2027-02-14',
            location: { name: 'Gelora Bung Karno', address: { addressLocality: 'Jakarta', addressCountry: 'ID' } },
            offers: { price: 1500000, priceCurrency: 'IDR', availability: 'https://schema.org/SoldOut' }
          }
        ])}</script>
      </head><body><p>SOLD OUT. Penukaran tiket dapat diwakilkan dengan surat kuasa dan fotokopi KTP. Rp 1.500.000 - Rp 3.500.000.</p></body></html>`
    },
    'https://artatix.co.id/event/indie-fest-2027': {
      html: `<html><head>
        <title>Indie Fest Bandung 2027</title>
        <meta property="og:image" content="https://artatix.co.id/img/indie.webp">
        <script type="application/ld+json">${JSON.stringify({
          '@type': 'Event',
          name: 'Indie Fest Bandung 2027',
          startDate: '2027-02-20',
          location: { name: 'Sabuga', address: { addressLocality: 'Bandung', addressCountry: 'ID' } },
          offers: { lowPrice: 350000, highPrice: 750000, priceCurrency: 'IDR', availability: 'https://schema.org/InStock' }
        })}</script>
      </head><body><p>Non-transferable. ID must match ticket name. Rp 350.000.</p></body></html>`
    },
    'https://www.tiket.com/event/cheap-talk-2027': {
      html: `<html><head>
        <title>Cheap Talk Jakarta 2027</title>
        <script type="application/ld+json">${JSON.stringify({
          '@type': 'Event',
          name: 'Cheap Talk Jakarta 2027',
          startDate: '2027-02-10',
          location: { name: 'Balai Kartini', address: { addressLocality: 'Jakarta', addressCountry: 'ID' } },
          offers: { price: 150000, priceCurrency: 'IDR' }
        })}</script>
      </head><body><p>Tiket Rp 150.000. Resale above face value prohibited.</p></body></html>`
    },
    'https://www.loket.com/event/far-future-2027': {
      html: `<html><head>
        <title>Far Future 2027</title>
        <script type="application/ld+json">${JSON.stringify({
          '@type': 'Event',
          name: 'Far Future 2027',
          startDate: '2027-08-01',
          location: { name: 'GBK', address: { addressLocality: 'Jakarta', addressCountry: 'ID' } },
          offers: { price: 1200000, priceCurrency: 'IDR' }
        })}</script>
      </head><body><p>Rp 1.200.000.</p></body></html>`
    }
  };

  const headCalls = [];
  const uploadsDir = path.resolve(__dirname, 'public/uploads');
  const uploadsBefore = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir).sort() : [];

  const fetchImpl = async (url, init) => {
    const method = (init?.method || 'GET').toUpperCase();
    if (url === 'https://tikum.app/api/events') {
      return makeResponse({ status: 200, body: JSON.stringify({ events: [] }), headers: { 'content-type': 'application/json' } });
    }
    if (url === 'https://tikum.app/api/events/archived') {
      return makeResponse({ status: 200, body: JSON.stringify({ events: [] }), headers: { 'content-type': 'application/json' } });
    }
    if (method === 'HEAD' && /\.(jpg|webp)$/i.test(url)) {
      headCalls.push(url);
      return makeResponse({ status: 200, headers: { 'content-type': url.endsWith('.webp') ? 'image/webp' : 'image/jpeg' } });
    }
    if (pages[url]) {
      return makeResponse({ status: 200, body: pages[url].html, headers: { 'content-type': 'text/html' } });
    }
    if (url.startsWith('https://r.jina.ai/')) {
      return makeResponse({ status: 200, body: 'Title: Event\n', headers: { 'content-type': 'text/plain' } });
    }
    throw new Error(`Unexpected URL in radar test: ${method} ${url}`);
  };

  const { report } = await radar.runScan({
    now,
    candidateUrls: [
      'https://www.loket.com/event/westlife-gbk-2027',
      'https://artatix.co.id/event/indie-fest-2027',
      'https://www.tiket.com/event/cheap-talk-2027',
      'https://www.loket.com/event/far-future-2027',
      'http://127.0.0.1/evil'
    ],
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP
  });

  const byUrl = Object.fromEntries(report.candidates.map(c => [c.source_url, c]));

  // Multi-day event: Day 1 (2026-12-30) out of window, Day 2 (2027-02-14) in window -> INCLUDED!
  const westlife = byUrl['https://www.loket.com/event/westlife-gbk-2027'];
  assert.equal(westlife.radar_status, 'NEW_CANDIDATE');
  assert.deepEqual(westlife.show_dates, ['2026-12-30', '2027-02-14']);
  assert.deepEqual(westlife.eligible_show_dates, ['2027-02-14']);
  assert.equal(westlife.in_window, true);
  assert.equal(westlife.min_face_value_idr, 1500000);
  assert.equal(westlife.transfer_policy, 'ALLOWED_WITH_POA');
  assert.equal(westlife.pic_coverage_status, 'ACTIVE_JAKARTA');
  assert.equal(westlife.provenance_status, 'ALLOWLISTED_PRIMARY');
  assert.equal(westlife.image_origin_type, 'PRIMARY_TICKETING');
  assert.ok(westlife.image_verified_at && westlife.image_verified_at.endsWith('+07:00'));
  assert.equal(westlife.hero_candidate, true);
  assert.equal(westlife.hero_page, false);
  assert.equal(westlife.resale_listing_enabled, false);
  assert.equal(westlife.routing_bucket, 'STANDARD_CATALOG');

  // Non-allowlisted domain (artatix.co.id) -> HOST_REVIEW_REQUIRED + NON_TRANSFERABLE_ID_LOCK
  const indie = byUrl['https://artatix.co.id/event/indie-fest-2027'];
  assert.equal(indie.provenance_status, 'HOST_REVIEW_REQUIRED');
  assert.ok(indie.review_flags.includes('HOST_REVIEW_REQUIRED'));
  assert.equal(indie.transfer_policy, 'NON_TRANSFERABLE_ID_LOCK');
  assert.equal(indie.pic_coverage_status, 'ACTIVE_JAKARTA');
  assert.equal(indie.hero_candidate, false);
  assert.equal(indie.hero_page, false);
  assert.equal(indie.resale_listing_enabled, false);

  // Below Rp 300k + BELOW_FACE_VALUE_ONLY
  const cheap = byUrl['https://www.tiket.com/event/cheap-talk-2027'];
  assert.equal(cheap.radar_status, 'SKIPPED_PRICE_TOO_LOW');
  assert.equal(cheap.transfer_policy, 'BELOW_FACE_VALUE_ONLY');
  assert.equal(cheap.hero_page, false);
  assert.equal(cheap.resale_listing_enabled, false);

  // Out of H+7..H+120 window
  const far = byUrl['https://www.loket.com/event/far-future-2027'];
  assert.equal(far.radar_status, 'SKIPPED_OUT_OF_WINDOW');
  assert.equal(far.in_window, false);

  // SSRF URL rejected
  const ssrf = byUrl['http://127.0.0.1/evil'];
  assert.equal(ssrf.radar_status, 'SKIPPED_SSRF_REJECTED');

  assert.ok(headCalls.includes('https://www.loket.com/assets/westlife-poster.jpg'));
  const uploadsAfter = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir).sort() : [];
  assert.deepEqual(uploadsAfter, uploadsBefore, 'Zero poster files may be written to disk');
});

test('Event radar degrades gracefully with DEGRADED_AWAITING_OPTIONAL_KEYS when no secrets or URLs are supplied', async () => {
  const fetchImpl = async (url) => {
    if (url.startsWith('https://tikum.app/api/events')) {
      return makeResponse({ status: 200, body: JSON.stringify({ events: [] }), headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`Should not call external collector URL: ${url}`);
  };

  const { report, markdown } = await radar.runScan({
    now: new Date('2026-12-27T02:00:00Z'),
    candidateUrls: [],
    seedUrls: [],
    apifyToken: '',
    serperApiKey: '',
    jinaApiKey: '',
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP
  });

  assert.equal(report.scanner_status, 'DEGRADED_AWAITING_OPTIONAL_KEYS');
  assert.equal(report.collectors.apify_enabled, false);
  assert.equal(report.collectors.serper_enabled, false);
  assert.equal(report.candidates.length, 0);
  assert.match(markdown, /DEGRADED_AWAITING_OPTIONAL_KEYS/);
});

test('Event radar transfer policy classification covers OFFICIAL_APP_TRANSFER and UNKNOWN_REVIEW_REQUIRED', () => {
  assert.equal(radar.classifyTransferPolicy('Tiket dapat ditransfer melalui aplikasi Loket X transfer resmi.'), 'OFFICIAL_APP_TRANSFER');
  assert.equal(radar.classifyTransferPolicy('Use Ticketmaster Transfer up to 24h before show.'), 'OFFICIAL_APP_TRANSFER');
  assert.equal(radar.classifyTransferPolicy('Resale above face value is prohibited.'), 'BELOW_FACE_VALUE_ONLY');
  assert.equal(radar.classifyTransferPolicy('Penukaran dapat diwakilkan dengan surat kuasa bermaterai.'), 'ALLOWED_WITH_POA');
  assert.equal(radar.classifyTransferPolicy('Wajib sesuai KTP / tidak dapat dipindahtangankan.'), 'NON_TRANSFERABLE_ID_LOCK');
  assert.equal(radar.classifyTransferPolicy('Doors open at 18:00 WIB.'), 'UNKNOWN_REVIEW_REQUIRED');
});

test('GitHub Actions YAML workflows have non-conflicting schedules, minimal permissions, zero CRON_SECRET, and zero secret echo', () => {
  const autoYml = fs.readFileSync(path.resolve(__dirname, '.github/workflows/tikum-automation.yml'), 'utf8');
  const biYml = fs.readFileSync(path.resolve(__dirname, '.github/workflows/tikum-bi-fx-check.yml'), 'utf8');
  const radarYml = fs.readFileSync(path.resolve(__dirname, '.github/workflows/tikum-event-radar.yml'), 'utf8');

  assert.match(autoYml, /cron:\s*'5 17 \* \* \*'/);
  assert.match(biYml, /cron:\s*'0 4 \* \* 1,4'/);
  assert.match(radarYml, /cron:\s*'0 2 \* \* 2,5'/);

  for (const [name, yml] of [['tikum-bi-fx-check.yml', biYml], ['tikum-event-radar.yml', radarYml]]) {
    assert.doesNotMatch(yml, /CRON_SECRET/, `${name} must never reference CRON_SECRET`);
    assert.doesNotMatch(yml, /archive-past-events/, `${name} must never call archive-past-events`);
    assert.doesNotMatch(yml, /3\.105\.254\.99|139\.190\.110\.49|ssh\s+/i, `${name} must never invoke SSH/VPS`);
    assert.doesNotMatch(yml, /echo\s+.*(APIFY_TOKEN|SERPER_API_KEY|JINA_API_KEY)/i, `${name} must never echo secrets`);
    assert.match(yml, /permissions:\s*\r?\n\s+contents:\s*read\s*\r?\n\s+issues:\s*write/, `${name} must enforce minimal permissions`);
    assert.match(yml, /retention-days:\s*14/, `${name} must retain artifacts for 14 days`);
    // Ensure inputs.* is never interpolated directly inside a bash `run:` block
    const runBlocks = yml.match(/run:\s*\|[\s\S]*?(?=\n\s*- name:|\n\s*permissions:|\n*$)/g) || [];
    for (const block of runBlocks) {
      assert.doesNotMatch(block, /\$\{\{\s*inputs\./i, `${name} must not interpolate inputs.* directly in run block`);
    }
  }
});

test('Event radar detects EXISTING_UPDATE_SIGNAL, handles Range GET fallback on HTTP 405, and keeps API keys out of URLs/logs', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const method = (init?.method || 'GET').toUpperCase();
    seen.push({ url, method, headers: init?.headers || {} });
    if (url.startsWith('https://api.apify.com/')) {
      return makeResponse({
        status: 200,
        body: JSON.stringify([{ caption: 'Sold out! https://www.loket.com/event/bigbang-day2-2027' }]),
        headers: { 'content-type': 'application/json' }
      });
    }
    if (url === 'https://google.serper.dev/search') {
      return makeResponse({
        status: 200,
        body: JSON.stringify({ organic: [{ link: 'https://www.loket.com/event/bigbang-day2-2027' }] }),
        headers: { 'content-type': 'application/json' }
      });
    }
    if (url === 'https://tikum.app/api/events') {
      return makeResponse({
        status: 200,
        body: JSON.stringify({
          events: [{
            id: 'ev-bigbang-2027',
            canonical_name: 'BIGBANG Jakarta 2027',
            start_date: '2027-02-14',
            city: 'Jakarta',
            source_url: 'https://www.loket.com/event/bigbang-day2-2027',
            metadata: { ticket_status: 'AVAILABLE', show_dates: ['2027-02-14'] }
          }]
        }),
        headers: { 'content-type': 'application/json' }
      });
    }
    if (url === 'https://tikum.app/api/events/archived') {
      return makeResponse({ status: 200, body: JSON.stringify({ events: [] }), headers: { 'content-type': 'application/json' } });
    }
    if (url === 'https://www.loket.com/event/bigbang-day2-2027') {
      return makeResponse({
        status: 200,
        body: `<html><head>
          <title>BIGBANG Jakarta 2027</title>
          <meta property="og:image" content="https://loket-production.s3.amazonaws.com/poster/bigbang.png">
          <script type="application/ld+json">${JSON.stringify([
            {
              '@type': 'MusicEvent',
              name: 'BIGBANG Jakarta 2027',
              startDate: '2027-02-14',
              location: { name: 'JIS', address: { addressLocality: 'Jakarta', addressCountry: 'ID' } },
              offers: { price: 1400000, priceCurrency: 'IDR', availability: 'https://schema.org/SoldOut' }
            },
            {
              '@type': 'MusicEvent',
              name: 'BIGBANG Jakarta 2027',
              startDate: '2027-02-15',
              location: { name: 'JIS', address: { addressLocality: 'Jakarta', addressCountry: 'ID' } },
              offers: { price: 1400000, priceCurrency: 'IDR', availability: 'https://schema.org/SoldOut' }
            }
          ])}</script>
        </head><body><p>SOLD OUT. Ticketmaster Transfer / Loket X transfer. Rp 1.400.000.</p></body></html>`,
        headers: { 'content-type': 'text/html' }
      });
    }
    if (url === 'https://loket-production.s3.amazonaws.com/poster/bigbang.png') {
      if (method === 'HEAD') return makeResponse({ status: 405 });
      return makeResponse({ status: 206, headers: { 'content-type': 'image/png' } });
    }
    if (url.startsWith('https://r.jina.ai/')) {
      return makeResponse({ status: 200, body: 'Title: BIGBANG\n', headers: { 'content-type': 'text/plain' } });
    }
    throw new Error(`Unexpected URL: ${method} ${url}`);
  };

  const { report, markdown } = await radar.runScan({
    now: new Date('2026-12-27T02:00:00Z'),
    apifyToken: 'secret-apify-token-xyz',
    serperApiKey: 'secret-serper-key-abc',
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP
  });

  const serialized = JSON.stringify(report) + markdown;
  assert.ok(!serialized.includes('secret-apify-token-xyz'));
  assert.ok(!serialized.includes('secret-serper-key-abc'));
  assert.equal(seen.filter(c => c.url === 'https://google.serper.dev/search').length, 5, 'Serper capped at 5 queries');
  const apifyCall = seen.find(c => c.url.startsWith('https://api.apify.com/'));
  assert.ok(!apifyCall.url.includes('secret-apify-token-xyz'), 'Apify token must use Authorization header, not query param');
  assert.equal(apifyCall.headers.authorization, 'Bearer secret-apify-token-xyz');

  const cand = report.candidates.find(c => c.source_url === 'https://www.loket.com/event/bigbang-day2-2027');
  assert.equal(cand.radar_status, 'EXISTING_UPDATE_SIGNAL');
  assert.ok(cand.update_reasons.includes('NEW_SHOW_DATE_DETECTED'));
  assert.ok(cand.update_reasons.includes('TICKET_STATUS_SIGNAL_SOLD_OUT'));
  assert.equal(cand.image_origin_type, 'PRIMARY_TICKETING');
  assert.equal(cand.transfer_policy, 'OFFICIAL_APP_TRANSFER');
  assert.equal(cand.hero_page, false);
  assert.equal(cand.resale_listing_enabled, false);
});

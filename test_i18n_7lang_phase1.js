/**
 * TIKUM — Phase 1 Multilingual Infrastructure (7 Languages) Verification Suite
 *
 * Verifies:
 *  1. 7-locale parity (id, en, th, vi, tl[fil-PH], ms, zh-Hans), placeholders, zero mojibake
 *  2. fil-PH <-> tl.js single-adapter mapping & reserved future locales (km-KH, my-MM, lo-LA)
 *  3. 18 canonical namespaces mapping all 84 dictionary sections
 *  4. Deterministic fallback to en (then id) + dev/test missing-key warning
 *  5. Regional default locale policy vs explicit user preference persistence (across login/API)
 *  6. Locale-aware formatting without currency conversion (strict integer IDR)
 *  7. Lazy per-locale JSON bundles & slim client runtime (< 35 KB)
 *  8. Atomic sync rollback on mojibake, empty values, and key drift
 *  9. EventLocalizationService canonical immutability & transfer_policy preservation
 * 10. EventSEOService 7 hreflang alternates & PRELAUNCH_LISTING_ONLY omitting offers JSON-LD
 * 11. Live Express storefront & preference endpoints
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.TIKUM_FORCE_INMEMORY = 'true';
process.env.ARGUS_REAL_SOURCE_SEED = 'false';
process.env.MARKETPLACE_MODE = 'PRELAUNCH_LISTING_ONLY';
process.env.PAYMENT_GATEWAY_FROZEN = 'true';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const i18nConfig = require('./src/i18n/config');
const i18n = require('./src/i18n');
const clientI18n = require('./public/js/i18n.js');
const { CANONICAL_LOCALES, collectLeaves, detectMojibake, sync } = require('./scripts/sync_client_i18n');
const { EventLocalizationService, buildLocalizedEventView, CANONICAL_IMMUTABLE_FIELDS } = (() => {
  const mod = require('./src/discovery/EventLocalizationService');
  return { EventLocalizationService: mod, ...mod };
})();
const { EventSEOService } = require('./src/discovery/EventSEOService');
const { buildEventOffersJsonLd } = require('./src/discovery/EventOffersJsonLd');
const { isPrelaunchListingMode, isPaymentGatewayFrozen } = require('./src/config/marketplaceMode');
const { state } = require('./src/database');
const { SessionStore } = require('./src/services/sessionStore');
const app = require('./src/server');

async function run() {
  console.log('=== TIKUM Phase 1 Multilingual (7 Languages) Test Suite ===');

  // 1. Canonical locales & parity + zero mojibake
  assert.deepStrictEqual(CANONICAL_LOCALES, ['id', 'en', 'th', 'vi', 'tl', 'ms', 'zh-Hans']);
  assert.deepStrictEqual(clientI18n.getSupportedLocales().map(l => l.code), CANONICAL_LOCALES);
  const enLeaves = collectLeaves(i18n.loadDictionary('en'));
  const enKeys = Object.keys(enLeaves);
  assert.strictEqual(enKeys.length, 2295, `Expected 2295 keys in en, got ${enKeys.length}`);

  const extractPh = s => (String(s).match(/\{\{?[^}]+\}\}?/g) || []).sort().join(',');
  for (const code of CANONICAL_LOCALES) {
    const serverDict = i18n.loadDictionary(code);
    const leaves = collectLeaves(serverDict);
    assert.strictEqual(Object.keys(leaves).length, enKeys.length, `Leaf count mismatch for ${code}`);
    assert.strictEqual(serverDict.footer.phoneAndWa, 'WhatsApp:', `${code} footer.phoneAndWa`);
    assert.strictEqual(serverDict.support.phoneLabel, 'WhatsApp:', `${code} support.phoneLabel`);
    assert.deepStrictEqual(clientI18n.translations[code], serverDict, `Client JSON parity mismatch for ${code}`);
    for (const k of enKeys) {
      assert.strictEqual(typeof leaves[k], 'string', `Non-string in ${code}:${k}`);
      assert.ok(leaves[k].trim().length > 0, `Empty value in ${code}:${k}`);
      assert.ok(!detectMojibake(leaves[k]), `Mojibake detected in ${code}:${k}: ${leaves[k]}`);
      assert.strictEqual(extractPh(leaves[k]), extractPh(enLeaves[k]), `Placeholder mismatch in ${code}:${k}`);
    }
  }
  const clientRuntimeSrc = fs.readFileSync(path.join(__dirname, 'public/js/i18n.js'), 'utf8');
  assert.ok(!detectMojibake(clientRuntimeSrc), 'Mojibake found in public/js/i18n.js runtime');
  assert.ok(Buffer.byteLength(clientRuntimeSrc, 'utf8') < 35 * 1024, 'Client i18n runtime must remain slim (<35KB)');
  console.log('✓ [1] 7-locale parity (2,295 keys each), placeholders, zero mojibake, slim runtime OK');

  // 2. fil-PH <-> tl.js single-adapter mapping & reserved future locales
  assert.strictEqual(i18n.FILIPINO_ADAPTER_MAP.publicTag, 'fil-PH');
  assert.strictEqual(i18n.FILIPINO_ADAPTER_MAP.canonicalKey, 'tl');
  assert.strictEqual(i18n.parseStrictLocale('fil-PH'), 'tl');
  assert.strictEqual(i18n.parseStrictLocale('fil'), 'tl');
  assert.strictEqual(i18n.parseStrictLocale('tl-PH'), 'tl');
  assert.strictEqual(clientI18n.normalizeLang('fil-PH'), 'tl');
  assert.strictEqual(clientI18n.normalizeLang('zh-CN'), 'zh-Hans');
  assert.strictEqual(clientI18n.normalizeLang('zh-SG'), 'zh-Hans');
  assert.strictEqual(clientI18n.normalizeLang('zh-Hans'), 'zh-Hans');
  assert.strictEqual(clientI18n.normalizeLang('vi-VN'), 'vi');
  assert.strictEqual(clientI18n.translations.fil, undefined, 'No duplicate fil dict');
  assert.strictEqual(clientI18n.translations['zh-CN'], undefined, 'No duplicate zh-CN dict');

  assert.deepStrictEqual(i18n.getFutureLocales().map(l => l.code), ['km-KH', 'my-MM', 'lo-LA']);
  for (const futureCode of ['km-KH', 'km', 'my-MM', 'my', 'lo-LA', 'lo']) {
    assert.strictEqual(i18n.parseStrictLocale(futureCode), null, `${futureCode} must not be active in Phase 1`);
    assert.strictEqual(clientI18n.normalizeLang(futureCode), null, `Client must reject ${futureCode} in Phase 1`);
  }
  console.log('✓ [2] fil-PH <-> tl.js adapter & reserved future locales (km-KH, my-MM, lo-LA) OK');

  // 3. 18 namespaces cover all 84 top-level sections
  assert.strictEqual(Object.keys(i18nConfig.NAMESPACES).length, 18);
  const topSections = Object.keys(i18n.loadDictionary('en'));
  assert.strictEqual(topSections.length, 84);
  const unmapped = topSections.filter(sec => !i18nConfig.SECTION_TO_NAMESPACE[sec]);
  assert.deepStrictEqual(unmapped, [], `Unmapped sections: ${unmapped.join(', ')}`);
  assert.strictEqual(i18n.getNamespaceForKey('pay.escrowExplainerDesc'), 'checkout');
  assert.strictEqual(i18n.getNamespaceForKey('picCoverage.heading'), 'venue');
  console.log('✓ [3] 18 canonical namespaces cover 100% of 84 dictionary sections OK');

  // 4. Deterministic fallback to en + dev/test missing-key warning
  i18n.clearMissingKeyWarnings();
  const savedWarn = console.warn;
  const warned = [];
  console.warn = (...args) => warned.push(args.join(' '));
  try {
    const missingVal = i18n.t('common.__nonexistent_test_key__', 'vi', 'FallbackLabel');
    assert.strictEqual(missingVal, 'FallbackLabel');
    // Calling twice must deduplicate warning
    i18n.t('common.__nonexistent_test_key__', 'vi', 'FallbackLabel');
    assert.strictEqual(warned.length, 1, 'Missing key warning should emit once (deduplicated)');
    assert.ok(warned[0].includes('vi') && warned[0].includes('__nonexistent_test_key__'));
  } finally {
    console.warn = savedWarn;
  }
  console.log('✓ [4] Deterministic fallback & deduplicated dev/test missing-key warning OK');

  // 5. Default locale policy & explicit override precedence
  assert.strictEqual(i18n.resolveRequestLocale({ headers: { 'cf-ipcountry': 'ID' } }), 'id');
  assert.strictEqual(i18n.resolveRequestLocale({ headers: { 'cf-ipcountry': 'SG' } }), 'en');
  assert.strictEqual(i18n.resolveRequestLocale({ headers: { 'cf-ipcountry': 'VN' } }), 'en');
  assert.strictEqual(i18n.resolveRequestLocale({ headers: { 'accept-language': 'id-ID,en;q=0.8' } }), 'id');
  assert.strictEqual(i18n.resolveRequestLocale({ headers: { 'accept-language': 'th-TH,en;q=0.9' } }), 'en');
  // Explicit user preference always beats IP geolocation
  assert.strictEqual(i18n.resolveRequestLocale({ headers: { 'cf-ipcountry': 'ID', cookie: 'tikum_locale=vi' } }), 'vi');
  assert.strictEqual(i18n.resolveRequestLocale({ headers: { 'cf-ipcountry': 'SG' }, user: { metadata: { preferred_locale: 'zh-Hans' } } }), 'zh-Hans');
  assert.strictEqual(i18n.resolveRequestLocale({ query: { lang: 'fil-PH' }, headers: { 'cf-ipcountry': 'ID', cookie: 'tikum_locale=th' } }), 'tl');
  // Reserved future locale in query falls through cleanly
  assert.strictEqual(i18n.resolveRequestLocale({ query: { lang: 'km-KH' }, headers: { 'cf-ipcountry': 'SG' } }), 'en');
  console.log('✓ [5] Default locale policy (ID->id, other->en) & manual preference override OK');

  // 6. Currency, number, date formatting (strict integer IDR, zero FX mutation)
  assert.strictEqual(i18n.formatCurrency(3000000, 'id'), 'Rp 3.000.000');
  for (const intlCode of ['en', 'th', 'vi', 'tl', 'ms', 'zh-Hans']) {
    assert.strictEqual(i18n.formatCurrency(3000000, intlCode), 'IDR 3,000,000', `${intlCode} IDR format`);
  }
  const sampleDate = new Date('2026-12-29T12:00:00Z');
  assert.ok(i18n.formatDateTime(sampleDate, 'vi', true).includes('WIB'));
  assert.ok(i18n.formatDateTime(sampleDate, 'zh-Hans', true).includes('WIB'));
  console.log('✓ [6] Locale-aware formatting & integer IDR invariant OK');

  // 7. Lazy per-locale JSON bundles exist and match source
  for (const code of CANONICAL_LOCALES) {
    const bundlePath = path.join(__dirname, 'public/js/i18n/locales', `${code}.json`);
    assert.ok(fs.existsSync(bundlePath), `Missing lazy bundle ${bundlePath}`);
    const parsed = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
    assert.deepStrictEqual(parsed, i18n.loadDictionary(code));
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'public/js/i18n/locales/manifest.json'), 'utf8'));
  assert.deepStrictEqual(manifest.locales, CANONICAL_LOCALES);
  console.log('✓ [7] Lazy per-locale JSON bundles & manifest verified OK');

  // 8. Atomic sync rollback on mojibake, empty leaf, and parity drift
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tikum-i18n7-'));
  const dictDir = path.join(tmpRoot, 'dicts');
  const outDir = path.join(tmpRoot, 'out');
  fs.mkdirSync(dictDir);
  for (const l of CANONICAL_LOCALES) {
    fs.writeFileSync(path.join(dictDir, `${l}.js`), `module.exports = { nav: { home: "Home (${l})" } };\n`, 'utf8');
  }
  const mockClientPath = path.join(tmpRoot, 'i18n.js');
  fs.writeFileSync(mockClientPath, '// <I18N_DICTIONARIES_START>\r\nconst x=1;\r\n// <I18N_DICTIONARIES_END>\r\n', 'utf8');
  const syncRes = sync({ dictionariesDir: dictDir, clientI18nPath: mockClientPath, localesOutDir: outDir });
  assert.strictEqual(syncRes.keyCount, 1);
  const savedGood = fs.readFileSync(mockClientPath, 'utf8');
  assert.ok(!savedGood.includes('\r'), 'Sync output must use LF');

  fs.writeFileSync(path.join(dictDir, 'th.js'), 'module.exports = { nav: { home: "????" } };\n', 'utf8');
  assert.throws(() => sync({ dictionariesDir: dictDir, clientI18nPath: mockClientPath, localesOutDir: outDir }), /mojibake/i);
  assert.strictEqual(fs.readFileSync(mockClientPath, 'utf8'), savedGood, 'Rollback must preserve prior bundle');

  fs.writeFileSync(path.join(dictDir, 'th.js'), 'module.exports = { nav: { home: "  " } };\n', 'utf8');
  assert.throws(() => sync({ dictionariesDir: dictDir, clientI18nPath: mockClientPath, localesOutDir: outDir }), /Empty or non-string/);
  assert.strictEqual(fs.readFileSync(mockClientPath, 'utf8'), savedGood);

  fs.writeFileSync(path.join(dictDir, 'th.js'), 'module.exports = { nav: { home: "หน้าหลัก" } };\n', 'utf8');
  fs.writeFileSync(path.join(dictDir, 'vi.js'), 'module.exports = { nav: {} };\n', 'utf8');
  assert.throws(() => sync({ dictionariesDir: dictDir, clientI18nPath: mockClientPath, localesOutDir: outDir }), /Parity Error/);
  assert.strictEqual(fs.readFileSync(mockClientPath, 'utf8'), savedGood);
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  console.log('✓ [8] Atomic sync rollback (mojibake, empty, drift) OK');

  // 9. EventLocalizationService canonical immutability & transfer_policy lock
  const sampleEvent = {
    event_id: 'ev-test-loc-1',
    slug: 'sample-artist-jakarta-2027',
    canonical_name: 'Sample Artist World Tour',
    artist_name: 'Sample Artist',
    description: 'Official concert description in canonical English.',
    start_date: '2027-03-27',
    show_dates: ['2027-03-27', '2027-03-28'],
    venue_name: 'Stadion Madya GBK',
    city: 'Jakarta',
    country: 'Indonesia',
    country_code: 'ID',
    currency: 'IDR',
    min_price: 1500000,
    max_price: 4500000,
    organizer_name: 'Official Promoter',
    official_ticket_url: 'https://official.example.test/tickets',
    official_event_url: 'https://official.example.test/event',
    transfer_policy: 'NON_TRANSFERABLE_ID_LOCK',
    provenance: { type: 'PROMOTER', official_source: 'https://official.example.test/event' },
    lifecycle_status: 'UPCOMING',
    is_verified: true,
    verification_status: 'VERIFIED',
    event_type: 'CONCERT',
    metadata: {
      translations: {
        en: { event_description: 'Official EN concert overview.', category_label: 'Concert' },
        vi: { event_description: 'Tổng quan buổi hòa nhạc chính thức.', venue_display_name: 'Sân vận động Madya GBK' }
      }
    }
  };
  const viView = buildLocalizedEventView(sampleEvent, 'vi-VN');
  const zhView = buildLocalizedEventView(sampleEvent, 'zh-Hans');
  const filView = buildLocalizedEventView(sampleEvent, 'fil-PH');
  assert.strictEqual(viView.localized.event_description, 'Tổng quan buổi hòa nhạc chính thức.');
  assert.strictEqual(zhView.fallback_applied, true);
  assert.strictEqual(zhView.fallback_source, 'en');
  assert.strictEqual(zhView.localized.event_description, 'Official EN concert overview.');
  assert.strictEqual(filView.locale, 'fil-PH');
  assert.strictEqual(filView.locale_key, 'tl');
  for (const field of CANONICAL_IMMUTABLE_FIELDS) {
    assert.deepStrictEqual(viView.canonical[field], zhView.canonical[field], `Canonical field ${field} drifted`);
    assert.deepStrictEqual(viView.canonical[field], filView.canonical[field], `Canonical field ${field} drifted`);
  }
  assert.strictEqual(viView.canonical.transfer_policy, 'NON_TRANSFERABLE_ID_LOCK');
  assert.strictEqual(viView.canonical.artist_name, 'Sample Artist');
  assert.deepStrictEqual(viView.canonical.face_value, { min: 1500000, max: 4500000, currency: 'IDR' });
  console.log('✓ [9] EventLocalizationService canonical immutability & fallback OK');

  // 10. EventSEOService 7 hreflang alternates & PRELAUNCH_LISTING_ONLY omitting offers JSON-LD
  assert.strictEqual(isPrelaunchListingMode(), true);
  assert.strictEqual(isPaymentGatewayFrozen(), true);
  assert.strictEqual(buildEventOffersJsonLd(sampleEvent, [{ id: 'l1', status: 'ACTIVE', verification_status: 'VERIFIED', is_purchasable: true, currency: 'IDR', available_quantity: 1, price: 1500000 }]), undefined, 'offers JSON-LD must be omitted in PRELAUNCH_LISTING_ONLY');
  const eventHtml = EventSEOService.renderEventPageHtml(sampleEvent, [], [], 'vi');
  for (const tag of ['id-ID', 'en', 'th-TH', 'vi-VN', 'fil-PH', 'ms-MY', 'zh-Hans', 'x-default']) {
    assert.ok(eventHtml.includes(`hreflang="${tag}"`), `Event SSR HTML missing hreflang="${tag}"`);
  }
  assert.ok(eventHtml.includes('id="tikum-drawer-lang"'), 'Event page drawer must include language selector');
  assert.ok(eventHtml.includes('Tổng quan buổi hòa nhạc chính thức.'), 'Event page should show localized description');
  console.log('✓ [10] EventSEOService 7 hreflang tags & PRELAUNCH offers omission OK');

  // 11. Live Express storefront + auth locale preference persistence
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const homeRes = await fetch(`${base}/`);
    assert.strictEqual(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    for (const tag of ['id-ID', 'en', 'th-TH', 'vi-VN', 'fil-PH', 'ms-MY', 'zh-Hans', 'x-default']) {
      assert.ok(homeHtml.includes(`hreflang="${tag}"`), `Homepage missing hreflang="${tag}"`);
    }
    assert.ok(homeHtml.includes('id="tikum-drawer-lang"'));
    assert.ok(homeHtml.includes('Bahasa Indonesia') && homeHtml.includes('Tiếng Việt') && homeHtml.includes('简体中文'));
    const storefrontJs = await (await fetch(`${base}/js/storefront.js`)).text();
    assert.ok(!storefrontJs.includes('location.assign(url)'), 'storefront.js must switch locale without full reload');
    assert.ok(!storefrontJs.includes('Cara Kerja|Masuk|Jual Tiket'), 'storefront.js must not duplicate hardcoded 5-lang pipe table');

    for (const code of ['vi', 'zh-Hans', 'tl']) {
      const jsonRes = await fetch(`${base}/js/i18n/locales/${code}.json`);
      assert.strictEqual(jsonRes.status, 200);
      const data = await jsonRes.json();
      assert.strictEqual(data.footer.phoneAndWa, 'WhatsApp:');
    }

    // Authenticated preference persistence across /session & /me & /me/profile
    const testUser = { id: 'i18n-pref-user', email: 'i18n-pref@example.test', name: 'SEA Tester', role: 'buyer', status: 'ACTIVE', email_verified: true, created_at: '2026-01-01T00:00:00Z', metadata: {} };
    state.users.push(testUser);
    const sess = await SessionStore.createSession({ userId: testUser.id, role: testUser.role });
    const cookieHeader = `session_token=${sess.session_token || sess.token}`;

    const badRes = await fetch(`${base}/api/auth/me/preferences/locale`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader, Origin: base },
      body: JSON.stringify({ locale: 'km-KH' })
    });
    assert.strictEqual(badRes.status, 400, 'Reserved future locale must be rejected by preference API');

    const okRes = await fetch(`${base}/api/auth/me/preferences/locale`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader, Origin: base },
      body: JSON.stringify({ locale: 'fil-PH' })
    });
    assert.strictEqual(okRes.status, 200);
    const okBody = await okRes.json();
    assert.strictEqual(okBody.preferred_locale, 'tl');
    assert.strictEqual(okBody.bcp47, 'fil-PH');

    const sessRes = await fetch(`${base}/api/auth/session`, { headers: { Cookie: cookieHeader } });
    assert.strictEqual((await sessRes.json()).user.preferred_locale, 'tl');

    const meRes = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookieHeader } });
    assert.strictEqual((await meRes.json()).user.preferred_locale, 'tl');

    console.log('✓ [11] Live Express storefront, lazy JSON bundles & auth preference persistence OK');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }

  console.log('\nALL 11 PHASE-1 7-LANGUAGE CHECKS PASSED!');
}

run().catch(err => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});

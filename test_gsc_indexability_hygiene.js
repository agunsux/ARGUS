'use strict';
process.env.NODE_ENV = 'test';
process.env.TIKUM_FORCE_INMEMORY = 'true';

const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('./src/server');
const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');

function parseRobots(text) {
  const groups = [];
  let current = null;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, '').trim();
    if (!line) continue;
    const m = line.match(/^([^:]+):\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase();
    const v = m[2].trim();
    if (k === 'user-agent') {
      if (!current || current.rules.length > 0) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(v.toLowerCase());
    } else if (current && (k === 'allow' || k === 'disallow') && v) {
      current.rules.push({ type: k, pattern: v });
    }
  }
  const star = groups.find(g => g.agents.includes('*') || g.agents.includes('googlebot'));
  return star ? star.rules : [];
}

function isBlockedByRobots(urlStr, rules) {
  const u = new URL(urlStr);
  const pathQ = u.pathname + u.search;
  let best = null;
  for (const r of rules) {
    const endsAnchor = r.pattern.endsWith('$');
    const body = endsAnchor ? r.pattern.slice(0, -1) : r.pattern;
    const esc = body.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    if (new RegExp('^' + esc + (endsAnchor ? '$' : '')).test(pathQ)) {
      if (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.type === 'allow')) {
        best = r;
      }
    }
  }
  return best && best.type === 'disallow' ? best.pattern : null;
}

function parseHead(html) {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
  const robots = (html.match(/<meta[^>]*name=["']robots["'][^>]*content=["']([^"']*)["'][^>]*>/i)?.[1]
    || html.match(/<meta[^>]*content=["']([^"']*)["'][^>]*name=["']robots["'][^>]*>/i)?.[1] || '').trim();
  const canonical = (html.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']*)["'][^>]*>/i)?.[1]
    || html.match(/<link[^>]*href=["']([^"']*)["'][^>]*rel=["']canonical["'][^>]*>/i)?.[1] || '').trim();
  return { title, robots, canonical };
}

function decodeHtmlAttr(str) {
  return String(str || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

async function run() {
  const survivorId = 'ev-gsc-survivor-2027';
  const survivorSlug = 'gsc-fixture-survivor-concert-jakarta-2027';
  const mergedId = 'ev-gsc-merged-2027';
  const mergedSlug = 'gsc-fixture-merged-duplicate-jakarta-2027';
  const archivedId = 'ev-gsc-archived-2026';
  const archivedSlug = 'gsc-fixture-archived-concert-jakarta-2026';
  const activeUnverifiedId = 'ev-gsc-active-unverified-2027';
  const activeUnverifiedSlug = 'gsc-fixture-active-unverified-2027';
  const rejectedId = 'ev-gsc-rejected-2026';
  const rejectedSlug = 'gsc-fixture-rejected-2026';
  const suppressedId = 'ev-can-odyssey-nye-2027';
  const suppressedSlug = 'gsc-fixture-suppressed-archived-2026';

  const fixtures = [
    {
      id: survivorId,
      event_id: survivorId,
      slug: survivorSlug,
      canonical_name: 'GSC Fixture Survivor Concert Jakarta 2027',
      name: 'GSC Fixture Survivor Concert Jakarta 2027',
      category: 'CONCERT',
      event_type: 'CONCERT',
      venue_name: 'Gelora Bung Karno',
      city: 'Jakarta',
      country: 'Indonesia',
      start_date: '2027-03-20',
      start_datetime: '2027-03-20T19:00:00+07:00',
      status: 'ON_SALE',
      lifecycle_status: 'UPCOMING',
      verification_status: 'VERIFIED',
      is_verified: true,
      public_visibility: true,
      resale_listing_enabled: false,
      min_price: 900000,
      source_url: 'https://www.loket.com/event/gsc-fixture-survivor',
      official_ticket_url: 'https://www.loket.com/event/gsc-fixture-survivor',
      evidence_hash: 'gsc-hash-survivor',
      verified_at: '2026-12-27T00:00:00Z'
    },
    {
      id: mergedId,
      event_id: mergedId,
      slug: mergedSlug,
      canonical_name: 'GSC Fixture Survivor Concert Jakarta 2027',
      name: 'GSC Fixture Survivor Concert Jakarta 2027',
      category: 'CONCERT',
      event_type: 'CONCERT',
      venue_name: 'Gelora Bung Karno',
      city: 'Jakarta',
      country: 'Indonesia',
      start_date: '2027-03-20',
      status: 'DUPLICATE_MERGED',
      lifecycle_status: 'DUPLICATE_MERGED',
      archive_status: 'ARCHIVED',
      verification_status: 'VERIFIED',
      is_verified: true,
      public_visibility: false,
      merged_into: survivorId,
      metadata: { merged_into: survivorId, status: 'DUPLICATE_MERGED' }
    },
    {
      id: archivedId,
      event_id: archivedId,
      slug: archivedSlug,
      canonical_name: 'GSC Fixture Archived Concert Jakarta 2026',
      name: 'GSC Fixture Archived Concert Jakarta 2026',
      category: 'CONCERT',
      event_type: 'CONCERT',
      venue_name: 'Gelora Bung Karno',
      city: 'Jakarta',
      country: 'Indonesia',
      start_date: '2026-11-10',
      status: 'ARCHIVED',
      lifecycle_status: 'PAST',
      archive_status: 'ARCHIVED',
      verification_status: 'PARTIALLY_VERIFIED',
      is_verified: false,
      public_visibility: false,
      resale_listing_enabled: false
    },
    {
      id: activeUnverifiedId,
      event_id: activeUnverifiedId,
      slug: activeUnverifiedSlug,
      canonical_name: 'GSC Fixture Active Unverified 2027',
      name: 'GSC Fixture Active Unverified 2027',
      category: 'CONCERT',
      event_type: 'CONCERT',
      venue_name: 'Gelora Bung Karno',
      city: 'Jakarta',
      country: 'Indonesia',
      start_date: '2027-04-10',
      status: 'ON_SALE',
      lifecycle_status: 'UPCOMING',
      verification_status: 'UNVERIFIED',
      is_verified: false,
      public_visibility: false
    },
    {
      id: rejectedId,
      event_id: rejectedId,
      slug: rejectedSlug,
      canonical_name: 'GSC Fixture Rejected Spam 2026',
      name: 'GSC Fixture Rejected Spam 2026',
      category: 'CONCERT',
      event_type: 'CONCERT',
      venue_name: 'Gelora Bung Karno',
      city: 'Jakarta',
      country: 'Indonesia',
      start_date: '2026-10-10',
      status: 'ARCHIVED',
      lifecycle_status: 'PAST',
      archive_status: 'ARCHIVED',
      verification_status: 'REJECTED',
      is_verified: false,
      public_visibility: false
    },
    {
      id: suppressedId,
      event_id: suppressedId,
      slug: suppressedSlug,
      canonical_name: 'GSC Fixture Suppressed Archived 2026',
      name: 'GSC Fixture Suppressed Archived 2026',
      category: 'CONCERT',
      event_type: 'CONCERT',
      venue_name: 'Gelora Bung Karno',
      city: 'Jakarta',
      country: 'Indonesia',
      start_date: '2026-12-01',
      status: 'ARCHIVED',
      lifecycle_status: 'PAST',
      archive_status: 'ARCHIVED',
      verification_status: 'VERIFIED',
      is_verified: true,
      public_visibility: false,
      resale_listing_enabled: false
    }
  ];

  for (const fx of fixtures) {
    canonicalRegistry.events.set(fx.id, fx);
    canonicalRegistry.slugMap.set(fx.slug, fx.id);
  }

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin = 'https://tikum.app';

  try {
    // 1. robots.txt checks
    const robotsRes = await fetch(`${base}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    const robotsTxt = await robotsRes.text();
    const rules = parseRobots(robotsTxt);
    for (const allowedAsset of ['/css/storefront.css', '/js/storefront.js', '/assets/storefront-fallback.svg', '/favicon.svg', '/payment-flow']) {
      assert.equal(isBlockedByRobots(`${origin}${allowedAsset}`, rules), null, `Path must not be blocked: ${allowedAsset}`);
    }
    for (const blockedPath of ['/api/events', '/admin', '/auth/callback', '/uploads/proof.jpg', '/pay', '/pay/123', '/pay?demo=1', '/pay.html']) {
      assert.ok(isBlockedByRobots(`${origin}${blockedPath}`, rules), `Path must be blocked: ${blockedPath}`);
    }
    assert.match(robotsTxt, /Sitemap:\s*https:\/\/tikum\.app\/sitemap\.xml/);
    console.log('[PASS] robots.txt allows public pages/assets and blocks operational paths');

    // 2. 100% /sitemap.xml URL hygiene audit
    const smRes = await fetch(`${base}/sitemap.xml`);
    assert.equal(smRes.status, 200);
    const smXml = await smRes.text();
    const locs = [...smXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
    assert.ok(locs.length >= 20, `Expected substantial sitemap, got ${locs.length}`);
    assert.equal(locs.length, new Set(locs).size, 'Sitemap must contain zero duplicate <loc> entries');
    assert.ok(!locs.some(l => l.includes('?')), 'Sitemap must contain zero query strings');
    assert.ok(!locs.some(l => /\/events\/(?:gsc-fixture-merged|gsc-fixture-archived)/.test(l)), 'Merged/archived fixtures must not enter sitemap');
    assert.ok(locs.includes(`${origin}/events/${survivorSlug}`), 'Verified active survivor must appear in sitemap');
    for (const forbidden of ['/login', '/signup', '/account', '/profile', '/create', '/deal/create', '/pay', '/offline', '/panduan-penjual', '/panduan-pembeli']) {
      assert.ok(!locs.includes(`${origin}${forbidden}`), `Non-canonical/private URL must not be in sitemap: ${forbidden}`);
    }

    const titles = new Map();
    const failures = [];
    for (const loc of locs) {
      const blocked = isBlockedByRobots(loc, rules);
      if (blocked) { failures.push(`BLOCKED(${blocked}): ${loc}`); continue; }
      const u = new URL(loc);
      const r = await fetch(`${base}${u.pathname}${u.search}`, { redirect: 'manual' });
      const xRobots = r.headers.get('x-robots-tag') || '';
      const html = await r.text();
      const head = parseHead(html);
      if (r.status !== 200) failures.push(`STATUS(${r.status}): ${loc}`);
      if (/noindex/i.test(xRobots) || /noindex/i.test(head.robots)) failures.push(`NOINDEX(${head.robots}|${xRobots}): ${loc}`);
      if (head.canonical !== loc) failures.push(`CANONICAL(${head.canonical} != ${loc})`);
      if (head.title) titles.set(head.title, [...(titles.get(head.title) || []), loc]);
      if (/shinerva/i.test(html.replace(/<script[\s\S]*?<\/script>/gi, ''))) failures.push(`SHINERVA: ${loc}`);
    }
    const dupTitles = [...titles.entries()].filter(([, arr]) => arr.length > 1);
    if (dupTitles.length) {
      failures.push(`DUP_TITLES: ${JSON.stringify(dupTitles)}`);
    }
    assert.deepEqual(failures, [], `Sitemap hygiene failures:\n${failures.join('\n')}`);
    console.log(`[PASS] 100% sitemap hygiene: ${locs.length}/${locs.length} URLs HTTP 200, allowed, indexable, self-canonical, unique <title>`);

    // 3. Crawl primary public hubs: 0 dead internal links
    const hubs = ['/', '/events', '/past-events', '/blog', '/cara-kerja', '/faq', '/surat-kuasa'];
    const discovered = new Set();
    for (const hub of hubs) {
      const r = await fetch(`${base}${hub}`, { redirect: 'manual' });
      assert.equal(r.status, 200, `Hub ${hub} must return 200`);
      const html = await r.text();
      for (const m of html.matchAll(/<a[^>]+href=["']([^"'#]+)["']/gi)) {
        const raw = decodeHtmlAttr(m[1].trim());
        if (!raw || raw.startsWith('mailto:') || raw.startsWith('tel:') || raw.startsWith('javascript:')) continue;
        let abs;
        try { abs = new URL(raw, base + hub); } catch { continue; }
        if (abs.origin !== base) continue;
        discovered.add(abs.pathname + abs.search);
      }
    }
    const deadLinks = [];
    for (const p of discovered) {
      const r = await fetch(`${base}${p}`, { redirect: 'manual' });
      if (r.status >= 400) deadLinks.push(`${r.status} ${p}`);
    }
    assert.deepEqual(deadLinks, [], `Dead internal links found: ${deadLinks.join(', ')}`);
    console.log(`[PASS] 0 dead internal links across ${discovered.size} unique internal links from 7 public hubs`);

    // 4. Archived event detail without ?include_past=true -> 200, badge, zero sales CTA, clean canonical, zero leak
    const archRes = await fetch(`${base}/events/${archivedSlug}`, { redirect: 'manual' });
    assert.equal(archRes.status, 200, 'Archived event must return 200 without ?include_past=true');
    const archHtml = await archRes.text();
    assert.ok(archHtml.includes('Acara telah selesai'), 'Must show concluded badge');
    assert.ok(!archHtml.includes('Ajukan Listing Tiket Sekarang'), 'Zero sell listing CTA');
    assert.ok(!archHtml.includes('Beli / Checkout Aman'), 'Zero checkout CTA');
    assert.ok(!archHtml.includes('id="demandForm"'), 'Zero waitlist CTA on archived event');
    assert.equal(parseHead(archHtml).canonical, `${origin}/events/${archivedSlug}`, 'Clean canonical without query string');
    assert.ok(archHtml.includes('/cara-kerja') && archHtml.includes('/surat-kuasa'), 'Contextual guide links present');
    for (const activeFeed of ['/events', '/api/events/home-feed']) {
      const body = await (await fetch(`${base}${activeFeed}`)).text();
      assert.ok(!body.includes(archivedSlug), `Archived event must not leak into ${activeFeed}`);
    }
    console.log('[PASS] Archived event renders HTTP 200 cleanly without ?include_past=true and never leaks into active catalog');

    // 5. DUPLICATE_MERGED -> 301 to survivor canonical slug
    const mergedRes = await fetch(`${base}/events/${mergedSlug}`, { redirect: 'manual' });
    assert.equal(mergedRes.status, 301, 'DUPLICATE_MERGED must return 301');
    assert.equal(mergedRes.headers.get('location'), `/events/${survivorSlug}`, '301 must point to survivor slug');
    console.log('[PASS] DUPLICATE_MERGED redirects 301 -> survivor slug');

    // 6. Legacy dead blog slug -> 301 to pillar guide
    const deadBlogRes = await fetch(`${base}/blog/panduan-lengkap-secondary-ticketing-di-indonesia`, { redirect: 'manual' });
    assert.equal(deadBlogRes.status, 301);
    assert.equal(deadBlogRes.headers.get('location'), '/blog/tiket-konser-resmi-vs-resale-apa-bedanya-dan-apa-yang-harus-dicek');
    console.log('[PASS] Dead legacy blog slug redirects 301 to active pillar guide');

    // 7. Blog article includes "Artikel Terkait" (3-4 links) + /events + /surat-kuasa
    const btsSlug = 'penipuan-tiket-konser-bts-jakarta-2026-penyebab-dan-cara-antisipasi';
    const btsRes = await fetch(`${base}/blog/${btsSlug}`);
    assert.equal(btsRes.status, 200);
    const btsHtml = await btsRes.text();
    const relatedSection = btsHtml.match(/<section class="blog-related"[\s\S]*?<\/section>/)?.[0] || '';
    const relatedLinks = [...relatedSection.matchAll(/href="(\/blog\/[^"]+)"/g)].map(m => m[1]);
    assert.ok(relatedLinks.length >= 3 && relatedLinks.length <= 4, `Expected 3-4 related article links, got ${relatedLinks.length}`);
    assert.ok(btsHtml.includes('href="/events"') && btsHtml.includes('href="/surat-kuasa"'));
    console.log(`[PASS] Blog article displays ${relatedLinks.length} related articles + /events + /surat-kuasa`);

    // 8. /uploads/* stays 404, /favicon.ico returns 204
    assert.equal((await fetch(`${base}/uploads/test.txt`)).status, 404);
    assert.equal((await fetch(`${base}/favicon.ico`)).status, 204);
    console.log('[PASS] /uploads/test.txt stays 404 and /favicon.ico returns 204');

    // 9. Exact X-Robots-Tag boundary: /payment-flow MUST remain indexable; non-SEO/auth/form paths MUST carry noindex
    const pfRes = await fetch(`${base}/payment-flow`, { redirect: 'manual' });
    assert.equal(pfRes.status, 200, '/payment-flow must return 200');
    const pfXRobots = pfRes.headers.get('x-robots-tag') || '';
    const pfHead = parseHead(await pfRes.text());
    assert.ok(!/noindex/i.test(pfXRobots), `/payment-flow must not have X-Robots-Tag noindex (got: ${pfXRobots})`);
    assert.ok(!/noindex/i.test(pfHead.robots), `/payment-flow must not have meta noindex (got: ${pfHead.robots})`);

    for (const priv of ['/login', '/signup', '/register', '/account', '/profile', '/deal/create', '/create', '/pay', '/pay/', '/pay.html', '/app', '/admin/login', '/offline']) {
      const r = await fetch(`${base}${priv}`, { redirect: 'manual' });
      const xRobots = r.headers.get('x-robots-tag') || '';
      if (['/profile', '/app'].includes(priv)) {
        assert.ok(r.status === 302 && /noindex/i.test(xRobots), `${priv} must redirect with X-Robots-Tag noindex (got ${r.status}, ${xRobots})`);
        continue;
      }
      assert.equal(r.status, 200, `${priv} must render 200 HTML for anonymous GET`);
      const head = parseHead(await r.text());
      assert.ok(/noindex/i.test(xRobots) || /noindex/i.test(head.robots), `${priv} must carry noindex`);
    }
    assert.equal((await fetch(`${base}/events/${activeUnverifiedSlug}`)).status, 404, 'Active unverified event must stay 404');
    assert.equal((await fetch(`${base}/events/${rejectedSlug}`)).status, 404, 'Rejected event must stay 404');
    const supRes = await fetch(`${base}/events/${suppressedSlug}`);
    assert.equal(supRes.status, 200, 'Suppressed archived record renders archive page');
    assert.match(parseHead(await supRes.text()).robots, /noindex/i, 'Suppressed archived record must NEVER be index, follow');
    console.log('[PASS] Exact X-Robots-Tag (/payment-flow indexable; auth/pay/forms noindex) and active-unverified/rejected/suppressed gates verified');

    console.log('\nALL_GSC_INDEXABILITY_HYGIENE_CHECKS_PASSED');
  } finally {
    for (const fx of fixtures) {
      canonicalRegistry.events.delete(fx.id);
      canonicalRegistry.slugMap.delete(fx.slug);
    }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});

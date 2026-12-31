/**
 * TIKUM Technical SEO Service
 * Manages Dynamic XML Sitemaps, robots.txt, Indexation Rules, and SEO Metadata.
 */

const { businessProfile } = require('../config/businessProfile');
const { canonicalRegistry } = require('../discovery/CanonicalEventRegistry');
const { apmiPromoterRegistry } = require('../discovery/ApmiPromoterRegistry');

class TechnicalSEOService {
  /**
   * Generates dynamic robots.txt content
   */
  static generateRobotsTxt() {
    const origin = businessProfile.canonicalDomain || 'https://tikum.app';
    return `# TIKUM Robots.txt — https://tikum.app
User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/
Disallow: /uploads/
Disallow: /pay
Disallow: /pay/*
Disallow: /*?*q=
Disallow: /*?*sort=
Disallow: /*?*status=

# Crawl Delay
Crawl-delay: 1

# Dynamic Sitemap Declaration
Sitemap: ${origin}/sitemap.xml
`;
  }

  /**
   * Determines indexation directives (robots meta & X-Robots-Tag)
   */
  static getIndexationDirectives(req, options = {}) {
    const query = req.query || {};
    const hasSearchOrFilter = Boolean(query.q || query.sort || query.filter || (query.city && !options.isCityLanding) || (query.category && !options.isCategoryLanding));
    const isThin = Boolean(options.isEmpty || options.isThin);
    const isPrivate = Boolean(options.isPrivate || req.path?.startsWith('/admin') || req.path?.startsWith('/pay') || req.path?.startsWith('/api/'));

    if (isPrivate) {
      return {
        robotsMeta: 'noindex, nofollow',
        isIndexable: false,
        reason: 'PRIVATE_SURFACE'
      };
    }

    if (hasSearchOrFilter) {
      return {
        robotsMeta: 'noindex, follow',
        isIndexable: false,
        reason: 'FILTERED_QUERY_PARAMETER'
      };
    }

    if (isThin) {
      return {
        robotsMeta: 'noindex, follow',
        isIndexable: false,
        reason: 'THIN_OR_EMPTY_ENTITY'
      };
    }

    return {
      robotsMeta: 'index, follow',
      isIndexable: true,
      reason: 'CANONICAL_INDEXABLE'
    };
  }

  /**
   * Generates Dynamic XML Sitemap
   * @param {Object} providers Optional data providers
   */
  static generateSitemapXml(providers = {}) {
    const origin = businessProfile.canonicalDomain || 'https://tikum.app';
    const nowIso = new Date().toISOString().substring(0, 10);

    const urls = [];

    // 1. Core Static Pages (only canonical, indexable HTTP 200 URLs — no forms/auth/noindex routes)
    const staticPages = [
      { loc: '/', priority: '1.0', changefreq: 'daily' },
      { loc: '/events', priority: '0.9', changefreq: 'hourly' },
      { loc: '/past-events', priority: '0.7', changefreq: 'weekly' },
      { loc: '/offers', priority: '0.8', changefreq: 'daily' },
      { loc: '/track', priority: '0.6', changefreq: 'daily' },
      { loc: '/about', priority: '0.7', changefreq: 'monthly' },
      { loc: '/fees', priority: '0.7', changefreq: 'weekly' },
      { loc: '/faq', priority: '0.7', changefreq: 'weekly' },
      { loc: '/terms', priority: '0.5', changefreq: 'monthly' },
      { loc: '/seller-terms', priority: '0.6', changefreq: 'monthly' },
      { loc: '/resale-policy', priority: '0.7', changefreq: 'monthly' },
      { loc: '/payment-flow', priority: '0.7', changefreq: 'monthly' },
      { loc: '/refund-policy', priority: '0.5', changefreq: 'monthly' },
      { loc: '/privacy', priority: '0.5', changefreq: 'monthly' },
      { loc: '/contact', priority: '0.5', changefreq: 'monthly' },
      { loc: '/surat-kuasa', priority: '0.7', changefreq: 'monthly' }
    ];

    for (const p of staticPages) {
      urls.push({
        loc: `${origin}${p.loc}`,
        lastmod: nowIso,
        changefreq: p.changefreq,
        priority: p.priority
      });
    }

    // 2. Trust Authority Pages (omit aliases whose canonical points elsewhere)
    const trustPages = [
      { loc: '/how-it-works', priority: '0.8', changefreq: 'weekly' },
      { loc: '/buyer-protection', priority: '0.8', changefreq: 'weekly' },
      { loc: '/seller-protection', priority: '0.8', changefreq: 'weekly' },
      { loc: '/ticket-verification', priority: '0.8', changefreq: 'weekly' },
      { loc: '/escrow', priority: '0.8', changefreq: 'weekly' },
      { loc: '/disputes', priority: '0.8', changefreq: 'weekly' }
    ];

    for (const tp of trustPages) {
      urls.push({
        loc: `${origin}${tp.loc}`,
        lastmod: nowIso,
        changefreq: tp.changefreq,
        priority: tp.priority
      });
    }

    // 3. Dynamic Canonical Events (Zero-contradiction: only verified, non-duplicate, non-cancelled, canonical slug URLs)
    try {
      const { isDuplicateMergedRecord, SUPPRESSED_FALLBACK_IDS } = require('../discovery/CatalogHygienePolicy');
      const { EventTemporalLifecycleEngine } = require('../discovery/EventTemporalLifecycleEngine');
      const rawEvents = typeof providers.getEvents === 'function' ? providers.getEvents() : canonicalRegistry.getAllEvents();
      const heroFallbacks = canonicalRegistry.getHeroEvents ? canonicalRegistry.getHeroEvents() : [];
      const eventMap = new Map();
      for (const ev of (rawEvents || [])) {
        if (ev && (ev.id || ev.event_id)) eventMap.set(ev.id || ev.event_id, ev);
      }
      for (const hero of heroFallbacks) {
        if (hero && hero.id && !eventMap.has(hero.id)) {
          eventMap.set(hero.id, hero);
        }
      }
      const events = Array.from(eventMap.values());
      const byCanonicalIdentity = new Map();
      for (const ev of events) {
        const id = String(ev.id || ev.event_id || '');
        const statusUpper = String(ev.status || '').toUpperCase();
        const lifecycleUpper = String(ev.lifecycle_status || '').toUpperCase();
        const isExcludedStatus = ['CANCELLED', 'CANCELED', 'DIBATALKAN', 'POSTPONED', 'REJECTED', 'DUPLICATE_MERGED'].includes(statusUpper) ||
          ['CANCELLED', 'CANCELED', 'DIBATALKAN', 'DUPLICATE_MERGED'].includes(lifecycleUpper);
        const isEligible = (ev.verification_status === 'VERIFIED' || ev.verification_status === 'PRIMARY_SOURCE_VERIFIED') &&
          ev.is_verified === true &&
          ev.public_visibility !== false &&
          !isExcludedStatus &&
          !isDuplicateMergedRecord(ev) &&
          !(id && SUPPRESSED_FALLBACK_IDS.has(id)) &&
          Boolean(ev.slug);
        if (!isEligible) continue;
        // Collapse mirror records with identical title+date+city, preferring clean non-evt_ slug.
        const normTitle = String(ev.canonical_name || ev.name || ev.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const normDate = String(ev.start_date || ev.date || '').slice(0, 10);
        const normCity = String(ev.city || ev.venue_city || '').toLowerCase().trim();
        const key = `${normTitle}|${normDate}|${normCity}`;
        const prev = byCanonicalIdentity.get(key);
        const rank = item => (String(item.slug).startsWith('evt_') ? 0 : 2) + (item.verification_status === 'PRIMARY_SOURCE_VERIFIED' ? 1 : 0);
        if (!prev || rank(ev) > rank(prev)) byCanonicalIdentity.set(key, ev);
      }
      let eligibleCount = 0;
      const seenEventSlugs = new Set();
      for (const ev of byCanonicalIdentity.values()) {
        if (seenEventSlugs.has(ev.slug)) continue;
        seenEventSlugs.add(ev.slug);
        eligibleCount++;
        const isUpcoming = EventTemporalLifecycleEngine.isEventUpcoming(ev);
        urls.push({
          loc: `${origin}/events/${ev.slug}`,
          lastmod: ev.updated_at ? ev.updated_at.substring(0, 10) : nowIso,
          changefreq: isUpcoming ? 'daily' : 'monthly',
          priority: isUpcoming ? '0.9' : '0.4'
        });
      }

      if (eligibleCount === 0) {
        // Fallback: When no verified events are currently in memory (e.g. offline build), preserve event URLs from sitemap
        try {
          const fs = require('fs');
          const path = require('path');
          const sitemapFile = path.resolve(__dirname, '../../scripts/sitemap-snapshot.xml');
          if (fs.existsSync(sitemapFile)) {
            const sitemapXml = fs.readFileSync(sitemapFile, 'utf8');
            const eventMatches = sitemapXml.match(/<loc>(https:\/\/tikum\.app\/events\/[^<?]+)<\/loc>/g);
            if (eventMatches) {
              for (const em of eventMatches) {
                const loc = em.replace(/<\/?loc>/g, '');
                urls.push({
                  loc,
                  lastmod: nowIso,
                  changefreq: 'daily',
                  priority: '0.9'
                });
              }
            }
          }
        } catch (_) {}
      }
    } catch (e) {
      // safe fallback
    }

    // 4. APMI Promoters
    try {
      urls.push({
        loc: `${origin}/promoters/apmi`,
        lastmod: nowIso,
        changefreq: 'weekly',
        priority: '0.8'
      });

      const promoters = apmiPromoterRegistry.getAllPromoters();
      for (const p of promoters) {
        if (p.slug) {
          urls.push({
            loc: `${origin}/promoters/apmi/${p.slug}`,
            lastmod: nowIso,
            changefreq: 'weekly',
            priority: '0.7'
          });
        }
      }
    } catch (e) {
      // safe fallback
    }

    // 5. Grounded Venues & Artists
    urls.push({
      loc: `${origin}/venues`,
      lastmod: nowIso,
      changefreq: 'weekly',
      priority: '0.8'
    });
    urls.push({
      loc: `${origin}/artists`,
      lastmod: nowIso,
      changefreq: 'weekly',
      priority: '0.8'
    });
    urls.push({
      loc: `${origin}/cities`,
      lastmod: nowIso,
      changefreq: 'weekly',
      priority: '0.8'
    });

    if (providers.getVenues) {
      try {
        const venues = providers.getVenues();
        for (const v of venues) {
          if (v.slug && v.event_count > 0) {
            urls.push({
              loc: `${origin}/venues/${v.slug}`,
              lastmod: nowIso,
              changefreq: 'weekly',
              priority: '0.7'
            });
          }
        }
      } catch (e) {}
    }

    // 6. Grounded Cities (Only cities with events)
    const seenCityLanding = new Set();
    if (providers.getCities) {
      try {
        const cities = providers.getCities();
        for (const c of cities) {
          if (c.slug && c.event_count > 0) {
            urls.push({
              loc: `${origin}/cities/${c.slug}`,
              lastmod: nowIso,
              changefreq: 'weekly',
              priority: '0.7'
            });
          }
        }
      } catch (e) {}
    }

    // 6b. GEO City Landing Pages (/events/kota/:slug)
    if (typeof providers.getCityLandingSlugs === 'function') {
      try {
        for (const c of (providers.getCityLandingSlugs() || [])) {
          const slug = c && typeof c === 'object' ? c.slug : c;
          if (!slug || seenCityLanding.has(slug)) continue;
          seenCityLanding.add(slug);
          urls.push({
            loc: `${origin}/events/kota/${encodeURIComponent(slug)}`,
            lastmod: nowIso,
            changefreq: 'daily',
            priority: '0.8'
          });
        }
      } catch (e) {}
    }

    // 7. Grounded Categories
    if (providers.getCategories) {
      try {
        const categories = providers.getCategories();
        for (const cat of categories) {
          if (cat.slug && cat.event_count > 0) {
            urls.push({
              loc: `${origin}/categories/${cat.slug}`,
              lastmod: nowIso,
              changefreq: 'weekly',
              priority: '0.7'
            });
          }
        }
      } catch (e) {}
    }

    // 8. Published Blog / Editorial Articles & Category Hubs
    if (providers.getPublishedArticles) {
      try {
        urls.push({
          loc: `${origin}/blog`,
          lastmod: nowIso,
          changefreq: 'daily',
          priority: '0.8'
        });

        urls.push({
          loc: `${origin}/blog/editorial-standards`,
          lastmod: nowIso,
          changefreq: 'monthly',
          priority: '0.7'
        });

        const blogCategories = [
          'ticket-safety',
          'secondary-ticketing',
          'ticket-guides',
          'tikum',
          'scam-prevention'
        ];
        for (const cat of blogCategories) {
          urls.push({
            loc: `${origin}/blog/category/${cat}`,
            lastmod: nowIso,
            changefreq: 'weekly',
            priority: '0.8'
          });
        }

        const articles = providers.getPublishedArticles();
        for (const art of articles) {
          if (art.slug && art.status === 'published') {
            const lastmod = (art.updated_at || art.published_at || nowIso).substring(0, 10);
            urls.push({
              loc: `${origin}/blog/${art.slug}`,
              lastmod,
              changefreq: 'weekly',
              priority: '0.8'
            });
          }
        }

      } catch (e) {}
    }

    // Render XML (strict deduplication, canonical origin only, zero query strings)
    const seenLocs = new Set();
    const cleanUrls = urls.filter(u => {
      if (!u || typeof u.loc !== 'string') return false;
      if (!u.loc.startsWith(origin) || u.loc.includes('?')) return false;
      if (seenLocs.has(u.loc)) return false;
      seenLocs.add(u.loc);
      return true;
    });
    const xmlEntries = cleanUrls.map(u => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${xmlEntries}
</urlset>`;
  }

  /**
   * Helper to render standardized SEO <head> HTML snippet
   */
  static renderHeadMeta({
    title,
    description,
    canonicalPath = '',
    ogType = 'website',
    image = 'https://tikum.app/icons/icon-512x512.png',
    noindex = false,
    jsonLd = null
  }) {
    const origin = businessProfile.canonicalDomain || 'https://tikum.app';
    const canonicalUrl = canonicalPath.startsWith('http') ? canonicalPath : `${origin}${canonicalPath}`;
    const robots = noindex ? 'noindex, follow' : 'index, follow';

    return `
  <title>${title}</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <meta name="description" content="${description}">
  <meta name="robots" content="${robots}">
  <link rel="canonical" href="${canonicalUrl}">

  <!-- OpenGraph / Facebook -->
  <meta property="og:type" content="${ogType}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonicalUrl}">
  <meta property="og:site_name" content="Tikum">
  <meta property="og:image" content="${image}">

  <!-- Twitter Card -->
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">
  <meta name="twitter:image" content="${image}">
  ${jsonLd ? `\n  <script type="application/ld+json">\n  ${typeof jsonLd === 'string' ? jsonLd : JSON.stringify(jsonLd, null, 2)}\n  </script>` : ''}
`;
  }
}

module.exports = {
  TechnicalSEOService
};

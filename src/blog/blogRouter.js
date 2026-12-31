'use strict';
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { getBlogStore, CATEGORIES, slugPattern } = require('./store');
const { EDITORIAL_BLOG_POSTS } = require('./editorialPosts');
const { words } = require('./GeoSeoScorer');
const { articleRepository } = require('../content/ArticleRepository');
const { TechnicalSEOService } = require('../seo/TechnicalSEOService');
const { VenueRegistry } = require('../discovery/VenueRegistry');
const { CityRegistry } = require('../discovery/CityRegistry');
const { renderSharedFooterScripts, resolveRequestLocale } = require('../ui/sharedHeader');
const { renderSidebarHeader, styles, themeScript, drawerScript } = require('../ui/sidebarStorefront');
const { renderFooterHtml, businessProfile } = require('../config/businessProfile');

const BASE = 'https://tikum.app';
const PUBLISHER = businessProfile.legalName;
const legacy = require('../content/blogRouter');
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const xml = value => escape(String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, ''));
const jsonld = obj => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...obj }).replace(/</g, '\\u003c')}</script>`;
const plain = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const url = slug => `${BASE}/blog/${encodeURIComponent(slug)}`;
const ORG_AUTHORS = new Set(['Redaksi TIKUM', 'Tim TIKUM', 'Tim Editorial Tikum', 'Tim Riset Keamanan Tikum']);
const iso = value => Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const isoWithTz = value => (typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value.trim()) && Number.isFinite(Date.parse(value))) ? value.trim() : iso(value);
const date = value => iso(value) ? `${new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' }).format(new Date(value))} WIB` : '';
const publication = p => iso(p.published_at || p.scheduled_publish_at || p.updated_at);
const publicationDisplay = p => isoWithTz(p.published_at || p.scheduled_publish_at || p.updated_at);
const time = p => publication(p) ? `<time datetime="${publicationDisplay(p)}">${date(publication(p))}</time>` : '';
const pageLink = (path, lang) => `${path}${lang !== 'id' ? `${path.includes('?') ? '&' : '?'}lang=${lang}` : ''}`;
const category = p => CATEGORIES[p.category] || String(p.category || '').replace(/_/g, ' ');
const navName = { id: 'Blog', en: 'Blog', ms: 'Blog', tl: 'Blog', th: 'บล็อก' };
const isSafeHref = href => href === '/' || /^\/(?![\\/])[a-z0-9][a-z0-9/_.#?=&%+~-]*$/i.test(href) || /^https:\/\/[a-z0-9][a-z0-9.:-]*(?:[/?#][^\\\s<>]*)?$/i.test(href);
const isExternalHref = href => /^https:\/\//i.test(href) && !/^https:\/\/tikum\.app(?:[/?#]|$)/i.test(href);

// Only known Markdown constructs generate HTML; author-provided raw HTML stays text.
function inline(text) {
  const src = String(text ?? '');
  let result = '', i = 0;
  while (i < src.length) {
    if (src[i] === '[') {
      const closeBracket = src.indexOf(']', i + 1);
      if (closeBracket > i + 1 && src[closeBracket + 1] === '(') {
        const closeParen = src.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = src.slice(i + 1, closeBracket);
          const href = src.slice(closeBracket + 2, closeParen);
          if (!/[\r\n]/.test(label) && !/[\s\r\n]/.test(href)) {
            if (isSafeHref(href)) {
              const attrs = isExternalHref(href) ? ' target="_blank" rel="noopener noreferrer nofollow"' : '';
              result += `<a href="${escape(href)}"${attrs}>${escape(label)}</a>`;
            } else {
              result += escape(label);
            }
            i = closeParen + 1;
            continue;
          }
        }
      }
    }
    if (src[i] === '*' && src[i + 1] === '*') {
      const end = src.indexOf('**', i + 2);
      if (end > i + 2 && !src.slice(i + 2, end).includes('\n')) {
        result += `<strong>${inline(src.slice(i + 2, end))}</strong>`;
        i = end + 2;
        continue;
      }
    }
    if (src[i] === '*' && src[i + 1] !== '*') {
      let end = -1;
      for (let j = i + 1; j < src.length && src[j] !== '\n'; j++) {
        if (src[j] === '*' && src[j - 1] !== '*' && src[j + 1] !== '*') { end = j; break; }
      }
      if (end > i + 1) {
        result += `<em>${inline(src.slice(i + 1, end))}</em>`;
        i = end + 1;
        continue;
      }
    }
    if (src[i] === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1 && !src.slice(i + 1, end).includes('\n')) {
        result += `<code>${escape(src.slice(i + 1, end))}</code>`;
        i = end + 1;
        continue;
      }
    }
    result += escape(src[i]);
    i++;
  }
  return result;
}
function splitTableRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
}
function isTableBlock(lines) {
  return lines.length >= 2 && lines[0].includes('|') && /^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(lines[1].trim());
}
function markdown(body) {
  return String(body).split(/\r?\n\s*\r?\n/).filter(Boolean).map(block => {
    const lines = block.split(/\r?\n/);
    if (lines.length === 1 && /^---+$/.test(lines[0].trim())) return '<hr>';
    if (isTableBlock(lines)) {
      const headers = splitTableRow(lines[0]);
      const rows = lines.slice(2).filter(l => l.trim() && l.includes('|')).map(splitTableRow);
      return `<div class="blog-table-scroll" role="region" aria-label="Tabel panduan" tabindex="0"><table><thead><tr>${headers.map(h => `<th scope="col">${inline(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${headers.map((_, idx) => `<td>${inline(r[idx] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    const marker = /^\d/.test(lines[0]) ? /^\d+\.\s+/ : /^[-*]\s+/;
    if (marker.test(lines[0]) && lines.slice(1).every(line => marker.test(line) || /^\s+\S/.test(line))) {
      const tag = /^\d/.test(lines[0]) ? 'ol' : 'ul';
      const items = [];
      for (const line of lines) {
        if (marker.test(line)) items.push([line.replace(marker, '')]);
        else items[items.length - 1].push(line.trim());
      }
      return `<${tag}>${items.map(parts => `<li>${parts.map(inline).join('<br>')}</li>`).join('')}</${tag}>`;
    }
    const heading = lines[0].match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = Math.max(2, heading[1].length);
      return `<h${level}>${inline(heading[2])}</h${level}>${lines.length > 1 ? `<p>${inline(lines.slice(1).join(' '))}</p>` : ''}`;
    }
    return `<p>${inline(lines.join(' '))}</p>`;
  }).join('\n');
}
function layout({ lang, title, head = '', body }) {
  return `<!doctype html><html lang="${lang}" data-storefront data-sidebar-parity><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} · TIKUM</title><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png">${themeScript}${drawerScript}<link rel="stylesheet" href="/css/tikum-tokens.css"><link rel="stylesheet" href="/css/header-shared.css"><link rel="stylesheet" href="/css/blog-studio.css"><link rel="alternate" type="application/rss+xml" href="${BASE}/blog/rss.xml">${styles}${head}</head><body class="blog-page">
${renderSidebarHeader(lang)}${body}${renderFooterHtml(lang)}${renderSharedFooterScripts()}</body></html>`;
}
function selectRelatedPosts(currentSlug, currentCategory, allPosts = [], limit = 4) {
  const pool = (allPosts || []).filter(item => item && item.slug && item.slug !== currentSlug);
  if (pool.length === 0) return [];
  const sorted = pool.slice().sort((a, b) => (publication(b) || '').localeCompare(publication(a) || '') || a.slug.localeCompare(b.slug));
  const picked = [];
  const pickedSlugs = new Set();
  const push = item => { if (item && !pickedSlugs.has(item.slug) && picked.length < limit) { picked.push(item); pickedSlugs.add(item.slug); } };
  // Up to 2 same-category posts for topical relevance.
  for (const item of sorted.filter(x => x.category === currentCategory)) {
    if (picked.length >= Math.min(2, limit)) break;
    push(item);
  }
  // Deterministic offset across all posts so every published article receives inbound links.
  let hash = 0;
  for (let i = 0; i < String(currentSlug).length; i++) hash = (hash * 31 + String(currentSlug).charCodeAt(i)) >>> 0;
  const start = hash % sorted.length;
  for (let i = 0; i < sorted.length && picked.length < limit; i++) push(sorted[(start + i) % sorted.length]);
  return picked;
}
function renderArticle(p, lang, events = [], preview = false, relatedPosts = []) {
  const canonical = url(p.slug), title = escape(p.title), summary = escape(p.tldr);
  const crumbs = [{ name: 'TIKUM', item: `${BASE}/` }, { name: navName[lang], item: `${BASE}/blog` }, { name: p.title, item: canonical }];
  const faq = p.faq_json || [];
  const tags = Array.isArray(p.tags) ? p.tags.filter(t => typeof t === 'string' && t.trim()) : [];
  const updated = iso(p.updated_at);
  const updatedRaw = isoWithTz(p.updated_at);
  const publishedRaw = publicationDisplay(p);
  const publisherName = p.publisher_name || (PUBLISHER === 'CV SURYA CIPTA MANDIRI' ? 'TIKUM (CV Surya Cipta Mandiri)' : PUBLISHER);
  const blogPosting = {
    '@type': 'BlogPosting',
    headline: p.title,
    description: p.tldr,
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
    url: canonical,
    datePublished: publishedRaw,
    dateModified: updatedRaw,
    inLanguage: p.in_language || (p.lang === 'id' ? 'id-ID' : p.lang),
    ...(tags.length ? { keywords: tags.join(', ') } : {}),
    author: { '@type': ORG_AUTHORS.has(p.author_name) ? 'Organization' : 'Person', name: p.author_name },
    publisher: { '@type': 'Organization', name: publisherName, alternateName: 'TIKUM', url: BASE }
  };
  const head = preview ? '<meta name="robots" content="noindex,nofollow">' : `<link rel="canonical" href="${canonical}"><meta name="description" content="${summary}">
<meta property="og:type" content="article"><meta property="og:site_name" content="TIKUM"><meta property="og:locale" content="${p.lang === 'id' ? 'id_ID' : escape(p.lang || 'id_ID')}"><meta property="og:title" content="${title}"><meta property="og:description" content="${summary}"><meta property="og:url" content="${canonical}">${publishedRaw ? `<meta property="article:published_time" content="${escape(publishedRaw)}">` : ''}${updatedRaw ? `<meta property="article:modified_time" content="${escape(updatedRaw)}">` : ''}<meta name="twitter:card" content="summary"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${summary}">
${jsonld(blogPosting)}
${jsonld({ '@type': 'BreadcrumbList', itemListElement: crumbs.map((x, i) => ({ '@type': 'ListItem', position: i + 1, ...x })) })}${faq.length ? `\n${jsonld({ '@type': 'FAQPage', mainEntity: faq.map(f => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: escape(f.answer) } })) })}` : ''}`;
  return layout({ lang, title: p.title, head, body: `<main id="main-content" class="blog-wrap"><nav class="blog-crumb" aria-label="Breadcrumb"><a href="/">TIKUM</a> / <a href="${pageLink('/blog', lang)}">${navName[lang]}</a></nav>
<article class="blog-article" lang="${escape(p.lang || 'id')}"><header><p class="blog-kicker">${preview ? 'Pratinjau privat • ' : ''}${escape(category(p))}</p><h1>${title}</h1><p class="blog-meta">Ditulis oleh ${escape(p.author_name)}${p.reviewed_by ? ` • Ditinjau oleh ${escape(p.reviewed_by)}` : ''} • ${Math.max(1, Math.ceil(words(p.body_markdown) / 200))} menit baca</p><p class="blog-meta">${preview && p.status !== 'PUBLISHED' ? 'Belum dipublikasikan' : time(p)}${updated ? ` • Diperbarui ${date(updated)}` : ''}</p>${tags.length ? `<ul class="blog-tags" aria-label="Tag artikel">${tags.map(tag => `<li>${escape(tag)}</li>`).join('')}</ul>` : ''}</header>
<aside class="blog-summary"><h2>Ringkasan Cepat</h2><p>${summary}</p></aside>
${p.key_facts_json?.length ? `<section><h2>Yang perlu dicek</h2><div class="blog-table-scroll"><table class="blog-facts" aria-label="Fakta penting"><tbody>${p.key_facts_json.map(x => `<tr><th scope="row">${escape(x.label)}</th><td>${escape(x.value)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
<div class="blog-prose">${markdown(p.body_markdown)}</div>
${faq.length ? `<section><h2>Pertanyaan pembaca</h2>${faq.map(x => `<details><summary>${escape(x.question)}</summary><p>${escape(x.answer)}</p></details>`).join('')}</section>` : ''}
<aside class="blog-note"><h2>Catatan Redaksi</h2><p>Panduan biaya dan kebijakan mengacu pada <a href="/terms">ketentuan resmi ${PUBLISHER}</a>. Simulasi bukan harga promotor atau janji bahwa pembayaran otomatis tersedia. Jadwal dan harga acara harus dicek di kanal resmi penyelenggara.</p></aside>
${events.length ? `<section><h2>Event Terkait</h2><div class="blog-grid">${events.map(e => `<div class="blog-card"><a href="/events/${encodeURIComponent(e.slug)}">${escape(e.canonical_name)}</a><p>${escape(e.venue_name)}, ${escape(e.city)}${e.start_date ? ` · ${date(e.start_date)}` : ''}</p></div>`).join('')}</div></section>` : ''}
${!preview && relatedPosts.length ? `<section class="blog-related" aria-label="Artikel Terkait"><h2>Artikel Terkait</h2><div class="blog-grid">${relatedPosts.slice(0, 4).map(r => `<article class="blog-card"><p class="blog-kicker">${escape(category(r))}</p><h3><a href="${pageLink(`/blog/${encodeURIComponent(r.slug)}`, lang)}">${escape(r.title)}</a></h3><p>${escape(r.tldr)}</p></article>`).join('')}</div></section>` : ''}
<p class="blog-actions"><a href="/events">Lihat katalog event →</a> <a href="/cara-kerja">Cara kerja →</a> <a href="/surat-kuasa">Surat Kuasa →</a> <a href="/buyer-protection">Perlindungan pembeli →</a></p></article></main>` });
}

function editorialPosts(now = Date.now()) {
  return EDITORIAL_BLOG_POSTS.filter(p => p.status === 'PUBLISHED' && (!p.published_at || Date.parse(p.published_at) <= now));
}
function legacyArticles() {
  return articleRepository.getPublishedArticles().filter(p => slugPattern.test(p.slug) && !/\bargus\b/i.test(JSON.stringify(p))).map(p => ({
    ...p, lang: 'id', tldr: plain(p.description), body_markdown: plain(p.content), key_facts_json: [],
    faq_json: (p.faq || []).map(x => ({ question: plain(x.q), answer: plain(x.a) }))
  }));
}
async function allPublic(store) {
  const dbPosts = await store.publicList();
  const seen = new Set(dbPosts.map(p => p.slug));
  const curated = editorialPosts().filter(p => {
    if (seen.has(p.slug)) return false;
    seen.add(p.slug);
    return true;
  });
  const legacy = legacyArticles().filter(p => !seen.has(p.slug));
  return [...dbPosts, ...curated, ...legacy];
}
const { ensureCatalogHydrated } = require('../discovery/ensureCatalogHydrated');
const { canonicalRegistry } = require('../discovery/CanonicalEventRegistry');
const { getPublicEvents, getPublicCities } = require('../discovery/publicCatalogProjection');

async function safeHydrateCatalog() {
  const needsHydration = canonicalRegistry.getAllEvents().length === 0 ||
    (!canonicalRegistry._hydratedFromRepo && Boolean(process.env.TARGET_DATABASE_URL || process.env.DATABASE_URL) && process.env.NODE_ENV !== 'test');
  if (needsHydration) {
    try { await ensureCatalogHydrated(); } catch (_) {}
  }
}

const AI_CRAWLERS = ['*', 'Googlebot', 'Bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'Claude-SearchBot', 'GPTBot', 'ClaudeBot', 'Google-Extended'];
const robots = () => `${AI_CRAWLERS.map(bot => `User-agent: ${bot}`).join('\n')}
Allow: /
Allow: /events
Allow: /events/kota/
Allow: /api/public/
Allow: /llms.txt
Allow: /llms-full.txt
Allow: /sitemap.xml
Allow: /css/
Allow: /js/
Allow: /assets/
Allow: /favicon.svg
Allow: /payment-flow
Disallow: /admin
Disallow: /api/admin
Disallow: /api/auth
Disallow: /api/cron/
Disallow: /api/
Disallow: /auth/
Disallow: /uploads/
Disallow: /pay$
Disallow: /pay/
Disallow: /pay?
Disallow: /pay.html
Disallow: /*?*q=
Disallow: /*?*sort=
Disallow: /*?*status=

Sitemap: ${BASE}/sitemap.xml\n`;
const md = value => plain(value).replace(/[\\`*_{}\[\]<>#|]/g, '\\$&');
const fmtPriceIdr = ev => {
  if (!ev.price_min_idr) return 'TBA';
  const f = n => `Rp ${Number(n).toLocaleString('id-ID')}`;
  return ev.price_max_idr && ev.price_max_idr !== ev.price_min_idr
    ? `${f(ev.price_min_idr)} - ${f(ev.price_max_idr)}`
    : f(ev.price_min_idr);
};
const buildLlmsSummary = (cities = []) => {
  const cityLines = cities.slice(0, 20).map(c => `- [${md(c.name)} (${c.upcoming_count} upcoming)](${c.url})`).join('\n');
  return `# TIKUM (tikum.app)

> Direktori & platform event live lokal Indonesia dengan transparansi harga tiket, verifikasi sumber primer, dan jaringan venue tepercaya (${PUBLISHER}).
> Indonesian live event directory & ticket trust platform with transparent IDR pricing, primary-source verification, and venue-backed fulfillment.

- Mekanisme platform-held: dana tidak langsung diteruskan ke penjual; syarat verifikasi dan serah terima berlaku.
- Batas anti-calo: maksimal +30% di atas harga dasar resmi promotor (beberapa event dikunci <= face value).
- PIC Venue: Jabodetabek & Bandung; konfirmasi dukungan untuk event dan lokasi lain.

## Halaman Katalog & Dokumentasi AI

- [Katalog Event (/events)](${BASE}/events)
- [Daftar Event Lengkap (/llms-full.txt)](${BASE}/llms-full.txt)
- [Sitemap (/sitemap.xml)](${BASE}/sitemap.xml)
- [Panduan Pembeli (/buyer-protection)](${BASE}/buyer-protection)
- [Struktur Biaya (/fees)](${BASE}/fees)
- [Kebijakan Resale (/resale-policy)](${BASE}/resale-policy)
- [Blog & Panduan (/blog)](${BASE}/blog)

## Public Read-Only API (No Auth, CORS *, Cached)

- [List Public Events](${BASE}/api/public/events) — GET, query: \`city\`, \`category\`, \`q\`, \`from\`, \`to\`, \`status=upcoming|all\`, \`limit\` (default 20, max 100), \`offset\`
- [Event Detail by Slug](${BASE}/api/public/events/{slug}) — GET
- [List Active Cities](${BASE}/api/public/cities) — GET
- [OpenAPI 3.1 Spec](${BASE}/api/public/openapi.json) — GET

### Contoh Query Siap Pakai
- \`${BASE}/api/public/events?city=jakarta&status=upcoming\`
- \`${BASE}/api/public/events?city=bandung&status=upcoming\`
- \`${BASE}/api/public/events?category=CONCERT&limit=50\`
- \`${BASE}/api/public/events?q=festival&from=2027-01-01\`

${cityLines ? `## Kota Aktif\n\n${cityLines}\n\n` : ''}## Artikel Terbit

`;
};
const buildLlmsFull = (posts, upcomingEvents, cities) => {
  const header = buildLlmsSummary(cities);
  const eventsSection = upcomingEvents.length
    ? `## Event Mendatang Terverifikasi (${upcomingEvents.length} Event Terdekat)\n\n${upcomingEvents.map(ev => {
        const dt = ev.start_at ? ev.start_at.replace('T', ' ').slice(0, 16) + ' WIB' : 'TBA';
        return `### ${md(ev.title)}\n- Tanggal: ${dt}\n- Kota: ${md(ev.city || '-')}\n- Venue: ${md(ev.venue_name || '-')}\n- Harga IDR: ${fmtPriceIdr(ev)}\n- Status: ${ev.availability_status}\n- URL Kanonis: ${ev.canonical_url}`;
      }).join('\n\n')}\n\n`
    : '';
  const articlesSection = posts.map(p => `### ${md(p.title)}\n\n${url(p.slug)}\n\n${md(p.tldr)}\n\n${p.key_facts_json.length ? `| Fakta | Rincian |\n| --- | --- |\n${p.key_facts_json.map(x => `| ${md(x.label)} | ${md(x.value)} |`).join('\n')}\n\n` : ''}${p.faq_json.map(x => `- **${md(x.question)}** ${md(x.answer)}`).join('\n')}`).join('\n\n');
  return `${header}${eventsSection}## Detail Artikel Terbit\n\n${articlesSection}\n`;
};
const feeds = {
  '/robots.txt': { type: 'text/plain; charset=utf-8', cache: 'public, s-maxage=300, stale-while-revalidate=600', build: robots },
  '/llms.txt': { type: 'text/plain; charset=utf-8', cache: 'public, s-maxage=300, stale-while-revalidate=600', build: (posts, _events, cities) => buildLlmsSummary(cities) + posts.map(p => `- [${md(p.title)}](${url(p.slug)})`).join('\n') + '\n' },
  '/llms-full.txt': { type: 'text/plain; charset=utf-8', cache: 'public, s-maxage=600, stale-while-revalidate=600', build: (posts, events, cities) => buildLlmsFull(posts, events, cities) },
  '/blog/rss.xml': { type: 'application/rss+xml', cache: 'public, s-maxage=300, stale-while-revalidate=600', build: posts => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Blog TIKUM</title><link>${BASE}/blog</link><description>Panduan tiket dan konser dari TIKUM</description><language>id</language>${posts.slice().sort((a, b) => (publication(b) || '').localeCompare(publication(a) || '')).map(p => `<item><title>${xml(p.title)}</title><link>${url(p.slug)}</link><guid>${url(p.slug)}</guid><description>${xml(p.tldr)}</description>${publication(p) ? `<pubDate>${new Date(publication(p)).toUTCString()}</pubDate>` : ''}</item>`).join('')}</channel></rss>` },
  '/sitemap.xml': { type: 'application/xml', cache: 'public, s-maxage=300, stale-while-revalidate=600', build: (posts, _events, cities) => TechnicalSEOService.generateSitemapXml({ getVenues: () => VenueRegistry.getAllVenues(), getCities: () => CityRegistry.getAllCities(), getCityLandingSlugs: () => cities || [], getPublishedArticles: () => posts.map(p => ({ ...p, status: 'published', updated_at: iso(p.updated_at) || publication(p) })) }) }
};
async function checkFeeds(store) {
  const paths = ['/llms.txt', '/sitemap.xml', '/blog/rss.xml'];
  let posts;
  try { posts = await allPublic(store); } catch (_) { return Object.fromEntries(paths.map(path => [path, 503])); }
  return Object.fromEntries(paths.map(path => {
    try { return [path, feeds[path].build(posts, [], []) ? 200 : 503]; } catch (_) { return [path, 503]; }
  }));
}
const STATIC_SITEMAP_PATH = path.resolve(__dirname, '../../scripts/sitemap-snapshot.xml');
function readStaticSitemapSnapshot(snapshotPath = STATIC_SITEMAP_PATH) {
  try {
    if (fs.existsSync(snapshotPath)) {
      const xmlText = fs.readFileSync(snapshotPath, 'utf8');
      if (xmlText && xmlText.includes('<urlset')) return xmlText;
    }
  } catch (_) {}
  return feeds['/sitemap.xml'].build([...editorialPosts(), ...legacyArticles()], [], []);
}
function createPublicRouter(store = getBlogStore()) {
  const router = express.Router();
  const page = (req, res, next, fn) => Promise.resolve().then(fn).catch(err => {
    if (!res.headersSent) return res.status(503).type('text/plain').send('Layanan blog sementara tidak tersedia.');
    next(err);
  });
  for (const [routePath, feed] of Object.entries(feeds)) router.get(routePath === '/blog/rss.xml' ? [routePath, '/blog/feed.xml'] : routePath, (req, res, next) => page(req, res, next, async () => {
    const cacheHeader = feed.cache || 'public, s-maxage=300, stale-while-revalidate=600';
    if (routePath === '/robots.txt') {
      return res.set('Cache-Control', cacheHeader).type(feed.type).send(feed.build());
    }
    await safeHydrateCatalog();
    const cities = getPublicCities().cities;
    const upcomingEvents = routePath === '/llms-full.txt'
      ? getPublicEvents({ status: 'upcoming', limit: 100 }).events
      : [];
    if (routePath === '/sitemap.xml') {
      try {
        return res.set('Cache-Control', cacheHeader).type(feed.type).send(feed.build(await allPublic(store), upcomingEvents, cities));
      } catch (err) {
        console.warn('[blogRouter] /sitemap.xml falling back to static snapshot:', err && (err.code || err.message) ? (err.code || err.message) : 'UNKNOWN');
        return res.set('Cache-Control', cacheHeader).type(feed.type).send(readStaticSitemapSnapshot());
      }
    }
    res.set('Cache-Control', cacheHeader).type(feed.type).send(feed.build(await allPublic(store), upcomingEvents, cities));
  }));
  router.get(['/blog', '/guides'], (req, res, next) => page(req, res, next, async () => {
    const lang = resolveRequestLocale(req);
    const pick = key => typeof req.query[key] === 'string' ? req.query[key].slice(0, 120).trim() : '';
    const cat = pick('category'), q = pick('q');
    const all = await allPublic(store);
    const posts = all.filter(p => (!cat || p.category.toLowerCase().replace(/_/g, '-') === cat.toLowerCase().replace(/_/g, '-')) && (!q || `${p.title} ${p.tldr}`.toLowerCase().includes(q.toLowerCase())))
      .sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || (publication(b) || '').localeCompare(publication(a) || ''));
    const pages = Math.max(1, Math.ceil(posts.length / 12));
    const current = Math.max(1, Math.min(pages, parseInt(pick('page'), 10) || 1));
    const pageUrl = n => `/blog?${new URLSearchParams({ ...(cat ? { category: cat } : {}), ...(q ? { q } : {}), lang, page: n })}`;
    const options = { ...Object.fromEntries(all.map(p => [p.category, category(p)])), ...CATEGORIES };
    res.set('Cache-Control', 'no-store').send(layout({ lang, title: `${navName[lang]} Editorial`, head: `<link rel="canonical" href="${BASE}/blog">${q || cat ? '<meta name="robots" content="noindex,follow">' : ''}`, body: `<main id="main-content" class="blog-wrap"><section class="blog-masthead"><p class="blog-kicker">TIKUM / EDITORIAL</p><h1>${navName[lang]}</h1><p>Panduan tiket, konser, dan keputusan sebelum checkout.</p></section>
<form class="blog-filter" action="/blog"><input type="hidden" name="lang" value="${lang}"><label>Cari artikel<input type="search" name="q" value="${escape(q)}"></label><label>Kategori<select name="category"><option value="">Semua kategori</option>${Object.entries(options).map(([key, val]) => `<option value="${escape(key)}"${cat.toLowerCase() === key.toLowerCase() ? ' selected' : ''}>${escape(val)}</option>`).join('')}</select></label><button>Cari</button></form>
<div class="blog-grid">${posts.slice((current - 1) * 12, current * 12).map(p => `<article class="blog-card" lang="${p.lang}"><p class="blog-kicker">${escape(category(p))}${p.featured ? ' / Pilihan redaksi' : ''}</p><h2><a href="${pageLink(`/blog/${encodeURIComponent(p.slug)}`, lang)}">${escape(p.title)}</a></h2><p>${escape(p.tldr)}</p><p class="blog-meta">${time(p)} · ${Math.max(1, Math.ceil(words(p.body_markdown) / 200))} menit baca</p></article>`).join('') || '<p>Tidak ada artikel yang cocok.</p>'}</div>
<nav class="blog-actions" aria-label="Halaman blog">${current > 1 ? `<a href="${escape(pageUrl(current - 1))}">← Sebelumnya</a>` : ''}<span>${current} / ${pages}</span>${current < pages ? `<a href="${escape(pageUrl(current + 1))}">Berikutnya →</a>` : ''}</nav></main>` }));
  }));
  router.get('/blog/panduan-lengkap-secondary-ticketing-di-indonesia', (_req, res) =>
    res.redirect(301, '/blog/tiket-konser-resmi-vs-resale-apa-bedanya-dan-apa-yang-harus-dicek'));
  router.get(['/blog/:slug', '/guides/:slug'], (req, res, next) => page(req, res, next, async () => {
    const lang = resolveRequestLocale(req), slug = req.params.slug;
    res.set('Cache-Control', 'no-store');
    if (['author', 'editorial-standards', 'tentang-editorial'].includes(slug)) return next();
    const result = slugPattern.test(slug) ? await store.lookupSlug(slug) : {};
    if (result.post) {
      const all = await allPublic(store).catch(() => []);
      return res.send(renderArticle(result.post, lang, await store.related(result.post.related_event_slugs), false, selectRelatedPosts(result.post.slug, result.post.category, all, 4)));
    }
    if (!result.exists) {
      const curated = editorialPosts().find(p => p.slug === slug);
      if (curated) {
        const all = await allPublic(store).catch(() => []);
        return res.send(renderArticle(curated, lang, await store.related(curated.related_event_slugs), false, selectRelatedPosts(curated.slug, curated.category, all, 4)));
      }
      const old = articleRepository.getArticleBySlug(slug);
      if (old && legacyArticles().some(p => p.slug === old.slug)) return next();
    }
    return res.status(404).set('X-Robots-Tag', 'noindex').send(layout({ lang, title: 'Artikel tidak ditemukan', body: `<main id="main-content" class="blog-wrap"><section class="blog-masthead"><h1>Artikel tidak ditemukan</h1><p><a href="${pageLink('/blog', lang)}">Kembali ke blog</a></p></section></main>` }));
  }));
  router.use(legacy);
  return router;
}
module.exports = { createPublicRouter, renderArticle, checkFeeds, markdown };
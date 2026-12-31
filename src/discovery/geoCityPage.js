'use strict';

/**
 * GEO-First SSR City Landing Page Renderer (/events/kota/:city)
 * Emits clean HTML schedule table, direct answer intro paragraph,
 * canonical/OpenGraph meta tags, and ItemList + BreadcrumbList JSON-LD.
 */

const { renderFooterHtml } = require('../config/businessProfile');
const { HEADER_VARIANTS, renderSharedHeadAssets, renderSharedFooterScripts, renderSharedHeader } = require('../ui/sharedHeader');
const { CANONICAL_ORIGIN, slugifyCity } = require('./publicCatalogProjection');

const esc = s => String(s || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const safeJsonLd = obj => JSON.stringify(obj).replace(/<\//g, '<\\/');

function formatDateWib(isoStr) {
  if (!isoStr) return 'TBA';
  const d = isoStr.slice(0, 10);
  const parts = d.split('-');
  if (parts.length !== 3) return d;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const mo = months[Number(parts[1]) - 1] || parts[1];
  const hasTime = isoStr.length >= 16 && !isoStr.includes('T00:00:00');
  return `${Number(parts[2])} ${mo} ${parts[0]}${hasTime ? ` · ${isoStr.slice(11, 16)} WIB` : ''}`;
}

function formatPriceRange(minIdr, maxIdr) {
  if (!minIdr) return 'Lihat halaman event';
  const fmt = n => `Rp ${Number(n).toLocaleString('id-ID')}`;
  if (!maxIdr || maxIdr === minIdr) return fmt(minIdr);
  return `${fmt(minIdr)} – ${fmt(maxIdr)}`;
}

function buildItemListJsonLd(events, listName, listUrl) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: listName,
    url: listUrl,
    numberOfItems: events.length,
    itemListElement: events.slice(0, 50).map((ev, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      url: ev.canonical_url,
      name: ev.title
    }))
  };
}

function buildBreadcrumbJsonLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: item.url
    }))
  };
}

function renderCityLandingPage({ cityEntry, events, allCities, locale = 'id' }) {
  const cityName = cityEntry.name;
  const citySlug = cityEntry.slug;
  const canonicalUrl = `${CANONICAL_ORIGIN}/events/kota/${encodeURIComponent(citySlug)}`;
  const title = `Daftar Event & Konser Aktif di ${cityName} | TIKUM`;
  const description = `Daftar event aktif di ${cityName} dengan harga tiket transparan di TIKUM. ${cityEntry.upcoming_count} jadwal mendatang terverifikasi lengkap dengan tanggal WIB, venue, dan rentang harga IDR.`;

  const itemListLd = buildItemListJsonLd(events, `Event Aktif di ${cityName} — TIKUM`, canonicalUrl);
  const breadcrumbLd = buildBreadcrumbJsonLd([
    { name: 'Beranda', url: `${CANONICAL_ORIGIN}/` },
    { name: 'Katalog Event', url: `${CANONICAL_ORIGIN}/events` },
    { name: cityName, url: canonicalUrl }
  ]);

  const rowsHtml = events.map(ev => `
    <tr>
      <td style="padding:12px 14px; border-bottom:1px solid rgba(203,213,225,0.14);">
        <a href="/events/${esc(encodeURIComponent(ev.slug))}" style="color:#F8FAFC; font-weight:700; text-decoration:none;">${esc(ev.title)}</a>
        <div style="font-size:12px; color:#94A3B8; margin-top:2px;">${esc(ev.category)}</div>
      </td>
      <td style="padding:12px 14px; border-bottom:1px solid rgba(203,213,225,0.14); color:#E2E8F0; white-space:nowrap;">${esc(formatDateWib(ev.start_at))}</td>
      <td style="padding:12px 14px; border-bottom:1px solid rgba(203,213,225,0.14); color:#CBD5E1;">${esc(ev.venue_name || '-')}</td>
      <td style="padding:12px 14px; border-bottom:1px solid rgba(203,213,225,0.14); color:#38BDF8; font-weight:600; white-space:nowrap;">${esc(formatPriceRange(ev.price_min_idr, ev.price_max_idr))}</td>
      <td style="padding:12px 14px; border-bottom:1px solid rgba(203,213,225,0.14); text-transform:capitalize; color:${ev.availability_status === 'available' ? '#34D399' : '#FBBF24'}; font-weight:600;">${esc(ev.availability_status)}</td>
    </tr>`).join('');

  const otherCitiesHtml = (allCities || [])
    .filter(c => c.slug !== citySlug && c.upcoming_count > 0)
    .slice(0, 12)
    .map(c => `<a href="/events/kota/${esc(encodeURIComponent(c.slug))}" style="display:inline-flex; align-items:center; gap:6px; padding:7px 12px; border-radius:999px; background:#1E293B; border:1px solid rgba(203,213,225,0.18); color:#E2E8F0; font-size:13px; text-decoration:none;">${esc(c.name)} <span style="color:#94A3B8;">(${c.upcoming_count})</span></a>`)
    .join('\n');

  const headerHtml = renderSharedHeader({
    variant: HEADER_VARIANTS.PUBLIC,
    activeNav: 'events',
    locale,
    links: [
      { href: '/events', icon: 'fa-calendar-days', key: 'nav.events', label: 'Katalog Event', active: true },
      { href: '/cities', icon: 'fa-city', key: 'events.cityLabel', label: 'Kota' },
      { href: '/venues', icon: 'fa-building', key: 'common.venue', label: 'Venue' },
      { href: '/blog', icon: 'fa-newspaper', key: 'nav.blog', label: 'Panduan' },
      { href: '/deal/create', icon: 'fa-plus-circle', key: 'nav.sellTicket', label: 'Jual Tiket', cta: true }
    ]
  });

  return `<!DOCTYPE html>
<html lang="id" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${esc(canonicalUrl)}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${esc(canonicalUrl)}">
  <meta property="og:site_name" content="TIKUM">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <script type="application/ld+json">${safeJsonLd(itemListLd)}</script>
  <script type="application/ld+json">${safeJsonLd(breadcrumbLd)}</script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  ${renderSharedHeadAssets(locale)}
  <link rel="stylesheet" href="/css/style.css">
</head>
<body style="background:#0F172A; color:#F8FAFC;">
  ${headerHtml}
  <main id="main-content" class="container" style="max-width:1120px; margin:0 auto; padding:32px 16px 64px;">
    <nav aria-label="Breadcrumb" style="font-size:13px; color:#94A3B8; margin-bottom:16px;">
      <a href="/" style="color:#94A3B8; text-decoration:none;">Beranda</a> &rsaquo;
      <a href="/events" style="color:#94A3B8; text-decoration:none;">Katalog Event</a> &rsaquo;
      <span style="color:#F8FAFC;">${esc(cityName)}</span>
    </nav>
    <header style="margin-bottom:24px;">
      <h1 style="font-size:clamp(26px,4vw,38px); font-weight:800; margin:0 0 10px;">Event &amp; Konser di ${esc(cityName)}</h1>
      <p style="font-size:16px; line-height:1.6; color:#CBD5E1; max-width:820px; margin:0;">
        Daftar event aktif di <strong>${esc(cityName)}</strong> dengan harga tiket transparan di TIKUM. Saat ini terdapat <strong>${cityEntry.upcoming_count} event mendatang</strong> (${cityEntry.total_count} total event terverifikasi) lengkap dengan jadwal WIB, venue resmi, dan rentang harga dalam Rupiah (IDR).
      </p>
      <p style="font-size:13px; color:#94A3B8; margin:10px 0 0;">
        Data terstruktur baca-saja tersedia di <a href="/api/public/events?city=${esc(encodeURIComponent(citySlug))}" style="color:#38BDF8;">/api/public/events?city=${esc(citySlug)}</a> · <a href="/llms.txt" style="color:#38BDF8;">/llms.txt</a>
      </p>
    </header>

    <section aria-label="Tabel jadwal event ${esc(cityName)}" style="overflow-x:auto; background:#131D31; border:1px solid rgba(203,213,225,0.18); border-radius:12px;">
      <table style="width:100%; border-collapse:collapse; text-align:left; font-size:14px;">
        <thead>
          <tr style="background:#1E293B; color:#CBD5E1;">
            <th style="padding:12px 14px;">Nama Event</th>
            <th style="padding:12px 14px;">Tanggal (WIB)</th>
            <th style="padding:12px 14px;">Venue</th>
            <th style="padding:12px 14px;">Rentang Harga IDR</th>
            <th style="padding:12px 14px;">Status</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml || '<tr><td colspan="5" style="padding:20px; color:#94A3B8;">Belum ada jadwal mendatang di kota ini.</td></tr>'}
        </tbody>
      </table>
    </section>

    <section style="margin-top:32px;">
      <h2 style="font-size:18px; font-weight:700; margin:0 0 12px;">Jelajahi Kota Lain</h2>
      <div style="display:flex; flex-wrap:wrap; gap:8px;">
        <a href="/events" style="display:inline-flex; align-items:center; gap:6px; padding:7px 12px; border-radius:999px; background:#E36F45; color:#FFFFFF; font-size:13px; font-weight:700; text-decoration:none;">Semua Event</a>
        ${otherCitiesHtml}
      </div>
    </section>
  </main>
  ${renderFooterHtml(locale)}
  ${renderSharedFooterScripts()}
</body>
</html>`;
}

module.exports = {
  buildItemListJsonLd,
  buildBreadcrumbJsonLd,
  renderCityLandingPage,
  formatDateWib,
  formatPriceRange,
  slugifyCity
};

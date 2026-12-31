/**
 * ARGUS Event SEO Service
 * 
 * Generates:
 * - Schema.org JSON-LD Structured Data (Event, MusicEvent, SportsEvent)
 * - Meta Title, Descriptions, Canonical Tags, OpenGraph & Twitter Cards
 * - Fast Server-Rendered HTML for Google Search / Discover / AI Search Engines
 * - Internal Linking Graph
 */

const { renderFooterHtml } = require('../config/businessProfile');
const { t, normalizeLocale, getLocaleMeta, PHASE1_LOCALES } = require('../i18n');
const { renderLocaleSelect, quickLanguages } = require('../ui/sidebarStorefront');
const { buildLocalizedEventView } = require('./EventLocalizationService');
const { isRegularPicArea } = require('../../public/js/pic-coverage');
const { HEADER_VARIANTS, renderSharedHeadAssets, renderSharedFooterScripts, renderSharedHeader } = require('../ui/sharedHeader');
const { EventTemporalLifecycleEngine } = require('./EventTemporalLifecycleEngine');
const { CanonicalFeeEngine } = require('../pricing/CanonicalFeeEngine');
const { calculateDualTierFees, calculateHybridFeeV3, FEE_POLICY_V3 } = require('../pricing/DualTierFeePolicy');
const { classifyEventTransferTier, TRANSFER_TIERS } = require('./EventTransferTierPolicy');
const { PRICING_CONFIG } = require('../config/pricingConfig');
const { PartnerService } = require('../services/partner/PartnerService');
const { isPrelaunchListingMode, isPaymentGatewayFrozen, PRELAUNCH_NOTICE_TEXT } = require('../config/marketplaceMode');
const { buildEventOffersJsonLd, canShowOffers, officialReferencePrice, listingCurrency, isPurchasableListing, positivePrice } = require('./EventOffersJsonLd');

const countryCodes = { Indonesia: 'ID', Singapore: 'SG', Malaysia: 'MY', Thailand: 'TH', Philippines: 'PH', Vietnam: 'VN' };
const formatPrice = (price, locale) => price.toLocaleString(locale === 'en' ? 'en-US' : 'id-ID', { maximumFractionDigits: 20 });

class EventSEOService {
  /**
   * Builds Schema.org JSON-LD structured data for an event.
   */
  static buildStructuredData(event, activeListings = []) {
    let schemaType = 'Event';
    const evType = (event.event_type || event.category || '').toUpperCase();

    if (evType.includes('SPORT') || evType.includes('FOOTBALL') || evType.includes('BASKETBALL') || evType.includes('BADMINTON') || evType.includes('RUNNING')) {
      schemaType = 'SportsEvent';
    } else if (evType.includes('CONCERT') || evType.includes('MUSIC') || evType.includes('FESTIVAL')) {
      schemaType = 'MusicEvent';
    } else if (evType.includes('THEATER') || evType.includes('COMEDY')) {
      schemaType = 'TheaterEvent';
    }

    const statuses = [event.status, event.lifecycle_status, event.metadata?.status].map(value => String(value || '').toUpperCase());
    let schemaStatus = 'https://schema.org/EventScheduled';
    if (statuses.some(status => ['CANCELLED', 'CANCELED', 'DIBATALKAN'].includes(status))) {
      schemaStatus = 'https://schema.org/EventCancelled';
    } else if (statuses.includes('POSTPONED')) {
      schemaStatus = 'https://schema.org/EventPostponed';
    }

    const temporal = EventTemporalLifecycleEngine.computeTemporalAttributes(event);
    const dateWithZone = value => value instanceof Date && Number.isFinite(+value) ? value.toISOString() :
      typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)) ? value : undefined;
    const startDateIso = dateWithZone(event.start_datetime) || dateWithZone(event.event_start_at) ||
      (event.start_time || event.time ? dateWithZone(temporal.event_start_at) : temporal.start_date);
    const endDateIso = dateWithZone(event.end_datetime) || dateWithZone(event.event_end_at) ||
      (event.end_time ? dateWithZone(temporal.event_end_at) : event.end_date);
    const country = event.country_code || countryCodes[event.country] || (/^[A-Z]{2}$/.test(event.country || '') ? event.country : undefined);

    const schema = {
      '@context': 'https://schema.org',
      '@type': schemaType,
      'name': event.canonical_name || event.name || event.title,
      'description': event.description,
      'startDate': startDateIso,
      'eventStatus': schemaStatus,
      'eventAttendanceMode': 'https://schema.org/OfflineEventAttendanceMode',
      'location': {
        '@type': 'Place',
        'name': event.venue_name || event.venue,
        'address': {
          '@type': 'PostalAddress',
          'streetAddress': event.venue_address || event.street_address || event.metadata?.venue_address,
          'addressLocality': event.city || event.venue_city,
          'addressRegion': event.province || event.region,
          'postalCode': event.postal_code || event.metadata?.postal_code,
          'addressCountry': country
        }
      },
      'organizer': {
        '@type': 'Organization',
        'name': event.organizer_name,
        'url': event.official_event_url || undefined
      }
    };
    if (!event.organizer_name) delete schema.organizer;
    const artists = (event.artists?.length && Array.isArray(event.artists) ? event.artists : [event.artist]).filter(name => typeof name === 'string' && name.trim());
    if (artists.length) schema.performer = artists.map(name => ({ '@type': 'PerformingGroup', name }));

    if (endDateIso) {
      schema.endDate = endDateIso;
    }

    const image = event.event_image || event.poster_url || event.image_url;
    if (typeof image === 'string' && (/^https?:\/\//i.test(image) || /^\/(?!\/)/.test(image))) {
      try { schema.image = [new URL(image, 'https://tikum.app').href]; } catch (_) { /* invalid image URL */ }
    }

    const offers = buildEventOffersJsonLd(event, activeListings);
    if (offers) schema.offers = offers;

    return schema;
  }

  /**
   * Generates complete SSR HTML for the event landing page.
   */
  static renderEventPageHtml(event, activeListings = [], relatedEvents = [], locale = 'id', signedIn = false) {
    const activeLocale = normalizeLocale(locale);
    const localeMeta = getLocaleMeta(activeLocale);
    const isEn = activeLocale !== 'id';
    const localizedView = buildLocalizedEventView(event, activeLocale);
    const loc = localizedView.localized;
    const isHeroEvent = (event.id === 'ev-can-fd86cf7d' || (event.title && event.title.includes('Morgan Jay')));
    const statusUpper = String(event.status || '').toUpperCase();
    const lifecycleUpper = String(event.lifecycle_status || '').toUpperCase();
    const archiveUpper = String(event.archive_status || '').toUpperCase();
    const isCancelledEvent = ['CANCELLED', 'CANCELED', 'DIBATALKAN'].includes(statusUpper) || ['CANCELLED', 'CANCELED', 'DIBATALKAN'].includes(lifecycleUpper);
    const isPastOrConcluded = isCancelledEvent || (!isHeroEvent && (
      !EventTemporalLifecycleEngine.isEventUpcoming(event) ||
      ['PAST', 'PAST_EVENT', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS', 'EXPIRED'].includes(statusUpper) ||
      ['PAST', 'PAST_EVENT', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS', 'EXPIRED'].includes(lifecycleUpper) ||
      ['ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(archiveUpper)
    ));
    const validRelated = (relatedEvents || []).filter(e => EventTemporalLifecycleEngine.isEventUpcoming(e));
    const schema = this.buildStructuredData(event, activeListings);
    const jsonLd = JSON.stringify(schema).replace(/</g, '\\u003c');
    const reference = canShowOffers(event) ? officialReferencePrice(event) : null;
    const referenceHtml = reference ? `<p class="event-official-reference-price">
      <strong>${activeLocale === 'id' ? 'Harga referensi resmi terverifikasi' : 'Verified official reference price'}:</strong>
      ${reference.currency} ${formatPrice(reference.low, activeLocale)}${reference.high > reference.low ? ` – ${reference.currency} ${formatPrice(reference.high, activeLocale)}` : ''}.
      ${activeLocale === 'id' ? 'Ini bukan listing TIKUM. Cek ketersediaan tiket primer pada kanal resmi.' : 'This is not a TIKUM listing. Check the official provider for primary ticket availability.'}
    </p>` : '';
    const isPrelaunch = isPrelaunchListingMode();
    const checkoutOpen = !isPrelaunch && !isPaymentGatewayFrozen() && canShowOffers(event);
    const hasActiveListings = Array.isArray(activeListings) && activeListings.length > 0;
    const hasEventPic = Boolean(
      event.has_venue_assist ||
      event.has_pic ||
      event.venue_assist_status === 'PIC_AVAILABLE' ||
      event.venue_assist_status === 'PIC_ON_SITE' ||
      (event.metadata && (event.metadata.has_venue_assist || event.metadata.has_pic || event.metadata.venue_assist_status === 'PIC_AVAILABLE' || event.metadata.venue_assist_status === 'PIC_ON_SITE'))
    );
    const title = event.seo_title || (event.metadata && event.metadata.seo_title) || (
      hasActiveListings
        ? `${loc.event_title} — Jadwal, Lokasi, Tiket Resmi & Resale Terverifikasi | Tikum`
        : `${loc.event_title} — Jadwal, Venue & Info Tiket | Tikum`
    );
    const metaDesc = (localizedView.fallback_applied ? null : loc.localized_seo_description) || event.seo_description || (event.metadata && event.metadata.seo_description) || (
      hasActiveListings
        ? `Informasi lengkap ${loc.event_title} di ${loc.venue_display_name}, ${loc.city_display_name} tanggal ${event.start_date || event.date}. Cek ketersediaan tiket resmi dan perlindungan transfer tiket resale aman Tikum.`
        : `Cari informasi ${loc.event_title} pada ${event.start_date || event.date} di ${loc.venue_display_name}, ${loc.city_display_name}. Cek detail jadwal, venue, dan status tiket dari sumber resmi.`
    );
    const canonicalUrl = `https://tikum.app/events/${encodeURIComponent(event.slug)}`;
    const hreflangLinks = [
      ...PHASE1_LOCALES.map(entry => `<link rel="alternate" hreflang="${entry.hreflang}" href="${canonicalUrl}?lang=${encodeURIComponent(entry.bcp47)}">`),
      `<link rel="alternate" hreflang="x-default" href="${canonicalUrl}">`
    ].join('\n  ');

    const { SUPPRESSED_FALLBACK_IDS } = require('./CatalogHygienePolicy');
    const eventRecordId = String(event.id || event.event_id || '');
    const isSuppressedRecord = Boolean(eventRecordId && SUPPRESSED_FALLBACK_IDS.has(eventRecordId));
    let robotsDirective = 'noindex, follow';
    if (!isSuppressedRecord && !isCancelledEvent && (event.verification_status === 'VERIFIED' || event.verification_status === 'PRIMARY_SOURCE_VERIFIED') && event.is_verified && event.status !== 'POSTPONED') {
      robotsDirective = 'index, follow';
    } else if (event.verification_status === 'REJECTED') {
      robotsDirective = 'noindex, nofollow';
    } else {
      robotsDirective = 'noindex, follow';
    }

    const dateFormatted = event.start_date || event.date || 'TBA';
    const city = event.city || event.venue_city || 'Jakarta';
    const venue = event.venue_name || 'Venue TBA';
    const category = event.event_type || event.category || 'EVENT';
    const confidence = event.verification_confidence || 0;
    const isVerified = event.is_verified || false;

    // Resale section rendering
    let resaleHtml = '';
    if (isPastOrConcluded) {
      resaleHtml = `
        <div class="resale-card" style="background:var(--bg-surface, #1e293b); border:1px solid var(--border-subtle, #334155); text-align:center; padding:30px 20px; border-radius:12px; margin-bottom:24px;">
          <div style="font-size:36px; color:var(--text-muted, #94a3b8); margin-bottom:12px;"><i class="fa-solid ${isCancelledEvent ? 'fa-ban' : 'fa-calendar-check'}"></i></div>
          <h3 style="color:var(--text-primary, #f8fafc); margin-bottom:8px;">${isCancelledEvent ? 'Acara telah dibatalkan' : 'Acara telah selesai'}</h3>
          <p style="color:var(--text-muted, #94a3b8); font-size:14px; max-width:520px; margin:0 auto;">
            ${isCancelledEvent
              ? 'Acara ini tercatat dibatalkan oleh penyelenggara. Seluruh transaksi tiket dan pengajuan listing telah ditutup.'
              : `Acara ini telah terlaksana pada ${dateFormatted}. Seluruh transaksi tiket resale dan pengajuan listing untuk event ini telah selesai dan ditutup.`}
          </p>
        </div>
      `;
    } else if (activeListings && activeListings.length > 0) {
      const computeAllIn = (l) => {
        const base = Math.max(0, Math.round(l.price || 0));
        if (base <= 0) return { base: 0, fee: 0, total: 0, tier: 'SELLER_MANAGED', ratePct: 3.5, policyVer: FEE_POLICY_V3.version, isV2: false, isV3: true };
        const tier = String(l.fulfillment_type || 'SELLER_MANAGED').toUpperCase() === 'TIKUM_VENUE_PIC'
          ? 'TIKUM_VENUE_PIC'
          : 'SELLER_MANAGED';
        const effPolicy = l.pricing_policy_version || process.env.ACTIVE_FEE_POLICY_VERSION || PRICING_CONFIG.ACTIVE_FEE_POLICY_VERSION;
        if (effPolicy === FEE_POLICY_V3.version) {
          const v3 = calculateHybridFeeV3({ ticketPrice: base, quantity: 1, fulfillmentType: tier });
          return {
            base,
            fee: v3.buyer_fee,
            total: v3.buyer_total_amount,
            tier,
            ratePct: tier === 'TIKUM_VENUE_PIC' ? 3 : 3.5,
            policyVer: FEE_POLICY_V3.version,
            isV2: false,
            isV3: true
          };
        }
        const useV2 = effPolicy === 'V2_DUAL_TIER';
        if (useV2) {
          const v2 = calculateDualTierFees({ ticketPrice: base, quantity: 1, fulfillmentType: tier });
          return {
            base,
            fee: v2.buyer_fee,
            total: v2.buyer_total_amount,
            tier,
            ratePct: tier === 'TIKUM_VENUE_PIC' ? 9 : 6,
            policyVer: 'V2_DUAL_TIER',
            isV2: true,
            isV3: false
          };
        }
        try {
          const v1 = CanonicalFeeEngine.calculateTicketFees({ ticketPrice: base, quantity: 1 });
          return { base, fee: v1.buyer_fee, total: v1.buyer_total, tier, ratePct: 6, policyVer: 'TIKUM_FEE_POLICY_V1', isV2: false, isV3: false };
        } catch (_) {
          const fee = Math.max(35000, Math.min(Math.round((base * 6) / 100), 300000));
          return { base, fee, total: base + fee, tier, ratePct: 6, policyVer: 'TIKUM_FEE_POLICY_V1', isV2: false, isV3: false };
        }
      };

      const minAllInPrice = Math.min(...activeListings.map(l => computeAllIn(l).total));
      const hasEventPic = Boolean(event.has_venue_assist || event.has_pic || event.venue_assist_status === 'PIC_AVAILABLE' || event.venue_assist_status === 'PIC_ON_SITE');
      const gateVerificationText = hasEventPic
        ? `pendampingan Event PIC Tikum di loket penukaran resmi (Redemption-Window Lock) sampai wristband di tangan`
        : `prosedur transfer resmi sesuai syarat promotor`;
      resaleHtml = `
        <div class="resale-card verified-active">
          <div class="badge-row">
            <span class="badge badge-success"><i class="fa-solid fa-shield-check"></i> ${activeListings.length} Tiket Resale Terverifikasi</span>
            <span class="badge badge-cyan">All-in mulai Rp ${minAllInPrice.toLocaleString('id-ID')}</span>
          </div>
          <p class="resale-desc">Setiap tiket dilindungi anti-duplikasi kode tiket, perlindungan transaksi melalui mitra pembayaran berizin BI, dan ${gateVerificationText}. Keputusan resmi masuk venue tetap berada di tangan promotor/penyelenggara.</p>
          <div class="resale-grid">
            ${activeListings.map(l => {
              const calc = computeAllIn(l);
              const basePrice = calc.base;
              const fee = calc.fee;
              const totalPrice = calc.total;
              const isPicTier = calc.tier === 'TIKUM_VENUE_PIC';
              const tierLabel = calc.isV3
                ? (isPicTier ? 'PIC Loket (3% + Rp50rb)' : 'Transfer Mandiri (3,5%)')
                : (isPicTier ? 'PIC Venue (9%)' : 'Transfer Mandiri (6%)');
              const feeDescLabel = calc.isV3
                ? (isPicTier ? 'Biaya TIKUM — PIC Loket (3% platform + Rp50rb PIC/sisi)' : 'Biaya TIKUM — Transfer Mandiri (3,5%, min Rp20rb, maks Rp150rb)')
                : calc.isV2
                ? (isPicTier ? 'Biaya TIKUM — PIC Venue (9%, min Rp35rb, maks Rp450rb)' : 'Biaya TIKUM — Transfer Mandiri (6%, min Rp35rb, maks Rp300rb)')
                : 'Biaya TIKUM (6%, min. Rp35.000, maks. Rp300.000)';
              const section = l.section || l.ticket_type || l.category || 'General Admission';
              const seat = l.seat_info || 'Festival / Free Standing';
              const picProtectionText = isPicTier || hasEventPic
                ? 'Perlindungan Mitra BI &amp; PIC Loket Penukaran'
                : 'Perlindungan Mitra BI &amp; Transfer Resmi';
              return `
              <div class="listing-pill" style="display:flex; flex-direction:column; gap:12px; padding:18px; border-radius:12px; background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); box-shadow:0 6px 20px rgba(0,0,0,0.18);">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:8px;">
                  <div>
                    <div style="font-size:15px; font-weight:800; color:#FFFFFF;">${section}</div>
                    <div style="font-size:12.5px; color:#CBD5E1;"><i class="fa-solid fa-chair"></i> ${seat} &nbsp;·&nbsp; <i class="fa-solid fa-ticket"></i> Jumlah: ${l.available_quantity || l.quantity || 1} tiket</div>
                  </div>
                  <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                    <span class="badge" style="font-size:11px; font-weight:700; background:${isPicTier ? '#15365B' : '#172333'}; color:#F3EBDD; border:1px solid rgba(203,213,225,0.28);">${tierLabel}</span>
                    <span class="badge badge-success" style="font-size:11px; font-weight:700;"><i class="fa-solid fa-user-check"></i> Penjual Terverifikasi</span>
                  </div>
                </div>

                <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(145px, 1fr)); gap:10px; background:var(--palette-midnight-navy, #172333); padding:12px 14px; border-radius:8px; font-size:12px; border:1px solid rgba(203,213,225,0.18);">
                  <div>
                    <span style="color:#CBD5E1; display:block; margin-bottom:2px;">Harga Penjual</span>
                    <strong style="font-size:13.5px; color:#FFFFFF;">${listingCurrency(l)} ${formatPrice(positivePrice(l.price) ?? basePrice, locale)}</strong>
                  </div>
                  <div>
                    <span style="color:#CBD5E1; display:block; margin-bottom:2px;">${feeDescLabel}</span>
                    <strong style="font-size:13.5px; color:#F3EBDD;">Rp ${fee.toLocaleString('id-ID')}</strong>
                  </div>
                  <div>
                    <span style="color:#E36F45; font-weight:700; display:block; margin-bottom:2px;">Harga All-in Pembeli</span>
                    <strong style="font-size:15px; font-weight:800; color:#E36F45;">Rp ${totalPrice.toLocaleString('id-ID')}</strong>
                    <span style="display:block; font-size:10.5px; color:#CBD5E1;">Termasuk biaya layanan</span>
                  </div>
                </div>

                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding-top:6px;">
                  <div style="font-size:11.5px; color:#34d399; font-weight:600; display:flex; align-items:center; gap:5px;">
                    <i class="fa-solid fa-shield-halved"></i> ${picProtectionText}
                  </div>
                  <div class="listing-action-cta" data-listing-id="${l.id}" data-seller-id="${l.seller_id || ''}">
                    ${checkoutOpen && isPurchasableListing(l) ? `<a href="/pay/${encodeURIComponent(l.id)}" class="btn btn-sm btn-primary" style="padding:10px 20px; font-weight:700; border-radius:8px; text-decoration:none; display:inline-flex; align-items:center; gap:6px; background:#E36F45; color:#FFFFFF; border:none;">
                      <i class="fa-solid fa-ticket"></i> Beli / Checkout Aman
                    </a>` : `<span>${isEn ? 'Checkout unavailable' : 'Checkout belum tersedia'}</span>`}
                  </div>
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>
      `;
    } else {
      const { demandCapture } = require('./DemandCaptureService');
      const demandStats = demandCapture.getPublicDemandStats(event.event_id || event.id);
      const demandBadgeHtml = demandStats.show_count
        ? `<div style="display:inline-flex; align-items:center; gap:6px; background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; padding:6px 14px; border-radius:9999px; font-size:12.5px; font-weight:700; margin-bottom:12px;"><i class="fa-solid fa-users"></i> ${demandStats.badge_text}</div>`
        : `<div style="display:inline-flex; align-items:center; gap:6px; background:#f8fafc; color:#64748b; border:1px solid #e2e8f0; padding:6px 14px; border-radius:9999px; font-size:12px; font-weight:600; margin-bottom:12px;"><i class="fa-solid fa-bell"></i> ${demandStats.badge_text}</div>`;

      resaleHtml = `
        <div class="resale-card zero-inventory" style="padding:24px; border-radius:14px; background:var(--color-surface, #FFFFFF); border:1px solid var(--color-border, #E5E7EB); text-align:center;">
          <div class="zero-state-icon" style="font-size:32px; color:var(--color-brand-primary, #B8472F); margin-bottom:12px;"><i class="fa-solid fa-ticket-simple"></i></div>
          <h3 style="font-size:18px; font-weight:800; color:var(--color-text-primary, #111827); margin-bottom:6px;">Saat Ini Belum Ada Tiket Resale Terverifikasi</h3>
          <p style="font-size:13.5px; color:var(--color-text-muted, #6B7280); max-width:540px; margin:0 auto 16px;">Belum ada pengguna yang mendaftarkan penjualan tiket untuk event ini, atau seluruh tiket secondary sudah terjual.</p>

          ${isPrelaunch ? `
          <div style="background:var(--color-surface-muted, #F8F9FA); border:1px solid var(--color-border-subtle, #E5E7EB); border-radius:10px; padding:14px 18px; max-width:520px; margin:0 auto 20px; text-align:left; font-size:13px; color:var(--color-text-secondary, #4B5563); display:flex; gap:12px; align-items:center;">
            <i class="fa-solid fa-ticket" style="font-size:22px; color:var(--color-brand-primary, #B8472F); flex-shrink:0;"></i>
            <div style="flex:1;">
              <strong style="color:var(--color-text-primary, #111827);">Punya tiket untuk event ini?</strong>
              <div style="font-size:12.5px; margin-top:2px;">Daftarkan dan ajukan listing tiket Anda sekarang untuk persiapan peluncuran resmi TIKUM.</div>
              <div style="margin-top:6px;">
                <a href="/create" style="display:inline-flex; align-items:center; gap:6px; color:var(--color-brand-primary, #B8472F); font-weight:700; text-decoration:underline;">
                  <i class="fa-solid fa-plus-circle"></i> Ajukan Listing Tiket Sekarang (/create)
                </a>
              </div>
            </div>
          </div>
          ` : checkoutOpen ? `
          <div style="background:var(--color-surface-muted, #F8F9FA); border:1px solid var(--color-border-subtle, #E5E7EB); border-radius:10px; padding:14px 18px; max-width:520px; margin:0 auto 20px; text-align:left; font-size:13px; color:var(--color-text-secondary, #4B5563); display:flex; gap:12px; align-items:center;">
            <i class="fa-solid fa-cash-register" style="font-size:22px; color:var(--color-brand-primary, #B8472F); flex-shrink:0;"></i>
            <div style="flex:1;">
              <strong style="color:var(--color-text-primary, #111827);">Simulasi Alur Checkout &amp; Pembayaran:</strong>
              <div style="font-size:12.5px; margin-top:2px;">Kunjungi demonstrasi alur pembayaran untuk melihat rincian biaya layanan transparan (V3 Hybrid) dan perlindungan transaksi melalui mitra pembayaran berizin BI.</div>
              <div style="margin-top:6px;">
                <a href="/pay" style="display:inline-flex; align-items:center; gap:6px; color:var(--color-brand-primary, #B8472F); font-weight:700; text-decoration:underline;">
                  <i class="fa-solid fa-arrow-right"></i> Lihat Simulasi Alur Checkout (/pay)
                </a>
              </div>
            </div>
          </div>
          ` : ''}

          <div class="demand-capture-box" style="background:var(--color-surface-muted, #F8F9FA); border:1px solid var(--color-border-subtle, #E5E7EB); border-radius:12px; padding:20px; max-width:520px; margin:0 auto; text-align:left;">
            <div style="text-align:center;">${demandBadgeHtml}</div>
            <p style="font-size:14px; font-weight:700; color:var(--color-text-primary, #111827); margin-bottom:12px; text-align:center;">Ingin dikabari segera saat tiket tersedia?</p>

            <form id="demandForm" onsubmit="handleDemandSubmit(event, '${event.event_id || event.id}')" class="demand-form" style="display:flex; flex-direction:column; gap:12px;">
              <div>
                <label for="demandContact" style="font-size:12px; font-weight:600; color:var(--color-text-secondary, #4B5563); display:block; margin-bottom:4px;">Kontak WhatsApp atau Email *</label>
                <input type="text" id="demandContact" class="form-input" placeholder="08123456789 atau nama@email.com" required style="width:100%; padding:10px 14px; border-radius:8px; border:1px solid var(--color-border, #D1D5DB); font-size:13.5px;" />
              </div>

              <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                <div>
                  <label for="demandQty" style="font-size:12px; font-weight:600; color:var(--color-text-secondary, #4B5563); display:block; margin-bottom:4px;">Jumlah Tiket *</label>
                  <select id="demandQty" class="form-input" style="width:100%; padding:9px 12px; border-radius:8px; border:1px solid var(--color-border, #D1D5DB); font-size:13px;">
                    <option value="1">1 Tiket</option>
                    <option value="2" selected>2 Tiket</option>
                    <option value="3">3 Tiket</option>
                    <option value="4">4 Tiket</option>
                  </select>
                </div>
                <div>
                  <label for="demandMaxPrice" style="font-size:12px; font-weight:600; color:var(--color-text-secondary, #4B5563); display:block; margin-bottom:4px;">Budget Maksimal / Tiket</label>
                  <input type="text" id="demandMaxPrice" class="form-input" placeholder="Contoh: Rp 750.000 (opsional)" style="width:100%; padding:9px 12px; border-radius:8px; border:1px solid var(--color-border, #D1D5DB); font-size:13px;" />
                </div>
              </div>

              <label style="display:flex; align-items:flex-start; gap:8px; font-size:12px; color:var(--color-text-muted, #6B7280); cursor:pointer; margin-top:2px;">
                <input type="checkbox" id="demandConsent" required checked style="margin-top:3px;" />
                <span>Saya setuju dihubungi Tikum via WhatsApp atau Email jika ada tiket tersedia (sesuai UU Perlindungan Data Pribadi).</span>
              </label>

              <button type="submit" class="btn btn-primary" style="padding:11px 18px; font-weight:700; border-radius:8px; border:none; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:8px; font-size:14px; margin-top:4px;">
                <i class="fa-solid fa-bell"></i> Kabari Saya / Ingatkan Saya Saat Tiket Tersedia
              </button>
            </form>
            <div id="demandFeedback" class="demand-feedback" style="display:none; padding:12px; border-radius:8px; margin-top:12px; font-size:13px; font-weight:600;"></div>
          </div>
        </div>
      `;
    }

    // Official ticket section (Strictly separated from resale marketplace)
    let officialTicketHtml = '';
    const eventOffers = PartnerService.getOffersForEvent(event.event_id || event.id);

    if (isPastOrConcluded) {
      officialTicketHtml = `
        <div class="official-ticket-box" style="opacity:0.85; margin-bottom:14px; border:1px solid rgba(203,213,225,0.22); background:var(--palette-surface, #24364D); border-radius:12px; padding:18px;">
          <div class="official-header" style="display:flex; gap:12px; align-items:center;">
            <i class="fa-solid fa-clock-rotate-left" style="font-size:24px; color:#94a3b8;"></i>
            <div>
              <strong style="font-size:16px; color:#f8fafc;">Dokumentasi Acara Terlaksana</strong>
              <div class="text-muted" style="font-size:12.5px; color:#94a3b8;">${event.organizer_name || 'Official Organizer'}</div>
            </div>
          </div>
          <div class="official-action" style="margin-top:12px;">
            <span class="badge badge-slate" style="background:#475569; color:#fff; font-size:12px; padding:4px 10px; border-radius:6px;">Acara Selesai</span>
          </div>
        </div>
      `;
    } else if (eventOffers && eventOffers.length > 0) {
      officialTicketHtml = eventOffers.map(offer => {
        const partnerName = offer.partner_name || event.official_ticketing_provider || 'Kanal Penjualan Resmi';
        const outboundUrl = `/go/${offer.partner_slug}/${offer.id}`;
        const isSoldOut = offer.availability_status === 'SOLD_OUT';
        const isAvailable = offer.availability_status === 'AVAILABLE';

        let availBadge = `<span class="badge badge-slate" style="font-size:11px; background:#475569; color:#fff; padding:3px 8px; border-radius:6px;"><i class="fa-solid fa-circle-question"></i> Cek Ketersediaan di Platform Tiket</span>`;
        if (isSoldOut) {
          availBadge = `<span class="badge badge-danger" style="font-size:11px; background:#ef4444; color:#fff; padding:3px 8px; border-radius:6px;"><i class="fa-solid fa-circle-xmark"></i> Tiket Resmi Habis (Sold Out)</span>`;
        } else if (isAvailable) {
          availBadge = `<span class="badge badge-success" style="font-size:11px; background:#10b981; color:#fff; padding:3px 8px; border-radius:6px;"><i class="fa-solid fa-circle-check"></i> Tersedia di Situs Resmi</span>`;
        }

        const affiliateBadge = offer.is_affiliate
          ? `<span class="badge badge-info" style="font-size:11px; background:#15365B; color:#FFFFFF; border:1px solid rgba(203,213,225,0.3); padding:3px 8px; border-radius:6px;"><i class="fa-solid fa-handshake"></i> Mitra Afiliasi Resmi</span>`
          : `<span class="badge badge-slate" style="font-size:11px; background:#172333; color:#CBD5E1; border:1px solid rgba(203,213,225,0.22); padding:3px 8px; border-radius:6px;"><i class="fa-solid fa-arrow-up-right-from-square"></i> Kanal Resmi Penyelenggara</span>`;

        let priceHtml = '';
        if (offer.price_min) {
          priceHtml = `
            <div style="font-size:13.5px; color:#38bdf8; font-weight:700; margin-top:4px;">
              Mulai dari Rp ${offer.price_min.toLocaleString('id-ID')}
              ${offer.price_max && offer.price_max > offer.price_min ? ` - Rp ${offer.price_max.toLocaleString('id-ID')}` : ''}
            </div>
          `;
        }

        const affiliateDisclosure = offer.is_affiliate
          ? `<div class="affiliate-disclosure" style="font-size:11px; color:#94a3b8; margin-top:6px; line-height:1.4;"><i class="fa-solid fa-handshake"></i> Transparansi: Tikum dapat menerima komisi afiliasi untuk transaksi yang memenuhi syarat di platform tiket resmi tanpa biaya tambahan bagi pembeli.</div>`
          : '';

        return `
          <div class="official-ticket-box" style="margin-bottom:14px; border:1px solid rgba(203,213,225,0.28); background:var(--palette-surface, #24364D); border-radius:12px; padding:18px;">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px;">
              <div class="official-header" style="display:flex; gap:12px; align-items:flex-start;">
                <i class="fa-solid fa-building-circle-check" style="font-size:24px; color:#38bdf8; margin-top:2px;"></i>
                <div>
                  <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:4px;">
                    <strong style="font-size:16px; color:#f8fafc;">${partnerName}</strong>
                    ${affiliateBadge}
                    ${availBadge}
                  </div>
                  <div class="text-muted" style="font-size:12.5px; color:#94a3b8;">${offer.ticket_category || 'Tiket Resmi Primary'} · Terverifikasi oleh Tikum Trust Engine</div>
                  ${priceHtml}
                </div>
              </div>
              <div class="official-action" style="display:flex; flex-direction:column; align-items:flex-end; gap:6px;">
                <a href="${outboundUrl}" target="_blank" rel="noopener noreferrer nofollow" class="btn btn-outline" style="padding:10px 18px; font-weight:700; font-size:13px; text-decoration:none; display:inline-flex; align-items:center; gap:6px; border-radius:8px;">
                  Beli Tiket Resmi di ${partnerName} <i class="fa-solid fa-arrow-up-right-from-square"></i>
                </a>
              </div>
            </div>
            <div style="font-size:11.5px; color:#94a3b8; margin-top:12px; padding-top:10px; border-top:1px solid rgba(255,255,255,0.08); display:flex; flex-direction:column; gap:4px;">
              <div><i class="fa-solid fa-circle-info"></i> Transaksi pembelian berlangsung di platform penjualan tiket resmi (${partnerName}). Tikum tidak memproses pembayaran tiket resmi dan tidak berafiliasi komersial kecuali dinyatakan sebaliknya.</div>
              ${affiliateDisclosure}
            </div>
          </div>
        `;
      }).join('');
    } else if (event.official_ticket_url) {
      const providerName = event.official_ticketing_provider || 'Penyelenggara / Kanal Resmi';
      const isSoldOut = (
        event.official_ticket_availability === 'SOLD_OUT' ||
        event.availability_status === 'SOLD_OUT' ||
        event.primary_ticket_status === 'SOLD_OUT' ||
        event.status === 'SOLD_OUT' ||
        (event.metadata && (event.metadata.official_ticket_availability === 'SOLD_OUT' || event.metadata.primary_ticket_status === 'SOLD_OUT'))
      );
      const availBadge = isSoldOut
        ? `<span class="badge badge-danger" style="font-size:11px; background:#ef4444; color:#fff; padding:3px 8px; border-radius:6px;"><i class="fa-solid fa-circle-xmark"></i> ${isEn ? 'Official Tickets Sold Out' : 'Tiket Resmi Habis (Sold Out)'}</span>`
        : `<span class="badge badge-slate" style="font-size:11px; background:#475569; color:#fff; padding:3px 8px; border-radius:6px;"><i class="fa-solid fa-circle-question"></i> ${isEn ? 'Check Availability on Official Site' : 'Cek Ketersediaan di Situs Resmi'}</span>`;

      officialTicketHtml = `
        <div class="official-ticket-box" style="margin-bottom:14px; border:1px solid #2563eb; background:#131d31; border-radius:12px; padding:18px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px;">
            <div class="official-header" style="display:flex; gap:12px; align-items:flex-start;">
              <i class="fa-solid fa-building-circle-check" style="font-size:24px; color:#38bdf8; margin-top:2px;"></i>
              <div>
                <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:4px;">
                  <strong style="font-size:16px; color:#f8fafc;">${isEn ? 'Official Primary Ticket Source' : 'Sumber Tiket Resmi (Primary Provider)'}</strong>
                  ${availBadge}
                </div>
                <div class="text-muted" style="font-size:12.5px; color:#94a3b8;">${providerName}</div>
              </div>
            </div>
            <div class="official-action">
              <a href="${event.official_ticket_url}" target="_blank" rel="noopener noreferrer nofollow" class="btn btn-outline" style="padding:10px 18px; font-weight:700; font-size:13px; text-decoration:none; display:inline-flex; align-items:center; gap:6px; border-radius:8px;">
                ${isSoldOut ? (isEn ? 'Check Waiting List on Official Site' : 'Cek Waiting List di Situs Resmi') : (isEn ? 'Open Official Ticket Page' : 'Buka Halaman Tiket Resmi')} <i class="fa-solid fa-arrow-up-right-from-square"></i>
              </a>
            </div>
          </div>
          <div style="font-size:11.5px; color:#94a3b8; margin-top:12px; padding-top:10px; border-top:1px solid rgba(255,255,255,0.08);">
            <i class="fa-solid fa-circle-info"></i> ${isEn ? `Ticket purchases take place on the official ${providerName} platform. Tikum does not issue tickets or process payments for these primary tickets.` : `Transaksi pembelian berlangsung di platform resmi ${providerName}. Tikum tidak menerbitkan tiket atau memproses pembayaran tiket resmi ini.`}
          </div>
        </div>
      `;
    } else {
      officialTicketHtml = `
        <div class="official-ticket-box unverified" style="margin-bottom:14px; border:1px dashed #334155; background:#0b1120; border-radius:12px; padding:18px;">
          <div class="official-header" style="display:flex; gap:12px; align-items:center;">
            <i class="fa-solid fa-circle-info" style="font-size:24px; color:#94a3b8;"></i>
            <div>
              <strong style="font-size:15px; color:#e2e8f0;">${isEn ? 'Official Ticket Channel Not Yet Registered' : 'Kanal Tiket Resmi Belum Terdaftar'}</strong>
              <div class="text-muted" style="font-size:12.5px; color:#94a3b8;">${isEn ? 'Tikum is currently verifying official ticket sales channels with the relevant promoter. Please check back regularly or browse verified resale tickets below.' : 'Tikum sedang memverifikasi kanal penjualan tiket resmi dengan promotor terkait. Silakan periksa kembali berkala atau pantau tiket resale di bawah.'}</div>
            </div>
          </div>
        </div>
      `;
    }

    // Related events section
    let relatedHtml = '';
    if (validRelated && validRelated.length > 0) {
      const hasSameCity = validRelated.some(re => String(re.city || '').toLowerCase() === String(city || '').toLowerCase());
      relatedHtml = `
        <section class="related-events-section">
          <h3>${hasSameCity ? `Event Terkait di ${city}` : 'Event Mendatang Lainnya'}</h3>
          <div class="related-grid">
            ${validRelated.slice(0, 4).map(re => `
              <a href="/events/${re.slug}" class="related-card">
                <span class="badge badge-sm">${re.category || re.event_type}</span>
                <h4>${re.canonical_name || re.name}</h4>
                <div class="text-muted"><i class="fa-solid fa-calendar"></i> ${re.start_date || re.date}</div>
                <div class="text-muted"><i class="fa-solid fa-location-dot"></i> ${re.venue_name}</div>
              </a>
            `).join('')}
          </div>
        </section>
      `;
    }
    const guidesNavHtml = `
      <section class="event-guides-links" style="margin-top: 28px; padding: 18px 20px; border-radius: 12px; background: var(--bg-surface, #24364D); border: 1px solid var(--border-subtle, rgba(203,213,225,0.22));">
        <h3 style="font-size: 16px; margin: 0 0 10px; color: var(--text-primary, #F8FAFC);">${isEn ? 'Helpful Guides &amp; Links' : 'Panduan &amp; Tautan Terkait'}</h3>
        <div style="display:flex; flex-wrap:wrap; gap:10px 18px; font-size:13.5px;">
          <a href="/cara-kerja" style="color:var(--focus, #38bdf8); text-decoration:underline;">${isEn ? 'How TIKUM Works' : 'Cara Kerja TIKUM'}</a>
          <a href="/surat-kuasa" style="color:var(--focus, #38bdf8); text-decoration:underline;">${isEn ? 'Authorization Letter Generator' : 'Generator Surat Kuasa'}</a>
          <a href="/events" style="color:var(--focus, #38bdf8); text-decoration:underline;">${isEn ? 'Upcoming Events Catalog' : 'Katalog Event Mendatang'}</a>
          <a href="/past-events" style="color:var(--focus, #38bdf8); text-decoration:underline;">${isEn ? 'Past Events Archive' : 'Arsip Event Selesai'}</a>
          <a href="/blog" style="color:var(--focus, #38bdf8); text-decoration:underline;">${isEn ? 'Safety Blog &amp; Tips' : 'Blog Keamanan Tiket'}</a>
        </div>
      </section>
    `;
    const { CityRegistry } = require('./CityRegistry');
    const groundedCity = CityRegistry.getCityBySlug(String(city || '').toLowerCase().trim());
    const cityCrumbHref = groundedCity && groundedCity.event_count > 0
      ? `/cities/${encodeURIComponent(groundedCity.slug)}`
      : `/events?city=${encodeURIComponent(city)}`;

    return `<!DOCTYPE html>
<html lang="${localeMeta.bcp47}" data-default-locale="${activeLocale}" data-locale="${activeLocale}" data-theme="dark" data-storefront>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <meta name="description" content="${metaDesc}">
  <meta name="robots" content="${robotsDirective}">
  <link rel="canonical" href="${canonicalUrl}">
  ${hreflangLinks}
  
  <!-- OpenGraph / Facebook -->
  <meta property="og:type" content="website">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${metaDesc}">
  <meta property="og:url" content="${canonicalUrl}">
  <meta property="og:site_name" content="Tikum">
  ${(event.event_image || event.poster_url || event.image_url) ? `<meta property="og:image" content="${event.event_image || event.poster_url || event.image_url}">` : ''}
  
  <!-- Twitter -->
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${metaDesc}">
  ${(event.event_image || event.poster_url || event.image_url) ? `<meta name="twitter:image" content="${event.event_image || event.poster_url || event.image_url}">` : ''}
  
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  ${renderSharedHeadAssets({ storefrontTheme: true })}
  <link rel="stylesheet" href="/css/style.css">
  
  <script type="application/ld+json">
  ${jsonLd}
  </script>
  <style>
    .event-seo-container { max-width: 1000px; margin: 0 auto; padding: 24px 16px; }
    .event-hero { background: var(--palette-surface, #24364D); border: 1px solid rgba(203,213,225,0.22); border-radius: 12px; padding: 28px; margin-bottom: 24px; }
    .event-poster { margin: 0 0 20px; border-radius: 10px; overflow: hidden; border: 1px solid rgba(203,213,225,0.2); background: var(--palette-midnight-navy, #172333); }
    .event-poster img { display: block; width: 100%; height: auto; max-height: 420px; object-fit: cover; }
    .event-poster figcaption { padding: 8px 12px; font-size: 10px; color: var(--palette-secondary-text, #CBD5E1); text-transform: uppercase; letter-spacing: 0.05em; }
    .event-poster figcaption a { color: inherit; text-decoration: underline; }
    .event-meta-strip { display: flex; flex-wrap: wrap; gap: 16px; margin: 16px 0; color: var(--palette-secondary-text, #CBD5E1); font-size: 14px; }
    .event-meta-item { display: flex; align-items: center; gap: 8px; }
    .official-ticket-box { background: var(--palette-primary-blue, #15365B); border: 1px solid rgba(227,111,69,0.5); border-radius: 10px; padding: 20px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; }
    .resale-card { background: var(--palette-surface, #24364D); border: 1px solid rgba(203,213,225,0.22); border-radius: 12px; padding: 24px; margin-bottom: 24px; }
    .resale-card.verified-active { border-color: #10b981; }
    .resale-grid { display: flex; flex-direction: column; gap: 12px; margin-top: 16px; }
    .listing-pill { background: var(--palette-primary-blue, #15365B); padding: 12px 18px; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; }
    .demand-capture-box { background: var(--palette-primary-blue, #15365B); padding: 18px; border-radius: 8px; margin-top: 14px; }
    .demand-form { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 10px; }
    .demand-form input { flex: 1; min-width: 220px; padding: 10px 14px; background: var(--palette-midnight-navy, #172333); border: 1px solid rgba(203,213,225,0.25); color: #fff; border-radius: 6px; }
    .related-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin-top: 16px; }
    .related-card { background: var(--palette-surface, #24364D); border: 1px solid rgba(203,213,225,0.22); border-radius: 8px; padding: 16px; text-decoration: none; color: inherit; display: block; }
    .badge-row { display: flex; gap: 10px; align-items: center; margin-bottom: 8px; }
  </style>
  <link rel="stylesheet" href="/css/storefront.css">
  <link rel="stylesheet" href="/css/storefront-event.css">
</head>
<body class="store-event">

  ${renderSharedHeader({ variant: HEADER_VARIANTS.MARKETPLACE, activeNav: 'events', locale: activeLocale, storefrontDrawer: true })}

  <main class="event-seo-container">
    <div class="event-theme-row"><button type="button" class="theme-button" data-store-theme aria-label="${activeLocale === 'id' ? 'Tema terang' : 'Light theme'}"><span aria-hidden="true">☀</span></button></div>
    ${isPrelaunch ? `
    <div class="prelaunch-notice-banner" style="background:#fffbeb; border:1.5px solid #f59e0b; border-radius:10px; padding:16px 20px; margin-bottom:20px; display:flex; gap:14px; align-items:flex-start;">
      <i class="fa-solid fa-circle-info" style="font-size:22px; color:#d97706; margin-top:2px; flex-shrink:0;"></i>
      <div>
        <strong style="display:block; font-size:14.5px; font-weight:800; color:#92400e; margin-bottom:4px;" data-i18n="prelaunch.title">${t('prelaunch.title', activeLocale)}</strong>
        <p style="margin:0; font-size:13px; line-height:1.5; color:#78350f;" data-i18n="prelaunch.bannerDesc">
          ${t('prelaunch.bannerDesc', activeLocale)}
        </p>
      </div>
    </div>
    ` : ''}
    <nav style="font-size: 13px; color: #64748b; margin-bottom: 16px;">
      <a href="/" style="color: #94a3b8; text-decoration: none;" data-i18n="nav.home">${t('nav.home', activeLocale)}</a> &rsaquo;
      <a href="/events" style="color: #94a3b8; text-decoration: none;" data-i18n="nav.events">${t('nav.events', activeLocale)}</a> &rsaquo;
      <a href="${cityCrumbHref}" style="color: #94a3b8; text-decoration: none;">${loc.city_display_name}</a> &rsaquo;
      <span style="color: #f8fafc;">${loc.event_title}</span>
    </nav>

    <article class="event-hero">
      ${(() => {
        const posterAlt = `${event.canonical_name} — ${venue}, ${city}`.replace(/"/g, '&quot;');
        const officialSrcUrl = event.image_source_url || event.official_event_url || event.official_ticket_url || event.source_url || null;
        const posterAttrText = event.image_attribution || (event.image_credit ? `Sumber: ${event.image_credit}` : (event.official_ticketing_provider ? `Sumber: ${event.official_ticketing_provider}` : 'Sumber resmi penyelenggara'));
        const safeAttr = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const source = ['OFFICIAL_PROMOTER', 'PRIMARY_TICKETING', 'CLOUD_MIRROR'].includes(event.image_origin_type) &&
          !event.is_fallback_image && [event.poster_url, event.image_url, event.banner_url].find(url => /^https:\/\//i.test(url || ''));
        const hasVerifiedPoster = Boolean(source);
        const fallbackPosterSrc = `/api/discovery/events/${encodeURIComponent(event.event_id || event.id)}/poster.svg`;
        return `
          <figure class="event-poster" data-image-status="${event.image_status || (hasVerifiedPoster ? 'VERIFIED_AUTHORIZED_SELLER' : 'FALLBACK_VERIFIED')}">
            ${hasVerifiedPoster ? `
              <img src="${safeAttr(source)}" alt="${posterAlt}" referrerpolicy="no-referrer" loading="lazy" decoding="async" style="width:100%; max-width:480px; aspect-ratio:3/4; object-fit:contain; border-radius:8px; display:block; margin:0 auto;"
                   data-poster-fallback="${fallbackPosterSrc}">
            ` : `
              <img src="${fallbackPosterSrc}" data-poster-fallback="/assets/storefront-fallback.svg" alt="${posterAlt} — Poster pengganti TIKUM" loading="lazy" decoding="async" style="width:100%; max-width:480px; aspect-ratio:3/4; object-fit:contain; border-radius:8px; display:block; margin:0 auto;">
            `}
            <script src="/js/event-poster.js" defer></script>
            <figcaption>
              ${hasVerifiedPoster ? `<span data-poster-credit>Poster resmi · ${posterAttrText}</span>` : `<span>Status visual: POSTER_FALLBACK_TIKUM · Poster pengganti TIKUM</span>`}
              ${officialSrcUrl ? ` · <a href="${officialSrcUrl}" target="_blank" rel="noopener noreferrer nofollow">sumber resmi</a>` : ''}
            </figcaption>
          </figure>
        `;
      })()}
      <div class="badge-row">
        <span class="badge badge-primary">${loc.category_label}</span>
        ${isPastOrConcluded
          ? `<span class="badge badge-slate" style="background:#475569; color:#f8fafc;"><i class="fa-solid ${isCancelledEvent ? 'fa-ban' : 'fa-calendar-check'}"></i> ${isCancelledEvent ? 'Acara dibatalkan' : 'Acara telah selesai'}</span>`
          : (isVerified ? `<span class="badge badge-success"><i class="fa-solid fa-circle-check"></i> Terverifikasi Tikum (${confidence}%)</span>` : `<span class="badge badge-warning"><i class="fa-solid fa-clock"></i> Dalam Verifikasi (${confidence}%)</span>`)}
      </div>

      <h1 style="font-size: 28px; font-weight: 800; margin: 12px 0;">${loc.event_title}</h1>
      
      <div class="event-meta-strip">
        <div class="event-meta-item"><i class="fa-solid fa-calendar-day" style="color: #38bdf8;"></i> <span>${dateFormatted}</span></div>
        <div class="event-meta-item"><i class="fa-solid fa-location-dot" style="color: #f43f5e;"></i> <span>${loc.venue_display_name}, ${loc.city_display_name}</span></div>
        <div class="event-meta-item"><i class="fa-solid fa-user-group" style="color: #a855f7;"></i> <span>Penyelenggara: ${event.organizer_name}</span></div>
      </div>

      <p style="color: #cbd5e1; line-height: 1.6; margin-top: 16px;">${loc.event_description}</p>

      <!-- Supply-Demand Bridge & Social Share Bar -->
      <div style="margin-top: 18px; padding-top: 16px; border-top: 1px solid rgba(203,213,225,0.2); display: flex; flex-direction: column; gap: 12px;">
        ${!isPastOrConcluded && event.resale_listing_enabled === true ? `
        <div style="background: rgba(21,54,91,0.72); border: 1px solid rgba(227,111,69,0.45); border-radius: 10px; padding: 14px 16px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
          <div style="flex: 1; min-width: 220px;">
            <div style="font-size: 13.5px; font-weight: 800; color: #FFFFFF;" data-i18n="share.supplyBannerTitle">${t('share.supplyBannerTitle', locale).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div>
            <div style="font-size: 12px; color: #CBD5E1; margin-top: 2px;" data-i18n="share.supplyBannerDesc">${t('share.supplyBannerDesc', locale).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div>
          </div>
          <a href="/deal/create?event=${encodeURIComponent(event.event_id || event.id)}&amp;utm_source=event_page&amp;utm_medium=cta&amp;utm_campaign=supply_bridge" data-gtm-sell-cta="1" data-event-id="${event.event_id || event.id}" class="btn btn-sm btn-primary" style="background:#E36F45; color:#FFFFFF; border:none; padding:9px 16px; border-radius:8px; font-weight:700; text-decoration:none; display:inline-flex; align-items:center; gap:6px; white-space:nowrap;">
            <i class="fa-solid fa-plus-circle"></i> <span data-i18n="share.supplyBannerCta">${t('share.supplyBannerCta', locale).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>
          </a>
        </div>` : ''}
        <div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center;">
          <button type="button" data-gtm-share="whatsapp" data-event-id="${event.event_id || event.id}" data-event-slug="${event.slug}" data-event-title="${String(event.canonical_name || '').replace(/"/g, '&quot;')}" style="background:#172333; color:#F3EBDD; border:1px solid rgba(203,213,225,0.28); border-radius:8px; padding:8px 12px; font-size:12px; font-weight:700; cursor:pointer; display:inline-flex; align-items:center; gap:6px;">
            <i class="fa-brands fa-whatsapp" style="color:#34D399;"></i> <span data-i18n="share.shareWa">${t('share.shareWa', locale).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>
          </button>
          <button type="button" data-gtm-share="x" data-event-id="${event.event_id || event.id}" data-event-slug="${event.slug}" data-event-title="${String(event.canonical_name || '').replace(/"/g, '&quot;')}" style="background:#172333; color:#F3EBDD; border:1px solid rgba(203,213,225,0.28); border-radius:8px; padding:8px 12px; font-size:12px; font-weight:700; cursor:pointer; display:inline-flex; align-items:center; gap:6px;">
            <i class="fa-brands fa-x-twitter"></i> <span data-i18n="share.shareX">${t('share.shareX', locale).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>
          </button>
          <button type="button" data-gtm-share="copy" data-event-id="${event.event_id || event.id}" data-event-slug="${event.slug}" data-event-title="${String(event.canonical_name || '').replace(/"/g, '&quot;')}" style="background:#172333; color:#CBD5E1; border:1px solid rgba(203,213,225,0.28); border-radius:8px; padding:8px 12px; font-size:12px; font-weight:700; cursor:pointer; display:inline-flex; align-items:center; gap:6px;">
            <i class="fa-solid fa-link"></i> <span data-copy-label="1" data-i18n="share.copyLink">${t('share.copyLink', locale).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>
          </button>
        </div>
      </div>
    </article>

    <!-- Section 1: Official Ticket Destination (Strictly Separated) -->
    <section>
      <h2 style="font-size: 18px; margin-bottom: 12px;"><i class="fa-solid fa-ticket"></i> <span data-i18n="events.officialTickets">Tiket Resmi (Kanal Pembelian Utama)</span></h2>
      ${officialTicketHtml}
      ${referenceHtml}
    </section>

    <!-- Section 1b: Official source attribution (compliance policy §6.3) -->
    <section style="margin-top: 16px;">
      <p style="font-size: 11px; line-height: 1.8; color: #94a3b8; background: #0b1120; border: 1px solid #1e293b; border-radius: 8px; padding: 12px 14px;">
        <strong style="color:#cbd5e1;">Atribusi sumber resmi.</strong>
        Data faktual event ini dihimpun dari kanal publik resmi penyelenggara dan platform ticketing primer terkait
        ${event.source_url ? `(<a href="${event.source_url}" target="_blank" rel="noopener noreferrer nofollow" style="color:#38bdf8;">sumber</a>)` : ''}
        ${event.verification_status ? `dan diverifikasi melalui kanal otoritatif resmi (status: ${event.verification_status}${event.verification_confidence ? `, keyakinan ${event.verification_confidence}%` : ''}).` : '.'}
        Tikum tidak menyalin materi promosi; hanya menyimpan nama event, jadwal, venue, kota, harga, tautan resmi, serta poster resmi dengan kredit penyelenggara.
      </p>
    </section>

    <!-- Transfer Tier Classification Card -->
    ${(() => {
      const tierInfo = classifyEventTransferTier(event);
      const isGreen = tierInfo.transfer_tier === TRANSFER_TIERS.GREEN_OFFICIAL_TRANSFER;
      const isYellow = tierInfo.transfer_tier === TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED;
      const isRed = tierInfo.transfer_tier === TRANSFER_TIERS.RED_NON_TRANSFERABLE_BLOCKED;
      const accent = isGreen ? '#10b981' : (isYellow ? '#f59e0b' : (isRed ? '#ef4444' : '#94a3b8'));
      const icon = isGreen ? 'fa-circle-check' : (isYellow ? 'fa-user-shield' : (isRed ? 'fa-ban' : 'fa-clock'));
      return `
      <section class="event-transfer-tier-card" data-transfer-tier="${tierInfo.transfer_tier}" style="margin-top:20px; padding:16px 18px; border-radius:12px; background:var(--surface-card, #161920); border:1px solid ${accent}; display:flex; gap:12px; align-items:flex-start;">
        <i class="fa-solid ${icon}" style="color:${accent}; font-size:20px; margin-top:2px; flex-shrink:0;" aria-hidden="true"></i>
        <div>
          <strong style="display:block; font-size:14.5px; color:var(--text-primary, #F2F0EC); margin-bottom:4px;">${tierInfo.transfer_tier_label}</strong>
          <p style="margin:0; font-size:13px; line-height:1.5; color:var(--text-muted, #CBD5E1);">${tierInfo.transfer_guidance_summary}</p>
        </div>
      </section>`;
    })()}

    <!-- Section 2: Tikum Secondary Resale Market -->
    <section style="margin-top: 30px;">
      <h2 style="font-size: 18px; margin-bottom: 12px;"><i class="fa-solid fa-shield-halved"></i> <span data-i18n="events.resaleInventory">Tiket Resale Terverifikasi (Pasar Sekunder Tikum)</span></h2>
      <div class="section-subtitle" style="font-size:12.5px; color:#94a3b8; margin-top:-6px; margin-bottom:12px;">Tiket resale terverifikasi dengan perlindungan transaksi melalui mitra pembayaran berizin BI &amp; opsi verifikasi di loket penukaran resmi.</div>
      ${resaleHtml}
    </section>

    <!-- Admission & Trust Protocol -->
    <section class="card" style="background: #0f172a; border-color: #1e293b; padding: 20px; margin-top: 30px; border-radius: 12px;">
      <h3 style="font-size: 16px; margin-bottom: 8px;"><i class="fa-solid fa-user-shield"></i> <span data-i18n="events.gateProtocol">${hasEventPic ? 'Protokol Verifikasi Gerbang (TIKUM PIC)' : 'Protokol Masuk &amp; Kebijakan Tiket'}</span></h3>
      <p style="font-size: 13px; color: #94a3b8; line-height: 1.6;">
        Tipe Tiket: <strong>${(event.admission_protocol && event.admission_protocol.type) || (event.metadata && event.metadata.admission_protocol && event.metadata.admission_protocol.type) || 'BARCODE_PLUS_ID'}</strong>. 
        ${(event.admission_protocol && event.admission_protocol.description) || (event.metadata && event.metadata.admission_protocol && event.metadata.admission_protocol.description) || (hasEventPic ? 'Verifikasi tiket digital dan fisik di gate acara bersama Event PIC Tikum.' : 'Verifikasi tiket elektronik dan kepatuhan identitas sesuai ketentuan resmi promotor dan penyedia tiket primer. Layanan PIC venue TIKUM belum dijadwalkan untuk event ini.')}
      </p>
      <div style="font-size: 11px; color: #64748b; margin-top: 6px; border-top: 1px solid #1e293b; padding-top: 6px;">
        <em>${(event.admission_protocol && event.admission_protocol.verification_disclaimer) || (event.metadata && event.metadata.admission_protocol && event.metadata.admission_protocol.verification_disclaimer) || (hasEventPic ? (isEn ? 'Physical gate verification validates ticket authenticity and possession, but does not replace direct promoter cryptographic validation.' : 'Verifikasi fisik gerbang memvalidasi kepemilikan dan integritas tiket, namun tidak menggantikan validasi kriptografis langsung dari promotor penerbit tiket.') : (isEn ? 'Tikum on-site PIC service is not currently scheduled for this event. Transfer and resale terms remain subject to official promoter policies.' : 'Layanan PIC lapangan TIKUM belum dijadwalkan untuk event ini. Ketentuan pemindahtanganan/resale sepenuhnya tunduk pada kebijakan promotor dan penyedia tiket resmi.'))}</em>
      </div>
    </section>

    ${(hasEventPic || activeListings.some(l => String(l.fulfillment_type).toUpperCase() === 'TIKUM_VENUE_PIC')) && !isRegularPicArea(event)
      ? `<p style="padding:12px; background:#24364D; border-inline-start:3px solid #E36F45;"><a href="/terms#pic-coverage-heading" style="color:#F3EBDD;" data-i18n="picCoverage.eventNote">${t('picCoverage.eventNote', locale).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a></p>` : ''}

    <!-- FAQ Section -->
    <section style="margin-top: 30px;">
      <h3 style="font-size: 18px; margin-bottom: 14px;"><i class="fa-solid fa-circle-question"></i> Tanya Jawab Seputar Event Ini</h3>
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px;">
        <div style="background: #0f172a; border: 1px solid #1e293b; padding: 16px; border-radius: 10px;">
          <h4 style="font-size: 13.5px; font-weight: 700; margin-bottom: 6px; color: #f8fafc;">Bagaimana perlindungan transaksi di TIKUM?</h4>
          <p style="font-size: 12.5px; color: #94a3b8; line-height: 1.5; margin: 0;">Setiap transaksi terlindungi melalui mitra pembayaran berizin BI dengan alur verifikasi di loket penukaran sampai wristband di tangan (untuk event Kuning-Loket). Keputusan resmi masuk venue tetap berada di tangan promotor/penyelenggara.</p>
        </div>
        <div style="background: #0f172a; border: 1px solid #1e293b; padding: 16px; border-radius: 10px;">
          <h4 style="font-size: 13.5px; font-weight: 700; margin-bottom: 6px; color: #f8fafc;">${isEn ? 'What is the role of Tikum on-site PIC staff?' : 'Bagaimana peran staf PIC Tikum di loket penukaran?'}</h4>
          <p style="font-size: 12.5px; color: #94a3b8; line-height: 1.5; margin: 0;">${isEn ? 'For events requiring Redemption-Window Lock (Jabodetabek & Bandung), Tikum Event PIC accompanies seller and buyer at the official redemption booth (H-2/H-1/show day) until the physical wristband is handed over. Seller ID scans are never shared with buyers.' : 'Pada event Kuning-Loket di Jabodetabek &amp; Bandung, PIC TIKUM mendampingi penjual &amp; pembeli langsung di loket penukaran resmi (H-2/H-1/pagi hari H) sampai wristband fisik diterima pembeli. Scan KTP penjual tidak dibagikan ke pembeli.'}</p>
        </div>
      </div>
    </section>

    <!-- Section 3: Related Events & Contextual Guides -->
    ${relatedHtml}
    ${guidesNavHtml}
  </main>

  ${renderFooterHtml(locale)}

  <script src="/js/gtm-funnel.js"></script>
  ${renderSharedFooterScripts()}

  <script>
    async function handleDemandSubmit(e, eventId) {
      e.preventDefault();
      const contactInput = document.getElementById('demandContact');
      const qtyInput = document.getElementById('demandQty');
      const maxPriceInput = document.getElementById('demandMaxPrice');
      const consentInput = document.getElementById('demandConsent');
      const feedback = document.getElementById('demandFeedback');

      const contact = contactInput ? contactInput.value.trim() : '';
      const qty = qtyInput ? qtyInput.value : 1;
      const maxPrice = maxPriceInput ? maxPriceInput.value.trim() : null;
      const consent = consentInput ? consentInput.checked : false;

      if (!consent) {
        feedback.style.display = 'block';
        feedback.style.background = '#fef2f2';
        feedback.style.border = '1px solid #fecaca';
        feedback.style.color = '#dc2626';
        feedback.innerText = 'Persetujuan dihubungi wajib dicentang sesuai UU Pelindungan Data Pribadi.';
        return;
      }

      try {
        const attr = (window.TikumGtm && typeof window.TikumGtm.getAttribution === 'function') ? window.TikumGtm.getAttribution() : {};
        const res = await fetch('/api/discovery/demand', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventId,
            contact,
            qty,
            maxPrice,
            consent,
            utm_source: attr.utm_source || null,
            utm_medium: attr.utm_medium || null,
            utm_campaign: attr.utm_campaign || null,
            referrer_path: attr.referrer_path || null
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          if (window.TikumGtm) window.TikumGtm.track('WAITLIST_SUBMITTED', eventId, { channel: 'event_page_demand' });
          feedback.style.display = 'block';
          feedback.style.background = '#ecfdf5';
          feedback.style.border = '1px solid #a7f3d0';
          feedback.style.color = '#059669';
          feedback.innerHTML = '<i class="fa-solid fa-check-circle"></i> ' + (data.message || 'Permintaan dicatat! Kami akan menghubungi Anda segera setelah tiket terverifikasi tersedia.');
          contactInput.value = '';
          if (maxPriceInput) maxPriceInput.value = '';
        } else {
          feedback.style.display = 'block';
          feedback.style.background = '#fef2f2';
          feedback.style.border = '1px solid #fecaca';
          feedback.style.color = '#dc2626';
          feedback.innerText = data.error || 'Gagal mendaftar waitlist.';
        }
      } catch (err) {
        feedback.style.display = 'block';
        feedback.style.background = '#fef2f2';
        feedback.style.border = '1px solid #fecaca';
        feedback.style.color = '#dc2626';
        feedback.innerText = 'Terjadi gangguan koneksi. Silakan coba kembali.';
      }
    }

    (async function checkEventListingsOwnership() {
      try {
        if (!${Boolean(signedIn)} || !document.querySelector('.listing-action-cta')) return;
        const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
        if (!res.ok) return;
        const data = await res.json();
        const userId = data.user?.id;
        if (!userId) return;
        document.querySelectorAll('.listing-action-cta').forEach(el => {
          const sellerId = el.getAttribute('data-seller-id');
          const listingId = el.getAttribute('data-listing-id');
          if (sellerId && sellerId === userId) {
            el.textContent = '';
            const wrap = document.createElement('div');
            wrap.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
            const badge = document.createElement('span');
            badge.className = 'badge badge-warning';
            badge.style.cssText = 'font-size:11px; font-weight:700;';
            badge.innerHTML = '<i class="fa-solid fa-store"></i> Ini Listing Anda (Mode Penjual)';
            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'btn btn-sm btn-secondary';
            copyBtn.style.cssText = 'font-size:12px; font-weight:600; cursor:pointer;';
            copyBtn.innerHTML = '<i class="fa-solid fa-copy"></i> Salin Link untuk Pembeli';
            copyBtn.addEventListener('click', () => {
              navigator.clipboard.writeText(window.location.origin + '/deal/' + listingId);
              alert('Link Deal Room untuk pembeli berhasil disalin!');
            });
            wrap.appendChild(badge);
            wrap.appendChild(copyBtn);
            el.appendChild(wrap);
          }
        });
      } catch (_) {}
    })();
  </script>

  <!-- TIKUM Left Sidebar Drawer (shared behaviour with the homepage) -->
  <aside id="tikum-left-sidebar" class="store-drawer" role="dialog" aria-modal="true" aria-label="Menu TIKUM">
    <div class="store-drawer-backdrop"></div>
    <div class="store-drawer-panel">
      <div class="store-drawer-head">
        <a class="store-drawer-logo" href="${activeLocale !== 'id' ? `/?lang=${encodeURIComponent(localeMeta.bcp47)}` : '/'}" aria-label="TIKUM"><img src="/images/tikum-horizontal-light.svg" width="112" height="32" alt="TIKUM"></a>
        <button type="button" id="tikum-drawer-close" class="store-drawer-close" aria-label="${t('accessibility.closeModalAria', activeLocale, 'Close menu')}">✕</button>
      </div>
      <nav class="store-drawer-nav" aria-label="Navigasi utama">
        <a class="store-nav-item" href="${activeLocale !== 'id' ? `/?lang=${encodeURIComponent(localeMeta.bcp47)}` : '/'}"><svg class="store-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 16.5 14"/></svg><span data-i18n="nav.events">${t('nav.events', activeLocale)}</span></a>
        <a class="store-nav-item store-nav-accent" href="/deal/create${activeLocale !== 'id' ? `?lang=${encodeURIComponent(localeMeta.bcp47)}` : ''}"><svg class="store-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg><span data-i18n="nav.sellTicket">${t('nav.sellTicket', activeLocale)}</span></a>
        <a class="store-nav-item" href="/login${activeLocale !== 'id' ? `?lang=${encodeURIComponent(localeMeta.bcp47)}` : ''}"><svg class="store-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg><span data-i18n="nav.account">${t('nav.account', activeLocale)}</span></a>
        <a class="store-nav-item" href="/cara-kerja${activeLocale !== 'id' ? `?lang=${encodeURIComponent(localeMeta.bcp47)}` : ''}"><svg class="store-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg><span data-i18n="footer.how">${t('footer.how', activeLocale)}</span></a>
        <a class="store-nav-item" href="/faq${activeLocale !== 'id' ? `?lang=${encodeURIComponent(localeMeta.bcp47)}` : ''}"><svg class="store-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg><span data-i18n="footer.faq">${t('footer.faq', activeLocale)}</span></a>
      </nav>
      <div class="store-drawer-footer">${quickLanguages}
        <label class="store-lang-field" for="tikum-drawer-lang"><span class="store-lang-label">Bahasa / Language</span>${renderLocaleSelect('tikum-drawer-lang', activeLocale, 'store-lang-select')}</label>
        <button type="button" class="store-theme-toggle" data-store-theme aria-label="${activeLocale === 'id' ? 'Ganti tema terang atau gelap' : 'Toggle light or dark theme'}"><span aria-hidden="true" data-theme-icon>☀</span> <span data-theme-label>${activeLocale === 'id' ? 'Gelap' : 'Dark'}</span></button>
        <p>TIKUM · ${activeLocale === 'id' ? 'Harga wajar, aman sampai venue' : 'Fair prices, safe until the venue'}</p>
      </div>
    </div>
  </aside>
  <script src="/js/i18n.js" defer></script>
  <script src="/js/storefront-drawer.js" defer></script>
</body>
</html>`;
  }
}

module.exports = {
  EventSEOService
};

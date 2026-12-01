'use strict';

/**
 * TIKUM Admin GTM Command & Supply-Demand Matcher Router
 * Mounted under /api/admin/gtm (protected by requireAdminIdentity + requireAdmin).
 *
 * Endpoints:
 * - GET /api/admin/gtm/overview
 * - GET /api/admin/gtm/waitlist-export.csv
 * - GET /api/admin/gtm/social-kit/:eventId
 */

const express = require('express');
const router = express.Router();

const { state } = require('../database');
const { requireAdmin } = require('../middleware/auth');
const { getMarketplaceRepository, isProductionRuntime } = require('../storage');
const { canonicalRegistry } = require('../discovery/CanonicalEventRegistry');
const hygiene = require('../discovery/CatalogHygienePolicy');
const WaitlistDispatchRepository = require('../storage/WaitlistDispatchRepository');
const GtmFunnelRepository = require('../storage/GtmFunnelRepository');

const DEMO_SEED_LISTING_IDS = new Set(['list-demo-1', 'list-demo-pestapora']);
const ACTIVE_LISTING_STATUSES = new Set(['ACTIVE', 'APPROVED_PRELAUNCH', 'PENDING_VERIFICATION']);

router.use(requireAdmin);

function mergeUniqueById(primary = [], secondary = []) {
  const map = new Map();
  for (const item of primary) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const item of secondary) {
    if (item && item.id && !map.has(item.id)) map.set(item.id, item);
  }
  return Array.from(map.values());
}

async function loadListingsSafe() {
  const isProd = isProductionRuntime();
  const repo = getMarketplaceRepository();
  const repoListings = (repo && typeof repo.listAllListings === 'function')
    ? await repo.listAllListings(1000)
    : [];
  const stateListings = isProd
    ? (state.listings || []).filter(l => !DEMO_SEED_LISTING_IDS.has(l.id))
    : (state.listings || []);
  return mergeUniqueById(repoListings, stateListings);
}

function getEligibleActiveEvents() {
  const todayWib = hygiene.getTodayWibIso();
  const rawEvents = [
    ...(canonicalRegistry && typeof canonicalRegistry.getAllEvents === 'function' ? canonicalRegistry.getAllEvents() : []),
    ...(state.events || [])
  ];
  const deduped = new Map();
  for (const ev of rawEvents) {
    const eid = ev && (ev.id || ev.event_id);
    if (!eid) continue;
    if (!hygiene.isEligibleForActiveResale(ev, todayWib)) continue;
    if (!deduped.has(eid)) {
      deduped.set(eid, ev);
    }
  }
  return deduped;
}

function classifyGapStatus(waitlistCount, activeListingCount) {
  if (waitlistCount > 0 && activeListingCount === 0) return 'NEED_SUPPLY';
  if (waitlistCount > 0 && activeListingCount > 0) return 'READY_TO_MATCH';
  if (waitlistCount === 0 && activeListingCount > 0) return 'NEED_DEMAND';
  return 'IDLE';
}

function sanitizeCsvCell(val) {
  if (val === null || val === undefined) return '""';
  let str = String(val).replace(/\r\n|\r|\n/g, ' ');
  // Prevent CSV formula injection (=, +, -, @, leading tab/CR) even after leading spaces
  if (/^\s*[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function buildWaOutreachUrl({ title, city, date, eventId, waitlistCount, activeListingCount }) {
  const sellLink = `https://tikum.app/deal/create?event=${encodeURIComponent(eventId)}&utm_source=admin_outreach&utm_medium=whatsapp&utm_campaign=supply_match`;
  const msg = waitlistCount > 0 && activeListingCount === 0
    ? `Halo! Di TIKUM sedang ada ${waitlistCount} pembeli waitlist mencari tiket "${title}" (${city}, ${date || 'TBA'}). Punya tiket batal dipakai? Titip jual aman Rp 0 listing (maks markup +30%): ${sellLink}`
    : `Update TIKUM untuk "${title}" (${city}, ${date || 'TBA'}): ${activeListingCount} listing aktif & ${waitlistCount} waitlist. Kelola atau titip jual aman di: ${sellLink}`;
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

/**
 * GET /api/admin/gtm/overview
 */
router.get('/overview', async (req, res) => {
  try {
    const daysParam = Math.max(1, Math.min(90, parseInt(req.query.days, 10) || 30));
    const [listings, waitlistRows, funnelEvents30d] = await Promise.all([
      loadListingsSafe(),
      WaitlistDispatchRepository.listWaitlistRows({ limit: 2000 }),
      GtmFunnelRepository.listFunnelEvents(Math.max(30, daysParam))
    ]);

    const nowMs = Date.now();
    const cutoff7d = nowMs - 7 * 86400000;
    const cutoffSelected = nowMs - daysParam * 86400000;

    const funnelEvents7d = funnelEvents30d.filter(ev => new Date(ev.created_at).getTime() >= cutoff7d);
    const funnelEventsSelected = funnelEvents30d.filter(ev => new Date(ev.created_at).getTime() >= cutoffSelected);

    const countByType = (events) => {
      const counts = {};
      for (const t of GtmFunnelRepository.ALLOWED_EVENT_TYPES) counts[t] = 0;
      for (const ev of events) {
        const key = String(ev.event_type || '').toUpperCase();
        counts[key] = (counts[key] || 0) + 1;
      }
      return counts;
    };

    // Top 5 UTM sources combining funnel events (in window) + active waitlist rows
    const utmMap = new Map();
    const ensureUtmBucket = (src) => {
      const clean = src ? String(src).trim() : '(direct)';
      if (!utmMap.has(clean)) {
        utmMap.set(clean, { source: clean, funnel_count: 0, waitlist_count: 0, total: 0 });
      }
      return utmMap.get(clean);
    };
    for (const ev of funnelEventsSelected) {
      if (!ev.utm_source) continue;
      const b = ensureUtmBucket(ev.utm_source);
      b.funnel_count += 1;
      b.total += 1;
    }
    for (const wl of waitlistRows) {
      if (!wl.utm_source) continue;
      const b = ensureUtmBucket(wl.utm_source);
      b.waitlist_count += 1;
      b.total += 1;
    }
    const topUtmSources = Array.from(utmMap.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    // Group active listings and waitlist rows by event_id
    const activeListings = listings.filter(l => ACTIVE_LISTING_STATUSES.has(String(l.status || '').toUpperCase()));
    const listingsByEvent = new Map();
    for (const l of activeListings) {
      const eid = l.canonical_event_id || l.event_id;
      if (!eid) continue;
      listingsByEvent.set(eid, (listingsByEvent.get(eid) || 0) + 1);
    }

    const waitlistByEvent = new Map();
    for (const w of waitlistRows) {
      const eid = w.event_id;
      if (!eid) continue;
      if (!waitlistByEvent.has(eid)) {
        waitlistByEvent.set(eid, {
          event_title: w.event_title || eid,
          count: 0,
          total_tickets: 0,
          recent_waitlist: []
        });
      }
      const bucket = waitlistByEvent.get(eid);
      bucket.count += 1;
      bucket.total_tickets += Number(w.quantity || 1);
      if (bucket.recent_waitlist.length < 5) {
        bucket.recent_waitlist.push({
          id: w.id,
          contact_whatsapp_masked: WaitlistDispatchRepository.maskWhatsApp(w.contact_whatsapp),
          quantity: Number(w.quantity || 1),
          seat_preference: w.seat_preference || null,
          max_budget_idr: w.max_budget_idr ? Number(w.max_budget_idr) : null,
          utm_source: w.utm_source || null,
          updated_at: w.updated_at || w.created_at
        });
      }
    }

    const eligibleEvents = getEligibleActiveEvents();
    const matrixIds = new Set([
      ...eligibleEvents.keys(),
      ...waitlistByEvent.keys(),
      ...listingsByEvent.keys()
    ]);

    const gapMatrix = [];
    for (const eid of matrixIds) {
      const ev = eligibleEvents.get(eid) ||
        (canonicalRegistry.getEventById ? canonicalRegistry.getEventById(eid) : null) ||
        (state.events || []).find(e => e.id === eid || e.event_id === eid) ||
        null;
      const wlBucket = waitlistByEvent.get(eid);
      const waitlistCount = wlBucket ? wlBucket.count : 0;
      const totalTicketsRequested = wlBucket ? wlBucket.total_tickets : 0;
      const activeListingCount = listingsByEvent.get(eid) || 0;

      // Skip inactive historical events unless they have current waitlist or active listing activity
      if (!eligibleEvents.has(eid) && waitlistCount === 0 && activeListingCount === 0) continue;

      const cov = ev ? hygiene.classifyEventCoverage(ev) : { cityDisplay: 'Indonesia', isRegularPicArea: false };
      const title = (ev && (ev.canonical_name || ev.title || ev.name)) || (wlBucket && wlBucket.event_title) || eid;
      const date = (ev && (ev.start_date || ev.date)) || null;
      const slug = (ev && ev.slug) || eid;
      const gapStatus = classifyGapStatus(waitlistCount, activeListingCount);

      gapMatrix.push({
        event_id: eid,
        slug,
        title,
        city: cov.cityDisplay || '-',
        date,
        is_pic_area: Boolean(cov.isRegularPicArea),
        waitlist_count: waitlistCount,
        total_tickets_requested: totalTicketsRequested,
        active_listing_count: activeListingCount,
        gap_score: waitlistCount - activeListingCount,
        gap_status: gapStatus,
        wa_outreach_url: buildWaOutreachUrl({
          title,
          city: cov.cityDisplay || 'Indonesia',
          date,
          eventId: eid,
          waitlistCount,
          activeListingCount
        }),
        recent_waitlist: wlBucket ? wlBucket.recent_waitlist : []
      });
    }

    const statusPriority = { NEED_SUPPLY: 0, READY_TO_MATCH: 1, NEED_DEMAND: 2, IDLE: 3 };
    gapMatrix.sort((a, b) => {
      const pDiff = statusPriority[a.gap_status] - statusPriority[b.gap_status];
      if (pDiff !== 0) return pDiff;
      if (b.waitlist_count !== a.waitlist_count) return b.waitlist_count - a.waitlist_count;
      return String(a.date || '9999-99-99').localeCompare(String(b.date || '9999-99-99'));
    });

    return res.status(200).json({
      ok: true,
      gtm_migration_pending: Boolean(funnelEvents30d.migrationPending),
      window_days: daysParam,
      kpis: {
        total_waitlist: waitlistRows.length,
        total_active_listings: activeListings.length,
        total_funnel_events_7d: funnelEvents7d.length,
        total_funnel_events_30d: funnelEvents30d.length,
        total_funnel_events: funnelEventsSelected.length,
        need_supply_events: gapMatrix.filter(r => r.gap_status === 'NEED_SUPPLY').length,
        ready_to_match_events: gapMatrix.filter(r => r.gap_status === 'READY_TO_MATCH').length,
        funnel_by_type_7d: countByType(funnelEvents7d),
        funnel_by_type_30d: countByType(funnelEvents30d)
      },
      top_utm_sources: topUtmSources,
      gap_matrix: gapMatrix
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      code: 'GTM_OVERVIEW_ERROR',
      error: err.message || 'Failed to load GTM overview'
    });
  }
});

/**
 * GET /api/admin/gtm/waitlist-export.csv
 * Exports active waitlist + UTM columns with CSV formula-injection protection.
 */
router.get('/waitlist-export.csv', async (req, res) => {
  try {
    const rows = await WaitlistDispatchRepository.listWaitlistRows({ limit: 10000 });
    const headers = [
      'id',
      'event_id',
      'event_title',
      'contact_whatsapp',
      'quantity',
      'seat_preference',
      'max_budget_idr',
      'locale',
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'referrer_path',
      'status',
      'created_at',
      'updated_at'
    ];

    const lines = [headers.join(',')];
    for (const r of rows) {
      lines.push([
        sanitizeCsvCell(r.id),
        sanitizeCsvCell(r.event_id),
        sanitizeCsvCell(r.event_title),
        sanitizeCsvCell(r.contact_whatsapp),
        sanitizeCsvCell(r.quantity),
        sanitizeCsvCell(r.seat_preference || ''),
        sanitizeCsvCell(r.max_budget_idr !== null && r.max_budget_idr !== undefined ? r.max_budget_idr : ''),
        sanitizeCsvCell(r.locale || 'id'),
        sanitizeCsvCell(r.utm_source || ''),
        sanitizeCsvCell(r.utm_medium || ''),
        sanitizeCsvCell(r.utm_campaign || ''),
        sanitizeCsvCell(r.referrer_path || ''),
        sanitizeCsvCell(r.status || 'ACTIVE'),
        sanitizeCsvCell(r.created_at || ''),
        sanitizeCsvCell(r.updated_at || '')
      ].join(','));
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="tikum-waitlist-utm-export.csv"');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(lines.join('\r\n'));
  } catch (err) {
    return res.status(500).json({
      ok: false,
      code: 'GTM_EXPORT_ERROR',
      error: err.message || 'Failed to export waitlist CSV'
    });
  }
});

/**
 * GET /api/admin/gtm/social-kit/:eventId
 * Returns 3 grounded, human-written copy templates (X, WhatsApp Group, IG/TikTok)
 * with canonical UTM-tagged links and official TIKUM policy guardrails.
 */
router.get('/social-kit/:eventId', async (req, res) => {
  try {
    const rawId = String(req.params.eventId || '').trim();
    if (!rawId) {
      return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: 'eventId is required' });
    }

    const ev = (canonicalRegistry && (canonicalRegistry.getEventById(rawId) || canonicalRegistry.getEventBySlug(rawId))) ||
      (state.events || []).find(e => e.id === rawId || e.event_id === rawId || e.slug === rawId) ||
      null;

    if (!ev) {
      return res.status(404).json({ ok: false, code: 'EVENT_NOT_FOUND', error: 'Event not found' });
    }

    const [listings, waitlistRows] = await Promise.all([
      loadListingsSafe(),
      WaitlistDispatchRepository.listWaitlistRows({ limit: 2000 })
    ]);

    const eid = ev.event_id || ev.id || rawId;
    const slug = ev.slug || eid;
    const title = ev.canonical_name || ev.title || ev.name || eid;
    const date = ev.start_date || ev.date || 'TBA';
    const venue = ev.venue_name || ev.venue || '';
    const city = ev.city || ev.venue_city || 'Indonesia';
    const cov = hygiene.classifyEventCoverage(ev);
    const activeListings = listings.filter(l =>
      (l.event_id === eid || l.canonical_event_id === eid) &&
      ACTIVE_LISTING_STATUSES.has(String(l.status || '').toUpperCase())
    ).length;
    const waitlistCount = waitlistRows.filter(w => w.event_id === eid).length;

    const picLine = cov.isRegularPicArea
      ? 'Area Jabodetabek/Bandung mendukung opsi pendampingan PIC Venue di gerbang (9%) atau Transfer Mandiri (6%).'
      : 'Menggunakan mekanisme Transfer Mandiri (6%, min Rp35rb, maks Rp300rb) dengan dana ditahan oleh platform hingga serah terima terkonfirmasi.';

    const eventUrlX = `https://tikum.app/events/${encodeURIComponent(slug)}?utm_source=x&utm_medium=social&utm_campaign=gtm_launch`;
    const eventUrlWa = `https://tikum.app/events/${encodeURIComponent(slug)}?utm_source=whatsapp&utm_medium=community&utm_campaign=gtm_launch`;
    const sellUrlWa = `https://tikum.app/deal/create?event=${encodeURIComponent(eid)}&utm_source=whatsapp&utm_medium=community&utm_campaign=supply_bridge`;
    const eventUrlIg = `https://tikum.app/events/${encodeURIComponent(slug)}?utm_source=instagram&utm_medium=social&utm_campaign=gtm_launch`;
    const calcUrlIg = `https://tikum.app/kalkulator-harga-tiket?utm_source=instagram&utm_medium=social&utm_campaign=anti_calo`;

    const demandLine = waitlistCount > 0
      ? `Saat ini ada ${waitlistCount} peminat waitlist yang menunggu tiket untuk acara ini.`
      : 'Pembeli sudah bisa masuk daftar tunggu notifikasi atau memantau ketersediaan.';
    const officialPriceHint = (Number(ev.min_price) >= 500000)
      ? `Harga rilis resmi mulai Rp ${Number(ev.min_price).toLocaleString('id-ID')}.`
      : '';

    const templates = {
      x_twitter: {
        label: 'X / Twitter Thread Starter',
        url: eventUrlX,
        text: [
          `Yang lagi cari atau batal nonton ${title} (${city}${venue ? `, ${venue}` : ''} · ${date}): jangan ambil risiko transfer langsung tanpa perlindungan.`,
          officialPriceHint,
          `Di TIKUM: pasang listing Rp 0, batas markup anti-calo maks +30% dari face value, dan dana ditahan sistem hingga serah terima. ${demandLine}`,
          `Cek halaman event & daftar tunggu / titip jual aman: ${eventUrlX}`
        ].filter(Boolean).join('\n\n')
      },
      whatsapp_group: {
        label: 'Grup WhatsApp Komunitas / Fandom',
        url: eventUrlWa,
        text: [
          `Halo teman-teman, info buat yang lagi cari tiket atau batal hadir di *${title}* (${date} — ${venue ? `${venue}, ` : ''}${city}):`,
          `${demandLine} (${activeListings} listing aktif saat ini).`,
          `Kalau punya tiket resmi yang mau dilepas aman tanpa ribet nego calo, bisa titip listing gratis (Rp 0 biaya pasang, batas wajar maks +30%): ${sellUrlWa}`,
          `${picLine}`,
          `Halaman resmi event & waitlist TIKUM: ${eventUrlWa}`
        ].join('\n\n')
      },
      instagram_tiktok: {
        label: 'Caption Instagram / TikTok',
        url: eventUrlIg,
        text: [
          `Mau jual atau cari tiket ${title} (${date}, ${city}) tanpa ketipu calo atau harga tembak?`,
          `Cek dulu kewajaran harga tawaran penjual pakai Kalkulator Anti-Calo TIKUM — maksimal markup +30% dari harga resmi & biaya transparan (6% Transfer Mandiri / 9% PIC Venue Jabodetabek-Bandung).`,
          `Link event & waitlist: ${eventUrlIg}`,
          `Kalkulator harga wajar: ${calcUrlIg}`
        ].join('\n\n')
      }
    };

    return res.status(200).json({
      ok: true,
      event: {
        event_id: eid,
        slug,
        title,
        date,
        venue,
        city,
        is_pic_area: cov.isRegularPicArea,
        waitlist_count: waitlistCount,
        active_listing_count: activeListings
      },
      templates
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      code: 'SOCIAL_KIT_ERROR',
      error: err.message || 'Failed to generate social kit'
    });
  }
});

module.exports = router;

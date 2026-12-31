const sidebarStorefront = require('../ui/sidebarStorefront');
/**
 * ARGUS Discovery Router (Epic: Event Discovery & SEO Engine)
 * 
 * Delivers:
 * - Public SSR Landing Pages (/events, /events/:slug, /events/city/:city)
 * - Public Discovery REST APIs (/api/discovery/events, /api/discovery/demand)
 * - Ingestion & Admin Control Center APIs
 */

const express = require('express');
const multer = require('multer');
const router = express.Router();
const { SessionStore } = require('../services/sessionStore');
const { canonicalRegistry } = require('./CanonicalEventRegistry');
const { ingestionPipeline } = require('./EventIngestionPipeline');
const { sourceRegistry } = require('./SourceRegistry');
const { demandCapture } = require('./DemandCaptureService');
const { AdminEventControlService } = require('./AdminEventControlService');
const { EventNormalizationService } = require('./EventNormalizationService');
const { EventDeduplicationService } = require('./EventDeduplicationService');
const { EventSEOService } = require('./EventSEOService');
const { attachLocalization } = require('./EventLocalizationService');
const { ListingService } = require('../services/listingService');
const { apmiPromoterRegistry } = require('./ApmiPromoterRegistry');
const { promoterRegistry, PROMOTER_STATUS, PROMOTER_AUTHORITY } = require('./PromoterDiscoveryRegistry');
const { PromoterImportService, MAX_CSV_BYTES } = require('./PromoterImportService');
const { discoverySignalService, SIGNAL_STATUS } = require('./EventDiscoverySignalService');
const { state, recordAuditLog } = require('../database');
const { renderFooterHtml } = require('../config/businessProfile');
const {
  HEADER_VARIANTS,
  renderSharedHeadAssets,
  renderSharedFooterScripts,
  renderSharedHeader,
  resolveRequestLocale: resolveSharedLocale
} = require('../ui/sharedHeader');
const { t, formatCurrency } = require('../i18n');
const { cityRegistry, CityRegistry } = require('./CityRegistry');
const { eventPolicyRegistry, POLICY_STATUS, RISK_TIER, PRIMARY_PARTNER } = require('./EventPolicyRegistry');
const { EventLifecycleService } = require('./EventLifecycleService');
const { PrimaryEventScannerService } = require('./PrimaryEventScannerService');
const { SeoBlogEngine } = require('../blog/SeoBlogEngine');

function resolveRequestLocale(req) {
  return resolveSharedLocale(req);
}

function esc(v) {
  return String(v || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
const { PopularityEngine } = require('./PopularityEngine');
const { EventTemporalLifecycleEngine, LIFECYCLE_STATUS, HOMEPAGE_EVENT_GRACE_DAYS } = require('./EventTemporalLifecycleEngine');
const { EventDateForensicsEngine, AUDIT_WINDOW, PUBLICATION_STATES } = require('./EventDateForensicsEngine');
const { inventoryReconciliationService } = require('./EventInventoryReconciliationService');
const { EventVisualProvenanceService } = require('./EventVisualProvenanceService');
const crypto = require('crypto');
const { getCatalogRepository } = require('./repository');
const { SourceToDatabaseAuditService } = require('./SourceToDatabaseAuditService');
const { requireAdminApiKey } = require('../middleware/adminApiKeyAuth');
const { CuratedCatalogPolicy, OFFICIAL_MIN_TICKET_PRICE } = require('./CuratedCatalogPolicy');
const { requireCronBearer, requireOperationalClock } = require('../middleware/cronAuthorization');

// Apply before every route: aliases must have the same fail-closed boundary.
const protectedCronPaths = [
  '/api/discovery/lifecycle/cron', '/api/cron/lifecycle',
  '/api/cron/discovery-sync', '/api/discovery/cron/sync',
  '/api/discovery/jobs/chunked-sync', '/api/cron/discovery-chunked-sync',
  '/api/discovery/jobs/targeted-sync', '/api/cron/targeted-imminent-sync',
  '/api/discovery/cron/catalog-refresh', '/api/cron/catalog-refresh'
];
router.use(protectedCronPaths, requireCronBearer, requireOperationalClock);
router.use('/api/discovery/admin/run-sync', requireDiscoveryAdmin, requireOperationalClock);

// ==========================================
// PROMOTER IMPORT ADMIN GUARD & CSV UPLOAD
// Admin-only surface for the promoter registry workflow (never public).
// ==========================================

function resolveDiscoveryActor(req) {
  const authHeader = req.header ? (req.header('authorization') || req.header('x-session-token')) : null;
  let token = null;
  if (authHeader) {
    token = authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : authHeader.trim();
  }

  if (token) {
    const session = SessionStore.findSession(token) ||
      (state.sessions || []).find(s => s.session_token === token && new Date(s.expires_at) > new Date() && !s.revoked);
    if (session) {
      const user = (state.users || []).find(u => u.id === session.user_id) || { id: session.user_id, role: session.role };
      if (user) return user;
    }
  }

  // Test mode only: allow x-user-id / explicit admin_id actor selection (no production spoofing)
  if (process.env.NODE_ENV === 'test') {
    const candidateId = (req.header ? req.header('x-user-id') : null) || req.body?.admin_id || req.body?.officerId;
    if (candidateId) {
      const user = (state.users || []).find(u => u.id === candidateId);
      if (user) return user;
    }
  }

  return null;
}

function requireDiscoveryAdmin(req, res, next) {
  return require('../middleware/adminSecurity').requireAdminIdentity(req, res, () => {
    req.adminUser = req.user;
    next();
  });
}

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_CSV_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    const name = (file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    const okExt = name.endsWith('.csv');
    const okMime = ['text/csv', 'application/csv', 'application/vnd.ms-excel', 'text/plain', 'application/octet-stream'].includes(mime);
    if (okExt || okMime) return cb(null, true);
    const err = new Error('Only .csv files are accepted');
    err.code = 'INVALID_FILE_TYPE';
    return cb(err);
  }
}).single('file');

function optionalCsvUpload(req, res, next) {
  const contentType = req.headers['content-type'] || '';
  if (contentType.includes('multipart/form-data')) {
    return csvUpload(req, res, (err) => {
      if (err) {
        const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
        const message = err.code === 'LIMIT_FILE_SIZE' ? `CSV exceeds maximum size of ${MAX_CSV_BYTES} bytes` : err.message;
        return res.status(status).json({ error: message, code: err.code || 'UPLOAD_ERROR' });
      }
      return next();
    });
  }
  return next();
}

/**
 * Helper to get active marketplace listings for a canonical event.
 */
function getActiveResaleListings(eventId) {
  try {
    return ListingService.getActiveListings(eventId) || [];
  } catch (err) {
    // Fallback directly to state.listings if ListingService throws
    return (state.listings || []).filter(l => l.event_id === eventId && l.status === 'ACTIVE');
  }
}

// Ensure in-memory canonical registry is hydrated from repository (Postgres or fallback)
const { ensureCatalogHydrated } = require('./ensureCatalogHydrated');
async function ensureRegistryHydrated(req, res, next) {
  const needsHydration = canonicalRegistry.getAllEvents().length === 0 ||
    (!canonicalRegistry._hydratedFromRepo && Boolean(process.env.TARGET_DATABASE_URL || process.env.DATABASE_URL) && process.env.NODE_ENV !== 'test');
  if (needsHydration) {
    try {
      await ensureCatalogHydrated();
    } catch (_) { }
  }
  next();
}

router.use('/events', ensureRegistryHydrated);
router.use('/api/events', ensureRegistryHydrated);
router.use('/api/discovery', ensureRegistryHydrated);

// ==========================================
// 1. PUBLIC SSR SEO LANDING PAGES
// ==========================================

/**
 * GET /events/archive
 * Concluded & Preserved Historical Events Archive Hub
 */
router.get('/events/archive', (req, res) => {
  const { q, city, category } = req.query;
  const locale = resolveRequestLocale(req);
  const isEn = locale === 'en';
  const now = new Date();
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=1200');
  res.setHeader('Vary', 'Cookie, Accept-Language');

  let allEvents = canonicalRegistry.getAllEvents().filter(e => {
    const evStatus = (e.status || '').toUpperCase();
    const evLifecycle = (e.lifecycle_status || '').toUpperCase();
    if (evStatus === 'CANCELLED' || evStatus === 'DIBATALKAN' || evLifecycle === 'CANCELLED') return false;
    const isPast = EventTemporalLifecycleEngine.isEventExpired(e, now) ||
      ['PAST', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evLifecycle) ||
      ['PAST', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evStatus) ||
      e.archive_status === 'ARCHIVED';
    return isPast;
  });

  if (q && q.trim()) {
    const term = q.toLowerCase().trim();
    allEvents = allEvents.filter(e =>
      (e.canonical_name || '').toLowerCase().includes(term) ||
      (e.venue_name || '').toLowerCase().includes(term) ||
      (e.city || '').toLowerCase().includes(term)
    );
  }

  if (city && city.trim()) {
    const cTerm = city.toLowerCase().trim();
    allEvents = allEvents.filter(e => (e.city || '').toLowerCase().includes(cTerm));
  }

  if (category && category.trim()) {
    const catTerm = category.toUpperCase().trim();
    allEvents = allEvents.filter(e => (e.event_type || e.category || '').toUpperCase() === catTerm);
  }

  // Deduplicate and enrich images
  allEvents = deduplicateAndEnrichPublicEvents(allEvents);

  // Sort descending by date (most recent first)
  allEvents.sort((a, b) => (b.start_date || '0000-00-00').localeCompare(a.start_date || '0000-00-00'));

  const itemsHtml = allEvents.map(e => {
    const hasVerifiedImg = Boolean(e.image_url && e.is_fallback_image !== true && e.image_status !== 'FALLBACK' && e.image_status !== 'BROKEN');
    const altText = `${e.canonical_name} — ${e.venue_name}, ${e.city}`.replace(/"/g, '&quot;');
    const officialUrl = e.official_ticket_url || e.official_event_url || e.source_url || null;

    return `
      <div class="event-card-item event-archived-item" data-event-id="${e.event_id}" style="background:#131d31; border:1px solid #1e293b; border-radius:10px; padding:20px; display:flex; flex-direction:column; justify-content:space-between; overflow:hidden; opacity:0.92;">
        <div>
          <div class="catalog-card-media" style="position:relative; height:168px; margin:-20px -20px 14px -20px; border-bottom:1px solid #1e293b; overflow:hidden; background:#0b1120;">
            ${hasVerifiedImg ? `
              <img src="${e.image_url}" alt="${altText}" loading="lazy" decoding="async" style="width:100%; height:100%; object-fit:cover; display:block; filter:grayscale(25%);" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" />
            ` : ''}
            <div class="catalog-card-fallback" style="display:${hasVerifiedImg ? 'none' : 'flex'}; width:100%; height:100%; align-items:center; justify-content:center; flex-direction:column; gap:6px; background:linear-gradient(145deg,#131d31,#0b1120); color:#94a3b8; font-size:12px; padding:12px; text-align:center;">
              <i class="fa-solid fa-calendar-check" style="font-size:20px; color:#64748b;"></i>
              <span style="font-weight:600; color:#cbd5e1;">Arsip Event Selesai</span>
              <span style="font-size:11px; color:#64748b;">Terverifikasi via Sumber Resmi</span>
            </div>
            <div style="position:absolute; top:10px; right:10px; background:rgba(15,23,42,0.85); border:1px solid #334155; border-radius:6px; padding:4px 8px; font-size:11px; color:#94a3b8; font-weight:600;">
              <i class="fa-solid fa-box-archive"></i> SELESAI
            </div>
          </div>
          <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
            <span class="badge badge-sm" style="background:#1e293b; color:#94a3b8;">${e.event_type || e.category}</span>
            <span style="font-size:12px; color:#38bdf8;"><i class="fa-solid fa-location-dot"></i> ${e.city}</span>
          </div>
          <h3 style="font-size:18px; margin:6px 0; color:#f8fafc;"><a href="/events/${e.slug}" style="color:inherit; text-decoration:none;">${e.canonical_name}</a></h3>
          <div style="font-size:13px; color:#94a3b8; margin-bottom:12px;">
            <div><i class="fa-solid fa-calendar-day"></i> ${e.start_date || e.date}</div>
            <div><i class="fa-solid fa-building"></i> ${e.venue_name}</div>
          </div>
        </div>
        <div style="border-top:1px solid #1e293b; padding-top:14px; margin-top:10px; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div>
            <span style="color:#94a3b8; font-size:12px;"><i class="fa-solid fa-calendar-check"></i> Acara Telah Terlaksana</span>
          </div>
          <div style="display:flex; gap:6px; align-items:center;">
            ${officialUrl ? `<a href="${officialUrl}" target="_blank" rel="noopener noreferrer nofollow" class="btn btn-sm btn-secondary" style="font-size:11px; padding:5px 8px;">Sumber Resmi</a>` : ''}
            <a href="/events/${e.slug}" class="btn btn-sm btn-secondary" style="font-size:12px;"><i class="fa-solid fa-file-lines"></i> Detail Arsip</a>
          </div>
        </div>
      </div>
    `;
  }).join('');

  const html = `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${isEn ? 'Concluded Events Archive — Verified Concert &amp; Performance History | Tikum' : 'Arsip Event Selesai — Riwayat Konser &amp; Pertunjukan Terverifikasi | Tikum'}</title>
  <meta name="description" content="${isEn ? 'Archive and documentation of completed music concerts, festivals, and live events in Indonesia. All verified historical data remains publicly accessible on Tikum.' : 'Arsip dan dokumentasi konser musik, festival, dan acara langsung yang telah selesai di Indonesia. Seluruh data historis terverifikasi tetap dapat diakses publik di Tikum.'}">
  <link rel="canonical" href="https://tikum.app/events/archive">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  ${renderSharedHeadAssets()}
  <link rel="stylesheet" href="/css/style.css">
</head>
<body class="dark-mode">
  ${renderSharedHeader({ variant: HEADER_VARIANTS.MARKETPLACE, activeNav: 'events', locale })}

  <main class="container" style="padding-top:40px; padding-bottom:60px;">
    <div style="text-align:center; max-width:700px; margin:0 auto 24px;">
      <div class="hero-pill"><i class="fa-solid fa-box-archive"></i> TIKUM HISTORICAL ARCHIVE</div>
      <h1 style="font-size:32px; font-weight:800; letter-spacing:-0.5px; margin:14px 0;">Arsip Event yang Telah Selesai</h1>
      <p style="color:#94a3b8; font-size:15px;">
        Dokumentasi historis konser, festival musik, dan pertunjukan langsung yang telah terlaksana secara resmi di Indonesia.
      </p>
    </div>

    <!-- Catalog Tabs: Upcoming vs Archive -->
    <div style="display:flex; justify-content:center; gap:12px; margin-bottom:28px;">
      <a href="/events" class="btn btn-secondary" style="font-size:13px; padding:8px 18px; text-decoration:none;"><i class="fa-solid fa-calendar-days"></i> Event Mendatang</a>
      <a href="/events/archive" class="btn btn-primary" style="font-size:13px; padding:8px 18px; text-decoration:none;"><i class="fa-solid fa-box-archive"></i> Arsip Event Selesai</a>
    </div>

    <!-- Catalog Tabs: Upcoming vs Archive -->
    <div style="display:flex; justify-content:center; gap:12px; margin-bottom:24px;">
      <a href="/events" class="btn btn-primary" style="font-size:13px; padding:8px 18px; text-decoration:none;"><i class="fa-solid fa-calendar-days"></i> Event Mendatang</a>
      <a href="/events/archive" class="btn btn-secondary" style="font-size:13px; padding:8px 18px; text-decoration:none;"><i class="fa-solid fa-box-archive"></i> Arsip Event Selesai</a>
    </div>

    <!-- Search Form -->
    <form method="GET" action="/events/archive" style="background:#0f172a; border:1px solid #1e293b; border-radius:10px; padding:16px; margin-bottom:30px; display:flex; gap:12px; flex-wrap:wrap;">
      <input type="text" name="q" value="${q || ''}" placeholder="Cari nama arsip event, musisi, atau tempat..." class="form-control" style="flex:2; min-width:200px;" />
      <select name="city" class="form-control" style="flex:1; min-width:140px;">
        <option value="">Semua Kota</option>
        <option value="Jakarta" ${city === 'Jakarta' ? 'selected' : ''}>Jakarta</option>
        <option value="Bandung" ${city === 'Bandung' ? 'selected' : ''}>Bandung</option>
        <option value="Surabaya" ${city === 'Surabaya' ? 'selected' : ''}>Surabaya</option>
        <option value="Tangerang" ${city === 'Tangerang' ? 'selected' : ''}>Tangerang</option>
        <option value="Bali" ${city === 'Bali' ? 'selected' : ''}>Bali</option>
      </select>
      <select name="category" class="form-control" style="flex:1; min-width:140px;">
        <option value="">Semua Kategori</option>
        <option value="CONCERT" ${category === 'CONCERT' ? 'selected' : ''}>Konser</option>
        <option value="FESTIVAL" ${category === 'FESTIVAL' ? 'selected' : ''}>Festival</option>
        <option value="FOOTBALL" ${category === 'FOOTBALL' ? 'selected' : ''}>Sepak Bola</option>
        <option value="COMEDY" ${category === 'COMEDY' ? 'selected' : ''}>Stand-Up Comedy</option>
      </select>
      <button type="submit" class="btn btn-cyan"><i class="fa-solid fa-magnifying-glass"></i> Filter</button>
    </form>

    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(300px, 1fr)); gap:20px;">
      ${itemsHtml.length > 0 ? itemsHtml : `<div style="grid-column:1/-1; text-align:center; padding:60px; color:#64748b;">Belum ada arsip event yang selesai atau sesuai filter pencarian.</div>`}
    </div>
  </main>

  ${renderFooterHtml(locale)}
  ${renderSharedFooterScripts()}
</body>
</html>`;

  res.type('html').send(html);
});

/**
 * GET /events/:slug
 * High-performance SSR landing page with Schema.org JSON-LD,
 * separated Official Ticket Provider, and ARGUS Resale Inventory.
 */
router.get('/events/:slug', (req, res, next) => {
  const slug = req.params.slug;
  if (slug === 'archive' || slug === 'city' || slug === 'category' || slug === 'kota') return next();
  const locale = resolveRequestLocale(req);
  const isEn = locale === 'en';
  const { include_past, scope } = req.query;
  const showAllOrPast = include_past === 'true' || scope === 'all' || scope === 'admin';
  const now = new Date();
  // Edge Cache: Absorb crawler and visitor traffic while allowing stale revalidation
  res.setHeader('Cache-Control', 'public, s-maxage=180, stale-while-revalidate=600');
  res.setHeader('Vary', 'Cookie, Accept-Language');

  const hygiene = require('./CatalogHygienePolicy');
  let event = canonicalRegistry.getEventBySlug(slug) || canonicalRegistry.getEventById(slug);

  if (!event) {
    // Fallback: search in state.events if not in registry
    const legacy = (state.events || []).find(e => e.id === slug || e.slug === slug || EventNormalizationService.generateSlug(e.name || e.title, e.venue_city || e.city, e.date || e.start_date) === slug);
    if (!legacy) {
      return res.status(404).send(`<!DOCTYPE html>
        <html><head><title>Event Not Found — Tikum</title><meta name="robots" content="noindex, follow"></head>
        <body style="font-family:sans-serif; background:#0f172a; color:#fff; text-align:center; padding:50px;">
          <h2>Event Tidak Ditemukan</h2>
          <p>Event yang Anda cari tidak terdaftar atau telah dipindahkan.</p>
          <a href="/events" style="color:#38bdf8;">Kembali ke Katalog Event</a>
        </body></html>`);
    }
    event = canonicalRegistry.createEvent(legacy);
  }

  // DUPLICATE_MERGED records must permanently redirect (301) to the canonical survivor slug.
  let mergedTarget = event.merged_into || event.metadata?.merged_into || null;
  if (mergedTarget) {
    let cursor = event;
    const visited = new Set([event.event_id || event.id || slug]);
    for (let hop = 0; hop < 3 && mergedTarget; hop++) {
      const nextSurvivor = canonicalRegistry.getEventById(mergedTarget) || canonicalRegistry.getEventBySlug(mergedTarget);
      if (!nextSurvivor || visited.has(nextSurvivor.event_id || nextSurvivor.id)) break;
      visited.add(nextSurvivor.event_id || nextSurvivor.id);
      cursor = nextSurvivor;
      mergedTarget = nextSurvivor.merged_into || nextSurvivor.metadata?.merged_into || null;
    }
    if (cursor && cursor !== event && cursor.slug && cursor.slug !== slug) {
      return res.redirect(301, `/events/${encodeURIComponent(cursor.slug)}`);
    }
  }

  const evStatus = (event.status || '').toUpperCase();
  const evLifecycle = (event.lifecycle_status || '').toUpperCase();
  const evArchive = (event.archive_status || '').toUpperCase();
  const isCancelled = evStatus === 'CANCELLED' || evStatus === 'CANCELED' || evStatus === 'DIBATALKAN' || evLifecycle === 'CANCELLED';
  const isRejected = event.verification_status === 'REJECTED' || evStatus === 'REJECTED';
  const isPastOrArchived = EventTemporalLifecycleEngine.isEventExpired(event, now) ||
    ['PAST', 'PAST_EVENT', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS', 'EXPIRED'].includes(evLifecycle) ||
    ['PAST', 'PAST_EVENT', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS', 'EXPIRED'].includes(evStatus) ||
    ['ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evArchive);

  // FAIL-CLOSED GATE FOR PUBLIC DETAIL PAGE (archived/past/cancelled events render clean 200 archive views without ?include_past=true)
  if (!showAllOrPast && !isPastOrArchived && !isCancelled) {
    const isVerified = event.is_verified === true && ['VERIFIED', 'PRIMARY_SOURCE_VERIFIED', 'PARTIALLY_VERIFIED'].includes(event.verification_status);
    const hasProvenance = Boolean(event.source_url || event.official_event_url || (event.sources && event.sources.length > 0) || (event.metadata && event.metadata.seeded_at));

    if (!isVerified || !hasProvenance || isRejected) {
      return res.status(404).send(`<!DOCTYPE html>
        <html><head><title>Event Tidak Tersedia — Tikum</title><meta name="robots" content="noindex, follow"></head>
        <body style="font-family:sans-serif; background:#0f172a; color:#fff; text-align:center; padding:50px;">
          <h2>Event Tidak Tersedia</h2>
          <p>Event yang Anda cari belum memiliki verifikasi resmi atau telah dibatalkan.</p>
          <a href="/events" style="color:#38bdf8;">Kembali ke Katalog Event</a>
        </body></html>`);
    }

    // STRICT RP 500.000 PRICE INVARIANT: Events with lowest price < 500k cannot be accessed via public direct URL
    const isPriceDisqualified = !CuratedCatalogPolicy.evaluateOfficialPriceQualification(event).qualified;
    if (isPriceDisqualified) {
      return res.status(404).send(`<!DOCTYPE html>
        <html><head><title>Event Tidak Memenuhi Kriteria — Tikum</title><meta name="robots" content="noindex, follow"></head>
        <body style="font-family:sans-serif; background:#0f172a; color:#fff; text-align:center; padding:50px;">
          <h2>Event Tidak Tersedia di Katalog Publik</h2>
          <p>Harga tiket resmi event ini belum memenuhi kriteria katalog Tikum.</p>
          <a href="/events" style="color:#38bdf8;">Kembali ke Katalog Event</a>
        </body></html>`);
    }
  } else if (!showAllOrPast && isRejected) {
    return res.status(404).send(`<!DOCTYPE html>
      <html><head><title>Event Tidak Tersedia — Tikum</title><meta name="robots" content="noindex, follow"></head>
      <body style="font-family:sans-serif; background:#0f172a; color:#fff; text-align:center; padding:50px;">
        <h2>Event Tidak Tersedia</h2>
        <p>Event yang Anda cari tidak tersedia di katalog publik.</p>
        <a href="/events" style="color:#38bdf8;">Kembali ke Katalog Event</a>
      </body></html>`);
  }

  // Corroborate with any duplicate canonical record solely for verified image provenance without hijacking canonical identity.
  const requestedIdentity = {
    id: event.id,
    event_id: event.event_id,
    slug: event.slug,
    is_verified: event.is_verified,
    verification_status: event.verification_status,
    status: event.status,
    lifecycle_status: event.lifecycle_status,
    archive_status: event.archive_status,
    public_visibility: event.public_visibility,
    resale_listing_enabled: event.resale_listing_enabled
  };
  const allCandidates = canonicalRegistry.getAllEvents().filter(e => e.event_id !== event.event_id);
  const dupMatch = EventDeduplicationService.findDuplicateCandidate(event, allCandidates);
  if (dupMatch && dupMatch.isMatch && dupMatch.canonicalEvent) {
    event = { ...EventDeduplicationService.mergeCanonicalPair(event, dupMatch.canonicalEvent), ...requestedIdentity };
  }
  const resolvedDetailImg = EventVisualProvenanceService.resolveCatalogEventImageProvenance(event, event.metadata || {});
  event = { ...event, ...resolvedDetailImg, ...catalogPresentation(event) };
  if (isPastOrArchived || isCancelled) {
    event = { ...event, resale_listing_enabled: false };
  }

  // Do not advertise inventory if the authoritative listing filters cannot run.
  let listings = [];
  if (event.resale_listing_enabled && !isPastOrArchived && !isCancelled) {
    try { listings = ListingService.getActiveListings(event.event_id, now, { requireExplicitStock: true }); } catch (_) { /* fail closed */ }
  }
  const todayWib = hygiene.getTodayWibIso(now);
  const eligibleUpcoming = canonicalRegistry.getAllEvents().filter(e => {
    if (e.event_id === event.event_id || e.slug === event.slug) return false;
    if (!publicCatalogEvent(e, todayWib)) return false;
    if (!EventTemporalLifecycleEngine.isEventUpcoming(e, now)) return false;
    if (e.is_verified !== true || e.public_visibility === false || !['VERIFIED', 'PRIMARY_SOURCE_VERIFIED', 'PARTIALLY_VERIFIED'].includes(e.verification_status)) return false;
    if (!Boolean(e.source_url && e.evidence_hash && e.verified_at)) return false;
    return true;
  });
  const sameCity = eligibleUpcoming.filter(e => String(e.city || '').toLowerCase() === String(event.city || '').toLowerCase());
  const otherUpcoming = eligibleUpcoming.filter(e => String(e.city || '').toLowerCase() !== String(event.city || '').toLowerCase())
    .sort((a, b) => (a.start_date || '9999-99-99').localeCompare(b.start_date || '9999-99-99'));
  const related = [...sameCity, ...otherUpcoming].slice(0, 4);

  const html = EventSEOService.renderEventPageHtml(event, listings, related, locale, Boolean(req.user));
  res.vary('Cookie').set('Cache-Control', 'private, no-store').type('html').send(html);
});

/**
 * Helper to deduplicate public upcoming events and resolve verified image provenance consistently
 * across GET /events, GET /api/discovery/events, and GET /api/events/home-feed.
 */
const merchandising = require('./EventMerchandisingPolicy');

function publicEventClock(req) {
  const raw = process.env.NODE_ENV === 'test' && (req.query.now || req.headers['x-simulate-clock'] || process.env.SIMULATE_NOW);
  const date = raw ? new Date(raw) : new Date();
  return Number.isFinite(+date) ? date : new Date();
}

function publicCatalogEvent(event, todayWib, includePast = false) {
  const hygiene = require('./CatalogHygienePolicy');
  if (includePast) {
    if (hygiene.isDuplicateMergedRecord(event)) return false;
    const lastDate = hygiene.getLastShowDateWib(event);
    if (lastDate && lastDate < todayWib) return true;
    if (hygiene.isReadOnlyWindowEvent(event, todayWib)) return true;
  }
  return hygiene.isPublicWindowEvent(event, todayWib) && CuratedCatalogPolicy.evaluateOfficialPriceQualification(event).qualified;
}

function catalogPresentation(event, todayWib) {
  const image = EventVisualProvenanceService.resolveCatalogEventImageProvenance(event, event.metadata || {});
  const poster = merchandising.posterFields(image, event);
  const fallback = poster.image_origin_type === 'SVG_FALLBACK';
  return {
    ...merchandising.controls(event, todayWib), ...poster, poster_url: poster.image_url, banner_url: poster.image_url,
    event_image: poster.image_url, thumbnail_url: poster.image_url, image_verified: !fallback,
    is_fallback_image: fallback
  };
}

function deduplicateAndEnrichPublicEvents(events) {
  const dedupedPublicEvents = [];
  for (const rawCandidate of events) {
    if (require('./CatalogSafety').isUnverifiedLead(rawCandidate)) continue;
    const resolvedImg = EventVisualProvenanceService.resolveCatalogEventImageProvenance(rawCandidate, rawCandidate.metadata || {});
    const candidate = { ...rawCandidate, ...resolvedImg };
    const dupMatch = EventDeduplicationService.findDuplicateCandidate(candidate, dedupedPublicEvents);
    const existing = dupMatch && dupMatch.isMatch ? dupMatch.canonicalEvent : null;
    const candId = candidate.id || candidate.event_id;
    const existId = existing ? (existing.id || existing.event_id) : null;
    const candVenue = String(candidate.venue_name || candidate.venue || '').trim().toLowerCase();
    const existVenue = existing ? String(existing.venue_name || existing.venue || '').trim().toLowerCase() : '';
    const candSession = String(candidate.start_datetime || candidate.start_date || candidate.date || '').trim();
    const existSession = existing ? String(existing.start_datetime || existing.start_date || existing.date || '').trim() : '';
    const isDistinctVenueOrSession = Boolean(
      existing && candId && existId && candId !== existId && (
        (candVenue && existVenue && candVenue !== existVenue) ||
        (candSession && existSession && candSession !== existSession)
      )
    );
    if (existing && !isDistinctVenueOrSession) {
      const idx = dedupedPublicEvents.indexOf(existing);
      if (idx !== -1) {
        const merged = EventDeduplicationService.mergeCanonicalPair(existing, candidate);
        merged.corroborated_event_ids = [existing.event_id, candidate.event_id];
        dedupedPublicEvents[idx] = merged;
      }
    } else {
      dedupedPublicEvents.push(candidate);
    }
  }
  return dedupedPublicEvents;
}

/**
 * GET /events
 * Main Event Discovery Catalog Hub
 */
router.get('/events', (req, res) => {
  const hygiene = require('./CatalogHygienePolicy');
  const { q, city, category, region, country, status, include_past, scope, price_range, ticket_status, date_range, date_from, date_to } = req.query;
  const locale = resolveRequestLocale(req);
  const isEn = locale === 'en';
  const rawRegionFilter = String(region || country || 'ALL').trim().toUpperCase();
  const activeRegionFilter = (!rawRegionFilter || rawRegionFilter === 'ALL') ? 'ALL' : rawRegionFilter;

  // Edge Cache: Absorb high-frequency crawls and bot traffic while preserving fresh updates
  const hasFilterQuery = Boolean(q || city || category || region || country || status || include_past || scope || price_range || ticket_status || date_range || date_from || date_to);
  res.setHeader('Cache-Control', hasFilterQuery ? 'no-store' : 'public, s-maxage=180, stale-while-revalidate=600');
  res.setHeader('Vary', 'Cookie, Accept-Language');

  let allEvents = canonicalRegistry.getAllEvents().filter(e => !require('./CatalogSafety').isUnverifiedLead(e));
  const showAllOrPast = include_past === 'true' || scope === 'all';
  const now = publicEventClock(req);

  // If canonicalRegistry is empty (e.g. serverless Vercel memory), fallback to verified eventPolicyRegistry
  if (allEvents.length === 0) {
    const policyEvents = eventPolicyRegistry.getAllEvents({
      publicOnly: true,
      city,
      category,
      sort: 'hype'
    });
    const activePolicy = showAllOrPast ? policyEvents : EventLifecycleService.filterActiveEvents(policyEvents, now);
    allEvents = activePolicy.map(pe => ({
      id: pe.id,
      event_id: pe.id,
      title: pe.event_name,
      canonical_name: pe.event_name,
      name: pe.event_name,
      category: pe.category,
      event_type: pe.category,
      venue_name: pe.venue,
      venue: pe.venue,
      city: pe.city,
      metro_area: pe.metro_area,
      start_date: pe.event_date,
      date: pe.event_date,
      min_price: pe.starting_price_idr,
      price_min: pe.starting_price_idr,
      price_range_idr: pe.price_range_idr,
      promoter: pe.promoter_name,
      official_ticket_url: pe.policy_source_url,
      image_url: pe.image_url,
      status: 'ON_SALE',
      ticket_status: 'ON_SALE',
      verification_status: 'VERIFIED'
    }));
  }

  allEvents = hygiene.deduplicateEvents(allEvents.filter(event => publicCatalogEvent(event, hygiene.getTodayWibIso(now), showAllOrPast)))
    .map(event => ({ ...event, ...catalogPresentation(event, hygiene.getTodayWibIso(now)) }));

  const searchTerm = (q || req.query.search || '').trim();
  if (searchTerm) {
    const term = searchTerm.toLowerCase();
    allEvents = allEvents.filter(e =>
      (e.canonical_name || '').toLowerCase().includes(term) ||
      (e.title || '').toLowerCase().includes(term) ||
      (e.name || '').toLowerCase().includes(term) ||
      (e.venue_name || '').toLowerCase().includes(term) ||
      (e.city || '').toLowerCase().includes(term) ||
      (Array.isArray(e.artists) && e.artists.some(a => a.toLowerCase().includes(term)))
    );
  }

  if (city && city.trim()) {
    const cTerm = city.toLowerCase().trim();
    allEvents = allEvents.filter(e => (e.city || '').toLowerCase().includes(cTerm));
  }

  const normalizedCategory = category && category.trim() ? hygiene.normalizeCategory(category) : '';
  if (normalizedCategory) {
    allEvents = allEvents.filter(e => hygiene.normalizeCategory(e.category || e.event_type) === normalizedCategory);
  }

  if (activeRegionFilter && activeRegionFilter !== 'ALL') {
    allEvents = allEvents.filter(e => hygiene.matchesRegionFilter(e, activeRegionFilter));
  }

  // Price range filter (Strict invariant: min >= 500k)
  if (price_range && price_range.trim()) {
    const pRange = price_range.toLowerCase().trim();
    if (pRange === '500k-1m') {
      allEvents = allEvents.filter(e => {
        const p = Number(e.min_price || 0);
        return p >= 500000 && p <= 1000000;
      });
    } else if (pRange === '1m-2m') {
      allEvents = allEvents.filter(e => {
        const p = Number(e.min_price || 0);
        return p >= 1000000 && p <= 2000000;
      });
    } else if (pRange === '2m_plus') {
      allEvents = allEvents.filter(e => {
        const p = Number(e.min_price || 0);
        return p >= 2000000;
      });
    }
  }

  // Date range filter
  if (date_range && date_range.trim()) {
    const dRange = date_range.toLowerCase().trim();
    const nowDateStr = now.toISOString().substring(0, 10);
    if (dRange === 'weekend') {
      const day = now.getDay();
      const diffToFri = (5 - day + 7) % 7;
      const fri = new Date(now.getTime() + diffToFri * 24 * 3600 * 1000);
      const sun = new Date(fri.getTime() + 2 * 24 * 3600 * 1000);
      const friStr = fri.toISOString().substring(0, 10);
      const sunStr = sun.toISOString().substring(0, 10);
      allEvents = allEvents.filter(e => (e.start_date || '') >= friStr && (e.start_date || '') <= sunStr);
    } else if (dRange === 'this_month') {
      const monthPrefix = nowDateStr.substring(0, 7);
      allEvents = allEvents.filter(e => (e.start_date || '').startsWith(monthPrefix));
    } else if (dRange === 'next_month') {
      const nextM = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      const nextMonthPrefix = nextM.toISOString().substring(0, 7);
      allEvents = allEvents.filter(e => (e.start_date || '').startsWith(nextMonthPrefix));
    }
  }
  if (date_from) {
    allEvents = allEvents.filter(e => (e.start_date || '') >= date_from);
  }
  if (date_to) {
    allEvents = allEvents.filter(e => (e.start_date || '') <= date_to);
  }

  // Ticket status filter
  const targetTicketStatus = (ticket_status || status || '').toUpperCase().trim();
  if (targetTicketStatus && targetTicketStatus !== 'ALL') {
    if (targetTicketStatus === 'SOLD_OUT') {
      allEvents = allEvents.filter(e => e.primary_ticket_status === 'SOLD_OUT' || e.official_ticket_availability === 'SOLD_OUT' || e.status === 'SOLD_OUT');
    } else if (targetTicketStatus === 'ON_SALE') {
      allEvents = allEvents.filter(e => (e.primary_ticket_status === 'ON_SALE' || e.official_ticket_availability === 'ON_SALE' || (e.official_ticket_url && e.status !== 'SOLD_OUT' && e.primary_ticket_status !== 'SOLD_OUT')));
    } else if (targetTicketStatus === 'PRESALE') {
      allEvents = allEvents.filter(e => e.primary_ticket_status === 'PRESALE' || (e.price_tiers && e.price_tiers.some(t => /presale/i.test(t.name))));
    }
  }

  if (!showAllOrPast) {
    allEvents = allEvents.filter(e => {
      const evStatus = (e.status || '').toUpperCase();
      const evLifecycle = (e.lifecycle_status || '').toUpperCase();
      if (evStatus === 'CANCELLED' || evStatus === 'DIBATALKAN' || evLifecycle === 'CANCELLED') return false;
      if (!EventTemporalLifecycleEngine.isEventUpcoming(e, now)) return false;
      if (['LIVE', 'IN_PROGRESS', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evLifecycle) ||
        ['LIVE', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evStatus)) return false;
      const isVerified = e.is_verified === true && e.public_visibility !== false &&
        ['VERIFIED', 'PRIMARY_SOURCE_VERIFIED', 'PARTIALLY_VERIFIED'].includes(e.verification_status);
      const hasProvenance = Boolean(e.source_url && e.evidence_hash && e.verified_at);
      if (!isVerified || !hasProvenance) return false;

      return true;
    });
    allEvents = deduplicateAndEnrichPublicEvents(allEvents);
  } else {
    if (status && status.trim()) {
      const qStatus = status.toUpperCase();
      allEvents = allEvents.filter(e => (e.status || '').toUpperCase() === qStatus || (e.lifecycle_status || '').toUpperCase() === qStatus);
    }
    allEvents = allEvents.map(e => ({
      ...e,
      ...EventVisualProvenanceService.resolveCatalogEventImageProvenance(e, e.metadata || {})
    }));
  }

  // Sort upcoming first
  allEvents.sort((a, b) => {
    const isUpcomingA = EventTemporalLifecycleEngine.isEventUpcoming(a, now);
    const isUpcomingB = EventTemporalLifecycleEngine.isEventUpcoming(b, now);
    if (isUpcomingA && !isUpcomingB) return -1;
    if (!isUpcomingA && isUpcomingB) return 1;
    return (a.start_date || '9999-99-99').localeCompare(b.start_date || '9999-99-99');
  });

  const { calculateDualTierFees } = require('../pricing/DualTierFeePolicy');
  const { PRICING_CONFIG } = require('../config/pricingConfig');

  function resolveCheapestAllInListing(listings) {
    if (!listings || listings.length === 0) return { minBasePrice: null, minAllInPrice: null, minFulfillmentType: null };
    let best = null;
    for (const l of listings) {
      const base = Math.max(0, Math.round(l.price || 0));
      if (!base) continue;
      const tier = String(l.fulfillment_type || 'SELLER_MANAGED').toUpperCase() === 'TIKUM_VENUE_PIC' ? 'TIKUM_VENUE_PIC' : 'SELLER_MANAGED';
      const useV2 = (l.pricing_policy_version || PRICING_CONFIG.ACTIVE_FEE_POLICY_VERSION) === 'V2_DUAL_TIER';
      let buyerTotal = base;
      if (useV2) {
        buyerTotal = calculateDualTierFees({ ticketPrice: base, quantity: 1, fulfillmentType: tier }).buyer_total_amount;
      } else {
        buyerTotal = base + Math.min(base, Math.max(35000, Math.min(300000, Math.round((base * 6) / 100))));
      }
      if (!best || buyerTotal < best.minAllInPrice) {
        best = { minBasePrice: base, minAllInPrice: buyerTotal, minFulfillmentType: tier };
      }
    }
    return best || { minBasePrice: null, minAllInPrice: null, minFulfillmentType: null };
  }

  const itemsHtml = allEvents.map(e => {
    const activeListings = e.resale_listing_enabled ? getActiveResaleListings(e.event_id) : [];
    const { minBasePrice: minPrice, minAllInPrice, minFulfillmentType } = resolveCheapestAllInListing(activeListings);
    const hasVerifiedImg = Boolean(e.image_url && e.is_fallback_image !== true && e.image_status !== 'FALLBACK' && e.image_status !== 'BROKEN');
    const altText = `${e.canonical_name} — ${e.venue_name}, ${e.city}`.replace(/"/g, '&quot;');
    const officialUrl = e.official_ticket_url || e.official_event_url || e.source_url || null;

    // Status pill evaluation
    const isSoldOut = e.primary_ticket_status === 'SOLD_OUT' || e.official_ticket_availability === 'SOLD_OUT' || e.status === 'SOLD_OUT';
    const isPresale = !isSoldOut && (e.primary_ticket_status === 'PRESALE' || (Array.isArray(e.price_tiers) && e.price_tiers.some(t => /presale/i.test(t.name))));
    const statusBadge = isSoldOut
      ? `<span class="badge" style="background:rgba(239,68,68,0.2); color:#f87171; border:1px solid rgba(239,68,68,0.4); font-size:11px; padding:3px 8px; font-weight:700;"><i class="fa-solid fa-fire"></i> <span data-i18n="discovery.badgeSoldOut">${esc(t('discovery.badgeSoldOut', locale))}</span></span>`
      : (isPresale
        ? `<span class="badge" style="background:rgba(56,189,248,0.2); color:#38bdf8; border:1px solid rgba(56,189,248,0.4); font-size:11px; padding:3px 8px; font-weight:700;"><i class="fa-solid fa-bolt"></i> <span data-i18n="discovery.badgePresale">${esc(t('discovery.badgePresale', locale))}</span></span>`
        : `<span class="badge" style="background:rgba(16,185,129,0.2); color:#34d399; border:1px solid rgba(16,185,129,0.4); font-size:11px; padding:3px 8px; font-weight:700;"><i class="fa-solid fa-circle-check"></i> <span data-i18n="discovery.badgeOnSale">${esc(t('discovery.badgeOnSale', locale))}</span></span>`);

    const cov = hygiene.classifyEventCoverage(e);
    const coverageBadgeHtml = cov.isRegularPicArea
      ? `<span class="badge pic-ready-badge" data-pic-coverage="regular" style="background:#15365B; color:#F3EBDD; border:1px solid rgba(227,111,69,0.55); font-size:11px; padding:3px 8px; font-weight:700; display:inline-flex; align-items:center; gap:5px;"><i class="fa-solid fa-user-shield" style="color:#E36F45;"></i> <span data-i18n="coverage.picVenueReady">${esc(t('coverage.picVenueReady', locale))}</span></span>`
      : `<span class="badge transfer-mandiri-badge" data-pic-coverage="transfer-mandiri" style="background:#172333; color:#CBD5E1; border:1px solid rgba(203,213,225,0.28); font-size:11px; padding:3px 8px; font-weight:600; display:inline-flex; align-items:center; gap:5px;"><i class="fa-solid fa-globe" style="color:#F3EBDD;"></i> ${esc(cov.locationTag)} &middot; <span data-i18n="coverage.transferMandiriBadge">${esc(t('coverage.transferMandiriBadge', locale))}</span></span>`;
    const safeEventIdAttr = esc(e.event_id || e.id || '');
    const safeTitleAttr = esc(e.canonical_name || e.title || e.name || 'Event');

    return `
      <div class="event-card-item" data-event-id="${safeEventIdAttr}" data-country="${esc(cov.countryCode)}" data-pic-ready="${cov.isRegularPicArea ? 'true' : 'false'}" data-ticket-status="${isSoldOut ? 'SOLD_OUT' : (isPresale ? 'PRESALE' : 'ON_SALE')}" style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:12px; padding:20px; display:flex; flex-direction:column; justify-content:space-between; overflow:hidden;">
        <div>
          <div class="catalog-card-media" style="position:relative; aspect-ratio:3/4; margin:-20px -20px 14px -20px; border-bottom:1px solid rgba(203,213,225,0.22); overflow:hidden; background:var(--palette-midnight-navy, #172333);">
            ${hasVerifiedImg ? `
              <img src="${e.image_url}" alt="${altText}" loading="lazy" decoding="async" style="width:100%; height:100%; object-fit:contain; display:block;" onerror="this.onerror=null; this.src='/api/discovery/events/${e.event_id || e.id}/poster.svg';" />
            ` : `
              <img src="/api/discovery/events/${e.event_id || e.id}/poster.svg" alt="${altText} — Tikum Verified Fallback" loading="lazy" decoding="async" style="width:100%; height:100%; object-fit:cover; display:block;" />
            `}
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; gap:8px; flex-wrap:wrap;">
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
              <span class="badge badge-sm" style="background:#15365B; color:#CBD5E1; border:1px solid rgba(203,213,225,0.22);">${e.event_type || e.category}</span>
              <span style="font-size:12px; color:#F3EBDD;"><i class="fa-solid fa-location-dot"></i> ${esc(cov.locationTag)}</span>
            </div>
            ${statusBadge}
          </div>
          <div style="margin-bottom:8px;">${coverageBadgeHtml}</div>
          <h3 style="font-size:17px; font-weight:700; margin:6px 0 10px 0; color:#FFFFFF; line-height:1.3;"><a href="/events/${e.slug}" style="color:inherit; text-decoration:none;">${e.canonical_name}</a></h3>
          <div style="font-size:13px; color:#CBD5E1; margin-bottom:12px; display:flex; flex-direction:column; gap:4px;">
            <div><i class="fa-solid fa-calendar-day" style="color:#F3EBDD; width:16px;"></i> ${e.start_date || e.date}</div>
            <div><i class="fa-solid fa-building" style="color:#F3EBDD; width:16px;"></i> ${e.venue_name}</div>
            <div style="color:#FFFFFF; font-weight:600;"><i class="fa-solid fa-tag" style="color:#E36F45; width:16px;"></i> <span data-i18n="discovery.officialFrom">${esc(t('discovery.officialFrom', locale))}</span> ${formatCurrency(Number(e.min_price || 500000), locale)}</div>
          </div>
        </div>
        <div style="border-top:1px solid rgba(203,213,225,0.22); padding-top:14px; margin-top:10px; display:flex; flex-direction:column; gap:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <div>
              ${activeListings.length > 0 ?
        `<div><span style="color:#34d399; font-weight:700; font-size:12px;"><i class="fa-solid fa-ticket"></i> ${esc(t('discovery.allInPrefix', locale))} ${formatCurrency(minAllInPrice || minPrice, locale)}</span> <span class="badge" style="font-size:10px; background:#15365B; color:#F3EBDD; border:1px solid rgba(203,213,225,0.25); padding:1px 6px;">${esc(minFulfillmentType === 'TIKUM_VENUE_PIC' ? t('discovery.tierPicShort', locale) : t('discovery.tierSelfShort', locale))}</span><div style="font-size:10.5px; color:#CBD5E1; margin-top:2px;">${esc(t('discovery.resaleTicketsSummary', locale).replace('{count}', String(activeListings.length)))}</div></div>` :
        `<span style="color:#CBD5E1; font-size:12px;"><i class="fa-solid fa-ticket"></i> <span data-i18n="discovery.noResaleYet">${esc(t('discovery.noResaleYet', locale))}</span></span>`}
              ${minFulfillmentType === 'TIKUM_VENUE_PIC' && !cov.isRegularPicArea ? `<p style="color:#CBD5E1; font-size:12px;"><a href="/terms#pic-coverage-heading" style="color:#F3EBDD;" data-i18n="picCoverage.eventNote">${esc(t('picCoverage.eventNote', locale))}</a></p>` : ''}
            </div>
            <div style="display:flex; gap:6px; align-items:center;">
              ${officialUrl ? `<a href="${officialUrl}" target="_blank" rel="noopener noreferrer nofollow" class="btn btn-sm btn-secondary" style="font-size:11px; padding:5px 8px;" data-i18n="events.officialSource">${esc(t('events.officialSource', locale))}</a>` : ''}
              <a href="/events/${e.slug}" class="btn btn-sm btn-primary" data-i18n="discovery.viewEventCta">${esc(t('discovery.viewEventCta', locale))}</a>
            </div>
          </div>
          ${activeListings.length === 0 ? `<button type="button" class="btn btn-sm btn-waitlist-trigger" data-waitlist-event-id="${safeEventIdAttr}" data-waitlist-event-title="${safeTitleAttr}" onclick="openDiscoveryWaitlistModal(this.dataset.waitlistEventId, this.dataset.waitlistEventTitle)" style="width:100%; background:#15365B; color:#F3EBDD; border:1px solid rgba(227,111,69,0.55); border-radius:8px; padding:8px 12px; font-size:12.5px; font-weight:700; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:6px;"><i class="fa-solid fa-bell" style="color:#E36F45;"></i> <span data-i18n="waitlist.cardCta">${esc(t('waitlist.cardCta', locale))}</span></button>` : ''}
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
            ${e.resale_listing_enabled ? `<a href="/deal/create?event=${encodeURIComponent(e.event_id || e.id || '')}&amp;utm_source=events_catalog&amp;utm_medium=cta&amp;utm_campaign=supply_bridge" data-gtm-sell-cta="1" data-event-id="${safeEventIdAttr}" style="font-size:11.5px; font-weight:700; color:#F3EBDD; text-decoration:none; display:inline-flex; align-items:center; gap:5px; padding:5px 9px; border-radius:7px; background:#172333; border:1px solid rgba(227,111,69,0.4);">
              <i class="fa-solid fa-plus-circle" style="color:#E36F45;"></i> <span data-i18n="share.supplyBannerCta">${esc(t('share.supplyBannerCta', locale))}</span>
            </a>` : ''}
            <div style="display:inline-flex; gap:5px; align-items:center;">
              <button type="button" data-gtm-share="whatsapp" data-event-id="${safeEventIdAttr}" data-event-slug="${esc(e.slug || '')}" data-event-title="${safeTitleAttr}" aria-label="Share WhatsApp" title="WhatsApp" style="background:#172333; color:#34D399; border:1px solid rgba(203,213,225,0.22); border-radius:7px; padding:5px 9px; font-size:12px; cursor:pointer;"><i class="fa-brands fa-whatsapp"></i></button>
              <button type="button" data-gtm-share="x" data-event-id="${safeEventIdAttr}" data-event-slug="${esc(e.slug || '')}" data-event-title="${safeTitleAttr}" aria-label="Share X" title="X" style="background:#172333; color:#CBD5E1; border:1px solid rgba(203,213,225,0.22); border-radius:7px; padding:5px 9px; font-size:12px; cursor:pointer;"><i class="fa-brands fa-x-twitter"></i></button>
              <button type="button" data-gtm-share="copy" data-event-id="${safeEventIdAttr}" data-event-slug="${esc(e.slug || '')}" data-event-title="${safeTitleAttr}" aria-label="Copy link" title="Copy link" style="background:#172333; color:#CBD5E1; border:1px solid rgba(203,213,225,0.22); border-radius:7px; padding:5px 9px; font-size:12px; cursor:pointer;"><i class="fa-solid fa-link"></i></button>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');

  const langSuffix = req.query.lang ? `&lang=${encodeURIComponent(locale)}` : '';
  const langQueryOnly = req.query.lang ? `?lang=${encodeURIComponent(locale)}` : '';
  const heroTitleKey = normalizedCategory === 'SPORTS'
    ? 'discovery.sportsHeading'
    : (normalizedCategory === 'COMEDY' ? 'discovery.comedyHeading' : 'discovery.heroTitle');
  const heroSubtitleKey = normalizedCategory === 'SPORTS'
    ? 'discovery.sportsSubtitle'
    : (normalizedCategory === 'COMEDY' ? 'discovery.comedySubtitle' : 'discovery.heroSubtitle');

  const buildEventsUrl = ({ cat = normalizedCategory, reg = activeRegionFilter } = {}) => {
    const params = [];
    if (cat) params.push(`category=${encodeURIComponent(cat)}`);
    if (reg && reg !== 'ALL') params.push(`region=${encodeURIComponent(reg)}`);
    if (req.query.lang) params.push(`lang=${encodeURIComponent(locale)}`);
    return params.length ? `/events?${params.join('&')}` : '/events';
  };

  const categoryPills = [
    { code: '', labelKey: 'discovery.allCategories', icon: 'fa-compass', href: buildEventsUrl({ cat: '' }) },
    { code: 'CONCERT', labelKey: 'events.concerts', icon: 'fa-music', href: buildEventsUrl({ cat: 'CONCERT' }) },
    { code: 'FESTIVAL', labelKey: 'discovery.catFestival', icon: 'fa-guitar', href: buildEventsUrl({ cat: 'FESTIVAL' }) },
    { code: 'SPORTS', labelKey: 'events.sports', icon: 'fa-futbol', href: buildEventsUrl({ cat: 'SPORTS' }) },
    { code: 'COMEDY', labelKey: 'discovery.catComedy', icon: 'fa-microphone', href: buildEventsUrl({ cat: 'COMEDY' }) }
  ].map(p => {
    const isActive = normalizedCategory === p.code;
    const style = isActive
      ? 'background:#E36F45; color:#FFFFFF; border:1px solid #E36F45; font-size:13px; font-weight:700; padding:7px 14px; border-radius:999px; text-decoration:none; display:inline-flex; align-items:center; gap:6px;'
      : 'background:#24364D; color:#CBD5E1; border:1px solid rgba(203,213,225,0.22); font-size:13px; font-weight:600; padding:7px 14px; border-radius:999px; text-decoration:none; display:inline-flex; align-items:center; gap:6px;';
    return `<a href="${p.href}" class="category-filter-pill${isActive ? ' active' : ''}" data-category="${p.code}" style="${style}"><i class="fa-solid ${p.icon}"></i> <span data-i18n="${p.labelKey}">${esc(t(p.labelKey, locale))}</span></a>`;
  }).join('\n      ');

  const regionPills = [
    { code: 'ALL', labelKey: 'regionFilter.all', icon: 'fa-earth-asia' },
    { code: 'PIC_READY', labelKey: 'regionFilter.picReady', icon: 'fa-user-shield' },
    { code: 'ID', labelKey: 'regionFilter.id', icon: 'fa-location-dot' },
    { code: 'SG', labelKey: 'regionFilter.sg', icon: 'fa-location-dot' },
    { code: 'MY', labelKey: 'regionFilter.my', icon: 'fa-location-dot' },
    { code: 'TH', labelKey: 'regionFilter.th', icon: 'fa-location-dot' },
    { code: 'PH_VN', labelKey: 'regionFilter.phVn', icon: 'fa-location-dot' }
  ].map(r => {
    const isActive = activeRegionFilter === r.code;
    const style = isActive
      ? 'background:#E36F45; color:#FFFFFF; border:1px solid #E36F45; font-size:12.5px; font-weight:700; padding:6px 13px; border-radius:999px; text-decoration:none; display:inline-flex; align-items:center; gap:6px;'
      : (r.code === 'PIC_READY'
        ? 'background:#15365B; color:#F3EBDD; border:1px solid rgba(227,111,69,0.5); font-size:12.5px; font-weight:700; padding:6px 13px; border-radius:999px; text-decoration:none; display:inline-flex; align-items:center; gap:6px;'
        : 'background:#172333; color:#CBD5E1; border:1px solid rgba(203,213,225,0.22); font-size:12.5px; font-weight:600; padding:6px 13px; border-radius:999px; text-decoration:none; display:inline-flex; align-items:center; gap:6px;');
    return `<a href="${buildEventsUrl({ reg: r.code })}" class="region-filter-pill${isActive ? ' active' : ''}" data-region="${r.code}" style="${style}"><i class="fa-solid ${r.icon}"></i> <span data-i18n="${r.labelKey}">${esc(t(r.labelKey, locale))}</span></a>`;
  }).join('\n      ');

  const emptyStateHtml = normalizedCategory === 'SPORTS'
    ? `<div class="category-empty-state" data-empty-category="SPORTS" style="grid-column:1/-1; text-align:center; padding:48px 24px; background:#24364D; border:1px solid rgba(203,213,225,0.22); border-radius:14px;">
        <div style="font-size:28px; color:#E36F45; margin-bottom:12px;"><i class="fa-solid fa-futbol"></i></div>
        <h2 style="font-size:20px; font-weight:700; color:#FFFFFF; margin:0 0 8px 0;" data-i18n="discovery.emptySportsTitle">${esc(t('discovery.emptySportsTitle', locale))}</h2>
        <p style="color:#CBD5E1; font-size:14px; max-width:540px; margin:0 auto 20px;" data-i18n="discovery.emptySportsDesc">${esc(t('discovery.emptySportsDesc', locale))}</p>
        <a href="/deal/create?action=newEvent${langSuffix}" class="btn btn-primary" style="text-decoration:none;" data-i18n="discovery.emptyRegisterCta">${esc(t('discovery.emptyRegisterCta', locale))}</a>
      </div>`
    : (normalizedCategory === 'COMEDY'
      ? `<div class="category-empty-state" data-empty-category="COMEDY" style="grid-column:1/-1; text-align:center; padding:48px 24px; background:#24364D; border:1px solid rgba(203,213,225,0.22); border-radius:14px;">
          <div style="font-size:28px; color:#E36F45; margin-bottom:12px;"><i class="fa-solid fa-microphone"></i></div>
          <h2 style="font-size:20px; font-weight:700; color:#FFFFFF; margin:0 0 8px 0;" data-i18n="discovery.emptyComedyTitle">${esc(t('discovery.emptyComedyTitle', locale))}</h2>
          <p style="color:#CBD5E1; font-size:14px; max-width:540px; margin:0 auto 20px;" data-i18n="discovery.emptyComedyDesc">${esc(t('discovery.emptyComedyDesc', locale))}</p>
          <a href="/deal/create?action=newEvent${langSuffix}" class="btn btn-primary" style="text-decoration:none;" data-i18n="discovery.emptyRegisterCta">${esc(t('discovery.emptyRegisterCta', locale))}</a>
        </div>`
      : `<div style="grid-column:1/-1; text-align:center; padding:60px; color:#CBD5E1;" data-i18n="discovery.noFilterResults">${esc(t('discovery.noFilterResults', locale))}</div>`);

  const { buildItemListJsonLd } = require('./geoCityPage');
  const { getPublicCities } = require('./publicCatalogProjection');
  const catalogGeoItems = allEvents.slice(0, 50).map(e => ({
    title: e.canonical_name || e.title || e.name || '',
    canonical_url: `https://tikum.app/events/${encodeURIComponent(e.slug || '')}`
  })).filter(x => x.title && x.canonical_url);
  const catalogItemListLd = JSON.stringify(buildItemListJsonLd(catalogGeoItems, 'Katalog Event Aktif — TIKUM', 'https://tikum.app/events')).replace(/<\//g, '<\\/');
  const activeGeoCities = getPublicCities({ events: allEvents }).cities.slice(0, 12);
  const geoCityLinksHtml = activeGeoCities.length
    ? `<nav aria-label="Kota Event Aktif" style="display:flex; justify-content:center; gap:8px; margin-bottom:18px; flex-wrap:wrap;">${activeGeoCities.map(c => `<a href="/events/kota/${esc(encodeURIComponent(c.slug))}" style="font-size:12px; color:#E2E8F0; background:#1E293B; border:1px solid rgba(203,213,225,0.2); border-radius:999px; padding:5px 11px; text-decoration:none;">${esc(c.name)} (${c.upcoming_count})</a>`).join('')}</nav>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="${locale}" data-storefront data-sidebar-parity>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(t('discovery.catalogPageTitle', locale))}</title>
  <meta name="description" content="${esc(t('discovery.catalogMetaDesc', locale))}">
  <link rel="canonical" href="https://tikum.app/events">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${esc(t('discovery.catalogPageTitle', locale))}">
  <meta property="og:description" content="${esc(t('discovery.catalogMetaDesc', locale))}">
  <meta property="og:url" content="https://tikum.app/events">
  <meta property="og:site_name" content="TIKUM">
  <script type="application/ld+json">${catalogItemListLd}</script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  ${sidebarStorefront.themeScript}
  ${sidebarStorefront.drawerScript}
  <link rel="stylesheet" href="/css/tikum-tokens.css">
  <link rel="stylesheet" href="/css/header-shared.css">
  <link rel="stylesheet" href="/css/style.css">
  ${sidebarStorefront.styles}
</head>
<body>
  ${sidebarStorefront.renderSidebarHeader(locale)}

  <main class="container" style="padding-top:40px; padding-bottom:60px;">
    <div style="text-align:center; max-width:700px; margin:0 auto 24px;">
      <div class="hero-pill"><i class="fa-solid fa-compass"></i> <span data-i18n="discovery.heroPill">${esc(t('discovery.heroPill', locale))}</span></div>
      <h1 style="font-size:32px; font-weight:800; letter-spacing:-0.5px; margin:14px 0;" data-i18n="${heroTitleKey}">${esc(t(heroTitleKey, locale))}</h1>
      <p style="color:#CBD5E1; font-size:15px;" data-i18n="${heroSubtitleKey}">
        ${esc(t(heroSubtitleKey, locale))}
      </p>
    </div>

    <!-- Buyer Guide & Checkout Simulation Bridge -->
    <div style="background:rgba(21,54,91,0.55); border:1px solid rgba(203,213,225,0.22); border-radius:10px; padding:12px 18px; margin-bottom:24px; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px;">
      <div style="font-size:13px; color:#CBD5E1; display:flex; align-items:center; gap:8px;">
        <i class="fa-solid fa-shield-halved" style="color:#E36F45;"></i>
        <span><strong data-i18n="discovery.secondaryGuideBannerTitle">${esc(t('discovery.secondaryGuideBannerTitle', locale))}</strong> <span data-i18n="discovery.secondaryGuideBannerDesc">${esc(t('discovery.secondaryGuideBannerDesc', locale))}</span></span>
      </div>
      <div style="display:flex; gap:10px; align-items:center;">
        <a href="/panduan-pembeli" class="btn btn-sm btn-secondary" style="font-size:12px; padding:6px 12px; text-decoration:none;"><i class="fa-solid fa-book-open"></i> <span data-i18n="nav.buyerGuide">${esc(t('nav.buyerGuide', locale))}</span></a>
        <a href="/pay" class="btn btn-sm btn-primary" style="font-size:12px; padding:6px 12px; text-decoration:none;"><i class="fa-solid fa-cash-register"></i> <span data-i18n="discovery.checkoutSimulation">${esc(t('discovery.checkoutSimulation', locale))}</span></a>
      </div>
    </div>

    <!-- Catalog Tabs: Upcoming vs Archive -->
    <div style="display:flex; justify-content:center; gap:12px; margin-bottom:18px; flex-wrap:wrap;">
      <a href="/events${langQueryOnly}" class="btn btn-primary" style="font-size:13px; padding:8px 18px; text-decoration:none;"><i class="fa-solid fa-calendar-days"></i> <span data-i18n="events.upcomingEvents">${esc(t('events.upcomingEvents', locale))}</span></a>
      <a href="/events/archive${langQueryOnly}" class="btn btn-secondary" style="font-size:13px; padding:8px 18px; text-decoration:none;"><i class="fa-solid fa-box-archive"></i> <span data-i18n="discovery.concludedArchiveTab">${esc(t('discovery.concludedArchiveTab', locale))}</span></a>
    </div>

    <!-- Localized Category Quick Pills -->
    <div class="discovery-category-pills" style="display:flex; justify-content:center; gap:8px; margin-bottom:12px; flex-wrap:wrap;">
      ${categoryPills}
    </div>

    <!-- ASEAN Regional & PIC Venue Coverage Filter Bar -->
    <div class="discovery-region-pills" aria-label="ASEAN Region Filter" style="display:flex; justify-content:center; gap:8px; margin-bottom:14px; flex-wrap:wrap;">
      ${regionPills}
    </div>
    ${geoCityLinksHtml}

    <!-- Search & Filter Form -->
    <form method="GET" action="/events" style="background:#172333; border:1px solid rgba(203,213,225,0.22); border-radius:12px; padding:18px; margin-bottom:30px; display:flex; gap:12px; flex-wrap:wrap;">
      ${req.query.lang ? `<input type="hidden" name="lang" value="${esc(locale)}" />` : ''}
      ${activeRegionFilter !== 'ALL' ? `<input type="hidden" name="region" value="${esc(activeRegionFilter)}" />` : ''}
      <input type="text" name="q" value="${esc(q || '')}" placeholder="${esc(t('discovery.searchPlaceholder', locale))}" data-i18n="discovery.searchPlaceholder" class="form-control" style="flex:2; min-width:200px;" />
      <select name="city" class="form-control" style="flex:1; min-width:130px;">
        <option value="" data-i18n="discovery.allCities">${esc(t('discovery.allCities', locale))}</option>
        <option value="Jakarta" ${city === 'Jakarta' ? 'selected' : ''}>Jakarta</option>
        <option value="Tangerang" ${city === 'Tangerang' ? 'selected' : ''}>Tangerang</option>
        <option value="Bandung" ${city === 'Bandung' ? 'selected' : ''}>Bandung</option>
        <option value="Surabaya" ${city === 'Surabaya' ? 'selected' : ''}>Surabaya</option>
        <option value="Bali" ${city === 'Bali' ? 'selected' : ''}>Bali</option>
        <option value="Yogyakarta" ${city === 'Yogyakarta' ? 'selected' : ''}>Yogyakarta</option>
      </select>
      <select name="category" class="form-control" style="flex:1; min-width:130px;">
        <option value="" data-i18n="discovery.allCategories">${esc(t('discovery.allCategories', locale))}</option>
        <option value="CONCERT" ${normalizedCategory === 'CONCERT' ? 'selected' : ''} data-i18n="events.concerts">${esc(t('events.concerts', locale))}</option>
        <option value="FESTIVAL" ${normalizedCategory === 'FESTIVAL' ? 'selected' : ''} data-i18n="discovery.catFestival">${esc(t('discovery.catFestival', locale))}</option>
        <option value="COMEDY" ${normalizedCategory === 'COMEDY' ? 'selected' : ''} data-i18n="discovery.catComedy">${esc(t('discovery.catComedy', locale))}</option>
        <option value="SPORTS" ${normalizedCategory === 'SPORTS' ? 'selected' : ''} data-i18n="events.sports">${esc(t('events.sports', locale))}</option>
        <option value="THEATER" ${normalizedCategory === 'THEATER' ? 'selected' : ''} data-i18n="nav.theater">${esc(t('nav.theater', locale))}</option>
      </select>
      <select name="price_range" class="form-control" style="flex:1; min-width:195px;">
        <option value="" data-i18n="discovery.priceAll">${esc(t('discovery.priceAll', locale))}</option>
        <option value="500k-1m" ${price_range === '500k-1m' ? 'selected' : ''} data-i18n="discovery.price500kTo1m">${esc(t('discovery.price500kTo1m', locale))}</option>
        <option value="1m-2m" ${price_range === '1m-2m' ? 'selected' : ''} data-i18n="discovery.price1mTo2m">${esc(t('discovery.price1mTo2m', locale))}</option>
        <option value="2m_plus" ${price_range === '2m_plus' ? 'selected' : ''} data-i18n="discovery.priceOver2m">${esc(t('discovery.priceOver2m', locale))}</option>
      </select>
      <select name="ticket_status" class="form-control" style="flex:1; min-width:130px;">
        <option value="" data-i18n="discovery.ticketStatusAll">${esc(t('discovery.ticketStatusAll', locale))}</option>
        <option value="ON_SALE" ${ticket_status === 'ON_SALE' ? 'selected' : ''} data-i18n="discovery.ticketStatusOnSale">${esc(t('discovery.ticketStatusOnSale', locale))}</option>
        <option value="SOLD_OUT" ${ticket_status === 'SOLD_OUT' ? 'selected' : ''} data-i18n="discovery.ticketStatusSoldOut">${esc(t('discovery.ticketStatusSoldOut', locale))}</option>
        <option value="PRESALE" ${ticket_status === 'PRESALE' ? 'selected' : ''} data-i18n="discovery.ticketStatusPresale">${esc(t('discovery.ticketStatusPresale', locale))}</option>
      </select>
      <select name="date_range" class="form-control" style="flex:1; min-width:130px;">
        <option value="" data-i18n="discovery.dateAll">${esc(t('discovery.dateAll', locale))}</option>
        <option value="weekend" ${date_range === 'weekend' ? 'selected' : ''} data-i18n="discovery.dateWeekend">${esc(t('discovery.dateWeekend', locale))}</option>
        <option value="this_month" ${date_range === 'this_month' ? 'selected' : ''} data-i18n="events.thisMonth">${esc(t('events.thisMonth', locale))}</option>
        <option value="next_month" ${date_range === 'next_month' ? 'selected' : ''} data-i18n="discovery.dateNextMonth">${esc(t('discovery.dateNextMonth', locale))}</option>
      </select>
      <button type="submit" class="btn btn-cyan"><i class="fa-solid fa-magnifying-glass"></i> <span data-i18n="discovery.filter">${esc(t('discovery.filter', locale))}</span></button>
    </form>

    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(300px, 1fr)); gap:20px;">
      ${itemsHtml.length > 0 ? itemsHtml : emptyStateHtml}
    </div>

    <div style="margin-top:28px; background:#15365B; border:1px solid rgba(203,213,225,0.22); border-radius:12px; padding:14px 18px; font-size:12.5px; color:#CBD5E1; line-height:1.55;">
      <strong style="color:#F3EBDD;" data-i18n="coverage.crossBorderTitle">${esc(t('coverage.crossBorderTitle', locale))}</strong>
      <span data-i18n="coverage.crossBorderDesc">${esc(t('coverage.crossBorderDesc', locale))}</span>
    </div>
  </main>

  <!-- Pre-Launch Ticket Waitlist Modal (Dark-Only) -->
  <div id="discoveryWaitlistModal" style="display:none; position:fixed; inset:0; z-index:9999; background:rgba(15,23,42,0.78); align-items:center; justify-content:center; padding:16px;" onclick="if(event.target.id==='discoveryWaitlistModal') closeDiscoveryWaitlistModal();">
    <div style="background:#172333; border:1px solid rgba(203,213,225,0.24); border-radius:14px; max-width:440px; width:100%; padding:22px; color:#FFFFFF; box-shadow:0 24px 60px rgba(0,0,0,0.55);" onclick="event.stopPropagation()">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:10px;">
        <div style="font-size:17px; font-weight:800; color:#FFFFFF;"><i class="fa-solid fa-bell" style="color:#E36F45;"></i> <span data-i18n="waitlist.modalTitle">${esc(t('waitlist.modalTitle', locale))}</span></div>
        <button type="button" onclick="closeDiscoveryWaitlistModal()" aria-label="Close" style="background:transparent; border:none; color:#CBD5E1; font-size:22px; cursor:pointer; line-height:1;">&times;</button>
      </div>
      <div id="dwEventName" style="font-size:13.5px; font-weight:700; color:#F3EBDD; background:#24364D; border:1px solid rgba(203,213,225,0.2); border-radius:8px; padding:9px 12px; margin-bottom:14px;"></div>
      <form id="discoveryWaitlistForm" onsubmit="submitDiscoveryWaitlist(event)">
        <input type="hidden" id="dwEventId" value="" />
        <div style="margin-bottom:12px;">
          <label for="dwWhatsapp" style="display:block; font-size:12.5px; font-weight:700; color:#CBD5E1; margin-bottom:5px;" data-i18n="waitlist.waLabel">${esc(t('waitlist.waLabel', locale))}</label>
          <input type="tel" id="dwWhatsapp" required placeholder="62812... / +65..." style="width:100%; box-sizing:border-box; background:#24364D; border:1px solid rgba(203,213,225,0.28); border-radius:8px; padding:10px 12px; color:#FFFFFF; font-size:14px;" />
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:12px;">
          <div>
            <label for="dwQty" style="display:block; font-size:12.5px; font-weight:700; color:#CBD5E1; margin-bottom:5px;" data-i18n="waitlist.qtyLabel">${esc(t('waitlist.qtyLabel', locale))}</label>
            <select id="dwQty" style="width:100%; box-sizing:border-box; background:#24364D; border:1px solid rgba(203,213,225,0.28); border-radius:8px; padding:10px 12px; color:#FFFFFF; font-size:14px;">
              <option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4</option>
            </select>
          </div>
          <div>
            <label for="dwBudget" style="display:block; font-size:12.5px; font-weight:700; color:#CBD5E1; margin-bottom:5px;" data-i18n="waitlist.budgetLabel">${esc(t('waitlist.budgetLabel', locale))}</label>
            <input type="number" id="dwBudget" min="500000" step="50000" placeholder="1500000" style="width:100%; box-sizing:border-box; background:#24364D; border:1px solid rgba(203,213,225,0.28); border-radius:8px; padding:10px 12px; color:#FFFFFF; font-size:14px;" />
          </div>
        </div>
        <div style="margin-bottom:14px;">
          <label for="dwSeat" style="display:block; font-size:12.5px; font-weight:700; color:#CBD5E1; margin-bottom:5px;" data-i18n="waitlist.seatLabel">${esc(t('waitlist.seatLabel', locale))}</label>
          <input type="text" id="dwSeat" maxlength="100" placeholder="CAT 1 / Festival / VIP" style="width:100%; box-sizing:border-box; background:#24364D; border:1px solid rgba(203,213,225,0.28); border-radius:8px; padding:10px 12px; color:#FFFFFF; font-size:14px;" />
        </div>
        <div id="dwError" style="display:none; color:#FCA5A5; background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.35); border-radius:8px; padding:8px 10px; font-size:12.5px; margin-bottom:12px;"></div>
        <button type="submit" id="dwSubmitBtn" style="width:100%; background:#E36F45; color:#FFFFFF; border:none; border-radius:9px; padding:11px 16px; font-size:14px; font-weight:700; cursor:pointer;" data-i18n="waitlist.submitBtn">${esc(t('waitlist.submitBtn', locale))}</button>
      </form>
      <div id="dwSuccess" style="display:none; text-align:center; padding:8px 0;">
        <div style="font-size:28px; color:#34D399; margin-bottom:8px;"><i class="fa-solid fa-circle-check"></i></div>
        <div style="font-size:16px; font-weight:800; color:#FFFFFF; margin-bottom:6px;" data-i18n="waitlist.successTitle">${esc(t('waitlist.successTitle', locale))}</div>
        <p style="font-size:13px; color:#CBD5E1; margin:0 0 14px;" data-i18n="waitlist.successDesc">${esc(t('waitlist.successDesc', locale))}</p>
        <a id="dwWaFollowup" href="https://wa.me/6281299927378" target="_blank" rel="noopener noreferrer" style="display:inline-flex; align-items:center; justify-content:center; gap:7px; width:100%; box-sizing:border-box; background:#15365B; color:#F3EBDD; border:1px solid rgba(203,213,225,0.3); border-radius:9px; padding:10px 14px; font-size:13px; font-weight:700; text-decoration:none; margin-bottom:8px;"><i class="fa-brands fa-whatsapp"></i> <span data-i18n="waitlist.whatsappFollowup">${esc(t('waitlist.whatsappFollowup', locale))}</span></a>
        <button type="button" onclick="closeDiscoveryWaitlistModal()" style="width:100%; background:#24364D; color:#CBD5E1; border:1px solid rgba(203,213,225,0.22); border-radius:9px; padding:9px 14px; font-size:13px; font-weight:600; cursor:pointer;" data-i18n="modals.closeBtn">${esc(t('modals.closeBtn', locale))}</button>
      </div>
    </div>
  </div>
  <script src="/js/pic-coverage.js"></script>
  <script src="/js/gtm-funnel.js"></script>
  <script>
    function openDiscoveryWaitlistModal(eventId, eventTitle) {
      var modal = document.getElementById('discoveryWaitlistModal');
      if (!modal) return;
      document.getElementById('dwEventId').value = eventId || '';
      document.getElementById('dwEventName').textContent = eventTitle || eventId || '';
      document.getElementById('dwError').style.display = 'none';
      document.getElementById('dwSuccess').style.display = 'none';
      document.getElementById('discoveryWaitlistForm').style.display = 'block';
      document.getElementById('dwSubmitBtn').disabled = false;
      modal.style.display = 'flex';
      if (window.TikumGtm) window.TikumGtm.track('WAITLIST_OPENED', eventId || null, { source_surface: 'events_catalog' });
    }
    function closeDiscoveryWaitlistModal() {
      var modal = document.getElementById('discoveryWaitlistModal');
      if (modal) modal.style.display = 'none';
    }
    async function submitDiscoveryWaitlist(ev) {
      ev.preventDefault();
      var errEl = document.getElementById('dwError');
      var btn = document.getElementById('dwSubmitBtn');
      errEl.style.display = 'none';
      btn.disabled = true;
      try {
        var eventId = document.getElementById('dwEventId').value;
        var eventTitle = document.getElementById('dwEventName').textContent;
        var whatsapp = document.getElementById('dwWhatsapp').value.trim();
        var qty = parseInt(document.getElementById('dwQty').value, 10) || 1;
        var seat = document.getElementById('dwSeat').value.trim();
        var budgetRaw = document.getElementById('dwBudget').value.trim();
        var attr = (window.TikumGtm && typeof window.TikumGtm.getAttribution === 'function') ? window.TikumGtm.getAttribution() : {};
        var payload = {
          event_id: eventId,
          contact_whatsapp: whatsapp,
          quantity: qty,
          seat_preference: seat || null,
          max_budget_idr: budgetRaw ? Number(budgetRaw) : null,
          locale: (window.TikumI18n && window.TikumI18n.getLang) ? window.TikumI18n.getLang() : '${esc(locale)}',
          utm_source: attr.utm_source || null,
          utm_medium: attr.utm_medium || null,
          utm_campaign: attr.utm_campaign || null,
          referrer_path: attr.referrer_path || null
        };
        var res = await fetch('/api/mvp/waitlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        var data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Gagal mendaftar waitlist.');
        }
        if (window.TikumGtm) window.TikumGtm.track('WAITLIST_SUBMITTED', eventId || null, { source_surface: 'events_catalog' });
        var waMsg = 'Halo TIKUM, saya sudah mendaftar waitlist (' + (data.waitlistId || '') + ') untuk event: ' + eventTitle;
        document.getElementById('dwWaFollowup').href = 'https://wa.me/6281299927378?text=' + encodeURIComponent(waMsg);
        document.getElementById('discoveryWaitlistForm').style.display = 'none';
        document.getElementById('dwSuccess').style.display = 'block';
      } catch (err) {
        errEl.textContent = err.message || 'Gagal mendaftar waitlist.';
        errEl.style.display = 'block';
        btn.disabled = false;
      }
    }
  </script>

  ${renderFooterHtml(locale)}
  ${renderSharedFooterScripts()}
</body>
</html>`;

  res.type('html').send(html);
});

/**
 * GET /events/kota/:city
 * GEO-First SSR City Landing Page with ItemList + BreadcrumbList JSON-LD
 */
router.get('/events/kota/:city', (req, res) => {
  const { getPublicCities, getPublicEvents, slugifyCity } = require('./publicCatalogProjection');
  const { renderCityLandingPage } = require('./geoCityPage');
  const targetSlug = slugifyCity(String(req.params.city || '').slice(0, 80));
  if (!targetSlug) {
    return res.status(404).type('html').send('<!DOCTYPE html><html><head><title>Kota Tidak Ditemukan — TIKUM</title><meta name="robots" content="noindex,follow"></head><body><h1>Kota tidak ditemukan</h1><a href="/events">Kembali ke Katalog Event</a></body></html>');
  }
  const allCities = getPublicCities().cities;
  const cityEntry = allCities.find(c => c.slug === targetSlug);
  if (!cityEntry || cityEntry.total_count === 0) {
    return res.status(404).type('html').send('<!DOCTYPE html><html><head><title>Kota Tidak Ditemukan — TIKUM</title><meta name="robots" content="noindex,follow"></head><body><h1>Belum ada event publik di kota ini</h1><a href="/events">Kembali ke Katalog Event</a></body></html>');
  }
  const eventsData = getPublicEvents({ city: targetSlug, status: 'all', limit: 100 });
  const locale = resolveRequestLocale(req);
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  res.setHeader('Vary', 'Cookie, Accept-Language');
  return res.type('html').send(renderCityLandingPage({ cityEntry, events: eventsData.events, allCities, locale }));
});

/**
 * GET /events/city/:city
 * City Landing Page
 */
router.get('/events/city/:city', (req, res) => {
  const { slugifyCity } = require('./publicCatalogProjection');
  const slug = slugifyCity(String(req.params.city || '').slice(0, 80));
  if (slug) return res.redirect(301, `/events/kota/${encodeURIComponent(slug)}`);
  res.redirect(301, `/events?city=${encodeURIComponent(req.params.city)}`);
});

/**
 * GET /events/category/:category
 * Category Landing Page
 */
router.get('/events/category/:category', (req, res) => {
  res.redirect(301, `/events?category=${encodeURIComponent(req.params.category)}`);
});

/**
 * GET /promoters & /promoters/apmi
 * APMI Promoters Directory & Verified Events Archive Hub
 */
router.get(['/promoters', '/promoters/apmi'], (req, res) => {
  const locale = resolveRequestLocale(req);
  const directory = apmiPromoterRegistry.getAllPromotersWithEvents(canonicalRegistry);
  const assoc = directory.association;

  const memberCardsHtml = directory.members.map(m => {
    return `
      <div class="promoter-card" style="background:#131d31; border:1px solid #1e293b; border-radius:12px; padding:24px; display:flex; flex-direction:column; justify-content:space-between;">
        <div>
          <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px;">
            <div>
              <span class="badge badge-sm" style="background:#0ea5e9; color:#fff; font-weight:700;">APMI MEMBER</span>
              <h3 style="font-size:20px; font-weight:800; color:#f8fafc; margin:8px 0 4px;">
                <a href="/promoters/apmi/${m.slug}" style="color:inherit; text-decoration:none;">${m.name}</a>
              </h3>
              <div style="font-size:12px; color:#64748b;">${m.legal_name}</div>
            </div>
            ${m.website ? `<a href="${m.website}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary" style="font-size:11px;"><i class="fa-solid fa-arrow-up-right-from-square"></i> Web</a>` : ''}
          </div>

          <p style="color:#94a3b8; font-size:13px; line-height:1.5; margin-bottom:16px;">${m.bio}</p>

          <div style="margin-bottom:16px;">
            <div style="font-size:11px; font-weight:700; color:#cbd5e1; text-transform:uppercase; margin-bottom:6px;">Festival &amp; Konser Ikonik:</div>
            <div style="display:flex; flex-wrap:wrap; gap:6px;">
              ${(m.signature_events || []).map(sig => `<span style="background:#1e293b; color:#38bdf8; font-size:11px; padding:3px 8px; border-radius:6px;">${sig}</span>`).join('')}
            </div>
          </div>
        </div>

        <div style="border-top:1px solid #1e293b; padding-top:14px; margin-top:8px; display:flex; justify-content:space-between; align-items:center;">
          <div style="font-size:12px; color:#10b981; font-weight:700;">
            <i class="fa-solid fa-calendar-check"></i> ${m.event_metrics.total_events} Event Terdata (${m.event_metrics.upcoming_events} Mendatang)
          </div>
          <a href="/promoters/apmi/${m.slug}" class="btn btn-sm btn-primary" style="font-size:12px;">Lihat Jadwal Event</a>
        </div>
      </div>
    `;
  }).join('');

  const html = `<!DOCTYPE html>
<html lang="${locale}" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Direktori Promotor Musik Indonesia (APMI) &amp; Arsip Jadwal Konser Resmi | Tikum</title>
  <meta name="description" content="Arsip direktori resmi asosiasi promotor musik Indonesia (APMI). Jelajahi daftar promotor resmi, festival musik, dan jadwal konser terverifikasi di Indonesia.">
  <link rel="canonical" href="https://tikum.app/promoters/apmi">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  ${renderSharedHeadAssets()}
  <link rel="stylesheet" href="/css/style.css">
</head>
<body class="dark-mode">
  ${renderSharedHeader({ variant: HEADER_VARIANTS.PUBLIC, activeNav: 'events', locale })}

  <main class="container" style="padding-top:40px; padding-bottom:60px;">
    <div style="text-align:center; max-width:800px; margin:0 auto 36px;">
      <div class="hero-pill"><i class="fa-solid fa-certificate"></i> ASOSIASI PROMOTOR MUSIK INDONESIA (APMI)</div>
      <h1 style="font-size:32px; font-weight:800; letter-spacing:-0.5px; margin:14px 0;">Direktori Promotor Resmi &amp; Ekosistem Musik Indonesia</h1>
      <p style="color:#94a3b8; font-size:15px; line-height:1.6;">
        Arsip terakreditasi asosiasi promotor musik Indonesia (APMI). Temukan profil promotor resmi, rekam jejak festival legendaris, dan jadwal konser resmi yang diselenggarakan di seluruh Indonesia.
      </p>
      <div style="display:flex; justify-content:center; gap:16px; margin-top:16px; font-size:13px; color:#38bdf8;">
        <span><i class="fa-solid fa-building"></i> ${directory.total_members} Promotor Terakreditasi</span>
        <span>&bull;</span>
        <span><a href="https://apmi.co.id/#members" target="_blank" rel="noopener noreferrer" style="color:inherit; text-decoration:underline;">Kunjungi Portal Resmi APMI</a></span>
      </div>
    </div>

    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(340px, 1fr)); gap:24px;">
      ${memberCardsHtml}
    </div>
  </main>

  ${renderFooterHtml(locale)}
  ${renderSharedFooterScripts()}
</body>
</html>`;

  res.type('html').send(html);
});

/**
 * GET /promoters/apmi/:slug
 * Individual APMI Promoter Profile & Event Showcase Page
 */
router.get('/promoters/apmi/:slug', (req, res) => {
  const locale = resolveRequestLocale(req);
  const result = apmiPromoterRegistry.getEventsForPromoter(req.params.slug, canonicalRegistry);
  if (!result) {
    return res.status(404).send(`<!DOCTYPE html>
      <html><head><title>Promotor Tidak Ditemukan — Tikum</title></head>
      <body style="font-family:sans-serif; background:#0f172a; color:#fff; text-align:center; padding:50px;">
        <h2>Promotor APMI Tidak Ditemukan</h2>
        <p>Promotor yang Anda cari tidak terdaftar dalam direktori resmi APMI.</p>
        <a href="/promoters/apmi" style="color:#38bdf8;">Kembali ke Direktori APMI</a>
      </body></html>`);
  }

  const { promoter, events } = result;

  const eventsListHtml = events.all.length > 0 ? events.all.map(e => `
    <div style="background:#131d31; border:1px solid #1e293b; border-radius:10px; padding:18px; margin-bottom:12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
      <div>
        <div style="display:flex; gap:8px; align-items:center; margin-bottom:6px;">
          <span class="badge badge-sm">${e.event_type || e.category}</span>
          <span style="font-size:12px; color:#38bdf8;"><i class="fa-solid fa-location-dot"></i> ${e.city}</span>
          <span style="font-size:12px; color:#94a3b8;"><i class="fa-solid fa-calendar-day"></i> ${e.start_date || e.date}</span>
        </div>
        <h4 style="font-size:16px; margin:0; color:#f8fafc;">${e.canonical_name}</h4>
        <div style="font-size:12px; color:#64748b; margin-top:4px;">${e.venue_name}</div>
      </div>
      <a href="/events/${e.slug}" class="btn btn-sm btn-primary">Lihat Detail Event</a>
    </div>
  `).join('') : `<div style="text-align:center; padding:40px; color:#64748b; background:#131d31; border-radius:10px;">Belum ada jadwal konser aktif dari promotor ini di kalender terverifikasi.</div>`;

  const html = `<!DOCTYPE html>
<html lang="${locale}" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${promoter.name} — Profil Promotor Musik Resmi APMI &amp; Jadwal Event | Tikum</title>
  <meta name="description" content="Profil resmi ${promoter.name} (${promoter.legal_name}), anggota Asosiasi Promotor Musik Indonesia (APMI). Lihat rekam jejak festival dan jadwal konser terverifikasi.">
  <link rel="canonical" href="https://tikum.app/promoters/apmi/${promoter.slug}">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  ${renderSharedHeadAssets()}
  <link rel="stylesheet" href="/css/style.css">
</head>
<body class="dark-mode">
  ${renderSharedHeader({ variant: HEADER_VARIANTS.PUBLIC, activeNav: 'events', locale })}

  <main class="container" style="padding-top:40px; padding-bottom:60px; max-width:900px;">
    <div style="margin-bottom:24px;">
      <a href="/promoters/apmi" style="color:#38bdf8; text-decoration:none; font-size:14px;"><i class="fa-solid fa-arrow-left"></i> Kembali ke Direktori Promotor APMI</a>
    </div>

    <div style="background:#131d31; border:1px solid #1e293b; border-radius:14px; padding:32px; margin-bottom:30px;">
      <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:16px;">
        <div>
          <span class="badge badge-sm" style="background:#0ea5e9; color:#fff; font-weight:700;">PROMOTOR TERAKREDITASI APMI</span>
          <h1 style="font-size:28px; font-weight:800; color:#f8fafc; margin:10px 0 4px;">${promoter.name}</h1>
          <div style="color:#64748b; font-size:14px;">${promoter.legal_name}</div>
        </div>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          ${promoter.website ? `<a href="${promoter.website}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary"><i class="fa-solid fa-globe"></i> Website Resmi</a>` : ''}
          ${promoter.instagram ? `<a href="${promoter.instagram}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary"><i class="fa-brands fa-instagram"></i> Instagram</a>` : ''}
        </div>
      </div>

      <p style="color:#cbd5e1; font-size:15px; line-height:1.6; margin-top:20px;">
        ${promoter.bio}
      </p>

      <div style="margin-top:24px; padding-top:20px; border-top:1px solid #1e293b;">
        <div style="font-size:12px; font-weight:700; color:#94a3b8; text-transform:uppercase; margin-bottom:8px;">Festival &amp; Konser Ikonik:</div>
        <div style="display:flex; flex-wrap:wrap; gap:8px;">
          ${(promoter.signature_events || []).map(s => `<span style="background:#1e293b; color:#38bdf8; font-size:13px; padding:4px 12px; border-radius:8px; font-weight:600;">${s}</span>`).join('')}
        </div>
      </div>
    </div>

    <div>
      <h2 style="font-size:22px; font-weight:800; color:#f8fafc; margin-bottom:16px;">
        <i class="fa-solid fa-list-check"></i> Kalender Event Resmi (${events.total} Event)
      </h2>
      ${eventsListHtml}
    </div>
  </main>

  ${renderFooterHtml(locale)}
  ${renderSharedFooterScripts()}
</body>
</html>`;

  res.type('html').send(html);
});

// ==========================================
// 2. PUBLIC DISCOVERY REST APIS
// ==========================================

/**
 * GET /api/discovery/events
 * JSON listing of canonical events with search, city, category filters
 * Core canonical handler for GET /api/events and GET /api/discovery/events
 * Supports:
 * - Sorting:
 *   sort=nearest (Haversine distance ASC + event_date ASC)
 *   sort=upcoming (Strict chronological event_date ASC)
 *   sort=popular (popularity_score DESC)
 *   sort=trending (demand velocity)
 *   sort=local_gems (deterministic regional score DESC)
 * - Filtering: q, city, province, category, artist, venue, promoter, date_from, date_to, verified_only, status
 */
function handleGetEvents(req, res) {
  const locale = resolveRequestLocale(req);
  const {
    q, city, province, country, category, category_group, artist, venue, promoter,
    date_from, date_to, verified_only, status, include_past, scope,
    sort = 'nearest', lat, lng, user_city, limit = 100, page = 1
  } = req.query;

  // Cache Integrity: Prevent stale caching of event listings
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const hygiene = require('./CatalogHygienePolicy');
  let allEvents = canonicalRegistry.getAllEvents().filter(e => !require('./CatalogSafety').isUnverifiedLead(e));
  const showAllOrPast = include_past === 'true' || scope === 'all' || req.query.include_archived === 'true';
  const now = publicEventClock(req);
  const todayWib = hygiene.getTodayWibIso(now);
  allEvents = hygiene.deduplicateEvents(allEvents.filter(e => publicCatalogEvent(e, todayWib, showAllOrPast)));

  const searchTerm = (q || req.query.search || req.query.query || '').trim();

  // 1. Text search
  if (searchTerm) {
    const term = searchTerm.toLowerCase();
    allEvents = allEvents.filter(e =>
      (e.canonical_name || e.title || '').toLowerCase().includes(term) ||
      (e.venue_name || e.venue || '').toLowerCase().includes(term) ||
      (e.city || '').toLowerCase().includes(term) ||
      (e.country || '').toLowerCase().includes(term) ||
      (e.artist || '').toLowerCase().includes(term) ||
      (Array.isArray(e.artists) && e.artists.some(a => a.toLowerCase().includes(term)))
    );
  }

  // 2. City filter
  if (city && city.trim()) {
    const cleanCity = city.toLowerCase().trim();
    allEvents = allEvents.filter(e => (e.city || '').toLowerCase() === cleanCity || (e.city || '').toLowerCase().includes(cleanCity));
  }

  // 2b. Country filter (supports Indonesia, Singapore, Malaysia, Thailand, Philippines, Vietnam and ISO codes)
  if (country && country.trim()) {
    const cleanCountry = country.toLowerCase().trim();
    const countryCodeMap = {
      'id': 'indonesia',
      'sg': 'singapore',
      'my': 'malaysia',
      'th': 'thailand',
      'ph': 'philippines',
      'vn': 'vietnam'
    };
    const targetCountry = countryCodeMap[cleanCountry] || cleanCountry;
    allEvents = allEvents.filter(e => {
      const eCountry = (e.country || 'Indonesia').toLowerCase().trim();
      return eCountry === targetCountry || eCountry.includes(targetCountry);
    });
  }

  // 3. Province filter
  if (province && province.trim()) {
    const cleanProv = province.toLowerCase().trim();
    allEvents = allEvents.filter(e => (e.province || '').toLowerCase().includes(cleanProv));
  }

  // 4. Category filter (supports exact event_type, category, and broad category_group)
  const catFilter = (category || category_group || '').toUpperCase().trim();
  if (catFilter && catFilter !== 'ALL') {
    allEvents = allEvents.filter(e => {
      const eCat = (e.event_type || e.category || '').toUpperCase().trim();
      const eGroup = (e.category_group || '').toUpperCase().trim();
      return eCat === catFilter || eGroup === catFilter || (eGroup && eGroup.includes(catFilter));
    });
  }

  // 5. Artist filter
  if (artist && artist.trim()) {
    const cleanArtist = artist.toLowerCase().trim();
    allEvents = allEvents.filter(e =>
      (e.artist || '').toLowerCase().includes(cleanArtist) ||
      (Array.isArray(e.artists) && e.artists.some(a => a.toLowerCase().includes(cleanArtist)))
    );
  }

  // 6. Venue filter
  if (venue && venue.trim()) {
    const cleanVenue = venue.toLowerCase().trim();
    allEvents = allEvents.filter(e => (e.venue_name || e.venue || '').toLowerCase().includes(cleanVenue));
  }

  // 7. Promoter filter
  if (promoter && promoter.trim()) {
    const cleanPromoter = promoter.toLowerCase().trim();
    allEvents = allEvents.filter(e => (e.organizer_name || '').toLowerCase().includes(cleanPromoter));
  }

  // 8. Date range filters
  if (date_from) {
    allEvents = allEvents.filter(e => (e.start_date || e.date) >= date_from);
  }
  if (date_to) {
    allEvents = allEvents.filter(e => (e.start_date || e.date) <= date_to);
  }

  // 9. Status & Fail-Closed Triple Gate (Temporal + Lifecycle + Provenance)
  if (!showAllOrPast) {
    allEvents = allEvents.filter(e => {
      const evStatus = (e.status || '').toUpperCase();
      const evLifecycle = (e.lifecycle_status || '').toUpperCase();
      if (evStatus === 'CANCELLED' || evStatus === 'DIBATALKAN' || evLifecycle === 'CANCELLED') return false;
      if (evStatus === 'ARCHIVED' || evLifecycle === 'ARCHIVED' ||
        evStatus === 'ARCHIVED_WITH_OPEN_OPERATIONS' || evLifecycle === 'ARCHIVED_WITH_OPEN_OPERATIONS') return false;
      if (e.archive_status === 'ARCHIVED' || e.archive_status === 'ARCHIVED_WITH_OPEN_OPERATIONS') return false;
      if (EventTemporalLifecycleEngine.isEventArchived(e, now)) return false;
      const eligibleDates = hygiene.getEligibleShowDates(e, todayWib);
      if (eligibleDates.length === 0) {
        if (EventTemporalLifecycleEngine.isEventExpired(e, now)) return false;
        if (!EventTemporalLifecycleEngine.isEventUpcoming(e, now)) return false;
      }
      if (['COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS', 'DUPLICATE_MERGED'].includes(evLifecycle) ||
        ['COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS', 'DUPLICATE_MERGED'].includes(evStatus)) return false;
      if (eligibleDates.length === 0 && (['LIVE', 'IN_PROGRESS'].includes(evLifecycle) || evStatus === 'LIVE')) return false;
      const isVerified = e.is_verified === true && e.public_visibility !== false &&
        ['VERIFIED', 'PRIMARY_SOURCE_VERIFIED', 'PARTIALLY_VERIFIED'].includes(e.verification_status);
      const hasProvenance = Boolean(e.source_url && e.evidence_hash && e.verified_at);
      if (!isVerified || !hasProvenance) return false;

      // STRICT RP 500.000 PRICE FILTER: Events with lowest price < 500k are EXCLUDED unless explicitly requested
      if (status && status.trim()) {
        const qStatus = status.toUpperCase();
        if (qStatus !== 'UPCOMING' && qStatus !== 'ON_SALE' && evStatus !== qStatus && evLifecycle !== qStatus) return false;
      }
      return true;
    });

    // W3 Cross-Source Public Feed Deduplication & Image Provenance Resolution:
    // Ensure pre-existing cross-source duplicate rows (e.g. snapshot vs live LOKET with differing title formatting)
    // collapse into a single public card with combined multi-source provenance and highest-priority verified image.
    allEvents = deduplicateAndEnrichPublicEvents(allEvents);
  } else {
    if (status && status.trim()) {
      const qStatus = status.toUpperCase();
      allEvents = allEvents.filter(e => (e.verification_status || '').toUpperCase() === qStatus || (e.status || '').toUpperCase() === qStatus || (e.lifecycle_status || '').toUpperCase() === qStatus);
    }
    allEvents = allEvents.map(e => ({
      ...e,
      ...EventVisualProvenanceService.resolveCatalogEventImageProvenance(e, e.metadata || {})
    }));
  }

  // Resolve user coordinates for spatial distance calculation
  let userLat = lat !== undefined && lat !== '' ? Number(lat) : null;
  let userLng = lng !== undefined && lng !== '' ? Number(lng) : null;

  if ((userLat === null || userLng === null) && user_city) {
    const matchedCity = cityRegistry.findCity(user_city);
    if (matchedCity) {
      userLat = matchedCity.lat;
      userLng = matchedCity.lng;
    }
  }

  // Enrich with distance_km if coordinates available
  const enriched = allEvents.map(e => {
    let dist = null;
    if (userLat !== null && userLng !== null) {
      const eLat = e.lat || (cityRegistry.findCity(e.city) ? cityRegistry.findCity(e.city).lat : null);
      const eLng = e.lng || (cityRegistry.findCity(e.city) ? cityRegistry.findCity(e.city).lng : null);
      if (eLat !== null && eLng !== null) {
        dist = CityRegistry.haversineDistanceKm(userLat, userLng, eLat, eLng);
      }
    }
    const presentation = catalogPresentation(e, todayWib);
    const eligibleShowDates = hygiene.getEligibleShowDates(e, todayWib);
    const normalizedShowDates = hygiene.normalizeShowDates(e);
    const isReadOnlyWindow = hygiene.isReadOnlyWindowEvent(e, todayWib);
    const lastShowDate = hygiene.getLastShowDateWib(e);
    const isPastEvent = Boolean(lastShowDate && lastShowDate < todayWib);
    const effectiveResaleEnabled = isReadOnlyWindow || isPastEvent ? false : presentation.resale_listing_enabled;
    const activeListings = effectiveResaleEnabled ? getActiveResaleListings(e.event_id) : [];
    const { PRICING_CONFIG } = require('../config/pricingConfig');
    const { calculateHybridFeeV3, FEE_POLICY_V3 } = require('../pricing/DualTierFeePolicy');
    let bestAllIn = null;
    for (const al of activeListings) {
      const base = Math.max(0, Math.round(al.price || 0));
      if (!base) continue;
      const tier = String(al.fulfillment_type || 'SELLER_MANAGED').toUpperCase() === 'TIKUM_VENUE_PIC' ? 'TIKUM_VENUE_PIC' : 'SELLER_MANAGED';
      const effPolicy = al.pricing_policy_version || process.env.ACTIVE_FEE_POLICY_VERSION || PRICING_CONFIG.ACTIVE_FEE_POLICY_VERSION;
      const total = effPolicy === FEE_POLICY_V3.version
        ? calculateHybridFeeV3({ ticketPrice: base, quantity: 1, fulfillmentType: tier }).buyer_total_amount
        : effPolicy === 'V2_DUAL_TIER'
        ? calculateDualTierFees({ ticketPrice: base, quantity: 1, fulfillmentType: tier }).buyer_total_amount
        : base + Math.min(base, Math.max(35000, Math.min(300000, Math.round((base * 6) / 100))));
      if (!bestAllIn || total < bestAllIn.total) bestAllIn = { total, tier };
    }
    return {
      ...e,
      distance_km: dist,
      active_listings_count: activeListings.length,
      resale_available: activeListings.length > 0,
      resale_listings_count: activeListings.length,
      resale_price_min: activeListings.length > 0 ? Math.min(...activeListings.map(l => l.price)) : null,
      resale_price_max: activeListings.length > 0 ? Math.max(...activeListings.map(l => l.price)) : null,
      resale_all_in_price_min: bestAllIn ? bestAllIn.total : null,
      resale_fulfillment_type: bestAllIn ? bestAllIn.tier : null,
      primary_price_min: (e.min_price !== undefined && e.min_price !== null) ? Number(e.min_price) : null,
      primary_price_max: (e.max_price !== undefined && e.max_price !== null) ? Number(e.max_price) : null,
      price_min: activeListings.length > 0 ? Math.min(...activeListings.map(l => l.price)) : (e.min_price || null),
      price_max: activeListings.length > 0 ? Math.max(...activeListings.map(l => l.price)) : (e.max_price || null),
      demand_score: e.popularity_score || 0,
      ...presentation,
      resale_listing_enabled: effectiveResaleEnabled,
      ...(isReadOnlyWindow ? {
        hero_page: false,
        hero_candidate: false,
        routing_bucket: 'STANDARD_CATALOG',
        lifecycle_status: 'UPCOMING',
        is_past: false,
        read_only_window: true,
        listing_window_status: 'CLOSED_READ_ONLY',
        listing_window_label: 'Jendela listing ditutup'
      } : {
        is_past: isPastEvent,
        read_only_window: false,
        listing_window_status: isPastEvent ? 'PAST' : 'OPEN',
        listing_window_label: isPastEvent ? 'Acara telah selesai' : null
      }),
      show_dates: normalizedShowDates.length > 0 ? normalizedShowDates : null,
      eligible_show_dates: eligibleShowDates,
      ticketing_status: presentation.ticket_status || 'UNKNOWN',
      official_ticket_status: presentation.ticket_status || 'UNKNOWN',
      start_time: e.start_time || (e.event_start_at ? e.event_start_at.split('T')[1]?.substring(0, 5) : null),
      end_time: e.end_time || (e.event_end_at ? e.event_end_at.split('T')[1]?.substring(0, 5) : null)
    };
  }).map(item => attachLocalization(item, locale));

  // Sorting
  const sortMode = String(sort).toLowerCase().trim();
  if (sortMode === 'nearest') {
    // If user coordinates available: sort by distance_km ASC, then event_date ASC
    // If coordinates NOT available: sort by event_date ASC (chronological fallback)
    enriched.sort((a, b) => {
      if (a.distance_km !== null && b.distance_km !== null) {
        if (a.distance_km !== b.distance_km) return a.distance_km - b.distance_km;
      } else if (a.distance_km !== null) {
        return -1;
      } else if (b.distance_km !== null) {
        return 1;
      }
      const dateA = a.start_date || a.date || '9999-99-99';
      const dateB = b.start_date || b.date || '9999-99-99';
      return dateA.localeCompare(dateB);
    });
  } else if (sortMode === 'upcoming') {
    // Strict chronological sort: event_date ASC
    enriched.sort((a, b) => {
      const dateA = a.start_date || a.date || '9999-99-99';
      const dateB = b.start_date || b.date || '9999-99-99';
      return dateA.localeCompare(dateB);
    });
  } else if (sortMode === 'popular') {
    // Ground-truth popularity score DESC
    enriched.sort((a, b) => (b.popularity_score || 0) - (a.popularity_score || 0));
  } else if (sortMode === 'trending') {
    // Demand velocity / recency
    enriched.sort((a, b) => {
      const trendA = (a.popularity_score || 0) + (a.context_signals?.is_imminent ? 15 : 0);
      const trendB = (b.popularity_score || 0) + (b.context_signals?.is_imminent ? 15 : 0);
      return trendB - trendA;
    });
  } else if (sortMode === 'local_gems') {
    // Deterministic local gems score DESC
    enriched.sort((a, b) => (b.local_gems_score || 0) - (a.local_gems_score || 0));
  } else if (sortMode === 'newest') {
    // Ingestion recency
    enriched.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  }

  res.json({
    success: true,
    total: enriched.length,
    sort: sortMode,
    user_location: (userLat !== null && userLng !== null) ? { lat: userLat, lng: userLng, city: user_city || null } : null,
    events: enriched
  });
}

// Canonical Discovery REST API endpoints
router.get('/api/events', handleGetEvents);
router.get('/api/discovery/events', handleGetEvents);

/**
 * GET /api/discovery/event-policy-registry
 * Primary Ticketing Box Event Discovery & Policy Registry Seeding (>= IDR 300,000)
 */
router.get('/api/discovery/event-policy-registry', (req, res) => {
  const includePast = req.query.include_past === 'true' || req.query.status === 'PAST';
  let events = eventPolicyRegistry.getAllEvents(req.query);
  if (!includePast) {
    events = EventLifecycleService.filterActiveEvents(events, req.query.now);
  }
  const summary = eventPolicyRegistry.getSummary();
  res.json({
    success: true,
    count: events.length,
    summary,
    events
  });
});

/**
 * GET /api/discovery/events-qualified
 * Returns events qualified for secondary listing & escrow protection (min price >= 300k IDR).
 */
router.get('/api/discovery/events-qualified', (req, res) => {
  const minPrice = Math.max(300000, parseInt(req.query.min_price, 10) || 300000);
  const includePast = req.query.include_past === 'true' || req.query.status === 'PAST';
  let events = eventPolicyRegistry.getQualifiedEvents({
    ...req.query,
    minPrice,
    sort: req.query.sort || 'hype',
    includePast
  });
  events = events.filter(e => !require('./CatalogSafety').isUnverifiedLead(e));
  const hygiene = require('./CatalogHygienePolicy');
  const todayWib = hygiene.getTodayWibIso(publicEventClock(req));
  events = events.filter(e => hygiene.isInEventWindow(e, todayWib) ||
    (includePast && hygiene.getEffectiveEventDateWib(e) && hygiene.getEffectiveEventDateWib(e) < todayWib));
  if (!includePast) {
    events = EventLifecycleService.filterActiveEvents(events, req.query.now);
  }
  res.json({
    success: true,
    min_price: minPrice,
    count: events.length,
    events
  });
});

/**
 * GET /api/discovery/past-events
 * Dedicated query for past/concluded events with pagination and search.
 */
router.get('/api/discovery/past-events', (req, res) => {
  const result = EventLifecycleService.getPastEvents({
    page: req.query.page,
    limit: req.query.limit,
    q: req.query.q,
    category: req.query.category,
    city: req.query.city,
    year: req.query.year,
    now: req.query.now
  });
  res.json(result);
});

/**
 * Retired legacy archive entry point. Scheduled and operator runs use the durable GET route.
 */
router.post('/api/cron/archive-past-events', requireCronBearer, (req, res) => res.set('Allow', 'GET').sendStatus(405));

/**
 * POST /api/cron/scan-primary-events
 * Bi-weekly primary box office discovery sweep (>= IDR 300,000). Protected by CRON_SECRET.
 */
router.post('/api/cron/scan-primary-events', requireCronBearer, (req, res) => {
  try {
    const report = PrimaryEventScannerService.scanAllSources({
      force: req.query.force === 'true' || req.body?.force === true,
      now: req.query.now || req.body?.now
    });
    res.json({
      success: report.success,
      report
    });
  } catch (err) {
    console.error('scan-primary-events cron error:', err);
    res.status(err.code === 'EROFS' ? 200 : 500).json({
      success: false,
      error: err.message,
      code: err.code || 'CRON_SCANNER_ERROR'
    });
  }
});

/**
 * POST /api/cron/publish-seo-blog
 * Twice-weekly automated SEO blog publication pipeline. Protected by CRON_SECRET.
 */
router.post('/api/cron/publish-seo-blog', requireCronBearer, (req, res) => {
  try {
    const report = SeoBlogEngine.publishDueArticles({
      now: req.query.now || req.body?.now
    });
    res.json({
      success: report.success,
      report
    });
  } catch (err) {
    console.error('publish-seo-blog cron error:', err);
    res.status(err.code === 'EROFS' ? 200 : 500).json({
      success: false,
      error: err.message,
      code: err.code || 'CRON_BLOG_ERROR'
    });
  }
});

router.get('/api/discovery/event-policy-registry/:id', (req, res) => {
  const event = eventPolicyRegistry.getEventById(req.params.id);
  if (!event) {
    return res.status(404).json({
      success: false,
      error: `Event '${req.params.id}' not found in Event Policy Registry`,
      code: 'EVENT_NOT_FOUND'
    });
  }
  res.json({
    success: true,
    event
  });
});

/**
 * GET /api/events/archived and GET /api/discovery/events/archived
 * Phase 9: Returns preserved archived events (not shown on default homepage)
 */
function stripHeavyArchiveFields(event) {
  if (!event || typeof event !== 'object') return event;
  const { observations, raw_observations, raw_payload, ...rest } = event;
  let cleanedMetadata = rest.metadata;
  if (cleanedMetadata && typeof cleanedMetadata === 'object') {
    const { observations: _metaObs, raw_observations: _metaRaw, evidence_blobs: _blobs, ...metaRest } = cleanedMetadata;
    cleanedMetadata = metaRest;
  }
  return { ...rest, metadata: cleanedMetadata };
}

async function mergeArchivedCatalogEvents(now = new Date()) {
  const hygiene = require('./CatalogHygienePolicy');
  const todayWib = hygiene.getTodayWibIso(now instanceof Date ? now : new Date(now));
  const registryEvents = canonicalRegistry.getAllEvents();
  let repoArchived = [];
  try {
    const repo = getCatalogRepository();
    if (repo && typeof repo.getArchivedEvents === 'function') {
      if (!repo.initialized && typeof repo.init === 'function') {
        await repo.init().catch(() => { });
      }
      const rows = await repo.getArchivedEvents(now);
      if (Array.isArray(rows)) repoArchived = rows;
    }
  } catch (_) { }

  const byKey = new Map();
  for (const ev of registryEvents) {
    if (!ev) continue;
    const key = String(ev.id || ev.event_id || ev.slug || '');
    if (key) byKey.set(key, ev);
  }
  for (const ev of repoArchived) {
    if (!ev) continue;
    const key = String(ev.id || ev.event_id || ev.slug || '');
    if (key) byKey.set(key, { ...(byKey.get(key) || {}), ...ev });
  }

  return {
    allEvents: Array.from(byKey.values()),
    todayWib,
    hygiene
  };
}

async function handleGetArchivedEvents(req, res) {
  // Edge Cache: Archived events rarely change
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');

  const now = (req.query.now || req.headers['x-simulate-clock'] || process.env.SIMULATE_NOW)
    ? new Date(req.query.now || req.headers['x-simulate-clock'] || process.env.SIMULATE_NOW)
    : new Date();

  const { allEvents, todayWib, hygiene } = await mergeArchivedCatalogEvents(now);
  if (allEvents.length === 0) {
    const pastRes = EventLifecycleService.getPastEvents({
      page: req.query.page,
      limit: req.query.limit,
      q: req.query.q,
      category: req.query.category,
      city: req.query.city,
      year: req.query.year,
      now
    });
    const mapped = (pastRes.events || []).map(e => ({
      ...e,
      is_past: true,
      resale_available: false,
      resale_inventory_count: 0,
      purchasing_enabled: false,
      lifecycle_status: 'PAST'
    }));
    return res.json({
      success: true,
      total: pastRes.total,
      count: mapped.length,
      events: mapped,
      data: mapped,
      page: pastRes.page,
      limit: pastRes.limit,
      total_pages: pastRes.total_pages
    });
  }

  let archived = allEvents.filter(e => {
    if (hygiene.isDuplicateMergedRecord(e)) return false;
    return hygiene.isArchivedOrPastRecord(e, todayWib) ||
      EventTemporalLifecycleEngine.isEventArchived(e, now) ||
      EventLifecycleService.isEventPast(e, now);
  });

  const { q, artist, venue, city, category, status, year, from_date, to_date } = req.query;

  if (q && q.trim()) {
    const term = q.trim().toLowerCase();
    archived = archived.filter(e => {
      const haystack = [
        e.title, e.canonical_name, e.name, e.venue_name, e.venue, e.city, e.venue_city,
        Array.isArray(e.artists) ? e.artists.join(' ') : e.artist
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(term);
    });
  }

  if (artist && artist.trim()) {
    const aTerm = artist.trim().toLowerCase();
    archived = archived.filter(e => {
      const artistsList = Array.isArray(e.artists) ? e.artists.join(' ') : (e.artist || '');
      return artistsList.toLowerCase().includes(aTerm);
    });
  }

  if (venue && venue.trim()) {
    const vTerm = venue.trim().toLowerCase();
    archived = archived.filter(e => (e.venue_name || e.venue || '').toLowerCase().includes(vTerm));
  }

  if (city && city.trim()) {
    const cTerm = city.trim().toLowerCase();
    archived = archived.filter(e => (e.city || e.venue_city || '').toLowerCase().includes(cTerm));
  }

  if (category && category.trim()) {
    const catTerm = category.trim().toUpperCase();
    archived = archived.filter(e => (e.category || e.category_group || e.event_type || '').toUpperCase().includes(catTerm));
  }

  if (status && status.trim()) {
    const sTerm = status.trim().toUpperCase();
    if (sTerm === 'CANCELLED') {
      archived = archived.filter(e => (e.status || e.lifecycle_status || '').toUpperCase() === 'CANCELLED');
    } else if (sTerm === 'PAST' || sTerm === 'PAST_EVENT' || sTerm === 'COMPLETED' || sTerm === 'ARCHIVED') {
      archived = archived.filter(e => (e.status || e.lifecycle_status || '').toUpperCase() !== 'CANCELLED');
    }
  }

  if (year) {
    archived = archived.filter(e => {
      const d = e.start_date || e.date || '';
      return d.startsWith(String(year));
    });
  }

  if (from_date) {
    archived = archived.filter(e => (e.start_date || e.date || '0000') >= from_date);
  }

  if (to_date) {
    archived = archived.filter(e => (e.start_date || e.date || '9999') <= to_date);
  }

  // Sort chronological descending (most recent past event first)
  archived.sort((a, b) => (b.start_date || b.date || '0000').localeCompare(a.start_date || a.date || '0000'));

  // Ensure resale and buying are flagged as disabled for historical integrity and keep payload lightweight
  const enrichedArchived = archived.map(e => {
    const clean = stripHeavyArchiveFields(e);
    return {
      ...clean,
      ...catalogPresentation(clean),
      resale_listing_enabled: false,
      hero_page: false,
      hero_candidate: false,
      routing_bucket: 'STANDARD_CATALOG',
      is_past: true,
      resale_available: false,
      resale_inventory_count: 0,
      purchasing_enabled: false,
      lifecycle_status: (() => {
        const lc = (clean.lifecycle_status || clean.status || '').toUpperCase();
        if (lc === 'CANCELLED') return 'CANCELLED';
        if (lc === 'ARCHIVED_WITH_OPEN_OPERATIONS') return 'ARCHIVED_WITH_OPEN_OPERATIONS';
        return 'PAST';
      })()
    };
  });

  const total = enrichedArchived.length;
  if (req.query.page !== undefined || req.query.limit !== undefined) {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 24));
    const total_pages = Math.ceil(total / limit);
    const page = Math.max(1, Math.min(total_pages || 1, parseInt(req.query.page, 10) || 1));
    return res.json({
      success: true, total, page, limit, total_pages,
      events: enrichedArchived.slice((page - 1) * limit, page * limit)
    });
  }
  res.json({ success: true, total, events: enrichedArchived });
}

router.get('/api/events/archived', handleGetArchivedEvents);
router.get('/api/events/past', handleGetArchivedEvents);
router.get('/api/discovery/events/archived', handleGetArchivedEvents);
router.get('/api/discovery/events/past', handleGetArchivedEvents);

/**
 * GET /api/events/home-feed
 * Delivers structured landing sections:
 * - coming_soon
 * - trending
 * - just_announced
 * - concerts
 * - sports
 * - festivals
 */
router.get('/api/events/home-feed', (req, res) => {
  const locale = resolveRequestLocale(req);
  // Do not serve yesterday's catalog (or a simulated clock response) from the edge.
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const now = publicEventClock(req);

  // Evaluate temporal and freshness transitions for all canonical events

  const { city, lat, lng, country, region, category } = req.query;

  // Filter canonical events through strict temporal & verification gates (Zero Duplicates + H+2 Gate)
  const hygiene = require('./CatalogHygienePolicy');
  const todayWib = hygiene.getTodayWibIso(now);
  let allEvents = canonicalRegistry.getAllEvents().filter(e => {
    if (require('./CatalogSafety').isUnverifiedLead(e)) return false;
    if (!publicCatalogEvent(e, todayWib)) return false;
    const evStatus = (e.status || '').toUpperCase();
    const evLifecycle = (e.lifecycle_status || '').toUpperCase();
    if (evStatus === 'CANCELLED' || evStatus === 'DIBATALKAN' || evLifecycle === 'CANCELLED') return false;
    if (evStatus === 'EXPIRED' || evLifecycle === 'EXPIRED') return false;
    if (evStatus === 'ARCHIVED' || evLifecycle === 'ARCHIVED' ||
      evStatus === 'ARCHIVED_WITH_OPEN_OPERATIONS' || evLifecycle === 'ARCHIVED_WITH_OPEN_OPERATIONS') return false;
    if (e.archive_status === 'ARCHIVED' || e.archive_status === 'ARCHIVED_WITH_OPEN_OPERATIONS') return false;
    if (EventTemporalLifecycleEngine.isEventArchived(e, now)) return false;
    if (e.homepage_visibility === false) return false;

    // Defense-in-depth: query-time archive check (now >= event_end_at + 1 hour)
    const temporal = EventTemporalLifecycleEngine.computeTemporalAttributes(e);
    const archiveMs = new Date(temporal.archive_at).getTime();
    if (now.getTime() >= archiveMs) {
      return false;
    }

    return EventTemporalLifecycleEngine.isEventHomepageEligible(e, now);
  });

  // Guarantee 1 concert = 1 canonical homepage card (Zero Duplicate Guarantee + Image Priority Preservation)
  allEvents = deduplicateAndEnrichPublicEvents(allEvents);

  // If canonicalRegistry is empty (e.g. serverless Vercel memory), federate from verified eventPolicyRegistry
  if (allEvents.length === 0) {
    const policyEvents = eventPolicyRegistry.getAllEvents({
      publicOnly: true,
      city,
      category,
      sort: 'hype'
    });
    const activePolicy = EventLifecycleService.filterActiveEvents(policyEvents, now);
    allEvents = activePolicy.map(pe => ({
      id: pe.id,
      event_id: pe.id,
      title: pe.event_name,
      canonical_name: pe.event_name,
      name: pe.event_name,
      category: pe.category,
      category_group: (pe.category === 'CONCERT' || pe.category === 'KPOP') ? 'MUSIC' : (pe.category === 'SPORTS' ? 'SPORTS' : (pe.category === 'STANDUP_COMEDY' ? 'SHOWS_COMEDY' : 'FESTIVALS_EXPERIENCES')),
      venue_name: pe.venue,
      venue: pe.venue,
      city: pe.city,
      metro_area: pe.metro_area,
      start_date: pe.event_date,
      date: pe.event_date,
      event_start_at: `${pe.event_date}T19:00:00+07:00`,
      min_price: pe.starting_price_idr,
      max_price: pe.starting_price_idr * 3,
      price_range_idr: pe.price_range_idr,
      promoter: pe.promoter_name,
      official_ticket_url: pe.policy_source_url,
      image_url: pe.image_url,
      is_fallback: false,
      verification_status: 'VERIFIED',
      verification_tier: 'TIER_A_DOUBLE_OFFICIAL',
      popularity_score: pe.hype_score,
      demand_score: pe.hype_score,
      hype_score: pe.hype_score,
      fanbase_tier: pe.fanbase_tier,
      hype_label: pe.hype_label,
      status: 'ON_SALE',
      ticket_status: 'ON_SALE',
      official_ticket_status: 'ON_SALE',
      homepage_visibility: true,
      country: 'Indonesia'
    }));
  }

  allEvents = allEvents.filter(e => publicCatalogEvent(e, todayWib));

  // Region / Country filter if supplied
  const feedRegionParam = (region || country || '').trim();
  if (feedRegionParam && feedRegionParam.toUpperCase() !== 'ALL') {
    allEvents = allEvents.filter(e => hygiene.matchesRegionFilter(e, feedRegionParam));
  }

  // Category filter if supplied
  if (category && category.trim() && category.toUpperCase().trim() !== 'ALL') {
    const cleanCat = category.toUpperCase().trim();
    allEvents = allEvents.filter(e => {
      const eCat = (e.event_type || e.category || '').toUpperCase().trim();
      const eGroup = (e.category_group || '').toUpperCase().trim();
      return eCat === cleanCat || eGroup === cleanCat || (eGroup && eGroup.includes(cleanCat));
    });
  }

  // Section 13 Canonical Formatting Helper
  function formatSection13(e) {
    const reference = require('./EventOffersJsonLd').officialReferencePrice(e);
    const temporal = EventTemporalLifecycleEngine.computeTemporalAttributes(e);
    const presentation = catalogPresentation(e, todayWib);
    const eligibleShowDates = hygiene.getEligibleShowDates(e, todayWib);
    const normalizedShowDates = hygiene.normalizeShowDates(e);
    const isReadOnlyWindow = hygiene.isReadOnlyWindowEvent(e, todayWib);
    const lastShowDate = hygiene.getLastShowDateWib(e);
    const isPastEvent = Boolean(lastShowDate && lastShowDate < todayWib);
    const effectiveResaleEnabled = isReadOnlyWindow || isPastEvent ? false : presentation.resale_listing_enabled;
    const activeListings = effectiveResaleEnabled ? getActiveResaleListings(e.event_id || e.id) : [];
    const resolvedImg = EventVisualProvenanceService.resolveCatalogEventImageProvenance(e, e.metadata || {});

    // Image Verification Gate check for homepage display
    const rawImg = resolvedImg.image_url || null;
    let safeImg = rawImg;
    let isFallbackImg = resolvedImg.is_fallback_image || e.is_fallback || !rawImg;
    let imgType = e.image_type || (rawImg ? 'OFFICIAL_EVENT_POSTER' : 'GENERIC_FALLBACK');
    let imgConf = e.image_confidence || (rawImg ? 'HIGH' : 'UNKNOWN');

    if (rawImg) {
      const wrongCheck = EventVisualProvenanceService.detectWrongImage(rawImg, e);
      if (wrongCheck.is_wrong || resolvedImg.image_verified === false) {
        safeImg = null;
        isFallbackImg = true;
        imgType = 'GENERIC_FALLBACK';
        imgConf = 'UNKNOWN';
      }
    } else {
      isFallbackImg = true;
      imgType = 'GENERIC_FALLBACK';
      imgConf = 'UNKNOWN';
    }

    const cov = hygiene.classifyEventCoverage(e);

    return attachLocalization({
      ...e,
      ...resolvedImg,
      event_id: e.event_id || e.id,
      title: e.canonical_name || e.title || e.name,
      start_at: temporal.event_start_at,
      venue: e.venue_name || e.venue || 'Venue',
      city: e.city || e.venue_city || 'Jakarta',
      country: e.country || cov.countryLabel,
      country_code: cov.countryCode,
      is_regular_pic_area: cov.isRegularPicArea,
      fulfillment_coverage_mode: cov.fulfillmentMode,
      category: e.category || e.event_type || 'MUSIC',
      verification_status: e.verification_status || 'VERIFIED',
      verification_tier: e.verification_tier || 'TIER_A_DOUBLE_OFFICIAL',
      official_artist_url: e.artist_official_url || e.official_event_url || (e.sources && e.sources[0]?.source_url) || 'https://tikum.id',
      official_event_url: e.event_official_url || e.official_event_url || (e.sources && e.sources[0]?.source_url) || 'https://tikum.id',
      official_ticketing_url: e.ticketing_official_url || e.official_ticket_url || 'https://tikum.id',
      image_url: safeImg,
      thumbnail_url: safeImg ? (resolvedImg.thumbnail_url || safeImg) : null,
      is_fallback_image: isFallbackImg,
      image_type: imgType,
      image_confidence: imgConf,
      last_verified_at: e.last_verified_at || e.verified_at || now.toISOString(),
      source_last_seen_at: e.source_last_checked_at || e.last_seen_at || e.updated_at || now.toISOString(),
      active_listings_count: activeListings.length,
      resale_available: activeListings.length > 0,
      resale_listings_count: activeListings.length,
      resale_price_min: activeListings.length > 0 ? Math.min(...activeListings.map(l => l.price)) : null,
      resale_price_max: activeListings.length > 0 ? Math.max(...activeListings.map(l => l.price)) : null,
      resale_all_in_price_min: (() => {
        if (!activeListings.length) return null;
        const { calculateDualTierFees } = require('../pricing/DualTierFeePolicy');
        const { PRICING_CONFIG } = require('../config/pricingConfig');
        return Math.min(...activeListings.map(al => {
          const base = Math.max(0, Math.round(al.price || 0));
          const tier = String(al.fulfillment_type || 'SELLER_MANAGED').toUpperCase() === 'TIKUM_VENUE_PIC' ? 'TIKUM_VENUE_PIC' : 'SELLER_MANAGED';
          return (al.pricing_policy_version || PRICING_CONFIG.ACTIVE_FEE_POLICY_VERSION) === 'V2_DUAL_TIER'
            ? calculateDualTierFees({ ticketPrice: base, quantity: 1, fulfillmentType: tier }).buyer_total_amount
            : base + Math.min(base, Math.max(35000, Math.min(300000, Math.round((base * 6) / 100))));
        }));
      })(),
      resale_fulfillment_type: activeListings.length > 0 ? (activeListings[0].fulfillment_type || 'SELLER_MANAGED') : null,
      primary_price_min: (e.min_price !== undefined && e.min_price !== null) ? Number(e.min_price) : null,
      primary_price_max: (e.max_price !== undefined && e.max_price !== null) ? Number(e.max_price) : null,
      price_min: activeListings.length > 0 ? Math.min(...activeListings.map(l => l.price)) : (e.min_price || null),
      price_max: activeListings.length > 0 ? Math.max(...activeListings.map(l => l.price)) : (e.max_price || null),
      demand_score: e.popularity_score || 0,
      catalog_date_wib: hygiene.getEffectiveEventDateWib(e),
      storefront_reference_price: reference ? {
        amount: reference.low, currency: reference.currency,
        sort_idr: CuratedCatalogPolicy.getComparablePriceIdr(reference.low, reference.currency)
      } : null,
      ...presentation,
      resale_listing_enabled: effectiveResaleEnabled,
      ...(isReadOnlyWindow ? {
        hero_page: false,
        hero_candidate: false,
        routing_bucket: 'STANDARD_CATALOG',
        lifecycle_status: 'UPCOMING',
        is_past: false,
        read_only_window: true,
        listing_window_status: 'CLOSED_READ_ONLY',
        listing_window_label: 'Jendela listing ditutup'
      } : {
        is_past: isPastEvent,
        read_only_window: false,
        listing_window_status: isPastEvent ? 'PAST' : 'OPEN',
        listing_window_label: isPastEvent ? 'Acara telah selesai' : null
      }),
      show_dates: normalizedShowDates.length > 0 ? normalizedShowDates : null,
      eligible_show_dates: eligibleShowDates,
      ticketing_status: presentation.ticket_status || 'UNKNOWN',
      official_ticket_status: presentation.ticket_status || 'UNKNOWN',
      start_time: e.start_time || (temporal.event_start_at ? temporal.event_start_at.split('T')[1]?.substring(0, 5) : null),
      end_time: e.end_time || (temporal.event_end_at ? temporal.event_end_at.split('T')[1]?.substring(0, 5) : null)
    }, locale);
  }

  // Segregate pools by temporal window
  const todayPool = allEvents
    .filter(e => EventTemporalLifecycleEngine.getHomepageTemporalWindow(e, now) === 'TODAY')
    .map(formatSection13);

  const upcomingPool = allEvents
    .filter(e => EventTemporalLifecycleEngine.getHomepageTemporalWindow(e, now) === 'UPCOMING')
    .sort((a, b) => (a.start_date || a.date || '9999').localeCompare(b.start_date || b.date || '9999'))
    .map(formatSection13);

  const recentPool = allEvents
    .filter(e => EventTemporalLifecycleEngine.getHomepageTemporalWindow(e, now) === 'RECENT')
    .map(formatSection13);

  const enrichedAll = allEvents.map(formatSection13);

  // 1. Trending Popular
  const popular = [...upcomingPool]
    .sort((a, b) => (b.popularity_score || b.demand_score || 0) - (a.popularity_score || a.demand_score || 0))
    .slice(0, 12);

  // 2. Near You (Filtered by user city or coordinates)
  let nearYou = [];
  if (city) {
    const cleanCity = city.toLowerCase().trim();
    nearYou = upcomingPool.filter(e => (e.city || '').toLowerCase() === cleanCity);
  } else if (lat && lng) {
    const uLat = Number(lat);
    const uLng = Number(lng);
    nearYou = upcomingPool
      .map(e => {
        const eLat = e.lat || (cityRegistry.findCity(e.city) ? cityRegistry.findCity(e.city).lat : null);
        const eLng = e.lng || (cityRegistry.findCity(e.city) ? cityRegistry.findCity(e.city).lng : null);
        const dist = (eLat && eLng) ? CityRegistry.haversineDistanceKm(uLat, uLng, eLat, eLng) : 9999;
        return { ...e, distance_km: dist };
      })
      .filter(e => e.distance_km <= 150)
      .sort((a, b) => a.distance_km - b.distance_km)
      .slice(0, 8);
  } else {
    nearYou = upcomingPool.slice(0, 6);
  }

  // 3. This Weekend
  const thisWeekend = upcomingPool.filter(e => {
    const d = e.start_date || e.date;
    if (!d) return false;
    const diffDays = (new Date(d).getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
    return diffDays >= 0 && diffDays <= 4;
  }).slice(0, 8);

  // 4. Local Gems
  const localGems = upcomingPool
    .filter(e => e.is_local_gem)
    .sort((a, b) => (b.local_gems_score || 0) - (a.local_gems_score || 0))
    .slice(0, 8);

  // 5. Category Specific Sections
  const musicEvents = upcomingPool.filter(e => (e.category_group === 'MUSIC' || (e.category || '').toUpperCase().includes('CONCERT') || (e.category || '').toUpperCase().includes('MUSIC') || (e.category || '').toUpperCase() === 'KONSER')).slice(0, 8);
  const sportsEvents = upcomingPool.filter(e => (e.category_group === 'SPORTS' || (e.category || '').toUpperCase().includes('SPORT') || (e.category || '').toUpperCase() === 'OLAHRAGA' || (e.event_type || '').toUpperCase() === 'BADMINTON')).slice(0, 8);
  const festivalEvents = upcomingPool.filter(e => (e.category_group === 'FESTIVALS_EXPERIENCES' || (e.category || '').toUpperCase().includes('FESTIVAL') || (e.category || '').toUpperCase() === 'PAMERAN')).slice(0, 8);
  const comedyShows = upcomingPool.filter(e => (e.category_group === 'SHOWS_COMEDY' || (e.category || '').toUpperCase().includes('COMEDY') || (e.category || '').toUpperCase().includes('THEATER') || (e.category || '').toUpperCase() === 'STANDUP' || (e.category || '').toUpperCase() === 'TEATER')).slice(0, 8);
  const businessEvents = upcomingPool.filter(e => (e.category_group === 'BUSINESS_EDUCATION' || (e.category || '').toUpperCase().includes('CONFERENCE') || (e.category || '').toUpperCase() === 'SEMINAR')).slice(0, 8);

  const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().substring(0, 10);
  const coming_soon = [...upcomingPool]
    .filter(e => (e.start_date || e.date) <= sevenDaysFromNow)
    .sort((a, b) => (a.start_date || a.date || '9999').localeCompare(b.start_date || b.date || '9999'));

  const trending = [...upcomingPool]
    .sort((a, b) => (b.demand_score || 0) - (a.demand_score || 0))
    .slice(0, 8);

  const just_announced = [...upcomingPool]
    .sort((a, b) => new Date(b.verified_at || 0) - new Date(a.verified_at || 0))
    .slice(0, 8);

  const concerts = musicEvents;
  const sports = sportsEvents;
  const festivals = festivalEvents;

  let heroConcerts = [];
  let spotlightHighDemand = [];
  const belowMarketDeals = [];
  try {
    const { HeroSelectionService } = require('./HeroSelectionService');
    const heroSelection = HeroSelectionService.selectHeroConcerts(now, allEvents);
    heroConcerts = heroSelection.heroes || [];
    spotlightHighDemand = HeroSelectionService.rankSpotlightEvents(upcomingPool, now, { limit: 6 });
  } catch (_) {
    heroConcerts = [];
    spotlightHighDemand = [];
  }

  for (const ev of upcomingPool) {
    if (ev.transfer_policy === 'NON_TRANSFERABLE_ID_LOCK' || ev.resale_listing_enabled !== true) continue;
    const listings = getActiveResaleListings(ev.event_id || ev.id);
    const officialFace = Number(ev.primary_price_min || ev.min_price) || 0;
    for (const listing of listings) {
      const resalePrice = Number(listing.price) || 0;
      const faceRef = Number(listing.face_value) || officialFace;
      if (resalePrice > 0 && faceRef > 0 && resalePrice < faceRef) {
        const discountPct = Math.round(((faceRef - resalePrice) / faceRef) * 100);
        belowMarketDeals.push({
          listing_id: listing.id || listing.listing_id,
          event_id: ev.event_id || ev.id,
          slug: ev.slug,
          title: ev.title,
          venue: ev.venue,
          city: ev.city,
          start_date: ev.start_date,
          catalog_date_wib: ev.catalog_date_wib,
          image_url: ev.image_url,
          image_origin_type: ev.image_origin_type,
          is_fallback_image: ev.is_fallback_image,
          pic_coverage_status: ev.pic_coverage_status,
          transfer_policy: ev.transfer_policy,
          official_face_value: faceRef,
          resale_price: resalePrice,
          discount_pct: discountPct,
          currency: 'IDR'
        });
      }
    }
  }
  belowMarketDeals.sort((a, b) => b.discount_pct - a.discount_pct || a.resale_price - b.resale_price);
  const topBelowMarketDeals = belowMarketDeals.slice(0, 6);

  res.json({
    success: true,
    generated_at: now.toISOString(),
    timezone: 'Asia/Jakarta',
    event_window: hygiene.eventWindow(todayWib),
    counts: {
      upcoming: upcomingPool.length,
      today: todayPool.length,
      recent: recentPool.length,
      spotlight_high_demand: spotlightHighDemand.length,
      below_market_deals: topBelowMarketDeals.length
    },
    hero_events: heroConcerts,
    hero_concerts: heroConcerts,
    events: upcomingPool,
    feed: upcomingPool,
    meta: {
      total_verified_upcoming: upcomingPool.length,
      country: country || 'ALL',
      category: category || 'ALL',
      countries: cityRegistry.getAllCountries ? cityRegistry.getAllCountries() : []
    },
    sections: {
      hero: heroConcerts[0] || null,
      spotlight_high_demand: spotlightHighDemand,
      below_market_deals: topBelowMarketDeals,
      hero_concerts: heroConcerts,
      heroes: heroConcerts,
      upcoming: upcomingPool,
      today: todayPool,
      recent: recentPool,
      upcoming_nearest: upcomingPool,
      trending_popular: popular,
      popular_events: popular,
      near_you: nearYou,
      this_weekend: thisWeekend,
      local_gems: localGems,
      music: musicEvents,
      sports: sportsEvents,
      festivals_experiences: festivalEvents,
      shows_comedy: comedyShows,
      business_education: businessEvents,
      coming_soon,
      trending,
      just_announced,
      concerts,
      festivals
    },
    coming_soon,
    trending,
    just_announced,
    concerts,
    sports,
    festivals
  });
});


/**
 * GET /api/discovery/events/:slugOrId
 * Detailed JSON for a single canonical event
 */
router.get('/api/discovery/events/:slugOrId', (req, res) => {
  const param = req.params.slugOrId;
  const { include_past, scope } = req.query;
  const showAllOrPast = include_past === 'true' || scope === 'all' || scope === 'admin';
  const now = new Date();

  let event = canonicalRegistry.getEventBySlug(param) || canonicalRegistry.getEventById(param);

  if (!event) {
    return res.status(404).json({ error: 'Event not found in Canonical Registry', code: 'EVENT_NOT_FOUND' });
  }

  if (!showAllOrPast) {
    const evStatus = (event.status || '').toUpperCase();
    const evLifecycle = (event.lifecycle_status || '').toUpperCase();
    const isCancelled = evStatus === 'CANCELLED' || evStatus === 'DIBATALKAN' || evLifecycle === 'CANCELLED';
    const isPast = EventTemporalLifecycleEngine.isEventExpired(event, now) ||
      ['COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evLifecycle) ||
      ['COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evStatus) ||
      event.archive_status === 'ARCHIVED';

    const isVerified = isPast
      ? (event.is_verified === true && event.verification_status !== 'REJECTED' && event.verification_status !== 'UNVERIFIED')
      : (event.is_verified === true && event.public_visibility !== false &&
        ['VERIFIED', 'PRIMARY_SOURCE_VERIFIED', 'PARTIALLY_VERIFIED'].includes(event.verification_status));
    const hasProvenance = isPast || Boolean(event.source_url || event.official_event_url || (event.sources && event.sources.length > 0) || (event.metadata && event.metadata.seeded_at));

    if (isCancelled || !isVerified || !hasProvenance) {
      return res.status(404).json({ error: 'Event is unverified, cancelled, or unavailable for public discovery', code: 'EVENT_NOT_AVAILABLE' });
    }

    // STRICT RP 500.000 PRICE INVARIANT: Events with lowest price < 500k cannot be accessed via public direct API
    const isPriceDisqualified = !isPast && !CuratedCatalogPolicy.evaluateOfficialPriceQualification(event).qualified;
    if (isPriceDisqualified) {
      return res.status(404).json({ error: 'Event does not meet the official price qualification', code: 'PRICE_DISQUALIFIED' });
    }
  }

  // Corroborate with any duplicate canonical record in registry and resolve image provenance
  const allCandidates = canonicalRegistry.getAllEvents().filter(e => e.event_id !== event.event_id);
  const dupMatch = EventDeduplicationService.findDuplicateCandidate(event, allCandidates);
  if (dupMatch && dupMatch.isMatch && dupMatch.canonicalEvent) {
    event = EventDeduplicationService.mergeCanonicalPair(event, dupMatch.canonicalEvent);
  }
  event = { ...event, ...EventVisualProvenanceService.resolveCatalogEventImageProvenance(event, event.metadata || {}) };

  const isPastOrConcluded = !EventTemporalLifecycleEngine.isEventUpcoming(event, now);
  event = attachLocalization({ ...event, ...catalogPresentation(event) }, resolveRequestLocale(req));
  const activeListings = isPastOrConcluded || !event.resale_listing_enabled ? [] : getActiveResaleListings(event.event_id);
  const demands = demandCapture.getDemandForEvent(event.event_id);

  res.json({
    success: true,
    event,
    resale_inventory: {
      active_count: activeListings.length,
      listings: activeListings
    },
    demand_intelligence: {
      waitlist_count: isPastOrConcluded ? 0 : demands.length
    }
  });
});

/**
 * GET /api/discovery/events/:id/poster.svg
 * Serves deterministic, branded 3:4 SVG fallback poster for an event.
 */
router.get('/api/discovery/events/:id/poster.svg', (req, res) => {
  const param = req.params.id;
  const event = canonicalRegistry.getEventById(param) ||
    canonicalRegistry.getEventBySlug(param) ||
    (state.events || []).find(e => e.id === param || e.slug === param || e.event_id === param);

  if (!event) {
    return res.status(404).type('text/plain').send('Event not found');
  }

  const svg = EventVisualProvenanceService.generateBrandedPosterSvg(event);
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
  res.send(svg);
});

function e_hasProvenance(event) {
  return Boolean(event && event.source_url && event.evidence_hash && event.verified_at);
}

/**
 * POST /api/discovery/demand
 * Register demand notification waitlist for zero-resale events (Kabari Saya / Saya Cari Tiket)
 */
router.post('/api/discovery/demand', async (req, res) => {
  try {
    const { eventId, contact, contactInfo, qty, maxPrice, maxBudget, consent, targetCategory, utm_source, utm_medium, utm_campaign, referrer_path } = req.body || {};
    const targetEventId = eventId;
    if (!targetEventId) {
      return res.status(400).json({ error: 'eventId is required', code: 'EVENT_ID_REQUIRED' });
    }

    const event = canonicalRegistry.getEventById(targetEventId) || canonicalRegistry.getEventBySlug(targetEventId) ||
      (state.events || []).find(e => e.id === targetEventId || e.slug === targetEventId);
    if (!event) {
      return res.status(404).json({ error: 'Event not found', code: 'EVENT_NOT_FOUND' });
    }

    const clientIp = req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket?.remoteAddress;
    const userAgent = req.headers['user-agent'];
    const { sanitizeWaitlistAttribution } = require('../storage/GtmFunnelRepository');

    const result = await demandCapture.registerInterestAsync({
      eventId: event.event_id || event.id,
      contact: contact || contactInfo,
      qty: qty !== undefined ? qty : 1,
      maxPrice: maxPrice !== undefined ? maxPrice : maxBudget,
      consent: consent !== undefined ? consent : true,
      clientIp,
      userAgent,
      metadata: {
        target_category: targetCategory || 'ANY',
        ...sanitizeWaitlistAttribution({ utm_source, utm_medium, utm_campaign, referrer_path })
      }
    });

    res.status(201).json({
      success: true,
      persisted: Boolean(result.persisted),
      message: 'Permintaan dicatat! Kami akan menghubungi Anda segera setelah tiket terverifikasi tersedia.',
      demand: result.record,
      notification: result.notification
    });
  } catch (err) {
    const status = err.code === 'RATE_LIMIT_EXCEEDED' ? 429 :
      (err.code === 'EVENT_NOT_FOUND' ? 404 :
        (err.code === 'DEMAND_STORAGE_UNAVAILABLE' ? 503 :
          (['INVALID_CONTACT', 'CONTACT_REQUIRED', 'INVALID_QTY', 'INVALID_MAX_PRICE', 'CONSENT_REQUIRED', 'EVENT_ID_REQUIRED'].includes(err.code) ? 400 : 500)));
    res.status(status).json({
      success: false,
      persisted: false,
      error: err.message,
      code: err.code || 'INTERNAL_ERROR',
      retryAfterSeconds: err.retryAfterSeconds
    });
  }
});

/**
 * GET /api/discovery/demand/stats/:eventId
 * Public verified demand counter (Truthfulness Invariant: only exposed when >= 5)
 */
router.get('/api/discovery/demand/stats/:eventId', async (req, res) => {
  try {
    const eventId = req.params.eventId;
    const stats = await demandCapture.getPublicDemandStatsAsync(eventId);
    res.json({
      success: true,
      eventId,
      ...stats
    });
  } catch (err) {
    res.json({
      success: true,
      eventId: req.params.eventId,
      verified_count: 0,
      show_count: false,
      badge_text: 'Daftar untuk dikabari pertama saat ada tiket tersedia',
      headline: 'Daftar untuk dikabari pertama saat tiket tersedia'
    });
  }
});

/**
 * POST /api/discovery/ingest
 * Ingestion entry point for multi-source event records
 */
router.post('/api/discovery/ingest', async (req, res) => {
  try {
    const { payload, source_id } = req.body;
    if (!payload || !source_id) {
      return res.status(400).json({ error: 'payload and source_id are required', code: 'VALIDATION_ERROR' });
    }

    const result = await ingestionPipeline.ingestEvent(payload, source_id);

    // Sync canonical registry to state.events so marketplace immediately recognizes it
    canonicalRegistry.syncToState(state.events);

    res.status(201).json({
      success: true,
      ...result
    });
  } catch (err) {
    res.status(400).json({ error: err.message, code: 'INGESTION_ERROR' });
  }
});

/**
 * GET /api/discovery/sources
 * List registered data sources & status
 */
router.get('/api/discovery/sources', (req, res) => {
  res.json({
    success: true,
    sources: sourceRegistry.getAllSources()
  });
});

/**
 * GET /api/discovery/telemetry
 * Pipeline metrics & observability
 */
router.get('/api/discovery/telemetry', (req, res) => {
  res.json({
    success: true,
    metrics: ingestionPipeline.getMetrics(),
    recent_logs: ingestionPipeline.getRecentLogs(20)
  });
});

// ==========================================
// 2.5 APMI PROMOTER DIRECTORY APIS
// ==========================================

/**
 * GET /api/discovery/promoters/apmi
 * Returns full APMI directory, leadership board, member list, and event counts
 */
router.get('/api/discovery/promoters/apmi', (req, res) => {
  const directory = apmiPromoterRegistry.getAllPromotersWithEvents(canonicalRegistry);
  res.json({
    success: true,
    ...directory
  });
});

/**
 * GET /api/discovery/promoters/apmi/:slug
 * Detailed APMI member promoter profile and their associated canonical events
 */
router.get('/api/discovery/promoters/apmi/:slug', (req, res) => {
  const result = apmiPromoterRegistry.getEventsForPromoter(req.params.slug, canonicalRegistry);
  if (!result) {
    return res.status(404).json({ error: 'APMI promoter not found', code: 'PROMOTER_NOT_FOUND' });
  }
  res.json({
    success: true,
    ...result
  });
});

/**
 * GET /api/discovery/promoters/apmi/:slug/events
 * Categorized events for an APMI promoter
 */
router.get('/api/discovery/promoters/apmi/:slug/events', (req, res) => {
  const result = apmiPromoterRegistry.getEventsForPromoter(req.params.slug, canonicalRegistry);
  if (!result) {
    return res.status(404).json({ error: 'APMI promoter not found', code: 'PROMOTER_NOT_FOUND' });
  }
  res.json({
    success: true,
    promoter_name: result.promoter.name,
    slug: result.promoter.slug,
    events: result.events
  });
});

// ==========================================
// 3. ADMIN CONTROL CENTER APIS
// ==========================================

// Fail-closed Admin API key lockdown across all discovery admin routes
router.use('/api/discovery/admin', requireAdminApiKey);
router.use('/admin', requireAdminApiKey);

/**
 * GET /api/discovery/admin/dashboard
 */
router.get('/api/discovery/admin/dashboard', (req, res) => {
  res.json({
    success: true,
    ...AdminEventControlService.getControlDashboard()
  });
});

/**
 * POST /api/discovery/admin/events/:id/verify
 */
router.post('/api/discovery/admin/events/:id/verify', (req, res) => {
  try {
    const officerId = req.headers['x-user-id'] || 'admin-1';
    const notes = req.body?.notes || '';
    const event = AdminEventControlService.verifyEvent(req.params.id, officerId, notes);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/admin/events/:id/resolve-conflict
 */
router.post('/api/discovery/admin/events/:id/resolve-conflict', (req, res) => {
  try {
    const officerId = req.headers['x-user-id'] || 'admin-1';
    const chosenFields = req.body || {};
    const event = AdminEventControlService.resolveConflict(req.params.id, officerId, chosenFields);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/admin/events/:id/cancel
 */
router.post('/api/discovery/admin/events/:id/cancel', (req, res) => {
  try {
    const officerId = req.headers['x-user-id'] || 'admin-1';
    const reason = req.body?.reason || 'Event cancelled by promoter';
    const event = AdminEventControlService.cancelEvent(req.params.id, officerId, reason);

    // Flag / cancel active listings for this event according to existing marketplace rules
    const activeListings = (state.listings || []).filter(l => l.event_id === event.event_id && l.status === 'ACTIVE');
    for (const listing of activeListings) {
      listing.status = 'CANCELLED';
      listing.rejection_reason = `Event dibatalkan oleh pihak resmi: ${reason}`;
    }

    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event, cancelled_listings_count: activeListings.length });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ==========================================
// 4. PROMOTER DISCOVERY & INTELLIGENCE APIS
// ==========================================

/**
 * GET /api/discovery/promoters
 * List promoters with optional filters (verification_status, category, city, apmi_member)
 */
router.get('/api/discovery/promoters', (req, res) => {
  const filter = {
    verification_status: req.query.verification_status,
    category: req.query.category,
    city: req.query.city,
    apmi_member: req.query.apmi_member === 'true'
  };
  const list = promoterRegistry.getAllPromoters(filter);
  res.json({ success: true, count: list.length, promoters: list });
});

/**
 * GET /api/discovery/promoters/dashboard
 * Complete coverage statistics by status, category, city, and duplicate count
 */
router.get('/api/discovery/promoters/dashboard', (req, res) => {
  const stats = promoterRegistry.getDashboardStats();
  res.json({ success: true, ...stats });
});

/**
 * Helper: upcoming canonical events tied to a promoter (by organizer name or source id).
 */
function promoterUpcomingEvents(promoter) {
  const today = new Date().toISOString().substring(0, 10);
  const sourceIds = promoter.source_ids || (promoter.source_id ? [promoter.source_id] : []);
  const name = (promoter.canonical_name || '').toLowerCase();
  return canonicalRegistry.getAllEvents().filter(e => {
    if (e.status === 'CANCELLED') return false;
    const date = e.start_date || e.date;
    if (!date || date < today) return false;
    const orgMatch = e.organizer_name && name && e.organizer_name.toLowerCase().includes(name);
    const srcMatch = (e.sources || []).some(s => s.source_id && sourceIds.includes(s.source_id));
    return Boolean(orgMatch || srcMatch);
  });
}

/**
 * GET /api/discovery/promoters/verification-queue
 * ADMIN ONLY. Bulk review queue: DISCOVERED / IDENTITY_MATCHED / POSSIBLE_DUPLICATE
 * with the evidence/source links the admin needs. Never auto-verifies.
 */
router.get('/api/discovery/promoters/verification-queue', requireDiscoveryAdmin, (req, res) => {
  const queue = promoterRegistry.getVerificationQueue();
  res.json({ success: true, count: queue.length, queue });
});

/**
 * GET /api/discovery/promoters/admin/registry
 * ADMIN ONLY. Registry view with TIKUM filter tokens + operational columns.
 */
router.get('/api/discovery/promoters/admin/registry', requireDiscoveryAdmin, (req, res) => {
  const filter = {
    status: req.query.status || 'ALL',
    category: req.query.category,
    city: req.query.city
  };
  const list = promoterRegistry.queryPromoters(filter);

  const promoters = list.map(p => {
    const upcoming = promoterUpcomingEvents(p);
    return {
      promoter_id: p.promoter_id,
      canonical_name: p.canonical_name,
      instagram_handle: p.instagram_handle,
      instagram_url: p.instagram_url,
      website_url: p.website_url,
      city: p.city,
      category: p.category,
      apmi_member: !!p.apmi_member,
      verification_status: p.verification_status,
      authority_level: p.authority_level,
      last_verified_at: p.last_verified_at || null,
      updated_at: p.updated_at || null,
      upcoming_events_count: upcoming.length,
      possible_duplicates_count: (p.duplicate_candidates || []).length
    };
  });

  res.json({ success: true, count: promoters.length, filter: filter.status, promoters });
});

/**
 * GET /api/discovery/promoters/import/history
 * ADMIN ONLY. Recent admin CSV import audit records.
 */
router.get('/api/discovery/promoters/import/history', requireDiscoveryAdmin, (req, res) => {
  const imports = PromoterImportService.getImportHistory(Number(req.query.limit) || 50);
  res.json({ success: true, count: imports.length, imports });
});

/**
 * POST /api/discovery/promoters/import/preview
 * ADMIN ONLY. Accepts multipart CSV upload (field: file) or JSON { csv_content }.
 * Validates + previews WITHOUT importing. Admin must explicitly confirm next.
 */
router.post('/api/discovery/promoters/import/preview', requireDiscoveryAdmin, optionalCsvUpload, (req, res) => {
  try {
    let csvContent = req.body?.csv_content;
    let filename = req.body?.filename || null;

    if (req.file) {
      csvContent = req.file.buffer.toString('utf8');
      filename = req.file.originalname || filename;
    }
    if (!csvContent || typeof csvContent !== 'string') {
      return res.status(400).json({ error: 'csv_content or a CSV file upload (field "file") is required', code: 'NO_CONTENT' });
    }
    if (Buffer.byteLength(csvContent, 'utf8') > MAX_CSV_BYTES) {
      return res.status(413).json({ error: `CSV exceeds maximum size of ${MAX_CSV_BYTES} bytes`, code: 'FILE_TOO_LARGE' });
    }

    const preview = PromoterImportService.previewImport(csvContent, { filename });
    res.json({ success: true, ...preview });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message, code: err.code });
  }
});

/**
 * POST /api/discovery/promoters/import/confirm
 * ADMIN ONLY. Applies a previously previewed CSV (preview_id) or raw csv_content
 * to the PromoterDiscoveryRegistry. Idempotent, non-destructive, never auto-verifies.
 */
router.post('/api/discovery/promoters/import/confirm', requireDiscoveryAdmin, (req, res) => {
  try {
    const csvContent = req.body?.csv_content;
    const previewId = req.body?.preview_id || null;

    if (!csvContent && !previewId) {
      return res.status(400).json({ error: 'csv_content or preview_id is required to confirm the import', code: 'NO_CONTENT' });
    }
    if (csvContent && Buffer.byteLength(csvContent, 'utf8') > MAX_CSV_BYTES) {
      return res.status(413).json({ error: `CSV exceeds maximum size of ${MAX_CSV_BYTES} bytes`, code: 'FILE_TOO_LARGE' });
    }

    const report = PromoterImportService.confirmImport({
      csv_content: csvContent || null,
      preview_id: previewId,
      filename: req.body?.filename || null,
      admin_id: req.adminUser.id,
      source: req.body?.source || 'ADMIN_CSV_IMPORT'
    });

    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, ...report });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message, code: err.code, structure_errors: err.structure_errors });
  }
});

/**
 * GET /api/discovery/promoters/:id
 * Single promoter profile with provenance claims and linked canonical events
 */
router.get('/api/discovery/promoters/:id', (req, res) => {
  const promoter = promoterRegistry.getPromoterById(req.params.id) ||
    promoterRegistry.getPromoterBySlug(req.params.id) ||
    promoterRegistry.getPromoterByHandle(req.params.id);
  if (!promoter) {
    return res.status(404).json({ error: `Promoter ${req.params.id} not found` });
  }

  // Find canonical events associated with this promoter
  const events = canonicalRegistry.getAllEvents().filter(e => {
    return (e.organizer_name && e.organizer_name.toLowerCase().includes(promoter.canonical_name.toLowerCase())) ||
      (e.sources && e.sources.some(s => s.source_id && (promoter.source_ids || []).includes(s.source_id)));
  });

  res.json({ success: true, promoter, events });
});

/**
 * POST /api/discovery/promoters/import
 * ADMIN ONLY (legacy low-level import). Prefer the preview → confirm workflow at
 * /api/discovery/promoters/import/preview + /import/confirm.
 */
router.post('/api/discovery/promoters/import', requireDiscoveryAdmin, (req, res) => {
  try {
    let candidates = [];
    if (req.body.csv_content) {
      candidates = PromoterImportService.parseCSV(req.body.csv_content);
    } else if (Array.isArray(req.body.candidates)) {
      candidates = req.body.candidates;
    } else if (req.body.canonical_name || req.body.promoter_name) {
      candidates = [req.body];
    } else {
      return res.status(400).json({ error: 'Request body must contain csv_content, candidates array, or single candidate' });
    }

    const report = PromoterImportService.importCandidates(candidates);
    res.json({ success: true, ...report });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/promoters
 * Registers a single promoter candidate
 */
router.post('/api/discovery/promoters', requireDiscoveryAdmin, (req, res) => {
  try {
    const result = promoterRegistry.registerCandidate(req.body);
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/promoters/:id/verify
 * Elevates promoter to VERIFIED_OFFICIAL_PROMOTER_ACCOUNT (Tier S Primary Source)
 */
router.post('/api/discovery/promoters/:id/verify', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const evidence = req.body?.evidence || 'Verified through official domain / APMI cross-reference';
    const website_match = req.body?.website_match === true;
    const promoter = promoterRegistry.verifyPromoter(req.params.id, { evidence, verified_by: officerId, website_match });
    res.json({ success: true, promoter });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/promoters/:id/match-identity
 * Advances candidate to IDENTITY_MATCHED
 */
router.post('/api/discovery/promoters/:id/match-identity', requireDiscoveryAdmin, (req, res) => {
  try {
    const website_url = req.body?.website_url;
    const evidence = req.body?.evidence;
    const promoter = promoterRegistry.matchIdentity(req.params.id, { website_url, evidence });
    res.json({ success: true, promoter });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/promoters/:id/reject
 */
router.post('/api/discovery/promoters/:id/reject', requireDiscoveryAdmin, (req, res) => {
  try {
    const reason = req.body?.reason || 'Failed identity verification';
    const promoter = promoterRegistry.rejectPromoter(req.params.id, reason);
    res.json({ success: true, promoter });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/promoters/:id/inactivate
 */
router.post('/api/discovery/promoters/:id/inactivate', requireDiscoveryAdmin, (req, res) => {
  try {
    const reason = req.body?.reason || 'Ceased live event production';
    const promoter = promoterRegistry.inactivatePromoter(req.params.id, reason);
    res.json({ success: true, promoter });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/promoters/merge
 */
router.post('/api/discovery/promoters/merge', requireDiscoveryAdmin, (req, res) => {
  try {
    const { target_id, duplicate_id, reason } = req.body;
    if (!target_id || !duplicate_id) {
      return res.status(400).json({ error: 'target_id and duplicate_id are required' });
    }
    const merged = promoterRegistry.mergePromoters(target_id, duplicate_id, reason);
    res.json({ success: true, promoter: merged });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/promoters/:id/posts
 * Ingests a promoter social post announcement.
 * If account is verified official promoter, directly creates/updates CanonicalEvent!
 */
router.post('/api/discovery/promoters/:id/posts', async (req, res) => {
  try {
    const result = await discoverySignalService.processSocialPost(req.body, req.params.id);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * GET /api/discovery/signals
 */
router.get('/api/discovery/signals', (req, res) => {
  const filter = {
    status: req.query.status,
    promoter_id: req.query.promoter_id
  };
  const list = discoverySignalService.getAllSignals(filter);
  res.json({ success: true, count: list.length, signals: list });
});

/**
 * POST /api/discovery/signals/:id/verify
 */
router.post('/api/discovery/signals/:id/verify', async (req, res) => {
  try {
    const officerId = req.headers['x-user-id'] || 'admin-1';
    const result = await discoverySignalService.verifySignal(req.params.id, {
      verified_by: officerId,
      overridePayload: req.body
    });
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * GET /api/discovery/events/:id/provenance
 * Returns full field-level provenance, observation snapshots, and change history for an event
 */
router.get('/api/discovery/events/:id/provenance', (req, res) => {
  const provenance = AdminEventControlService.getEventProvenance(req.params.id);
  if (!provenance) {
    return res.status(404).json({ error: `Event ${req.params.id} not found` });
  }

  res.json({
    success: true,
    ...provenance
  });
});

/**
 * GET /api/discovery/conflicts
 * Returns events that currently have conflicts flagged for review
 */
router.get('/api/discovery/conflicts', (req, res) => {
  const conflictingEvents = canonicalRegistry.getAllEvents().filter(e => e.conflicts && e.conflicts.length > 0);
  res.json({
    success: true,
    count: conflictingEvents.length,
    conflicts: conflictingEvents.map(e => ({
      event_id: e.event_id,
      canonical_name: e.canonical_name,
      verification_status: e.verification_status,
      conflicts: e.conflicts,
      primary_source: (e.sources || []).find(s => s.trust_level === 'TIER_S' || s.source_type === 'PROMOTER_OFFICIAL_SOCIAL')
    }))
  });
});

/**
 * GET /api/discovery/source-audit
 * Audits primary and ticketing sources (@love_gbk, tiket.com, loket.com, goersapp.com)
 * Returns per-source event count, verified count, review required count, and last audit timestamp.
 */
router.get('/api/discovery/source-audit', (req, res) => {
  try {
    const allEvents = canonicalRegistry.getAllEvents();

    // Evaluate per-source statistics
    const sources = {
      'src-venue-love-gbk-instagram': {
        source_id: 'src-venue-love-gbk-instagram',
        source_name: '@love_gbk (Gelora Bung Karno Complex Official Instagram)',
        source_url: 'https://www.instagram.com/love_gbk/',
        tier: 1,
        source_type: 'OFFICIAL_VENUE_WEB',
        total_discovered: 0,
        verified_count: 0,
        review_required_count: 0,
        last_audit_at: new Date().toISOString(),
        health_status: 'HEALTHY'
      },
      'src-tiket': {
        source_id: 'src-tiket',
        source_name: 'tiket.com (Official Primary Ticketing Partner)',
        source_url: 'https://www.tiket.com',
        tier: 2,
        source_type: 'TICKETING_PLATFORM_API',
        total_discovered: 0,
        verified_count: 0,
        review_required_count: 0,
        last_audit_at: new Date().toISOString(),
        health_status: 'HEALTHY'
      },
      'src-loket': {
        source_id: 'src-loket',
        source_name: 'Loket.com (Official Ticketing Partner)',
        source_url: 'https://www.loket.com',
        tier: 2,
        source_type: 'TICKETING_PLATFORM_API',
        total_discovered: 0,
        verified_count: 0,
        review_required_count: 0,
        last_audit_at: new Date().toISOString(),
        health_status: 'HEALTHY'
      },
      'src-goers': {
        source_id: 'src-goers',
        source_name: 'Goers (goersapp.com Ticketing Partner)',
        source_url: 'https://goersapp.com',
        tier: 2,
        source_type: 'TICKETING_PLATFORM_API',
        total_discovered: 0,
        verified_count: 0,
        review_required_count: 0,
        last_audit_at: new Date().toISOString(),
        health_status: 'HEALTHY'
      }
    };

    for (const ev of allEvents) {
      const srcUrl = ev.official_event_url || ev.official_ticket_url || ev.source_url || '';
      const srcId = ev.source_id || '';
      const provider = (ev.official_ticketing_provider || '').toUpperCase();

      let matchedKey = null;
      if (srcId === 'src-venue-love-gbk-instagram' || srcUrl.includes('instagram.com/love_gbk') || (ev.venue_name && ev.venue_name.includes('GBK') && srcId.includes('gbk'))) {
        matchedKey = 'src-venue-love-gbk-instagram';
      } else if (srcId === 'src-tiket' || srcUrl.includes('tiket.com') || provider === 'TIKET_COM') {
        matchedKey = 'src-tiket';
      } else if (srcId === 'src-loket' || srcUrl.includes('loket.com') || provider === 'LOKET') {
        matchedKey = 'src-loket';
      } else if (srcId === 'src-goers' || srcUrl.includes('goersapp.com') || provider === 'GOERS') {
        matchedKey = 'src-goers';
      }

      if (matchedKey && sources[matchedKey]) {
        sources[matchedKey].total_discovered++;
        if (ev.is_verified && ev.archive_status !== 'ARCHIVED' && ev.verification_status !== 'REJECTED') {
          sources[matchedKey].verified_count++;
        } else {
          sources[matchedKey].review_required_count++;
        }
      }
    }

    const sourceList = Object.values(sources);
    const totalDiscovered = sourceList.reduce((acc, s) => acc + s.total_discovered, 0);
    const totalVerified = sourceList.reduce((acc, s) => acc + s.verified_count, 0);
    const totalReview = sourceList.reduce((acc, s) => acc + s.review_required_count, 0);

    res.json({
      success: true,
      audit_window: {
        start: AUDIT_WINDOW.START,
        end: AUDIT_WINDOW.END,
        timezone: AUDIT_WINDOW.TIMEZONE
      },
      audit_timestamp: new Date().toISOString(),
      policy: 'TIKUM_ZERO_WRONG_DATE_EVENT_INTELLIGENCE',
      primary_sources: sources,
      summary: {
        total_sources_audited: sourceList.length,
        total_discovered: totalDiscovered,
        total_verified: totalVerified,
        total_review_required: totalReview,
        zero_wrong_date_enforcement: 'ACTIVE'
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/discovery/audit-trail/:eventId
 * Returns the 6-stage Zero-Wrong-Date forensic audit trail for an event.
 */
router.get('/api/discovery/audit-trail/:eventId', (req, res) => {
  try {
    const eventId = req.params.eventId;
    const event = canonicalRegistry.getEventById(eventId) ||
      canonicalRegistry.getEventBySlug(eventId) ||
      (canonicalRegistry.getAllEvents() || []).find(e => e.id === eventId || e.event_id === eventId || e.slug === eventId);

    if (!event) {
      return res.status(404).json({ success: false, error: `Event not found: ${eventId}` });
    }

    const sourceRecord = {
      source_id: event.source_id || 'src-unknown',
      source_name: event.official_ticketing_provider || event.organizer_name || 'Primary Authority',
      source_type: event.source_type || 'OFFICIAL_VENUE_WEB',
      source_url: event.official_event_url || event.official_ticket_url || event.source_url || null,
      evidence_snapshot: event.metadata?.evidence_snapshot || null
    };

    const contract = EventDateForensicsEngine.evaluateAndBuildContract(
      {
        canonical_event_id: event.id || event.event_id,
        event_name: event.canonical_name || event.title || event.name,
        artist_or_performer: event.artist || (event.artists ? event.artists[0] : null),
        event_date: event.start_date,
        event_start_time: event.start_datetime ? event.start_datetime.substring(11, 16) : null,
        timezone: event.timezone || 'Asia/Jakarta',
        venue_name: event.venue_name,
        city: event.city,
        organizer_or_promoter: event.organizer_name,
        source_url: sourceRecord.source_url,
        source_type: sourceRecord.source_type
      },
      sourceRecord
    );

    const auditTrail = EventDateForensicsEngine.generateAuditTrail(contract);

    res.json({
      success: true,
      canonical_event_id: contract.canonical_event_id,
      event_name: contract.event_name,
      publication_verdict: auditTrail.stage_6_publication.publication_verdict,
      is_published_to_upcoming: contract.is_upcoming_eligible,
      audit_trail: auditTrail,
      contract_record: contract
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/discovery/admin/intelligence
 * Comprehensive event intelligence dashboard (Real database state only)
 */
router.get('/api/discovery/admin/intelligence', requireDiscoveryAdmin, (req, res) => {
  try {
    const dashboard = AdminEventControlService.getControlDashboard();
    res.json({ success: true, ...dashboard });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/discovery/admin/sources/health
 * Returns telemetry and circuit-breaker status for all sources
 */
router.get('/api/discovery/admin/sources/health', requireDiscoveryAdmin, (req, res) => {
  try {
    const allSources = sourceRegistry.getAllSources();
    res.json({
      success: true,
      sources: allSources.map(s => ({
        source_id: s.source_id,
        source_name: s.source_name,
        tier: s.tier,
        health_status: s.health_status,
        circuit_breaker: s.circuit_breaker_status,
        consecutive_failures: s.consecutive_failures,
        telemetry: s.telemetry
      }))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/admin/events/:id/verify
 * Officer manually verifies an event with mandatory notes
 */
router.post('/api/discovery/admin/events/:id/verify', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const notes = req.body?.notes || req.body?.verification_notes || '';
    const updated = AdminEventControlService.verifyEvent(req.params.id, officerId, notes);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/admin/events/:id/reject
 * Officer manually rejects an event
 */
router.post('/api/discovery/admin/events/:id/reject', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const reason = req.body?.reason || req.body?.rejection_reason || 'Manually rejected by officer';
    const updated = AdminEventControlService.rejectEvent(req.params.id, officerId, reason);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/admin/events/:id/conflict/resolve
 * Officer resolves conflicting data fields
 */
router.post('/api/discovery/admin/events/:id/conflict/resolve', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const chosenFields = req.body?.chosen_fields || req.body;
    const updated = AdminEventControlService.resolveConflict(req.params.id, officerId, chosenFields);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/admin/events/:id/cancel
 * Cancels an event officially
 */
router.post('/api/discovery/admin/events/:id/cancel', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const reason = req.body?.reason || 'Official event cancellation';
    const updated = AdminEventControlService.cancelEvent(req.params.id, officerId, reason);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/admin/events/:id/expire
 * Marks event as EXPIRED for scheduled re-verification
 */
router.post('/api/discovery/admin/events/:id/expire', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const updated = AdminEventControlService.markExpired(req.params.id, officerId);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * PATCH /api/discovery/admin/events/:id/price
 * Officer manually updates price, tiers, and locks price fields
 */
router.patch('/api/discovery/admin/events/:id/price', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const updated = AdminEventControlService.updatePrice(req.params.id, officerId, req.body);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * PATCH /api/discovery/admin/events/:id/details
 * Officer manually updates dates, venue, and city with admin lock
 */
router.patch('/api/discovery/admin/events/:id/details', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const updated = AdminEventControlService.updateDetails(req.params.id, officerId, req.body);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * PATCH /api/discovery/admin/events/:id/poster
 * Officer replaces poster image, attribution, and verification status with admin lock
 */
router.patch('/api/discovery/admin/events/:id/poster', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const updated = AdminEventControlService.updatePoster(req.params.id, officerId, req.body);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/admin/events/:id/lock-fields
 * Toggles crawler lock masks on specific event fields
 */
router.post('/api/discovery/admin/events/:id/lock-fields', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const updated = AdminEventControlService.toggleFieldLock(req.params.id, officerId, req.body);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/admin/events/:id/force-verify
 * Forces re-crawl and verification of a specific event
 */
router.post('/api/discovery/admin/events/:id/force-verify', requireDiscoveryAdmin, (req, res) => {
  try {
    const officerId = req.adminUser.id;
    const updated = AdminEventControlService.forceReverify(req.params.id, officerId);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * GET /api/discovery/admin/events/:id/history
 * Full audit history of field-level changes
 */
router.get('/api/discovery/admin/events/:id/history', requireDiscoveryAdmin, async (req, res) => {
  try {
    const repo = getCatalogRepository();
    const history = await repo.getEventChangeHistory(req.params.id);
    res.json({ success: true, event_id: req.params.id, total_changes: history.length, history });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/discovery/admin/reconcile
 * Triggers upcoming inventory reconciliation across Tier-1 sources, deduplication,
 * and H+2 archive evaluation.
 */
router.post('/api/discovery/admin/reconcile', async (req, res) => {
  try {
    const user = resolveDiscoveryActor(req);
    const actorId = user ? user.id : (req.body?.admin_id || req.body?.actorId || 'SYSTEM_RECONCILER');
    const now = (req.query.now || req.body?.now || req.headers['x-simulate-clock'])
      ? new Date(req.query.now || req.body?.now || req.headers['x-simulate-clock'])
      : new Date();

    const report = await inventoryReconciliationService.reconcileInventory({
      now,
      actorId,
      sources: req.body?.sources || null,
      syncSources: req.body?.sync_sources !== false
    });

    res.json({
      success: true,
      report
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/discovery/admin/inventory-report
 * Returns current canonical inventory reconciliation status, upcoming events,
 * homepage cards, and H+2 archived events.
 */
router.get('/api/discovery/admin/inventory-report', (req, res) => {
  try {
    const now = (req.query.now || req.headers['x-simulate-clock'])
      ? new Date(req.query.now || req.headers['x-simulate-clock'])
      : new Date();

    const report = inventoryReconciliationService.getInventoryReport(now);
    res.json({
      success: true,
      report
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/discovery/reconciliation/status
 * Returns reconciliation status, canonical inventory counts, and durable scheduler state.
 */
router.get('/api/discovery/reconciliation/status', async (req, res) => {
  try {
    const now = (req.query.now || req.headers['x-simulate-clock'])
      ? new Date(req.query.now || req.headers['x-simulate-clock'])
      : new Date();
    const report = inventoryReconciliationService.getInventoryReport(now);
    const catalogRepo = getCatalogRepository();
    const schedulerState = typeof catalogRepo.getJobSchedulerState === 'function'
      ? await catalogRepo.getJobSchedulerState('CHUNKED_DISCOVERY_SYNC').catch(() => null)
      : null;

    res.json({
      success: true,
      status: 'READY',
      counts: report.counts,
      source_breakdown: report.source_breakdown,
      scheduler_state: schedulerState,
      timestamp: now.toISOString()
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET/POST /api/discovery/lifecycle/cron
 * Also mapped to /api/cron/lifecycle
 * Phase 14: Vercel Cron Endpoint: Automatic Event Lifecycle Reconciler (H+3 Archive Engine)
 */
async function handleLifecycleCron(req, res) {
  try {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret || typeof cronSecret !== 'string' || cronSecret.trim().length === 0) {
      return res.status(500).json({
        success: false,
        error: 'Unauthorized: CRON_SECRET not configured in environment (fail-closed)',
        code: 'CRON_SECRET_NOT_CONFIGURED'
      });
    }

    const authHeader = req.headers ? (req.headers.authorization || req.header?.('authorization')) : null;
    const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : null;
    const querySecret = req.query?.secret;
    const candidate = bearerToken || querySecret;

    if (!candidate) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Missing cron secret',
        code: 'CRON_SECRET_REQUIRED'
      });
    }

    const secretBuf = Buffer.from(cronSecret);
    const candBuf = Buffer.from(candidate);
    if (secretBuf.length !== candBuf.length || !crypto.timingSafeEqual(secretBuf, candBuf)) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Invalid cron secret',
        code: 'INVALID_CRON_SECRET'
      });
    }

    const now = (req.query?.now || req.headers?.['x-simulate-clock'] || process.env.SIMULATE_NOW)
      ? new Date(req.query?.now || req.headers?.['x-simulate-clock'] || process.env.SIMULATE_NOW)
      : new Date();

    const result = await EventTemporalLifecycleEngine.reconcileAllEvents(now, 'VERCEL_CRON');
    const archivedCount = (result.counts.archived || 0) + (result.counts.archived_with_ops || 0);

    res.json({
      success: true,
      evaluated_count: result.counts.total,
      archived_count: archivedCount,
      transitioned_count: result.counts.transitioned,
      counts: result.counts,
      timestamp: result.evaluated_at,
      transitions: result.transitions
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

/**
 * GET/POST /api/cron/discovery-sync
 * Also mapped to /api/discovery/cron/sync
 * Vercel Cron Endpoint: Scheduled Discovery Sync & Multi-Source Reconciliation
 *
 * Invariants:
 * - Strict Authorization: Bearer <CRON_SECRET> (fail-closed HTTP 500 if unset, 401 if missing/invalid)
 * - Advisory Concurrency Lock: 17913001 (returns HTTP 409 SKIPPED if busy)
 * - 45-second execution time budget
 * - Reconciles Tier-1 sources (LOKET active API pagination, GOERS passive mode)
 * - Writes audit log to reconciliation_runs
 */
async function handleDiscoverySyncCron(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || typeof cronSecret !== 'string' || cronSecret.trim().length === 0) {
    return res.status(500).json({
      success: false,
      error: 'Unauthorized: CRON_SECRET not configured in environment (fail-closed)',
      code: 'CRON_SECRET_NOT_CONFIGURED'
    });
  }

  const authHeader = req.headers ? (req.headers.authorization || req.header?.('authorization')) : null;
  const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : null;
  const querySecret = req.query?.secret;
  const candidate = bearerToken || querySecret;

  if (!candidate) {
    return res.status(401).json({
      success: false,
      error: 'Unauthorized: Missing cron secret',
      code: 'CRON_SECRET_REQUIRED'
    });
  }

  const secretBuf = Buffer.from(cronSecret);
  const candBuf = Buffer.from(candidate);
  if (secretBuf.length !== candBuf.length || !crypto.timingSafeEqual(secretBuf, candBuf)) {
    return res.status(401).json({
      success: false,
      error: 'Unauthorized: Invalid cron secret',
      code: 'INVALID_CRON_SECRET'
    });
  }

  const catalogRepo = getCatalogRepository();
  const lockId = 17913001;
  const lockAcquired = await catalogRepo.acquireAdvisoryLock(lockId);

  if (!lockAcquired) {
    return res.status(409).json({
      success: false,
      status: 'SKIPPED',
      reason: 'RECONCILIATION_ALREADY_IN_PROGRESS',
      code: 'LOCK_BUSY'
    });
  }

  let runRecord = null;
  try {
    runRecord = await catalogRepo.recordReconciliationRun({
      trigger_type: 'CRON',
      status: 'RUNNING',
      run_by: 'VERCEL_CRON'
    });

    const now = (req.query?.now || req.headers?.['x-simulate-clock'] || process.env.SIMULATE_NOW)
      ? new Date(req.query?.now || req.headers?.['x-simulate-clock'] || process.env.SIMULATE_NOW)
      : new Date();

    const report = await inventoryReconciliationService.reconcileInventory({
      now,
      actorId: 'VERCEL_CRON',
      timeBudgetMs: 45000,
      syncSources: true
    });

    if (runRecord && runRecord.id) {
      await catalogRepo.updateReconciliationRun(runRecord.id, {
        status: 'SUCCESS',
        records_discovered: report.counts?.total_discovered || 0,
        records_ingested: report.counts?.total_canonical || 0,
        duplicates_merged: report.counts?.duplicates_merged || 0,
        error_count: (report.errors || []).length,
        report
      }).catch(() => { });
    }

    res.json({
      success: true,
      status: 'COMPLETED',
      reconciliation_id: report.reconciliation_id,
      counts: report.counts,
      summary: report.summary
    });
  } catch (err) {
    if (runRecord && runRecord.id) {
      await catalogRepo.updateReconciliationRun(runRecord.id, {
        status: 'FAILED',
        error_count: 1,
        report: { error: err.message }
      }).catch(() => { });
    }
    res.status(500).json({ success: false, error: err.message });
  } finally {
    await catalogRepo.releaseAdvisoryLock(lockId).catch(() => { });
  }
}

router.get('/api/discovery/lifecycle/cron', handleLifecycleCron);
router.post('/api/discovery/lifecycle/cron', handleLifecycleCron);
router.get('/api/cron/lifecycle', handleLifecycleCron);
router.post('/api/cron/lifecycle', handleLifecycleCron);

router.get('/api/cron/discovery-sync', handleDiscoverySyncCron);
router.post('/api/cron/discovery-sync', handleDiscoverySyncCron);
router.get('/api/discovery/cron/sync', handleDiscoverySyncCron);
router.post('/api/discovery/cron/sync', handleDiscoverySyncCron);

/**
 * GET/POST /api/discovery/jobs/chunked-sync
 * Also mapped to /api/cron/discovery-chunked-sync
 * Resumable Chunked Ingestion Endpoint (Vercel Cron & Admin)
 */
async function handleChunkedDiscoveryCron(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers ? (req.headers.authorization || req.header?.('authorization')) : null;
  const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : null;
  const querySecret = req.query?.secret;
  const candidate = bearerToken || querySecret;

  if (cronSecret && typeof cronSecret === 'string' && cronSecret.trim().length > 0) {
    if (!candidate) {
      const adminUser = resolveDiscoveryActor(req);
      if (!adminUser) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized: Missing cron secret or admin credentials',
          code: 'AUTH_REQUIRED'
        });
      }
    } else {
      const secretBuf = Buffer.from(cronSecret);
      const candBuf = Buffer.from(candidate);
      if (secretBuf.length !== candBuf.length || !crypto.timingSafeEqual(secretBuf, candBuf)) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized: Invalid cron secret',
          code: 'INVALID_CRON_SECRET'
        });
      }
    }
  }

  const { ingestionScheduler } = require('./EventIngestionScheduler');
  try {
    const batchSize = req.body?.batch_size || req.query?.batch_size || 5;
    const timeBudgetMs = req.body?.time_budget_ms || req.query?.time_budget_ms || 25000;
    const result = await ingestionScheduler.runChunkedDiscoveryJob({
      batchSize,
      timeBudgetMs,
      actorId: 'VERCEL_CRON'
    });

    if (result.status === 'LOCKED') {
      return res.status(409).json({ success: false, ...result });
    }

    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

/**
 * GET/POST /api/discovery/jobs/targeted-sync
 * Also mapped to /api/cron/targeted-imminent-sync
 */
async function handleTargetedImminentCron(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers ? (req.headers.authorization || req.header?.('authorization')) : null;
  const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : null;
  const candidate = bearerToken || req.query?.secret;

  if (cronSecret && typeof cronSecret === 'string' && cronSecret.trim().length > 0) {
    if (!candidate && !resolveDiscoveryActor(req)) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Missing secret', code: 'AUTH_REQUIRED' });
    }
    if (candidate) {
      const secretBuf = Buffer.from(cronSecret);
      const candBuf = Buffer.from(candidate);
      if (secretBuf.length !== candBuf.length || !crypto.timingSafeEqual(secretBuf, candBuf)) {
        return res.status(401).json({ success: false, error: 'Unauthorized: Invalid secret', code: 'INVALID_CRON_SECRET' });
      }
    }
  }

  const { ingestionScheduler } = require('./EventIngestionScheduler');
  try {
    const report = await ingestionScheduler.runTargetedImminentEventCheck();
    res.json({ success: true, ...report });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

router.get('/api/discovery/jobs/chunked-sync', handleChunkedDiscoveryCron);
router.post('/api/discovery/jobs/chunked-sync', handleChunkedDiscoveryCron);
router.get('/api/cron/discovery-chunked-sync', handleChunkedDiscoveryCron);
router.post('/api/cron/discovery-chunked-sync', handleChunkedDiscoveryCron);

router.get('/api/discovery/jobs/targeted-sync', handleTargetedImminentCron);
router.post('/api/discovery/jobs/targeted-sync', handleTargetedImminentCron);
router.get('/api/cron/targeted-imminent-sync', handleTargetedImminentCron);
router.post('/api/cron/targeted-imminent-sync', handleTargetedImminentCron);

// Aliases for /admin root mounts
router.post('/admin/reconcile', (req, res, next) => {
  req.url = '/api/discovery/admin/reconcile';
  router.handle(req, res, next);
});
router.get('/admin/inventory-report', (req, res, next) => {
  req.url = '/api/discovery/admin/inventory-report';
  router.handle(req, res, next);
});

// ==========================================
// MARKET SUPPLY EXPANSION ENDPOINTS
// ==========================================
const { marketSupplyService } = require('./supply/MarketSupplyExpansionService');

/**
 * GET /api/discovery/supply/scan
 * Scans public sources, runs qualification and classification (dry-run).
 */
router.get('/api/discovery/supply/scan', async (req, res) => {
  try {
    const minPrice = req.query.minPrice ? Number(req.query.minPrice) : 300000;
    const result = await marketSupplyService.dryRun({ minPrice });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/discovery/supply/review-queue
 * Admin-facing review queue for ambiguous or secondary category events.
 */
router.get('/api/discovery/supply/review-queue', async (req, res) => {
  try {
    const minPrice = req.query.minPrice ? Number(req.query.minPrice) : 300000;
    const result = await marketSupplyService.dryRun({ minPrice });
    res.json({
      success: true,
      total_pending: result.review_queue.length,
      review_queue: result.review_queue
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/discovery/supply/ingest
 * Admin-gated execution of qualified and approved candidates into PostgreSQL.
 */
router.post('/api/discovery/supply/ingest', requireDiscoveryAdmin, async (req, res) => {
  try {
    const minPrice = req.body?.minPrice ? Number(req.body.minPrice) : 300000;
    const actor = req.adminUser ? req.adminUser.id : 'ADMIN_MANUAL';
    const result = await marketSupplyService.ingest({
      minPrice,
      actor,
      triggerType: 'ADMIN'
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/discovery/audit/source-to-database
 * Auditable 12-dimension comparison between raw source records and TIKUM database state.
 */
router.get('/api/discovery/audit/source-to-database', async (req, res) => {
  try {
    const asOfDate = req.query.asOfDate || '2026-10-10';
    if (req.query.format === 'markdown' || req.query.format === 'md') {
      const md = SourceToDatabaseAuditService.generateAuditMarkdown({ asOfDate });
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      return res.send(md);
    }
    const report = SourceToDatabaseAuditService.runAudit({ asOfDate });
    res.json({
      success: true,
      report
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/discovery/hero-concerts
 * Returns the verified active hero concerts (e.g. BTS and Nassar on/after 25 Oct 2026).
 * Conforming strictly to Phase 6 zero-fake data rules (no invented supply, no fake prices).
 */
router.get('/api/discovery/hero-concerts', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const asOfDate = publicEventClock(req);

    const { HeroSelectionService } = require('./HeroSelectionService');
    const heroSelection = HeroSelectionService.selectHeroConcerts(asOfDate);
    const concerts = heroSelection.heroes;

    res.json({
      success: true,
      count: concerts.length,
      as_of: heroSelection.selected_at,
      concerts,
      selection_metadata: heroSelection.selection_metadata
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/discovery/admin/sync-status
 * Real-time operational metrics and discovery telemetry.
 */
router.get('/api/discovery/admin/sync-status', (req, res) => {
  const { dailyCatalogRefreshService } = require('./DailyCatalogRefreshService');
  res.json({
    success: true,
    ...dailyCatalogRefreshService.getStatus()
  });
});

/**
 * POST /api/discovery/admin/run-sync
 * Also mapped to /api/cron/catalog-refresh and /api/discovery/cron/catalog-refresh
 * Trigger daily catalog refresh and temporal reconciliation immediately.
 */
async function handleDailyRefreshTrigger(req, res) {
  // Authentication is enforced by the route-level guards above. Admin session
  // tokens are deliberately not interpreted as cron credentials here.

  try {
    const { dailyCatalogRefreshService } = require('./DailyCatalogRefreshService');
    const asOfDate = req.body?.asOfDate || req.query?.asOfDate || req.headers['x-simulate-clock'] || process.env.SIMULATE_NOW;
    const dryRun = req.body?.dryRun === true || req.query?.dryRun === 'true';
    const force = req.body?.force === true;

    const report = await dailyCatalogRefreshService.runDailyRefresh({
      asOfDate,
      dryRun,
      force
    });

    if (report.status === 'LOCKED') {
      return res.status(409).json({ success: false, ...report });
    }

    res.json({
      success: report.status === 'SUCCESS',
      ...report
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

router.get('/api/discovery/cron/catalog-refresh', handleDailyRefreshTrigger);
router.post('/api/discovery/cron/catalog-refresh', handleDailyRefreshTrigger);
router.get('/api/cron/catalog-refresh', handleDailyRefreshTrigger);
router.post('/api/cron/catalog-refresh', handleDailyRefreshTrigger);
router.post('/api/discovery/admin/run-sync', handleDailyRefreshTrigger);

module.exports = router;


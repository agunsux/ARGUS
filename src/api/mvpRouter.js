const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');

const { state, recordAuditLog, verifyPassword } = require('../database');
const { ListingService, LISTING_STATUS } = require('../services/listingService');
const { EscrowService, ESCROW_STATUS, ORDER_STATUS } = require('../services/escrowService');
const { EventPicService } = require('../services/eventPicService');
const { DisputeService, DISPUTE_STATUS, DISPUTE_OUTCOME } = require('../services/disputeService');
const { SettlementService } = require('../services/settlementService');
const { createEvidenceBundle, getEvidenceBundle } = require('../verification/evidence');
const { uploadEvidence, readStoredFile, MIME } = require('../verification/privateEvidence');
const { emailService } = require('../services/emailService');
const { EventTemporalLifecycleEngine, LIFECYCLE_STATUS } = require('../discovery/EventTemporalLifecycleEngine');


// =============================================================================
// PILOT AUTH HELPERS (Phase 2: no silent defaults, ownership enforced)
// Caller identity: x-user-id header (preferred) or explicit body/query field.
// No JWT/new infra — minimal hardening for controlled pilot.
// =============================================================================
const { TransactionChallengeService } = require('../services/transactionChallengeService');
const { EvidenceStorageService } = require('../verification/evidenceStorage');
const { RETENTION_CONFIG, purgeExpiredEvidence } = require('../config/retention');
const { SessionStore } = require('../services/sessionStore');
const { isAdminRole } = require('../middleware/auth');
const { isAdminIdentity } = require('../config/adminIdentity');
const isPicRole = (r) => ['pic', 'venue_pic'].includes((r || '').toLowerCase());

// =============================================================================
// PILOT AUTH & SESSIONS (Epic 3.5: real sessions, 4 roles, window enforcement)
// =============================================================================
function resolveAuth(req, ...fallbacks) {
  // 1. If already resolved by early auth middleware, trusted identity is authoritative
  if (req && req.user) {
    return req.user.id;
  }

  // 2. Check Authorization Bearer, x-session-token header, or session_token cookie
  const authHeader = req.header ? (req.header('authorization') || req.header('x-session-token')) : null;
  let sessionToken = null;
  if (authHeader) {
    if (authHeader.startsWith('Bearer ')) {
      sessionToken = authHeader.substring(7).trim();
    } else {
      sessionToken = authHeader.trim();
    }
  }

  if (!sessionToken && req.headers && req.headers.cookie) {
    const { parseCookies } = require('../middleware/auth');
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.session_token) {
      sessionToken = cookies.session_token.trim();
    }
  }

  if (sessionToken) {
    const session = SessionStore.findSession(sessionToken) || (state.sessions && state.sessions.find(s => s.session_token === sessionToken && new Date(s.expires_at) > new Date() && !s.revoked));
    if (session) {
      const user = findUser(session.user_id);
      if (user) {
        req.user = user;
        req.role = user.role;
        return user.id;
      }
    }
  }

  // 3. Fallback to x-user-id header or passed parameter ONLY in test mode and ONLY when no session provided
  if (process.env.NODE_ENV === 'test') {
    const headerId = req.header ? req.header('x-user-id') : null;
    const callerId = headerId || fallbacks.find(f => !!f);
    if (callerId) {
      const user = findUser(callerId);
      if (user) {
        req.user = user;
        req.role = user.role;
        return user.id;
      }
    }
  }

  return null;
}

function getCallerId(req, ...fallbacks) {
  return resolveAuth(req, ...fallbacks);
}

function findUser(id) {
  return state.users.find(u => u.id === id) || null;
}

function requireRole(allowedRoles = []) {
  return (req, res, next) => {
    const userId = resolveAuth(req, req.body?.officerId, req.body?.picUserId, req.body?.sellerId, req.body?.buyerId, req.query?.picUserId, req.query?.requesterId);
    if (!userId || !req.user) {
      return res.status(401).json({ error: 'Authentication required. Invalid or missing session.', code: 'AUTH_REQUIRED' });
    }
    if (allowedRoles.length > 0 && !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: `Forbidden: role '${req.user.role}' not permitted for this action`, code: 'FORBIDDEN' });
    }
    next();
  };
}

function requirePicOperationalWindow(req, res, next) {
  const picUserId = req.user ? req.user.id : getCallerId(req, req.query?.picUserId, req.body?.picUserId);
  const eventId = req.params?.eventId || req.body?.eventId || (req.body?.orderId ? state.orders.find(o => o.id === req.body.orderId)?.event_id : null);
  
  if (picUserId && eventId) {
    const activeCheck = EventPicService.isPicActiveForEvent(picUserId, eventId, req.query?.currentDate || req.body?.currentDate);
    if (!activeCheck.active) {
      return res.status(403).json({
        error: activeCheck.reason,
        code: activeCheck.reason && activeCheck.reason.includes('window closed') ? 'OPERATIONAL_WINDOW_CLOSED' : 'PIC_UNAUTHORIZED'
      });
    }
  }
  next();
}

function verifyAdminStepUp(req, officerId) {
  const officer = findUser(officerId);
  if (!officer || !isAdminRole(officer.role)) {
    const err = new Error('Admin role required');
    err.code = 'ADMIN_UNAUTHORIZED';
    err.status = 401;
    throw err;
  }

  const stepUpPassword = req.body?.stepUpPassword || req.header('x-admin-password');
  const stepUpToken = req.body?.stepUpToken || req.header('x-admin-step-up-token');
  const reason = req.body?.reason || req.body?.stepUpReason || req.header('x-admin-step-up-reason');
  if (!reason || typeof reason !== 'string' || reason.trim().length < 10) {
    const err = new Error('Admin step-up action requires a mandatory explanation reason (min 10 characters)');
    err.code = 'STEP_UP_REASON_REQUIRED';
    err.status = 403;
    throw err;
  }

  // Blocker 3: In production, require ARGUS_ADMIN_PASSWORD and reject default pilot123
  if (process.env.NODE_ENV !== 'test') {
    if (!process.env.ARGUS_ADMIN_PASSWORD) {
      const err = new Error('ARGUS_ADMIN_PASSWORD environment variable is required in production');
      err.code = 'ADMIN_PASSWORD_NOT_CONFIGURED';
      err.status = 500;
      throw err;
    }
    if (stepUpPassword === 'pilot123') {
      const err = new Error('Default pilot password rejected in production');
      err.code = 'STEP_UP_AUTH_REQUIRED';
      err.status = 403;
      throw err;
    }
  }

  let authenticated = false;
  if (stepUpToken) {
    const tokenRecord = state.step_up_tokens.find(t => t.token === stepUpToken && t.admin_id === officer.id && new Date(t.expires_at) > new Date());
    if (tokenRecord) authenticated = true;
  }

  if (!authenticated && stepUpPassword) {
    if (officer.password && verifyPassword(stepUpPassword, officer.password)) {
      authenticated = true;
    }
  }

  if (!authenticated) {
    const err = new Error('Admin step-up authentication failed: re-enter admin password or provide valid stepUpToken');
    err.code = 'STEP_UP_AUTH_REQUIRED';
    err.status = 403;
    throw err;
  }

  return { officer, reason: reason.trim() };
}

function requireAdmin(officerId) {
  const user = findUser(officerId);
  if (!user) {
    const err = new Error('Unauthorized: officer not found');
    err.code = 'ADMIN_UNAUTHORIZED';
    err.status = 401;
    throw err;
  }
  if (!isAdminRole(user.role)) {
    const err = new Error('Forbidden: admin role required');
    err.code = 'ADMIN_FORBIDDEN';
    err.status = 403;
    throw err;
  }
  return user;
}

function mapRouterError(err, defaultStatus = 400) {
  if (
    err.code === 'PIC_NOT_ACTIVE' ||
    err.code === 'PIC_UNAUTHORIZED' ||
    err.code === 'UNAUTHORIZED' ||
    err.code === 'ADMIN_FORBIDDEN' ||
    err.code === 'FORBIDDEN' ||
    err.code === 'OPERATIONAL_WINDOW_CLOSED' ||
    err.code === 'STEP_UP_AUTH_REQUIRED' ||
    err.code === 'STEP_UP_REASON_REQUIRED' ||
    err.code === 'EVIDENCE_ACCESS_DENIED' ||
    err.code === 'BUYER_MISMATCH' ||
    err.code === 'INVALID_CHALLENGE_CODE' ||
    err.code === 'INVALID_CHALLENGE_ACTION' ||
    err.code === 'TICKET_NOT_YET_VERIFIED' ||
    err.code === 'ORDER_NOT_IN_ESCROW' ||
    err.code === 'PIC_CANNOT_ISSUE_ENTRY_CHALLENGE' ||
    err.code === 'PIC_CANNOT_ISSUE_HANDOFF_CHALLENGE' ||
    err.code === 'BUYER_CANNOT_CONFIRM_ENTRY' ||
    err.code === 'INVALID_CHALLENGE_ISSUER' ||
    err.code === 'CONSUMER_ROLE_MISMATCH' ||
    err.code === 'PIC_CANNOT_CONFIRM_OWN_CHALLENGE'
  ) {
    return 403;
  }
  if (err.code === 'ADMIN_UNAUTHORIZED' || err.code === 'AUTH_REQUIRED') {
    return 401;
  }
  if (err.code === 'DUPLICATE_ENTRY_CONFIRMATION' || err.code === 'CHALLENGE_ALREADY_CONSUMED') {
    return 409;
  }
  if (err.code === 'GATE_PHOTO_MANDATORY' || err.code === 'EVIDENCE_PHOTO_MANDATORY') {
    return 400;
  }
  return err.status || defaultStatus;
}

// =============================================================================
// AUTH & SESSION ENDPOINTS (Epic 3.5: 4 roles, real session tokens)
// =============================================================================

/**
 * Login endpoint - returns session token
 * POST /api/mvp/auth/login
 */
router.post('/auth/login', (req, res) => {
  const { usernameOrId, password } = req.body || {};
  if (!usernameOrId) {
    return res.status(400).json({ error: 'usernameOrId is required', code: 'VALIDATION_ERROR' });
  }

  const user = state.users.find(u => u.id === usernameOrId || u.email === usernameOrId);
  if (!user) {
    return res.status(401).json({ error: 'Invalid user credentials', code: 'AUTH_FAILED' });
  }

  if (user.status && user.status.toUpperCase() === 'SUSPENDED') {
    return res.status(403).json({ error: 'Account is suspended', code: 'ACCOUNT_SUSPENDED' });
  }

  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const storedSecret = user.password || user.password_hash;

  if (isProd) {
    if (!password || !storedSecret || !verifyPassword(password, storedSecret)) {
      return res.status(401).json({ error: 'Invalid password', code: 'AUTH_FAILED' });
    }
  } else if (storedSecret && password && !verifyPassword(password, storedSecret)) {
    return res.status(401).json({ error: 'Invalid password', code: 'AUTH_FAILED' });
  }

  const session = SessionStore.createSession({ userId: user.id, role: user.role });
  state.sessions.push(session);

  res.json({
    success: true,
    session_token: session.session_token,
    user: {
      id: user.id,
      name: user.name,
      role: user.role,
      email: user.email,
      phone: user.phone
    }
  });
});

/**
 * Logout endpoint - revokes session token
 * POST /api/mvp/auth/logout
 */
router.post('/auth/logout', (req, res) => {
  const token = req.header('authorization')?.replace('Bearer ', '') || req.header('x-session-token') || req.body?.session_token;
  if (token) {
    SessionStore.revokeSession(token);
    state.sessions = state.sessions.filter(s => s.session_token !== token);
  }
  res.json({ success: true, message: 'Logged out successfully' });
});

/**
 * Current user profile endpoint
 * GET /api/mvp/auth/me
 */
router.get('/auth/me', (req, res) => {
  const userId = resolveAuth(req);
  if (!userId || !req.user) {
    return res.status(401).json({ error: 'Not authenticated', code: 'AUTH_REQUIRED' });
  }
  res.json({ user: req.user });
});

// =============================================================================
// PUBLIC & MARKETPLACE ENDPOINTS
// =============================================================================

async function ensureMvpEventsHydrated() {
  if (process.env.NODE_ENV === 'test') return;
  if (!Boolean(process.env.TARGET_DATABASE_URL || process.env.DATABASE_URL)) return;
  try {
    const { canonicalRegistry } = require('../discovery/CanonicalEventRegistry');
    await require('../discovery/ensureCatalogHydrated').ensureCatalogHydrated();
    if (canonicalRegistry.getAllEvents().length > 0) {
      canonicalRegistry.syncToState(state.events);
    }
  } catch (_) {}
}

/**
 * Search & Browse events with filters (Epic 3.6)
 * GET /api/mvp/events
 */
router.get('/events', async (req, res) => {
  await ensureMvpEventsHydrated();
  const hygiene = require('../discovery/CatalogHygienePolicy');
  const { city, category, source, verified, startDate, endDate, include_past, scope } = req.query;
  const q = req.query.q || req.query.search;

  // Cache Integrity: Prevent stale caching of event listings
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const showAllOrPast = include_past === 'true' || scope === 'all';
  const now = (req.query?.now || req.headers?.['x-simulate-clock'] || (process.env.NODE_ENV === 'test' && process.env.SIMULATE_NOW))
    ? new Date(req.query?.now || req.headers?.['x-simulate-clock'] || process.env.SIMULATE_NOW)
    : new Date();
  const todayWib = hygiene.getTodayWibIso(now);

  let filtered = state.events.filter(event => {
    const evStatus = (event.status || '').toUpperCase();
    const evLifecycle = (event.lifecycle_status || '').toUpperCase();

    // 1. Soft-deleted / cancelled events are never public
    if (evStatus === 'DIBATALKAN' || evStatus === 'CANCELLED' || evLifecycle === 'CANCELLED') {
      return false;
    }

    if (showAllOrPast) {
      // Internal / admin scope with include_past=true or scope=all
      if (req.query.status) {
        const qStatus = req.query.status.toUpperCase();
        if (evStatus !== qStatus && evLifecycle !== qStatus) return false;
      }
    } else {
      if (!hygiene.isEligibleForActiveResale(event, todayWib)) return false;
      // PUBLIC FAIL-CLOSED GATE (Provenance Gate + Temporal Gate + Lifecycle Gate)
      // 1. TEMPORAL GATE: event_end_at <= now is an absolute public Upcoming exclusion
      if (!EventTemporalLifecycleEngine.isEventUpcoming(event, now)) {
        return false;
      }

      // 2. LIFECYCLE GATE: Live, Completed, and Archived events are NEVER public Upcoming
      if (['LIVE', 'IN_PROGRESS', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evLifecycle) ||
          ['LIVE', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evStatus)) {
        return false;
      }

      // 3. PROVENANCE GATE: Public Upcoming MUST have verified authoritative provenance with evidence
      const isVerified = event.is_verified === true && 
        (event.verification_status === 'VERIFIED' || event.verification_status === 'PRIMARY_SOURCE_VERIFIED');
      const hasProvenance = Boolean(event.source_url && event.evidence_hash && event.verified_at);

      if (!isVerified || !hasProvenance) {
        return false;
      }

      // If status query is passed (e.g. ?status=UPCOMING), must match public status
      if (req.query.status) {
        const qStatus = req.query.status.toUpperCase();
        if (qStatus !== 'UPCOMING' && qStatus !== 'ON_SALE' && evStatus !== qStatus && evLifecycle !== qStatus) {
          return false;
        }
      }
    }

    // Keyword search 'q' (matches name, title, artists, venue_name, venue, city)
    if (q && q.trim()) {
      const term = q.toLowerCase().trim();
      const name = (event.name || event.title || '').toLowerCase();
      const venue = (event.venue_name || event.venue || '').toLowerCase();
      const vCity = (event.venue_city || '').toLowerCase();
      const artists = Array.isArray(event.artists) ? event.artists.join(' ').toLowerCase() : (event.artists || '').toLowerCase();
      if (!name.includes(term) && !venue.includes(term) && !vCity.includes(term) && !artists.includes(term)) {
        return false;
      }
    }

    // City filter
    if (city && city.trim()) {
      const cTerm = city.toLowerCase().trim();
      const vCity = (event.venue_city || '').toLowerCase();
      if (!vCity.includes(cTerm)) return false;
    }

    // Category filter (KONSER, STANDUP, FESTIVAL, OLAHRAGA, TEATER, LAINNYA)
    if (category && category.trim()) {
      if (hygiene.normalizeCategory(event.category) !== hygiene.normalizeCategory(category)) return false;
    }

    // Source filter (SEED, USER_CREATED)
    if (source && source.trim()) {
      if ((event.source || '').toUpperCase() !== source.toUpperCase().trim()) return false;
    }

    // Verified filter
    if (verified !== undefined && verified !== '') {
      const isVerif = verified === 'true';
      if (!!event.is_verified !== isVerif) return false;
    }

    // Date range filter
    const eDate = event.start_date || event.date;
    if (startDate && eDate && eDate < startDate) return false;
    if (endDate && eDate && eDate > endDate) return false;

    // Region / Country filter (ALL, PIC_READY, ID, SG, MY, TH, PH_VN, PH, VN)
    const regionFilterParam = (req.query.region || req.query.country || '').trim();
    if (regionFilterParam) {
      if (!hygiene.matchesRegionFilter(event, regionFilterParam)) return false;
    }

    return true;
  });

  if (!showAllOrPast) filtered = hygiene.deduplicateEvents(filtered);

  // Sort upcoming events first (ascending by start_date / event_start_at)
  filtered.sort((a, b) => {
    const isUpcomingA = EventTemporalLifecycleEngine.isEventUpcoming(a, now);
    const isUpcomingB = EventTemporalLifecycleEngine.isEventUpcoming(b, now);
    if (isUpcomingA && !isUpcomingB) return -1;
    if (!isUpcomingA && isUpcomingB) return 1;

    const dateA = a.start_date || a.date || '9999-99-99';
    const dateB = b.start_date || b.date || '9999-99-99';
    return dateA.localeCompare(dateB);
  });

  const eventsWithMetadata = filtered.map(event => {
    const venue = state.venues.find(v => v.id === event.venue_id) || {};
    const pic = state.event_pics.find(ep => ep.event_id === event.id && ep.status === 'ACTIVE');
    const activeListings = state.listings.filter(l => l.event_id === event.id && l.status === 'ACTIVE');
    const minPrice = activeListings.length > 0 ? Math.min(...activeListings.map(l => l.price)) : null;
    const temporal = EventTemporalLifecycleEngine.computeTemporalAttributes(event);

    // Sanitize heavy internal scraper logs, crawl observations, and provenance from public payload
    const cleanMetadata = event.metadata ? { ...event.metadata } : {};
    delete cleanMetadata.observations;
    delete cleanMetadata.sources;
    delete cleanMetadata.event_history;
    delete cleanMetadata.field_provenance;
    delete cleanMetadata.conflicts;

    const {
      observations: _obs,
      event_history: _hist,
      sources: _srcs,
      conflicts: _cfl,
      field_provenance: _prov,
      evidence_hash: _eh,
      ...publicEventFields
    } = event;

    const coverage = hygiene.classifyEventCoverage(event);
    const { classifyEventTransferTier } = require('../discovery/EventTransferTierPolicy');
    const tierInfo = classifyEventTransferTier(event);

    return {
      ...publicEventFields,
      metadata: cleanMetadata,
      name: event.name || event.title,
      title: event.title || event.name,
      start_date: event.start_date || event.date,
      date: event.date || event.start_date,
      event_start_at: event.event_start_at || temporal.event_start_at,
      event_end_at: event.event_end_at || temporal.event_end_at,
      event_timezone: event.event_timezone || temporal.event_timezone,
      archive_at: event.archive_at || temporal.archive_at,
      lifecycle_status: event.lifecycle_status || EventTemporalLifecycleEngine.resolveLifecycleStatus(event, now),
      venue_name: event.venue_name || event.venue || venue.name,
      venue: event.venue || event.venue_name || venue.name,
      venue_city: event.venue_city || venue.city || 'Jakarta',
      country: event.country || coverage.countryLabel,
      country_code: coverage.countryCode,
      is_regular_pic_area: coverage.isRegularPicArea,
      fulfillment_coverage_mode: coverage.fulfillmentMode,
      transfer_tier: tierInfo.transfer_tier,
      transfer_tier_label: tierInfo.transfer_tier_label,
      allowed_fulfillment_modes: tierInfo.allowed_fulfillment_modes,
      requires_redemption_pic: tierInfo.requires_redemption_pic,
      transfer_guidance_summary: tierInfo.transfer_guidance_summary,
      pic_coverage_blocker: tierInfo.pic_coverage_blocker,
      venue_details: venue,
      pic_assigned: !!pic,
      pic_contact: null, // PII protected: disclosed only to authenticated buyers on confirmed orders
      active_listings_count: activeListings.length,
      min_price: minPrice
    };
  });

  res.json({ events: eventsWithMetadata, total: eventsWithMetadata.length });
});

/**
 * User-created event (Epic 3.6)
 * POST /api/mvp/events
 */
router.post('/events', (req, res) => {
  try {
    const callerId = getCallerId(req, req.body?.sellerId, req.body?.userId);
    if (!callerId) {
      return res.status(401).json({ error: 'Authentication required to register a new event.', code: 'AUTH_REQUIRED' });
    }

    const { name, venue_name, venue_city, start_date, end_date, category, artists, admission_protocol, official_link, poster_url } = req.body;

    // Validation
    if (!name || typeof name !== 'string' || name.trim().length < 3) {
      return res.status(400).json({ error: 'Event name is required (min 3 characters)', code: 'VALIDATION_ERROR' });
    }
    if (!venue_name || typeof venue_name !== 'string' || venue_name.trim().length < 2) {
      return res.status(400).json({ error: 'Venue name is required', code: 'VALIDATION_ERROR' });
    }
    if (!venue_city || typeof venue_city !== 'string' || venue_city.trim().length < 2) {
      return res.status(400).json({ error: 'Venue city is required', code: 'VALIDATION_ERROR' });
    }
    if (!start_date || !/^\d{4}-\d{2}-\d{2}$/.test(start_date.trim())) {
      return res.status(400).json({ error: 'Valid start_date (YYYY-MM-DD) is required', code: 'VALIDATION_ERROR' });
    }

    const hygiene = require('../discovery/CatalogHygienePolicy');
    const ALLOWED_CATEGORIES = ['CONCERT', 'FESTIVAL', 'SPORTS', 'COMEDY', 'THEATER', 'OTHER'];
    const rawCat = (category || 'CONCERT').toUpperCase().trim();
    const catNormalized = hygiene.normalizeCategory(rawCat);
    if (!ALLOWED_CATEGORIES.includes(catNormalized)) {
      return res.status(400).json({
        error: `Invalid category '${category}'. Allowed: ${ALLOWED_CATEGORIES.join(', ')}`,
        code: 'VALIDATION_ERROR'
      });
    }
    const catUpper = catNormalized;

    // Uniqueness check: prevent duplicate event (same name + venue + date)
    const normKey = `${name.toLowerCase().trim()}::${venue_name.toLowerCase().trim()}::${start_date.trim()}`;
    const duplicate = state.events.find(e => {
      const eName = (e.name || e.title || '').toLowerCase().trim();
      const eVenue = (e.venue_name || e.venue || '').toLowerCase().trim();
      const eDate = (e.start_date || e.date || '').trim();
      return `${eName}::${eVenue}::${eDate}` === normKey;
    });

    if (duplicate) {
      return res.status(409).json({
        error: 'Event dengan nama, venue, dan tanggal yang sama sudah terdaftar di sistem Tikum.',
        code: 'DUPLICATE_EVENT',
        existing_event_id: duplicate.id
      });
    }

    // Parse artists
    let artistList = [];
    if (Array.isArray(artists)) {
      artistList = artists.map(a => String(a).trim()).filter(Boolean);
    } else if (typeof artists === 'string' && artists.trim()) {
      artistList = artists.split(',').map(a => a.trim()).filter(Boolean);
    }

    const eventId = `event-usr-${uuidv4().substring(0, 8)}`;
    const newEvent = {
      id: eventId,
      name: name.trim(),
      title: name.trim(),
      artists: artistList,
      date: start_date.trim(),
      start_date: start_date.trim(),
      end_date: end_date ? end_date.trim() : null,
      venue_id: null,
      venue: venue_name.trim(),
      venue_name: venue_name.trim(),
      venue_city: venue_city.trim(),
      category: catUpper,
      admission_protocol: admission_protocol || {
        type: 'BARCODE_PLUS_ID',
        description: 'Pemeriksaan tiket resmi dan identitas di venue acara oleh TIKUM PIC',
        required_items: ['E-Ticket / Tiket Fisik Resmi', 'KTP Asli / Identitas Diri'],
        handoff_type: 'DIGITAL_TRANSFER',
        venue_gate_authority: 'Promotor / Penyelenggara Acara'
      },
      status: 'UPCOMING',
      lifecycle_status: 'UPCOMING',
      archive_status: 'ACTIVE',
      source: 'USER_CREATED',
      created_by_user_id: callerId,
      is_verified: false,
      official_link: official_link ? official_link.trim() : null,
      poster_url: poster_url ? poster_url.trim() : null,
      created_at: new Date().toISOString()
    };

    state.events.push(newEvent);

    recordAuditLog('EVENT', eventId, 'USER_CREATED', callerId, {
      name: newEvent.name,
      venue_name: newEvent.venue_name,
      venue_city: newEvent.venue_city,
      start_date: newEvent.start_date,
      category: newEvent.category
    });

    return res.status(201).json({
      success: true,
      message: 'Event berhasil didaftarkan oleh komunitas.',
      event: newEvent
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'INTERNAL_ERROR' });
  }
});

function parseListingMetadata(rawMeta) {
  if (rawMeta && typeof rawMeta === 'object') return rawMeta;
  if (typeof rawMeta === 'string') {
    try { return JSON.parse(rawMeta); } catch (_) { return {}; }
  }
  return {};
}

function hydrateListingFromDbRow(dbl) {
  if (!dbl) return null;
  const meta = parseListingMetadata(dbl.metadata);
  const totalQty = parseInt(dbl.total_quantity ?? meta.total_quantity ?? meta.quantity ?? dbl.quantity ?? 1, 10) || 1;
  const availQtyRaw = dbl.available_quantity !== undefined ? dbl.available_quantity : meta.available_quantity;
  const availQty = availQtyRaw !== undefined && availQtyRaw !== null ? parseInt(availQtyRaw, 10) : totalQty;
  const soldQty = parseInt(dbl.sold_quantity ?? meta.sold_quantity ?? 0, 10) || 0;
  const reservedQty = parseInt(dbl.reserved_quantity ?? meta.reserved_quantity ?? 0, 10) || 0;
  const fulfillmentType = dbl.fulfillment_type || meta.fulfillment_type || meta.fulfillment_option || null;
  return {
    id: dbl.id,
    listing_id: dbl.id,
    ticket_id: dbl.ticket_id,
    event_id: dbl.canonical_event_id || dbl.event_id,
    canonical_event_id: dbl.canonical_event_id || dbl.event_id,
    seller_id: dbl.seller_id,
    seat_info: dbl.seat_info || meta.seat_info || null,
    seat_type: dbl.seat_type || meta.seat_type || null,
    face_value: parseInt(dbl.face_value ?? meta.face_value ?? 0, 10) || 0,
    price: parseInt(dbl.price, 10),
    currency: dbl.currency || 'IDR',
    status: dbl.status,
    quantity: totalQty,
    total_quantity: totalQty,
    available_quantity: availQty,
    sold_quantity: soldQty,
    reserved_quantity: reservedQty,
    fulfillment_type: fulfillmentType,
    pic_assistance_status: dbl.pic_assistance_status || meta.pic_assistance_status || null,
    pricing_policy_version: dbl.pricing_policy_version || null,
    created_at: dbl.created_at,
    updated_at: dbl.updated_at || null,
    pricing: dbl.pricing,
    metadata: meta,
    user_created_event: Boolean(meta.user_created_event)
  };
}

function computeListingDisplayPricing(listing) {
  const { calculateDualTierFees } = require('../pricing/DualTierFeePolicy');
  const { PRICING_CONFIG } = require('../config/pricingConfig');
  const ft = String(listing?.fulfillment_type || listing?.metadata?.fulfillment_type || '').trim().toUpperCase();
  const hasValidV2Tier = ft === 'SELLER_MANAGED' || ft === 'TIKUM_VENUE_PIC';
  const effectivePolicy = listing?.pricing_policy_version || PRICING_CONFIG.ACTIVE_FEE_POLICY_VERSION;
  if (effectivePolicy === 'V2_DUAL_TIER' && hasValidV2Tier) {
    const base = EscrowService.calculatePricing(listing.price, null, {
      policyVersion: 'V2_DUAL_TIER',
      fulfillmentType: ft
    });
    const v2 = calculateDualTierFees({ ticketPrice: listing.price, quantity: 1, fulfillmentType: ft });
    return {
      ...base,
      policy_version: 'V2_DUAL_TIER',
      fee_policy_version: 'V2_DUAL_TIER',
      fulfillment_option: ft,
      platformFee: v2.buyer_fee,
      buyer_fee: v2.buyer_fee,
      seller_fee: v2.seller_fee,
      totalAmount: v2.buyer_total_amount,
      buyer_total: v2.buyer_total_amount,
      seller_net_payout: v2.seller_net_payout
    };
  }
  return EscrowService.calculatePricing(listing.price, null, {
    policyVersion: 'TIKUM_FEE_POLICY_V1'
  });
}

/**
 * Browse active listings with full price transparency
 * GET /api/mvp/listings
 */
router.get('/listings', async (req, res) => {
  const { eventId } = req.query;

  // Cache Integrity: Prevent stale caching of ticket listings
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  try {
    const { getMarketplaceRepository } = require('../storage');
    const marketplaceRepo = getMarketplaceRepository();
    const dbListings = await marketplaceRepo.listActiveListings(eventId || null);
    if (dbListings && dbListings.length > 0) {
      if (!state.listings) state.listings = [];
      for (const dbl of dbListings) {
        const hydrated = hydrateListingFromDbRow(dbl);
        const existingIdx = state.listings.findIndex(l => l.id === dbl.id);
        if (existingIdx >= 0) {
          state.listings[existingIdx] = { ...state.listings[existingIdx], ...hydrated };
        } else {
          state.listings.push(hydrated);
        }
      }
    }
  } catch (err) {
    if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
      return res.status(500).json({ error: 'Database unavailable', code: 'DATABASE_ERROR' });
    }
  }

  const listings = ListingService.getActiveListings(eventId);
  // Add transparent pricing calculation to each listing
  const listingsWithPricing = listings.map(l => {
    const pricing = computeListingDisplayPricing(l);
    return {
      ...l,
      pricing,
      seller_asking_price: l.price,
      buyer_total_price: pricing.totalAmount
    };
  });
  const { isPrelaunchListingMode, getMarketplaceMode, PRELAUNCH_NOTICE_TEXT } = require('../config/marketplaceMode');
  const isPrelaunch = isPrelaunchListingMode();
  res.json({
    success: true,
    marketplace_mode: getMarketplaceMode(),
    is_prelaunch: isPrelaunch,
    prelaunch_notice: isPrelaunch ? PRELAUNCH_NOTICE_TEXT : null,
    listings: listingsWithPricing
  });
});

/**
 * Get single listing by ID with transparent pricing and verified event data
 * GET /api/mvp/listings/:id
 */
router.get('/listings/:id', async (req, res) => {
  let listing = state.listings.find(l => l.id === req.params.id);
  let hydratedFromRepo = null;
  try {
    const { getMarketplaceRepository } = require('../storage');
    const marketplaceRepo = getMarketplaceRepository();
    const dbListing = await marketplaceRepo.getListingById(req.params.id);
    if (dbListing) {
      hydratedFromRepo = hydrateListingFromDbRow(dbListing);
      if (!state.listings) state.listings = [];
      const idx = state.listings.findIndex(l => l.id === hydratedFromRepo.id);
      if (idx >= 0) {
        state.listings[idx] = { ...state.listings[idx], ...hydratedFromRepo };
        listing = state.listings[idx];
      } else {
        state.listings.push(hydratedFromRepo);
        listing = hydratedFromRepo;
      }
    }
  } catch (err) {
    if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
      return res.status(500).json({ error: 'Database unavailable', code: 'DATABASE_ERROR' });
    }
  }
  if (!listing) {
    return res.status(404).json({ error: 'Listing not found', code: 'NOT_FOUND' });
  }

  let ticket = state.tickets.find(t => t.id === listing.ticket_id);
  if (!ticket) {
    try {
      const { getMarketplaceRepository } = require('../storage');
      const marketplaceRepo = getMarketplaceRepository();
      ticket = await marketplaceRepo.getTicketById(listing.ticket_id);
      if (ticket) {
        if (!state.tickets) state.tickets = [];
        if (!state.tickets.some(t => t.id === ticket.id)) {
          state.tickets.push(ticket);
        }
      }
    } catch (_) {}
  }
  ticket = ticket || {};
  const event = state.events.find(e => e.id === listing.event_id) || {};
  const venue = state.venues.find(v => v.id === event.venue_id) || {};
  const sellerProfile = state.seller_profiles.find(sp => sp.user_id === listing.seller_id) || {};

  const now = new Date();
  const { scope } = req.query;
  const isInternal = scope === 'admin' || scope === 'internal';

  const { isPrelaunchListingMode } = require('../config/marketplaceMode');
  const isPrelaunch = isPrelaunchListingMode();

  // Invariant: Listings inherit event eligibility. Active/Approved listings for unverified/expired events fail-closed.
  if (!isInternal && (listing.status === 'ACTIVE' || listing.status === 'APPROVED_PRELAUNCH')) {
    const evStatus = (event.status || '').toUpperCase();
    const evLifecycle = (event.lifecycle_status || '').toUpperCase();
    const isCancelled = evStatus === 'CANCELLED' || evStatus === 'DIBATALKAN' || evLifecycle === 'CANCELLED';
    const isPast = !EventTemporalLifecycleEngine.isEventUpcoming(event, now);
    const isFinished = ['LIVE', 'IN_PROGRESS', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evLifecycle) ||
                       ['LIVE', 'COMPLETED', 'ARCHIVED', 'ARCHIVED_WITH_OPEN_OPERATIONS'].includes(evStatus);
    const isVerified = event.is_verified === true &&
      (event.verification_status === 'VERIFIED' || event.verification_status === 'PRIMARY_SOURCE_VERIFIED');
    const hasProvenance = Boolean(isPrelaunch || (event.source_url && event.evidence_hash && event.verified_at));

    if (isCancelled || isPast || isFinished || !isVerified || !hasProvenance) {
      return res.status(404).json({ error: 'Listing not found or event is not eligible for public sale', code: 'LISTING_NOT_ELIGIBLE' });
    }
  }

  const { PRELAUNCH_NOTICE_TEXT, getMarketplaceMode } = require('../config/marketplaceMode');
  const detailPricing = computeListingDisplayPricing(listing);
  res.json({
    success: true,
    marketplace_mode: getMarketplaceMode(),
    is_prelaunch: isPrelaunch,
    prelaunch_notice: isPrelaunch ? PRELAUNCH_NOTICE_TEXT : null,
    listing: {
      id: listing.id,
      ticket_id: listing.ticket_id,
      status: listing.status,
      is_prelaunch: isPrelaunch,
      is_purchasable: !isPrelaunch && listing.status === 'ACTIVE',
      purchase_disabled_reason: isPrelaunch ? 'TIKUM belum membuka transaksi. Anda dapat mengajukan listing, tetapi pembelian dan pembayaran belum tersedia.' : null,
      seat_info: listing.seat_info,
      face_value: listing.face_value,
      price: listing.price,
      quantity: listing.quantity || 1,
      total_quantity: listing.total_quantity || listing.quantity || 1,
      available_quantity: listing.available_quantity !== undefined ? listing.available_quantity : (listing.quantity || 1),
      sold_quantity: listing.sold_quantity || 0,
      fulfillment_type: listing.fulfillment_type || listing.metadata?.fulfillment_type || null,
      pic_assistance_status: listing.pic_assistance_status || listing.metadata?.pic_assistance_status || null,
      pricing_policy_version: listing.pricing_policy_version || null,
      metadata: listing.metadata || {},
      seller_notes: listing.seller_notes || null,
      pricing: detailPricing,
      created_at: listing.created_at,
      rejection_reason: listing.rejection_reason,
      correction_reason: listing.correction_reason || null,
      user_created_event: listing.user_created_event || false,
      event_verification_warning: listing.event_verification_warning || null,
      event: {
        id: event.id,
        name: event.name || event.title,
        title: event.title || event.name,
        date: event.date || event.start_date,
        start_date: event.start_date || event.date,
        category: event.category,
        venue: venue.name || event.venue || event.venue_name,
        venue_name: event.venue_name || venue.name || event.venue,
        venue_city: venue.city || event.venue_city || 'Jakarta',
        admission_protocol: event.admission_protocol || null,
        is_verified: event.is_verified === true,
        source: event.source || 'SEED'
      },
      seller: {
        id: listing.seller_id,
        kyc_status: sellerProfile.kyc_status || 'UNVERIFIED'
      }
    }
  });
});

/**
 * Public PII-safe transaction tracker
 * GET /api/mvp/track/:id
 */
router.get('/track/:id', async (req, res) => {
  const paramId = req.params.id;

  // 1. Check if ID matches an Order
  let order = state.orders.find(o => o.id === paramId);
  if (!order) {
    try {
      const { getMoneyRepository } = require('../storage');
      const moneyRepo = getMoneyRepository();
      const dbOrder = await moneyRepo.getOrderById(paramId);
      if (dbOrder) {
        order = {
          id: dbOrder.id,
          buyer_id: dbOrder.buyer_id,
          seller_id: dbOrder.seller_id,
          listing_id: dbOrder.listing_id,
          ticket_id: dbOrder.ticket_id,
          event_id: dbOrder.canonical_event_id,
          quote_id: dbOrder.quote_id,
          status: dbOrder.status,
          total_amount: parseInt(dbOrder.total_amount, 10),
          buyer_total: parseInt(dbOrder.buyer_total, 10),
          seller_payout: parseInt(dbOrder.seller_payout, 10),
          service_fee: parseInt(dbOrder.service_fee, 10),
          created_at: dbOrder.created_at,
          payment_deadline: dbOrder.payment_deadline
        };
        if (!state.orders) state.orders = [];
        state.orders.push(order);
      }
    } catch (_) {}
  }

  if (order) {
    let ticket = state.tickets.find(t => t.id === order.ticket_id);
    if (!ticket) {
      try {
        const { getMarketplaceRepository } = require('../storage');
        const marketplaceRepo = getMarketplaceRepository();
        ticket = await marketplaceRepo.getTicketById(order.ticket_id);
        if (ticket) {
          if (!state.tickets) state.tickets = [];
          if (!state.tickets.some(t => t.id === ticket.id)) state.tickets.push(ticket);
        }
      } catch (_) {}
    }
    ticket = ticket || {};

    let escrow = state.escrows.find(e => e.order_id === order.id);
    if (!escrow) {
      try {
        const { getMoneyRepository } = require('../storage');
        const moneyRepo = getMoneyRepository();
        escrow = await moneyRepo.getEscrowByOrderId(order.id);
        if (escrow) {
          if (!state.escrows) state.escrows = [];
          if (!state.escrows.some(e => e.order_id === escrow.order_id)) state.escrows.push(escrow);
        }
      } catch (_) {}
    }
    escrow = escrow || {};

    const event = state.events.find(e => e.id === order.event_id) || {};
    const venue = state.venues.find(v => v.id === event.venue_id) || {};
    const verification = state.entry_verifications.find(ev => ev.order_id === order.id) || null;
    const picAssign = state.event_pics.find(ep => ep.event_id === order.event_id && ep.status === 'ACTIVE');
    const listing = state.listings.find(l => l.id === order.listing_id) || {};
    let payment = (state.canonical_payments || []).find(p => p.order_id === order.id) || null;
    if (!payment) {
      try {
        const { getMoneyRepository } = require('../storage');
        payment = await getMoneyRepository().getPaymentByOrderId(order.id);
      } catch (_) {}
    }
    const callerId = resolveAuth(req);
    const isPartyToOrder = Boolean(callerId && (order.buyer_id === callerId || order.seller_id === callerId || isAdminRole(req.user?.role)));
    const payMeta = (payment && typeof payment.metadata === 'object' && payment.metadata) ? payment.metadata : {};
    const invoiceNum = payMeta.invoice_number || payMeta.invoiceNumber || payment?.provider_reference || null;
    const providerSettlementStatus = payMeta.provider_settlement_status || payment?.provider_settlement_status || payMeta.doku_order_status || (payment ? payment.status : null);
    const internalSettlementStatus = payMeta.internal_settlement_status || escrow.status || order.marketplace_status || order.status;

    return res.json({
      success: true,
      transaction: {
        id: order.id,
        type: 'ORDER',
        status: order.status,
        operational_stage: order.operational_stage || (verification ? verification.status : 'PENDING_ADMISSION'),
        quote_id: order.quote_id || null,
        fulfillment_type: order.fulfillment_type || listing.fulfillment_type || 'SELLER_MANAGED',
        fee_policy_version: order.fee_policy_version || order.pricing_policy_version || listing.pricing_policy_version || null,
        ticket_price: order.ticket_price || order.total_amount,
        buyer_fee: order.buyer_fee ?? order.service_fee ?? 0,
        seller_fee: order.seller_fee ?? 0,
        platform_fee: order.platform_fee || order.service_fee || 0,
        total_amount: order.total_amount,
        created_at: order.created_at,
        escrow_status: escrow.status || 'UNKNOWN',
        entry_status: verification ? verification.status : 'PENDING_ENTRY',
        provider: payment?.provider || 'doku',
        provider_env: payment?.provider_env || (payMeta.is_sandbox === false ? 'production' : 'sandbox'),
        invoice_number: isPartyToOrder ? invoiceNum : null,
        provider_settlement_status: providerSettlementStatus,
        internal_settlement_status: internalSettlementStatus,
        event: {
          title: event.title,
          date: event.date,
          venue: venue.name || event.venue,
          city: venue.city || 'Jakarta',
          gate_info: venue.gate_info || 'Main Gate',
          admission_protocol: event.admission_protocol || null
        },
        seat_info: ticket.seat_info || order.seat_info,
        pic_assigned: !!picAssign,
        pic_contact: isPartyToOrder && picAssign ? picAssign.contact_phone : null
      }
    });
  }

  // 2. Check if ID matches a Listing
  let listing = state.listings.find(l => l.id === paramId);
  if (!listing) {
    try {
      const { getMarketplaceRepository } = require('../storage');
      const marketplaceRepo = getMarketplaceRepository();
      const dbListing = await marketplaceRepo.getListingById(paramId);
      if (dbListing) {
        listing = {
          id: dbListing.id,
          ticket_id: dbListing.ticket_id,
          event_id: dbListing.canonical_event_id,
          seller_id: dbListing.seller_id,
          seat_info: dbListing.seat_info,
          face_value: parseInt(dbListing.face_value, 10),
          price: parseInt(dbListing.price, 10),
          status: dbListing.status,
          created_at: dbListing.created_at,
          pricing: dbListing.pricing
        };
        if (!state.listings) state.listings = [];
        state.listings.push(listing);
      }
    } catch (_) {}
  }

  if (listing) {
    let ticket = state.tickets.find(t => t.id === listing.ticket_id);
    if (!ticket) {
      try {
        const { getMarketplaceRepository } = require('../storage');
        const marketplaceRepo = getMarketplaceRepository();
        ticket = await marketplaceRepo.getTicketById(listing.ticket_id);
        if (ticket) {
          if (!state.tickets) state.tickets = [];
          if (!state.tickets.some(t => t.id === ticket.id)) state.tickets.push(ticket);
        }
      } catch (_) {}
    }
    ticket = ticket || {};

    const event = state.events.find(e => e.id === listing.event_id) || {};
    const venue = state.venues.find(v => v.id === event.venue_id) || {};
    const sellerProfile = state.seller_profiles.find(sp => sp.user_id === listing.seller_id) || {};

    return res.json({
      success: true,
      transaction: {
        id: listing.id,
        type: 'LISTING',
        status: listing.status,
        seat_info: listing.seat_info,
        face_value: listing.face_value,
        price: listing.price,
        pricing: computeListingDisplayPricing(listing),
        created_at: listing.created_at,
        rejection_reason: listing.rejection_reason || null,
        event: {
          title: event.title,
          date: event.date,
          venue: venue.name || event.venue,
          city: venue.city || 'Jakarta',
          admission_protocol: event.admission_protocol || null
        },
        seller_verified: sellerProfile.kyc_status === 'VERIFIED'
      }
    });
  }

  // 3. Not found
  return res.status(404).json({
    success: false,
    error: 'Transaction or listing not found',
    code: 'NOT_FOUND'
  });
});

/**
 * Get single order details
 * GET /api/mvp/orders/:id
 */
router.get('/orders/:id', async (req, res) => {
  let order = state.orders.find(o => o.id === req.params.id);
  if (!order) {
    try {
      const { getMoneyRepository } = require('../storage');
      const moneyRepo = getMoneyRepository();
      const dbOrder = await moneyRepo.getOrderById(req.params.id);
      if (dbOrder) {
        order = {
          id: dbOrder.id,
          buyer_id: dbOrder.buyer_id,
          seller_id: dbOrder.seller_id,
          listing_id: dbOrder.listing_id,
          ticket_id: dbOrder.ticket_id,
          event_id: dbOrder.canonical_event_id,
          quote_id: dbOrder.quote_id,
          status: dbOrder.status,
          total_amount: parseInt(dbOrder.total_amount, 10),
          buyer_total: parseInt(dbOrder.buyer_total, 10),
          seller_payout: parseInt(dbOrder.seller_payout, 10),
          service_fee: parseInt(dbOrder.service_fee, 10),
          created_at: dbOrder.created_at,
          payment_deadline: dbOrder.payment_deadline
        };
        if (!state.orders) state.orders = [];
        state.orders.push(order);
      }
    } catch (err) {
      if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
        return res.status(500).json({ error: 'Database unavailable', code: 'DATABASE_ERROR' });
      }
    }
  }

  if (!order) {
    return res.status(404).json({ error: 'Order not found', code: 'NOT_FOUND' });
  }

  const callerId = resolveAuth(req);
  if (callerId) {
    const isOwnerOrStaff = order.buyer_id === callerId || order.seller_id === callerId || isAdminRole(req.user?.role) || isPicRole(req.user?.role);
    if (!isOwnerOrStaff) {
      return res.status(403).json({ error: 'Forbidden: You do not have permission to view this order', code: 'FORBIDDEN' });
    }
  } else if (process.env.NODE_ENV === 'production') {
    return res.status(401).json({ error: 'Authentication required to view order details', code: 'AUTH_REQUIRED' });
  }

  let ticket = state.tickets.find(t => t.id === order.ticket_id);
  if (!ticket) {
    try {
      const { getMarketplaceRepository } = require('../storage');
      const marketplaceRepo = getMarketplaceRepository();
      ticket = await marketplaceRepo.getTicketById(order.ticket_id);
      if (ticket) {
        if (!state.tickets) state.tickets = [];
        if (!state.tickets.some(t => t.id === ticket.id)) state.tickets.push(ticket);
      }
    } catch (_) {}
  }
  ticket = ticket || {};

  let escrow = state.escrows.find(e => e.order_id === order.id);
  if (!escrow) {
    try {
      const { getMoneyRepository } = require('../storage');
      const moneyRepo = getMoneyRepository();
      escrow = await moneyRepo.getEscrowByOrderId(order.id);
      if (escrow) {
        if (!state.escrows) state.escrows = [];
        if (!state.escrows.some(e => e.order_id === escrow.order_id)) state.escrows.push(escrow);
      }
    } catch (_) {}
  }
  escrow = escrow || {};

  const event = state.events.find(e => e.id === order.event_id) || {};
  const venue = state.venues.find(v => v.id === event.venue_id) || {};
  const verification = state.entry_verifications.find(ev => ev.order_id === order.id) || null;

  res.json({
    order: {
      ...order,
      seat_info: ticket.seat_info,
      event_title: event.title,
      event_date: event.date,
      venue_name: venue.name || event.venue,
      escrow_status: escrow.status,
      entry_status: verification ? verification.status : 'PENDING_ENTRY'
    }
  });
});

// =============================================================================
// SELLER FLOW ENDPOINTS
// =============================================================================

/**
 * Seller creates a new listing with evidence files
 * POST /api/mvp/seller/listing
 * POST /api/mvp/listings (canonical alias)
 */
async function handleCreateSellerListing(req, res) {
  try {
    const {
      sellerId: bodySellerId,
      eventId,
      seatInfo,
      faceValue,
      price,
      rawBarcode,
      bookingCode,
      booking_code,
      ticketReference,
      ticket_reference,
      quantity,
      totalQuantity,
      fulfillmentType,
      seatType,
      showDate,
      show_date
    } = req.body || {};

    const rawTicket = (typeof req.body?.ticket === 'object' && req.body.ticket !== null) ? req.body.ticket : {};
    const isDraft = req.body?.isDraft === true || req.body?.isDraft === 'true' || (req.body?.status || '').toUpperCase() === 'DRAFT';
    const effectiveSeatInfo = seatInfo || rawTicket.seatInfo || rawTicket.seat || rawTicket.section || (isDraft ? 'Draft / General' : null);
    const effectiveFaceValue = faceValue || rawTicket.faceValue || rawTicket.originalPrice || rawTicket.price || price;
    const effectivePrice = price || rawTicket.price || rawTicket.originalPrice || faceValue;
    const effectiveBarcode = rawBarcode || rawTicket.rawBarcode || rawTicket.barcode || (isDraft ? `DRAFT-BARCODE-${uuidv4()}` : null);

    // 1. Resolve authenticated user from session (never from req.body.sellerId)
    let authenticatedUserId = resolveAuth(req);
    if (!authenticatedUserId) {
      // Async session lookup fallback for cold starts
      const authHeader = req.header ? (req.header('authorization') || req.header('x-session-token')) : null;
      let sessionToken = null;
      if (authHeader) {
        sessionToken = authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : authHeader.trim();
      } else if (req.headers && req.headers.cookie) {
        const { parseCookies } = require('../middleware/auth');
        const cookies = parseCookies(req.headers.cookie);
        if (cookies.session_token) sessionToken = cookies.session_token.trim();
      }
      if (sessionToken) {
        const session = await SessionStore.findSessionAsync(sessionToken);
        if (session) {
          let user = findUser(session.user_id);
          if (!user) {
            try {
              const { getUserRepository } = require('../storage');
              user = await getUserRepository().getUserById(session.user_id);
              if (user && !state.users.some(u => u.id === user.id)) state.users.push(user);
            } catch (_) {}
          }
          if (user) {
            req.user = user;
            req.role = user.role;
            authenticatedUserId = user.id;
          }
        }
      }
    }

    if (!authenticatedUserId || !req.user) {
      return res.status(401).json({
        error: 'Authentication required to create a seller listing',
        code: 'AUTHENTICATION_REQUIRED'
      });
    }

    if (bodySellerId && bodySellerId !== authenticatedUserId && !isAdminRole(req.user.role)) {
      return res.status(403).json({
        error: 'Cannot create listing for another seller',
        code: 'FORBIDDEN'
      });
    }

    const sellerId = (isAdminRole(req.user.role) && bodySellerId) ? bodySellerId : authenticatedUserId;

    if (!isDraft) {
      if (!eventId || !effectiveSeatInfo || !effectiveFaceValue || !effectivePrice) {
        return res.status(400).json({
          error: 'Missing required listing fields (eventId, seatInfo, faceValue, price)',
          code: 'VALIDATION_ERROR'
        });
      }
    } else {
      if (!eventId) {
        return res.status(400).json({
          error: 'EventId is required to save listing draft',
          code: 'VALIDATION_ERROR'
        });
      }
    }

    const parsedQty = parseInt(quantity !== undefined ? quantity : (rawTicket.quantity !== undefined ? rawTicket.quantity : (totalQuantity !== undefined ? totalQuantity : 1)), 10);
    if (isNaN(parsedQty) || parsedQty < 1 || parsedQty > 4) {
      return res.status(400).json({
        error: 'Ticket quantity must be between 1 and 4 tickets per listing',
        code: 'INVALID_QUANTITY'
      });
    }

    const { normalizeFulfillmentMode, validateListingFulfillmentForEvent } = require('../discovery/EventTransferTierPolicy');
    const rawFulfillmentInput = fulfillmentType ?? req.body?.fulfillment_type;
    const normalizedFulfillment = normalizeFulfillmentMode(rawFulfillmentInput);
    if (!normalizedFulfillment) {
      return res.status(400).json({
        error: "Invalid or missing fulfillmentType. Must be explicitly 'SELLER_MANAGED'/'SELF_TRANSFER' or 'TIKUM_VENUE_PIC'/'REDEMPTION_PIC_ASSIST'.",
        code: 'INVALID_FULFILLMENT_TYPE'
      });
    }

    // Track 1 hard transfer-tier guard (runs identically for /api/mvp/listings and /api/mvp/seller/listing)
    if (!isDraft && eventId) {
      const { canonicalRegistry: registry } = require('../discovery/CanonicalEventRegistry');
      const registryEvents = (registry && typeof registry.getAllEvents === 'function') ? registry.getAllEvents() : [];
      const targetEvent = (registry && typeof registry.getEvent === 'function' ? registry.getEvent(eventId) : null)
        || registryEvents.find(e => e.id === eventId || e.event_id === eventId || e.slug === eventId)
        || (state.events || []).find(e => e.id === eventId || e.event_id === eventId || e.slug === eventId)
        || null;
      if (targetEvent) {
        const tierValidation = validateListingFulfillmentForEvent(targetEvent, normalizedFulfillment);
        if (!tierValidation.allowed) {
          return res.status(tierValidation.status || 422).json({
            error: tierValidation.error,
            code: tierValidation.code,
            transfer_tier: tierValidation.classification.transfer_tier,
            allowed_fulfillment_modes: tierValidation.classification.allowed_fulfillment_modes,
            requires_redemption_pic: tierValidation.classification.requires_redemption_pic
          });
        }
      }
    }

    let sellerUser = findUser(sellerId);
    if (!sellerUser) {
      try {
        const { getUserRepository } = require('../storage');
        sellerUser = await getUserRepository().getUserById(sellerId);
        if (sellerUser && !state.users.some(u => u.id === sellerUser.id)) state.users.push(sellerUser);
      } catch (_) {}
    }
    if (!sellerUser) {
      return res.status(401).json({ error: 'Unknown seller', code: 'AUTHENTICATION_REQUIRED' });
    }

    let evidenceBundleId = null;
    if (req.files && req.files.length > 0) {
      const bundle = await createEvidenceBundle(`temp-${uuidv4()}`, sellerId, req.files);
      evidenceBundleId = bundle.id;
    }

    const result = await ListingService.createListing({
      sellerId,
      eventId,
      seatInfo: effectiveSeatInfo || 'Draft / General',
      faceValue: effectiveFaceValue ? parseInt(effectiveFaceValue, 10) : 0,
      price: effectivePrice ? parseInt(effectivePrice, 10) : 0,
      rawBarcode: effectiveBarcode,
      bookingCode: bookingCode || booking_code || rawTicket.bookingCode || rawTicket.booking_code || null,
      ticketReference: ticketReference || ticket_reference || rawTicket.ticketReference || rawTicket.ticket_reference || null,
      evidenceBundleId,
      quantity: parsedQty,
      fulfillmentType: normalizedFulfillment,
      seatType: seatType || null,
      isDraft,
      status: isDraft ? 'DRAFT' : 'PENDING_VERIFICATION',
      sellerNotes: req.body?.sellerNotes || req.body?.seller_notes || req.body?.notes || rawTicket.notes || null,
      showDate: showDate || show_date || rawTicket.showDate || rawTicket.show_date || null
    });

    res.status(201).json({
      success: true,
      message: isDraft ? 'Draft listing berhasil disimpan.' : 'Listing created and submitted for verification.',
      listing: result.listing,
      ticket: result.ticket
    });
  } catch (err) {
    if (err.code === 'EMAIL_VERIFICATION_REQUIRED' || err.eligibilityCode === 'EMAIL_VERIFICATION_REQUIRED') {
      return res.status(403).json({
        error: err.message || 'Verifikasi email diperlukan sebelum membuat listing tiket.',
        code: 'EMAIL_VERIFICATION_REQUIRED',
        eligibility_code: 'EMAIL_VERIFICATION_REQUIRED'
      });
    }

    if (err.code === 'SELLER_PROFILE_INCOMPLETE' || err.eligibilityCode === 'SELLER_PROFILE_INCOMPLETE') {
      return res.status(403).json({
        error: err.message || 'Profil penjual dan rekening pencairan harus dilengkapi terlebih dahulu.',
        code: 'SELLER_PROFILE_INCOMPLETE',
        eligibility_code: 'SELLER_PROFILE_INCOMPLETE'
      });
    }

    if (err.code === 'SELLER_NOT_ELIGIBLE' && [
      'SELLER_ONBOARDING_REQUIRED',
      'SELLER_KYC_PENDING_REVIEW',
      'SELLER_KYC_NOT_VERIFIED',
      'SELLER_SUSPENDED',
      'EMAIL_VERIFICATION_REQUIRED',
      'SELLER_PROFILE_INCOMPLETE'
    ].includes(err.eligibilityCode)) {
      return res.status(403).json({
        error: err.message,
        code: err.eligibilityCode,
        eligibility_code: err.eligibilityCode,
        legacy_code: 'SELLER_NOT_ELIGIBLE'
      });
    }

    if (err.code === 'INVALID_RELATIONAL_REFERENCE' || err.code === 'PARENT_TICKET_MISSING' || err.code === '23503') {
      console.error('[API:ListingError:FKViolation]', err.originalDetail || err.message);
      return res.status(400).json({
        error: 'Referensi data tiket, event, atau akun tidak valid.',
        code: 'INVALID_RELATIONAL_REFERENCE',
        message: err.bilingual?.id || 'Referensi data tidak valid atau belum terdaftar.'
      });
    }

    if (err.code === 'DUPLICATE_TICKET_DETECTED') {
      return res.status(409).json({
        error: 'Duplicate ticket booking reference detected for this event',
        code: 'DUPLICATE_TICKET_DETECTED'
      });
    }

    if (err.code === 'DUPLICATE_RESOURCE' || err.code === '23505') {
      return res.status(409).json({
        error: 'Data sudah terdaftar sebelumnya.',
        code: 'DUPLICATE_RESOURCE',
        message: err.bilingual?.id || 'Data sudah terdaftar sebelumnya dalam sistem.'
      });
    }

    if (err.code === 'MISSING_REQUIRED_COLUMN' || err.code === '23502') {
      return res.status(400).json({
        error: 'Kolom data wajib belum lengkap.',
        code: 'MISSING_REQUIRED_COLUMN',
        message: err.bilingual?.id || 'Kolom data wajib tidak boleh kosong.'
      });
    }

    const isUnprocessable = [
      'EVENT_NON_TRANSFERABLE_BLOCKED',
      'EVENT_TRANSFER_POLICY_UNKNOWN',
      'REDEMPTION_PIC_REQUIRED',
      'PIC_COVERAGE_REQUIRED'
    ].includes(err.code);
    if (isUnprocessable) {
      return res.status(err.status || 422)
        .json({ error: err.message, code: err.code });
    }
    const isClientError = [
      'DUPLICATE_TICKET_BARCODE',
      'SELLER_NOT_ELIGIBLE',
      'PRICE_BELOW_MINIMUM',
      'PRICE_EXCEEDS_MARKUP_CAP',
      'EVENT_RESALE_DISABLED',
      'INVALID_PRICE',
      'INVALID_FULFILLMENT_TYPE',
      'VALIDATION_ERROR',
      'EVENT_NOT_FOUND',
      'EVENT_ALREADY_PASSED',
      'EVENT_CONCLUDED',
      'INVALID_EVENT_DATE',
      'LISTING_WINDOW_CLOSED',
      'LISTING_WINDOW_NOT_OPEN',
      'SHOW_DATE_REQUIRED',
      'INVALID_SHOW_DATE',
      'INVALID_QUANTITY'
    ].includes(err.code);
    res.status(isClientError ? 400 : 500)
      .json({ error: err.message, code: err.code, eligibility_code: err.eligibilityCode || null });
  }
}

router.post('/seller/listing', uploadEvidence, handleCreateSellerListing);
router.post('/listings', uploadEvidence, handleCreateSellerListing);

// =============================================================================
// PRE-LAUNCH TICKET WAITLIST DEMAND CAPTURE (PUBLIC, RATE-LIMITED)
// =============================================================================
const waitlistRateLimitBuckets = new Map();
const WAITLIST_RATE_WINDOW_MS = 15 * 60 * 1000;
const WAITLIST_RATE_MAX = 25;

function checkWaitlistRateLimit(ipKey) {
  const now = Date.now();
  const key = String(ipKey || 'unknown');
  const existing = waitlistRateLimitBuckets.get(key) || [];
  const recent = existing.filter(ts => now - ts < WAITLIST_RATE_WINDOW_MS);
  if (recent.length >= WAITLIST_RATE_MAX) {
    waitlistRateLimitBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  waitlistRateLimitBuckets.set(key, recent);
  return true;
}

router._resetWaitlistRateLimitForTests = () => waitlistRateLimitBuckets.clear();

/**
 * POST /api/mvp/waitlist
 * Captures pre-launch buyer ticket waitlist requests idempotently per (event_id, contact_whatsapp).
 */
router.post('/waitlist', async (req, res) => {
  try {
    const clientIp = (req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress || 'unknown').toString().split(',')[0].trim();
    if (!checkWaitlistRateLimit(clientIp)) {
      return res.status(429).json({
        ok: false,
        error: 'Too many waitlist requests. Please try again in a few minutes.',
        code: 'RATE_LIMIT_EXCEEDED'
      });
    }

    const body = req.body || {};
    const eventId = String(body.event_id || body.eventId || '').trim();
    const rawWa = body.contact_whatsapp !== undefined ? body.contact_whatsapp : body.whatsapp;
    const seatPreference = body.seat_preference !== undefined ? body.seat_preference : (body.seatPreference || null);
    const rawQty = body.quantity !== undefined ? body.quantity : 1;
    const rawBudget = body.max_budget_idr !== undefined ? body.max_budget_idr : (body.maxBudgetIdr !== undefined ? body.maxBudgetIdr : null);
    const locale = body.locale || 'id';

    if (!eventId) {
      return res.status(400).json({
        ok: false,
        error: 'event_id is required',
        code: 'VALIDATION_ERROR'
      });
    }

    const WaitlistDispatchRepository = require('../storage/WaitlistDispatchRepository');
    const normalizedWa = WaitlistDispatchRepository.normalizeWhatsApp(rawWa);
    if (!normalizedWa) {
      return res.status(400).json({
        ok: false,
        error: 'Valid WhatsApp number is required (E.164 or 62/08 format, 8-16 digits)',
        code: 'INVALID_WHATSAPP'
      });
    }

    const qty = parseInt(rawQty, 10);
    if (Number.isNaN(qty) || qty < 1 || qty > 6) {
      return res.status(400).json({
        ok: false,
        error: 'Quantity must be between 1 and 6 tickets',
        code: 'INVALID_QUANTITY'
      });
    }

    if (rawBudget !== null && rawBudget !== undefined && String(rawBudget).trim() !== '') {
      const parsedBudget = Number(String(rawBudget).replace(/[^\d]/g, ''));
      if (!Number.isFinite(parsedBudget) || parsedBudget < 500000) {
        return res.status(400).json({
          ok: false,
          error: 'Maximum budget must be at least Rp 500.000',
          code: 'BUDGET_BELOW_MINIMUM'
        });
      }
    }

    await ensureMvpEventsHydrated();
    const hygiene = require('../discovery/CatalogHygienePolicy');
    const { canonicalRegistry } = require('../discovery/CanonicalEventRegistry');
    const eventPolicyRegistry = require('../discovery/EventPolicyRegistry');

    let matchedEvent = (state.events || []).find(e => e.id === eventId || e.event_id === eventId || e.slug === eventId) || null;
    if (!matchedEvent && canonicalRegistry && typeof canonicalRegistry.getEventById === 'function') {
      matchedEvent = canonicalRegistry.getEventById(eventId) || null;
    }
    if (!matchedEvent && canonicalRegistry && typeof canonicalRegistry.getAllEvents === 'function') {
      matchedEvent = canonicalRegistry.getAllEvents().find(e => e.id === eventId || e.event_id === eventId || e.slug === eventId) || null;
    }
    if (!matchedEvent && eventPolicyRegistry && typeof eventPolicyRegistry.getAllEvents === 'function') {
      const pe = eventPolicyRegistry.getAllEvents({ publicOnly: true }).find(p => p.id === eventId);
      if (pe) {
        matchedEvent = {
          id: pe.id,
          title: pe.event_name,
          start_date: pe.event_date,
          status: 'ON_SALE',
          lifecycle_status: 'UPCOMING'
        };
      }
    }

    if (!matchedEvent) {
      return res.status(404).json({
        ok: false,
        error: 'Active event not found',
        code: 'EVENT_NOT_FOUND'
      });
    }

    if (!hygiene.isEligibleForActiveResale(matchedEvent)) {
      return res.status(400).json({
        ok: false,
        error: 'Waitlist is only available for active upcoming events',
        code: 'EVENT_NOT_ELIGIBLE'
      });
    }

    const canonicalId = matchedEvent.id || matchedEvent.event_id || eventId;
    const eventTitle = matchedEvent.canonical_name || matchedEvent.title || matchedEvent.name || canonicalId;

    const result = await WaitlistDispatchRepository.upsertWaitlistRequest({
      eventId: canonicalId,
      eventTitle,
      contactWhatsApp: normalizedWa,
      seatPreference,
      quantity: qty,
      maxBudgetIdr: rawBudget,
      locale
    });

    return res.status(result.created ? 201 : 200).json({
      ok: true,
      waitlistId: result.record.id,
      eventId: result.record.event_id,
      status: 'ACTIVE'
    });
  } catch (err) {
    const status = err.status || 500;
    return res.status(status).json({
      ok: false,
      error: err.message || 'Failed to register waitlist request',
      code: err.code || 'WAITLIST_ERROR'
    });
  }
});

/**
 * Update seller listing (draft edits, correcting rejected/needs_correction submissions, resubmission)
 * PUT /api/mvp/seller/listings/:id
 * PATCH /api/mvp/seller/listings/:id
 */
router.all(['/seller/listings/:id', '/seller/listing/:id'], (req, res, next) =>
  ['PUT', 'PATCH'].includes(req.method) ? uploadEvidence(req, res, next) : next(), async (req, res, next) => {
  if (req.method !== 'PUT' && req.method !== 'PATCH') return next();
  try {
    let authenticatedUserId = resolveAuth(req);
    if (!authenticatedUserId && req.user) authenticatedUserId = req.user.id;
    if (!authenticatedUserId) {
      return res.status(401).json({ error: 'Authentication required to update listing', code: 'AUTHENTICATION_REQUIRED' });
    }

    let evidenceBundleId = null;
    if (req.files && req.files.length > 0) {
      const bundle = await createEvidenceBundle(`temp-${uuidv4()}`, authenticatedUserId, req.files);
      evidenceBundleId = bundle.id;
    }

    const updates = {
      ...req.body,
      ...(evidenceBundleId ? { evidenceBundleId } : {})
    };

    const isSubmit = req.body?.action === 'SUBMIT' ||
                     req.body?.isSubmit === true ||
                     req.body?.isSubmit === 'true' ||
                     req.body?.resubmit === true ||
                     req.body?.resubmit === 'true';

    const result = await ListingService.updateListing({
      listingId: req.params.id,
      sellerId: authenticatedUserId,
      updates,
      isSubmit
    });

    return res.json({
      success: true,
      message: isSubmit ? 'Listing berhasil diperbarui dan diajukan ulang untuk verifikasi.' : 'Listing draft berhasil diperbarui.',
      listing: result.listing
    });
  } catch (err) {
    const status = err.status || (err.code === 'FORBIDDEN' ? 403 : (err.code === 'NOT_FOUND' ? 404 : (err.code === 'LISTING_LOCKED_BY_ORDER' ? 409 : 400)));
    return res.status(status).json({ error: err.message, code: err.code || 'UPDATE_LISTING_FAILED' });
  }
});

/**
 * Withdraw seller listing
 * POST /api/mvp/seller/listings/:id/withdraw
 */
router.post('/seller/listings/:id/withdraw', async (req, res) => {
  try {
    let authenticatedUserId = resolveAuth(req);
    if (!authenticatedUserId && req.user) authenticatedUserId = req.user.id;
    if (!authenticatedUserId) {
      return res.status(401).json({ error: 'Authentication required to withdraw listing', code: 'AUTHENTICATION_REQUIRED' });
    }

    const result = await ListingService.withdrawListing(req.params.id, authenticatedUserId, {
      reason: req.body?.reason || 'Withdrawn by seller'
    });

    return res.json({
      success: true,
      message: 'Listing berhasil ditarik.',
      listing: result.listing
    });
  } catch (err) {
    const status = err.status || (err.code === 'FORBIDDEN' ? 403 : (err.code === 'NOT_FOUND' ? 404 : (err.code === 'LISTING_LOCKED_BY_ORDER' ? 409 : 400)));
    return res.status(status).json({ error: err.message, code: err.code || 'WITHDRAW_FAILED' });
  }
});

/**
 * Get listings for a seller (ownership enforced)
 * GET /api/mvp/seller/:id/listings
 */
router.get('/seller/:id/listings', async (req, res) => {
  const callerId = getCallerId(req, req.query.requesterId);
  if (!callerId) {
    return res.status(401).json({ error: 'requester identity required (x-user-id or ?requesterId)', code: 'AUTH_REQUIRED' });
  }
  const caller = findUser(callerId) || (req.user && req.user.id === callerId ? req.user : null);
  if (!caller) {
    return res.status(401).json({ error: 'Unknown requester', code: 'AUTH_REQUIRED' });
  }
  if (caller.id !== req.params.id && !isAdminRole(caller.role)) {
    return res.status(403).json({ error: 'Forbidden: cannot access another seller orders', code: 'FORBIDDEN' });
  }

  try {
    const { getMarketplaceRepository, getMoneyRepository } = require('../storage');
    const marketRepo = getMarketplaceRepository();
    const moneyRepo = getMoneyRepository();
    const [dbListings, dbTickets, dbOrders] = await Promise.all([
      marketRepo.listListingsBySeller(req.params.id),
      marketRepo.listTicketsBySeller(req.params.id),
      moneyRepo.listOrdersBySellerId(req.params.id)
    ]);

    if (dbTickets && dbTickets.length > 0) {
      if (!state.tickets) state.tickets = [];
      for (const dbt of dbTickets) {
        if (!state.tickets.some(t => t.id === dbt.id)) {
          const seatParts = [dbt.section, dbt.row_id ? `Row ${dbt.row_id}` : null, dbt.seat ? `Seat ${dbt.seat}` : null].filter(Boolean);
          state.tickets.push({
            id: dbt.id,
            seller_id: dbt.seller_id,
            event_id: dbt.canonical_event_id || dbt.event_id,
            seat_info: dbt.seat_info || (seatParts.length > 0 ? seatParts.join(' - ') : dbt.ticket_type || 'General Admission'),
            face_value: parseInt(dbt.face_value || 0, 10),
            verification_status: dbt.status || 'VERIFIED',
            created_at: dbt.created_at
          });
        }
      }
    }

    if (dbListings && dbListings.length > 0) {
      if (!state.listings) state.listings = [];
      for (const dbl of dbListings) {
        if (!state.listings.some(l => l.id === dbl.id)) {
          const ticket = (state.tickets || []).find(t => t.id === dbl.ticket_id) || {};
          state.listings.push({
            id: dbl.id,
            ticket_id: dbl.ticket_id,
            seller_id: dbl.seller_id,
            event_id: dbl.canonical_event_id || dbl.event_id,
            seat_info: ticket.seat_info || 'General Admission',
            face_value: ticket.face_value || parseInt(dbl.price || 0, 10),
            price: parseInt(dbl.price || 0, 10),
            status: dbl.status,
            created_at: dbl.created_at
          });
        }
      }
    }

    if (dbOrders && dbOrders.length > 0) {
      if (!state.orders) state.orders = [];
      for (const dbo of dbOrders) {
        if (!state.orders.some(o => o.id === dbo.id)) {
          state.orders.push({
            id: dbo.id,
            buyer_id: dbo.buyer_id,
            seller_id: dbo.seller_id,
            listing_id: dbo.listing_id,
            ticket_id: dbo.ticket_id,
            event_id: dbo.canonical_event_id,
            status: dbo.status,
            total_amount: parseInt(dbo.total_amount || 0, 10),
            buyer_total: parseInt(dbo.buyer_total || 0, 10),
            seller_payout: parseInt(dbo.seller_payout || 0, 10),
            service_fee: parseInt(dbo.service_fee || 0, 10),
            created_at: dbo.created_at
          });
        }
      }
    }
  } catch (err) {
    if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
      return res.status(503).json({ error: 'Database unavailable', code: 'DATABASE_ERROR', dataState: 'UNAVAILABLE' });
    }
  }

  const sellerListings = state.listings.filter(l => l.seller_id === req.params.id).map(l => {
    const order = state.orders.find(o => o.listing_id === l.id);
    const event = state.events.find(e => e.id === l.event_id) || {};
    const ticket = state.tickets.find(t => t.id === l.ticket_id) || {};
    return {
      ...l,
      event_title: event.title || event.name || l.event_id,
      seat_info: l.seat_info || ticket.seat_info || 'General Admission',
      face_value: l.face_value || ticket.face_value || 0,
      verification_status: ticket.verification_status || l.status,
      order_id: order ? order.id : null,
      order_status: order ? order.status : null
    };
  });
  res.json({ listings: sellerListings });
});

/**
 * Seller marks ready for handoff and generates dual-confirmation challenge
 * POST /api/mvp/seller/orders/:orderId/handoff-challenge
 */
router.post('/seller/orders/:orderId/handoff-challenge', async (req, res) => {
  try {
    const sellerId = getCallerId(req, req.body?.sellerId);
    if (!sellerId) return res.status(401).json({ error: 'Seller auth required', code: 'AUTH_REQUIRED' });

    const order = state.orders.find(o => o.id === req.params.orderId);
    if (!order) return res.status(404).json({ error: 'Order not found', code: 'NOT_FOUND' });

    if (order.seller_id !== sellerId && !isAdminRole(req.role)) {
      return res.status(403).json({ error: 'Forbidden: cannot generate challenge for another seller order', code: 'FORBIDDEN' });
    }

    const challenge = await TransactionChallengeService.createChallenge({
      orderId: order.id,
      eventId: order.event_id,
      actionType: 'HANDOFF_READY',
      expectedActorRole: 'seller',
      expectedActorId: sellerId
    });

    res.json({
      success: true,
      message: 'Handoff challenge generated. Show this 6-digit code to TIKUM PIC.',
      challenge_id: challenge.challengeId,
      code: challenge.rawCode, // Displayed strictly in Seller app session
      expires_at: challenge.expiresAt
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

// =============================================================================
// BUYER FLOW ENDPOINTS
// =============================================================================

/**
 * Buyer reserves ticket and creates order (with transparent fee breakdown)
 * POST /api/mvp/buyer/order
 */
router.post('/buyer/order', async (req, res) => {
  try {
    resolveAuth(req);

    const { buyerId, listingId, quoteId, quote_id, policyVersion } = req.body;
    if (!listingId) {
      return res.status(400).json({ error: 'listingId is required', code: 'VALIDATION_ERROR' });
    }

    // When authenticated, the session identity is authoritative
    const effectiveBuyerId = (req.user && !isAdminRole(req.user.role)) ? req.user.id : (buyerId || req.user?.id);

    // Anti-conflict self-purchase guard (evaluated first so sellers cannot attempt self-dealing)
    if (listingId && effectiveBuyerId) {
      let targetListing = (state.listings || []).find(l => l.id === listingId || l.listing_id === listingId);
      if (!targetListing) {
        try {
          const { getMarketplaceRepository } = require('../storage');
          targetListing = await getMarketplaceRepository().getListingById(listingId);
        } catch (_) {}
      }
      if (targetListing && targetListing.seller_id && targetListing.seller_id === effectiveBuyerId) {
        return res.status(403).json({
          error: 'Penjual dilarang membeli listing tiket miliknya sendiri (Self-purchase is strictly forbidden).',
          code: 'SELF_PURCHASE_FORBIDDEN'
        });
      }
    }

    const { isPrelaunchListingMode, PRELAUNCH_ERROR_RESPONSE } = require('../config/marketplaceMode');
    if (isPrelaunchListingMode()) {
      return res.status(403).json(PRELAUNCH_ERROR_RESPONSE);
    }

    const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

    // In production, unauthenticated guest order creation is forbidden to prevent buyer impersonation
    if (isProduction && !req.user) {
      return res.status(401).json({
        error: 'Authentication required to create a ticket order. Please log in.',
        code: 'AUTH_REQUIRED'
      });
    }

    // Demo Listing Guard: Demonstrative / illustrative listings cannot be ordered or purchased
    if (listingId === 'list-pilot-preview' || String(listingId).toLowerCase().startsWith('demo-')) {
      return res.status(400).json({
        error: 'Item demonstrasi tidak dapat dipesan atau dibeli.',
        code: 'DEMO_ITEM_NOT_PURCHASABLE'
      });
    }

    if (!effectiveBuyerId) {
      return res.status(400).json({ error: 'buyerId and listingId are required', code: 'VALIDATION_ERROR' });
    }

    if (req.user && buyerId && buyerId !== req.user.id && !isAdminRole(req.user.role)) {
      return res.status(403).json({ error: 'Cannot create order for another buyer', code: 'FORBIDDEN' });
    }
    if (!findUser(effectiveBuyerId)) {
      return res.status(401).json({ error: 'Unknown buyer', code: 'AUTH_REQUIRED' });
    }

    const effectiveQuoteId = quoteId || quote_id || null;
    const requestedQty = parseInt(req.body.quantity !== undefined ? req.body.quantity : (req.body.orderQuantity !== undefined ? req.body.orderQuantity : 1), 10);
    if (isNaN(requestedQty) || requestedQty < 1 || requestedQty > 4) {
      return res.status(400).json({ error: 'Order quantity must be between 1 and 4 tickets', code: 'INVALID_QUANTITY' });
    }

    const result = await EscrowService.createOrder({
      buyerId: effectiveBuyerId,
      listingId,
      quoteId: effectiveQuoteId,
      policyVersion: policyVersion || null,
      quantity: requestedQty,
      orderQuantity: requestedQty
    });

    res.status(201).json({
      success: true,
      message: 'Order created. Payment required to lock escrow.',
      order: result.order,
      escrow: result.escrow,
      pricing: result.pricing
    });
  } catch (err) {
    const isConflict = err.code === 'INSUFFICIENT_INVENTORY' ||
                       err.code === 'LISTING_NOT_ACTIVE' ||
                       err.code === 'LISTING_ALREADY_RESERVED' ||
                       err.status === 409;
    const statusCode = isConflict ? 409 : (err.status || 400);
    res.status(statusCode).json({ error: err.message, code: err.code || 'ORDER_CREATION_FAILED' });
  }
});

/**
 * Buyer pays order -> payment locked into escrow
 * POST /api/mvp/buyer/pay
 */
router.post('/buyer/pay', async (req, res) => {
  try {
    const { isPrelaunchListingMode, PRELAUNCH_ERROR_RESPONSE } = require('../config/marketplaceMode');
    if (isPrelaunchListingMode()) {
      return res.status(403).json(PRELAUNCH_ERROR_RESPONSE);
    }

    // Production Security Gate: Direct payment mutation without gateway confirmation is forbidden in production
    if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
      return res.status(403).json({
        error: 'Direct client payment confirmation is forbidden in production. Payments must be processed through verified gateway webhooks.',
        code: 'DIRECT_PAYMENT_SIMULATION_FORBIDDEN'
      });
    }

    const { orderId, providerRef, idempotencyKey, amountPaid } = req.body;
    if (!orderId || !idempotencyKey) {
      return res.status(400).json({ error: 'orderId and idempotencyKey are required', code: 'VALIDATION_ERROR' });
    }
    const parsedAmountPaid = Number(amountPaid);
    if (!Number.isInteger(parsedAmountPaid) || parsedAmountPaid <= 0) {
      return res.status(400).json({
        error: 'Valid positive integer amountPaid is required',
        code: 'INVALID_PAYMENT_AMOUNT'
      });
    }

    const result = await EscrowService.recordPayment({
      orderId,
      providerRef,
      idempotencyKey,
      amountPaid: parsedAmountPaid
    });

    // Synchronize canonical_payments record if present
    if (state.canonical_payments) {
      const canonical = state.canonical_payments.find(p => p.order_id === orderId);
      if (canonical) {
        canonical.status = 'PAYMENT_PAID';
        canonical.paid_at = new Date().toISOString();
        canonical.provider_transaction_id = providerRef;
      }
    }

    // Provide assigned Event PIC contact for venue meet-up
    const picAssign = state.event_pics.find(ep => ep.event_id === result.order.event_id && ep.status === 'ACTIVE');
    const venue = state.venues.find(v => v.id === picAssign?.venue_id) || {};

    res.json({
      success: true,
      message: 'Payment received. Funds securely locked in Escrow.',
      order: result.order,
      escrow: result.escrow,
      verification: result.verification || null,
      pic_instructions: {
        pic_contact: picAssign ? picAssign.contact_phone : 'TIKUM Ops Hotline',
        venue: venue.name,
        gate_info: venue.gate_info,
        instructions: 'Temui TIKUM PIC di gate venue sebelum masuk. Tunjukkan nomor pesanan Anda untuk verifikasi fisik.'
      }
    });
  } catch (err) {
    const statusCode = err.code === 'AMOUNT_MISMATCH' || err.code === 'INVALID_PAYMENT_AMOUNT'
      ? 400
      : (err.status || 400);
    res.status(statusCode).json({ error: err.message, code: err.code });
  }
});

/**
 * GET /api/mvp/buyer/:id/orders
 */
router.get('/buyer/:id/orders', async (req, res) => {
  const callerId = getCallerId(req, req.query.requesterId);
  if (!callerId) {
    return res.status(401).json({ error: 'requester identity required (x-user-id or ?requesterId)', code: 'AUTH_REQUIRED' });
  }
  const caller = findUser(callerId);
  if (!caller) {
    return res.status(401).json({ error: 'Unknown requester', code: 'AUTH_REQUIRED' });
  }
  if (caller.id !== req.params.id && !isAdminRole(caller.role)) {
    return res.status(403).json({ error: 'Forbidden: cannot access another buyer orders', code: 'FORBIDDEN' });
  }

  try {
    const { getMoneyRepository } = require('../storage');
    const moneyRepo = getMoneyRepository();
    const dbOrders = await moneyRepo.listOrdersByBuyerId(req.params.id);
    if (dbOrders && dbOrders.length > 0) {
      if (!state.orders) state.orders = [];
      for (const dbo of dbOrders) {
        if (!state.orders.some(o => o.id === dbo.id)) {
          state.orders.push({
            id: dbo.id,
            buyer_id: dbo.buyer_id,
            seller_id: dbo.seller_id,
            listing_id: dbo.listing_id,
            ticket_id: dbo.ticket_id,
            event_id: dbo.canonical_event_id,
            status: dbo.status,
            total_amount: parseInt(dbo.total_amount, 10),
            buyer_total: parseInt(dbo.buyer_total, 10),
            seller_payout: parseInt(dbo.seller_payout, 10),
            service_fee: parseInt(dbo.service_fee, 10),
            created_at: dbo.created_at
          });
        }
      }
    }
  } catch (err) {
    if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
      return res.status(500).json({ error: 'Database unavailable', code: 'DATABASE_ERROR' });
    }
  }

  const buyerOrders = state.orders.filter(o => o.buyer_id === req.params.id).map(order => {
    const event = state.events.find(e => e.id === order.event_id) || {};
    const venue = state.venues.find(v => v.id === event.venue_id) || {};
    const pic = state.event_pics.find(ep => ep.event_id === order.event_id && ep.status === 'ACTIVE');
    const escrow = state.escrows.find(e => e.order_id === order.id);
    const verification = state.entry_verifications.find(ev => ev.order_id === order.id);

    return {
      ...order,
      event_title: event.title,
      event_date: event.date,
      venue_name: venue.name,
      escrow_status: escrow ? escrow.status : null,
      entry_status: verification ? verification.status : 'PENDING_ENTRY',
      pic_contact: pic ? pic.contact_phone : null
    };
  });

  res.json({ orders: buyerOrders });
});

/**
 * Buyer reports invalid ticket / gate issue
 * POST /api/mvp/buyer/dispute
 */
router.post('/buyer/dispute', async (req, res) => {
  try {
    resolveAuth(req);
    const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

    if (isProduction && !req.user) {
      return res.status(401).json({
        error: 'Authentication required to file dispute',
        code: 'AUTH_REQUIRED'
      });
    }

    const { orderId, buyerId, reason } = req.body;
    if (!orderId) {
      return res.status(400).json({ error: 'orderId is required' });
    }

    const effectiveBuyerId = (req.user && !isAdminRole(req.user.role)) ? req.user.id : (buyerId || req.user?.id);
    if (!effectiveBuyerId) {
      return res.status(400).json({ error: 'orderId and buyerId are required' });
    }

    if (req.user && buyerId && buyerId !== req.user.id && !isAdminRole(req.user.role)) {
      return res.status(403).json({ error: 'Cannot file dispute for another buyer', code: 'FORBIDDEN' });
    }

    const result = await DisputeService.openDispute({
      orderId,
      buyerId: effectiveBuyerId,
      reason: reason || 'TICKET_INVALID_AT_GATE'
    });

    res.status(201).json({
      success: true,
      message: 'Dispute opened. Escrow funds locked. Assigned PIC alerted.',
      dispute: result.dispute
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * Buyer generates entry confirmation challenge code to show to PIC at gate (Dual Confirmation Step 1)
 * POST /api/mvp/buyer/orders/:orderId/entry-challenge
 * POST /api/mvp/buyer/entry-challenge
 */
router.post(['/buyer/orders/:orderId/entry-challenge', '/buyer/entry-challenge'], async (req, res) => {
  try {
    const orderId = req.params.orderId || req.body?.orderId;
    const buyerId = getCallerId(req, req.body?.buyerId);
    if (!buyerId) {
      return res.status(401).json({ error: 'Buyer auth required', code: 'AUTH_REQUIRED' });
    }
    if (!orderId) {
      return res.status(400).json({ error: 'orderId is required', code: 'VALIDATION_ERROR' });
    }

    const result = await EventPicService.generateBuyerEntryChallenge({
      buyerId,
      orderId
    });

    res.json({
      success: true,
      message: result.message,
      orderId: result.orderId,
      challengeCode: result.challengeCode,
      code: result.challengeCode,
      expiresAt: result.expiresAt,
      expires_at: result.expiresAt
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * Blocked endpoint: Buyer cannot unilaterally confirm entry
 * POST /api/mvp/buyer/confirm-entry
 */
router.post('/buyer/confirm-entry', (req, res) => {
  return res.status(403).json({
    error: 'Buyer cannot confirm entry. PIC must physically inspect turnstile admission and enter Buyer code (POST /api/mvp/pic/confirm-entry).',
    code: 'BUYER_CANNOT_CONFIRM_ENTRY'
  });
});

/**
 * Authenticated Buyer confirms successful venue entry / ticket receipt
 * POST /api/mvp/buyer/orders/:id/confirm-entry
 * Strictly restricted to the authenticated buyer of the specific order.
 */
router.post('/buyer/orders/:id/confirm-entry', async (req, res) => {
  try {
    const callerId = getCallerId(req, req.body.buyerId, req.body.userId);
    if (!callerId) {
      return res.status(401).json({
        error: 'Authentication required. Valid buyer session token or identity header required.',
        code: 'AUTH_REQUIRED'
      });
    }

    const orderId = req.params.id || req.body.orderId;
    if (!orderId) {
      return res.status(400).json({
        error: 'Order ID is required to confirm entry',
        code: 'ORDER_ID_REQUIRED'
      });
    }

    let order = (state.orders || []).find(o => o.id === orderId);
    if (!order) {
      try {
        const { getMoneyRepository } = require('../storage');
        const moneyRepo = getMoneyRepository();
        order = await moneyRepo.getOrderById(orderId);
      } catch (_) {}
    }
    if (!order) {
      return res.status(404).json({
        error: `Order '${orderId}' not found`,
        code: 'ORDER_NOT_FOUND'
      });
    }

    // Ownership Verification: ONLY the buyer of this specific order can attest
    if (order.buyer_id !== callerId) {
      const user = findUser(callerId);
      const isAdmin = user && ['admin', 'super_admin'].includes((user.role || '').toLowerCase());
      if (!isAdmin) {
        return res.status(403).json({
          error: 'Forbidden: only the authenticated buyer associated with this order can submit buyer confirmation',
          code: 'FORBIDDEN_BUYER_MISMATCH'
        });
      }
    }

    const { TrustPolicyEngine, ATTESTATION_TYPE } = require('../trust/TrustPolicyEngine');
    const attResult = await TrustPolicyEngine.recordAttestation({
      orderId: order.id,
      attestationType: ATTESTATION_TYPE.BUYER_ATTESTATION,
      actorId: callerId,
      actorRole: 'buyer',
      result: 'PASS',
      metadata: {
        notes: req.body.notes || 'Buyer confirmed successful venue entry and ticket validity',
        confirmed_at: new Date().toISOString()
      }
    });

    order.buyer_entry_confirmed = true;
    order.buyer_entry_confirmed_at = new Date().toISOString();

    await recordAuditLog('ORDER', order.id, 'BUYER_ENTRY_CONFIRMED', callerId, {
      buyer_id: callerId,
      attestation_id: attResult?.attestation?.id || null
    });

    return res.json({
      success: true,
      message: 'Kehadiran di venue berhasil dikonfirmasi oleh pembeli.',
      orderId: order.id,
      buyerConfirmed: true,
      attestation: attResult?.attestation || null
    });
  } catch (err) {
    return res.status(mapRouterError(err)).json({
      error: err.message,
      code: err.code || 'CONFIRM_ENTRY_FAILED'
    });
  }
});

// =============================================================================
// EVENT PIC FLOW ENDPOINTS (EVENT-CENTRIC CELL)
// =============================================================================

/**
 * PIC retrieves all events currently assigned to them
 * GET /api/mvp/pic/my-events
 */
router.get('/pic/my-events', (req, res) => {
  try {
    const picUserId = getCallerId(req, req.query.picUserId);
    if (!picUserId) {
      return res.status(401).json({
        error: 'picUserId required (x-user-id, ?picUserId, or session). No anonymous PIC access.',
        code: 'AUTH_REQUIRED'
      });
    }

    const user = findUser(picUserId);
    const roleLower = (user?.role || req.user?.role || '').toLowerCase();
    if (user && !['pic', 'venue_pic', 'admin'].includes(roleLower)) {
      return res.status(403).json({
        error: 'User is not authorized as a venue PIC officer',
        code: 'PIC_UNAUTHORIZED'
      });
    }

    const assignments = (state.event_pics || [])
      .filter(ep => ep.pic_user_id === picUserId && ep.status === 'ACTIVE')
      .map(ep => {
        const event = (state.events || []).find(e => e.id === ep.event_id) || {};
        const venue = (state.venues || []).find(v => v.id === (ep.venue_id || event.venue_id)) || {};
        const eventOrders = (state.orders || []).filter(o => o.event_id === ep.event_id);
        return {
          id: ep.id,
          assignment_id: ep.id,
          event_id: ep.event_id,
          event_title: event.title || event.name || ep.event_id,
          event_date: ep.event_date || event.date || event.start_date,
          venue_id: ep.venue_id || event.venue_id,
          venue_name: venue.name || event.venue_name || 'N/A',
          venue_city: venue.city || event.venue_city || 'Jakarta',
          gate_info: venue.gate_info || 'Main Gate / Entrance Area',
          contact_phone: ep.contact_phone || user?.phone,
          status: ep.status,
          total_orders: eventOrders.length,
          pending_verifications: eventOrders.filter(o => o.status === 'PAID_LOCKED_ESCROW').length
        };
      });

    res.json({
      success: true,
      pic_user_id: picUserId,
      total_events: assignments.length,
      events: assignments
    });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'PIC_EVENTS_FETCH_FAILED' });
  }
});

/**
 * PIC retrieves operational cell dashboard for their assigned event
 * GET /api/mvp/pic/events/:eventId/dashboard
 */
router.get('/pic/events/:eventId/dashboard', (req, res) => {
  try {
    const picUserId = getCallerId(req, req.query.picUserId);
    if (!picUserId) {
      return res.status(401).json({ error: 'picUserId required (x-user-id or ?picUserId). No anonymous PIC access.', code: 'AUTH_REQUIRED' });
    }
    const dashboard = EventPicService.getPicEventDashboard(picUserId, req.params.eventId);
    res.json(dashboard);
  } catch (err) {
    const isAuthErr = err.code === 'PIC_NOT_ACTIVE' || err.code === 'PIC_UNAUTHORIZED';
    res.status(mapRouterError(err, isAuthErr ? 403 : 400)).json({ error: err.message, code: err.code });
  }
});

/**
 * PIC verifies attendee & ticket at venue gate and records status
 * POST /api/mvp/pic/verify-entry
 */
router.post('/pic/verify-entry', requirePicOperationalWindow, async (req, res) => {
  try {
    const { picUserId, orderId, gate, notes, status, reason, nextAction, evidenceBundleId, allowSinglePartyTest } = req.body;
    if (!picUserId || !orderId) {
      return res.status(400).json({ error: 'picUserId and orderId are required', code: 'VALIDATION_ERROR' });
    }

    // Epic 3.5: PIC cannot unilaterally self-confirm entry without buyer-side code
    if (status === 'CONFIRMED' && !allowSinglePartyTest) {
      return res.status(403).json({
        error: 'PIC cannot unilaterally self-confirm entry. Dual confirmation required: PIC must call prepare-entry with photo, and Buyer must enter handshake code.',
        code: 'DUAL_CONFIRMATION_REQUIRED'
      });
    }

    const verification = await EventPicService.recordEntryVerification({
      picUserId,
      orderId,
      gate: gate || 'Pintu Utama',
      notes,
      status: status || 'CONFIRMED',
      reason,
      nextAction,
      evidenceBundleId
    });

    res.json({
      success: true,
      message: `Entry status recorded as ${verification.status}.`,
      verification
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * PIC verifies seller code and confirms handoff (Dual Confirmation)
 * POST /api/mvp/pic/confirm-handoff
 */
router.post('/pic/confirm-handoff', requirePicOperationalWindow, async (req, res) => {
  try {
    const { picUserId, orderId, code } = req.body;
    if (!picUserId || !orderId || !code) {
      return res.status(400).json({ error: 'picUserId, orderId, and code are required', code: 'VALIDATION_ERROR' });
    }

    const result = await EventPicService.confirmHandoffWithCode({
      picUserId,
      orderId,
      handshakeCode: code
    });

    res.json({
      success: true,
      message: 'Handoff dual-confirmed. Order stage advanced to HANDOFF_READY.',
      result
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * PIC verifies buyer at turnstile gate and confirms entry using buyer's code (Dual Confirmation Step 2)
 * Mandatory photo evidence (buyer + ticket at gate)
 * POST /api/mvp/pic/confirm-entry
 */
router.post('/pic/confirm-entry', uploadEvidence, requirePicOperationalWindow, async (req, res) => {
  try {
    const picUserId = getCallerId(req, req.body?.picUserId);
    const { orderId, code, gate, notes } = req.body;
    if (!picUserId || !orderId || !code) {
      return res.status(400).json({ error: 'picUserId, orderId, and code are required', code: 'VALIDATION_ERROR' });
    }

    let evidenceBundleId = req.body.evidenceBundleId || null;
    if (req.files && req.files.length > 0) {
      const order = state.orders.find(item => item.id === orderId);
      if (req.user.id !== picUserId || !isPicRole(req.user.role) || !order ||
          !EventPicService.isPicActiveForEvent(picUserId, order.event_id).active) return res.sendStatus(403);
      const bundle = await createEvidenceBundle(`gate-${orderId}`, picUserId, req.files);
      evidenceBundleId = bundle.id;
    } else if (!evidenceBundleId && !req.body.photoFile) {
      return res.status(400).json({
        error: 'Mandatory photo evidence (buyer + ticket at gate) required for ENTRY',
        code: 'GATE_PHOTO_MANDATORY'
      });
    }

    const result = await EventPicService.confirmEntryWithCode({
      picUserId,
      orderId,
      handshakeCode: code,
      gate: gate || 'Pintu Utama',
      notes,
      evidenceBundleId,
      photoFile: true
    });

    res.json({
      success: true,
      message: 'Dual-confirmation successful. Turnstile admission verified and entry confirmed!',
      result
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * Blocked legacy endpoint: PIC cannot issue entry challenge
 * POST /api/mvp/pic/prepare-entry
 */
router.post('/pic/prepare-entry', (req, res) => {
  return res.status(403).json({
    error: 'PIC cannot generate ENTRY_CONFIRMED challenge. The entry challenge must be generated by the Buyer (POST /api/mvp/buyer/orders/:id/entry-challenge).',
    code: 'PIC_CANNOT_ISSUE_ENTRY_CHALLENGE'
  });
});

/**
 * PIC verifies ticket at meetup point (TICKET_VERIFIED != ENTRY_CONFIRMED)
 * Mandatory photo evidence blocking
 * POST /api/mvp/pic/verify-ticket
 */
router.post('/pic/verify-ticket', uploadEvidence, requirePicOperationalWindow, async (req, res) => {
  try {
    const { picUserId, orderId, notes } = req.body;
    if (!picUserId || !orderId) {
      return res.status(400).json({ error: 'picUserId and orderId are required', code: 'VALIDATION_ERROR' });
    }

    let evidenceBundleId = req.body.evidenceBundleId || null;
    if (req.files && req.files.length > 0) {
      const order = state.orders.find(item => item.id === orderId);
      if (req.user.id !== picUserId || !isPicRole(req.user.role) || !order ||
          !EventPicService.isPicActiveForEvent(picUserId, order.event_id).active) return res.sendStatus(403);
      const bundle = await createEvidenceBundle(`ticket-${orderId}`, picUserId, req.files);
      evidenceBundleId = bundle.id;
    }

    const requirePhoto = req.body.requirePhoto === 'true' || req.body.requirePhoto === true;
    if (requirePhoto && !evidenceBundleId) {
      return res.status(400).json({
        error: 'Mandatory photo evidence required for TICKET_VERIFIED',
        code: 'EVIDENCE_PHOTO_MANDATORY'
      });
    }

    const result = await EventPicService.recordTicketVerification({
      picUserId,
      orderId,
      notes,
      evidenceBundleId,
      photoFile: !!evidenceBundleId,
      requirePhoto
    });

    res.json({
      success: true,
      message: 'Ticket handoff verified by PIC. Escrow remains held until venue admission.',
      result
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * PIC updates operational stage for an order
 * POST /api/mvp/pic/operational-stage
 */
router.post('/pic/operational-stage', async (req, res) => {
  try {
    const { picUserId, orderId, stage, notes, reason, evidenceBundleId } = req.body;
    if (!picUserId || !orderId || !stage) {
      return res.status(400).json({ error: 'picUserId, orderId, and stage are required', code: 'VALIDATION_ERROR' });
    }

    const result = await EventPicService.updateOperationalStage({
      picUserId,
      orderId,
      stage,
      notes,
      reason,
      evidenceBundleId
    });

    res.json({
      success: true,
      message: `Operational stage updated to ${stage}.`,
      result
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * PIC submits dispute field investigation and evidence
 * POST /api/mvp/pic/dispute-evidence
 */
router.post('/pic/dispute-evidence', uploadEvidence, async (req, res) => {
  try {
    const { disputeId, picUserId, notes, gateStatus } = req.body;
    if (!disputeId || !picUserId) {
      return res.status(400).json({ error: 'disputeId and picUserId are required' });
    }

    let evidenceBundleId = null;
    if (req.files && req.files.length > 0) {
      const dispute = state.disputes.find(item => item.id === disputeId);
      const order = dispute && state.orders.find(item => item.id === dispute.order_id);
      if (req.user.id !== picUserId || !isPicRole(req.user.role) || !order ||
          !EventPicService.isPicActiveForEvent(picUserId, order.event_id).active) return res.sendStatus(403);
      const bundle = await createEvidenceBundle(`dispute-${disputeId}`, picUserId, req.files);
      evidenceBundleId = bundle.id;
    }

    const dispute = await DisputeService.submitPicInvestigation({
      disputeId,
      picUserId,
      notes,
      evidenceBundleId,
      gateStatus: gateStatus || 'INVALID'
    });

    res.json({
      success: true,
      message: 'PIC investigation notes and evidence submitted.',
      dispute
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

// =============================================================================
// ADMIN OPERATIONS CONSOLE ENDPOINTS (LEAN ADMIN)
// =============================================================================

/**
 * Consolidated ARGUS Operations Console metrics & work queues
 * GET /api/mvp/admin/operations
 */
router.get('/admin/operations', (req, res) => {
  const callerId = getCallerId(req, req.query.requesterId);
  if (!callerId) {
    return res.status(401).json({ error: 'requester identity required', code: 'AUTH_REQUIRED' });
  }
  const caller = findUser(callerId);
  if (!caller) {
    return res.status(401).json({ error: 'Unknown requester', code: 'AUTH_REQUIRED' });
  }
  if (!isAdminRole(caller.role) && !isPicRole(caller.role)) {
    return res.status(403).json({ error: 'Forbidden: ops console requires admin or pic role', code: 'FORBIDDEN' });
  }
  const today = new Date().toISOString().split('T')[0];

  // Today's events
  const todaysEvents = state.events.map(event => {
    const activePics = state.event_pics.filter(ep => ep.event_id === event.id && ep.status === 'ACTIVE');
    const eventOrders = state.orders.filter(o => o.event_id === event.id);
    return {
      ...event,
      active_pics_count: activePics.length,
      orders_count: eventOrders.length
    };
  });

  // Active PICs
  const activePics = state.event_pics.filter(ep => ep.status === 'ACTIVE').map(ep => {
    const user = state.users.find(u => u.id === ep.pic_user_id) || {};
    const event = state.events.find(e => e.id === ep.event_id) || {};
    return {
      ...ep,
      pic_name: user.name,
      pic_phone: ep.contact_phone,
      event_title: event.title
    };
  });

  // Pending ticket verifications
  const pendingVerifications = state.listings.filter(l => l.status === LISTING_STATUS.PENDING_VERIFICATION).map(l => {
    const event = state.events.find(e => e.id === l.event_id) || {};
    const seller = state.users.find(u => u.id === l.seller_id) || {};
    return {
      ...l,
      event_title: event.title,
      seller_name: seller.name
    };
  });

  // Active orders & Escrow balance
  const activeOrders = state.orders.filter(o => [ORDER_STATUS.PAID_ESCROWED, ORDER_STATUS.PAID_PLATFORM_HELD, ORDER_STATUS.ENTRY_CONFIRMED].includes(o.status));
  const escrowHolding = state.escrows
    .filter(e => [ESCROW_STATUS.ESCROWED, ESCROW_STATUS.RELEASE_PENDING, ESCROW_STATUS.DISPUTED].includes(e.status))
    .reduce((sum, e) => sum + e.amount, 0);

  // Pending settlements
  const pendingSettlements = state.orders.filter(o => o.status === ORDER_STATUS.ENTRY_CONFIRMED).map(o => {
    const seller = state.users.find(u => u.id === o.seller_id) || {};
    const escrow = state.escrows.find(e => e.order_id === o.id) || {};
    return {
      order_id: o.id,
      seller_id: o.seller_id,
      seller_name: seller.name,
      amount: escrow.amount,
      status: 'PENDING_RELEASE'
    };
  });

  // Open disputes
  const openDisputes = state.disputes.filter(d => d.status !== DISPUTE_STATUS.RESOLVED).map(d => {
    const buyer = state.users.find(u => u.id === d.buyer_id) || {};
    const seller = state.users.find(u => u.id === d.seller_id) || {};
    const event = state.events.find(e => e.id === d.event_id) || {};
    return {
      ...d,
      buyer_name: buyer.name,
      seller_name: seller.name,
      event_title: event.title
    };
  });

  res.json({
    metrics: {
      todays_events_count: todaysEvents.length,
      active_pics_count: activePics.length,
      pending_verifications_count: pendingVerifications.length,
      active_orders_count: activeOrders.length,
      escrow_holding_total: escrowHolding,
      pending_settlements_count: pendingSettlements.length,
      open_disputes_count: openDisputes.length,
      email_infrastructure: emailService.getTelemetry()
    },
    queues: {
      todaysEvents,
      activePics,
      pendingVerifications,
      activeOrders,
      pendingSettlements,
      openDisputes
    }
  });
});

/**
 * Admin / Operations Email Infrastructure Status
 * GET /api/mvp/admin/email-status
 */
router.get('/admin/email-status', (req, res) => {
  const callerId = getCallerId(req, req.query.requesterId);
  if (!callerId) {
    return res.status(401).json({ error: 'requester identity required', code: 'AUTH_REQUIRED' });
  }
  const caller = findUser(callerId);
  if (!caller || (!isAdminRole(caller.role) && !isPicRole(caller.role))) {
    return res.status(403).json({ error: 'Forbidden: requires admin or pic role', code: 'FORBIDDEN' });
  }
  res.json({ success: true, email: emailService.getTelemetry() });
});

// In-memory rate limiting map for admin test emails (max 3 per 5 minutes per officer)
const adminTestRateLimits = new Map();
const ALLOWED_TEST_RECIPIENTS = new Set([
  'admin@tikum.app',
  'support@tikum.app',
  'hello@tikum.app',
  'pic@tikum.app'
]);

/**
 * Admin Live Diagnostic Email Test
 * POST /api/mvp/admin/email-test
 * Strictly admin-only, rate-limited, audit-logged, restricted recipient
 */
router.post('/admin/email-test', async (req, res) => {
  try {
    const officerId = getCallerId(req, req.body?.officerId);
    if (!officerId) {
      return res.status(401).json({ error: 'officerId required', code: 'AUTH_REQUIRED' });
    }
    const officer = requireAdmin(officerId);

    // Rate Limiting (max 3 per 5 minutes)
    const now = Date.now();
    const windowMs = 5 * 60 * 1000;
    let timestamps = (adminTestRateLimits.get(officerId) || []).filter(t => now - t < windowMs);
    if (timestamps.length >= 3) {
      return res.status(429).json({
        error: 'Rate limit exceeded: maximum 3 email test dispatches per 5 minutes per admin',
        code: 'RATE_LIMIT_EXCEEDED'
      });
    }
    timestamps.push(now);
    adminTestRateLimits.set(officerId, timestamps);

    // Recipient validation: strictly restricted to verified business addresses or officer email
    const requestedRecipient = req.body?.recipient ? req.body.recipient.trim().toLowerCase() : 'support@tikum.app';
    const officerEmail = (officer.email || '').toLowerCase();
    if (!ALLOWED_TEST_RECIPIENTS.has(requestedRecipient) && requestedRecipient !== officerEmail) {
      return res.status(400).json({
        error: 'Invalid test recipient: recipient must be a verified business routing address or your officer account email',
        code: 'INVALID_RECIPIENT'
      });
    }

    // Audit log test attempt
    await recordAuditLog('ADMIN', officerId, 'EMAIL_TEST_TRIGGERED', officerId, {
      recipient: requestedRecipient,
      timestamp: new Date().toISOString()
    });

    emailService.lastTestTimestamp = new Date().toISOString();

    const dispatchResult = await emailService.sendEmail({
      to: requestedRecipient,
      template: 'ADMIN_TEST',
      replyTo: 'admin@tikum.app',
      idempotencyKey: `admin-test:${officerId}:${now}`,
      data: { adminId: officer.id }
    });

    res.json({
      success: dispatchResult.success,
      message: dispatchResult.success ? 'Diagnostic test email processed successfully' : 'Diagnostic test email not delivered',
      details: dispatchResult,
      telemetry: emailService.getTelemetry()
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * Admin verifies or rejects a listing
 * POST /api/mvp/admin/listings/:id/verify
 */
router.post('/admin/listings/:id/verify', async (req, res) => {
  try {
    const officerId = getCallerId(req, req.body.officerId);
    if (!officerId) {
      return res.status(401).json({ error: 'officerId required', code: 'AUTH_REQUIRED' });
    }
    requireAdmin(officerId);
    const { approved, reason } = req.body;
    const result = await ListingService.verifyListing(req.params.id, officerId, { approved, reason });
    res.json(result);
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * Admin requests a 5-minute step-up authentication token
 * POST /api/mvp/admin/step-up-token
 */
router.post('/admin/step-up-token', (req, res) => {
  const { officerId, password } = req.body;
  const officer = findUser(officerId);
  if (!officer || !isAdminRole(officer.role)) {
    return res.status(401).json({ error: 'Admin credentials required', code: 'ADMIN_UNAUTHORIZED' });
  }
  if (officer.password && officer.password !== password) {
    return res.status(401).json({ error: 'Invalid password', code: 'AUTH_FAILED' });
  }

  const token = `stp-${uuidv4()}`;
  const record = {
    token,
    admin_id: officer.id,
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString() // 5 minutes
  };
  state.step_up_tokens.push(record);

  res.json({
    success: true,
    step_up_token: token,
    expires_at: record.expires_at
  });
});

/**
 * Admin resolves a dispute (Irreversible financial action - requires Step-Up Auth)
 * POST /api/mvp/admin/disputes/:id/resolve
 */
router.post('/admin/disputes/:id/resolve', async (req, res) => {
  try {
    const officerId = getCallerId(req, req.body.officerId);
    if (!officerId) {
      return res.status(401).json({ error: 'officerId required', code: 'AUTH_REQUIRED' });
    }
    
    // Epic 3.5: Step-Up Authentication Required
    const stepUp = verifyAdminStepUp(req, officerId);
    const { outcome, decisionReason, decisionNotes } = req.body;

    const result = await DisputeService.resolveDispute({
      disputeId: req.params.id,
      officerId,
      outcome,
      decisionReason: decisionReason || stepUp.reason,
      decisionNotes: decisionNotes || stepUp.reason
    });

    await recordAuditLog('ADMIN_STEP_UP', req.params.id, 'DISPUTE_STEP_UP_RESOLVED', officerId, {
      outcome,
      reason: stepUp.reason
    });

    res.json({
      success: true,
      message: `Dispute resolved with outcome ${outcome}. [STEP-UP VERIFIED]`,
      result
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * Admin executes settlement payout to seller after verified gate entry
 * Irreversible financial action - requires Step-Up Auth
 * POST /api/mvp/admin/settlements/execute
 * NOTE: SIMULATED / PILOT-ONLY until real payment/escrow provider is integrated.
 */
router.post('/admin/settlements/execute', async (req, res) => {
  try {
    const { isPrelaunchListingMode, PRELAUNCH_ERROR_RESPONSE } = require('../config/marketplaceMode');
    if (isPrelaunchListingMode()) {
      return res.status(403).json(PRELAUNCH_ERROR_RESPONSE);
    }

    const officerId = getCallerId(req, req.body.officerId);
    if (!officerId) {
      return res.status(401).json({ error: 'officerId required', code: 'AUTH_REQUIRED' });
    }

    // Epic 3.5: Step-Up Authentication Required
    const stepUp = verifyAdminStepUp(req, officerId);
    const { orderId, sellerId, idempotencyKey, bankAccount, authorizationId, bankReferenceNumber, proofDocumentUrl } = req.body;

    if (!authorizationId) {
      return res.status(400).json({
        error: 'authorizationId required: Payout execution strictly requires dual financial authorization (Maker-Checker).',
        code: 'AUTHORIZATION_REQUIRED'
      });
    }

    const { FinancialAuthorizationService, AUTHORIZATION_STATUS, AUTHORIZATION_ACTION } = require('../settlement/FinancialAuthorizationService');
    const auth = await FinancialAuthorizationService.getAuthorizationById(authorizationId);
    if (!auth) {
      return res.status(404).json({ error: 'Financial authorization not found', code: 'AUTHORIZATION_NOT_FOUND' });
    }
    if (auth.status !== AUTHORIZATION_STATUS.APPROVED) {
      return res.status(400).json({ error: `Financial authorization is not approved (status: ${auth.status})`, code: 'AUTHORIZATION_NOT_APPROVED' });
    }
    if (auth.order_id !== orderId) {
      return res.status(400).json({ error: 'Financial authorization order mismatch', code: 'AUTHORIZATION_ORDER_MISMATCH' });
    }
    if (auth.action_type !== AUTHORIZATION_ACTION.EXECUTE_PAYOUT) {
      return res.status(400).json({ error: 'Invalid authorization action type', code: 'INVALID_AUTHORIZATION_ACTION' });
    }

    // Release escrow first if not yet released
    const escrow = state.escrows.find(e => e.order_id === orderId);
    if (escrow && escrow.status !== ESCROW_STATUS.RELEASED) {
      await EscrowService.releaseToSeller(orderId, officerId);
    }

    const result = await SettlementService.executeSettlement({
      orderId,
      sellerId,
      officerId,
      idempotencyKey: idempotencyKey || `stl-key-${orderId}`,
      bankAccount: auth.payout_destination || bankAccount,
      bankReferenceNumber,
      proofDocumentUrl,
      authorizedBy: auth.checker_id,
      authorizationId: auth.id
    });

    await FinancialAuthorizationService.consumeAuthorization({
      authorizationId: auth.id,
      settlementId: result.settlement.id
    });

    await recordAuditLog('ADMIN_STEP_UP', orderId, 'SETTLEMENT_STEP_UP_EXECUTED', officerId, {
      reason: stepUp.reason,
      amount: escrow?.amount,
      authorizationId: auth.id
    });

    res.json({
      success: true,
      message: 'Settlement successfully executed under verified dual authorization.',
      settlement: result.settlement,
      settlement_mode: result.settlement.settlement_mode || 'MANUAL_BANK_TRANSFER'
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * Admin manual state override (Irreversible action - requires Step-Up Auth)
 * POST /api/mvp/admin/override-state
 */
router.post('/admin/override-state', async (req, res) => {
  try {
    const { isPrelaunchListingMode, PRELAUNCH_ERROR_RESPONSE } = require('../config/marketplaceMode');
    if (isPrelaunchListingMode()) {
      return res.status(403).json(PRELAUNCH_ERROR_RESPONSE);
    }

    const officerId = getCallerId(req, req.body.officerId);
    if (!officerId) {
      return res.status(401).json({ error: 'officerId required', code: 'AUTH_REQUIRED' });
    }

    const stepUp = verifyAdminStepUp(req, officerId);
    const { orderId, targetState } = req.body;

    const restrictedFinancialStates = ['SETTLED', 'DISBURSED', 'PAID_OUT'];
    if (restrictedFinancialStates.includes(targetState)) {
      return res.status(400).json({
        error: `Manual override to financial state '${targetState}' is forbidden. Financial settlements must use the Maker-Checker authorization pipeline.`,
        code: 'FINANCIAL_OVERRIDE_FORBIDDEN'
      });
    }

    const order = state.orders.find(o => o.id === orderId);
    if (!order) return res.status(404).json({ error: 'Order not found', code: 'NOT_FOUND' });

    const previousState = order.status;
    order.status = targetState;
    order.operational_stage = targetState;

    await recordAuditLog('ADMIN_STEP_UP', orderId, 'MANUAL_STATE_OVERRIDE', officerId, {
      previous_state: previousState,
      new_state: targetState,
      reason: stepUp.reason
    });

    res.json({
      success: true,
      message: `State manually overridden to ${targetState} with step-up verification.`,
      order
    });
  } catch (err) {
    res.status(mapRouterError(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * Admin: List all events with management metadata (Epic 3.6)
 * GET /api/mvp/admin/events
 */
router.get('/admin/events', (req, res) => {
  const callerId = getCallerId(req, req.query?.requesterId, req.query?.officerId);
  if (!callerId) {
    return res.status(401).json({ error: 'Authentication required', code: 'AUTH_REQUIRED' });
  }
  const caller = findUser(callerId);
  if (!caller || !isAdminRole(caller.role)) {
    return res.status(403).json({ error: 'Admin role required', code: 'FORBIDDEN' });
  }

  const events = state.events.map(e => {
    const activeListings = state.listings.filter(l => l.event_id === e.id);
    return {
      ...e,
      active_listings_count: activeListings.filter(l => l.status === 'ACTIVE').length,
      total_listings_count: activeListings.length
    };
  });

  res.json({ success: true, events, total: events.length });
});

/**
 * Admin: Toggle event verification status (Epic 3.6)
 * POST /api/mvp/admin/events/:id/verify
 */
router.post('/admin/events/:id/verify', async (req, res) => {
  try {
    const officerId = getCallerId(req, req.body?.officerId);
    if (!officerId) {
      return res.status(401).json({ error: 'Authentication required', code: 'AUTH_REQUIRED' });
    }
    const officer = findUser(officerId);
    if (!officer || !isAdminRole(officer.role)) {
      return res.status(403).json({ error: 'Admin role required', code: 'FORBIDDEN' });
    }

    const event = state.events.find(e => e.id === req.params.id);
    if (!event) {
      return res.status(404).json({ error: 'Event not found', code: 'NOT_FOUND' });
    }

    const isVerified = req.body.is_verified !== undefined ? Boolean(req.body.is_verified) : true;
    event.is_verified = isVerified;
    event.verification_status = isVerified ? 'VERIFIED' : 'UNVERIFIED';
    if (isVerified) {
      event.verified_at = new Date().toISOString();
      event.evidence_hash = event.evidence_hash || `admin-verified-${officerId}-${Date.now()}`;
      event.source_url = event.source_url || event.official_link || 'https://tikum.app/admin/verified';
    }

    await recordAuditLog('EVENT', event.id, isVerified ? 'EVENT_VERIFIED' : 'EVENT_UNVERIFIED', officerId, {
      event_name: event.name || event.title,
      is_verified: isVerified,
      reason: req.body.reason || null
    });

    res.json({
      success: true,
      message: `Event '${event.name || event.title}' verification updated to ${isVerified}.`,
      event
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Admin: Edit event details (Epic 3.6)
 * PATCH /api/mvp/admin/events/:id
 */
router.patch('/admin/events/:id', async (req, res) => {
  try {
    const officerId = getCallerId(req, req.body?.officerId);
    if (!officerId) {
      return res.status(401).json({ error: 'Authentication required', code: 'AUTH_REQUIRED' });
    }
    const officer = findUser(officerId);
    if (!officer || !isAdminRole(officer.role)) {
      return res.status(403).json({ error: 'Admin role required', code: 'FORBIDDEN' });
    }

    const event = state.events.find(e => e.id === req.params.id);
    if (!event) {
      return res.status(404).json({ error: 'Event not found', code: 'NOT_FOUND' });
    }

    const { name, venue_name, venue_city, start_date, end_date, category, status, official_link, poster_url } = req.body;
    if (name) { event.name = name.trim(); event.title = name.trim(); }
    if (venue_name) { event.venue_name = venue_name.trim(); event.venue = venue_name.trim(); }
    if (venue_city) { event.venue_city = venue_city.trim(); }
    if (start_date) { event.start_date = start_date.trim(); event.date = start_date.trim(); }
    if (end_date !== undefined) { event.end_date = end_date ? end_date.trim() : null; }
    if (category) { event.category = category.toUpperCase().trim(); }
    if (status) { event.status = status.toUpperCase().trim(); }
    if (official_link !== undefined) { event.official_link = official_link; }
    if (poster_url !== undefined) { event.poster_url = poster_url; }

    await recordAuditLog('EVENT', event.id, 'EVENT_UPDATED', officerId, {
      updated_fields: Object.keys(req.body)
    });

    res.json({ success: true, event });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Admin: Cancel event / soft-delete (Epic 3.6)
 * POST /api/mvp/admin/events/:id/cancel
 */
router.post('/admin/events/:id/cancel', async (req, res) => {
  try {
    const officerId = getCallerId(req, req.body?.officerId);
    if (!officerId) {
      return res.status(401).json({ error: 'Authentication required', code: 'AUTH_REQUIRED' });
    }
    const officer = findUser(officerId);
    if (!officer || !isAdminRole(officer.role)) {
      return res.status(403).json({ error: 'Admin role required', code: 'FORBIDDEN' });
    }

    const event = state.events.find(e => e.id === req.params.id);
    if (!event) {
      return res.status(404).json({ error: 'Event not found', code: 'NOT_FOUND' });
    }

    event.status = 'DIBATALKAN';

    await recordAuditLog('EVENT', event.id, 'EVENT_CANCELLED', officerId, {
      reason: req.body.reason || 'Admin cancellation'
    });

    res.json({ success: true, message: `Event '${event.name || event.title}' telah dibatalkan.`, event });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =============================================================================
// EVIDENCE & UU PDP ACCESS ENDPOINTS
// =============================================================================

/**
 * Generate signed short-lived URL for PII evidence
 * POST /api/mvp/evidence/signed-url
 */
async function canReadEvidence(req, bundle, requestedOrderId) {
  if (!bundle || bundle.anonymized || !req.user || String(req.user.status).toUpperCase() !== 'ACTIVE') return false;
  if (req.adminAuthenticated === true && isAdminIdentity(req.user)) return true;
  const { ticket_id: subject, uploader_id: uploader } = bundle;
  const orderMatch = /^(?:gate|ticket)-(.+)$/.exec(subject);
  const disputeMatch = /^dispute-(.+)$/.exec(subject);
  const { getMoneyRepository, getMarketplaceRepository } = require('../storage');
  // Older ticket IDs can also start with `ticket-`. Prefer a real ticket record
  // over interpreting that prefix as the legacy PIC upload convention.
  if (!disputeMatch && !subject.startsWith('temp-') && !subject.startsWith('gate-')) {
    const ticket = await getMarketplaceRepository().getTicketById(subject) || state.tickets.find(t => t.id === subject);
    if (ticket) return !requestedOrderId && String(req.user.role).toLowerCase() === 'seller' &&
      uploader === req.user.id && ticket.current_owner_id === req.user.id;
  }
  const money = getMoneyRepository();
  const orderId = orderMatch?.[1] || (disputeMatch && (await money.getDisputeById(disputeMatch[1]))?.order_id);
  if (!orderId) return !requestedOrderId && !orderMatch && !disputeMatch && /^temp-/.test(subject) &&
    String(req.user.role).toLowerCase() === 'seller' && uploader === req.user.id;
  if (requestedOrderId && requestedOrderId !== orderId) return false;
  const order = await money.getOrderById(orderId);
  if (!order) return false;
  const role = String(req.user.role).toLowerCase();
  if (role === 'buyer') return order.buyer_id === req.user.id;
  if (role === 'seller') return order.seller_id === req.user.id;
  const eventId = order.canonical_event_id || order.event_id;
  if (!isPicRole(role) || !eventId) return false;
  const assignments = await getMarketplaceRepository().listPicAssignments({ eventId, picUserId: req.user.id, status: 'ACTIVE' });
  const now = Date.now();
  return assignments.some(assignment => {
    const day = Date.parse(assignment.event_date);
    return assignment.event_id === eventId && assignment.pic_user_id === req.user.id &&
      assignment.status === 'ACTIVE' && Number.isFinite(day) && Math.abs(now - day) <= 2 * 86400000;
  });
}

router.post('/evidence/signed-url', async (req, res) => {
  try {
    const requesterId = getCallerId(req, req.body?.requesterId);
    if (!requesterId || !req.user) {
      return res.status(401).json({ error: 'Auth required', code: 'AUTH_REQUIRED' });
    }

    const { evidenceId, orderId } = req.body;
    if (typeof evidenceId !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(evidenceId) ||
        (orderId !== undefined && (typeof orderId !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(orderId)))) {
      return res.status(400).json({ error: 'Invalid evidenceId or orderId', code: 'VALIDATION_ERROR' });
    }

    const bundle = await getEvidenceBundle(evidenceId);
    if (!await canReadEvidence(req, bundle, orderId)) {
      return res.status(403).json({ code: 'EVIDENCE_ACCESS_DENIED' });
    }

    const signed = EvidenceStorageService.generateSignedToken({
      evidenceId,
      userId: requesterId,
      role: req.user.role,
      orderId: orderId || '-'
    });

    res.set('Cache-Control', 'no-store').json({
      success: true,
      signedUrl: `/api/mvp/evidence/${evidenceId}/file?token=${signed.token}`,
      expiresAt: signed.expiresAt
    });
  } catch (err) {
    res.status(503).json({ code: 'EVIDENCE_UNAVAILABLE' });
  }
});

/**
 * Serve decrypted PII evidence with access logging (UU PDP compliance)
 * GET /api/mvp/evidence/:id/file
 */
router.get(['/evidence/:id/file', '/evidence/:id/file/:index'], async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    if (!req.user) return res.status(401).json({ code: 'AUTH_REQUIRED' });
    const { token } = req.query;
    let orderId;
    if (token !== undefined) {
      const verified = EvidenceStorageService.verifySignedToken(token);
      if (verified.evidenceId !== req.params.id || verified.userId !== req.user.id || verified.role !== req.user.role) {
        return res.status(403).json({ code: 'EVIDENCE_ACCESS_DENIED' });
      }
      orderId = verified.orderId === '-' ? undefined : verified.orderId;
    }
    const bundle = await getEvidenceBundle(req.params.id);
    if (!await canReadEvidence(req, bundle, orderId)) {
      return res.status(403).json({ code: 'EVIDENCE_ACCESS_DENIED' });
    }

    // Log access to PII evidence under UU PDP
    await EvidenceStorageService.logEvidenceAccess({
      evidenceId: req.params.id,
      orderId: orderId || null,
      accessedBy: req.user.id,
      role: req.user.role,
      accessPurpose: 'INSPECTION_UNDER_UU_PDP',
      ip: req.ip || req.socket?.remoteAddress || '127.0.0.1'
    });

    const files = JSON.parse(bundle.files_json);
    const index = req.params.index || '0';
    if (!/^[0-4]$/.test(index) || !files?.[index]) return res.sendStatus(404);
    const targetFile = files[index];
    const stored = await readStoredFile(targetFile);
    const bytes = targetFile.encrypted ? EvidenceStorageService.decrypt(stored) : stored;
    const type = Object.values(MIME).includes(targetFile.mimetype) ? targetFile.mimetype : 'application/octet-stream';
    return res.set({ 'Content-Type': type, 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff' }).send(bytes);
  } catch (err) {
    const status = err.status === 404 ? 404 : err.code === 'EVIDENCE_ACCESS_DENIED' ? 403 : 503;
    res.status(status).json({ code: status === 403 ? 'EVIDENCE_ACCESS_DENIED' :
      status === 404 ? 'EVIDENCE_FILE_NOT_FOUND' : 'EVIDENCE_UNAVAILABLE' });
  }
});

// =============================================================================
// PRICING, TAX, QUOTE & ECONOMICS ENGINE ENDPOINTS
// =============================================================================
const { MarketplacePricingEngine } = require('../pricing/MarketplacePricingEngine');
const { TaxEngine } = require('../pricing/TaxEngine');
const { TransactionQuoteService } = require('../pricing/TransactionQuoteService');
const { EconomicsEngine } = require('../pricing/EconomicsEngine');

/**
 * Calculate transparent quote preview for buyer and seller
 * POST /api/mvp/pricing/calculate
 */
router.post('/pricing/calculate', async (req, res) => {
  try {
    resolveAuth(req);
    const { PRICING_CONFIG } = require('../config/pricingConfig');
    const {
      ticketPrice,
      quantity = 1,
      listingId = null,
      buyerId = null,
      sellerId = null,
      paymentProcessingFee = 0,
      policyVersion = null,
      fulfillmentType = null,
      fulfillment_type = null,
      taxPolicyVersion = null,
      lockQuote = false,
      transactionDate = null
    } = req.body;

    if (!ticketPrice || parseInt(ticketPrice, 10) <= 0) {
      return res.status(400).json({ error: 'Valid positive ticketPrice is required', code: 'INVALID_TICKET_PRICE' });
    }

    const price = parseInt(ticketPrice, 10);
    const qty = parseInt(quantity || 1, 10);
    const pgFee = parseInt(paymentProcessingFee || 0, 10);
    const effectivePolicyVersion = policyVersion || PRICING_CONFIG.ACTIVE_FEE_POLICY_VERSION || 'TIKUM_FEE_POLICY_V1';
    const effectiveTaxPolicy = taxPolicyVersion || TaxEngine.getDefaultTaxPolicyVersion();
    const effectiveTxDate = transactionDate || req.body.transactionDate || null;
    const effectiveBuyerId = (req.user && !isAdminRole(req.user.role)) ? req.user.id : (buyerId || req.user?.id || null);

    if (lockQuote) {
      const quote = await TransactionQuoteService.generateQuote({
        listingId,
        ticketPrice: price,
        quantity: qty,
        buyerId: effectiveBuyerId,
        sellerId,
        paymentProcessingFee: pgFee,
        pricingPolicyVersion: effectivePolicyVersion,
        taxPolicyVersion: effectiveTaxPolicy,
        transactionDate: effectiveTxDate
      });
      return res.json({
        success: true,
        quote_id: quote.id,
        quoteId: quote.id,
        pricing: quote
      });
    }

    // Resolve seller tax profile and fulfillment tier if listingId is provided
    let effectiveSellerId = sellerId;
    let resolvedListing = listingId ? state.listings.find(l => l.id === listingId) : null;
    if (!resolvedListing && listingId) {
      try {
        const { getMarketplaceRepository } = require('../storage');
        resolvedListing = await getMarketplaceRepository().getListingById(listingId);
      } catch (_) {}
    }
    if (!effectiveSellerId && resolvedListing) {
      effectiveSellerId = resolvedListing.seller_id;
    }
    const effectiveFulfillment = fulfillmentType || fulfillment_type || resolvedListing?.fulfillment_type || 'SELLER_MANAGED';

    const sellerProfile = state.seller_profiles?.find(sp => sp.user_id === effectiveSellerId) || {};
    const sellerTaxProfile = {
      seller_type: sellerProfile.seller_type || 'INDIVIDUAL',
      spt_declaration_submitted: sellerProfile.spt_declaration_submitted === true,
      annual_turnover: sellerProfile.annual_turnover || 0,
      tax_exempt: sellerProfile.tax_exempt === true,
      exemption_reason: sellerProfile.exemption_reason || null
    };

    const fees = MarketplacePricingEngine.calculateFees({
      ticketPrice: price,
      quantity: qty,
      policyVersion: effectivePolicyVersion,
      fulfillmentType: effectiveFulfillment
    });

    const grossTicketValue = fees.gross_ticket_value || (price * qty);

    const taxes = TaxEngine.calculateTax({
      ticketPrice: grossTicketValue,
      buyerPlatformFee: fees.buyer_fee,
      sellerTaxProfile,
      taxPolicyVersion: effectiveTaxPolicy,
      transactionDate: effectiveTxDate
    });

    const buyerSubtotal = grossTicketValue + fees.buyer_fee;
    const buyerTotal = buyerSubtotal + pgFee + taxes.total_buyer_tax;
    const sellerNetPayout = grossTicketValue - fees.seller_fee - taxes.total_seller_tax_withholding;

    res.json({
      success: true,
      ticket_price: price,
      quantity: qty,
      gross_ticket_value: grossTicketValue,
      currency: fees.currency,
      fee_policy_version: fees.policy_version,
      buyer_fee: fees.buyer_fee,
      seller_fee: fees.seller_fee,
      total_platform_fee: fees.total_platform_fee,
      total_tikum_fee: fees.total_platform_fee,
      payment_processing_fee: pgFee,
      buyer_subtotal: buyerSubtotal,
      buyer_tax: taxes.total_buyer_tax,
      seller_tax_withholding: taxes.total_seller_tax_withholding,
      total_tax: taxes.total_tax_collected,
      buyer_total: buyerTotal,
      seller_net_payout: sellerNetPayout,
      seller_payout: sellerNetPayout,
      pricing_breakdown: fees,
      tax_breakdown: taxes
    });
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code || 'PRICING_CALCULATION_ERROR' });
  }
});

/**
 * Create an authoritative locked transaction quote
 * POST /api/mvp/pricing/quote
 */
router.post('/pricing/quote', async (req, res) => {
  try {
    resolveAuth(req);
    const { PRICING_CONFIG } = require('../config/pricingConfig');
    const {
      listingId,
      ticketPrice = null,
      quantity = 1,
      buyerId = null,
      sellerId = null,
      offerId = null,
      paymentProcessingFee = 0,
      policyVersion = null,
      taxPolicyVersion = null,
      transactionDate = null
    } = req.body || {};

    const effectiveBuyerId = (req.user && !isAdminRole(req.user.role)) ? req.user.id : (buyerId || req.user?.id || null);
    if (!listingId) {
      return res.status(400).json({ error: 'listingId is required', code: 'VALIDATION_ERROR' });
    }
    if (!effectiveBuyerId) {
      return res.status(401).json({ error: 'Authentication or buyerId required to lock quote', code: 'AUTH_REQUIRED' });
    }

    const quote = await TransactionQuoteService.generateQuote({
      listingId,
      ticketPrice: ticketPrice ? parseInt(ticketPrice, 10) : null,
      quantity: parseInt(quantity || 1, 10),
      buyerId: effectiveBuyerId,
      sellerId,
      offerId,
      paymentProcessingFee: parseInt(paymentProcessingFee || 0, 10),
      pricingPolicyVersion: policyVersion || PRICING_CONFIG.ACTIVE_FEE_POLICY_VERSION || 'TIKUM_FEE_POLICY_V1',
      taxPolicyVersion: taxPolicyVersion || TaxEngine.getDefaultTaxPolicyVersion(),
      transactionDate: transactionDate || null
    });

    return res.status(201).json({
      success: true,
      quote_id: quote.id,
      quoteId: quote.id,
      quote,
      pricing: quote
    });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message, code: err.code || 'QUOTE_CREATION_FAILED' });
  }
});

/**
 * Retrieve quote by ID and inspect lock status
 * GET /api/mvp/pricing/quote/:id
 */
router.get('/pricing/quote/:id', async (req, res) => {
  try {
    const quote = await TransactionQuoteService.getQuoteById(req.params.id);
    if (!quote) {
      return res.status(404).json({ error: 'Quote not found', code: 'QUOTE_NOT_FOUND' });
    }
    res.json({ success: true, quote });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message, code: err.code || 'QUOTE_LOOKUP_FAILED' });
  }
});

/**
 * List all registered pricing policies (Admin only)
 * GET /api/mvp/admin/pricing/policies
 */
router.get('/admin/pricing/policies', (req, res) => {
  const callerId = getCallerId(req, req.query.requesterId);
  if (!callerId) return res.status(401).json({ error: 'requester identity required', code: 'AUTH_REQUIRED' });
  const caller = findUser(callerId);
  if (!caller || !isAdminRole(caller.role)) return res.status(403).json({ error: 'Forbidden: admin role required', code: 'FORBIDDEN' });

  const policies = MarketplacePricingEngine.listPolicies();
  res.json({ success: true, policies });
});

/**
 * Register or update pricing policy (Admin only)
 * POST /api/mvp/admin/pricing/policies
 */
router.post('/admin/pricing/policies', async (req, res) => {
  const callerId = getCallerId(req, req.body?.officerId);
  if (!callerId) return res.status(401).json({ error: 'requester identity required', code: 'AUTH_REQUIRED' });
  const caller = findUser(callerId);
  if (!caller || !isAdminRole(caller.role)) return res.status(403).json({ error: 'Forbidden: admin role required', code: 'FORBIDDEN' });

  try {
    const policy = await MarketplacePricingEngine.registerPolicy(req.body, callerId);
    res.status(201).json({ success: true, policy });
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code || 'POLICY_REGISTRATION_FAILED' });
  }
});

/**
 * List all registered tax policies (Admin only)
 * GET /api/mvp/admin/tax/policies
 */
router.get('/admin/tax/policies', (req, res) => {
  const callerId = getCallerId(req, req.query.requesterId);
  if (!callerId) return res.status(401).json({ error: 'requester identity required', code: 'AUTH_REQUIRED' });
  const caller = findUser(callerId);
  if (!caller || !isAdminRole(caller.role)) return res.status(403).json({ error: 'Forbidden: admin role required', code: 'FORBIDDEN' });

  const policies = TaxEngine.listPolicies();
  res.json({ success: true, policies });
});

/**
 * Register or update tax policy (Admin only)
 * POST /api/mvp/admin/tax/policies
 */
router.post('/admin/tax/policies', async (req, res) => {
  const callerId = getCallerId(req, req.body?.officerId);
  if (!callerId) return res.status(401).json({ error: 'requester identity required', code: 'AUTH_REQUIRED' });
  const caller = findUser(callerId);
  if (!caller || !isAdminRole(caller.role)) return res.status(403).json({ error: 'Forbidden: admin role required', code: 'FORBIDDEN' });

  try {
    const policy = await TaxEngine.registerPolicy(req.body, callerId);
    res.status(201).json({ success: true, policy });
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code || 'TAX_POLICY_REGISTRATION_FAILED' });
  }
});

/**
 * Live unit economics and contribution margin report (Admin only)
 * GET /api/mvp/admin/economics/contribution-margin
 */
router.get('/admin/economics/contribution-margin', (req, res) => {
  const callerId = getCallerId(req, req.query.requesterId);
  if (!callerId) return res.status(401).json({ error: 'requester identity required', code: 'AUTH_REQUIRED' });
  const caller = findUser(callerId);
  if (!caller || !isAdminRole(caller.role)) return res.status(403).json({ error: 'Forbidden: admin role required', code: 'FORBIDDEN' });

  const summary = EconomicsEngine.calculateContributionMargin({
    startDate: req.query.startDate,
    endDate: req.query.endDate
  });

  res.json({ success: true, economics: summary });
});

module.exports = router;


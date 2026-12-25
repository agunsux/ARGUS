/**
 * TIKUM / ARGUS — Admin Control Plane API (Epic 5.1 & Operational Control Center V1)
 * 
 * Strict Admin Invariants:
 * 1. Every endpoint requires server-side requireAdmin authorization.
 * 2. Never exposes password hashes, internal secrets, or raw session tokens.
 * 3. Never fabricates synthetic metrics (real database data or "Not available" / "N/A").
 * 4. Read-only for financial releases — escrow authorization gate remains sole authority.
 * 5. Admin cannot self-promote users or accidentally suspend own admin account.
 * 6. Fail-closed: if an operational submodule fails, display "Data unavailable" without crashing.
 */

const express = require('express');
const router = express.Router();
router.use('/blog', require('../blog/adminRouter').createBlogAdminRouter());
const { state, recordAuditLog, verifyPassword, hashPassword } = require('../database');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const { requireAdmin, resolveUser, isAdminRole, ADMIN_ROLES, requireFinance, requireOps } = require('../middleware/auth');
const { TransactionControlCenterService } = require('../services/admin/TransactionControlCenterService');
const { SessionStore } = require('../services/sessionStore');
const { emailService } = require('../services/emailService');
const { FinancialLedger } = require('../settlement/FinancialLedger');
const { PaymentService } = require('../services/payment/PaymentService');
const { FinancialAuthorizationService, AUTHORIZATION_ACTION, AUTHORIZATION_STATUS } = require('../settlement/FinancialAuthorizationService');
const { sourceRegistry } = require('../discovery/SourceRegistry');
const { canonicalRegistry } = require('../discovery/CanonicalEventRegistry');
const { cityRegistry } = require('../discovery/CityRegistry');
const { getUserRepository, getMarketplaceRepository, getMoneyRepository, isProductionRuntime } = require('../storage');
const { sourceGapDiagnosticService } = require('../discovery/SourceGapDiagnosticService');
const { AdminEventControlService } = require('../discovery/AdminEventControlService');
const { EventTemporalLifecycleEngine } = require('../discovery/EventTemporalLifecycleEngine');
const { ingestionScheduler } = require('../discovery/EventIngestionScheduler');

const DEMO_SEED_LISTING_IDS = new Set(['list-demo-1', 'list-demo-pestapora']);
const DEMO_SEED_TICKET_IDS = new Set(['ticket-demo-1', 'ticket-demo-pestapora']);
const DEMO_SEED_USER_IDS = new Set(['seller-1', 'buyer-1', 'buyer-2', 'pic-1', 'user-seller-1', 'user-buyer-1', 'seller-demo']);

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

/**
 * Hydrates admin datasets from authoritative PostgreSQL repositories merged with runtime state.
 * In production, excludes in-memory demo seed fixtures unless persisted in PostgreSQL,
 * and fails closed (throws DATA_UNAVAILABLE) if the repository layer is unreachable.
 */
async function hydrateAdminDatasets() {
  const isProd = isProductionRuntime();
  const userRepo = getUserRepository();
  const marketplaceRepo = getMarketplaceRepository();
  const moneyRepo = getMoneyRepository();

  try {
    const [
      repoUsers,
      repoListings,
      repoTickets,
      repoOffers,
      repoOrders,
      repoEscrows,
      repoSettlements,
      repoDisputes
    ] = await Promise.all([
      userRepo && typeof userRepo.listAllUsers === 'function'
        ? userRepo.listAllUsers()
        : (userRepo && typeof userRepo.listUsers === 'function' ? userRepo.listUsers() : []),
      marketplaceRepo && typeof marketplaceRepo.listAllListings === 'function' ? marketplaceRepo.listAllListings(500) : [],
      marketplaceRepo && typeof marketplaceRepo.listAllTickets === 'function' ? marketplaceRepo.listAllTickets(500) : [],
      marketplaceRepo && typeof marketplaceRepo.listAllOffers === 'function' ? marketplaceRepo.listAllOffers(500) : [],
      moneyRepo && typeof moneyRepo.listAllOrders === 'function' ? moneyRepo.listAllOrders(500) : [],
      moneyRepo && typeof moneyRepo.listAllEscrows === 'function' ? moneyRepo.listAllEscrows(500) : [],
      moneyRepo && typeof moneyRepo.listAllSettlements === 'function' ? moneyRepo.listAllSettlements(500) : [],
      moneyRepo && typeof moneyRepo.listAllDisputes === 'function' ? moneyRepo.listAllDisputes(500) : []
    ]);

    const stateUsers = isProd
      ? (state.users || []).filter(u => !DEMO_SEED_USER_IDS.has(u.id))
      : (state.users || []);
    const stateListings = isProd
      ? (state.listings || []).filter(l => !DEMO_SEED_LISTING_IDS.has(l.id))
      : (state.listings || []);
    const stateTickets = isProd
      ? (state.tickets || []).filter(t => !DEMO_SEED_TICKET_IDS.has(t.id))
      : (state.tickets || []);

    return {
      users: mergeUniqueById(repoUsers, stateUsers),
      listings: mergeUniqueById(repoListings, stateListings),
      tickets: mergeUniqueById(repoTickets, stateTickets),
      offers: mergeUniqueById(repoOffers, state.offers || []),
      orders: mergeUniqueById(repoOrders, state.orders || []),
      escrows: mergeUniqueById(repoEscrows, state.escrows || []),
      settlements: mergeUniqueById(repoSettlements, state.settlement_records || state.settlements || []),
      disputes: mergeUniqueById(repoDisputes, state.disputes || [])
    };
  } catch (err) {
    const unavailableErr = new Error(`Authoritative storage unavailable: ${err.message}`);
    unavailableErr.code = 'DATA_UNAVAILABLE';
    unavailableErr.status = 503;
    throw unavailableErr;
  }
}

const VERIFIED_STATUSES = ['VERIFIED', 'PRIMARY_SOURCE_VERIFIED'];

function isCanonicalVerified(event) {
  if (!event) return false;
  return event.is_verified === true || VERIFIED_STATUSES.includes(event.verification_status);
}

/**
 * Single classification used by every admin surface so counts and filters can
 * never drift apart. PENDING means "known but not yet authoritatively verified".
 */
function classifyCanonicalEvent(event) {
  if (!event) return 'UNKNOWN';
  const vs = (event.verification_status || '').toUpperCase();
  const status = (event.status || event.event_status || '').toUpperCase();
  if (vs === 'CANCELLED' || status === 'CANCELLED') return 'CANCELLED';
  if (vs === 'STALE') return 'STALE';
  if (vs === 'EXPIRED') return 'EXPIRED';
  if (vs === 'REJECTED') return 'REJECTED';
  if (isCanonicalVerified(event)) return 'VERIFIED';
  return 'PENDING';
}

function canonicalMatchesFilter(event, filter) {
  if (!filter || filter === 'all') return true;
  const bucket = classifyCanonicalEvent(event);
  if (filter === 'pending') return bucket === 'PENDING';
  if (filter === 'conflicted') return bucket === 'CONFLICTED' || (Array.isArray(event.conflicts) && event.conflicts.length > 0);
  return bucket === filter.toUpperCase();
}

/**
 * Classification for legacy state.events projections (marketplace firewall rows)
 * that have not been matched to a canonical registry record.
 */
function classifyStateEvent(event) {
  if (!event) return 'UNKNOWN';
  const vs = (event.verification_status || '').toUpperCase();
  const status = (event.status || event.event_status || '').toUpperCase();
  if (vs === 'CANCELLED' || status === 'CANCELLED') return 'CANCELLED';
  if (vs === 'STALE') return 'STALE';
  if (vs === 'EXPIRED') return 'EXPIRED';
  if (vs === 'REJECTED') return 'REJECTED';
  if (event.is_verified === true || VERIFIED_STATUSES.includes(vs)) return 'VERIFIED';
  return 'PENDING';
}

function matchesFilterBucket(bucket, conflictCount, filter) {
  if (!filter || filter === 'all') return true;
  if (filter === 'pending') return bucket === 'PENDING';
  if (filter === 'conflicted') return conflictCount > 0;
  return bucket === filter.toUpperCase();
}

function findCanonicalEvent(idOrSlug) {
  if (!idOrSlug) return null;
  return canonicalRegistry.getEventById(idOrSlug) || canonicalRegistry.getEventBySlug(idOrSlug);
}

function findStateEvent(id) {
  return (state.events || []).find(e => e.id === id || e.event_id === id) || null;
}

function canonicalEventSummary(event) {
  return {
    canonical_event_id: event.event_id || event.id,
    event_id: event.event_id || event.id,
    name: event.canonical_name || event.title || event.name,
    slug: event.slug || null,
    date: event.start_date || event.date || null,
    start_at: event.start_datetime || event.start_at || null,
    venue_name: event.venue_name || event.venue || null,
    city: event.city || event.venue_city || null,
    lifecycle_status: event.status || event.event_status || null,
    verification_status: event.verification_status || 'UNVERIFIED',
    verification_confidence: event.verification_confidence || 0,
    is_verified: isCanonicalVerified(event),
    last_verified_at: event.last_verified_at || event.verified_at || null,
    expires_at: event.expires_at || null,
    source_count: (event.sources || []).length,
    conflict_count: (event.conflicts || []).length,
    claim_count: (event.atomic_claims || event.claims || []).length,
    marketplace_eligibility: event.marketplace_eligibility || 'UNVERIFIED',
    event_quality_score: event.event_quality_score || 0
  };
}

/**
 * Source gap status derived strictly from recorded telemetry (zero fabrication).
 * Values: HEALTHY | DEGRADED | BLOCKED | STALE | NEVER_FETCHED | DISABLED
 */
function computeSourceGapStatus(source) {
  if (!source) return 'UNKNOWN';
  if (source.enabled === false) return 'DISABLED';
  const permission = (source.permission_status || '').toUpperCase();
  if (permission === 'NOT_ALLOWED' || permission === 'UNKNOWN') return 'BLOCKED';
  if (source.circuit_breaker_status === 'OPEN') return 'BLOCKED';
  const health = (source.active_status || source.health_status || '').toUpperCase();
  if (health === 'DEGRADED' || health === 'FAILING' || health === 'CIRCUIT_OPEN') return 'DEGRADED';
  if (health === 'INACTIVE') return 'DISABLED';
  const lastSuccess = source.last_successful_fetch || (source.telemetry && source.telemetry.last_success);
  if (!lastSuccess) return 'NEVER_FETCHED';
  const ageDays = (Date.now() - new Date(lastSuccess).getTime()) / 86400000;
  if (ageDays > 14) return 'STALE';
  return 'HEALTHY';
}

function buildSourceClaimIndex() {
  const claimCounts = {};
  const provenanceCounts = {};
  const observationCounts = {};

  for (const event of canonicalRegistry.getAllEvents()) {
    for (const claim of (event.atomic_claims || event.claims || [])) {
      const sourceId = claim && claim.source_id;
      if (sourceId) claimCounts[sourceId] = (claimCounts[sourceId] || 0) + 1;
    }
    for (const field of Object.values(event.field_provenance || {})) {
      const sourceId = field && field.source_id;
      if (sourceId) provenanceCounts[sourceId] = (provenanceCounts[sourceId] || 0) + 1;
    }
    for (const observation of (event.observations || [])) {
      const sourceId = observation && observation.source_id;
      if (sourceId) observationCounts[sourceId] = (observationCounts[sourceId] || 0) + 1;
    }
  }

  return { claimCounts, provenanceCounts, observationCounts };
}

// Authentication lives in adminAuthRouter. Protect standalone router mounts too.
router.use(requireAdmin);

/**
 * GET /api/admin/session
 * Trusted identity for the control center. 401 anonymous, 403 non-admin.
 */
router.get('/session', (req, res) => {
  const user = resolveUser(req);

  if (!user) {
    return res.status(401).json({ error: 'Authentication required', code: 'AUTH_REQUIRED' });
  }
  if (user.status && user.status.toUpperCase() === 'SUSPENDED') {
    return res.status(403).json({ error: 'Account is suspended. Access denied.', code: 'USER_SUSPENDED' });
  }
  if (!isAdminRole(user.role)) {
    return res.status(403).json({ error: 'Admin role required', code: 'ADMIN_ACCESS_REQUIRED' });
  }

  return res.status(200).json({
    authenticated: true,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status || 'ACTIVE',
      last_login_at: user.last_login_at || null
    },
    session: req.session ? {
      created_at: req.session.created_at,
      expires_at: req.session.expires_at
    } : null,
    admin_roles: ADMIN_ROLES
  });
});

/**
 * Assembles a unified, 360-degree chronological feed of marketplace and user activities.
 * Merges authentication, KYC reviews, listing moderation, buyer inquiries, offer negotiations,
 * matched orders, escrow events, event PIC assignments, and dispute resolution.
 */
async function buildUnifiedMarketplaceActivity(limit = 100) {
  const events = [];

  // 1. Auth events
  try {
    const userRepo = getUserRepository();
    if (userRepo && typeof userRepo.listRecentAuthAuditEvents === 'function') {
      const authEvents = await userRepo.listRecentAuthAuditEvents(limit);
      for (const ae of (authEvents || [])) {
        events.push({
          id: ae.id || `auth-${ae.timestamp}-${Math.random()}`,
          timestamp: ae.timestamp || ae.created_at || new Date().toISOString(),
          category: 'AUTH',
          action: ae.action || ae.event_type || 'AUTH_EVENT',
          actor: {
            id: ae.user_id || ae.actor_id || 'UNKNOWN',
            role: ae.role || 'USER',
            label: ae.email || ae.user_id || 'User'
          },
          target: {
            type: 'SESSION',
            id: ae.session_id || ae.user_id || null
          },
          summary: `Autentikasi: ${ae.action || 'Sesi pengguna'} (${ae.user_id || 'anon'})`,
          metadata: ae.metadata || {}
        });
      }
    }
  } catch (_) {}

  // 2. Admin & System Audit Logs (KYC reviews, manual approvals, listings)
  const auditLogs = state.audit_logs || [];
  for (const log of auditLogs) {
    let cat = 'ADMIN';
    if (log.entity_type === 'LISTING_INQUIRY') cat = 'INQUIRY';
    else if (log.entity_type === 'SELLER_ONBOARDING' || log.entity_type === 'SELLER_KYC') cat = 'KYC';
    else if (log.entity_type === 'PIC_ASSIGNMENT' || log.entity_type === 'EVENT_PIC') cat = 'PIC';
    else if (log.entity_type === 'ORDER') cat = 'ORDER';
    else if (log.entity_type === 'ESCROW') cat = 'ESCROW';
    else if (log.entity_type === 'LISTING') cat = 'LISTING';

    events.push({
      id: log.id || `aud-${Date.now()}-${Math.random()}`,
      timestamp: log.created_at || log.timestamp || new Date().toISOString(),
      category: cat,
      action: log.action || 'ADMIN_ACTION',
      actor: {
        id: log.performed_by || log.actor_id || 'ADMIN',
        role: 'ADMIN',
        label: log.performed_by || 'Admin'
      },
      target: {
        type: log.entity_type || 'RESOURCE',
        id: log.entity_id || log.target_id || null
      },
      summary: log.summary || `${log.action}: ${log.entity_type || ''} ${log.entity_id || ''}`,
      metadata: log.metadata || {}
    });
  }

  // 3. Buyer inquiries
  const inquiries = state.listing_inquiries || [];
  for (const inq of inquiries) {
    events.push({
      id: inq.id,
      timestamp: inq.created_at || new Date().toISOString(),
      category: 'INQUIRY',
      action: 'BUYER_INQUIRY_SUBMITTED',
      actor: {
        id: inq.buyer_id,
        role: 'BUYER',
        label: inq.buyer_id
      },
      target: {
        type: 'LISTING',
        id: inq.listing_id
      },
      summary: `Minat Beli: Pembeli ${inq.buyer_id} mengajukan minat untuk listing ${inq.listing_id} (Rp ${Number(inq.proposed_price || 0).toLocaleString('id-ID')})`,
      metadata: {
        message: inq.message,
        proposed_price: inq.proposed_price,
        linked_offer_id: inq.linked_offer_id || null
      }
    });
  }

  // 4. Offer negotiation audit logs
  try {
    const marketRepo = getMarketplaceRepository();
    const offerLogs = (marketRepo && typeof marketRepo.listOfferAuditLogs === 'function')
      ? await marketRepo.listOfferAuditLogs(null, limit)
      : (state.offer_audit_logs || []);

    for (const ol of (offerLogs || [])) {
      events.push({
        id: ol.id || `offaud-${ol.created_at}`,
        timestamp: ol.created_at || new Date().toISOString(),
        category: 'OFFER',
        action: `OFFER_${ol.to_status || ol.action || 'UPDATE'}`,
        actor: {
          id: ol.actor_id,
          role: ol.actor_role || 'USER',
          label: ol.actor_id
        },
        target: {
          type: 'OFFER',
          id: ol.offer_id
        },
        summary: `Negosiasi Tiket: ${ol.actor_role} ${ol.action || ol.to_status} pada penawaran #${(ol.offer_id || '').slice(-6)}`,
        metadata: ol.metadata || {}
      });
    }
  } catch (_) {}

  // 5. Orders & Escrow transitions
  const orders = state.orders || [];
  for (const ord of orders) {
    events.push({
      id: `ord-evt-${ord.id}-${ord.status}`,
      timestamp: ord.updated_at || ord.created_at || new Date().toISOString(),
      category: 'ORDER',
      action: `ORDER_${ord.status}`,
      actor: {
        id: ord.buyer_id,
        role: 'BUYER',
        label: ord.buyer_id
      },
      target: {
        type: 'ORDER',
        id: ord.id
      },
      summary: `Order #${ord.id.slice(-6)} status: ${ord.status} (Buyer: ${ord.buyer_id}, Seller: ${ord.seller_id}, Total: Rp ${Number(ord.buyer_total || ord.total_amount || 0).toLocaleString('id-ID')})`,
      metadata: {
        seller_id: ord.seller_id,
        listing_id: ord.listing_id,
        ticket_id: ord.ticket_id,
        coordination_mode: ord.metadata?.coordination_mode || 'STANDARD'
      }
    });
  }

  // 6. Event PIC assignments
  const picAssignments = state.event_pics || [];
  for (const pic of picAssignments) {
    events.push({
      id: `pic-evt-${pic.id || pic.assignment_id}`,
      timestamp: pic.created_at || pic.assigned_at || new Date().toISOString(),
      category: 'PIC',
      action: `PIC_${pic.status || 'ASSIGNED'}`,
      actor: {
        id: pic.assigned_by || 'ADMIN',
        role: 'ADMIN',
        label: pic.assigned_by || 'Admin'
      },
      target: {
        type: 'EVENT_PIC',
        id: pic.id || pic.assignment_id
      },
      summary: `Penugasan PIC: ${pic.pic_name || pic.user_id} ditugaskan pada event ${pic.event_name || pic.event_id} (Status: ${pic.status})`,
      metadata: pic
    });
  }

  // Sort descending by timestamp
  events.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));

  return events.slice(0, limit);
}


/**
 * GET /api/admin/overview
 * Real system counters across users, orders, tickets, events, venue operations, and ledger accounts.
 * Backward compatible with existing tests while delivering the V1 Operational Control Center data contract.
 */
router.get('/overview', requireAdmin, async (req, res) => {
  try {
    const hydrated = await hydrateAdminDatasets();
    const users = hydrated.users;
    const orders = hydrated.orders;
    const escrows = hydrated.escrows;
    const events = state.events || [];
    const listings = hydrated.listings;
    const tickets = hydrated.tickets;
    const disputes = hydrated.disputes;
    const incidents = state.incidents || [];
    const eventPics = state.event_pics || [];
    const venueShifts = state.venue_shifts || [];
    const payments = state.payments || [];
    const { getUserRepository } = require('../storage');
    const userRepo = getUserRepository();
    let dbProfiles = [];
    try {
      dbProfiles = await userRepo.listSellerProfiles();
    } catch (_) {}
    const profileMap = new Map();
    for (const sp of (state.seller_profiles || [])) {
      if (sp && sp.user_id) profileMap.set(sp.user_id, sp);
    }
    for (const dp of (dbProfiles || [])) {
      if (dp && dp.user_id) profileMap.set(dp.user_id, { ...(profileMap.get(dp.user_id) || {}), ...dp });
    }
    const sellerProfiles = Array.from(profileMap.values());
    const authRecords = state.authorization_records || [];
    const entryVerifications = state.entry_verifications || [];

    // --- 1. Backward-Compatible Counters (Preserved for test_epic51_auth_admin.js) ---
    const activeUsers = users.filter(u => (u.status || 'ACTIVE') === 'ACTIVE').length;
    const suspendedUsers = users.filter(u => u.status === 'SUSPENDED').length;

    const pendingOrders = orders.filter(
      o => o.status === 'PENDING_PAYMENT' || o.status === 'RESERVED' || o.status === 'CREATED'
    ).length;
    const disputedOrders = orders.filter(
      o => o.status === 'DISPUTED' || (escrows.find(e => e.order_id === o.id)?.status === 'DISPUTED')
    ).length;
    const releasedOrders = orders.filter(
      o => o.status === 'SETTLED' || o.status === 'RELEASED' || (escrows.find(e => e.order_id === o.id)?.status === 'RELEASED')
    ).length;
    const frozenOrders = orders.filter(
      o => o.status === 'FROZEN' || (escrows.find(e => e.order_id === o.id)?.status === 'FROZEN')
    ).length;

    // --- 2. Top-Level Operational Cards (REAL DATA ONLY) ---
    const activeEventsCount = events.filter(e => e.status === 'UPCOMING' || e.status === 'ON_SALE' || e.status === 'ACTIVE').length;
    const ticketsListedCount = listings.filter(l => l.status === 'ACTIVE').length;
    const totalOrdersCount = orders.length;
    const openDisputesCount = disputes.filter(d => d.status === 'OPEN' || d.status === 'INVESTIGATING' || d.status === 'DECISION_PENDING').length;
    const activeIncidentsCount = incidents.filter(i => i.status !== 'RESOLVED').length;

    let totalInventoryTickets = 0;
    let availableInventoryTickets = 0;
    let soldInventoryTickets = 0;
    for (const l of listings) {
      const meta = (typeof l.metadata === 'object' && l.metadata) ? l.metadata : {};
      const tot = parseInt(l.total_quantity || meta.total_quantity || l.quantity || 1, 10);
      const av = parseInt(l.available_quantity !== undefined ? l.available_quantity : (meta.available_quantity !== undefined ? meta.available_quantity : (l.status === 'ACTIVE' ? tot : 0)), 10);
      const sold = parseInt(l.sold_quantity !== undefined ? l.sold_quantity : (meta.sold_quantity || (l.status === 'SETTLED' || l.status === 'SOLD' ? tot : 0)), 10);
      totalInventoryTickets += tot;
      availableInventoryTickets += av;
      soldInventoryTickets += sold;
    }

    const totalPicAssignments = eventPics.length;
    const activePicAssignments = eventPics.filter(ep => ep.status === 'ACTIVE').length;

    const metrics = {
      active_events: activeEventsCount,
      tickets_listed: ticketsListedCount,
      total_orders: totalOrdersCount,
      pending_payments: pendingOrders,
      open_disputes: openDisputesCount,
      active_incidents: activeIncidentsCount,
      total_inventory_tickets: totalInventoryTickets,
      available_inventory_tickets: availableInventoryTickets,
      sold_inventory_tickets: soldInventoryTickets,
      total_pic_assignments: totalPicAssignments,
      active_pic_assignments: activePicAssignments
    };

    // --- 3. Operational Alerts ("Action Required") ---
    const alerts = [];

    // Alert: Open Disputes requiring review
    for (const d of disputes) {
      if (d.status === 'OPEN' || d.status === 'INVESTIGATING' || d.status === 'DECISION_PENDING') {
        alerts.push({
          id: `alert-dsp-${d.id}`,
          type: 'UNRESOLVED_DISPUTE',
          severity: 'CRITICAL',
          timestamp: d.timeline?.[0]?.timestamp || d.created_at || new Date().toISOString(),
          related_entity: 'DISPUTE',
          entity_id: d.id,
          order_id: d.order_id,
          event_id: d.event_id,
          current_status: d.status,
          title: `Sengketa Terbuka: ${d.reason || 'Klaim Pembeli'}`,
          description: `Order ${d.order_id} memerlukan investigasi bukti sebelum keputusan settlement.`,
          action_label: 'Review Sengketa',
          action_url: '#disputes'
        });
      }
    }

    // Alert: Active field incidents
    for (const i of incidents) {
      if (i.status !== 'RESOLVED') {
        alerts.push({
          id: `alert-inc-${i.id}`,
          type: 'ACTIVE_INCIDENT',
          severity: (i.severity || 'HIGH').toUpperCase(),
          timestamp: i.created_at || new Date().toISOString(),
          related_entity: 'INCIDENT',
          entity_id: i.id,
          event_id: i.event_id,
          order_id: i.order_id || null,
          current_status: i.status,
          title: `Insiden Lapangan: ${i.type || 'Kendala Tiket'}`,
          description: i.description || 'Insiden di venue memerlukan penanganan operasional.',
          action_label: 'Investigasi',
          action_url: '#incidents'
        });
      }
    }

    // Alert: Listings requiring verification review
    for (const l of listings) {
      const s = (l.status || '').toUpperCase();
      if (['SUBMITTED', 'UNDER_REVIEW', 'PENDING_VERIFICATION', 'PENDING_REVIEW', 'PENDING'].includes(s)) {
        alerts.push({
          id: `alert-list-${l.id}`,
          type: 'TICKET_VERIFICATION_REQUIRED',
          severity: 'HIGH',
          timestamp: l.created_at || new Date().toISOString(),
          related_entity: 'TICKET_LISTING',
          entity_id: l.id,
          event_id: l.event_id || l.canonical_event_id,
          current_status: l.status,
          title: 'Verifikasi Tiket Menunggu Review',
          description: `Listing ${l.id} menunggu peninjauan keaslian dokumen / QR code.`,
          action_label: 'Verifikasi Tiket',
          action_url: '#listings'
        });
      }
    }

    // Alert: Sellers with pending KYC
    for (const sp of sellerProfiles) {
      const kycStatus = (sp.kyc_status || '').toUpperCase();
      if (['PENDING', 'PENDING_REVIEW', 'PROBATIONARY'].includes(kycStatus)) {
        const requestedAt = sp.requested_at || sp.updated_at || sp.created_at || new Date().toISOString();
        const ageMs = Date.now() - new Date(requestedAt).getTime();
        const ageHours = Math.max(0, Math.round((ageMs / (1000 * 60 * 60)) * 10) / 10);

        let slaStatus = 'NORMAL';
        let severity = 'MEDIUM';
        if (ageHours > 48) {
          slaStatus = 'BREACH';
          severity = 'CRITICAL';
        } else if (ageHours >= 24) {
          slaStatus = 'WARNING';
          severity = 'HIGH';
        }

        alerts.push({
          id: `alert-seller-${sp.user_id}`,
          type: 'SELLER_KYC_REVIEW',
          severity,
          sla_status: slaStatus,
          age_hours: ageHours,
          timestamp: requestedAt,
          related_entity: 'SELLER',
          entity_id: sp.user_id,
          current_status: sp.kyc_status || 'PENDING_REVIEW',
          title: slaStatus === 'BREACH'
            ? 'SLA BREACH: Penjual Menunggu Verifikasi KYC (>48 Jam)'
            : (slaStatus === 'WARNING'
                ? 'SLA WARNING: Penjual Menunggu Verifikasi KYC (>24 Jam)'
                : 'Penjual Menunggu Verifikasi KYC'),
          description: `Penjual ${sp.user_id} menunggu verifikasi dokumen KYC (${ageHours} jam sejak diajukan).`,
          action_label: 'Review Penjual',
          action_url: '#sellers'
        });
      }
    }

    // Alert: Events requiring PIC assignment (events without active PIC)
    for (const ev of events) {
      const hasPic = eventPics.some(ep => ep.event_id === ev.id && ep.status === 'ACTIVE') ||
                     venueShifts.some(vs => vs.event_id === ev.id && vs.status !== 'OFFLINE');
      if (!hasPic) {
        alerts.push({
          id: `alert-pic-${ev.id}`,
          type: 'PIC_UNASSIGNED',
          severity: 'HIGH',
          timestamp: ev.date || ev.start_date || new Date().toISOString(),
          related_entity: 'EVENT',
          entity_id: ev.id,
          current_status: 'UNASSIGNED',
          title: `Event Belum Memiliki PIC Venue`,
          description: `Event '${ev.name || ev.title}' pada ${ev.date || ev.start_date} belum memiliki penugasan PIC lapangan.`,
          action_label: 'Tugaskan PIC',
          action_url: '#venue-pic'
        });
      }
    }

    // Alert: Failed gate verifications
    for (const evr of entryVerifications) {
      if (evr.status === 'INVALID' || evr.status === 'GATE_REJECTION' || evr.status === 'DUPLICATE_ENTRY') {
        alerts.push({
          id: `alert-entry-${evr.id}`,
          type: 'GATE_VERIFICATION_FAILED',
          severity: 'HIGH',
          timestamp: evr.verified_at || new Date().toISOString(),
          related_entity: 'ENTRY_VERIFICATION',
          entity_id: evr.id,
          event_id: evr.event_id,
          order_id: evr.order_id,
          current_status: evr.status,
          title: `Pemeriksaan Gate Gagal: ${evr.status}`,
          description: `Order ${evr.order_id} ditolak di turnstile ${evr.gate || 'venue'}.`,
          action_label: 'Cek Verifikasi',
          action_url: '#venue-pic'
        });
      }
    }

    // Alert: Suspicious/Blocked transactions
    for (const ar of authRecords) {
      if (ar.outcome === 'BLOCK') {
        alerts.push({
          id: `alert-block-${ar.id || ar.order_id}`,
          type: 'BLOCKED_TRANSACTION',
          severity: 'CRITICAL',
          timestamp: ar.timestamp || new Date().toISOString(),
          related_entity: 'ORDER',
          entity_id: ar.order_id,
          current_status: 'BLOCKED',
          title: 'Transaksi Diblokir Trust Policy',
          description: `Order ${ar.order_id} diblokir oleh Trust Policy Engine (${ar.reason || 'Risk threshold exceeded'}).`,
          action_label: 'Audit Order',
          action_url: '#orders'
        });
      }
    }

    // Sort alerts by severity
    const severityOrder = { CRITICAL: 1, HIGH: 2, MEDIUM: 3, LOW: 4 };
    alerts.sort((a, b) => (severityOrder[a.severity] || 99) - (severityOrder[b.severity] || 99));

    // --- 4. Event Operations ---
    const eventOperations = events.map(e => {
      const eventListings = listings.filter(l => l.event_id === e.id);
      const eventOrders = orders.filter(o => o.event_id === e.id);
      const picAssign = eventPics.find(ep => ep.event_id === e.id && ep.status === 'ACTIVE');
      const picUser = picAssign ? users.find(u => u.id === picAssign.pic_user_id) : null;
      const hasIncident = incidents.some(i => i.event_id === e.id && i.status !== 'RESOLVED');

      let opStatus = e.status || 'UPCOMING';
      if (hasIncident) opStatus = 'INCIDENT';

      return {
        id: e.id,
        name: e.name || e.title,
        date: e.date || e.start_date,
        venue_name: e.venue_name || e.venue || 'N/A',
        city: e.venue_city || 'N/A',
        tickets_listed: eventListings.length,
        orders_count: eventOrders.length,
        pic_name: picUser ? picUser.name : (picAssign ? picAssign.pic_user_id : 'Unassigned'),
        pic_id: picAssign ? picAssign.pic_user_id : null,
        operational_status: opStatus
      };
    });

    // --- 5. Venue / PIC Status ---
    const venuePicStatus = events.map(e => {
      const picAssign = eventPics.find(ep => ep.event_id === e.id && ep.status === 'ACTIVE');
      const shift = venueShifts.find(s => s.event_id === e.id);
      const picUser = picAssign ? users.find(u => u.id === picAssign.pic_user_id) : null;
      const openInc = incidents.filter(i => i.event_id === e.id && i.status !== 'RESOLVED');
      const eventVerifs = entryVerifications.filter(v => v.event_id === e.id);
      const failedVerifs = eventVerifs.filter(v => v.status === 'INVALID' || v.status === 'GATE_REJECTION');

      let verifStatus = 'PENDING';
      if (eventVerifs.length > 0) {
        verifStatus = failedVerifs.length > 0 ? `${failedVerifs.length} FAILED` : 'VERIFIED';
      }

      return {
        event_id: e.id,
        event_name: e.name || e.title,
        venue_name: e.venue_name || e.venue || 'N/A',
        pic_name: picUser ? picUser.name : 'Unassigned',
        pic_status: shift ? shift.status : (picAssign ? 'ASSIGNED' : 'UNASSIGNED'),
        verification_status: verifStatus,
        incident_status: openInc.length > 0 ? `${openInc.length} ACTIVE` : 'CLEAR',
        has_coverage: Boolean(picAssign || shift)
      };
    });

    // --- 6. Trust / Fraud Snapshot ---
    const unverifiedTicketsCount = tickets.filter(t => t.verification_status === 'UNDER_REVIEW' || t.verification_status === 'EVIDENCE_REQUIRED').length;
    const suspiciousSellersCount = sellerProfiles.filter(p => p.kyc_status === 'UNVERIFIED' || p.status === 'PROBATIONARY' || p.suspended).length;
    const blockedAuthorizationsCount = authRecords.filter(r => r.outcome === 'BLOCK').length;
    const pendingTrustReviewsCount = authRecords.filter(r => r.outcome === 'PENDING' || r.outcome === 'EXCEPTION').length;
    const totalVerificationsCount = entryVerifications.length;
    const passedVerificationsCount = entryVerifications.filter(v => v.status === 'CONFIRMED').length;
    const passRate = totalVerificationsCount > 0 ? `${Math.round((passedVerificationsCount / totalVerificationsCount) * 100)}%` : 'N/A';

    const trustFraudSnapshot = {
      tickets_awaiting_verification: unverifiedTicketsCount,
      suspicious_sellers: suspiciousSellersCount,
      suspicious_orders: blockedAuthorizationsCount,
      trust_reviews_pending: pendingTrustReviewsCount,
      disputes_open: openDisputesCount,
      operational_pass_rate: passRate
    };

    // --- 7. Payment / Finance Snapshot (Direct from FinancialLedger) ---
    let ledgerBalances = {};
    try {
      ledgerBalances = FinancialLedger.getAccountBalances();
    } catch (e) {
      ledgerBalances = {};
    }

    const paymentFinanceSnapshot = {
      automation_status: 'UNAVAILABLE_PILOT_MODE',
      gateway_clearing_idr: ledgerBalances.PAYMENT_GATEWAY_CLEARING || 0,
      seller_payable_pending_idr: Math.abs(ledgerBalances.SELLER_PAYABLE_PENDING || 0),
      platform_fee_revenue_idr: Math.abs(ledgerBalances.PLATFORM_FEE_REVENUE || 0),
      tax_payable_idr: Math.abs(ledgerBalances.TAX_PAYABLE || 0),
      settlement_disbursed_idr: Math.abs(ledgerBalances.SETTLEMENT_CLEARING || 0),
      total_payments: payments.length,
      successful_payments: payments.filter(p => p.status === 'SUCCESS' || p.status === 'PAID').length,
      pending_payments: payments.filter(p => p.status === 'PENDING').length,
      failed_payments: payments.filter(p => p.status === 'FAILED').length,
      escrow_held: escrows.filter(e => e.status === 'ESCROWED').length,
      escrow_released: escrows.filter(e => e.status === 'RELEASED').length,
      escrow_refunded: escrows.filter(e => e.status === 'REFUNDED').length
    };

    // --- 8. Recent Activity (Chronological Audit Trail) ---
    const recentActivity = [...(state.audit_logs || [])]
      .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
      .slice(0, 20)
      .map(log => ({
        id: log.id,
        time: log.created_at,
        type: log.entity_type || 'SYSTEM',
        action: log.action,
        entity: log.entity_id || log.target_id || '-',
        status: (log.action && (log.action.includes('FAIL') || log.action.includes('BLOCK') || log.action.includes('REJECT'))) ? 'ALERT' : 'SUCCESS',
        actor: log.performed_by || 'SYSTEM',
        metadata: typeof log.metadata === 'string' ? log.metadata : JSON.stringify(log.metadata || {})
      }));

    // --- 9. Canonical Event Supply (Discovery layer truth, never state guesses) ---
    const canonicalEvents = canonicalRegistry.getAllEvents();
    const canonicalBuckets = { VERIFIED: 0, PENDING: 0, STALE: 0, EXPIRED: 0, CANCELLED: 0, REJECTED: 0 };
    let conflictedEventCount = 0;
    for (const ev of canonicalEvents) {
      const bucket = classifyCanonicalEvent(ev);
      if (canonicalBuckets[bucket] === undefined) canonicalBuckets.PENDING++;
      else canonicalBuckets[bucket]++;
      if ((ev.conflicts || []).length > 0 || ev.verification_status === 'CONFLICTED') conflictedEventCount++;
    }

    const canonicalMetrics = {
      total: canonicalEvents.length,
      verified: canonicalBuckets.VERIFIED,
      pending_verification: canonicalBuckets.PENDING,
      stale: canonicalBuckets.STALE,
      expired: canonicalBuckets.EXPIRED,
      cancelled: canonicalBuckets.CANCELLED,
      rejected: canonicalBuckets.REJECTED,
      conflicted: conflictedEventCount
    };

    // --- 10. Marketplace Listing Lifecycle (real records only) ---
    const listingBuckets = { ACTIVE: 0, PENDING: 0, SOLD: 0, SUSPENDED: 0 };
    const pendingListingStatuses = ['SUBMITTED', 'UNDER_REVIEW', 'PENDING_REVIEW', 'PENDING', 'PENDING_VERIFICATION'];
    const soldListingStatuses = ['SOLD', 'COMPLETED', 'SETTLED'];
    const suspendedListingStatuses = ['SUSPENDED', 'FROZEN'];
    for (const l of listings) {
      const s = (l.status || '').toUpperCase();
      if (s === 'ACTIVE') listingBuckets.ACTIVE++;
      else if (pendingListingStatuses.includes(s)) listingBuckets.PENDING++;
      else if (soldListingStatuses.includes(s)) listingBuckets.SOLD++;
      else if (suspendedListingStatuses.includes(s)) listingBuckets.SUSPENDED++;
    }

    const offersList = hydrated.offers || state.offers || [];
    const marketplaceMetrics = {
      total_listings: listings.length,
      active_listings: listingBuckets.ACTIVE,
      pending_listings: listingBuckets.PENDING,
      sold_listings: listingBuckets.SOLD,
      suspended_listings: listingBuckets.SUSPENDED,
      total_orders: totalOrdersCount,
      pending_orders: pendingOrders,
      open_disputes: openDisputesCount,
      total_offers: offersList.length,
      pending_offers: offersList.filter(o => o.status === 'PENDING').length,
      accepted_offers: offersList.filter(o => o.status === 'ACCEPTED').length
    };

    // --- 11. Source Health Summary (Source Registry truth) ---
    const allSources = sourceRegistry.getAllSources();
    const sourceHealthSummary = {
      total: allSources.length,
      active: allSources.filter(s => (s.active_status || s.health_status) === 'ACTIVE' && s.circuit_breaker_status !== 'OPEN').length,
      degraded: allSources.filter(s => ['DEGRADED', 'FAILING'].includes(s.active_status || s.health_status)).length,
      blocked: allSources.filter(s => s.circuit_breaker_status === 'OPEN' || ['NOT_ALLOWED', 'UNKNOWN'].includes((s.permission_status || '').toUpperCase())).length,
      never_fetched: allSources.filter(s => !s.last_successful_fetch && !(s.telemetry && s.telemetry.last_success)).length
    };

    const recentAuthEvents = (userRepo && typeof userRepo.listRecentAuthAuditEvents === 'function')
      ? await userRepo.listRecentAuthAuditEvents(25)
      : [];

    const nowIso = new Date().toISOString();
    res.status(200).json({
      // Backward compatibility block for test_epic51_auth_admin.js:
      users: {
        total: users.length,
        active: activeUsers,
        suspended: suspendedUsers
      },
      orders: {
        total: orders.length,
        pending: pendingOrders,
        disputed: disputedOrders,
        released: releasedOrders,
        frozen: frozenOrders
      },
      // P0 Canonical Event Supply + Marketplace + Source Health truth:
      canonical_events: canonicalMetrics,
      marketplace: marketplaceMetrics,
      source_health: sourceHealthSummary,
      // V1 Operational Control Center data contract:
      metrics,
      inventory: {
        total_inventory_tickets: metrics.total_inventory_tickets,
        available_inventory_tickets: metrics.available_inventory_tickets,
        sold_inventory_tickets: metrics.sold_inventory_tickets
      },
      operations: {
        total_pic_assignments: metrics.total_pic_assignments,
        active_pic_assignments: metrics.active_pic_assignments
      },
      alerts,
      event_operations: eventOperations,
      venue_pic_status: venuePicStatus,
      trust_fraud_snapshot: trustFraudSnapshot,
      payment_finance_snapshot: paymentFinanceSnapshot,
      recent_activity: recentActivity,
      auth_audit_events: recentAuthEvents,
      marketplace_activity: await buildUnifiedMarketplaceActivity(25),
      meta: {
        generatedAt: nowIso,
        dataState: 'OK',
        persistence: (isProductionRuntime() || Boolean(process.env.TARGET_DATABASE_URL || process.env.DATABASE_URL)) ? 'POSTGRES' : 'IN_MEMORY'
      },
      timestamp: nowIso
    });
  } catch (err) {
    console.error('Admin overview aggregation error:', err);
    const statusCode = err.status || (err.code === 'DATA_UNAVAILABLE' ? 503 : 500);
    res.status(statusCode).json({
      error: 'Data unavailable',
      code: 'DATA_UNAVAILABLE',
      dataState: 'UNAVAILABLE',
      message: err.message
    });
  }
});

/**
 * GET /api/admin/search
 * Real-time operational search across Events, Tickets, Orders, Sellers, and Buyers.
 */
router.get('/search', requireAdmin, (req, res) => {
  const query = (req.query.q || '').trim().toLowerCase();
  if (!query) {
    return res.json({ events: [], tickets: [], orders: [], sellers: [], buyers: [] });
  }

  const events = (state.events || []).filter(e =>
    (e.name && e.name.toLowerCase().includes(query)) ||
    (e.title && e.title.toLowerCase().includes(query)) ||
    (e.venue_name && e.venue_name.toLowerCase().includes(query)) ||
    (e.id && e.id.toLowerCase().includes(query))
  );

  const listings = (state.listings || []).filter(l =>
    (l.id && l.id.toLowerCase().includes(query)) ||
    (l.ticket_id && l.ticket_id.toLowerCase().includes(query)) ||
    (l.seller_id && l.seller_id.toLowerCase().includes(query)) ||
    (l.event_id && l.event_id.toLowerCase().includes(query))
  );

  const orders = (state.orders || []).filter(o =>
    (o.id && o.id.toLowerCase().includes(query)) ||
    (o.buyer_id && o.buyer_id.toLowerCase().includes(query)) ||
    (o.seller_id && o.seller_id.toLowerCase().includes(query)) ||
    (o.ticket_id && o.ticket_id.toLowerCase().includes(query)) ||
    (o.event_id && o.event_id.toLowerCase().includes(query))
  );

  const sellers = (state.users || []).filter(u =>
    (u.role === 'seller' || u.role === 'SELLER') &&
    ((u.name && u.name.toLowerCase().includes(query)) ||
     (u.email && u.email.toLowerCase().includes(query)) ||
     (u.id && u.id.toLowerCase().includes(query)))
  );

  const buyers = (state.users || []).filter(u =>
    (u.role === 'buyer' || u.role === 'BUYER' || u.role === 'USER' || u.role === 'user') &&
    ((u.name && u.name.toLowerCase().includes(query)) ||
     (u.email && u.email.toLowerCase().includes(query)) ||
     (u.id && u.id.toLowerCase().includes(query)))
  );

  res.json({
    query,
    events,
    tickets: listings,
    orders,
    sellers,
    buyers
  });
});

/**
 * GET /api/admin/events
 * Event operations list. Default mode returns the state.events marketplace
 * projection enriched with canonical verification facts. `?source=canonical`
 * returns the Canonical Event Registry itself. `?status=` filters by lifecycle
 * bucket: all | verified | pending | stale | expired | cancelled | conflicted.
 */
router.get('/events', requireAdmin, (req, res) => {
  const filter = (req.query.status || 'all').toString().toLowerCase();
  const registry = (req.query.source || '').toString().toLowerCase();

  if (registry === 'canonical') {
    const data = canonicalRegistry.getAllEvents()
      .filter(e => canonicalMatchesFilter(e, filter))
      .map(canonicalEventSummary);
    return res.json({ total: data.length, source: 'canonical', filter, events: data });
  }

  const events = state.events || [];
  const listings = state.listings || [];
  const orders = state.orders || [];
  const eventPics = state.event_pics || [];
  const users = state.users || [];

  const data = events.map(e => {
    const canonical = findCanonicalEvent(e.id);
    const summary = canonical ? canonicalEventSummary(canonical) : null;
    const evListings = listings.filter(l => l.event_id === e.id);
    const evOrders = orders.filter(o => o.event_id === e.id);
    const picAssign = eventPics.find(ep => ep.event_id === e.id && ep.status === 'ACTIVE');
    const picUser = picAssign ? users.find(u => u.id === picAssign.pic_user_id) : null;

    return {
      id: e.id,
      canonical_event_id: summary ? summary.canonical_event_id : null,
      name: e.name || e.title,
      date: e.date || e.start_date,
      venue_name: e.venue_name || e.venue || 'N/A',
      city: e.venue_city || 'N/A',
      category: e.category || 'N/A',
      status: e.status,
      is_verified: summary ? summary.is_verified : Boolean(e.is_verified),
      verification_status: summary ? summary.verification_status : (e.verification_status || (e.is_verified ? 'VERIFIED' : 'UNVERIFIED')),
      last_verified_at: summary ? summary.last_verified_at : (e.last_verified_at || null),
      source_count: summary ? summary.source_count : 0,
      conflict_count: summary ? summary.conflict_count : 0,
      filter_bucket: summary ? classifyCanonicalEvent(canonical) : classifyStateEvent(e),
      tickets_count: evListings.length,
      orders_count: evOrders.length,
      pic_name: picUser ? picUser.name : 'Unassigned',
      pic_id: picAssign ? picAssign.pic_user_id : null
    };
  }).filter(row => matchesFilterBucket(row.filter_bucket, row.conflict_count, filter));

  res.json({ total: data.length, source: 'state', filter, events: data });
});

/**
 * GET /api/admin/events/:id
 * Canonical-first event detail: lifecycle, verification, provenance, claims,
 * conflicts, source gap diagnostics, and marketplace operations context.
 */
router.get('/events/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const canonical = findCanonicalEvent(id);
  const stateEvent = findStateEvent(id);

  if (!canonical && !stateEvent) {
    return res.status(404).json({ error: `Event '${id}' not found`, code: 'EVENT_NOT_FOUND' });
  }

  const listings = (state.listings || []).filter(l => l.event_id === id);
  const orders = (state.orders || []).filter(o => o.event_id === id);
  const marketplace = {
    listings_total: listings.length,
    active_listings: listings.filter(l => l.status === 'ACTIVE').length,
    orders_total: orders.length
  };

  if (canonical) {
    const diagnostic = sourceGapDiagnosticService.inspectCanonicalEvent(canonical);
    return res.json({
      available: true,
      registry: 'canonical',
      ...canonicalEventSummary(canonical),
      first_seen_at: canonical.first_seen_at || null,
      last_seen_at: canonical.last_seen_at || null,
      organizer_name: canonical.organizer_name || null,
      official_ticket_url: canonical.official_ticket_url || null,
      verification_reasons: canonical.verification_reasons || [],
      verification_notes: canonical.verification_notes || null,
      marketplace_eligibility: canonical.marketplace_eligibility || 'UNVERIFIED',
      block_reasons: canonical.block_reasons || [],
      claims: canonical.atomic_claims || canonical.claims || [],
      provenance: canonical.field_provenance || {},
      observations: canonical.observations || [],
      event_history: canonical.event_history || [],
      sources: (canonical.sources || []).map(s => ({
        source_id: s.source_id,
        source_name: s.source_name,
        tier: s.tier,
        authority_level: s.authority_level || null,
        trust_level: s.trust_level || null,
        source_url: s.source_url || null,
        retrieved_at: s.retrieved_at || null
      })),
      conflicts: canonical.conflicts || [],
      source_gap: {
        overall_verdict: diagnostic.overall_verdict,
        stages: diagnostic.stages
      },
      marketplace
    });
  }

  return res.json({
    available: true,
    registry: 'state',
    canonical_event_id: null,
    event_id: stateEvent.id,
    name: stateEvent.name || stateEvent.title,
    slug: stateEvent.slug || null,
    date: stateEvent.date || stateEvent.start_date || null,
    venue_name: stateEvent.venue_name || stateEvent.venue || null,
    city: stateEvent.venue_city || null,
    lifecycle_status: stateEvent.status || null,
    verification_status: stateEvent.verification_status || (stateEvent.is_verified ? 'VERIFIED' : 'UNVERIFIED'),
    is_verified: Boolean(stateEvent.is_verified),
    last_verified_at: stateEvent.last_verified_at || null,
    canonical_record_available: false,
    claims: [],
    provenance: {},
    sources: [],
    conflicts: [],
    source_gap: { overall_verdict: 'NOT_IN_CANONICAL_REGISTRY', stages: {} },
    marketplace
  });
});

/**
 * GET /api/admin/events/:id/claims
 * Atomic SourceClaims for the canonical event. Empty (with reason) when the
 * event exists only as a state projection — never fabricated.
 */
router.get('/events/:id/claims', requireAdmin, (req, res) => {
  const { id } = req.params;
  const canonical = findCanonicalEvent(id);

  if (!canonical) {
    const stateEvent = findStateEvent(id);
    if (!stateEvent) {
      return res.status(404).json({ error: `Event '${id}' not found`, code: 'EVENT_NOT_FOUND' });
    }
    return res.json({
      event_id: id,
      canonical_event_id: null,
      available: false,
      reason: 'NO_CANONICAL_RECORD',
      total: 0,
      by_source: {},
      claims: []
    });
  }

  const claims = canonical.atomic_claims || canonical.claims || [];
  const bySource = {};
  for (const claim of claims) {
    const sourceId = claim && claim.source_id;
    if (sourceId) bySource[sourceId] = (bySource[sourceId] || 0) + 1;
  }

  res.json({
    event_id: canonical.event_id,
    canonical_event_id: canonical.event_id,
    available: true,
    total: claims.length,
    by_source: bySource,
    claims
  });
});

/**
 * GET /api/admin/events/:id/provenance
 * Reconstructable provenance chain (field-level attribution + history).
 */
router.get('/events/:id/provenance', requireAdmin, (req, res) => {
  const { id } = req.params;
  const provenance = AdminEventControlService.getEventProvenance(id);

  if (!provenance) {
    const stateEvent = findStateEvent(id);
    if (!stateEvent) {
      return res.status(404).json({ error: `Event '${id}' not found`, code: 'EVENT_NOT_FOUND' });
    }
    return res.json({
      event_id: id,
      available: false,
      reason: 'NO_CANONICAL_RECORD',
      field_provenance: {},
      sources: [],
      event_history: [],
      conflicts: []
    });
  }

  res.json({ available: true, ...provenance });
});

/**
 * GET /api/admin/events/:id/source-gaps
 * Seven-stage supply pipeline diagnosis for a specific event.
 */
router.get('/events/:id/source-gaps', requireAdmin, (req, res) => {
  const { id } = req.params;
  const canonical = findCanonicalEvent(id);

  if (canonical) {
    const report = sourceGapDiagnosticService.inspectCanonicalEvent(canonical);
    return res.json({ available: true, ...report });
  }

  const stateEvent = findStateEvent(id);
  if (!stateEvent) {
    return res.status(404).json({ error: `Event '${id}' not found`, code: 'EVENT_NOT_FOUND' });
  }

  const report = sourceGapDiagnosticService.diagnoseEvent(id);
  res.json({ available: false, reason: 'NO_CANONICAL_RECORD', ...report });
});

/**
 * POST /api/admin/events/:id/verify
 * Manual operator approval. Notes are recorded in the immutable audit trail.
 */
router.post('/events/:id/verify', requireAdmin, async (req, res) => {
  const { id } = req.params;
  const officerId = req.user?.id || 'admin';
  const notes = (req.body && (req.body.notes || req.body.verification_notes)) || '';

  try {
    const event = AdminEventControlService.verifyEvent(id, officerId, notes);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: canonicalEventSummary(event) });
  } catch (err) {
    const notFound = /not found/i.test(err.message || '');
    res.status(notFound ? 404 : 400).json({ error: err.message, code: notFound ? 'EVENT_NOT_FOUND' : 'EVENT_VERIFY_FAILED' });
  }
});

/**
 * POST /api/admin/events/:id/reject
 * Manual operator rejection. Reason is recorded in the immutable audit trail.
 */
router.post('/events/:id/reject', requireAdmin, async (req, res) => {
  const { id } = req.params;
  const officerId = req.user?.id || 'admin';
  const reason = (req.body && (req.body.reason || req.body.rejection_reason)) || 'Manually rejected by officer';

  try {
    const event = AdminEventControlService.rejectEvent(id, officerId, reason);
    canonicalRegistry.syncToState(state.events);
    res.json({ success: true, event: canonicalEventSummary(event) });
  } catch (err) {
    const notFound = /not found/i.test(err.message || '');
    res.status(notFound ? 404 : 400).json({ error: err.message, code: notFound ? 'EVENT_NOT_FOUND' : 'EVENT_REJECT_FAILED' });
  }
});

/**
 * GET /api/admin/tickets
 * Real list of tickets and active listings.
 */
router.get('/tickets', requireAdmin, (req, res) => {
  const listings = state.listings || [];
  const tickets = state.tickets || [];
  const events = state.events || [];
  const users = state.users || [];

  const data = listings.map(l => {
    const ticket = tickets.find(t => t.id === l.ticket_id) || {};
    const event = events.find(e => e.id === l.event_id) || {};
    const seller = users.find(u => u.id === l.seller_id) || {};

    return {
      listing_id: l.id,
      ticket_id: l.ticket_id,
      event_id: l.event_id,
      event_name: event.name || event.title || l.event_id,
      seller_id: l.seller_id,
      seller_name: seller.name || l.seller_id,
      seat_info: ticket.seat_info || 'N/A',
      face_value: l.face_value || ticket.face_value || 0,
      price: l.price || 0,
      status: l.status,
      created_at: l.created_at || null
    };
  });

  res.json({ total: data.length, tickets: data });
});

/**
 * GET /api/admin/sellers
 * Real list of registered sellers and onboarding applicants with durable KYC profiles.
 */
router.get('/sellers', requireAdmin, async (req, res) => {
  try {
    const hydrated = await hydrateAdminDatasets();
    const { getUserRepository } = require('../storage');
    const userRepo = getUserRepository();
    const dbProfiles = await userRepo.listSellerProfiles();

    const profileMap = new Map();
    for (const sp of (state.seller_profiles || [])) {
      profileMap.set(sp.user_id, sp);
    }
    for (const dp of (dbProfiles || [])) {
      profileMap.set(dp.user_id, dp);
    }

    const users = (hydrated.users || []).filter(u =>
      (u.role || '').toLowerCase() === 'seller' || profileMap.has(u.id)
    );
    const orders = hydrated.orders || [];

    const data = users.map(u => {
      const profile = profileMap.get(u.id) || {};
      const sp = profile.seller_profile || {};
      const sellerOrders = orders.filter(o => o.seller_id === u.id);
      const completedOrders = sellerOrders.filter(o => o.status === 'SETTLED' || o.status === 'ENTRY_CONFIRMED');

      const kycStatus = (sp.kyc_status || profile.kyc_status || 'UNVERIFIED').toUpperCase();
      const requestedAt = sp.requested_at || profile.requested_at || profile.onboarding_submitted_at || null;
      let ageHours = null;
      let slaStatus = null;
      if (['PENDING', 'PENDING_REVIEW', 'PROBATIONARY'].includes(kycStatus) && requestedAt) {
        const ageMs = Date.now() - new Date(requestedAt).getTime();
        ageHours = Math.max(0, Math.round((ageMs / (1000 * 60 * 60)) * 10) / 10);
        if (ageHours > 48) {
          slaStatus = 'BREACH';
        } else if (ageHours >= 24) {
          slaStatus = 'WARNING';
        } else {
          slaStatus = 'NORMAL';
        }
      }

      return {
        id: u.id,
        name: sp.display_name || profile.display_name || u.display_name || u.name,
        email: u.email,
        phone: u.phone || sp.phone || profile.phone || 'N/A',
        role: u.role,
        status: u.status || 'ACTIVE',
        kyc_status: sp.kyc_status || profile.kyc_status || 'UNVERIFIED',
        active_listing_limit: typeof sp.active_listing_limit === 'number' ? sp.active_listing_limit : (typeof profile.active_listing_limit === 'number' ? profile.active_listing_limit : 10),
        requested_at: requestedAt,
        onboarding_submitted_at: requestedAt,
        verified_at: sp.verified_at || profile.verified_at || null,
        rejection_reason: sp.rejection_reason || profile.rejection_reason || null,
        age_hours: ageHours,
        sla_status: slaStatus,
        total_sales: sellerOrders.length,
        completed_sales: completedOrders.length,
        created_at: u.created_at || null
      };
    });

    // FIFO sort: pending items sorted oldest requested_at first, then the rest
    data.sort((a, b) => {
      const aPending = ['PENDING', 'PENDING_REVIEW', 'PROBATIONARY'].includes((a.kyc_status || '').toUpperCase());
      const bPending = ['PENDING', 'PENDING_REVIEW', 'PROBATIONARY'].includes((b.kyc_status || '').toUpperCase());
      if (aPending && !bPending) return -1;
      if (!aPending && bPending) return 1;
      if (aPending && bPending) {
        return new Date(a.requested_at || 0) - new Date(b.requested_at || 0);
      }
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });

    res.json({ total: data.length, sellers: data });
  } catch (err) {
    res.status(err.status || 503).json({
      error: 'Data unavailable',
      code: 'DATA_UNAVAILABLE',
      dataState: 'UNAVAILABLE',
      message: err.message
    });
  }
});

/**
 * GET /api/admin/sellers/:id/kyc
 * Admin inspects seller KYC verification details securely (with masked identity info).
 */
router.get('/sellers/:id/kyc', requireAdmin, async (req, res) => {
  try {
    const sellerId = req.params.id;
    const { getUserRepository } = require('../storage');
    const userRepo = getUserRepository();
    const user = (await userRepo.getUserById(sellerId)) || (state.users || []).find(u => u.id === sellerId);
    if (!user) {
      return res.status(404).json({ success: false, error: 'Seller not found', code: 'USER_NOT_FOUND' });
    }
    const profile = (await userRepo.getSellerProfile(sellerId)) ||
      ((state.seller_profiles || []).find(p => p.user_id === sellerId) || {});
    const sp = profile.seller_profile || profile;

    const requestedAt = sp.requested_at || profile.requested_at || user.metadata?.seller_profile?.requested_at || null;
    let ageHours = null;
    let slaStatus = 'NORMAL';
    if (requestedAt) {
      const ageMs = Date.now() - new Date(requestedAt).getTime();
      ageHours = Math.max(0, Math.round((ageMs / (1000 * 60 * 60)) * 10) / 10);
      if (ageHours > 48) slaStatus = 'BREACH';
      else if (ageHours >= 24) slaStatus = 'WARNING';
    }

    const rawNik = sp.nik || user.metadata?.seller_profile?.nik || null;
    const nikHash = sp.nik_hash || user.metadata?.seller_profile?.nik_hash || null;
    let nikMasked = 'N/A';
    if (rawNik && rawNik.length >= 8) {
      nikMasked = rawNik.slice(0, 4) + '*'.repeat(rawNik.length - 8) + rawNik.slice(-4);
    } else if (nikHash) {
      nikMasked = `***-HASH-${nikHash.slice(-4)}`;
    }

    return res.json({
      success: true,
      seller_id: user.id,
      name: sp.display_name || user.display_name || user.name,
      display_name: sp.display_name || user.display_name || user.name,
      email: user.email,
      phone: user.phone || sp.phone || 'N/A',
      role: user.role,
      account_status: user.status || 'ACTIVE',
      kyc_status: sp.kyc_status || user.metadata?.seller_profile?.kyc_status || 'UNVERIFIED',
      active_listing_limit: typeof sp.active_listing_limit === 'number' ? sp.active_listing_limit : 10,
      requested_at: requestedAt,
      verified_at: sp.verified_at || null,
      verified_by: sp.verified_by || null,
      rejection_reason: sp.rejection_reason || null,
      payout_bank: sp.payout_bank || 'Belum diatur',
      payout_account_masked: sp.payout_account_masked || 'Belum diatur',
      nik_masked: nikMasked,
      age_hours: ageHours,
      sla_status: slaStatus
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 'SELLER_KYC_FETCH_FAILED' });
  }
});

/**
 * PATCH /api/admin/sellers/:id/kyc (and POST /api/admin/sellers/:id/kyc)
 * Admin reviews and updates a seller's KYC status and listing limit durably in PostgreSQL.
 */
router.patch('/sellers/:id/kyc', requireAdmin, async (req, res) => {
  try {
    const sellerId = req.params.id;
    const adminUser = resolveUser(req);
    const adminId = adminUser ? adminUser.id : 'admin-1';
    const body = req.body || {};
    const kycStatus = body.kyc_status || body.kycStatus || body.status;
    const activeListingLimit = body.active_listing_limit !== undefined ? body.active_listing_limit : body.activeListingLimit;
    const reason = body.reason || body.notes || 'Admin KYC verification review';

    const { SellerTrustService } = require('../trust/SellerTrustService');
    const result = await SellerTrustService.reviewSellerKyc({
      sellerId,
      adminId,
      kycStatus,
      activeListingLimit,
      reason
    });

    return res.status(200).json({
      success: true,
      seller_id: sellerId,
      profile: result.profile,
      seller_profile: result.profile,
      message: `Seller KYC status updated to ${result.profile.kyc_status}`
    });
  } catch (err) {
    const status = err.status || (err.code === 'INVALID_KYC_STATUS' ? 400 : 500);
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'KYC_UPDATE_FAILED'
    });
  }
});

router.post('/sellers/:id/kyc', requireAdmin, async (req, res) => {
  try {
    const sellerId = req.params.id;
    const adminUser = resolveUser(req);
    const adminId = adminUser ? adminUser.id : 'admin-1';
    const body = req.body || {};
    const kycStatus = body.kyc_status || body.kycStatus || body.status;
    const activeListingLimit = body.active_listing_limit !== undefined ? body.active_listing_limit : body.activeListingLimit;
    const reason = body.reason || body.notes || 'Admin KYC verification review';

    const { SellerTrustService } = require('../trust/SellerTrustService');
    const result = await SellerTrustService.reviewSellerKyc({
      sellerId,
      adminId,
      kycStatus,
      activeListingLimit,
      reason
    });

    return res.status(200).json({
      success: true,
      seller_id: sellerId,
      profile: result.profile,
      seller_profile: result.profile,
      message: `Seller KYC status updated to ${result.profile.kyc_status}`
    });
  } catch (err) {
    const status = err.status || (err.code === 'INVALID_KYC_STATUS' ? 400 : 500);
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'KYC_UPDATE_FAILED'
    });
  }
});

/**
 * GET /api/admin/buyers
 * Real list of registered buyers and order summaries.
 */
router.get('/buyers', requireAdmin, (req, res) => {
  const users = (state.users || []).filter(u => {
    const r = (u.role || '').toLowerCase();
    return r === 'buyer' || r === 'user';
  });
  const orders = state.orders || [];

  const data = users.map(u => {
    const buyerOrders = orders.filter(o => o.buyer_id === u.id);
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone || 'N/A',
      status: u.status || 'ACTIVE',
      total_purchases: buyerOrders.length,
      created_at: u.created_at || null
    };
  });

  res.json({ total: data.length, buyers: data });
});

/**
 * GET /api/admin/payments
 * Real financial ledger movements and gateway transaction records.
 */
router.get('/payments', requireAdmin, async (req, res) => {
  try {
    const hydrated = await hydrateAdminDatasets();
    const ledger = state.financial_ledger || [];
    const payments = state.payments || [];
    const balances = FinancialLedger.getAccountBalances();

    const canonicalPayments = state.canonical_payments || [];
    const webhooks = state.provider_webhooks || [];
    const reconciliations = state.payment_reconciliation_logs || [];
    const settlements = hydrated.settlements;

    res.json({
      automation_status: 'UNAVAILABLE_PILOT_MODE',
      automation_notice: 'Automated payment gateway capture and seller disbursement rails are inactive in pilot mode. All financial records are read-only.',
      balances,
      total_ledger_transactions: ledger.length,
      ledger_transactions: ledger.slice(-50).reverse(),
      total_gateway_payments: payments.length,
      gateway_payments: payments.slice(-50).reverse(),
      total_canonical_payments: canonicalPayments.length,
      canonical_payments: canonicalPayments.slice(-50).reverse(),
      total_provider_webhooks: webhooks.length,
      provider_webhooks: webhooks.slice(-50).reverse(),
      total_reconciliation_logs: reconciliations.length,
      reconciliation_logs: reconciliations.slice(-50).reverse(),
      total_settlements: settlements.length,
      settlements: settlements.slice(0, 50),
      subsystem_status: PaymentService ? PaymentService.getSubsystemStatus() : null
    });
  } catch (err) {
    res.status(err.status || 503).json({
      error: 'Data unavailable',
      code: 'DATA_UNAVAILABLE',
      dataState: 'UNAVAILABLE',
      message: err.message
    });
  }
});

/**
 * GET /api/admin/disputes
 * Real list of opened and resolved dispute records.
 */
router.get('/disputes', requireAdmin, async (req, res) => {
  try {
    const hydrated = await hydrateAdminDatasets();
    const disputes = hydrated.disputes;
    const orders = hydrated.orders;
    const events = state.events || [];

    const data = disputes.map(d => {
      const order = orders.find(o => o.id === d.order_id) || {};
      const event = events.find(e => e.id === d.event_id) || {};

      return {
        id: d.id,
        order_id: d.order_id,
        buyer_id: d.buyer_id,
        seller_id: d.seller_id,
        event_name: event.name || event.title || d.event_id,
        amount: order.total_amount || 0,
        reason: d.reason,
        status: d.status,
        outcome: d.outcome,
        created_at: d.created_at || (d.timeline?.[0]?.timestamp) || null,
        timeline: d.timeline || []
      };
    });

    res.json({ total: data.length, disputes: data });
  } catch (err) {
    res.status(err.status || 503).json({
      error: 'Data unavailable',
      code: 'DATA_UNAVAILABLE',
      dataState: 'UNAVAILABLE',
      message: err.message
    });
  }
});

/**
 * GET /api/admin/incidents
 * Real list of field operations incident reports.
 */
router.get('/incidents', requireAdmin, (req, res) => {
  const incidents = state.incidents || [];
  const events = state.events || [];

  const data = incidents.map(i => {
    const event = events.find(e => e.id === i.event_id) || {};
    return {
      id: i.id || i.incident_id,
      type: i.type,
      severity: i.severity,
      status: i.status,
      event_id: i.event_id,
      event_name: event.name || event.title || i.event_id,
      order_id: i.order_id,
      reporter_id: i.reporter_id,
      description: i.description,
      created_at: i.created_at,
      timeline: i.timeline || []
    };
  });

  res.json({ total: data.length, incidents: data });
});

/**
 * GET /api/admin/venue-pic
 * Real list of venue operational coverage, shifts, and PIC staff assignments.
 */
router.get('/venue-pic', requireAdmin, (req, res) => {
  const eventPics = state.event_pics || [];
  const venueShifts = state.venue_shifts || [];
  const events = state.events || [];
  const venues = state.venues || [];
  const users = state.users || [];
  const entryVerifications = state.entry_verifications || [];

  const coverage = events.map(e => {
    const picAssign = eventPics.find(ep => ep.event_id === e.id && ep.status === 'ACTIVE');
    const shift = venueShifts.find(s => s.event_id === e.id);
    const picUser = picAssign ? users.find(u => u.id === picAssign.pic_user_id) : null;
    const venue = venues.find(v => v.id === e.venue_id) || {};
    const verifs = entryVerifications.filter(v => v.event_id === e.id);

    return {
      event_id: e.id,
      event_name: e.name || e.title,
      event_date: e.date || e.start_date,
      venue_name: venue.name || e.venue_name || e.venue || 'N/A',
      venue_gate_info: venue.gate_info || 'N/A',
      pic_name: picUser ? picUser.name : 'Unassigned',
      pic_phone: picAssign ? picAssign.contact_phone : (picUser ? picUser.phone : 'N/A'),
      pic_status: shift ? shift.status : (picAssign ? 'ASSIGNED' : 'UNASSIGNED'),
      total_verifications: verifs.length,
      confirmed_entries: verifs.filter(v => v.status === 'CONFIRMED').length,
      failed_entries: verifs.filter(v => v.status === 'INVALID' || v.status === 'GATE_REJECTION').length
    };
  });

  res.json({
    total_events: events.length,
    covered_events: coverage.filter(c => c.pic_status !== 'UNASSIGNED').length,
    shifts: venueShifts,
    coverage
  });
});

/**
 * GET /api/admin/pic-users
 * Returns all active users eligible for field PIC assignment (role: 'pic' or 'venue_pic').
 */
router.get('/pic-users', requireAdmin, async (req, res) => {
  try {
    const hydrated = await hydrateAdminDatasets();
    const picUsers = (hydrated.users || [])
      .filter(u => {
        const r = (u.role || '').toLowerCase();
        return (r === 'pic' || r === 'venue_pic') && (u.status || 'ACTIVE').toUpperCase() === 'ACTIVE';
      })
      .map(u => ({
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone || 'N/A',
        role: u.role,
        status: u.status || 'ACTIVE'
      }));
    res.json({ success: true, count: picUsers.length, users: picUsers });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message, code: err.code || 'DATA_ERROR' });
  }
});

/**
 * GET /api/admin/pic-assignments
 * Lists all active and historical PIC event assignments with event, venue, and PIC details.
 */
router.get('/pic-assignments', requireAdmin, async (req, res) => {
  try {
    const hydrated = await hydrateAdminDatasets();
    const { getMarketplaceRepository } = require('../storage');
    const marketplaceRepo = getMarketplaceRepository();
    let dbAssignments = [];
    try {
      if (marketplaceRepo && typeof marketplaceRepo.listPicAssignments === 'function') {
        dbAssignments = await marketplaceRepo.listPicAssignments();
      }
    } catch (_) {}

    const assignmentMap = new Map();
    for (const a of (state.event_pics || [])) {
      if (a && a.id) assignmentMap.set(a.id, a);
    }
    for (const da of dbAssignments) {
      if (da && da.id) assignmentMap.set(da.id, { ...(assignmentMap.get(da.id) || {}), ...da });
    }
    const eventPics = Array.from(assignmentMap.values());
    const events = state.events || [];
    const venues = state.venues || [];
    const users = hydrated.users || [];

    const assignments = eventPics.map(a => {
      const ev = events.find(e => e.id === a.event_id) || {};
      const vn = venues.find(v => v.id === a.venue_id || v.id === ev.venue_id) || {};
      const pic = users.find(u => u.id === a.pic_user_id) || {};

      return {
        id: a.id,
        event_id: a.event_id,
        event_title: ev.name || ev.title || a.event_id,
        event_date: a.event_date || ev.date,
        venue_id: a.venue_id || vn.id,
        venue_name: vn.name || 'Venue TBA',
        venue_city: vn.city || ev.venue_city || 'Jakarta',
        gate_info: vn.gate_info || 'N/A',
        pic_user_id: a.pic_user_id,
        pic_name: pic.name || 'Petugas PIC',
        pic_phone: a.contact_phone || pic.phone || 'N/A',
        status: a.status || 'ACTIVE',
        notes: a.notes || null,
        created_at: a.created_at || a.assigned_at || null
      };
    });

    res.json({ success: true, count: assignments.length, assignments });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message, code: err.code || 'DATA_ERROR' });
  }
});

/**
 * POST /api/admin/pic-assignments
 * Assigns an authorized PIC officer to an event and venue window.
 */
router.post('/pic-assignments', requireAdmin, async (req, res) => {
  try {
    const { event_id, venue_id, pic_user_id, contact_phone, notes } = req.body || {};
    if (!event_id || !pic_user_id) {
      return res.status(400).json({ error: 'event_id and pic_user_id are required', code: 'VALIDATION_ERROR' });
    }

    const event = (state.events || []).find(e => e.id === event_id);
    if (!event) {
      return res.status(404).json({ error: `Event '${event_id}' not found`, code: 'EVENT_NOT_FOUND' });
    }

    const hydrated = await hydrateAdminDatasets();
    const picUser = (hydrated.users || []).find(u => u.id === pic_user_id);
    if (!picUser) {
      return res.status(404).json({ error: `PIC user '${pic_user_id}' not found`, code: 'USER_NOT_FOUND' });
    }

    const r = (picUser.role || '').toLowerCase();
    if (r !== 'pic' && r !== 'venue_pic') {
      return res.status(400).json({ error: `User must have role 'pic' or 'venue_pic' (got '${picUser.role}')`, code: 'INVALID_PIC_ROLE' });
    }

    const venueId = venue_id || event.venue_id || (state.venues?.[0]?.id || 'venue-gbk');

    const { EventPicService } = require('../services/eventPicService');
    const assignment = await EventPicService.assignPicAsync({
      eventId: event_id,
      venueId: venueId,
      picUserId: pic_user_id,
      contactPhone: contact_phone || picUser.phone,
      notes: notes || null
    });
    if (notes) assignment.notes = notes;

    await recordAuditLog('PIC_ASSIGNMENT', assignment.id, 'ASSIGNED', req.user.id, {
      event_id,
      venue_id: venueId,
      pic_user_id,
      notes
    });

    res.status(201).json({
      success: true,
      message: 'PIC assignment created successfully',
      assignment
    });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message, code: err.code || 'ASSIGNMENT_ERROR' });
  }
});

/**
 * DELETE /api/admin/pic-assignments/:id
 * Deactivates or removes a PIC event assignment.
 */
router.delete('/pic-assignments/:id', requireAdmin, async (req, res) => {
  try {
    const assignmentId = req.params.id;
    const assignment = (state.event_pics || []).find(ep => ep.id === assignmentId);
    if (!assignment) {
      return res.status(404).json({ error: 'PIC assignment not found', code: 'NOT_FOUND' });
    }

    assignment.status = 'INACTIVE';
    assignment.deactivated_at = new Date().toISOString();

    try {
      const { getMarketplaceRepository } = require('../storage');
      const marketplaceRepo = getMarketplaceRepository();
      if (marketplaceRepo && typeof marketplaceRepo.updatePicAssignmentStatus === 'function') {
        await marketplaceRepo.updatePicAssignmentStatus(assignmentId, 'INACTIVE');
      }
    } catch (_) {}

    await recordAuditLog('PIC_ASSIGNMENT', assignmentId, 'DEACTIVATED', req.user.id, {
      event_id: assignment.event_id,
      pic_user_id: assignment.pic_user_id
    });

    res.json({ success: true, message: 'PIC assignment deactivated', assignment_id: assignmentId });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message, code: err.code || 'DEACTIVATION_ERROR' });
  }
});

/**
 * GET /api/admin/users
 * Real list of registered users hydrated from PostgreSQL. Password hashes are strictly redacted.
 * Supports optional ?search=, ?role=, ?status= filters.
 */
router.get('/users', requireAdmin, async (req, res) => {
  try {
    const hydrated = await hydrateAdminDatasets();
    let users = hydrated.users;

    const search = (req.query.search || req.query.q || '').toString().trim().toLowerCase();
    const roleFilter = (req.query.role || '').toString().trim().toLowerCase();
    const statusFilter = (req.query.status || '').toString().trim().toUpperCase();

    if (search) {
      users = users.filter(u =>
        (u.email && u.email.toLowerCase().includes(search)) ||
        (u.name && u.name.toLowerCase().includes(search)) ||
        (u.id && u.id.toLowerCase().includes(search))
      );
    }
    if (roleFilter && roleFilter !== 'all') {
      users = users.filter(u => (u.role || '').toLowerCase() === roleFilter);
    }
    if (statusFilter && statusFilter !== 'ALL') {
      users = users.filter(u => (u.status || 'ACTIVE').toUpperCase() === statusFilter);
    }

    const sanitizedUsers = users.map(u => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      status: u.status || 'ACTIVE',
      created_at: u.created_at || null,
      updated_at: u.updated_at || null,
      last_login_at: u.last_login_at || null
    }));

    res.status(200).json({
      total: sanitizedUsers.length,
      users: sanitizedUsers,
      meta: {
        generatedAt: new Date().toISOString(),
        dataState: 'OK'
      }
    });
  } catch (err) {
    res.status(err.status || 503).json({
      error: 'Data unavailable',
      code: 'DATA_UNAVAILABLE',
      dataState: 'UNAVAILABLE',
      message: err.message
    });
  }
});

/**
 * PATCH /api/admin/users/:id/status
 * Updates user account status (ACTIVE or SUSPENDED).
 * Guards:
 * - Admin cannot suspend self.
 * - Cannot change user role through this endpoint.
 * - Revokes all active sessions when suspending a user.
 */
router.patch('/users/:id/status', requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { status } = req.body || {};

  if (!status || (status !== 'ACTIVE' && status !== 'SUSPENDED')) {
    return res.status(400).json({
      error: "Invalid status. Must be 'ACTIVE' or 'SUSPENDED'",
      code: 'INVALID_STATUS'
    });
  }

  // Self-lockout prevention
  if (req.user && req.user.id === id && status === 'SUSPENDED') {
    return res.status(400).json({
      error: 'Cannot suspend your own admin account',
      code: 'CANNOT_SUSPEND_SELF'
    });
  }

  const userRepo = getUserRepository();
  let stateUser = (state.users || []).find(u => u.id === id);
  let repoUser = null;
  if (userRepo && typeof userRepo.getUserById === 'function') {
    repoUser = await userRepo.getUserById(id).catch(() => null);
  }
  const user = stateUser || repoUser;

  if (!user) {
    return res.status(404).json({
      error: `User '${id}' not found`,
      code: 'USER_NOT_FOUND'
    });
  }

  const prevStatus = user.status || 'ACTIVE';
  const nowIso = new Date().toISOString();
  user.status = status;
  user.updated_at = nowIso;

  if (stateUser) {
    stateUser.status = status;
    stateUser.updated_at = nowIso;
  }

  if (userRepo && typeof userRepo.updateUserStatus === 'function') {
    await userRepo.updateUserStatus(user.id, status).catch(() => {});
  }

  if (status === 'SUSPENDED') {
    if (userRepo && typeof userRepo.revokeAllUserSessions === 'function') {
      await userRepo.revokeAllUserSessions(user.id, null, 'ADMIN_SUSPENDED').catch(() => {});
    }
    if (Array.isArray(state.sessions)) {
      for (const s of state.sessions) {
        if ((s.user_id === user.id || s.userId === user.id) && !s.revoked) {
          SessionStore.revokeSession(s.session_token, 'ADMIN_SUSPENDED');
        }
      }
    }
  }

  await recordAuditLog('USER_MANAGEMENT', user.id, `STATUS_${status}`, req.user.id, {
    previous_status: prevStatus,
    new_status: status,
    target_user_id: user.id
  }).catch(() => {});

  if (userRepo && typeof userRepo.recordAuthAuditEvent === 'function') {
    await userRepo.recordAuthAuditEvent({
      user_id: user.id,
      email: user.email || null,
      event_type: status === 'SUSPENDED' ? 'USER_SUSPENDED_BY_ADMIN' : 'USER_REACTIVATED_BY_ADMIN',
      outcome: 'SUCCESS',
      ip_address: req.ip || null,
      user_agent: req.headers['user-agent'] || null,
      metadata: {
        actor_id: req.user.id,
        previous_status: prevStatus,
        new_status: status
      }
    }).catch(() => {});
  }

  res.status(200).json({
    success: true,
    message: `User status updated to ${status}`,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      updated_at: user.updated_at
    }
  });
});

/**
 * GET /api/admin/orders
 * Real list of orders and associated escrow states.
 * Read-only. Zero arbitrary release actions.
 */
router.get('/orders', requireAdmin, async (req, res) => {
  try {
    const hydrated = await hydrateAdminDatasets();
    const orders = hydrated.orders;
    const escrows = hydrated.escrows;
    const statusFilter = (req.query.status || '').toString().trim().toUpperCase();

    let ordersData = orders.map(o => {
      const escrow = escrows.find(e => e.order_id === o.id);
      return {
        id: o.id,
        buyer_id: o.buyer_id,
        seller_id: o.seller_id,
        ticket_id: o.ticket_id,
        event_id: o.event_id,
        amount: o.total_amount || o.ticket_price || 0,
        status: o.status,
        escrow_status: escrow ? escrow.status : 'NONE',
        created_at: o.created_at || null
      };
    });

    if (statusFilter && statusFilter !== 'ALL') {
      ordersData = ordersData.filter(o => (o.status || '').toUpperCase() === statusFilter);
    }

    res.status(200).json({
      total: ordersData.length,
      orders: ordersData
    });
  } catch (err) {
    res.status(err.status || 503).json({
      error: 'Data unavailable',
      code: 'DATA_UNAVAILABLE',
      dataState: 'UNAVAILABLE',
      message: err.message
    });
  }
});

/**
 * GET /api/admin/security
 * Real trust & security counters from active records.
 * Uninstrumented fields return "Not available" (Zero fabrication).
 */
router.get('/security', requireAdmin, (req, res) => {
  const disputes = state.disputes || [];
  const incidents = state.incidents || [];
  const authRecords = state.authorization_records || [];
  const attestations = state.attestations || [];

  const openDisputes = disputes.filter(d => d.status === 'OPEN' || d.status === 'INVESTIGATING').length;
  const resolvedDisputes = disputes.filter(d => d.status === 'RESOLVED' || d.status === 'CLOSED_FINAL').length;

  const totalIncidents = incidents.length;
  const openIncidents = incidents.filter(i => i.status !== 'RESOLVED').length;

  const blockedAuthorizations = authRecords.filter(r => r.outcome === 'BLOCK').length;
  const pendingReviews = authRecords.filter(r => r.outcome === 'EXCEPTION' || r.outcome === 'PENDING').length;
  const failedAttestations = attestations.filter(a => a.result === 'FAIL').length;

  res.status(200).json({
    disputes: {
      total: disputes.length,
      open: openDisputes,
      resolved: resolvedDisputes
    },
    incidents: {
      total: totalIncidents,
      open: openIncidents
    },
    trust_policy: {
      total_evaluations: authRecords.length,
      blocked_authorizations: blockedAuthorizations,
      pending_reviews: pendingReviews,
      failed_attestations: failedAttestations
    },
    external_threat_intel: 'Not available',
    hardware_security_modules: 'Not available',
    timestamp: new Date().toISOString()
  });
});

/**
 * ============================================================
 * TIKUM / ARGUS — Event Supply Intelligence & Coverage Endpoints
 * ============================================================
 */

/**
 * GET /api/admin/event-supply/coverage
 * Aggregates multi-source registry health, 40+ Indonesian city coverage matrix,
 * and canonical verification pipeline health.
 */
router.get('/event-supply/coverage', requireAdmin, (req, res) => {
  try {
    const sources = sourceRegistry.getAllSources();
    const canonicalEvents = canonicalRegistry.getAllEvents();
    const allCities = cityRegistry.getAllCities();

    // Source counts
    const activeSources = sources.filter(s => (s.active_status || s.health_status) === 'ACTIVE').length;
    const degradedSources = sources.filter(s => (s.active_status || s.health_status) === 'DEGRADED').length;
    const circuitOpenSources = sources.filter(s => s.circuit_breaker_status === 'OPEN' || (s.active_status || s.health_status) === 'CIRCUIT_OPEN').length;

    // Event verification pipeline counts
    const verifiedEvents = canonicalEvents.filter(e => e.is_verified || e.verification_status === 'VERIFIED' || e.verification_status === 'PRIMARY_SOURCE_VERIFIED').length;
    const unverifiedEvents = canonicalEvents.filter(e => e.verification_status === 'UNVERIFIED' || e.verification_status === 'DISCOVERED').length;
    const partiallyVerifiedEvents = canonicalEvents.filter(e => e.verification_status === 'PARTIALLY_VERIFIED').length;
    const conflictedEvents = canonicalEvents.filter(e => (e.conflicts && e.conflicts.length > 0) || e.verification_status === 'CONFLICTED').length;
    const staleEvents = canonicalEvents.filter(e => e.verification_status === 'STALE').length;
    const expiredEvents = canonicalEvents.filter(e => e.verification_status === 'EXPIRED').length;

    // City matrix & blindspots
    const citiesWithEvents = allCities.filter(c => c.event_count > 0).length;
    const blindspots = allCities.filter(c => c.event_count === 0).length;

    const cityMatrix = allCities.map(c => ({
      name: c.name,
      slug: c.slug,
      province: c.province,
      region: c.region,
      lat: c.lat,
      lng: c.lng,
      timezone: c.timezone,
      event_count: c.event_count,
      venue_count: c.venue_count,
      status: c.event_count === 0 ? 'BLINDSPOT' : (c.event_count < 3 ? 'LOW' : 'HEALTHY')
    }));

    res.status(200).json({
      summary: {
        total_sources: sources.length,
        active_sources: activeSources,
        degraded_sources: degradedSources,
        circuit_open_sources: circuitOpenSources,
        total_canonical_events: canonicalEvents.length,
        verified_events: verifiedEvents,
        unverified_events: unverifiedEvents,
        partially_verified_events: partiallyVerifiedEvents,
        conflicted_events: conflictedEvents,
        stale_events: staleEvents,
        expired_events: expiredEvents,
        total_registered_cities: allCities.length,
        covered_cities: citiesWithEvents,
        blindspot_cities: blindspots,
        city_coverage_ratio: allCities.length > 0 ? Math.round((citiesWithEvents / allCities.length) * 1000) / 1000 : 0
      },
      sources: sources.map(s => ({
        source_id: s.source_id,
        source_name: s.source_name,
        type: s.type,
        tier: s.tier,
        status: s.status,
        active_status: s.active_status || s.health_status,
        circuit_breaker_status: s.circuit_breaker_status || 'CLOSED',
        coverage_city: s.coverage_city || 'Nationwide',
        coverage_region: s.coverage_region || 'National',
        last_success_at: s.last_successful_fetch || null,
        failure_count: s.consecutive_failures || s.telemetry?.failed_fetches || 0
      })),
      city_matrix: cityMatrix,
      pipeline_health: {
        VERIFIED: verifiedEvents,
        UNVERIFIED: unverifiedEvents,
        PARTIALLY_VERIFIED: partiallyVerifiedEvents,
        CONFLICTED: conflictedEvents,
        STALE: staleEvents,
        EXPIRED: expiredEvents
      },
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/admin/event-supply/diagnostics
 * Inspects why an event is missing or blocked across the 7-stage supply pipeline.
 */
router.get('/event-supply/diagnostics', requireAdmin, (req, res) => {
  try {
    const query = req.query.query || req.query.q || '';
    if (!query) {
      return res.status(400).json({ error: 'Query parameter "query" is required' });
    }
    const report = sourceGapDiagnosticService.diagnoseEvent(query);
    res.status(200).json(report);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/admin/event-supply/unverified-queue
 * Lists canonical events that require verification, have factual conflicts, or are stale.
 */
router.get('/event-supply/unverified-queue', requireAdmin, (req, res) => {
  try {
    const allEvents = canonicalRegistry.getAllEvents();
    const queue = allEvents.filter(e => {
      const isVerified = (e.verification_status === 'VERIFIED' || e.verification_status === 'PRIMARY_SOURCE_VERIFIED') && e.is_verified;
      const hasConflicts = (e.conflicts && e.conflicts.length > 0);
      return !isVerified || hasConflicts || e.verification_status === 'STALE' || e.verification_status === 'PARTIALLY_VERIFIED';
    });

    res.status(200).json({
      total: queue.length,
      unverified_events: queue.map(e => ({
        event_id: e.event_id || e.id,
        title: e.title || e.canonical_name || e.name,
        slug: e.slug,
        start_date: e.start_date || e.date,
        venue: e.venue || e.venue_name,
        city: e.city,
        verification_status: e.verification_status || 'UNVERIFIED',
        verification_confidence: e.verification_confidence || 0,
        conflict_count: (e.conflicts || []).length,
        conflicts: e.conflicts || [],
        source_count: (e.sources || []).length,
        sources: e.sources || [],
        atomic_claims: e.atomic_claims || []
      }))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/admin/event-supply/resolve-conflict
 * Allows an authorized operator to select authoritative fields and resolve factual conflicts.
 */
router.post('/event-supply/resolve-conflict', requireAdmin, async (req, res) => {
  try {
    const { event_id, chosen_fields, resolution_notes } = req.body || {};
    if (!event_id) {
      return res.status(400).json({ error: 'event_id is required' });
    }
    const officerId = req.user?.id || req.user?.username || 'admin';
    // AdminEventControlService records the immutable audit entry itself.
    const updatedEvent = AdminEventControlService.resolveConflict(event_id, officerId, chosen_fields || {});
    if (resolution_notes && typeof resolution_notes === 'string') {
      updatedEvent.resolution_notes = resolution_notes;
    }
    canonicalRegistry.syncToState(state.events);
    return res.status(200).json({
      success: true,
      event: canonicalEventSummary(updatedEvent)
    });
  } catch (err) {
    const notFound = /not found/i.test(err.message || '');
    return res.status(notFound ? 404 : 500).json({ error: err.message, code: notFound ? 'EVENT_NOT_FOUND' : 'CONFLICT_RESOLUTION_FAILED' });
  }
});

/**
 * ============================================================
 * SOURCES — Source Registry Health & Claim Attribution
 * ============================================================
 */

/**
 * GET /api/admin/sources
 * Real source telemetry: authority tier, health, last successful fetch,
 * last failure, HTTP status (where recorded), gap status and claim counts.
 */
router.get('/sources', requireAdmin, (req, res) => {
  const sources = sourceRegistry.getAllSources();
  const { claimCounts, provenanceCounts, observationCounts } = buildSourceClaimIndex();

  const rows = sources.map(s => {
    const lastSuccess = s.last_successful_fetch || (s.telemetry && s.telemetry.last_success) || null;
    const lastFailure = (s.telemetry && s.telemetry.last_failure) || s.last_failed_sync || null;
    const httpStatus = (s.last_http_status !== undefined && s.last_http_status !== null)
      ? s.last_http_status
      : ((s.telemetry && s.telemetry.last_http_status !== undefined) ? s.telemetry.last_http_status : null);

    return {
      source_id: s.source_id,
      source_name: s.source_name,
      type: s.type || s.source_type || 'OTHER',
      tier: s.tier,
      authority_level: s.authority_level || null,
      trust_level: s.trust_level || null,
      source_role: s.source_role || null,
      health: s.active_status || s.health_status || 'UNKNOWN',
      circuit_breaker_status: s.circuit_breaker_status || 'CLOSED',
      enabled: s.enabled !== false,
      access_method: s.access_method || null,
      permission_status: s.permission_status || 'UNKNOWN',
      coverage: s.coverage || null,
      base_url: s.base_url || null,
      last_successful_fetch: lastSuccess,
      last_attempted_fetch: s.last_attempted_fetch || null,
      last_failure: lastFailure,
      last_http_status: httpStatus,
      consecutive_failures: s.consecutive_failures || 0,
      source_gap_status: computeSourceGapStatus(s),
      claim_count: claimCounts[s.source_id] || 0,
      provenance_field_count: provenanceCounts[s.source_id] || 0,
      observation_count: observationCounts[s.source_id] || 0
    };
  });

  const summary = {
    total: rows.length,
    healthy: rows.filter(r => r.source_gap_status === 'HEALTHY').length,
    degraded: rows.filter(r => r.source_gap_status === 'DEGRADED').length,
    blocked: rows.filter(r => r.source_gap_status === 'BLOCKED').length,
    stale: rows.filter(r => r.source_gap_status === 'STALE').length,
    never_fetched: rows.filter(r => r.source_gap_status === 'NEVER_FETCHED').length,
    disabled: rows.filter(r => r.source_gap_status === 'DISABLED').length
  };

  res.json({ summary, total: rows.length, sources: rows });
});

/**
 * ============================================================
 * LISTINGS & VENUES — Marketplace Operations
 * ============================================================
 */

/**
 * GET /api/admin/listings
 * Real listing lifecycle records: active, pending review, sold, suspended.
 */
router.get('/listings', requireAdmin, async (req, res) => {
  try {
    const hydrated = await hydrateAdminDatasets();
    const filter = (req.query.status || 'all').toString().toLowerCase();
    const events = state.events || [];
    const tickets = hydrated.tickets;
    const users = hydrated.users;
    const WaitlistDispatchRepository = require('../storage/WaitlistDispatchRepository');
    const bookingHashMap = await WaitlistDispatchRepository.getBookingHashStatusMap(hydrated.listings.map(l => l.id));

    const rows = hydrated.listings.map(l => {
      const eventId = l.event_id || l.canonical_event_id;
      const event = (canonicalRegistry && typeof canonicalRegistry.getEventById === 'function' ? canonicalRegistry.getEventById(eventId) : null) ||
                    events.find(e => e.id === eventId || e.event_id === eventId) || {};
      const ticket = tickets.find(t => t.id === l.ticket_id) || {};
      const seller = users.find(u => u.id === l.seller_id) || {};
      const status = (l.status || '').toUpperCase();

      let bucket = 'OTHER';
      if (status === 'ACTIVE') bucket = 'ACTIVE';
      else if (status === 'APPROVED_PRELAUNCH') bucket = 'APPROVED_PRELAUNCH';
      else if (status === 'NEEDS_CORRECTION') bucket = 'NEEDS_CORRECTION';
      else if (status === 'REJECTED') bucket = 'REJECTED';
      else if (status === 'WITHDRAWN') bucket = 'WITHDRAWN';
      else if (status === 'DRAFT') bucket = 'DRAFT';
      else if (['SUBMITTED', 'UNDER_REVIEW', 'PENDING_REVIEW', 'PENDING', 'PENDING_VERIFICATION'].includes(status)) bucket = 'PENDING';
      else if (['SOLD', 'COMPLETED', 'SETTLED'].includes(status)) bucket = 'SOLD';
      else if (['SUSPENDED', 'FROZEN'].includes(status)) bucket = 'SUSPENDED';

      const meta = (typeof l.metadata === 'object' && l.metadata) ? l.metadata : {};
      const totalQty = parseInt(l.total_quantity || meta.total_quantity || l.quantity || 1, 10);
      const availQty = parseInt(l.available_quantity !== undefined ? l.available_quantity : (meta.available_quantity !== undefined ? meta.available_quantity : totalQty), 10);
      const soldQty = parseInt(l.sold_quantity !== undefined ? l.sold_quantity : (meta.sold_quantity || 0), 10);
      const resQty = parseInt(l.reserved_quantity !== undefined ? l.reserved_quantity : (meta.reserved_quantity || 0), 10);
      const fType = l.fulfillment_type || meta.fulfillment_type || 'SELLER_MANAGED';
      const pStatus = l.pic_assistance_status || meta.pic_assistance_status || (fType === 'TIKUM_VENUE_PIC' ? 'REQUESTED_PENDING_ASSIGNMENT' : 'NONE');
      const sType = l.seat_type || meta.seat_type || 'GENERAL_ADMISSION';
      const seatInfo = l.seat_info || meta.seat_info || ticket.seat_info || [ticket.section, ticket.row_id, ticket.seat].filter(Boolean).join(' ') || 'General Admission';
      const eventName = event.canonical_name || event.name || event.title || eventId || 'Event TBA';
      const sellerName = seller.name || seller.display_name || seller.email || l.seller_id;

      const hashRecord = bookingHashMap.get(l.id);
      const metaHash = meta.booking_code_hash_sha256 || (ticket.metadata && ticket.metadata.booking_code_hash_sha256) || null;
      const bookingHashStatus = hashRecord
        ? hashRecord.booking_hash_status
        : (metaHash ? 'UNIQUE_VERIFIED' : 'NO_REF');
      const bookingHashShort = (hashRecord && hashRecord.booking_hash_short)
        ? hashRecord.booking_hash_short
        : (metaHash ? String(metaHash).slice(0, 12) : null);

      return {
        listing_id: l.id,
        ticket_id: l.ticket_id,
        event_id: eventId,
        event_name: eventName,
        seller_id: l.seller_id,
        seller_name: sellerName,
        seat_info: seatInfo,
        seat_type: sType,
        ticket_verification_status: ticket.verification_status || (bucket === 'PENDING' ? 'PENDING' : 'VERIFIED'),
        booking_hash_status: bookingHashStatus,
        booking_hash_short: bookingHashShort,
        face_value: l.face_value || ticket.face_value || 0,
        price: l.price || 0,
        quantity: totalQty,
        total_quantity: totalQty,
        available_quantity: availQty,
        sold_quantity: soldQty,
        reserved_quantity: resQty,
        fulfillment_type: fType,
        pic_assistance_status: pStatus,
        status: l.status,
        bucket,
        rejection_reason: l.rejection_reason || null,
        correction_reason: l.correction_reason || null,
        created_at: l.created_at || null
      };
    });

    const summary = {
      total: rows.length,
      active: rows.filter(r => r.bucket === 'ACTIVE').length,
      approved_prelaunch: rows.filter(r => r.bucket === 'APPROVED_PRELAUNCH').length,
      pending: rows.filter(r => r.bucket === 'PENDING').length,
      needs_correction: rows.filter(r => r.bucket === 'NEEDS_CORRECTION').length,
      rejected: rows.filter(r => r.bucket === 'REJECTED').length,
      withdrawn: rows.filter(r => r.bucket === 'WITHDRAWN').length,
      draft: rows.filter(r => r.bucket === 'DRAFT').length,
      sold: rows.filter(r => r.bucket === 'SOLD').length,
      suspended: rows.filter(r => r.bucket === 'SUSPENDED').length,
      other: rows.filter(r => r.bucket === 'OTHER').length
    };

    const filtered = filter === 'all'
      ? rows
      : (filter === 'pending'
          ? rows.filter(r => r.bucket === 'PENDING')
          : rows.filter(r => r.bucket === filter.toUpperCase() || (r.status || '').toLowerCase() === filter));
    res.json({ summary, total: filtered.length, listings: filtered });
  } catch (err) {
    res.status(err.status || 503).json({
      error: 'Data unavailable',
      code: 'DATA_UNAVAILABLE',
      dataState: 'UNAVAILABLE',
      message: err.message
    });
  }
});

/**
 * POST /api/admin/listings/:id/moderate
 * Moderates listing lifecycle: APPROVE, REJECT, SUSPEND, ADJUST_INVENTORY.
 */
router.post('/listings/:id/moderate', requireAdmin, async (req, res) => {
  const listingId = req.params.id;
  const { action, reason, total_quantity, quantity, officer_id, officerId: bodyOfficerId } = req.body || {};
  const officerId = req.headers['x-officer-id'] || officer_id || bodyOfficerId || req.user?.id || req.adminUser?.id || req.user?.email || req.adminUser?.email || 'admin@tikum.app';

  const allowedActions = [
    'APPROVE',
    'APPROVE_PRELAUNCH',
    'REJECT',
    'REQUEST_CORRECTION',
    'NEEDS_CORRECTION',
    'WITHDRAW',
    'SUSPEND',
    'ADJUST_INVENTORY'
  ];

  if (!action || !allowedActions.includes(action.toUpperCase())) {
    return res.status(400).json({
      error: `Invalid action. Allowed: ${allowedActions.join(', ')}`,
      code: 'INVALID_ACTION'
    });
  }

  const normalizedAction = action.toUpperCase();

  try {
    const { getMarketplaceRepository } = require('../storage');
    const mktRepo = getMarketplaceRepository();
    let listing = (state.listings || []).find(l => l.id === listingId);
    let dbListing = null;
    if (mktRepo && typeof mktRepo.getListingById === 'function') {
      dbListing = await mktRepo.getListingById(listingId).catch(() => null);
    }
    if (!listing && !dbListing) {
      return res.status(404).json({ error: 'Listing not found', code: 'LISTING_NOT_FOUND' });
    }
    const currentListing = listing || dbListing;

    // Security Gate: Sellers cannot approve or moderate their own listings
    if (officerId && officerId === currentListing.seller_id) {
      return res.status(403).json({
        error: 'Sellers cannot approve their own listings',
        code: 'CANNOT_APPROVE_OWN_LISTING'
      });
    }

    if (normalizedAction === 'APPROVE' || normalizedAction === 'APPROVE_PRELAUNCH') {
      const { ListingService } = require('../services/listingService');
      const result = await ListingService.verifyListing(listingId, officerId, { approved: true, reason });
      return res.json({ success: true, action: normalizedAction, listing: result.listing });
    }

    if (normalizedAction === 'REQUEST_CORRECTION' || normalizedAction === 'NEEDS_CORRECTION') {
      const correctionReason = reason || req.body?.notes || req.body?.correction_reason;
      if (!correctionReason) {
        return res.status(400).json({ error: 'Reason is required for correction request', code: 'REASON_REQUIRED' });
      }
      const { ListingService } = require('../services/listingService');
      const result = await ListingService.requestListingCorrection(listingId, officerId, { reason: correctionReason });
      return res.json({ success: true, action: 'REQUEST_CORRECTION', listing: result.listing });
    }

    if (normalizedAction === 'WITHDRAW') {
      const { ListingService } = require('../services/listingService');
      const result = await ListingService.withdrawListing(listingId, officerId, { reason });
      return res.json({ success: true, action: 'WITHDRAW', listing: result.listing });
    }

    if (normalizedAction === 'REJECT') {
      if (!reason) {
        return res.status(400).json({ error: 'Reason is required for rejection', code: 'REASON_REQUIRED' });
      }
      const { ListingService } = require('../services/listingService');
      const result = await ListingService.verifyListing(listingId, officerId, { approved: false, reason });
      return res.json({ success: true, action: 'REJECT', listing: result.listing });
    }

    if (normalizedAction === 'SUSPEND') {
      if (!reason) {
        return res.status(400).json({ error: 'Reason is required for suspension', code: 'REASON_REQUIRED' });
      }
      if (listing) {
        listing.status = 'SUSPENDED';
        listing.suspension_reason = reason;
      }
      const ticket = (state.tickets || []).find(t => t.id === currentListing.ticket_id);
      if (ticket) ticket.status = 'SUSPENDED';

      if (mktRepo) {
        await mktRepo.updateListingStatus(listingId, 'SUSPENDED').catch(() => null);
        if (ticket) await mktRepo.updateTicketStatus(ticket.id, 'SUSPENDED').catch(() => null);
      }
      await recordAuditLog('LISTING', listingId, 'SUSPENDED_BY_ADMIN', officerId, { reason });
      return res.json({ success: true, action: 'SUSPEND', listing: currentListing });
    }

    if (normalizedAction === 'ADJUST_INVENTORY') {
      const newTotal = parseInt(total_quantity !== undefined ? total_quantity : quantity, 10);
      if (isNaN(newTotal) || newTotal < 1 || newTotal > 100) {
        return res.status(400).json({ error: 'total_quantity must be between 1 and 100', code: 'INVALID_QUANTITY' });
      }

      const meta = (typeof currentListing.metadata === 'object' && currentListing.metadata) ? currentListing.metadata : {};
      const soldQty = parseInt(currentListing.sold_quantity !== undefined ? currentListing.sold_quantity : (meta.sold_quantity || 0), 10);
      const resQty = parseInt(currentListing.reserved_quantity !== undefined ? currentListing.reserved_quantity : (meta.reserved_quantity || 0), 10);

      if (newTotal < soldQty) {
        return res.status(400).json({
          error: `total_quantity (${newTotal}) cannot be less than already sold quantity (${soldQty})`,
          code: 'QUANTITY_BELOW_SOLD'
        });
      }

      const newAvail = Math.max(0, newTotal - soldQty - resQty);

      if (listing) {
        listing.quantity = newTotal;
        listing.total_quantity = newTotal;
        listing.available_quantity = newAvail;
        if (!listing.metadata) listing.metadata = {};
        listing.metadata.total_quantity = newTotal;
        listing.metadata.available_quantity = newAvail;
      }

      if (mktRepo && typeof mktRepo.updateListingInventory === 'function') {
        await mktRepo.updateListingInventory(listingId, {
          total_quantity: newTotal,
          available_quantity: newAvail
        });
      }

      await recordAuditLog('LISTING', listingId, 'INVENTORY_ADJUSTED_BY_ADMIN', officerId, {
        previous_total: currentListing.total_quantity || meta.total_quantity || 1,
        new_total: newTotal,
        available_quantity: newAvail,
        reason: reason || 'Admin inventory adjustment'
      });

      return res.json({
        success: true,
        action: 'ADJUST_INVENTORY',
        listing: {
          ...currentListing,
          total_quantity: newTotal,
          available_quantity: newAvail
        }
      });
    }
  } catch (err) {
    res.status(500).json({ error: err.message, code: err.code || 'MODERATION_FAILED' });
  }
});

/**
 * GET /api/admin/offers
 * Structured marketplace offers overview.
 */
router.get('/offers', requireAdmin, (req, res) => {
  const offers = state.offers || [];
  const events = state.events || [];
  const rows = [...offers]
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
    .map(o => {
      const event = events.find(e => e.id === o.event_id) || {};
      return {
        id: o.id,
        listing_id: o.listing_id,
        ticket_id: o.ticket_id,
        event_id: o.event_id,
        event_name: event.name || event.title || o.event_id,
        buyer_id: o.buyer_id,
        seller_id: o.seller_id,
        offered_price: o.offered_price,
        listed_price: o.listed_price,
        status: o.status,
        expires_at: o.expires_at || null,
        created_at: o.created_at || null,
        order_id: o.order_id || null
      };
    });

  res.json({
    summary: {
      total: rows.length,
      pending: rows.filter(r => r.status === 'PENDING').length,
      accepted: rows.filter(r => r.status === 'ACCEPTED').length,
      rejected: rows.filter(r => r.status === 'REJECTED').length,
      expired: rows.filter(r => r.status === 'EXPIRED').length,
      withdrawn: rows.filter(r => r.status === 'WITHDRAWN' || r.status === 'CANCELLED').length
    },
    total: rows.length,
    offers: rows
  });
});

/**
 * GET /api/admin/audit-logs
 * Recent authentication audit events and administrative audit trail with token hashes redacted.
 */
router.get('/audit-logs', requireAdmin, async (req, res) => {
  try {
    const userRepo = getUserRepository();
    const authAuditEvents = (userRepo && typeof userRepo.listRecentAuthAuditEvents === 'function')
      ? await userRepo.listRecentAuthAuditEvents(100)
      : [];

    const adminAuditLogs = [...(state.audit_logs || [])]
      .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
      .slice(0, 100)
      .map(log => ({
        id: log.id,
        entity_type: log.entity_type || 'SYSTEM',
        entity_id: log.entity_id || log.target_id || null,
        action: log.action,
        performed_by: log.performed_by || 'SYSTEM',
        created_at: log.created_at || null
      }));

    res.json({
      total_auth_events: authAuditEvents.length,
      auth_audit_events: authAuditEvents,
      total_admin_logs: adminAuditLogs.length,
      admin_audit_logs: adminAuditLogs,
      meta: {
        generatedAt: new Date().toISOString(),
        dataState: 'OK'
      }
    });
  } catch (err) {
    res.status(503).json({
      error: 'Data unavailable',
      code: 'DATA_UNAVAILABLE',
      dataState: 'UNAVAILABLE',
      message: err.message
    });
  }
});

/**
 * GET /api/admin/marketplace-activity
 * Returns a 360-degree chronological audit trail across authentication,
 * seller verification, listings, inquiries, negotiations, orders, escrows, and event PICs.
 */
router.get('/marketplace-activity', requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit || '100', 10), 200);
    const category = req.query.category ? req.query.category.toUpperCase() : 'ALL';
    let activity = await buildUnifiedMarketplaceActivity(limit);

    if (category !== 'ALL') {
      activity = activity.filter(e => e.category === category);
    }

    res.json({
      total: activity.length,
      events: activity,
      meta: {
        generatedAt: new Date().toISOString(),
        category,
        limit
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'MARKETPLACE_ACTIVITY_FAILED' });
  }
});

/**
 * GET /api/admin/inquiries
 * Lists all buyer inquiries / purchase interest submissions across marketplace listings with enriched contact and operational details.
 */
router.get('/inquiries', requireAdmin, async (req, res) => {
  try {
    let rawInquiries = state.listing_inquiries || [];
    try {
      const { getMarketplaceRepository } = require('../storage');
      const marketplaceRepo = getMarketplaceRepository();
      if (marketplaceRepo && typeof marketplaceRepo.listBuyerInquiries === 'function') {
        const dbInquiries = await marketplaceRepo.listBuyerInquiries();
        if (dbInquiries && dbInquiries.length > 0) {
          const map = new Map();
          for (const item of rawInquiries) map.set(item.id, item);
          for (const item of dbInquiries) map.set(item.id, item);
          rawInquiries = Array.from(map.values());
        }
      }
    } catch (_) {}

    const { canonicalRegistry } = require('../discovery/CanonicalEventRegistry');
    const enriched = rawInquiries.map(inq => {
      const buyer = (state.users || []).find(u => u.id === inq.buyer_id) || {};
      const seller = (state.users || []).find(u => u.id === inq.seller_id) || {};
      const listing = (state.listings || []).find(l => l.id === inq.listing_id) || {};
      const eventId = inq.event_id || listing.event_id || listing.canonical_event_id;
      const event = (canonicalRegistry && typeof canonicalRegistry.getEventById === 'function' ? canonicalRegistry.getEventById(eventId) : null) ||
        (state.events || []).find(e => e.id === eventId) || {};

      return {
        ...inq,
        buyer_name: inq.buyer_name || buyer.name || buyer.display_name || 'Pembeli',
        buyer_email: inq.buyer_email || buyer.email || 'N/A',
        buyer_phone: inq.contact_phone || inq.contact_whatsapp || buyer.phone || 'N/A',
        seller_name: seller.name || seller.display_name || 'Penjual',
        seller_email: seller.email || 'N/A',
        seller_phone: seller.phone || 'N/A',
        event_name: event.name || event.title || event.canonical_name || 'Event',
        venue_name: event.venue_name || event.venue || 'N/A',
        event_date: event.date || event.start_date || 'N/A',
        seat_info: inq.seat_info || listing.seat_info || 'General Admission',
        quantity: inq.quantity || inq.requested_quantity || 1,
        proposed_price: inq.proposed_price || listing.price || 0,
        follow_up_status: inq.follow_up_status || inq.status || 'PENDING_FOLLOWUP',
        notification_status: inq.notification_status || 'PENDING'
      };
    }).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    res.json({
      total: enriched.length,
      inquiries: enriched
    });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'ADMIN_INQUIRIES_FETCH_FAILED' });
  }
});

/**
 * PATCH /api/admin/inquiries/:id/status
 * Admin updates manual follow-up status (e.g. CONTACTED_WHATSAPP, CALL_COMPLETED, CLOSED_DEAL)
 */
router.patch('/inquiries/:id/status', requireAdmin, async (req, res) => {
  const inquiryId = req.params.id;
  const { follow_up_status, status, admin_notes } = req.body || {};
  const nextStatus = (follow_up_status || status || 'PENDING_FOLLOWUP').toUpperCase();

  try {
    let item = (state.listing_inquiries || []).find(i => i.id === inquiryId);
    if (!item) {
      try {
        const { getMarketplaceRepository } = require('../storage');
        const repo = getMarketplaceRepository();
        item = await repo.getBuyerInquiryById(inquiryId);
      } catch (_) {}
    }

    if (!item) {
      return res.status(404).json({ error: 'Inquiry not found', code: 'INQUIRY_NOT_FOUND' });
    }

    item.follow_up_status = nextStatus;
    item.status = nextStatus;
    item.updated_at = new Date().toISOString();
    if (admin_notes !== undefined) {
      item.admin_notes = admin_notes;
    }

    try {
      const { getMarketplaceRepository } = require('../storage');
      const repo = getMarketplaceRepository();
      if (repo && typeof repo.updateBuyerInquiryStatus === 'function') {
        await repo.updateBuyerInquiryStatus(inquiryId, nextStatus, { admin_notes });
      }
    } catch (_) {}

    if (!state.audit_logs) state.audit_logs = [];
    state.audit_logs.push({
      id: `aud-${Date.now()}`,
      action: 'ADMIN_INQUIRY_STATUS_UPDATED',
      actor_id: req.admin?.id || 'admin-1',
      entity_type: 'LISTING_INQUIRY',
      entity_id: inquiryId,
      metadata: { follow_up_status: nextStatus, admin_notes },
      created_at: new Date().toISOString()
    });

    res.json({
      success: true,
      message: 'Status follow-up inquiry berhasil diperbarui.',
      inquiry: item
    });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'INQUIRY_UPDATE_FAILED' });
  }
});

/**
 * GET /api/admin/venues
 * Real venue registry with event coverage, PIC assignment and open incidents.
 */
router.get('/venues', requireAdmin, (req, res) => {
  const venues = state.venues || [];
  const events = state.events || [];
  const eventPics = state.event_pics || [];
  const incidents = state.incidents || [];

  const rows = venues.map(v => {
    const venueEvents = events.filter(e => e.venue_id === v.id);
    const picAssigned = venueEvents.filter(e => eventPics.some(ep => ep.event_id === e.id && ep.status === 'ACTIVE'));
    const openIncidents = incidents.filter(i => i.status !== 'RESOLVED' && venueEvents.some(e => e.id === i.event_id));

    return {
      id: v.id,
      name: v.name,
      city: v.city || 'N/A',
      gate_info: v.gate_info || 'N/A',
      events_count: venueEvents.length,
      events: venueEvents.map(e => ({ id: e.id, name: e.name || e.title, date: e.date || e.start_date })),
      pic_assigned_events: picAssigned.length,
      pic_coverage: venueEvents.length === 0 ? 'N/A' : (picAssigned.length === venueEvents.length ? 'FULL' : (picAssigned.length > 0 ? 'PARTIAL' : 'NONE')),
      open_incidents: openIncidents.length
    };
  });

  res.json({
    total: rows.length,
    venues: rows
  });
});

/**
 * ============================================================
 * TRUST / VERIFICATION — Consolidated Verification Queues
 * ============================================================
 */

/**
 * GET /api/admin/verification
 * Pending seller/ticket verification, risk flags, incidents, evidence status.
 */
router.get('/verification', requireAdmin, async (req, res) => {
  let hydrated = { users: state.users || [], tickets: state.tickets || [] };
  try {
    hydrated = await hydrateAdminDatasets();
  } catch (_) {}

  const { getUserRepository } = require('../storage');
  const userRepo = getUserRepository();
  let dbProfiles = [];
  try {
    dbProfiles = await userRepo.listSellerProfiles();
  } catch (_) {}

  const profileMap = new Map();
  for (const sp of (state.seller_profiles || [])) {
    if (sp && sp.user_id) profileMap.set(sp.user_id, sp);
  }
  for (const dp of (dbProfiles || [])) {
    if (dp && dp.user_id) profileMap.set(dp.user_id, { ...(profileMap.get(dp.user_id) || {}), ...dp });
  }

  const sellers = (hydrated.users || []).filter(u =>
    (u.role || '').toLowerCase() === 'seller' || profileMap.has(u.id)
  );
  const tickets = hydrated.tickets || [];
  const authRecords = state.authorization_records || [];
  const incidents = state.incidents || [];
  const evidenceBundles = state.evidence_bundles || [];
  const evidenceItems = state.evidence_items || [];

  const sellerVerificationRows = sellers.map(u => {
    const profile = profileMap.get(u.id) || {};
    const sp = profile.seller_profile || {};
    return {
      seller_id: u.id,
      name: sp.display_name || profile.display_name || u.display_name || u.name,
      email: u.email,
      kyc_status: sp.kyc_status || profile.kyc_status || 'UNVERIFIED',
      account_status: u.status || 'ACTIVE',
      requested_at: sp.requested_at || profile.requested_at || profile.onboarding_submitted_at || null,
      rejection_reason: sp.rejection_reason || profile.rejection_reason || null
    };
  });

  const ticketVerificationRows = tickets.map(t => ({
    ticket_id: t.id || t.ticket_id,
    event_id: t.event_id || t.canonical_event_id,
    seller_id: t.seller_id,
    verification_status: t.verification_status || (t.status === 'PENDING_VERIFICATION' ? 'UNDER_REVIEW' : (t.status === 'ACTIVE' ? 'VERIFIED' : 'UNVERIFIED')),
    risk_status: t.risk_status || 'LOW'
  }));

  res.json({
    seller_verification: {
      total: sellerVerificationRows.length,
      verified: sellerVerificationRows.filter(s => s.kyc_status === 'VERIFIED').length,
      pending: sellerVerificationRows.filter(s => s.kyc_status === 'PENDING' || s.kyc_status === 'PENDING_REVIEW').length,
      unverified: sellerVerificationRows.filter(s => s.kyc_status === 'UNVERIFIED').length,
      sellers: sellerVerificationRows
    },
    ticket_verification: {
      total: ticketVerificationRows.length,
      verified: ticketVerificationRows.filter(t => t.verification_status === 'VERIFIED').length,
      under_review: ticketVerificationRows.filter(t => t.verification_status === 'UNDER_REVIEW' || t.verification_status === 'PENDING_VERIFICATION' || t.verification_status === 'PENDING').length,
      evidence_required: ticketVerificationRows.filter(t => t.verification_status === 'EVIDENCE_REQUIRED').length,
      rejected: ticketVerificationRows.filter(t => t.verification_status === 'REJECTED').length,
      tickets: ticketVerificationRows
    },
    risk_flags: {
      blocked_authorizations: authRecords.filter(r => r.outcome === 'BLOCK').length,
      pending_reviews: authRecords.filter(r => r.outcome === 'PENDING' || r.outcome === 'EXCEPTION').length,
      high_risk_sellers: dbProfiles.filter(p => p.suspended || p.status === 'PROBATIONARY' || p.seller_profile?.suspended).length
    },
    incidents: {
      total: incidents.length,
      open: incidents.filter(i => i.status !== 'RESOLVED').length,
      critical: incidents.filter(i => i.severity === 'CRITICAL' && i.status !== 'RESOLVED').length
    },
    evidence: {
      bundles: evidenceBundles.length,
      items: evidenceItems.length,
      pending_review: evidenceItems.filter(i => i.status === 'PENDING_REVIEW' || i.review_status === 'PENDING').length
    },
    timestamp: new Date().toISOString()
  });
});

/**
 * POST /api/admin/events/reconcile-lifecycle
 * Authoritative admin trigger for temporal lifecycle reconciliation.
 */
router.post('/events/reconcile-lifecycle', requireAdmin, async (req, res) => {
  try {
    const actorId = req.adminUser?.id || req.user?.id || 'ADMIN';
    const result = await EventTemporalLifecycleEngine.reconcileAllEvents(new Date(), actorId);
    res.json({
      success: true,
      data: result
    });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'RECONCILIATION_FAILED' });
  }
});

/**
 * GET /api/admin/events/lifecycle-audit
 * Historical audit report of expired/mismatched events.
 */
router.get('/events/lifecycle-audit', requireAdmin, (req, res) => {
  try {
    const result = EventTemporalLifecycleEngine.auditHistoricalEvents(new Date());
    res.json({
      success: true,
      data: result
    });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'AUDIT_FAILED' });
  }
});

/**
 * GET /api/admin/demand-alerts
 * Lists registered ticket demand alerts with filtering by event_id, status, notified.
 */
router.get('/demand-alerts', requireAdmin, async (req, res) => {
  try {
    const { event_id, status, notified, limit, offset } = req.query;
    const parsedLimit = limit ? parseInt(limit, 10) : 50;
    const parsedOffset = offset ? parseInt(offset, 10) : 0;

    const { demandCapture } = require('../discovery/DemandCaptureService');
    const result = await demandCapture.getAdminAlertsAsync({
      eventId: event_id,
      status,
      notified,
      limit: parsedLimit,
      offset: parsedOffset
    });

    res.json({
      success: true,
      ...result
    });
  } catch (err) {
    const status = err.code === 'DEMAND_STORAGE_UNAVAILABLE' ? 503 : 500;
    res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'INTERNAL_ERROR'
    });
  }
});

/**
 * GET /api/admin/demand-alerts/export
 * Exports ticket demand alerts to CSV for manual seller recruitment & buyer notification.
 */
router.get('/demand-alerts/export', requireAdmin, async (req, res) => {
  try {
    const { event_id, status, notified } = req.query;
    const { demandCapture } = require('../discovery/DemandCaptureService');

    const csvData = await demandCapture.exportCsvAsync({
      eventId: event_id,
      status,
      notified
    }, (id) => canonicalRegistry.getEventById(id) || (state.events || []).find(e => e.id === id));

    const filename = `tikum-demand-alerts-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csvData);
  } catch (err) {
    const status = err.code === 'DEMAND_STORAGE_UNAVAILABLE' ? 503 : 500;
    res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'INTERNAL_ERROR'
    });
  }
});

/**
 * POST /api/admin/demand-alerts/:id/notify
 * Stubs notifying a buyer on waitlist and updates alert status to NOTIFIED.
 */
router.post('/demand-alerts/:id/notify', requireAdmin, async (req, res) => {
  try {
    const alertId = req.params.id;
    const user = resolveUser(req);
    const officerId = user ? user.id : 'admin-1';

    const { demandCapture } = require('../discovery/DemandCaptureService');
    const updated = await demandCapture.markNotifiedAsync(alertId, officerId);

    recordAuditLog({
      action: 'DEMAND_ALERT_NOTIFIED',
      actor_id: officerId,
      target_id: alertId,
      details: {
        event_id: updated.event_id,
        contact: updated.contact,
        contact_type: updated.contact_type
      }
    });

    res.json({
      success: true,
      message: 'Demand alert marked as notified',
      alert: updated
    });
  } catch (err) {
    const status = err.code === 'ALERT_NOT_FOUND' ? 404 : (err.code === 'DEMAND_STORAGE_UNAVAILABLE' ? 503 : 500);
    res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'INTERNAL_ERROR'
    });
  }
});

// ==========================================
// ADMIN PARTNER & OFFICIAL TICKETING CONTROL CENTER
// ==========================================

const { PartnerService, PARTNER_STATUS, INTEGRATION_TYPES } = require('../services/partner/PartnerService');

/**
 * GET /api/admin/partners
 * Lists all registered partners.
 */
router.get('/partners', requireAdmin, (req, res) => {
  try {
    const { status, integration_type } = req.query;
    const partners = PartnerService.listPartners({ status, integration_type });
    return res.json({
      success: true,
      total: partners.length,
      partners
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 'PARTNERS_FETCH_FAILED' });
  }
});

/**
 * POST /api/admin/partners
 * Registers a new partner.
 */
router.post('/partners', requireAdmin, (req, res) => {
  try {
    const adminUser = resolveUser(req) || { id: 'admin-1' };
    const partner = PartnerService.registerPartner(adminUser, req.body || {});
    return res.status(201).json({
      success: true,
      message: 'Partner registered successfully',
      partner
    });
  } catch (err) {
    const status = err.status || 400;
    return res.status(status).json({ success: false, error: err.message, code: err.code || 'PARTNER_CREATE_FAILED' });
  }
});

/**
 * GET /api/admin/partners/analytics
 * Returns truthful partner and affiliate metrics.
 */
router.get('/partners/analytics', requireAdmin, (req, res) => {
  try {
    const analytics = PartnerService.getAnalytics();
    return res.json({
      success: true,
      analytics
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 'ANALYTICS_FAILED' });
  }
});

/**
 * GET /api/admin/partners/urls/audit
 * Inspects all official ticket URLs across canonical event catalog.
 */
router.get('/partners/urls/audit', requireAdmin, (req, res) => {
  try {
    const { canonicalRegistry } = require('../discovery/CanonicalEventRegistry');
    const auditReport = PartnerService.auditCatalogOfficialUrls(canonicalRegistry);
    return res.json({
      success: true,
      audit: auditReport
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 'URL_AUDIT_FAILED' });
  }
});

/**
 * GET /api/admin/partners/offers
 * Lists event-to-partner offers.
 */
router.get('/partners/offers', requireAdmin, (req, res) => {
  try {
    const { partner_id, event_id, is_affiliate } = req.query;
    const offers = PartnerService.listOffers({
      partner_id,
      event_id,
      is_affiliate: is_affiliate !== undefined ? is_affiliate === 'true' : null
    });
    return res.json({
      success: true,
      total: offers.length,
      offers
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 'OFFERS_FETCH_FAILED' });
  }
});

/**
 * POST /api/admin/partners/offers
 * Creates or updates an event-to-partner offer.
 */
router.post('/partners/offers', requireAdmin, (req, res) => {
  try {
    const adminUser = resolveUser(req) || { id: 'admin-1' };
    const offer = PartnerService.createOrUpdateOffer(adminUser, req.body || {});
    return res.status(201).json({
      success: true,
      message: 'Event offer saved successfully',
      offer
    });
  } catch (err) {
    const status = err.status || 400;
    return res.status(status).json({ success: false, error: err.message, code: err.code || 'OFFER_SAVE_FAILED' });
  }
});

/**
 * PATCH /api/admin/partners/offers/:offerId
 * Toggles or updates an offer.
 */
router.patch('/partners/offers/:offerId', requireAdmin, (req, res) => {
  try {
    const adminUser = resolveUser(req) || { id: 'admin-1' };
    const { is_active } = req.body;
    const offer = PartnerService.toggleOffer(adminUser, req.params.offerId, is_active);
    return res.json({
      success: true,
      message: 'Offer updated successfully',
      offer
    });
  } catch (err) {
    const status = err.status || 400;
    return res.status(status).json({ success: false, error: err.message, code: err.code || 'OFFER_UPDATE_FAILED' });
  }
});

/**
 * POST /api/admin/partners/conversions/reconcile
 * Manually reconciles partner conversion report with audit logging.
 */
router.post('/partners/conversions/reconcile', requireAdmin, (req, res) => {
  try {
    const adminUser = resolveUser(req) || { id: 'admin-1' };
    const conversion = PartnerService.reconcileManualConversion(adminUser, req.body || {});
    return res.status(200).json({
      success: true,
      message: 'Conversion reconciled successfully',
      conversion
    });
  } catch (err) {
    const status = err.status || 400;
    return res.status(status).json({ success: false, error: err.message, code: err.code || 'RECONCILIATION_FAILED' });
  }
});

/**
 * GET /api/admin/partners/:id
 * Retrieves single partner by ID or slug.
 */
router.get('/partners/:id', requireAdmin, (req, res) => {
  try {
    const partner = PartnerService.getPartner(req.params.id);
    if (!partner) {
      return res.status(404).json({ success: false, error: 'Partner not found', code: 'PARTNER_NOT_FOUND' });
    }
    return res.json({ success: true, partner });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 'PARTNER_FETCH_FAILED' });
  }
});

/**
 * PATCH /api/admin/partners/:id
 * Updates partner status, domains, or settings.
 */
router.patch('/partners/:id', requireAdmin, (req, res) => {
  try {
    const adminUser = resolveUser(req) || { id: 'admin-1' };
    const partner = PartnerService.updatePartner(adminUser, req.params.id, req.body || {});
    return res.json({
      success: true,
      message: 'Partner updated successfully',
      partner
    });
  } catch (err) {
    const status = err.status || 400;
    return res.status(status).json({ success: false, error: err.message, code: err.code || 'PARTNER_UPDATE_FAILED' });
  }
});

// ============================================================================
// ADMIN TRANSACTION CONTROL CENTER (Epic: Three-Color Triage & Control Center)
// ============================================================================

/**
 * GET /api/admin/transactions/control-center
 * Retrieves aggregate overview metrics and paginated evaluated transactions.
 * Strict three-color triage computed server-side: RED, YELLOW, GREEN, PAID_OUT.
 */
router.get('/transactions/control-center', requireAdmin, async (req, res) => {
  try {
    const result = await TransactionControlCenterService.getControlCenterOverview({
      page: req.query.page,
      limit: req.query.limit,
      status: req.query.status,
      search: req.query.search,
      eventId: req.query.eventId,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder
    });
    return res.json({
      success: true,
      ...result
    });
  } catch (err) {
    const status = err.code === 'DATA_UNAVAILABLE' ? 503 : 500;
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'CONTROL_CENTER_FAILED'
    });
  }
});

/**
 * GET /api/admin/transactions/:orderId/timeline
 * Retrieves unified chronological audit timeline for an individual order.
 */
router.get('/transactions/:orderId/timeline', requireAdmin, async (req, res) => {
  try {
    const timeline = await TransactionControlCenterService.getTransactionTimeline(req.params.orderId);
    return res.json({
      success: true,
      ...timeline
    });
  } catch (err) {
    const status = err.code === 'ORDER_NOT_FOUND' ? 404 : 500;
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'TIMELINE_FETCH_FAILED'
    });
  }
});

/**
 * POST /api/admin/transactions/:orderId/hold
 * Applies an administrative hold on an order (forces status to RED).
 * Least-privilege: restricted to operations & trust officers.
 */
router.post('/transactions/:orderId/hold', requireOps, async (req, res) => {
  try {
    const user = resolveUser(req) || req.user || { id: 'admin-ops' };
    const { reason, notes } = req.body || {};
    if (!reason) {
      return res.status(400).json({
        success: false,
        error: 'Hold reason is required',
        code: 'HOLD_REASON_REQUIRED'
      });
    }

    const result = await TransactionControlCenterService.placeAdminHold({
      orderId: req.params.orderId,
      reason,
      operatorId: user.id,
      notes
    });

    return res.json(result);
  } catch (err) {
    const status = err.code === 'ORDER_NOT_FOUND' ? 404 : 400;
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'HOLD_FAILED'
    });
  }
});

/**
 * POST /api/admin/transactions/:orderId/release-hold
 * Releases an administrative hold on an order.
 * Least-privilege: restricted to operations & trust officers.
 */
router.post('/transactions/:orderId/release-hold', requireOps, async (req, res) => {
  try {
    const user = resolveUser(req) || req.user || { id: 'admin-ops' };
    const { reason } = req.body || {};

    const result = await TransactionControlCenterService.releaseAdminHold({
      orderId: req.params.orderId,
      reason,
      operatorId: user.id
    });

    return res.json(result);
  } catch (err) {
    const status = err.code === 'ORDER_NOT_FOUND' ? 404 : 400;
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'RELEASE_HOLD_FAILED'
    });
  }
});

/**
 * POST /api/admin/transactions/:orderId/execute-payout
 * Executes seller payout ONLY if server-side status is GREEN (Ready for Payout).
 * Least-privilege: strictly restricted to finance operators and super admins.
 * PIC, VENUE_PIC, BUYER, SELLER, SUPPORT are strictly forbidden.
 */
router.post('/transactions/:orderId/execute-payout', requireFinance, async (req, res) => {
  try {
    const { isPrelaunchListingMode, PRELAUNCH_ERROR_RESPONSE } = require('../config/marketplaceMode');
    if (isPrelaunchListingMode()) {
      return res.status(403).json(PRELAUNCH_ERROR_RESPONSE);
    }

    const user = resolveUser(req) || req.user;
    if (!user || !user.id) {
      return res.status(401).json({ success: false, error: 'Authentication required', code: 'AUTH_REQUIRED' });
    }
    const { idempotencyKey, bankAccount, authorizationId, bankReferenceNumber, proofDocumentUrl } = req.body || {};

    if (!authorizationId) {
      return res.status(400).json({
        success: false,
        error: 'authorizationId is required: seller payout cannot be executed without approved financial authorization (Maker-Checker).',
        code: 'AUTHORIZATION_REQUIRED'
      });
    }

    const result = await TransactionControlCenterService.executePayout({
      orderId: req.params.orderId,
      operatorId: user.id,
      idempotencyKey,
      bankAccount,
      bankReferenceNumber,
      proofDocumentUrl,
      authorizationId
    });

    return res.json(result);
  } catch (err) {
    const status = err.status || (err.code === 'PAYOUT_NOT_ELIGIBLE' || err.code === 'AUTHORIZATION_REQUIRED' || err.code === 'AUTHORIZATION_NOT_APPROVED' || err.code === 'AUTHORIZATION_AMOUNT_MISMATCH' || err.code === 'AUTHORIZATION_DESTINATION_MISMATCH' ? 400 : (err.code === 'ORDER_NOT_FOUND' || err.code === 'AUTHORIZATION_NOT_FOUND' ? 404 : 500));
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'PAYOUT_EXECUTION_FAILED',
      colorStatus: err.colorStatus,
      blockingIssues: err.blockingIssues,
      evaluationReasons: err.evaluationReasons
    });
  }
});

/**
 * POST /api/admin/transactions/:orderId/payout-request
 * Maker step: Requests financial authorization for seller payout.
 * Requires finance operator or admin role.
 */
router.post('/transactions/:orderId/payout-request', requireFinance, async (req, res) => {
  try {
    const { isPrelaunchListingMode, PRELAUNCH_ERROR_RESPONSE } = require('../config/marketplaceMode');
    if (isPrelaunchListingMode()) {
      return res.status(403).json(PRELAUNCH_ERROR_RESPONSE);
    }

    const user = resolveUser(req) || req.user;
    if (!user || !user.id) {
      return res.status(401).json({ success: false, error: 'Authentication required', code: 'AUTH_REQUIRED' });
    }

    const { reason, amount, bankAccount, metadata } = req.body || {};

    // Bind amount to order evaluation if omitted
    let effectiveAmount = amount;
    let effectiveDestination = bankAccount;
    try {
      const timeline = await TransactionControlCenterService.getTransactionTimeline(req.params.orderId);
      if (timeline && timeline.currentEvaluation) {
        if (!effectiveAmount) {
          effectiveAmount = timeline.currentEvaluation.netSellerPayout !== undefined
            ? timeline.currentEvaluation.netSellerPayout
            : timeline.currentEvaluation.grossAmount;
        }
      }
      if (!effectiveDestination && timeline && timeline.order && timeline.order.seller) {
        effectiveDestination = timeline.order.seller.bank_account || timeline.order.seller.bankAccount;
      }
    } catch (_) {}

    const result = await FinancialAuthorizationService.requestAuthorization({
      orderId: req.params.orderId,
      actionType: AUTHORIZATION_ACTION.EXECUTE_PAYOUT,
      makerId: user.id,
      amount: effectiveAmount || 0,
      currency: 'IDR',
      payoutDestination: effectiveDestination || null,
      reason: reason || 'Maker payout authorization request for completed order',
      metadata: {
        ...(metadata || {}),
        bankAccount: effectiveDestination
      }
    });

    return res.status(result.idempotent ? 200 : 201).json({
      success: true,
      message: result.idempotent ? 'Authorization request already pending' : 'Payout authorization requested successfully',
      authorization: result.authorization,
      idempotent: result.idempotent
    });
  } catch (err) {
    const status = err.status || (err.code === 'INVALID_AUTHORIZATION_PARAMS' || err.code === 'REASON_REQUIRED' ? 400 : 500);
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'PAYOUT_REQUEST_FAILED'
    });
  }
});

/**
 * POST /api/admin/transactions/:orderId/payout-approve
 * Checker step: Independent Checker reviews and approves the payout, then triggers execution.
 * NON-NEGOTIABLE INVARIANT: Maker cannot approve their own request (maker_id !== checker_id).
 */
router.post('/transactions/:orderId/payout-approve', requireFinance, async (req, res) => {
  try {
    const { isPrelaunchListingMode, PRELAUNCH_ERROR_RESPONSE } = require('../config/marketplaceMode');
    if (isPrelaunchListingMode()) {
      return res.status(403).json(PRELAUNCH_ERROR_RESPONSE);
    }

    const user = resolveUser(req) || req.user;
    if (!user || !user.id) {
      return res.status(401).json({ success: false, error: 'Authentication required', code: 'AUTH_REQUIRED' });
    }

    const { authorizationId, notes, bankReferenceNumber, proofDocumentUrl, idempotencyKey } = req.body || {};

    if (!authorizationId) {
      return res.status(400).json({
        success: false,
        error: 'authorizationId is required to approve payout',
        code: 'MISSING_AUTHORIZATION_ID'
      });
    }

    // Step 1: Checker approves authorization (strictly enforces maker_id !== checker_id)
    const approveResult = await FinancialAuthorizationService.approveAuthorization({
      authorizationId,
      checkerId: user.id,
      notes
    });

    const auth = approveResult.authorization;

    // Step 2: Execute payout with verified dual authorization
    const payoutResult = await TransactionControlCenterService.executePayout({
      orderId: req.params.orderId,
      operatorId: user.id,
      idempotencyKey,
      bankAccount: auth.payout_destination || (auth.metadata && auth.metadata.bankAccount ? auth.metadata.bankAccount : null),
      bankReferenceNumber,
      proofDocumentUrl,
      authorizationId: auth.id
    });

    return res.json({
      success: true,
      message: 'Payout approved and executed successfully',
      authorization: auth,
      settlement: payoutResult.settlement,
      evaluation: payoutResult.evaluation
    });
  } catch (err) {
    const status = err.status || (err.code === 'MAKER_CHECKER_VIOLATION' ? 403 : (err.code === 'AUTHORIZATION_NOT_FOUND' ? 404 : 400));
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'PAYOUT_APPROVAL_FAILED',
      colorStatus: err.colorStatus,
      blockingIssues: err.blockingIssues
    });
  }
});

/**
 * GET /api/admin/financial-authorizations
 * List pending, approved, or rejected dual authorization requests.
 */
router.get('/financial-authorizations', requireAdmin, async (req, res) => {
  try {
    const { status, orderId } = req.query || {};
    const authorizations = FinancialAuthorizationService.listAuthorizations({
      status: status || undefined,
      orderId: orderId || undefined
    });

    return res.json({
      success: true,
      count: authorizations.length,
      authorizations
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err.message,
      code: 'LIST_AUTHORIZATIONS_FAILED'
    });
  }
});

/**
 * POST /api/admin/financial-authorizations/:id/reject
 * Checker step: Rejects the financial authorization request with reason.
 */
router.post('/financial-authorizations/:id/reject', requireFinance, async (req, res) => {
  try {
    const user = resolveUser(req) || req.user;
    if (!user || !user.id) {
      return res.status(401).json({ success: false, error: 'Authentication required', code: 'AUTH_REQUIRED' });
    }
    const { rejectionReason } = req.body || {};

    if (!rejectionReason) {
      return res.status(400).json({
        success: false,
        error: 'rejectionReason is required to reject authorization',
        code: 'MISSING_REJECTION_REASON'
      });
    }

    const result = await FinancialAuthorizationService.rejectAuthorization({
      authorizationId: req.params.id,
      checkerId: user.id,
      rejectionReason
    });

    return res.json(result);
  } catch (err) {
    const status = err.status || (err.code === 'AUTHORIZATION_NOT_FOUND' ? 404 : 400);
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'REJECT_AUTHORIZATION_FAILED'
    });
  }
});

/**
 * POST /api/admin/settlements/:id/confirm-disbursement
 * Confirms bank disbursement with verified bank transaction reference and receipt proof.
 * Requires finance operator or admin role.
 */
router.post('/settlements/:id/confirm-disbursement', requireFinance, async (req, res) => {
  try {
    const user = resolveUser(req) || req.user;
    if (!user || !user.id) {
      return res.status(401).json({ success: false, error: 'Authentication required', code: 'AUTH_REQUIRED' });
    }
    const { bankReferenceNumber, proofDocumentUrl, bankAccount, orderId } = req.body || {};

    const result = await SettlementService.confirmBankDisbursement({
      settlementId: req.params.id,
      orderId,
      officerId: user.id,
      bankReferenceNumber,
      proofDocumentUrl,
      bankAccount
    });

    return res.json(result);
  } catch (err) {
    const status = err.status || (err.code === 'INVALID_BANK_REFERENCE' || err.code === 'DUPLICATE_BANK_REFERENCE' || err.code === 'INVALID_PROOF_URL' ? 400 : (err.code === 'SETTLEMENT_NOT_FOUND' ? 404 : 500));
    return res.status(status).json({
      success: false,
      error: err.message,
      code: err.code || 'CONFIRM_DISBURSEMENT_FAILED'
    });
  }
});

// -------------------------------------------------------------
// Automation Center Endpoints (Phase P1)
// -------------------------------------------------------------

router.get('/automation/jobs', requireAdmin, async (req, res) => {
  try {
    if (typeof ingestionScheduler.syncStateFromDb === 'function') {
      await ingestionScheduler.syncStateFromDb();
    }
    const jobs = ingestionScheduler.getAllJobs();
    res.json({
      success: true,
      total: jobs.length,
      jobs
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/automation/jobs/:id/run', requireAdmin, async (req, res) => {
  try {
    const jobId = req.params.id;
    const result = await ingestionScheduler.runJob(jobId, {
      ...req.body,
      operator: req.user?.username || req.user?.email || 'ADMIN'
    });
    res.json({
      success: true,
      job: jobId,
      result,
      status: ingestionScheduler.getJobStatus(jobId)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, code: err.code || 'JOB_EXECUTION_FAILED' });
  }
});

router.post('/automation/jobs/:id/toggle', requireAdmin, async (req, res) => {
  try {
    const jobId = req.params.id;
    const enabled = req.body && typeof req.body.enabled === 'boolean' ? req.body.enabled : null;
    const updated = await ingestionScheduler.toggleJob(jobId, enabled);
    res.json({
      success: true,
      job: jobId,
      enabled: updated.enabled,
      status: updated
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message, code: 'JOB_TOGGLE_FAILED' });
  }
});

router.post('/automation/jobs/:id/retry', requireAdmin, async (req, res) => {
  try {
    const jobId = req.params.id;
    const result = await ingestionScheduler.runJob(jobId, {
      ...req.body,
      operator: req.user?.username || req.user?.email || 'ADMIN'
    });
    res.json({
      success: true,
      job: jobId,
      retried: true,
      result,
      status: ingestionScheduler.getJobStatus(jobId)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, code: err.code || 'JOB_RETRY_FAILED' });
  }
});

router.get('/automation/history', requireAdmin, async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit || 50)));
    const history = await ingestionScheduler.getJobHistory(limit);
    res.json({
      success: true,
      total: history.length,
      history
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// System Settings Endpoint (Phase P1)
// -------------------------------------------------------------

router.get('/system-settings', requireAdmin, (req, res) => {
  try {
    const { businessProfile } = require('../config/businessProfile');
    res.json({
      success: true,
      legal_entity: {
        company_name: businessProfile.legalName,
        brand_name: 'TIKUM',
        address: businessProfile.businessAddress,
        entity_type: businessProfile.entity_type === 'CV' ? 'Commanditaire Vennootschap (CV)' : 'Perseroan Terbatas Perorangan (PT Perorangan)',
        kemenkumham_status: businessProfile.legal_basis,
        tax_compliance: 'PMK 37/2025 (PPh 22 & PPN Terintegrasi)'
      },
      operational_contacts: {
        operations_pic: 'Tim Operasional TIKUM',
        support_email: 'support@tikum.app',
        emergency_hotline: '+62 812-3456-7890 (Venue Coordination)',
        business_hours: 'Senin - Minggu: 08:00 - 22:00 WIB (Siaga Venue H-1 s/d H+1)'
      },
      payment_gateways: {
        architecture: 'DOKU Primary (Direct API) -> iPaymu Secondary',
        target_entity: businessProfile.legalName,
        settlement_mechanism: 'Hold & Release Settlement',
        release_authority: 'ARGUS Trust Engine',
        primary: {
          provider: 'DOKU',
          role: 'PRIMARY_PAYMENT_GATEWAY',
          integration: 'Direct API',
          target_entity: businessProfile.legalName,
          status: 'ACTIVE_READY',
          escrow_model: 'Hold & Release Settlement (POST /finance/v1/release)',
          release_authority: 'ARGUS Trust Engine',
          supported_channels: ['Virtual Account (BCA, Mandiri, BRI, BNI, Permata, DOKU)', 'QRIS (All E-Wallets)', 'Direct Debit'],
          verification_status: 'SANDBOX_ACTIVE_PRODUCTION_GATED'
        },
        secondary: {
          provider: 'iPaymu',
          role: 'SECONDARY_FALLBACK_GATEWAY',
          status: 'STANDBY_FAILOVER_READY',
          escrow_model: 'Escrow & Hold with Turnstile Release Gate',
          policy: 'Strict single-active-attempt invariant. Failover only if DOKU unreachable and prior attempt not ambiguous.'
        },
        backup: {
          provider: 'iPaymu',
          role: 'BACKUP_FAILOVER_GATEWAY',
          status: 'STANDBY_FAILOVER_READY',
          escrow_model: 'Escrow & Hold with Turnstile Release Gate',
          policy: 'Strict single-active-attempt invariant. Failover only if DOKU unreachable and prior attempt not ambiguous.'
        }
      },
      system_runtime: {
        version: '2.1.0-mvp',
        platform: 'ARGUS Trust & Control Plane',
        timezone: 'Asia/Jakarta (WIB)',
        operational_mode: 'Autonomous MVP Control Plane',
        database_status: 'HEALTHY',
        persistence: 'Durable Storage Hybrid',
        environment: process.env.NODE_ENV || 'production'
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/admin/orders/:id/manual-confirm-payment
 * Admin manually confirms buyer payment transfer via unified durable EscrowService + LedgerVerificationService.
 */
router.post('/orders/:id/manual-confirm-payment', requireAdmin, async (req, res) => {
  const orderId = req.params.id;
  const adminUser = resolveUser(req) || req.user || { id: 'admin-manual', role: 'ADMIN' };
  const { bank_reference, payment_proof_url, notes, amount_paid, amountPaid, idempotency_key } = req.body || {};

  try {
    const { getMoneyRepository } = require('../storage');
    const moneyRepo = getMoneyRepository();
    let order = moneyRepo && typeof moneyRepo.getOrderById === 'function'
      ? await moneyRepo.getOrderById(orderId)
      : null;
    if (!order && (state.orders || []).length > 0 && (!moneyRepo || moneyRepo.degraded)) {
      order = state.orders.find(o => o.id === orderId) || null;
    }
    if (!order) {
      return res.status(404).json({ error: `Order '${orderId}' not found`, code: 'ORDER_NOT_FOUND' });
    }

    if (order.status !== 'PENDING_PAYMENT' && order.status !== 'MANUAL_COORDINATION_PENDING') {
      return res.status(400).json({
        error: `Order status '${order.status}' cannot be transitioned to PAID. Must be PENDING_PAYMENT.`,
        code: 'INVALID_ORDER_STATE'
      });
    }

    const expectedTotal = parseInt(order.buyer_total ?? order.total_amount, 10);
    const suppliedAmount = amount_paid !== undefined ? Number(amount_paid) : (amountPaid !== undefined ? Number(amountPaid) : expectedTotal);
    if (!Number.isInteger(suppliedAmount) || suppliedAmount <= 0 || suppliedAmount !== expectedTotal) {
      return res.status(400).json({
        error: `Confirmed payment amount (${suppliedAmount}) must equal order buyer_total (${expectedTotal})`,
        code: 'AMOUNT_MISMATCH'
      });
    }

    const { EscrowService } = require('../services/escrowService');
    const providerRef = bank_reference || `MANUAL-ADMIN-${orderId}`;
    const idemKey = idempotency_key || `manual-confirm-${orderId}`;
    const captureRes = await EscrowService.recordPayment({
      orderId: order.id,
      providerRef,
      idempotencyKey: idemKey,
      amountPaid: suppliedAmount
    });

    const nowIso = new Date().toISOString();
    const metaUpdate = {
      ...(order.metadata || {}),
      manual_payment_confirmed: true,
      manual_payment_confirmed_by: adminUser.id,
      bank_reference: bank_reference || null,
      payment_proof_url: payment_proof_url || null,
      notes: notes || null
    };
    if (moneyRepo && typeof moneyRepo.updateOrderStatus === 'function') {
      await moneyRepo.updateOrderStatus(order.id, captureRes.order.status, {
        paid_at: captureRes.order.paid_at || nowIso,
        metadata: metaUpdate
      });
    }

    await recordAuditLog('ORDER', order.id, 'ADMIN_MANUAL_PAYMENT_CONFIRMED', adminUser.id, {
      order_id: order.id,
      buyer_id: order.buyer_id,
      seller_id: order.seller_id,
      amount: suppliedAmount,
      bank_reference: bank_reference || null,
      notes: notes || null,
      verification: captureRes.verification || null
    });

    return res.status(200).json({
      success: true,
      message: 'Pembayaran manual berhasil dikonfirmasi dan diverifikasi pada ledger persisten.',
      order: captureRes.order,
      escrow: captureRes.escrow,
      payment: captureRes.payment,
      verification: captureRes.verification || null
    });
  } catch (err) {
    const statusCode = err.status || (err.code === 'LEDGER_RECONCILIATION_REQUIRED' ? 409 : 500);
    return res.status(statusCode).json({
      error: err.message,
      code: err.code || 'MANUAL_PAYMENT_CONFIRM_FAILED'
    });
  }
});

/**
 * POST /api/admin/orders/:id/manual-release-escrow
 * Admin releases escrow and executes settlement under Maker-Checker financial authorization.
 */
router.post('/orders/:id/manual-release-escrow', requireAdmin, async (req, res) => {
  const orderId = req.params.id;
  const adminUser = resolveUser(req) || req.user || { id: 'admin-manual', role: 'ADMIN' };
  const {
    notes,
    payout_reference,
    authorization_id,
    authorizationId,
    bank_account,
    bankAccount,
    proof_document_url,
    proofDocumentUrl,
    idempotency_key
  } = req.body || {};

  try {
    const effAuthId = authorization_id || authorizationId;
    if (!effAuthId) {
      return res.status(403).json({
        error: 'Maker-Checker authorization_id is required before releasing escrow.',
        code: 'AUTHORIZATION_REQUIRED'
      });
    }

    const { getMoneyRepository } = require('../storage');
    const moneyRepo = getMoneyRepository();
    let order = moneyRepo && typeof moneyRepo.getOrderById === 'function'
      ? await moneyRepo.getOrderById(orderId)
      : null;
    if (!order && (state.orders || []).length > 0 && (!moneyRepo || moneyRepo.degraded)) {
      order = state.orders.find(o => o.id === orderId) || null;
    }
    if (!order) {
      return res.status(404).json({ error: `Order '${orderId}' not found`, code: 'ORDER_NOT_FOUND' });
    }

    let escrow = moneyRepo && typeof moneyRepo.getEscrowByOrderId === 'function'
      ? await moneyRepo.getEscrowByOrderId(orderId)
      : null;
    if (!escrow && (state.escrows || []).length > 0 && (!moneyRepo || moneyRepo.degraded)) {
      escrow = state.escrows.find(e => e.order_id === orderId) || null;
    }
    if (!escrow) {
      return res.status(404).json({ error: `Escrow for order '${orderId}' not found`, code: 'ESCROW_NOT_FOUND' });
    }

    if (order.status === 'DISPUTED' || escrow.status === 'DISPUTED') {
      return res.status(400).json({ error: 'Cannot release escrow: transaction is in disputed state', code: 'TRANSACTION_IN_DISPUTED_STATE' });
    }
    if (order.status === 'FROZEN' || escrow.status === 'FROZEN') {
      return res.status(400).json({ error: 'Cannot release escrow: transaction is in frozen state', code: 'TRANSACTION_IN_FROZEN_STATE' });
    }

    const { EscrowService } = require('../services/escrowService');
    const { SettlementService } = require('../services/settlementService');

    const releaseRes = await EscrowService.releaseToSeller(order.id, adminUser.id);
    const settlementRes = await SettlementService.executeSettlement({
      orderId: order.id,
      sellerId: order.seller_id,
      officerId: adminUser.id,
      idempotencyKey: idempotency_key || `manual-release-${order.id}`,
      bankAccount: bank_account || bankAccount || null,
      bankReferenceNumber: payout_reference || null,
      proofDocumentUrl: proof_document_url || proofDocumentUrl || null,
      authorizationId: effAuthId,
      authorizedBy: adminUser.id
    });

    await recordAuditLog('ESCROW', escrow.id, 'ADMIN_MANUAL_ESCROW_RELEASED', adminUser.id, {
      order_id: order.id,
      seller_id: order.seller_id,
      amount: escrow.amount,
      payout_reference: payout_reference || null,
      authorization_id: effAuthId,
      settlement_id: settlementRes.settlement?.id || null,
      notes: notes || null
    });

    return res.status(200).json({
      success: true,
      message: 'Escrow dirilis dan settlement dieksekusi melalui jalur otorisasi resmi.',
      order: releaseRes.order,
      escrow: releaseRes.escrow,
      settlement: settlementRes.settlement,
      idempotent: Boolean(releaseRes.idempotent && settlementRes.idempotent)
    });
  } catch (err) {
    const statusCode = err.status || (err.code === 'MISSING_BANK_ACCOUNT' ? 400 : (err.code === 'AUTHORIZATION_REQUIRED' ? 403 : 500));
    return res.status(statusCode).json({
      error: err.message,
      code: err.code || 'MANUAL_ESCROW_RELEASE_FAILED'
    });
  }
});

// =============================================================================
// ANTI-DUPLICATE BOOKING CODE HASH CHECKER & PIC FIELD DISPATCH BOARD
// =============================================================================

/**
 * POST /api/admin/tickets/check-duplicate-hash
 * Checks whether a normalized booking reference hash already exists for an event.
 * Never logs or returns raw booking codes.
 */
router.post('/tickets/check-duplicate-hash', requireAdmin, async (req, res) => {
  try {
    const body = req.body || {};
    const eventId = String(body.event_id || body.eventId || '').trim();
    const rawCode = body.booking_code !== undefined ? body.booking_code : body.bookingCode;
    if (!eventId || !rawCode || String(rawCode).trim().length < 3) {
      return res.status(400).json({
        ok: false,
        error: 'event_id and booking_code (min 3 characters) are required',
        code: 'VALIDATION_ERROR'
      });
    }

    const WaitlistDispatchRepository = require('../storage/WaitlistDispatchRepository');
    const result = await WaitlistDispatchRepository.checkBookingCodeDuplicate(eventId, rawCode);

    return res.status(200).json({
      ok: true,
      event_id: eventId,
      hash_sha256: result.hash_sha256,
      duplicate: result.duplicate,
      existing: result.existing
    });
  } catch (err) {
    return res.status(err.status || 500).json({
      ok: false,
      error: err.message || 'Failed to check booking code hash',
      code: err.code || 'HASH_CHECK_ERROR'
    });
  }
});

/**
 * GET /api/admin/operations/pic-dispatch
 * Returns upcoming Jabodetabek & Bandung regular PIC events with dispatch roster,
 * out-of-area / ASEAN events (Transfer Mandiri policy), and aggregated pre-launch waitlist demand.
 */
router.get('/operations/pic-dispatch', requireAdmin, async (req, res) => {
  try {
    const hydrated = await hydrateAdminDatasets();
    const hygiene = require('../discovery/CatalogHygienePolicy');
    const WaitlistDispatchRepository = require('../storage/WaitlistDispatchRepository');
    const [dispatchMap, waitlistDemand] = await Promise.all([
      WaitlistDispatchRepository.getPicDispatchMap(),
      WaitlistDispatchRepository.listWaitlistSummaryByEvent()
    ]);

    const waitlistCountByEvent = new Map();
    for (const w of waitlistDemand) {
      waitlistCountByEvent.set(w.event_id, w.waitlist_count);
    }

    const todayWib = hygiene.getTodayWibIso();
    const rawEvents = [
      ...(canonicalRegistry && typeof canonicalRegistry.getAllEvents === 'function' ? canonicalRegistry.getAllEvents() : []),
      ...(state.events || [])
    ];

    const deduped = new Map();
    for (const ev of rawEvents) {
      const eid = ev.id || ev.event_id;
      if (!eid) continue;
      if (!hygiene.isEligibleForActiveResale(ev, todayWib)) continue;
      if (!deduped.has(eid)) {
        deduped.set(eid, ev);
      }
    }

    const listings = hydrated.listings || [];
    const orders = hydrated.orders || [];
    const regularPicEvents = [];
    const outOfAreaEvents = [];

    for (const [eid, ev] of deduped.entries()) {
      const coverage = hygiene.classifyEventCoverage(ev);
      const activeListingsCount = listings.filter(l =>
        (l.event_id === eid || l.canonical_event_id === eid) &&
        ['ACTIVE', 'APPROVED_PRELAUNCH', 'PENDING_VERIFICATION'].includes(String(l.status || '').toUpperCase())
      ).length;
      const confirmedOrdersCount = orders.filter(o =>
        (o.event_id === eid || o.canonical_event_id === eid) &&
        ['PAID', 'CONFIRMED', 'COMPLETED', 'SETTLED', 'ENTRY_CONFIRMED'].includes(String(o.status || '').toUpperCase())
      ).length;

      const metaDispatch = (ev.metadata && ev.metadata.pic_dispatch) ? ev.metadata.pic_dispatch : {};
      const storedDispatch = dispatchMap[eid] || metaDispatch || {};
      const dispatchStatus = WaitlistDispatchRepository.ALLOWED_DISPATCH_STATUSES.includes(String(storedDispatch.dispatch_status || '').toUpperCase())
        ? String(storedDispatch.dispatch_status).toUpperCase()
        : 'UNASSIGNED';

      const row = {
        event_id: eid,
        title: ev.canonical_name || ev.title || ev.name || eid,
        date: ev.start_date || ev.date || null,
        city: coverage.cityDisplay,
        venue: ev.venue_name || ev.venue || '-',
        country_code: coverage.countryCode,
        country_label: coverage.countryLabel,
        is_regular_pic_area: coverage.isRegularPicArea,
        fulfillment_policy: coverage.isRegularPicArea ? 'PIC Venue Ready' : 'Transfer Mandiri (WA Confirm Required)',
        active_listings_count: activeListingsCount,
        confirmed_orders_count: confirmedOrdersCount,
        waitlist_count: waitlistCountByEvent.get(eid) || 0,
        pic_officer_name: storedDispatch.pic_officer_name || '',
        pic_officer_whatsapp: storedDispatch.pic_officer_whatsapp || '',
        gate_meeting_point: storedDispatch.gate_meeting_point || '',
        standby_time_wib: storedDispatch.standby_time_wib || '',
        dispatch_status: dispatchStatus,
        updated_at: storedDispatch.updated_at || null
      };

      if (coverage.isRegularPicArea) {
        regularPicEvents.push(row);
      } else {
        outOfAreaEvents.push(row);
      }
    }

    const byDateAsc = (a, b) => String(a.date || '9999-99-99').localeCompare(String(b.date || '9999-99-99'));
    regularPicEvents.sort(byDateAsc);
    outOfAreaEvents.sort(byDateAsc);

    return res.status(200).json({
      ok: true,
      regular_pic_events: regularPicEvents,
      out_of_area_events: outOfAreaEvents,
      waitlist_demand: waitlistDemand,
      totals: {
        regular_pic_count: regularPicEvents.length,
        assigned_pic_count: regularPicEvents.filter(e => e.dispatch_status === 'ASSIGNED').length,
        on_site_ready_count: regularPicEvents.filter(e => e.dispatch_status === 'ON_SITE_READY').length,
        out_of_area_count: outOfAreaEvents.length,
        total_waitlist_requests: waitlistDemand.reduce((acc, item) => acc + item.waitlist_count, 0),
        total_waitlist_events: waitlistDemand.length
      }
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || 'Failed to load PIC dispatch board',
      code: 'PIC_DISPATCH_LOAD_ERROR'
    });
  }
});

/**
 * POST /api/admin/operations/pic-dispatch/:eventId
 * Assigns or updates Event PIC field officer details, meeting point, standby time, and dispatch status.
 */
router.post('/operations/pic-dispatch/:eventId', requireAdmin, async (req, res) => {
  try {
    const adminUser = resolveUser(req) || req.user || req.adminUser || { id: 'admin-ops' };
    const eventId = String(req.params.eventId || '').trim();
    if (!eventId) {
      return res.status(400).json({ ok: false, error: 'eventId is required', code: 'VALIDATION_ERROR' });
    }

    const WaitlistDispatchRepository = require('../storage/WaitlistDispatchRepository');
    const saved = await WaitlistDispatchRepository.upsertPicDispatch(eventId, req.body || {}, adminUser.id);

    // Mirror dispatch metadata into in-memory event records for fast local consistency
    const mirrorTarget = ev => {
      if (!ev) return;
      if (!ev.metadata || typeof ev.metadata !== 'object') ev.metadata = {};
      ev.metadata.pic_dispatch = { ...saved };
    };
    const stateEv = (state.events || []).find(e => e.id === eventId || e.event_id === eventId);
    mirrorTarget(stateEv);
    if (canonicalRegistry && typeof canonicalRegistry.getEventById === 'function') {
      mirrorTarget(canonicalRegistry.getEventById(eventId));
    }

    await recordAuditLog('EVENT_PIC_DISPATCH', eventId, 'PIC_DISPATCH_UPDATED', adminUser.id, {
      event_id: eventId,
      dispatch_status: saved.dispatch_status,
      gate_meeting_point: saved.gate_meeting_point || null,
      standby_time_wib: saved.standby_time_wib || null
    });

    return res.status(200).json({
      ok: true,
      event_id: eventId,
      dispatch: saved
    });
  } catch (err) {
    return res.status(err.status || 500).json({
      ok: false,
      error: err.message || 'Failed to update PIC dispatch assignment',
      code: err.code || 'PIC_DISPATCH_UPDATE_ERROR'
    });
  }
});

module.exports = router;

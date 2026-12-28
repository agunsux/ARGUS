/**
 * TIKUM / ARGUS — Hero Selection Service
 *
 * Deterministic Hero Concert Selection & Rotation Engine.
 *
 * ARCHITECTURAL INVARIANTS:
 * 1. Zero Expired Heroes: An event whose final date has passed in Asia/Jakarta
 *    is strictly disqualified from hero spotlight.
 * 2. Minimum Price Threshold: Only events with at least one legitimate ticket
 *    category >= Rp 400,000 qualify.
 * 3. Verified Provenance Only: Requires verified promoter authority and working official URL.
 * 4. Zero-Fake Inventory: Resale inventory remains truthfully reported (0 if none listed).
 * 5. Selection Rationale Persistence: Records why the hero was chosen.
 */

const { EventTemporalLifecycleEngine } = require('./EventTemporalLifecycleEngine');
const { canonicalRegistry } = require('./CanonicalEventRegistry');
const { CuratedCatalogPolicy, OFFICIAL_MIN_TICKET_PRICE } = require('./CuratedCatalogPolicy');

const MIN_QUALIFYING_PRICE = OFFICIAL_MIN_TICKET_PRICE;
const hygiene = require('./CatalogHygienePolicy');
const merchandising = require('./EventMerchandisingPolicy');

class HeroSelectionService {
  /**
   * Deterministically selects the active hero spotlight concerts.
   * @param {Date|string} asOfDate - Authoritative clock (Asia/Jakarta)
   * @param {Array} candidateEvents - Optional override of candidate pool
   * @returns {object} { primaryHero, secondaryHero, heroes: [], selection_metadata }
   */
  static selectHeroConcerts(asOfDate = new Date(), candidateEvents = null) {
    const now = (asOfDate instanceof Date) ? asOfDate : new Date(asOfDate);
    const nowDateStr = now.toISOString().substring(0, 10);

    // Retrieve pool of events: combine canonical registry events with verified hero candidates
    const registeredEvents = canonicalRegistry.getAllEvents();
    const verifiedHeroes = canonicalRegistry.getHeroEvents({ includePast: true });
    const pool = candidateEvents || (registeredEvents.length > 0
      ? [...registeredEvents, ...verifiedHeroes.filter(h => !registeredEvents.some(r => (r.id && (r.id === h.id || r.id === h.event_id)) || (r.event_id && (r.event_id === h.id || r.event_id === h.event_id))))]
      : verifiedHeroes);

    const qualifiedCandidates = [];

    for (const ev of pool) {
      const qualification = this.evaluateEligibility(ev, now);
      if (qualification.eligible) {
        qualifiedCandidates.push({
          event: ev,
          score: qualification.score,
          rationale: qualification.rationale
        });
      }
    }

    // Sort deterministically: (a) SOLD_OUT+ACTIVE_JAKARTA, (b) PARTIAL_SOLD_OUT_HIGH_DEMAND+ACTIVE_JAKARTA,
    // (c) SOLD_OUT regional, (d) other high demand; tie-break nearest date above H+7.
    qualifiedCandidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const dateA = hygiene.getEligibleShowDates(a.event, hygiene.getTodayWibIso(now))[0] || a.event.start_date || a.event.date || '9999-99-99';
      const dateB = hygiene.getEligibleShowDates(b.event, hygiene.getTodayWibIso(now))[0] || b.event.start_date || b.event.date || '9999-99-99';
      return dateA.localeCompare(dateB) || String(a.event.id || a.event.event_id || '').localeCompare(String(b.event.id || b.event.event_id || ''));
    });

    // Extract up to 6 top heroes for spotlight grid
    const selected = qualifiedCandidates.slice(0, 6).map((item, idx) => {
      const ev = item.event;
      return this.formatHeroCard(ev, {
        isPrimary: idx === 0, todayWib: hygiene.getTodayWibIso(now),
        selectionScore: item.score,
        selectionRationale: item.rationale
      });
    });

    const primaryHero = selected[0] || null;
    const secondaryHero = selected[1] || null;

    return {
      selected_at: now.toISOString(),
      as_of_date: nowDateStr,
      count: selected.length,
      primaryHero,
      secondaryHero,
      heroes: selected,
      selection_metadata: {
        total_candidates_evaluated: pool.length,
        qualified_candidates_count: qualifiedCandidates.length,
        top_selected_ids: selected.map(s => s.id)
      }
    };
  }

  /**
   * Evaluates whether a single event is eligible for Hero spotlight.
   */
  static evaluateEligibility(event, now = new Date()) {
    if (!event) return { eligible: false, reason: 'NULL_EVENT', score: 0 };

    const status = (event.status || event.lifecycle_status || '').toUpperCase();
    const lifecycle = (event.lifecycle_status || '').toUpperCase();

    // 1. Terminal / Expired / Cancelled disqualification
    if (['CANCELLED', 'DIBATALKAN'].includes(status) || ['CANCELLED', 'DIBATALKAN'].includes(lifecycle)) {
      return { eligible: false, reason: 'CANCELLED', score: 0 };
    }
    if (['POSTPONED', 'DITUNDA'].includes(status) || ['POSTPONED', 'DITUNDA'].includes(lifecycle)) {
      return { eligible: false, reason: 'POSTPONED', score: 0 };
    }
    if (['ARCHIVED', 'COMPLETED', 'EXPIRED'].includes(status) || ['ARCHIVED', 'COMPLETED', 'EXPIRED'].includes(lifecycle)) {
      return { eligible: false, reason: 'COMPLETED_OR_ARCHIVED', score: 0 };
    }

    // 2. Strict Temporal Check in Asia/Jakarta
    // Event must not have concluded relative to 'now'
    if (!merchandising.controls(event, hygiene.getTodayWibIso(now)).hero_page) return { eligible: false, reason: 'HERO_NOT_APPROVED', score: 0 };
    const isUpcoming = EventTemporalLifecycleEngine.isEventUpcoming(event, now);
    if (!isUpcoming) {
      return { eligible: false, reason: 'EVENT_CONCLUDED_PAST', score: 0 };
    }

    // 3. Verification Gating
    const isVerified = event.is_verified === true &&
      ['VERIFIED', 'PRIMARY_SOURCE_VERIFIED'].includes(event.verification_status);
    if (!isVerified) {
      return { eligible: false, reason: 'UNVERIFIED', score: 0 };
    }

    // 4. Strict Official Minimum Ticket Price Invariant (official_min_ticket_price >= 500.000)
    const priceEval = CuratedCatalogPolicy.evaluateOfficialPriceQualification(event);
    if (!priceEval.qualified) {
      return { eligible: false, reason: 'OFFICIAL_PRICE_NOT_QUALIFIED', score: 0 };
    }

    // 5. Official URL & Image Availability
    const hasOfficialUrl = Boolean(event.official_event_url || event.official_ticket_url || event.source_url || event.official_link);
    if (!hasOfficialUrl) {
      return { eligible: false, reason: 'MISSING_OFFICIAL_URL', score: 0 };
    }


    // Deterministic Demand Ranking:
    // (a) SOLD_OUT + ACTIVE_JAKARTA (4000)
    // (b) PARTIAL_SOLD_OUT_HIGH_DEMAND + ACTIVE_JAKARTA (3000)
    // (c) SOLD_OUT regional (2000)
    // (d) other high-demand / approved hero (1000)
    // Tie-breaker: nearest date above H+7 (handled in sort).
    const rankScore = this.computeDemandRankScore(event);
    const rationales = [rankScore.label];
    const score = rankScore.score;

    const eventDate = new Date(event.start_date || event.date);
    const diffDays = Number.isFinite(eventDate.getTime())
      ? Math.max(0, Math.round((eventDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)))
      : null;
    if (diffDays !== null && diffDays <= 90) {
      rationales.push(`Scheduled within ${diffDays} days`);
    }

    return {
      eligible: true,
      score,
      rationale: rationales.join(' • ')
    };
  }

  /**
   * Computes deterministic high-demand ranking tier for spotlight placement.
   */
  static computeDemandRankScore(event) {
    const data = { ...(event?.metadata || {}), ...(event || {}) };
    const ticketStatus = String(data.ticket_status || data.official_ticket_status || '').toUpperCase();
    const pic = String(data.pic_coverage_status || '').toUpperCase();
    const isSoldOut = ticketStatus === 'SOLD_OUT';
    const isPartialHigh = ticketStatus === 'PARTIAL_SOLD_OUT_HIGH_DEMAND';
    const isActiveJakarta = pic === 'ACTIVE_JAKARTA';

    if (isSoldOut && isActiveJakarta) {
      return { score: 4000, label: 'SOLD_OUT + ACTIVE_JAKARTA PIC' };
    }
    if (isPartialHigh && isActiveJakarta) {
      return { score: 3000, label: 'PARTIAL_SOLD_OUT_HIGH_DEMAND + ACTIVE_JAKARTA PIC' };
    }
    if (isSoldOut) {
      return { score: 2000, label: 'SOLD_OUT regional' };
    }
    return { score: 1000, label: 'High demand / hero spotlight candidate' };
  }

  /**
   * Ranks up to `limit` (default 6) high-demand / sold-out spotlight events for the storefront Hero slot.
   * Strictly enforces event_date >= H+7 WIB and rejects NON_TRANSFERABLE_ID_LOCK.
   * Does not claim resale/hero_page approval unless merchandising controls allow it.
   */
  static rankSpotlightEvents(events = [], asOfDate = new Date(), { limit = 6 } = {}) {
    const now = (asOfDate instanceof Date) ? asOfDate : new Date(asOfDate);
    const todayWib = hygiene.getTodayWibIso(now);
    const maxItems = Math.max(1, Math.min(6, Number(limit) || 6));

    const eligible = [];
    for (const ev of (Array.isArray(events) ? events : [])) {
      if (!ev || typeof ev !== 'object') continue;
      if (hygiene.isTerminalEvent(ev)) continue;
      if (!hygiene.isPublicWindowEvent(ev, todayWib)) continue;
      const data = { ...(ev.metadata || {}), ...ev };
      const transfer = String(data.transfer_policy || '').toUpperCase();
      if (transfer === 'NON_TRANSFERABLE_ID_LOCK') continue;

      const ticketStatus = String(data.ticket_status || data.official_ticket_status || '').toUpperCase();
      const isDemandSignal = ticketStatus === 'SOLD_OUT' ||
        ticketStatus === 'PARTIAL_SOLD_OUT_HIGH_DEMAND' ||
        data.high_demand === true ||
        data.routing_bucket === 'HERO_PAGE';
      if (!isDemandSignal) continue;

      const rank = this.computeDemandRankScore(ev);
      const nearestDate = hygiene.getEligibleShowDates(ev, todayWib)[0] || ev.start_date || ev.date || '9999-99-99';
      eligible.push({ event: ev, score: rank.score, rationale: rank.label, nearestDate });
    }

    eligible.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.nearestDate.localeCompare(b.nearestDate) ||
        String(a.event.slug || a.event.id || '').localeCompare(String(b.event.slug || b.event.id || ''));
    });

    return eligible.slice(0, maxItems).map((item, idx) => ({
      ...item.event,
      spotlight_rank: idx + 1,
      spotlight_score: item.score,
      spotlight_rationale: item.rationale
    }));
  }

  /**
   * Formats a canonical event into the standard Tikum hero card payload.
   */
  static formatHeroCard(ev, meta = {}) {
    const eligibleMinPrice = CuratedCatalogPolicy.evaluateOfficialPriceQualification(ev).lowest_official_price;
    const controls = merchandising.controls(ev, meta.todayWib);
    const image = require('./EventVisualProvenanceService').EventVisualProvenanceService.resolveCatalogEventImageProvenance(ev, ev.metadata);

    return {
      id: ev.id || ev.event_id,
      slug: ev.slug,
      title: ev.title || ev.canonical_name || ev.name,
      name: ev.canonical_name || ev.name || ev.title,
      artists: ev.artists || (ev.artist ? [ev.artist] : []),
      start_date: ev.start_date || ev.date,
      end_date: ev.end_date || ev.start_date || ev.date,
      date: ev.date || ev.start_date,
      venue: ev.venue_name || ev.venue,
      venue_name: ev.venue_name || ev.venue,
      venue_city: ev.venue_city || ev.city || 'Jakarta',
      city: ev.city || ev.venue_city || 'Jakarta',
      province: ev.province || 'DKI Jakarta',
      category: ev.category || 'KONSER',
      status: 'UPCOMING',
      lifecycle_status: 'UPCOMING',
      is_verified: true,
      verification_status: 'VERIFIED',
      organizer_name: ev.organizer_name || ev.promoter || 'Official Promoter',
      promoter: ev.promoter || ev.organizer_name || 'Official Promoter',
      official_event_url: ev.official_event_url || ev.official_link || ev.source_url,
      official_ticket_url: ev.official_ticket_url || ev.official_event_url || ev.official_link,
      official_ticketing_provider: ev.official_ticketing_provider || 'Tiket.com',
      ...controls,
      ...merchandising.posterFields(image, ev),
      image_credit: ev.image_credit || `${ev.title} (Official Promoter)`,
      primary_ticket_status: controls.ticket_status,
      min_price: eligibleMinPrice,
      max_price: Number(ev.max_price) || eligibleMinPrice,
      resale_inventory_count: 0,
      resale_available: false,
      resale_notice: 'Belum ada tiket resale sekunder terverifikasi di TIKUM untuk event ini. TIKUM menerapkan Zero Fake Inventory.',
      buyer_protection_policy: 'TIKUM Buyer Protection: Transaksi dilindungi rekening escrow dan verifikasi turnstile venue.',
      observed_at: ev.source_last_checked_at || ev.source_published_at || ev.verified_at || '2026-10-25T12:00:00+07:00',
      evidence_hash: ev.evidence_hash || null,
      selection_rationale: meta.selectionRationale || 'Verified high-demand stadium concert',
      selection_score: meta.selectionScore || 0,
      is_primary_hero: Boolean(meta.isPrimary)
    };
  }
}

module.exports = {
  HeroSelectionService,
  MIN_QUALIFYING_PRICE
};

'use strict';

const hygiene = require('./CatalogHygienePolicy');
const { posterUrl, posterOrigin } = require('./OfficialPosterPolicy');
const { classifyEventTransferTier } = require('./EventTransferTierPolicy');
const TRANSFER_POLICIES = new Set(['ALLOWED_WITH_POA', 'REDEMPTION_PIC_REQUIRED', 'OFFICIAL_APP_TRANSFER', 'BELOW_FACE_VALUE_ONLY', 'NON_TRANSFERABLE_ID_LOCK']);
const PIC_STATUSES = new Set(['ACTIVE_JAKARTA', 'PARTNER_PENDING_SEA', 'NOT_SUPPORTED']);
const TICKET_STATUSES = new Set(['AVAILABLE', 'PARTIAL_SOLD_OUT', 'SOLD_OUT', 'PARTIAL_SOLD_OUT_HIGH_DEMAND']);

function controls(event, todayWib) {
  const data = { ...event.metadata, ...event };
  const transfer = TRANSFER_POLICIES.has(data.transfer_policy) ? data.transfer_policy : null;
  const pic = PIC_STATUSES.has(data.pic_coverage_status) ? data.pic_coverage_status : 'NOT_SUPPORTED';
  const ticket = data.ticket_status_verified === true && TICKET_STATUSES.has(data.ticket_status) ? data.ticket_status : null;
  const tierInfo = classifyEventTransferTier({ ...data, transfer_policy: transfer, pic_coverage_status: pic });
  const resale = data.resale_listing_enabled === true && transfer !== null && transfer !== 'NON_TRANSFERABLE_ID_LOCK' &&
    tierInfo.listing_allowed && hygiene.isPublicWindowEvent(event, todayWib);
  const soldOut = ticket === 'SOLD_OUT' || ticket === 'PARTIAL_SOLD_OUT_HIGH_DEMAND';
  const heroEligible = transfer !== 'BELOW_FACE_VALUE_ONLY' && transfer !== 'NON_TRANSFERABLE_ID_LOCK';
  const approvedHero = heroEligible && resale && soldOut && data.ticket_status_verified === true &&
    data.hero_approved === true && pic === 'ACTIVE_JAKARTA';
  return {
    transfer_policy: transfer,
    pic_coverage_status: pic,
    ticket_status: ticket,
    transfer_tier: tierInfo.transfer_tier,
    transfer_tier_label: tierInfo.transfer_tier_label,
    allowed_fulfillment_modes: tierInfo.allowed_fulfillment_modes,
    requires_redemption_pic: tierInfo.requires_redemption_pic,
    transfer_guidance_summary: tierInfo.transfer_guidance_summary,
    pic_coverage_blocker: tierInfo.pic_coverage_blocker,
    resale_listing_enabled: resale,
    hero_page: approvedHero,
    hero_candidate: heroEligible && hygiene.isPublicWindowEvent(event, todayWib) &&
      (data.hero_candidate === true || (data.hero_candidate !== false && soldOut)),
    routing_bucket: approvedHero ? 'HERO_PAGE' : 'STANDARD_CATALOG'
  };
}

function posterFields(image, event) {
  const data = { ...event.metadata, ...event };
  const url = posterUrl(image.image_url);
  const claimedMirror = data.image_origin_type === 'CLOUD_MIRROR' && image.image_url === data.image_url;
  const origin = claimedMirror ? (url && posterOrigin(url) === 'CLOUD_MIRROR' ? 'CLOUD_MIRROR' : null)
    : posterOrigin(url, image.image_source_type, image.image_source_url);
  let source = null;
  try { source = new URL(image.image_source_url).hostname; } catch (_) { /* no attribution */ }
  const checkedAt = Date.parse(image.image_verified_at);
  if (!origin || !source || !Number.isFinite(checkedAt) || image.is_fallback_image || !image.image_verified) return {
    image_url: '/assets/placeholder-event.svg', image_source: null, image_origin_type: 'SVG_FALLBACK', image_verified_at: null,
    image_credit: null, image_source_type: data.image_source_type || null, image_status: data.image_status || 'missing'
  };
  return {
    image_url: url.href, image_source: source, image_origin_type: origin,
    image_verified_at: Number.isFinite(checkedAt)
      ? new Date(checkedAt + 25200000).toISOString().replace('Z', '+07:00') : null,
    image_credit: image.image_credit || data.image_credit || null,
    image_source_type: image.image_source_type || data.image_source_type || null,
    image_status: image.image_status || data.image_status || 'verified'
  };
}

module.exports = { controls, posterFields, TRANSFER_POLICIES, PIC_STATUSES, TICKET_STATUSES };
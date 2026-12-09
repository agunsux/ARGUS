'use strict';

const hygiene = require('./CatalogHygienePolicy');
const TRANSFER_POLICIES = new Set(['ALLOWED_WITH_POA', 'OFFICIAL_APP_TRANSFER', 'BELOW_FACE_VALUE_ONLY', 'NON_TRANSFERABLE_ID_LOCK']);
const PIC_STATUSES = new Set(['ACTIVE_JAKARTA', 'PARTNER_PENDING_SEA', 'NOT_SUPPORTED']);
const TICKET_STATUSES = new Set(['AVAILABLE', 'PARTIAL_SOLD_OUT', 'SOLD_OUT', 'PARTIAL_SOLD_OUT_HIGH_DEMAND']);

function controls(event, todayWib) {
  const data = { ...event.metadata, ...event };
  const transfer = TRANSFER_POLICIES.has(data.transfer_policy) ? data.transfer_policy : null;
  const pic = PIC_STATUSES.has(data.pic_coverage_status) ? data.pic_coverage_status : 'NOT_SUPPORTED';
  const ticket = data.ticket_status_verified === true && TICKET_STATUSES.has(data.ticket_status) ? data.ticket_status : null;
  const resale = data.resale_listing_enabled === true && transfer !== null && transfer !== 'NON_TRANSFERABLE_ID_LOCK' &&
    hygiene.isPublicWindowEvent(event, todayWib);
  const soldOut = ticket === 'SOLD_OUT' || ticket === 'PARTIAL_SOLD_OUT_HIGH_DEMAND';
  const approvedHero = resale && soldOut && data.ticket_status_verified === true &&
    data.hero_approved === true && pic === 'ACTIVE_JAKARTA';
  return {
    transfer_policy: transfer,
    pic_coverage_status: pic,
    ticket_status: ticket,
    resale_listing_enabled: resale,
    hero_page: approvedHero,
    hero_candidate: soldOut && data.ticket_status_verified === true && hygiene.isPublicWindowEvent(event, todayWib) &&
      transfer !== 'NON_TRANSFERABLE_ID_LOCK',
    routing_bucket: approvedHero ? 'HERO_PAGE' : 'STANDARD_CATALOG'
  };
}

function posterFields(image, event) {
  const data = { ...event.metadata, ...event };
  const fallback = !image.image_url?.startsWith('https://') || image.is_fallback_image || !image.image_verified;
  const sameImage = image.image_url === data.image_url;
  const origin = sameImage && data.image_origin_type === 'CLOUD_MIRROR' && /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\//i.test(image.image_url) ? 'CLOUD_MIRROR'
    : /PROMOTER|ORGANIZER/.test(image.image_source_type || '') ? 'OFFICIAL_PROMOTER'
      : /TICKETING/.test(image.image_source_type || '') ? 'PRIMARY_TICKETING' : 'SVG_FALLBACK';
  let source = null;
  try { source = new URL(image.image_source_url).hostname; } catch (_) { /* no attribution */ }
  const checkedAt = Date.parse(image.image_verified_at);
  if (fallback || origin === 'SVG_FALLBACK' || !source || !Number.isFinite(checkedAt)) return {
    image_url: '/assets/placeholder-event.svg', image_source: null, image_origin_type: 'SVG_FALLBACK', image_verified_at: null
  };
  return {
    image_url: image.image_url, image_source: source, image_origin_type: origin,
    image_verified_at: Number.isFinite(checkedAt)
      ? new Date(checkedAt + 25200000).toISOString().replace('Z', '+07:00') : null
  };
}

module.exports = { controls, posterFields, TRANSFER_POLICIES, PIC_STATUSES, TICKET_STATUSES };
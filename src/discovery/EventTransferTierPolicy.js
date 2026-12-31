'use strict';

const picCoverage = require('../../public/js/pic-coverage');

const TRANSFER_TIERS = Object.freeze({
  GREEN_OFFICIAL_TRANSFER: 'GREEN_OFFICIAL_TRANSFER',
  YELLOW_REDEMPTION_PIC_REQUIRED: 'YELLOW_REDEMPTION_PIC_REQUIRED',
  RED_NON_TRANSFERABLE_BLOCKED: 'RED_NON_TRANSFERABLE_BLOCKED',
  UNKNOWN_REVIEW_HOLD: 'UNKNOWN_REVIEW_HOLD'
});

const TIER_LABELS_ID = Object.freeze({
  [TRANSFER_TIERS.GREEN_OFFICIAL_TRANSFER]: 'Hijau — Transfer Resmi / Aman',
  [TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED]: 'Kuning — Wajib PIC di Loket Penukaran',
  [TRANSFER_TIERS.RED_NON_TRANSFERABLE_BLOCKED]: 'Merah — Tidak Dapat Dipindahtangankan',
  [TRANSFER_TIERS.UNKNOWN_REVIEW_HOLD]: 'Dalam Tinjauan Aturan'
});

const TIER_GUIDANCE_ID = Object.freeze({
  [TRANSFER_TIERS.GREEN_OFFICIAL_TRANSFER]:
    'Event mendukung transfer resmi atau skema aman di bawah harga resmi. Transfer Mandiri tersedia secara default, dan opsi PIC Loket bersifat opsional di Jabodetabek & Bandung.',
  [TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED]:
    'Event memerlukan penukaran e-voucher menjadi wristband di loket resmi promotor. Wajib didampingi PIC TIKUM (Redemption-Window Lock) — scan KTP penjual tidak dibagikan ke pembeli.',
  [TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED + '_OUT_OF_AREA']:
    'Event memerlukan pendampingan PIC di loket penukaran resmi, namun lokasi berada di luar cakupan reguler PIC (Jabodetabek & Bandung). Listing ditahan sampai cakupan PIC tersedia.',
  [TRANSFER_TIERS.RED_NON_TRANSFERABLE_BLOCKED]:
    'Tiket terikat KTP/biometrik ketat sesuai syarat promotor (NON_TRANSFERABLE_ID_LOCK). Listing dan transaksi diblokir demi melindungi pembeli.',
  [TRANSFER_TIERS.UNKNOWN_REVIEW_HOLD]:
    'Aturan transfer atau penukaran dari promotor belum terverifikasi dari sumber primer. Listing ditahan sementara (fail-closed) sampai tinjauan admin selesai.'
});

const NORMALIZED_FULFILLMENT_MAP = Object.freeze({
  SELLER_MANAGED: 'SELLER_MANAGED',
  SELF_TRANSFER: 'SELLER_MANAGED',
  TIKUM_VENUE_PIC: 'TIKUM_VENUE_PIC',
  VENUE_PIC: 'TIKUM_VENUE_PIC',
  REDEMPTION_PIC_ASSIST: 'TIKUM_VENUE_PIC'
});

function normalizeFulfillmentMode(rawMode) {
  if (typeof rawMode !== 'string') return null;
  const upper = rawMode.trim().toUpperCase();
  return NORMALIZED_FULFILLMENT_MAP[upper] || null;
}

function isWithinPicCoverage(event = {}) {
  const data = { ...(event?.metadata || {}), ...event };
  if (String(data.pic_coverage_status || '').toUpperCase() === 'ACTIVE_JAKARTA') {
    return true;
  }
  return picCoverage.isRegularPicArea(data);
}

/**
 * Deterministic single-source-of-truth classification into 4 event transfer tiers:
 * - GREEN_OFFICIAL_TRANSFER
 * - YELLOW_REDEMPTION_PIC_REQUIRED
 * - RED_NON_TRANSFERABLE_BLOCKED
 * - UNKNOWN_REVIEW_HOLD (fail-closed default when primary rules are unverified)
 *
 * @param {object} event
 * @returns {object}
 */
function classifyEventTransferTier(event = {}) {
  const data = { ...(event?.metadata || {}), ...event };
  const rawPolicy = String(data.transfer_policy || '').trim().toUpperCase();
  const explicitTier = String(data.transfer_tier || '').trim().toUpperCase();
  const picReady = isWithinPicCoverage(data);

  let tier = TRANSFER_TIERS.UNKNOWN_REVIEW_HOLD;

  if (
    rawPolicy === 'NON_TRANSFERABLE_ID_LOCK' ||
    explicitTier === TRANSFER_TIERS.RED_NON_TRANSFERABLE_BLOCKED
  ) {
    tier = TRANSFER_TIERS.RED_NON_TRANSFERABLE_BLOCKED;
  } else if (
    rawPolicy === 'ALLOWED_WITH_POA' ||
    rawPolicy === 'REDEMPTION_PIC_REQUIRED' ||
    explicitTier === TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED
  ) {
    tier = TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED;
  } else if (
    rawPolicy === 'OFFICIAL_APP_TRANSFER' ||
    rawPolicy === 'BELOW_FACE_VALUE_ONLY' ||
    explicitTier === TRANSFER_TIERS.GREEN_OFFICIAL_TRANSFER
  ) {
    tier = TRANSFER_TIERS.GREEN_OFFICIAL_TRANSFER;
  } else {
    tier = TRANSFER_TIERS.UNKNOWN_REVIEW_HOLD;
  }

  let allowedModes = [];
  let requiresRedemptionPic = false;
  let picCoverageBlocker = null;
  let guidanceSummary = TIER_GUIDANCE_ID[tier];

  if (tier === TRANSFER_TIERS.GREEN_OFFICIAL_TRANSFER) {
    allowedModes = picReady
      ? ['SELF_TRANSFER', 'REDEMPTION_PIC_ASSIST']
      : ['SELF_TRANSFER'];
    requiresRedemptionPic = false;
  } else if (tier === TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED) {
    requiresRedemptionPic = true;
    if (picReady) {
      allowedModes = ['REDEMPTION_PIC_ASSIST'];
      picCoverageBlocker = null;
    } else {
      allowedModes = [];
      picCoverageBlocker = 'PIC_COVERAGE_REQUIRED';
      guidanceSummary = TIER_GUIDANCE_ID[TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED + '_OUT_OF_AREA'];
    }
  } else {
    allowedModes = [];
    requiresRedemptionPic = false;
  }

  return Object.freeze({
    transfer_tier: tier,
    transfer_tier_label: TIER_LABELS_ID[tier],
    allowed_fulfillment_modes: Object.freeze(allowedModes),
    requires_redemption_pic: requiresRedemptionPic,
    transfer_guidance_summary: guidanceSummary,
    pic_coverage_blocker: picCoverageBlocker,
    listing_allowed: allowedModes.length > 0
  });
}

/**
 * Validates whether a requested fulfillment mode is permitted for an event's transfer tier.
 * Returns { allowed: true, canonical_fulfillment, classification } or { allowed: false, status, code, error, classification }.
 */
function validateListingFulfillmentForEvent(event, requestedFulfillment) {
  const classification = classifyEventTransferTier(event);
  const canonicalFulfillment = normalizeFulfillmentMode(requestedFulfillment);

  if (!canonicalFulfillment) {
    return {
      allowed: false,
      status: 400,
      code: 'INVALID_FULFILLMENT_TYPE',
      error: "Mode serah terima tidak valid. Gunakan 'SELLER_MANAGED'/'SELF_TRANSFER' atau 'TIKUM_VENUE_PIC'/'REDEMPTION_PIC_ASSIST'.",
      classification
    };
  }

  if (classification.transfer_tier === TRANSFER_TIERS.RED_NON_TRANSFERABLE_BLOCKED) {
    return {
      allowed: false,
      status: 422,
      code: 'EVENT_NON_TRANSFERABLE_BLOCKED',
      error: 'Event ini berstatus Merah (NON_TRANSFERABLE_ID_LOCK) dan tidak dapat dipindahtangankan sesuai aturan promotor.',
      classification
    };
  }

  if (classification.transfer_tier === TRANSFER_TIERS.UNKNOWN_REVIEW_HOLD) {
    return {
      allowed: false,
      status: 422,
      code: 'EVENT_TRANSFER_POLICY_UNKNOWN',
      error: 'Aturan transfer event ini masih dalam tinjauan (fail-closed). Listing belum dapat dibuka sampai dikonfirmasi admin.',
      classification
    };
  }

  if (classification.transfer_tier === TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED) {
    if (classification.pic_coverage_blocker === 'PIC_COVERAGE_REQUIRED') {
      return {
        allowed: false,
        status: 422,
        code: 'PIC_COVERAGE_REQUIRED',
        error: 'Event Kuning-Loket wajib didampingi PIC di loket penukaran, namun lokasi di luar cakupan reguler PIC (Jabodetabek & Bandung).',
        classification
      };
    }
    if (canonicalFulfillment !== 'TIKUM_VENUE_PIC') {
      return {
        allowed: false,
        status: 422,
        code: 'REDEMPTION_PIC_REQUIRED',
        error: 'Event Kuning-Loket wajib menggunakan Pendampingan PIC di Loket Penukaran (REDEMPTION_PIC_ASSIST / TIKUM_VENUE_PIC). Transfer mandiri tanpa PIC ditolak untuk mencegah e-voucher ganda.',
        classification
      };
    }
  }

  return {
    allowed: true,
    canonical_fulfillment: canonicalFulfillment,
    classification
  };
}

module.exports = {
  TRANSFER_TIERS,
  TIER_LABELS_ID,
  TIER_GUIDANCE_ID,
  normalizeFulfillmentMode,
  isWithinPicCoverage,
  classifyEventTransferTier,
  validateListingFulfillmentForEvent
};

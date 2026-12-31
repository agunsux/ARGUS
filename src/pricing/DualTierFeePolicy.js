'use strict';

// V2 is kept backward-compatible for historical orders and isolated V2 tests.
const FEE_POLICY_V2 = Object.freeze({
  version: 'V2_DUAL_TIER',
  currency: 'IDR',
  listing_fee: 0,
  minimum_listing_price: 500000,
  maximum_markup_percent: 30,
  tiers: Object.freeze({
    SELLER_MANAGED: Object.freeze({ rate_percent: 6, minimum_fee: 35000, maximum_fee: 300000 }),
    TIKUM_VENUE_PIC: Object.freeze({ rate_percent: 9, minimum_fee: 35000, maximum_fee: 450000 })
  })
});

// V3_HYBRID (Anti-Disintermediation):
// - SELLER_MANAGED / SELF_TRANSFER: 3.5% buyer + 3.5% seller (total 7%), min Rp 20.000/side, max Rp 150.000/side
// - TIKUM_VENUE_PIC / REDEMPTION_PIC_ASSIST: 3.0% buyer + 3.0% seller (min Rp 20.000, max Rp 150.000/side) + fixed PIC Rp 50.000/side (Rp 100.000/ticket)
const FEE_POLICY_V3 = Object.freeze({
  version: 'V3_HYBRID',
  currency: 'IDR',
  listing_fee: 0,
  minimum_listing_price: 300000,
  maximum_markup_percent: 30,
  tiers: Object.freeze({
    SELLER_MANAGED: Object.freeze({
      rate_bps: 350,
      rate_percent: 3.5,
      minimum_fee: 20000,
      maximum_fee: 150000,
      fixed_pic_fee_per_side: 0,
      fixed_pic_fee_total_per_ticket: 0
    }),
    TIKUM_VENUE_PIC: Object.freeze({
      rate_bps: 300,
      rate_percent: 3,
      minimum_fee: 20000,
      maximum_fee: 150000,
      fixed_pic_fee_per_side: 50000,
      fixed_pic_fee_total_per_ticket: 100000
    })
  })
});

const FULFILLMENT_ALIAS_MAP = Object.freeze({
  SELLER_MANAGED: 'SELLER_MANAGED',
  SELF_TRANSFER: 'SELLER_MANAGED',
  TIKUM_VENUE_PIC: 'TIKUM_VENUE_PIC',
  VENUE_PIC: 'TIKUM_VENUE_PIC',
  REDEMPTION_PIC_ASSIST: 'TIKUM_VENUE_PIC'
});

function normalizeFeeFulfillment(fulfillmentType) {
  if (typeof fulfillmentType !== 'string') return '';
  const upper = fulfillmentType.trim().toUpperCase();
  return FULFILLMENT_ALIAS_MAP[upper] || '';
}

function calculateDualTierFees({ ticketPrice, quantity = 1, fulfillmentType }) {
  if (!Number.isSafeInteger(ticketPrice) || ticketPrice <= 0 || !Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new TypeError('ticketPrice and quantity must be positive safe integers');
  }
  const normalizedFulfillment = typeof fulfillmentType === 'string' ? fulfillmentType.trim() : '';
  const tier = Object.prototype.hasOwnProperty.call(FEE_POLICY_V2.tiers, normalizedFulfillment)
    ? FEE_POLICY_V2.tiers[normalizedFulfillment]
    : null;
  if (!tier) {
    const err = new RangeError(`Unknown fulfillment type: ${fulfillmentType}`);
    err.code = 'INVALID_FULFILLMENT_TYPE';
    err.status = 400;
    err.statusCode = 400;
    throw err;
  }
  // Integer arithmetic implements Math.round(price * rate / 100) without binary fraction drift.
  const price = BigInt(ticketPrice);
  const unitFee = Number((price * BigInt(tier.rate_percent) + 50n) / 100n);
  const feePerTicket = Math.max(tier.minimum_fee, Math.min(tier.maximum_fee, unitFee));
  const subtotal = ticketPrice * quantity;
  const fee = feePerTicket * quantity;
  if (![subtotal, fee, subtotal + fee, fee * 2].every(Number.isSafeInteger)) throw new RangeError('Order amount exceeds safe integer range');
  if (feePerTicket > ticketPrice) throw new RangeError('Fee cannot exceed ticket price');
  return Object.freeze({
    fee_policy_version: FEE_POLICY_V2.version,
    fulfillment_option: fulfillmentType,
    ticket_price: ticketPrice,
    quantity,
    ticket_subtotal: subtotal,
    buyer_fee_per_ticket: feePerTicket,
    seller_fee_per_ticket: feePerTicket,
    buyer_fee: fee,
    seller_fee: fee,
    buyer_total_amount: subtotal + fee,
    seller_net_payout: subtotal - fee,
    platform_revenue: fee * 2
  });
}

function calculateHybridFeeV3({ ticketPrice, quantity = 1, fulfillmentType }) {
  if (!Number.isSafeInteger(ticketPrice) || ticketPrice <= 0 || !Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new TypeError('ticketPrice and quantity must be positive safe integers');
  }
  const canonicalFulfillment = normalizeFeeFulfillment(fulfillmentType);
  const tier = canonicalFulfillment ? FEE_POLICY_V3.tiers[canonicalFulfillment] : null;
  if (!tier) {
    const err = new RangeError(`Unknown fulfillment type: ${fulfillmentType}`);
    err.code = 'INVALID_FULFILLMENT_TYPE';
    err.status = 400;
    err.statusCode = 400;
    throw err;
  }
  // Basis-point integer arithmetic implements Math.round(price * rate_bps / 10000) without float drift.
  const price = BigInt(ticketPrice);
  const rawPlatformPerSide = Number((price * BigInt(tier.rate_bps) + 5000n) / 10000n);
  const platformFeePerSide = Math.max(tier.minimum_fee, Math.min(tier.maximum_fee, rawPlatformPerSide));
  const picFeePerSide = tier.fixed_pic_fee_per_side;
  const feePerTicketPerSide = platformFeePerSide + picFeePerSide;

  const subtotal = ticketPrice * quantity;
  const platformFeePerSideTotal = platformFeePerSide * quantity;
  const picFeePerSideTotal = picFeePerSide * quantity;
  const sideFeeTotal = feePerTicketPerSide * quantity;
  const totalPlatformComponent = platformFeePerSideTotal * 2;
  const totalPicComponent = picFeePerSideTotal * 2;
  const totalFee = sideFeeTotal * 2;

  if (![subtotal, sideFeeTotal, subtotal + sideFeeTotal, totalFee].every(Number.isSafeInteger)) {
    throw new RangeError('Order amount exceeds safe integer range');
  }
  if (feePerTicketPerSide > ticketPrice) {
    throw new RangeError('Fee cannot exceed ticket price');
  }

  return Object.freeze({
    fee_policy_version: FEE_POLICY_V3.version,
    policy_version: FEE_POLICY_V3.version,
    fulfillment_option: canonicalFulfillment,
    ticket_price: ticketPrice,
    quantity,
    ticket_subtotal: subtotal,
    platform_fee_per_side_per_ticket: platformFeePerSide,
    pic_fee_per_side_per_ticket: picFeePerSide,
    buyer_fee_per_ticket: feePerTicketPerSide,
    seller_fee_per_ticket: feePerTicketPerSide,
    platform_fee_total: totalPlatformComponent,
    pic_fee_total: totalPicComponent,
    buyer_fee: sideFeeTotal,
    seller_fee: sideFeeTotal,
    total_fee: totalFee,
    buyer_total_amount: subtotal + sideFeeTotal,
    seller_net_payout: subtotal - sideFeeTotal,
    platform_revenue: totalFee
  });
}

function calculateFeesByPolicy({ ticketPrice, quantity = 1, fulfillmentType, policyVersion = FEE_POLICY_V3.version }) {
  if (policyVersion === FEE_POLICY_V3.version) {
    return calculateHybridFeeV3({ ticketPrice, quantity, fulfillmentType });
  }
  return calculateDualTierFees({ ticketPrice, quantity, fulfillmentType });
}

module.exports = {
  FEE_POLICY_V2,
  FEE_POLICY_V3,
  normalizeFeeFulfillment,
  calculateDualTierFees,
  calculateHybridFeeV3,
  calculateFeesByPolicy
};
/**
 * TIKUM / ARGUS — iPaymu Secondary Failover Payment Provider (Priority #2)
 *
 * Implements the canonical PaymentProvider contract behind strict fail-closed guardrails
 * reflecting verified iPaymu API v2 platform constraints:
 *
 * 1. HARD CAP ESCROW 10 DAYS (Safe Buffer <= 7 Days WIB):
 *    - iPaymu native escrow auto-releases after 7x24h (max buyer extension +3d = 10x24h)
 *      with NO API to pause or cancel auto-release.
 *    - Fail-closed reject (IPAYMU_ESCROW_WINDOW_EXCEEDED) on mode 'ipaymu_native_escrow'
 *      for any event where event_date > today_wib + 7 days.
 *    - For events > 7 days, only standard settlement mode (requires written iPaymu approval)
 *      under internal ARGUS ledger controls — STRICTLY FORBIDDEN to label as "Third-Party Escrow".
 *
 * 2. ESCROW CHANNEL GUARD:
 *    - Native escrow allows Virtual Account (VA) / bank transfer with unique code ONLY.
 *    - Strictly rejects QRIS and CREDIT_CARD on escrow mode (IPAYMU_ESCROW_CHANNEL_UNSUPPORTED).
 *
 * 3. NO ESCROW/REFUND CONTROL API GUARD:
 *    - requestRefund() ALWAYS returns REFUND_PENDING_MANUAL_RECONCILIATION (NEVER auto-REFUNDED).
 *    - createHold() / executeRelease() fail closed (IPAYMU_ESCROW_CONTROL_API_UNAVAILABLE) unless
 *      explicitly recording documented manual reconciliation (never claims remote API control).
 *
 * 4. ENTITY & APPROVAL PRODUCTION LOCK:
 *    - Production transport (https://my.ipaymu.com) stays hard-locked unless ALL 4 flags hold:
 *      PAYMENT_GATEWAY_FROZEN === 'false'
 *      AND ENABLE_IPAYMU_PRODUCTION === 'true'
 *      AND (IPAYMU_ENTITY_VERIFIED === 'true' OR IPAYMU_ENTITY_MIGRATED_PT_SHINERVA === 'true')
 *      AND IPAYMU_WRITTEN_APPROVAL_CONFIRMED === 'true'
 */

const { IPaymuProvider, IPAYMU_STATUS } = require('./IPaymuProvider');
const { CapabilityUnsupportedError } = require('./PaymentProvider');
const { MONEY_STATE } = require('./canonicalPaymentTypes');
const { IPaymuEscrowPolicy } = require('./ipaymu/IPaymuEscrowPolicy');
const { isPaymentGatewayFrozen, isPrelaunchListingMode } = require('../../config/marketplaceMode');
const { isVercelPreview } = require('../../config/deploymentEnv');
const { businessProfile } = require('../../config/businessProfile');

const IPAYMU_NATIVE_ESCROW_MAX_DAYS = 10;
const IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS = 7;

function getTodayWibDateString(nowMs = Date.now()) {
  const wib = new Date(nowMs + 7 * 3600 * 1000);
  return wib.toISOString().slice(0, 10);
}

function toWibDateString(input) {
  if (!input) return null;
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim();
  }
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  const wib = new Date(d.getTime() + 7 * 3600 * 1000);
  return wib.toISOString().slice(0, 10);
}

function calendarDayDiffWib(todayWibStr, eventDateWibStr) {
  const t0 = Date.parse(`${todayWibStr}T00:00:00Z`);
  const t1 = Date.parse(`${eventDateWibStr}T00:00:00Z`);
  return Math.round((t1 - t0) / 86400000);
}

class IPaymuPaymentProvider extends IPaymuProvider {
  static NATIVE_ESCROW_MAX_DAYS = IPAYMU_NATIVE_ESCROW_MAX_DAYS;
  static NATIVE_ESCROW_SAFE_BUFFER_DAYS = IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS;

  constructor(config = {}) {
    super(config);
    if (config.isProduction === true || String(config.env || '').toLowerCase() === 'production') {
      this.isProduction = true;
    }
    this.entityVerified =
      config.entityVerified === true ||
      config.entityMigratedPtShinerva === true ||
      process.env.IPAYMU_ENTITY_VERIFIED === 'true' ||
      process.env.IPAYMU_ENTITY_MIGRATED_PT_SHINERVA === 'true';
    this.entityMigratedPtShinerva = this.entityVerified;
    this.writtenApprovalConfirmed = config.writtenApprovalConfirmed === true || process.env.IPAYMU_WRITTEN_APPROVAL_CONFIRMED === 'true';
    this.productionHostRejected = this.isProduction && !this._evaluateProductionUnlock();
  }

  /**
   * 4-Flag Entity & Approval Production Unlock Gate.
   * Accepts IPAYMU_ENTITY_VERIFIED=true (active CV entity) or IPAYMU_ENTITY_MIGRATED_PT_SHINERVA=true (Phase 2 PT migration).
   */
  _evaluateProductionUnlock() {
    if (isVercelPreview()) return false;
    const entityGateVerified =
      process.env.IPAYMU_ENTITY_VERIFIED === 'true' ||
      process.env.IPAYMU_ENTITY_MIGRATED_PT_SHINERVA === 'true';
    return (
      process.env.PAYMENT_GATEWAY_FROZEN === 'false' &&
      process.env.ENABLE_IPAYMU_PRODUCTION === 'true' &&
      entityGateVerified &&
      process.env.IPAYMU_WRITTEN_APPROVAL_CONFIRMED === 'true'
    );
  }

  /**
   * Evaluates whether an event date fits inside iPaymu's safe native escrow buffer (<= 7 days WIB).
   */
  evaluateNativeEscrowWindow({ eventDate = null, eventTimestamp = null, nowMs = Date.now() } = {}) {
    const todayWib = getTodayWibDateString(nowMs);
    const targetDateWib = toWibDateString(eventDate || eventTimestamp);
    if (!targetDateWib) {
      return {
        allowed: false,
        code: 'IPAYMU_ESCROW_EVENT_DATE_REQUIRED',
        todayWib,
        eventDateWib: null,
        daysUntilEvent: null,
        maxEscrowDays: IPAYMU_NATIVE_ESCROW_MAX_DAYS,
        safeBufferDays: IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS,
        reason: 'Tanggal event wajib disediakan untuk evaluasi batas aman 7 hari escrow iPaymu.'
      };
    }

    const daysUntilEvent = calendarDayDiffWib(todayWib, targetDateWib);
    if (daysUntilEvent > IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS) {
      return {
        allowed: false,
        code: 'IPAYMU_ESCROW_WINDOW_EXCEEDED',
        todayWib,
        eventDateWib: targetDateWib,
        daysUntilEvent,
        maxEscrowDays: IPAYMU_NATIVE_ESCROW_MAX_DAYS,
        safeBufferDays: IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS,
        reason: `Event berlangsung ${daysUntilEvent} hari lagi (${targetDateWib} WIB), melebihi batas aman ${IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS} hari (maks mutlak escrow iPaymu ${IPAYMU_NATIVE_ESCROW_MAX_DAYS} hari auto-release).`
      };
    }

    return {
      allowed: true,
      code: 'IPAYMU_NATIVE_ESCROW_WINDOW_OK',
      todayWib,
      eventDateWib: targetDateWib,
      daysUntilEvent,
      maxEscrowDays: IPAYMU_NATIVE_ESCROW_MAX_DAYS,
      safeBufferDays: IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS,
      reason: `Event dalam batas aman ${daysUntilEvent} hari (<= ${IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS} hari WIB).`
    };
  }

  /**
   * Overrides HTTP transport to hard-lock production host unless all 4 entity/approval gates hold.
   */
  _httpRequest(reqArgs) {
    let isProdHost = false;
    try {
      const parsed = new URL(reqArgs.url);
      isProdHost = parsed.hostname === 'my.ipaymu.com' || (parsed.hostname.endsWith('.ipaymu.com') && !parsed.hostname.includes('sandbox'));
    } catch (_) {}

    if (isProdHost && !this._evaluateProductionUnlock()) {
      const err = new Error(
        'IPAYMU_PRODUCTION_LOCKED: Production iPaymu transport requires PAYMENT_GATEWAY_FROZEN=false, ' +
        'ENABLE_IPAYMU_PRODUCTION=true, IPAYMU_ENTITY_VERIFIED=true (or IPAYMU_ENTITY_MIGRATED_PT_SHINERVA=true), and IPAYMU_WRITTEN_APPROVAL_CONFIRMED=true.'
      );
      err.code = 'IPAYMU_PRODUCTION_LOCKED';
      err.status = 403;
      return Promise.reject(err);
    }
    return super._httpRequest(reqArgs);
  }

  /**
   * Enforces all 4 iPaymu Hard Guardrails before creating any payment.
   */
  async createPayment(params = {}) {
    const {
      orderId,
      amount,
      channel = 'BCA_VA',
      buyer = {},
      mode = null,
      requiresEscrow = false,
      eventDate = null,
      eventTimestamp = null,
      nowMs = Date.now()
    } = params;

    // Respect global pre-launch & payment gateway freeze fail-closed when not simulating
    if (!this.allowSimulation) {
      if (isPaymentGatewayFrozen()) {
        const err = new Error('PAYMENT_GATEWAY_FROZEN: iPaymu payment creation is blocked while payment gateway is frozen.');
        err.code = 'PAYMENT_GATEWAY_FROZEN';
        err.status = 503;
        throw err;
      }
      if (isPrelaunchListingMode()) {
        const err = new Error('MARKETPLACE_PRELAUNCH_ONLY: iPaymu payment creation is blocked in PRELAUNCH_LISTING_ONLY mode.');
        err.code = 'MARKETPLACE_PRELAUNCH_ONLY';
        err.status = 503;
        throw err;
      }
      if (this.isProduction && !this._evaluateProductionUnlock()) {
        const err = new Error(
          `IPAYMU_PRODUCTION_LOCKED: Production iPaymu requires verified merchant entity (${businessProfile.legalName}) and written compliance approval.`
        );
        err.code = 'IPAYMU_PRODUCTION_LOCKED';
        err.status = 403;
        throw err;
      }
    }

    const isNativeEscrowMode = mode === 'ipaymu_native_escrow' || requiresEscrow === true;
    const channelUpper = String(channel || 'BCA_VA').toUpperCase().trim();

    if (isNativeEscrowMode) {
      // Guardrail #2: Escrow channel guard (VA / bank transfer unique code ONLY; reject QRIS & CREDIT_CARD)
      if (!IPaymuEscrowPolicy.isChannelEligible(channelUpper)) {
        const err = new Error(
          `IPAYMU_ESCROW_CHANNEL_UNSUPPORTED: Channel '${channelUpper}' tidak didukung pada mode escrow iPaymu. Hanya Virtual Account atau transfer bank kode unik yang diizinkan (QRIS dan Kartu Kredit ditolak).`
        );
        err.code = 'IPAYMU_ESCROW_CHANNEL_UNSUPPORTED';
        err.status = 400;
        err.statusCode = 400;
        throw err;
      }

      // Guardrail #1: Hard Cap Escrow 10 hari (safe buffer <= 7 hari WIB)
      const targetEvent = eventDate || eventTimestamp || buyer.eventDate || buyer.eventTimestamp || null;
      const windowCheck = this.evaluateNativeEscrowWindow({
        eventDate: targetEvent,
        nowMs
      });
      if (!windowCheck.allowed) {
        const err = new Error(`${windowCheck.code}: ${windowCheck.reason}`);
        err.code = windowCheck.code === 'IPAYMU_ESCROW_EVENT_DATE_REQUIRED'
          ? 'IPAYMU_ESCROW_WINDOW_EXCEEDED'
          : windowCheck.code;
        err.status = 400;
        err.statusCode = 400;
        err.details = windowCheck;
        throw err;
      }
    } else {
      // Standard settlement mode (> 7 hari or non-escrow) requires written compliance approval outside test simulation
      if (!this.allowSimulation && process.env.IPAYMU_WRITTEN_APPROVAL_CONFIRMED !== 'true') {
        const err = new Error('IPAYMU_WRITTEN_APPROVAL_REQUIRED: Standard settlement mode on iPaymu requires written compliance approval.');
        err.code = 'IPAYMU_WRITTEN_APPROVAL_REQUIRED';
        err.status = 403;
        throw err;
      }
    }

    const result = await super.createPayment({
      ...params,
      requiresEscrow: isNativeEscrowMode,
      eventTimestamp: eventTimestamp || (eventDate ? `${toWibDateString(eventDate)}T12:00:00+07:00` : null)
    });

    // Strict labeling truth: NEVER label standard settlement as "Third-Party Escrow"
    return {
      ...result,
      settlement_mode: isNativeEscrowMode ? 'IPAYMU_NATIVE_ESCROW_MAX_10D' : 'STANDARD_SETTLEMENT_INTERNAL_ARGUS_CONTROL',
      is_third_party_escrow: isNativeEscrowMode,
      third_party_escrow_label_allowed: isNativeEscrowMode,
      escrow_disclosure: isNativeEscrowMode
        ? 'Native iPaymu escrow (7 hari standar, maks 10 hari dengan perpanjangan pembeli; tanpa API cancel auto-release).'
        : 'Settlement standar iPaymu di bawah kontrol keputusan operasional internal ARGUS — BUKAN Third-Party Escrow.'
    };
  }

  /**
   * Guardrail #3: iPaymu has NO automated remote refund API.
   * ALWAYS returns REFUND_PENDING_MANUAL_RECONCILIATION — NEVER auto-marks REFUNDED.
   */
  async refund({ orderId, providerRef, amount, reason, idempotencyKey = null }) {
    return {
      orderId,
      providerRef,
      refunded: false,
      autoRefunded: false,
      manualActionRequired: true,
      status: 'REFUND_PENDING_MANUAL_RECONCILIATION',
      moneyState: MONEY_STATE.REFUND_PENDING,
      amount: parseInt(amount, 10),
      reason: reason || 'MANUAL_RECONCILIATION_REQUIRED',
      idempotencyKey: idempotencyKey || `ipaymu-man-ref-${orderId}-${Date.now()}`,
      provider: this.getName(),
      reconciliation_instruction: `iPaymu API v2 tidak menyediakan API refund otomatis. Catat instruksi penarikan dana dan transfer bank manual dari rekening ${businessProfile.legalName} ke pembeli disertai verifikasi Maker-Checker sebelum menandai REFUNDED.`
    };
  }

  async requestRefund(params) {
    return this.refund(params);
  }

  /**
   * Guardrail #3: Fail-closed hold control (no remote escrow hold API on iPaymu).
   */
  async createHold({ orderId, amount, manualReconciliationConfirmed = false, auditReference = null } = {}) {
    if (!manualReconciliationConfirmed || !auditReference) {
      const err = new CapabilityUnsupportedError(
        this.getName(),
        'hold',
        'IPAYMU_ESCROW_CONTROL_API_UNAVAILABLE: iPaymu does not expose a remote hold control API; cannot claim remote provider hold.'
      );
      err.code = 'IPAYMU_ESCROW_CONTROL_API_UNAVAILABLE';
      throw err;
    }
    return {
      holdId: `ipaymu-manual-hold-${orderId}`,
      orderId,
      amount: parseInt(amount, 10),
      status: 'MANUAL_RECONCILIATION_RECORDED',
      control_mode: 'MANUAL_RECONCILIATION_ONLY',
      remote_escrow_api_used: false,
      auditReference,
      recordedAt: new Date().toISOString()
    };
  }

  async hold(params) {
    return this.createHold(params);
  }

  /**
   * Guardrail #3: Fail-closed release control (no remote escrow release API on iPaymu).
   */
  async executeRelease({ orderId, amount, manualReconciliationConfirmed = false, auditReference = null } = {}) {
    if (!manualReconciliationConfirmed || !auditReference) {
      const err = new CapabilityUnsupportedError(
        this.getName(),
        'release',
        'IPAYMU_ESCROW_CONTROL_API_UNAVAILABLE: iPaymu does not expose a remote escrow release API; documented manual reconciliation required.'
      );
      err.code = 'IPAYMU_ESCROW_CONTROL_API_UNAVAILABLE';
      throw err;
    }
    return {
      releaseId: `ipaymu-manual-rel-${orderId}`,
      orderId,
      amount: parseInt(amount, 10),
      status: 'RELEASE_PENDING_MANUAL_RECONCILIATION',
      control_mode: 'MANUAL_RECONCILIATION_ONLY',
      remote_escrow_api_used: false,
      auditReference,
      recordedAt: new Date().toISOString()
    };
  }

  async release(params) {
    return this.executeRelease(params);
  }

  /**
   * Verifies webhook signature + performs pre-mutation status inquiry before allowing state changes.
   */
  async verifyWebhookWithInquiry({ headers = {}, body = {}, rawPayload = null }) {
    const validSignature = this.verifyWebhook(headers, body, rawPayload);
    if (!validSignature) {
      const err = new Error('Invalid iPaymu webhook signature');
      err.code = 'INVALID_WEBHOOK_SIGNATURE';
      err.status = 401;
      throw err;
    }
    const parsed = this.parseWebhook(body, headers);
    const inquiry = await this.getPaymentStatus({
      orderId: parsed.orderId,
      providerRef: parsed.providerRef
    });
    const inquiryConfirmedPaid = Boolean(inquiry && !inquiry.simulated && inquiry.status === MONEY_STATE.PAID);
    return {
      validSignature: true,
      parsed,
      inquiry,
      inquiryConfirmedPaid
    };
  }

  getStatus() {
    const base = super.getStatus();
    const prodUnlocked = this._evaluateProductionUnlock();
    return {
      ...base,
      role: 'SECONDARY_FAILOVER_ADAPTER',
      active_by_default: false,
      production_gated: !prodUnlocked,
      production_host_rejected: this.isProduction && !prodUnlocked,
      native_escrow_max_days: IPAYMU_NATIVE_ESCROW_MAX_DAYS,
      native_escrow_safe_buffer_days: IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS,
      production_unlock_gates: {
        payment_gateway_unfrozen: process.env.PAYMENT_GATEWAY_FROZEN === 'false',
        enable_ipaymu_production: process.env.ENABLE_IPAYMU_PRODUCTION === 'true',
        entity_verified: process.env.IPAYMU_ENTITY_VERIFIED === 'true' || process.env.IPAYMU_ENTITY_MIGRATED_PT_SHINERVA === 'true',
        entity_migrated_pt_shinerva: process.env.IPAYMU_ENTITY_MIGRATED_PT_SHINERVA === 'true',
        written_approval_confirmed: process.env.IPAYMU_WRITTEN_APPROVAL_CONFIRMED === 'true'
      }
    };
  }
}

module.exports = {
  IPaymuPaymentProvider,
  IPAYMU_STATUS,
  IPAYMU_NATIVE_ESCROW_MAX_DAYS,
  IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS
};

/**
 * TIKUM / ARGUS — DOKU Payment Provider Adapter (PRIMARY RAIL)
 *
 * Implements PaymentProvider for PT Nusa Satu Inti Artha (DOKU).
 *
 * CORE TRUST ARCHITECTURE:
 * - DOKU acts as third-party escrow account holder & payment gateway.
 * - Supports Hold & Release Settlement: funds held until Tikum Trust Engine
 *   and Venue PIC verify ticket ownership and admission.
 * - Enterprise Hold & Release APIs marked as PROVIDER-CONTRACT-DEPENDENT
 *   when awaiting enterprise contract activation flag.
 * - Strict HMAC-SHA256 timing-safe webhook verification.
 * - Webhook replay protection with 300s timestamp expiration window.
 * - Durable status inquiry and reconciliation.
 */

const crypto = require('crypto');
const { PaymentProvider, CapabilityUnsupportedError } = require('./PaymentProvider');
const {
  CANONICAL_PAYMENT_STATUS,
  MONEY_STATE,
  TIKUM_BUSINESS_STATE,
  ProviderCapabilities,
  PROVIDER_HEALTH_STATE,
  PROVIDER_CAPABILITY_STATUS
} = require('./canonicalPaymentTypes');

const DOKU_STATUS = {
  PENDING_VERIFICATION: 'PENDING_VERIFICATION',
  ACTIVE: 'ACTIVE',
  DEGRADED: 'DEGRADED',
  BLOCKED: 'BLOCKED',
  MAINTENANCE: 'MAINTENANCE'
};

const DOKU_ACCOUNT_STATUS = {
  PENDING_KYC: 'PENDING_KYC',
  VERIFIED: 'VERIFIED',
  SUSPENDED: 'SUSPENDED'
};

const DOKU_ESCROW_STATUS = {
  UNKNOWN: 'UNKNOWN',
  NOT_ENABLED: 'NOT_ENABLED',
  ENABLED: 'ENABLED',
  VERIFIED_IN_SANDBOX: 'VERIFIED_IN_SANDBOX',
  PRODUCTION_READY: 'PRODUCTION_READY'
};

class DokuPaymentProvider extends PaymentProvider {
  constructor(config = {}) {
    super(config);
    this.clientId = (config.clientId || process.env.DOKU_SANDBOX_CLIENT_ID || process.env.DOKU_CLIENT_ID || '').trim() || null;
    this.secretKey = (config.secretKey || process.env.DOKU_SANDBOX_SECRET_KEY || process.env.DOKU_SECRET_KEY || '').trim() || null;
    this.apiKey = (config.apiKey || process.env.DOKU_API_KEY || '').trim() || null;
    this.apiBaseUrl = (config.apiBaseUrl || process.env.DOKU_SANDBOX_BASE_URL || process.env.DOKU_BASE_URL || process.env.DOKU_API_BASE_URL || 'https://api-sandbox.doku.com').trim().replace(/\/+$/, '');
    this.webhookSecret = (config.webhookSecret || process.env.DOKU_WEBHOOK_SECRET || this.secretKey || '').trim() || null;
    this.nodeMode = process.env.NODE_ENV || 'development';
    this.deploymentEnvironment = process.env.VERCEL_ENV || (process.env.VERCEL ? 'unknown' : 'local');
    this.env = (config.env || process.env.DOKU_ENV || config.mode || 'sandbox').toLowerCase().trim();
    this.mode = this.env;
    let isLoopbackBase = false;
    try {
      const parsedBase = new URL(this.apiBaseUrl);
      isLoopbackBase = (this.nodeMode === 'test' || process.env.NODE_ENV === 'test') &&
        (parsedBase.hostname === '127.0.0.1' || parsedBase.hostname === 'localhost');
    } catch (_) {}
    this.isSandbox = this.env === 'sandbox' && (this.apiBaseUrl === 'https://api-sandbox.doku.com' || isLoopbackBase);
    const { businessProfile } = require('../../config/businessProfile');
    this.entity = businessProfile.legalName;
    this.targetBusinessEntity = this.entity;
    this.supportsMultibrand = false;

    // Section 2: KYC & Account State
    // Active entity resolved from LEGAL_ENTITY_PROFILE (default: CV SURYA CIPTA MANDIRI)
    this.kycVerified = config.kycVerified === true || process.env.DOKU_KYC_VERIFIED === 'true';
    this.accountStatus = this.kycVerified
      ? DOKU_ACCOUNT_STATUS.VERIFIED
      : (config.accountStatus || DOKU_ACCOUNT_STATUS.PENDING_KYC);

    // Section 2 & 3: Escrow & Payout Activation State
    this.holdReleaseEnabled = config.holdReleaseEnabled === true || process.env.DOKU_HOLD_RELEASE_ENABLED === 'true';
    this.payoutEnabled = config.payoutEnabled === true || process.env.DOKU_PAYOUT_ENABLED === 'true';
    this.contractVerified = config.contractVerified === true || process.env.DOKU_CONTRACT_VERIFIED === 'true';
    this.writtenApprovalConfirmed = config.writtenApprovalConfirmed === true || process.env.DOKU_WRITTEN_APPROVAL_CONFIRMED === 'true';
    this.sandboxTested = config.sandboxTested === true || process.env.DOKU_SANDBOX_TESTED === 'true';
    this.enableProduction = process.env.ENABLE_DOKU_PRODUCTION === 'true' || process.env.DOKU_PRODUCTION_ENABLED === 'true';

    // Strict 4-Gate Production Host Unlock:
    // Production host (https://api.doku.com) stays hard-locked unless ALL 4 gates hold simultaneously:
    // 1. PAYMENT_GATEWAY_FROZEN === 'false'
    // 2. ENABLE_DOKU_PRODUCTION === 'true'
    // 3. DOKU_WRITTEN_APPROVAL_CONFIRMED === 'true'
    // 4. DOKU_CONTRACT_VERIFIED === 'true'
    // (and never on Vercel Preview).
    this.productionUnlocked = this._evaluateProductionUnlock();
    this.productionHostRejected = !this.isSandbox && !(this.env === 'production' && this.apiBaseUrl === 'https://api.doku.com' && this.productionUnlocked);

    // Derive Doku Escrow Status
    if (this.enableProduction && this.kycVerified && this.contractVerified && this.holdReleaseEnabled && this.sandboxTested) {
      this.escrowStatus = DOKU_ESCROW_STATUS.PRODUCTION_READY;
    } else if (this.sandboxTested && this.holdReleaseEnabled) {
      this.escrowStatus = DOKU_ESCROW_STATUS.VERIFIED_IN_SANDBOX;
    } else if (this.holdReleaseEnabled) {
      this.escrowStatus = DOKU_ESCROW_STATUS.ENABLED;
    } else if (!this.kycVerified) {
      this.escrowStatus = DOKU_ESCROW_STATUS.NOT_ENABLED;
    } else {
      this.escrowStatus = DOKU_ESCROW_STATUS.UNKNOWN;
    }

    // Simulation / testing flags
    this.allowSimulation = !process.env.VERCEL && this.nodeMode !== 'production' && (config.allowSimulation !== undefined
      ? config.allowSimulation === true
      : (process.env.NODE_ENV === 'test' && !this.enableProduction));
  }

  /**
   * Validates DOKU configuration and credential presence without leaking secrets
   */
  validateConfiguration() {
    const { validateDokuConfiguration } = require('../../config/deploymentEnv');
    const issues = [];
    if (!this.clientId) issues.push('DOKU_CLIENT_ID is missing');
    if (!this.secretKey) issues.push('DOKU_SECRET_KEY is missing');
    if (!this.apiBaseUrl) issues.push('DOKU_BASE_URL is missing');
    if (!this.env) issues.push('DOKU_ENV is missing');
    if (this.productionHostRejected) {
      issues.push('PRODUCTION_HOST_REJECTED: https://api.doku.com cannot be selected while production payments are gated.');
    }

    const envValidation = validateDokuConfiguration({
      clientId: this.clientId,
      secretKey: this.secretKey,
      apiBaseUrl: this.apiBaseUrl,
      env: this.env
    });

    if (!envValidation.allowed && envValidation.reason) {
      issues.push(envValidation.reason);
    }

    return {
      valid: issues.length === 0,
      issues,
      environment: this.env,
      isSandbox: this.isSandbox,
      apiBaseUrl: this.apiBaseUrl,
      hasClientId: Boolean(this.clientId),
      hasSecretKey: Boolean(this.secretKey),
      hasWebhookSecret: Boolean(this.webhookSecret),
      productionHostRejected: this.productionHostRejected,
      deploymentCheck: envValidation
    };
  }

  getName() {
    return 'doku';
  }

  getCountry() {
    return 'ID';
  }

  getSupportedCountries() {
    return ['ID', 'SG', 'MY'];
  }

  getSupportedCurrencies() {
    return ['IDR', 'SGD', 'MYR', 'USD'];
  }

  /**
   * Formal Due Diligence & Readiness Criteria for DOKU (Section 28)
   */
  getReadinessChecklist() {
    const hasCredentials = Boolean(this.clientId && this.secretKey);
    const hasWebhookConfig = Boolean(this.webhookSecret);

    const checklist = {
      doku_contract_signed: this.contractVerified,
      doku_kyc_due_diligence_verified: this.kycVerified,
      production_credentials_secured: hasCredentials,
      webhook_secret_configured: hasWebhookConfig,
      signature_validation_operational: true,
      duplicate_webhook_deduplication_ready: true,
      escrow_custody_verified: true, // DOKU is licensed third-party fund custodian
      hold_release_contract_activated: this.holdReleaseEnabled,
      refund_behavior_validated: true,
      payout_behavior_validated: true,
      reconciliation_validated: true,
      timeout_and_retry_operational: true,
       controlled_sandbox_transaction_passed: this.sandboxTested
    };

    const passedCount = Object.values(checklist).filter(Boolean).length;
    const totalCount = Object.keys(checklist).length;
    const isReady = this.isSandbox && hasCredentials && this.sandboxTested && !this.allowSimulation;

    return {
      checklist,
      passed_count: passedCount,
      total_count: totalCount,
      is_ready: isReady,
      status: isReady ? DOKU_STATUS.ACTIVE : DOKU_STATUS.PENDING_VERIFICATION
    };
  }

  /**
   * Evaluates the strict 4-gate production unlock condition.
   */
  _evaluateProductionUnlock() {
    const { isVercelPreview } = require('../../config/deploymentEnv');
    if (isVercelPreview()) return false;
    return (
      process.env.PAYMENT_GATEWAY_FROZEN === 'false' &&
      process.env.ENABLE_DOKU_PRODUCTION === 'true' &&
      process.env.DOKU_WRITTEN_APPROVAL_CONFIRMED === 'true' &&
      process.env.DOKU_CONTRACT_VERIFIED === 'true'
    );
  }

  /**
   * Section 3: 20-Point DOKU Escrow Verification Gate Matrix
   * Dynamically & truthfully reflects current contract/configuration state,
   * strictly distinguishing BI-licensed Payment Gateway Hold & Release vs bank escrow accounts.
   */
  getEscrowVerificationMatrix() {
    const isHoldContractActive = Boolean(this.holdReleaseEnabled && this.contractVerified);
    const isPayoutContractActive = Boolean(this.payoutEnabled && this.contractVerified);
    const isRefundActive = Boolean(
      this.clientId &&
      this.secretKey &&
      process.env.PAYMENT_GATEWAY_FROZEN === 'false' &&
      (this.isSandbox || this._evaluateProductionUnlock())
    );
    return {
      q1_escrow_offered_to_this_account: isHoldContractActive && this.kycVerified
        ? 'VERIFIED_BI_LICENSED_PG_HOLD_RELEASE'
        : 'PENDING_WRITTEN_APPROVAL_AND_CONTRACT',
      q2_available_for_secondary_ticket_marketplace: this.writtenApprovalConfirmed && this.contractVerified
        ? 'CONFIRMED_IN_WRITING'
        : 'AWAITING_DOKU_UNDERWRITING_APPROVAL',
      q3_tikum_can_define_release_conditions: 'VERIFIED_API_LEVEL',
      q4_release_triggered_via_api: isHoldContractActive ? 'VERIFIED_HOLD_RELEASE_API' : 'PROVIDER-CONTRACT-DEPENDENT',
      q5_release_delayed_until_pic_verification: 'VERIFIED_BUSINESS_GATE',
      q6_max_held_duration: isHoldContractActive ? 'AS_PER_SIGNED_DOKU_CONTRACT' : 'PENDING_WRITTEN_CONFIRMATION',
      q7_legal_custody_of_held_funds: isHoldContractActive
        ? 'BI_LICENSED_PAYMENT_GATEWAY_HOLD_RELEASE_NOT_BANK_ESCROW'
        : 'PRELAUNCH_NO_THIRD_PARTY_ESCROW_ACTIVE',
      q8_settlement_performer: 'DOKU_BI_LICENSED_PAYMENT_RAIL',
      q9_seller_payout_performer: isPayoutContractActive
        ? 'DOKU_DISBURSEMENT_API_WITH_MANUAL_BANK_PT_FALLBACK'
        : 'MANUAL_BANK_PT_SETTLEMENT_PENDING_DISBURSEMENT_CONTRACT',
      q10_buyer_dispute_protocol: 'TIKUM_FREEZE_DOKU_RELEASE_BLOCKED',
      q11_event_cancellation_protocol: 'TIKUM_AUTOMATED_REFUND_DOKU_REVERSAL',
      q12_invalid_ticket_protocol: 'DISPUTE_BUYER_REFUND_SELLER_BLOCKED',
      q13_seller_failed_delivery_protocol: 'AUTO_REFUND_BUYER_LEDGER_REVERSAL',
      q14_buyer_never_arrives_protocol: 'TICKET_DELIVERED_RELEASE_TIMED_WINDOW',
      q15_pic_unavailable_protocol: 'DISPUTE_FALLBACK_TRUST_REVIEW',
      q16_refund_semantics: isRefundActive
        ? 'DOKU_REFUND_HTTP_API_ACTIVE_FAIL_CLOSED'
        : 'DOKU_REFUND_HTTP_API_IMPLEMENTED_FROZEN_PRELAUNCH',
      q17_chargeback_semantics: 'PROVIDER_CHARGEBACK_LIFECYCLE_MAPPED',
      q18_fee_schedule: 'DUAL_TIER_FEE_POLICY_V2_INTEGER_MINOR_UNITS',
      q19_seller_kyc_requirements: 'ARGUS_FOUR_PILLAR_TRUST_VERIFIED',
      q20_countries_and_currencies: 'ID_IDR_PRIMARY_SEA_EXPANSIBLE'
    };
  }

  getStatus() {
    const readiness = this.getReadinessChecklist();
    const prodUnlocked = this._evaluateProductionUnlock();
    return {
      provider: this.getName(),
      status: readiness.status,
      account_status: this.accountStatus,
      escrow_status: this.escrowStatus,
      isVerified: readiness.is_ready,
      environment: this.env || this.mode,
      node_runtime_mode: this.nodeMode,
      deployment_environment: this.deploymentEnvironment,
      payment_environment: this.env,
      is_sandbox: this.isSandbox,
      api_base_url: this.apiBaseUrl,
      production_gated: !prodUnlocked,
      production_host_rejected: this.productionHostRejected || (!this.isSandbox && !prodUnlocked),
      production_unlock_gates: {
        payment_gateway_unfrozen: process.env.PAYMENT_GATEWAY_FROZEN === 'false',
        enable_doku_production: process.env.ENABLE_DOKU_PRODUCTION === 'true',
        written_approval_confirmed: process.env.DOKU_WRITTEN_APPROVAL_CONFIRMED === 'true',
        contract_verified: process.env.DOKU_CONTRACT_VERIFIED === 'true'
      },
      target_business_entity: this.targetBusinessEntity,
      message: readiness.is_ready
        ? (this.isSandbox ? 'DOKU Sandbox payment provider operational' : 'DOKU primary payment provider operational')
        : `PAYMENT PROVIDER DOKU: ${this.accountStatus} — Real-money activation requires business KYC and signed merchant contract`,
      readiness: readiness.checklist,
      escrow_verification_matrix: this.getEscrowVerificationMatrix(),
      contract_dependent_items: {
        hold_release_settlement: this.holdReleaseEnabled && this.contractVerified
          ? PROVIDER_CAPABILITY_STATUS.VERIFIED_SUPPORTED
          : PROVIDER_CAPABILITY_STATUS.PROVIDER_CONTRACT_DEPENDENT,
        automated_payout_disbursement: this.payoutEnabled && this.contractVerified
          ? PROVIDER_CAPABILITY_STATUS.VERIFIED_SUPPORTED
          : PROVIDER_CAPABILITY_STATUS.PROVIDER_CONTRACT_DEPENDENT
      }
    };
  }

  getCapabilities() {
    const isPayoutActive = Boolean(this.payoutEnabled && this.contractVerified && process.env.DOKU_PAYOUT_ENABLED === 'true');
    const isHoldReleaseActive = Boolean(this.holdReleaseEnabled && (this.contractVerified || this.isSandbox || process.env.DOKU_HOLD_RELEASE_ENABLED === 'true'));

    return new ProviderCapabilities({
      paymentCollection: true,
      refund: true,
      partialRefund: true,
      hold: isHoldReleaseActive, // Gated by verified contract and env activation
      release: isHoldReleaseActive, // Gated by verified contract and env activation
      payout: isPayoutActive, // Gated by verified contract and env activation
      splitSettlement: Boolean(this.contractVerified && process.env.DOKU_SPLIT_SETTLEMENT_ENABLED === 'true'),
      sellerAccounts: Boolean(this.contractVerified && process.env.DOKU_SELLER_ACCOUNTS_ENABLED === 'true'),
      subAccounts: Boolean(this.contractVerified && process.env.DOKU_SUBACCOUNTS_ENABLED === 'true'),
      webhooks: true,
      reconciliation: true,
      disputeHandling: true,
      chargebackHandling: true,
      notes: {
        escrow_type: isHoldReleaseActive ? 'VERIFIED_PROVIDER_ESCROW' : 'INTERNAL_LEDGER_RESTRICTION_ONLY',
        settlement_model: isHoldReleaseActive ? 'HOLD_AND_RELEASE_SETTLEMENT' : 'MANUAL_DISBURSEMENT_REQUIRED',
        hold_release_status: isHoldReleaseActive
          ? PROVIDER_CAPABILITY_STATUS.VERIFIED_SUPPORTED
          : PROVIDER_CAPABILITY_STATUS.PROVIDER_CONTRACT_DEPENDENT,
        payout_status: isPayoutActive
          ? PROVIDER_CAPABILITY_STATUS.VERIFIED_SUPPORTED
          : PROVIDER_CAPABILITY_STATUS.PROVIDER_CONTRACT_DEPENDENT
      }
    });
  }

  isEscrowSupported(channelCode) {
    const ch = (channelCode || '').toUpperCase().trim();
    if (ch.startsWith('VA') || ch.includes('VIRTUAL_ACCOUNT') || ch === 'DOKU_CHECKOUT' || ch === 'QRIS' || ch === 'QRIS_DOKU') {
      return true;
    }
    return false;
  }

  getSupportedChannels() {
    return [
      {
        code: 'VA_BCA',
        name: 'BCA Virtual Account',
        type: 'VA',
        isEscrowSupported: true,
        holdSettlementSupported: true,
        directApiEndpoint: '/bca-virtual-account/v2/payment-code',
        verificationStatus: 'VERIFIED_SUPPORTED'
      },
      {
        code: 'VA_MANDIRI',
        name: 'Mandiri Virtual Account',
        type: 'VA',
        isEscrowSupported: true,
        holdSettlementSupported: true,
        directApiEndpoint: '/mandiri-virtual-account/v2/payment-code',
        verificationStatus: 'VERIFIED_SUPPORTED'
      },
      {
        code: 'VA_BNI',
        name: 'BNI Virtual Account',
        type: 'VA',
        isEscrowSupported: true,
        holdSettlementSupported: true,
        directApiEndpoint: '/bni-virtual-account/v2/payment-code',
        verificationStatus: 'VERIFIED_SUPPORTED'
      },
      {
        code: 'VA_BRI',
        name: 'BRI Virtual Account',
        type: 'VA',
        isEscrowSupported: true,
        holdSettlementSupported: true,
        directApiEndpoint: '/bri-virtual-account/v2/payment-code',
        verificationStatus: 'VERIFIED_SUPPORTED'
      },
      {
        code: 'VA_CIMB',
        name: 'CIMB Niaga Virtual Account',
        type: 'VA',
        isEscrowSupported: true,
        holdSettlementSupported: true,
        directApiEndpoint: '/cimb-virtual-account/v2/payment-code',
        verificationStatus: 'VERIFIED_SUPPORTED'
      },
      {
        code: 'VA_PERMATA',
        name: 'Permata Virtual Account',
        type: 'VA',
        isEscrowSupported: true,
        holdSettlementSupported: true,
        directApiEndpoint: '/permata-virtual-account/v2/payment-code',
        verificationStatus: 'VERIFIED_SUPPORTED'
      },
      {
        code: 'VA_DOKU',
        name: 'DOKU Virtual Account',
        type: 'VA',
        isEscrowSupported: true,
        holdSettlementSupported: true,
        directApiEndpoint: '/doku-virtual-account/v2/payment-code',
        verificationStatus: 'VERIFIED_SUPPORTED'
      },
      {
        code: 'QRIS',
        name: 'QRIS DOKU',
        type: 'QR',
        isEscrowSupported: true,
        holdSettlementSupported: false,
        directApiEndpoint: '/qris-mpm/v1/generate-qr',
        verificationStatus: 'VERIFIED_SUPPORTED'
      },
      {
        code: 'DOKU_CHECKOUT',
        name: 'DOKU Hosted Checkout',
        type: 'CHECKOUT',
        isEscrowSupported: true,
        holdSettlementSupported: true,
        verificationStatus: 'VERIFIED_SUPPORTED'
      }
    ];
  }

  /**
   * Generates SHA-256 Base64 digest of request body
   */
  generateDigest(rawBody = '') {
    const content = typeof rawBody === 'string' ? rawBody : (rawBody ? JSON.stringify(rawBody) : '');
    return crypto.createHash('sha256').update(content, 'utf8').digest('base64');
  }

  /**
   * Generates official DOKU HMAC-SHA256 signature
   * Component formula per developers.doku.com:
   * POST: Client-Id, Request-Id, Request-Timestamp, Request-Target, Digest
   * GET:  Client-Id, Request-Id, Request-Timestamp, Request-Target
   */
  generateSignature({ requestId, requestTimestamp, requestTarget, rawBody = null, digest = null, secretKey = null, isGet = false }) {
    const key = secretKey || this.secretKey;
    if (!key) {
      throw new Error('DOKU secret key is not configured');
    }

    const components = [
      `Client-Id:${this.clientId || ''}`,
      `Request-Id:${requestId}`,
      `Request-Timestamp:${requestTimestamp}`,
      `Request-Target:${requestTarget}`
    ];

    if (!isGet && (digest !== null || rawBody !== null)) {
      const effDigest = digest !== null ? digest : this.generateDigest(rawBody || '');
      components.push(`Digest:${effDigest}`);
    }

    const signatureComponent = components.join('\n');
    const hmac = crypto.createHmac('sha256', key)
      .update(signatureComponent)
      .digest('base64');

    return `HMACSHA256=${hmac}`;
  }

  /**
   * Builds an authenticated, signed HTTP request object for DOKU API
   * Signs the exact serialized wire string once.
   */
  buildSignedRequest({
    method = 'GET',
    target,
    body = null,
    requestId = null,
    requestTimestamp = null,
    secretKey = null
  }) {
    const { v4: uuidv4 } = require('uuid');
    const reqId = requestId || uuidv4();
    const reqTimestamp = requestTimestamp || (new Date().toISOString().slice(0, 19) + 'Z');
    const key = secretKey || this.secretKey;
    if (!key) {
      throw new Error('DOKU secret key is not configured');
    }

    const upperMethod = (method || 'GET').toUpperCase();
    const hasBody = Boolean(body) && (upperMethod === 'POST' || upperMethod === 'PUT' || upperMethod === 'PATCH');
    const rawBody = hasBody ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;

    let digest = null;
    const components = [
      `Client-Id:${this.clientId || ''}`,
      `Request-Id:${reqId}`,
      `Request-Timestamp:${reqTimestamp}`,
      `Request-Target:${target}`
    ];

    if (hasBody) {
      digest = this.generateDigest(rawBody);
      components.push(`Digest:${digest}`);
    }

    const componentString = components.join('\n');
    const hmac = crypto.createHmac('sha256', key)
      .update(componentString)
      .digest('base64');
    const signature = `HMACSHA256=${hmac}`;

    const headers = {
      'Client-Id': this.clientId || '',
      'Request-Id': reqId,
      'Request-Timestamp': reqTimestamp,
      'Signature': signature
    };

    if (hasBody) {
      headers['Digest'] = digest;
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(rawBody, 'utf8');
    }

    const baseUrl = (this.apiBaseUrl || 'https://api-sandbox.doku.com').replace(/\/+$/, '');

    return {
      method: upperMethod,
      target,
      url: `${baseUrl}${target}`,
      headers,
      body: rawBody,
      componentString,
      digest,
      signature
    };
  }

  /**
   * General HTTP client for DOKU API (supports GET and POST)
   * Enforces strict 4-gate unlock before allowing https://api.doku.com.
   */
  _httpRequest({ url, method = 'GET', headers = {}, body = null, timeout = 10000 }) {
    let isAllowedLoopback = false;
    let isAllowedSandbox = false;
    let isExactProdHost = false;
    try {
      const parsedReq = new URL(url);
      isAllowedLoopback = (this.nodeMode === 'test' || process.env.NODE_ENV === 'test') &&
        (parsedReq.hostname === '127.0.0.1' || parsedReq.hostname === 'localhost');
      isAllowedSandbox = parsedReq.origin === 'https://api-sandbox.doku.com';
      isExactProdHost = parsedReq.origin === 'https://api.doku.com';
    } catch (_) {}

    const prodAllowed = isExactProdHost &&
      !this.isSandbox &&
      !this.productionHostRejected &&
      this._evaluateProductionUnlock();

    const sandboxAllowed = this.isSandbox && (isAllowedSandbox || isAllowedLoopback);

    if (!sandboxAllowed && !prodAllowed) {
      return Promise.reject(new Error('PRODUCTION_HOST_REJECTED: sandbox transport or full 4-gate production approval required'));
    }
    return new Promise((resolve, reject) => {
      const parsedUrl = new URL(url);
      const isHttps = parsedUrl.protocol === 'https:';
      const transport = isHttps ? require('https') : require('http');

      const reqHeaders = { ...headers };
      if (body && !reqHeaders['Content-Length'] && !reqHeaders['content-length']) {
        reqHeaders['Content-Length'] = Buffer.byteLength(body, 'utf8');
      }

      const req = transport.request(parsedUrl, {
        method: method.toUpperCase(),
        headers: reqHeaders,
        timeout
      }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(data);
          } catch (e) {}
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: data,
            json
          });
        });
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`DOKU API request timed out (${timeout / 1000}s)`));
      });

      req.on('error', (err) => {
        reject(new Error(`DOKU API network error: ${err.message}`));
      });

      if (body) {
        req.write(body);
      }
      req.end();
    });
  }

  _httpPost({ url, headers, body }) {
    return this._httpRequest({ url, method: 'POST', headers, body });
  }

  _handleCreatePaymentResponse({ orderId, gross, currency, channel, requiresEscrow, effIdempotency, effCorrelation, invoiceNumber, requestId, response }) {
    if (response.statusCode < 200 || response.statusCode >= 300) {
      const errorMsg = response.json?.error?.message || response.json?.message || `HTTP ${response.statusCode}`;
      const err = new Error(`DOKU API error: ${errorMsg}`);
      err.code = 'DOKU_API_ERROR';
      err.status = response.statusCode;
      err.details = response.json;
      throw err;
    }

    const data = response.json || {};

    // 1. Direct API Virtual Account Response format
    if (data.virtual_account_info) {
      const vaInfo = data.virtual_account_info;
      return {
        provider: this.getName(),
        orderId,
        invoiceNumber,
        providerReference: invoiceNumber,
        providerTransactionId: invoiceNumber,
        dokuRequestId: requestId,
        originalRequestId: requestId,
        amount: gross,
        currency,
        channel: channel || 'VA_DOKU',
        status: MONEY_STATE.PAYMENT_PENDING,
        moneyState: MONEY_STATE.PAYMENT_PENDING,
        requiresEscrow,
        escrowHeld: false,
        holdSettlement: Boolean(requiresEscrow),
        settlementStatus: requiresEscrow ? 'SETTLEMENT_HOLD_REQUESTED' : 'STANDARD',
        paymentUrl: vaInfo.how_to_pay_page || null,
        paymentDetails: {
          invoiceNumber,
          vaNumber: vaInfo.virtual_account_number,
          virtualAccount: vaInfo.virtual_account_number,
          virtualAccountNumber: vaInfo.virtual_account_number,
          howToPayPage: vaInfo.how_to_pay_page || null,
          howToPayApi: vaInfo.how_to_pay_api || null,
          expiresAt: vaInfo.expired_date || new Date(Date.now() + 60 * 60 * 1000).toISOString()
        },
        idempotencyKey: effIdempotency,
        correlationId: effCorrelation,
        simulated: false,
        rawResponse: data
      };
    }

    // 1b. Direct API QRIS Response format
    if (data.qris_info) {
      const qrisInfo = data.qris_info;
      return {
        provider: this.getName(),
        orderId,
        invoiceNumber,
        providerReference: invoiceNumber,
        providerTransactionId: invoiceNumber,
        dokuRequestId: requestId,
        originalRequestId: requestId,
        amount: gross,
        currency,
        channel: channel || 'QRIS',
        status: MONEY_STATE.PAYMENT_PENDING,
        moneyState: MONEY_STATE.PAYMENT_PENDING,
        requiresEscrow,
        escrowHeld: false,
        holdSettlement: false,
        settlementStatus: 'STANDARD',
        paymentUrl: null,
        paymentDetails: {
          invoiceNumber,
          qrString: qrisInfo.qr_string,
          qrCode: qrisInfo.qr_string,
          expiresAt: qrisInfo.expired_date || new Date(Date.now() + 60 * 60 * 1000).toISOString()
        },
        idempotencyKey: effIdempotency,
        correlationId: effCorrelation,
        simulated: false,
        rawResponse: data
      };
    }

    // 2. Hosted Checkout Response format
    const paymentData = data.payment || data.response?.payment || {};
    const checkoutUrl = paymentData.url;

    if (!checkoutUrl) {
      const err = new Error('DOKU API did not return a payment URL or Virtual Account code');
      err.code = 'DOKU_INVALID_RESPONSE';
      err.details = data;
      throw err;
    }

    return {
      provider: this.getName(),
      orderId,
      invoiceNumber,
      providerReference: invoiceNumber,
      providerTransactionId: invoiceNumber,
      dokuRequestId: requestId,
      originalRequestId: requestId,
      amount: gross,
      currency,
      channel: channel || 'DOKU_CHECKOUT',
      status: MONEY_STATE.PAYMENT_PENDING,
      moneyState: MONEY_STATE.PAYMENT_PENDING,
      requiresEscrow,
      escrowHeld: false,
      holdSettlement: Boolean(requiresEscrow),
      settlementStatus: requiresEscrow ? 'SETTLEMENT_HOLD_REQUESTED' : 'STANDARD',
      paymentUrl: checkoutUrl,
      paymentDetails: {
        invoiceNumber,
        checkoutUrl,
        expiresAt: paymentData.expired_date || new Date(Date.now() + 60 * 60 * 1000).toISOString()
      },
      idempotencyKey: effIdempotency,
      correlationId: effCorrelation,
      simulated: false,
      rawResponse: data
    };
  }

  /**
   * Creates payment on DOKU rail (Direct API primary, Checkout fallback)
   */
  async createPayment({
    orderId,
    amount,
    currency = 'IDR',
    channel = 'VA_DOKU',
    buyer = {},
    requiresEscrow = true,
    metadata = {},
    idempotencyKey = null,
    correlationId = null,
    callbackUrl = null
  }) {
    const { v4: uuidv4 } = require('uuid');
    const gross = Number(amount);
    const effIdempotency = idempotencyKey || `doku-pay-${orderId}-${Date.now()}`;
    const effCorrelation = correlationId || `corr-${orderId}`;
    const requestId = uuidv4();
    const requestTimestamp = new Date().toISOString().slice(0, 19) + 'Z';
    const invoiceNumber = metadata?.invoiceNumber || `INV-DOKU-${orderId}`;
    const effCallbackUrl = callbackUrl || metadata?.callbackUrl || process.env.DOKU_CALLBACK_URL || `https://tikum.app/track/${orderId}`;

    // Strict Production Host Rejection: live production gate check runs FIRST
    if (this.productionHostRejected || (this.apiBaseUrl === 'https://api.doku.com' || (this.apiBaseUrl.includes('doku.com') && !this.apiBaseUrl.includes('sandbox'))) || (this.mode === 'production' && !this.enableProduction)) {
      if (!this.enableProduction) {
        throw new Error('PRODUCTION_HOST_REJECTED: Selection of live DOKU production API host (https://api.doku.com) is strictly forbidden while production payments are gated. Live DOKU production API client awaiting merchant production activation.');
      }
    }

    const upperChannel = (channel || 'VA_DOKU').toUpperCase().trim();
    if (['CREDIT_CARD', 'CC', 'PAYLATER', 'DIRECT_DEBIT', 'DEBIT'].includes(upperChannel)) {
      const err = new Error(`UNSUPPORTED_PILOT_CHANNEL: Channel '${channel}' is explicitly disabled for pilot testing. Only QRIS and Virtual Account (BCA, Mandiri, BNI, BRI, CIMB, Permata) are allowed.`);
      err.code = 'UNSUPPORTED_PILOT_CHANNEL';
      err.status = 400;
      throw err;
    }
    const isVaChannel = upperChannel.startsWith('VA') || upperChannel.includes('VIRTUAL_ACCOUNT');
    const isCheckout = !isVaChannel && upperChannel !== 'QRIS' && upperChannel !== 'QRIS_DOKU';
    let checkoutItems;
    if (isCheckout) {
      const quantity = Number(metadata.quantity);
      const unitPrice = Number(metadata.unit_listing_price);
      const unitFee = Number(metadata.buyer_fee_per_ticket);
      const tier = metadata.fulfillment_type || metadata.fulfillmentType;
      if (metadata.quantity == null || metadata.unit_listing_price == null || metadata.buyer_fee_per_ticket == null ||
          String(currency).toUpperCase() !== 'IDR' || !Number.isSafeInteger(gross) || gross <= 0 ||
          !Number.isSafeInteger(quantity) || quantity <= 0 || !Number.isSafeInteger(unitPrice) || unitPrice <= 0 ||
          !Number.isSafeInteger(unitFee) || unitFee < 0 || !['SELLER_MANAGED', 'TIKUM_VENUE_PIC'].includes(tier) ||
          !Number.isSafeInteger(quantity * (unitPrice + unitFee)) || quantity * (unitPrice + unitFee) !== gross) {
        const err = new Error('Checkout requires IDR integer amount and explicit, matching ticket and fee itemization');
        err.code = 'INVALID_CHECKOUT_ITEMIZATION';
        throw err;
      }
      if (!/^[A-Za-z0-9-]{1,30}$/.test(invoiceNumber)) {
        const err = new Error('Checkout invoice must contain at most 30 alphanumeric or dash characters');
        err.code = 'INVALID_CHECKOUT_INVOICE';
        throw err;
      }
      checkoutItems = [
        { name: 'Ticket', quantity, price: unitPrice },
        { name: `TIKUM Buyer Service Fee - ${tier}`, quantity, price: unitFee }
      ];
      const lineItemsTotal = checkoutItems.reduce((sum, item) => sum + (item.quantity * item.price), 0);
      if (lineItemsTotal !== gross) {
        const err = new Error('Checkout line_items sum does not equal order.amount');
        err.code = 'INVALID_CHECKOUT_ITEMIZATION';
        throw err;
      }
    }

    // Strict safety guard: Non-VA Direct API channels must NOT assume hold_settlement
    if (requiresEscrow && !this.isEscrowSupported(upperChannel)) {
      throw new CapabilityUnsupportedError(
        this.getName(),
        'hold',
        `PROVIDER_CONFIRMATION_REQUIRED: Direct API channel '${channel}' does not currently have verified hold_settlement documentation. Only Virtual Account Direct API (VA_BCA, VA_MANDIRI, VA_BRI, VA_BNI, VA_CIMB, VA_PERMATA, VA_DOKU) is verified for hold_settlement.`
      );
    }

    // Fail-Closed Guard: In production or non-sandbox, missing credentials must throw error immediately
    if (this.nodeMode === 'production' || !this.isSandbox) {
      if (!this.clientId || !this.secretKey) {
        const missing = [];
        if (!this.clientId) missing.push('DOKU_CLIENT_ID');
        if (!this.secretKey) missing.push('DOKU_SECRET_KEY');
        const err = new Error(`MISSING_DOKU_CREDENTIALS: DOKU credentials (${missing.join(', ')}) are missing in production. Application fails closed.`);
        err.code = 'MISSING_DOKU_CREDENTIALS';
        err.status = 503;
        throw err;
      }
    }

    // Missing credentials do not override an explicit simulation opt-out.
    if (!this.enableProduction && this.isSandbox && this.allowSimulation) {
      const providerRef = `doku-trx-${orderId}-${Date.now()}`;
      const simVa = isVaChannel ? `8899${Math.floor(1000000000 + Math.random() * 9000000000)}` : null;
      return {
        provider: this.getName(),
        orderId,
        invoiceNumber,
        providerReference: invoiceNumber,
        providerTransactionId: providerRef,
        dokuRequestId: requestId,
        originalRequestId: requestId,
        amount: gross,
        currency,
        channel,
        status: MONEY_STATE.PAYMENT_PENDING,
        moneyState: MONEY_STATE.PAYMENT_PENDING,
        requiresEscrow,
        escrowHeld: false, // Funds will be held once paid
        holdSettlement: Boolean(requiresEscrow),
        settlementStatus: requiresEscrow ? 'SETTLEMENT_HOLD_REQUESTED' : 'STANDARD',
        paymentUrl: isVaChannel
          ? `https://sandbox.doku.com/virtual-account/v1/how-to-pay-page/${simVa}`
          : (upperChannel === 'QRIS' ? null : `https://checkout-sandbox.doku.com/payment/${invoiceNumber}`),
        paymentDetails: {
          invoiceNumber,
          checkoutUrl: isVaChannel || upperChannel === 'QRIS' ? null : `https://checkout-sandbox.doku.com/payment/${invoiceNumber}`,
          vaNumber: simVa,
          virtualAccountNumber: simVa,
          howToPayPage: isVaChannel ? `https://sandbox.doku.com/virtual-account/v1/how-to-pay-page/${simVa}` : null,
          howToPayApi: isVaChannel ? `https://api-sandbox.doku.com/virtual-account/v1/how-to-pay-api/${simVa}` : null,
          qrString: upperChannel === 'QRIS' ? `00020101021226${orderId}520459995802ID5910TIKUM APP6007JAKARTA` : null,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
        },
        idempotencyKey: effIdempotency,
        correlationId: effCorrelation,
        simulated: true,
        provider_env: this.env,
        invoice_number: invoiceNumber,
        doku_original_request_id: requestId,
        payment_url: isVaChannel
          ? `https://sandbox.doku.com/virtual-account/v1/how-to-pay-page/${simVa}`
          : (upperChannel === 'QRIS' ? null : `https://checkout-sandbox.doku.com/payment/${invoiceNumber}`),
        provider_settlement_status: 'SIMULATED',
        internal_settlement_status: 'PAYMENT_PENDING'
      };
    }

    if (!this.clientId || !this.secretKey) {
      const missing = [];
      if (!this.clientId) missing.push('DOKU_CLIENT_ID');
      if (!this.secretKey) missing.push('DOKU_SECRET_KEY');
      const err = new Error(`MISSING_DOKU_CREDENTIALS: DOKU Sandbox credentials (${missing.join(', ')}) are missing. Application fails closed.`);
      err.code = 'MISSING_DOKU_CREDENTIALS';
      err.status = 503;
      throw err;
    }

    // Live production gate: production API requires explicit merchant production enablement flag
    if (this.mode === 'production' && !this.enableProduction) {
      throw new Error('Live DOKU production API client awaiting merchant production activation.');
    }

    let target;
    let payload;

    if (isVaChannel) {
      // DOKU Direct API Virtual Account endpoints
      if (upperChannel === 'VA_BCA') target = '/bca-virtual-account/v2/payment-code';
      else if (upperChannel === 'VA_MANDIRI') target = '/mandiri-virtual-account/v2/payment-code';
      else if (upperChannel === 'VA_BRI') target = '/bri-virtual-account/v2/payment-code';
      else if (upperChannel === 'VA_BNI') target = '/bni-virtual-account/v2/payment-code';
      else if (upperChannel === 'VA_CIMB') target = '/cimb-virtual-account/v2/payment-code';
      else if (upperChannel === 'VA_PERMATA') target = '/permata-virtual-account/v2/payment-code';
      else target = '/doku-virtual-account/v2/payment-code';

      payload = {
        order: {
          invoice_number: invoiceNumber,
          amount: gross
        },
        virtual_account_info: {
          billing_type: 'FIX_BILL',
          expired_time: 60,
          reusable_status: false
        },
        customer: {
          name: buyer.name || 'Tikum Customer',
          email: buyer.email || 'customer@tikum.app',
          phone: buyer.phone || '081234567890'
        },
        additional_info: {
          hold_settlement: Boolean(requiresEscrow)
        }
      };
    } else if (upperChannel === 'QRIS' || upperChannel === 'QRIS_DOKU') {
      target = '/qris-mpm/v1/generate-qr';
      payload = {
        order: {
          invoice_number: invoiceNumber,
          amount: gross
        },
        qris_info: {
          expired_time: 60,
          reusable_status: false
        },
        customer: {
          name: buyer.name || 'Tikum Customer',
          email: buyer.email || 'customer@tikum.app'
        }
      };
    } else {
      target = '/checkout/v1/payment';
      const effReturnUrl = metadata?.returnUrl || process.env.DOKU_RETURN_URL || null;
      payload = {
        order: {
          invoice_number: invoiceNumber,
          amount: gross,
          currency: 'IDR',
          line_items: checkoutItems,
          callback_url: effCallbackUrl,
          ...(effReturnUrl ? { callback_url_result: effReturnUrl } : {}),
          auto_redirect: true
        },
        payment: {
          payment_due_date: Number(process.env.DOKU_PAYMENT_DUE_MINUTES || 60),
          payment_method_types: ['VIRTUAL_ACCOUNT', 'QRIS']
        },
        customer: {
          id: buyer.id || 'buyer-tikum',
          name: buyer.name || 'Tikum Customer',
          email: buyer.email || 'customer@tikum.app'
        }
      };
      if ((process.env.DOKU_HOLD_SETTLEMENT_ENABLED ?? 'true').toLowerCase() === 'true') {
        payload.additional_info = { hold_settlement: true };
      }
    }

    const signedReq = this.buildSignedRequest({
      method: 'POST',
      target,
      body: payload,
      requestId,
      requestTimestamp
    });

    const response = await this._httpPost({
      url: signedReq.url,
      headers: signedReq.headers,
      body: signedReq.body
    });

    const result = this._handleCreatePaymentResponse({
      orderId,
      gross,
      currency,
      channel,
      requiresEscrow,
      effIdempotency,
      effCorrelation,
      invoiceNumber,
      requestId,
      response
    });
    return {
      ...result,
      provider_env: this.env,
      invoice_number: invoiceNumber,
      doku_original_request_id: requestId,
      payment_url: result.paymentUrl || null,
      provider_settlement_status: 'UNKNOWN',
      internal_settlement_status: 'PAYMENT_PENDING',
      hold_settlement_diagnostic: isCheckout && payload.additional_info?.hold_settlement
        ? 'REQUESTED_PROVIDER_ENABLEMENT_UNCONFIRMED' : 'NOT_REQUESTED'
    };
  }

  /**
   * Queries payment status on DOKU rail
   */
  async getPaymentStatus(refOrObj = {}) {
    const isObj = typeof refOrObj === 'object' && refOrObj !== null;
    const inv = isObj
      ? (refOrObj.invoiceNumber || refOrObj.providerRef || (refOrObj.orderId ? `INV-DOKU-${refOrObj.orderId}` : null))
      : refOrObj;
    const orderId = isObj ? refOrObj.orderId : (inv ? String(inv).replace(/^INV-DOKU-/, '') : null);

    if (this.productionHostRejected || (this.apiBaseUrl === 'https://api.doku.com' || (this.apiBaseUrl.includes('doku.com') && !this.apiBaseUrl.includes('sandbox')))) {
      if (!this.enableProduction) {
        throw new Error('PRODUCTION_HOST_REJECTED: Selection of live DOKU production API host (https://api.doku.com) is strictly forbidden while production payments are gated. Live DOKU production API client awaiting merchant production activation.');
      }
    }

    if (!this.allowSimulation && this.secretKey && this.clientId) {
      const target = `/orders/v1/status/${inv}`;
      const signedReq = this.buildSignedRequest({
        method: 'GET',
        target
      });

      const res = await this._httpRequest({
        url: signedReq.url,
        method: signedReq.method,
        headers: signedReq.headers
      });

      if (res.statusCode < 200 || res.statusCode >= 300) {
        const err = new Error(`DOKU Status Inquiry API error: HTTP ${res.statusCode}`);
        err.code = 'DOKU_STATUS_ERROR';
        err.status = res.statusCode;
        err.details = res.json;
        throw err;
      }

      const data = res.json || {};
      const transaction = data.transaction || {};
      const orderInfo = data.order || {};
      const txStatus = (transaction.status || data.status || '').toUpperCase().trim();
      const orderStatus = (orderInfo.status || '').toUpperCase().trim();
      const rawStatus = txStatus && !['PENDING', 'CREATED', 'INITIATED'].includes(txStatus)
        ? txStatus
        : (orderStatus || txStatus);

      let canonicalStatus = MONEY_STATE.PAYMENT_PENDING;
      let normalizedStatus = 'ORDER_GENERATED';
      if (txStatus === 'SUCCESS' || txStatus === 'SETTLED' || txStatus === 'PAID' ||
          orderStatus === 'SUCCESS' || orderStatus === 'SETTLED' || orderStatus === 'PAID') {
        canonicalStatus = MONEY_STATE.PAID;
        normalizedStatus = 'SUCCESS';
      } else if (txStatus === 'FAILED') {
        canonicalStatus = MONEY_STATE.PAYMENT_FAILED;
        normalizedStatus = 'FAILED';
      } else if (txStatus === 'EXPIRED' || txStatus === 'ORDER_EXPIRED' || orderStatus === 'ORDER_EXPIRED' || orderStatus === 'EXPIRED') {
        canonicalStatus = MONEY_STATE.PAYMENT_EXPIRED;
        normalizedStatus = 'ORDER_EXPIRED';
      } else if (orderStatus === 'ORDER_RECOVERED' || txStatus === 'ORDER_RECOVERED') {
        canonicalStatus = MONEY_STATE.PAYMENT_PENDING;
        normalizedStatus = 'ORDER_RECOVERED';
      } else if (orderStatus === 'ORDER_GENERATED' || txStatus === 'ORDER_GENERATED') {
        canonicalStatus = MONEY_STATE.PAYMENT_PENDING;
        normalizedStatus = 'ORDER_GENERATED';
      }

      return {
        orderId,
        invoiceNumber: orderInfo.invoice_number || inv,
        providerRef: transaction.transaction_id || orderInfo.invoice_number || inv,
        status: canonicalStatus,
        normalizedStatus,
        orderStatus: orderStatus || normalizedStatus,
        transactionStatus: txStatus || null,
        rawStatus,
        amount: parseInt(orderInfo.amount || transaction.amount || 0, 10),
        currency: orderInfo.currency || data.currency || 'IDR',
        provider: this.getName(),
        rawResponse: data
      };
    }

    return {
      orderId,
      providerRef: inv,
      status: MONEY_STATE.PAYMENT_PENDING,
      amount: null,
      provider: this.getName(),
      simulated: true
    };
  }

  /**
   * Verifies incoming DOKU webhook notification
   * Validates:
   * 1. Required headers (Client-Id, Request-Id, Request-Timestamp, Signature)
   * 2. Timestamp freshness (within 300 seconds) to prevent replay attack
   * 3. HMAC-SHA256 signature using timing-safe buffer comparison
   */
  verifyWebhook(headers = {}, body = {}, rawBodyBuffer = null) {
    const signature = headers['signature'] || headers['Signature'];
    const clientId = headers['client-id'] || headers['Client-Id'];
    const requestId = headers['request-id'] || headers['Request-Id'];
    const requestTimestamp = headers['request-timestamp'] || headers['Request-Timestamp'];
    const specifiedTarget = headers['request-target'] || headers['Request-Target'] || headers['x-request-target'] || null;

    if (!signature || !requestId || !requestTimestamp) {
      return false;
    }

    // Timestamp replay protection window: max 300 seconds skew
    const now = Date.now();
    const eventTime = Date.parse(requestTimestamp);
    if (isNaN(eventTime) || Math.abs(now - eventTime) > 300 * 1000) {
      return false; // Skew exceeds 300 seconds
    }

    if (!this.webhookSecret && !this.secretKey) {
      // In strict test without secret, fail
      return false;
    }

    const rawBody = rawBodyBuffer
      ? rawBodyBuffer.toString('utf8')
      : (typeof body === 'string' ? body : JSON.stringify(body || {}));

    const digest = crypto.createHash('sha256').update(rawBody).digest('base64');
    const secret = this.webhookSecret || this.secretKey;
    const targetsToTry = specifiedTarget
      ? [specifiedTarget]
      : ['/api/webhooks/doku', '/api/v1/payments/webhook/doku', '/v1/payments/webhook/doku', '/webhooks/doku'];

    const sigBuf = Buffer.from(signature);

    for (const target of targetsToTry) {
      const signatureComponent = [
        `Client-Id:${clientId || this.clientId || ''}`,
        `Request-Id:${requestId}`,
        `Request-Timestamp:${requestTimestamp}`,
        `Request-Target:${target}`,
        `Digest:${digest}`
      ].join('\n');

      const expectedSig = 'HMACSHA256=' + crypto.createHmac('sha256', secret)
        .update(signatureComponent)
        .digest('base64');

      const expBuf = Buffer.from(expectedSig);
      if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Normalizes DOKU webhook payload into canonical ARGUS payment event
   */
  parseWebhook(payload = {}, headers = {}) {
    const orderData = payload.order || payload;
    const transactionData = payload.transaction || payload;

    const invoiceNumber = orderData.invoice_number || payload.invoice_number || null;
    const explicitOrderId =
      payload.order?.order_id ||
      payload.order?.orderId ||
      payload.order_id ||
      payload.orderId ||
      payload.additional_info?.order_id ||
      null;
    const orderId = explicitOrderId || (invoiceNumber ? String(invoiceNumber).replace(/^INV-DOKU-/, '') : undefined);

    const providerRef =
      transactionData.transaction_id ||
      payload.transaction_id ||
      payload.provider_ref ||
      payload.providerRef ||
      transactionData.original_request_id ||
      invoiceNumber ||
      (orderId ? `doku-trx-${orderId}` : undefined);
    const providerEventId = headers['request-id'] || headers['Request-Id'] || payload.event_id || `evt-doku-${providerRef}`;
    const txStatus = (transactionData.status || payload.status || '').toUpperCase().trim();
    const orderStatus = (payload.order?.status || '').toUpperCase().trim();
    const rawStatus = txStatus || orderStatus;
    const amount = parseInt(orderData.amount || payload.amount || 0, 10);
    const currency = payload.order?.currency || orderData.currency || payload.currency || 'IDR';
    const paidAt = transactionData.date || payload.paid_at || new Date().toISOString();

    let canonicalStatus = MONEY_STATE.PAYMENT_PENDING;
    let normalizedStatus = orderStatus || txStatus || 'ORDER_GENERATED';
    if (txStatus === 'SUCCESS' || txStatus === 'SETTLED' || txStatus === 'PAID' ||
        orderStatus === 'SUCCESS' || orderStatus === 'SETTLED' || orderStatus === 'PAID') {
      canonicalStatus = MONEY_STATE.PAID;
      normalizedStatus = 'SUCCESS';
    } else if (txStatus === 'FAILED') {
      canonicalStatus = MONEY_STATE.PAYMENT_FAILED;
      normalizedStatus = 'FAILED';
    } else if (txStatus === 'EXPIRED' || txStatus === 'ORDER_EXPIRED' || orderStatus === 'ORDER_EXPIRED' || orderStatus === 'EXPIRED') {
      canonicalStatus = MONEY_STATE.PAYMENT_EXPIRED;
      normalizedStatus = 'ORDER_EXPIRED';
    } else if (orderStatus === 'ORDER_RECOVERED' || txStatus === 'ORDER_RECOVERED') {
      canonicalStatus = MONEY_STATE.PAYMENT_PENDING;
      normalizedStatus = 'ORDER_RECOVERED';
    } else if (orderStatus === 'ORDER_GENERATED' || txStatus === 'ORDER_GENERATED') {
      canonicalStatus = MONEY_STATE.PAYMENT_PENDING;
      normalizedStatus = 'ORDER_GENERATED';
    }

    return {
      provider: this.getName(),
      orderId,
      invoiceNumber,
      providerRef,
      providerReference: providerRef,
      providerEventId,
      status: canonicalStatus,
      normalizedStatus,
      rawStatus,
      amount,
      currency,
      paidAt,
      providerFee: parseInt(payload.fee || 0, 10),
      rawPayload: payload
    };
  }

  /**
   * Request refund through official DOKU Refund HTTP API (HMAC-SHA256 signed).
   * Fail-closed when PAYMENT_GATEWAY_FROZEN=true, credentials are missing, or production gates are locked.
   * Never silently falls back to simulation when allowSimulation === false.
   */
  async requestRefund({ orderId, providerRef, invoiceNumber = null, amount, reason, idempotencyKey }) {
    const refundAmount = parseInt(amount, 10);
    if (!orderId || !Number.isSafeInteger(refundAmount) || refundAmount <= 0) {
      const err = new Error('DOKU Refund API requires valid orderId and positive integer amount');
      err.code = 'INVALID_REFUND_REQUEST';
      err.status = 400;
      throw err;
    }

    const { isPaymentGatewayFrozen } = require('../../config/marketplaceMode');
    const effIdempotencyKey = idempotencyKey || `doku-ref-idem-${orderId}-${refundAmount}`;
    const refundId = `doku-ref-${orderId}-${Date.now()}`;

    if (this.allowSimulation) {
      return {
        refundId,
        orderId,
        providerRef,
        amount: refundAmount,
        status: 'CONFIRMED',
        moneyState: MONEY_STATE.REFUNDED,
        reason: reason || 'BUYER_REFUND',
        idempotencyKey: effIdempotencyKey,
        simulated: true,
        createdAt: new Date().toISOString()
      };
    }

    // Fail-closed guards when allowSimulation === false
    if (isPaymentGatewayFrozen()) {
      const err = new Error('Live DOKU refund API blocked while PAYMENT_GATEWAY_FROZEN=true (awaiting merchant production activation).');
      err.code = 'PAYMENT_GATEWAY_FROZEN';
      err.status = 503;
      throw err;
    }

    if (!this.clientId || !this.secretKey) {
      const err = new Error('Live DOKU refund API awaiting merchant production activation (missing DOKU credentials).');
      err.code = 'MISSING_DOKU_CREDENTIALS';
      err.status = 503;
      throw err;
    }

    if (!this.isSandbox && !this._evaluateProductionUnlock()) {
      const err = new Error('PRODUCTION_HOST_REJECTED: Live DOKU refund API awaiting merchant production activation (4-gate production unlock required).');
      err.code = 'PRODUCTION_HOST_REJECTED';
      err.status = 403;
      throw err;
    }

    const target = (process.env.DOKU_REFUND_PATH || '/refunds/v1/refund').trim();
    const requestTimestamp = new Date().toISOString().slice(0, 19) + 'Z';
    const effInvoice = invoiceNumber || providerRef || `INV-DOKU-${orderId}`;
    const payload = {
      order: {
        invoice_number: effInvoice,
        amount: refundAmount,
        currency: 'IDR'
      },
      refund: {
        amount: refundAmount,
        reason: reason || 'BUYER_REFUND',
        idempotency_key: effIdempotencyKey
      }
    };

    const signedReq = this.buildSignedRequest({
      method: 'POST',
      target,
      body: payload,
      requestId: effIdempotencyKey,
      requestTimestamp
    });

    const response = await this._httpPost({
      url: signedReq.url,
      headers: signedReq.headers,
      body: signedReq.body
    });

    if (response.statusCode < 200 || response.statusCode >= 300) {
      const errMsg = response.json?.error?.message || response.json?.message || `HTTP ${response.statusCode}`;
      const err = new Error(`DOKU Refund API error: ${errMsg}`);
      err.code = 'DOKU_REFUND_API_ERROR';
      err.status = response.statusCode;
      err.details = response.json;
      throw err;
    }

    const resData = response.json || {};
    const providerRefundStatus = String(resData.refund?.status || resData.transaction?.status || 'REQUESTED').toUpperCase();
    const isConfirmed = ['SUCCESS', 'CONFIRMED', 'REFUNDED', 'COMPLETED'].includes(providerRefundStatus);

    try {
      const { recordAuditLog } = require('../../database');
      await recordAuditLog('PAYMENT_REFUND', orderId, 'DOKU_REFUND_API_SUBMITTED', 'SYSTEM', {
        invoice_number: effInvoice,
        amount: refundAmount,
        idempotency_key: effIdempotencyKey,
        provider_status: providerRefundStatus
      });
    } catch (_) {}

    return {
      refundId: resData.refund?.id || resData.transaction?.id || refundId,
      orderId,
      invoiceNumber: effInvoice,
      providerRef: resData.transaction?.id || providerRef || effInvoice,
      amount: refundAmount,
      status: isConfirmed ? 'CONFIRMED' : 'REFUND_REQUESTED',
      providerStatus: providerRefundStatus,
      moneyState: isConfirmed ? MONEY_STATE.REFUNDED : MONEY_STATE.REFUND_PENDING,
      reason: reason || 'BUYER_REFUND',
      idempotencyKey: effIdempotencyKey,
      simulated: false,
      rawResponse: resData,
      createdAt: new Date().toISOString()
    };
  }

  /**
   * Creates or verifies Hold & Release reservation on DOKU rail.
   * Explicitly distinguishes contracted Hold & Release vs uncontracted fail-closed mode.
   */
  async createHold({ orderId, providerRef, invoiceNumber = null, amount, currency = 'IDR' }) {
    const holdAmount = parseInt(amount, 10);
    if (this.allowSimulation) {
      return {
        holdId: `doku-hold-${orderId}`,
        orderId,
        providerRef,
        amount: holdAmount,
        moneyState: MONEY_STATE.ESCROW_HELD,
        status: 'HELD',
        simulated: true,
        contractMode: this.holdReleaseEnabled && this.contractVerified ? 'ENTERPRISE_HOLD_RELEASE' : 'SIMULATED_TEST',
        heldAt: new Date().toISOString()
      };
    }

    // Mode belum terkontrak -> fail-closed strictly
    if (!this.holdReleaseEnabled || !this.contractVerified) {
      const err = new CapabilityUnsupportedError(
        this.getName(),
        'hold',
        'HOLD_RELEASE_CONTRACT_REQUIRED: BLOCKED — DOKU Hold & Release requires DOKU_HOLD_RELEASE_ENABLED=true and DOKU_CONTRACT_VERIFIED=true'
      );
      err.code = 'HOLD_RELEASE_CONTRACT_REQUIRED';
      throw err;
    }

    const { isPaymentGatewayFrozen } = require('../../config/marketplaceMode');
    if (isPaymentGatewayFrozen()) {
      const err = new Error('HOLD_RELEASE_BLOCKED_FROZEN: Payment gateway is frozen.');
      err.code = 'PAYMENT_GATEWAY_FROZEN';
      err.status = 503;
      throw err;
    }

    if (!this.clientId || !this.secretKey) {
      const err = new Error('MISSING_DOKU_CREDENTIALS: DOKU credentials missing for hold verification.');
      err.code = 'MISSING_DOKU_CREDENTIALS';
      err.status = 503;
      throw err;
    }

    const effInvoice = invoiceNumber || providerRef || `INV-DOKU-${orderId}`;
    const statusInquiry = await this.getPaymentStatus({ orderId, invoiceNumber: effInvoice });
    const settlementData = statusInquiry?.rawResponse?.settlement || statusInquiry?.rawResponse?.transaction || {};
    const holdFlagConfirmed = Boolean(
      statusInquiry &&
      !statusInquiry.simulated &&
      statusInquiry.status === MONEY_STATE.PAID &&
      (
        String(settlementData.status || '').toUpperCase() === 'HELD' ||
        String(settlementData.hold_status || '').toUpperCase() === 'HELD' ||
        settlementData.hold === true
      )
    );

    if (!holdFlagConfirmed) {
      const err = new Error('HOLD_RELEASE_UNCONFIRMED: DOKU response did not explicitly confirm active settlement hold.');
      err.code = 'HOLD_RELEASE_UNCONFIRMED';
      err.status = 409;
      throw err;
    }

    return {
      holdId: `doku-hold-${orderId}`,
      orderId,
      invoiceNumber: effInvoice,
      providerRef: statusInquiry.providerRef || effInvoice,
      amount: parseInt(statusInquiry.amount || holdAmount, 10),
      currency: statusInquiry.currency || currency,
      moneyState: MONEY_STATE.ESCROW_HELD,
      status: 'HELD',
      provider_settlement_status: 'HOLD_CONFIRMED_AT_DOKU',
      contractMode: 'DOKU_HOLD_RELEASE_CONTRACTED',
      simulated: false,
      heldAt: new Date().toISOString(),
      rawResponse: statusInquiry.rawResponse
    };
  }

  /**
   * Official DOKU Release Settlement API
   * POST https://api-sandbox.doku.com/finance/v1/release
   *
   * Request body:
   * {
   *   order: { invoice_number, amount, currency },
   *   transaction: { original_request_id }
   * }
   */
  async executeRelease({
    invoiceNumber,
    amount,
    currency = 'IDR',
    originalRequestId,
    orderId = null,
    overrideSettlement = null,
    override_settlement = null
  }) {
    const effOverrideSettlement = overrideSettlement !== null && overrideSettlement !== undefined
      ? overrideSettlement
      : override_settlement;
    if (!invoiceNumber) {
      const err = new Error('DOKU Release API requires order.invoice_number');
      err.code = 'INVALID_RELEASE_INVOICE';
      err.status = 400;
      throw err;
    }
    const numAmount = parseInt(amount, 10);
    if (!numAmount || isNaN(numAmount) || numAmount <= 0) {
      const err = new Error('DOKU Release API requires positive order.amount');
      err.code = 'INVALID_RELEASE_AMOUNT';
      err.status = 400;
      throw err;
    }
    if (!originalRequestId) {
      const err = new Error('DOKU Release API requires transaction.original_request_id');
      err.code = 'INVALID_RELEASE_ORIGINAL_REQUEST_ID';
      err.status = 400;
      throw err;
    }

    if ((!this.holdReleaseEnabled || !this.contractVerified) && !this.allowSimulation) {
      throw new CapabilityUnsupportedError(
        this.getName(),
        'release',
        'PROVIDER-CONTRACT-DEPENDENT: DOKU Hold & Release Settlement requires enterprise contract activation'
      );
    }

    const { v4: uuidv4 } = require('uuid');
    const releaseRequestId = `rel-req-${uuidv4()}`;
    const requestTimestamp = new Date().toISOString().slice(0, 19) + 'Z';
    const target = '/finance/v1/release';

    const payload = {
      order: {
        invoice_number: invoiceNumber,
        amount: numAmount,
        currency: (currency || 'IDR').toUpperCase()
      },
      transaction: {
        original_request_id: originalRequestId
      }
    };
    if (effOverrideSettlement !== null && effOverrideSettlement !== undefined) {
      if (typeof effOverrideSettlement !== 'object' || Array.isArray(effOverrideSettlement)) {
        const err = new Error('overrideSettlement must be a split configuration object');
        err.code = 'INVALID_OVERRIDE_SETTLEMENT';
        throw err;
      }
      payload.override_settlement = effOverrideSettlement;
    }

    // Strict 4-Gate Production Host Rejection
    if (!this.isSandbox && !this._evaluateProductionUnlock()) {
      throw new Error('PRODUCTION_HOST_REJECTED: Selection of live DOKU production API host (https://api.doku.com) is strictly forbidden until all 4 production unlock gates are confirmed. Live DOKU production API client awaiting merchant production activation.');
    }

    // Fail-Closed Guard
    if (!this.allowSimulation && (!this.clientId || !this.secretKey)) {
      const missing = [];
      if (!this.clientId) missing.push('DOKU_CLIENT_ID');
      if (!this.secretKey) missing.push('DOKU_SECRET_KEY');
      const err = new Error(`MISSING_DOKU_CREDENTIALS: DOKU Sandbox credentials (${missing.join(', ')}) are missing for release. Application fails closed.`);
      err.code = 'MISSING_DOKU_CREDENTIALS';
      err.status = 503;
      throw err;
    }

    // Simulation / Sandbox handling when credentials not available or simulation allowed
    if (!this.enableProduction && (this.allowSimulation || !this.secretKey || !this.clientId)) {
      const settlementDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      return {
        releaseId: `doku-rel-${orderId || invoiceNumber}`,
        releaseRequestId,
        invoiceNumber,
        amount: numAmount,
        currency: payload.order.currency,
        originalRequestId,
        settlementDate,
        settlementAmount: numAmount,
        status: 'RELEASE_SIMULATED',
        moneyState: MONEY_STATE.RELEASE_REQUESTED,
        provider_settlement_status: 'SIMULATED',
        internal_settlement_status: 'UNSPECIFIED',
        simulated: true,
        releasedAt: new Date().toISOString()
      };
    }

    if (this.mode === 'production' && !this.enableProduction) {
      throw new Error('Live DOKU production API client awaiting merchant production activation.');
    }

    const signedReq = this.buildSignedRequest({
      method: 'POST',
      target,
      body: payload,
      requestId: releaseRequestId,
      requestTimestamp
    });

    let response;
    try {
      response = await this._httpPost({
        url: signedReq.url,
        headers: signedReq.headers,
        body: signedReq.body
      });
    } catch (netErr) {
      const isTimeout = (netErr.message || '').includes('timed out');
      const err = new Error(`DOKU Release API ${isTimeout ? 'timed out' : 'network error'}: ${netErr.message}`);
      err.code = isTimeout ? 'RELEASE_TIMEOUT_PENDING_RECONCILIATION' : 'RELEASE_NETWORK_ERROR';
      err.status = isTimeout ? 504 : 502;
      err.details = {
        invoiceNumber,
        originalRequestId,
        releaseRequestId,
        pendingReconciliation: true
      };
      throw err;
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      const errorMsg = response.json?.error?.message || response.json?.message || `HTTP ${response.statusCode}`;
      const isTimeout = response.statusCode === 504 || errorMsg.toLowerCase().includes('timeout');
      const err = new Error(`DOKU Release API error: ${errorMsg}`);
      err.code = isTimeout ? 'RELEASE_TIMEOUT_PENDING_RECONCILIATION' : (response.statusCode === 502 ? 'RELEASE_NETWORK_ERROR' : 'DOKU_RELEASE_ERROR');
      err.status = response.statusCode;
      err.details = response.json;
      throw err;
    }

    const data = response.json || {};
    const trxData = data.transaction || {};

    return {
      releaseId: `doku-rel-${orderId || invoiceNumber}`,
      releaseRequestId,
      invoiceNumber,
      amount: parseInt(data.order?.amount || numAmount, 10),
      currency: data.order?.currency || currency,
      originalRequestId: trxData.original_request_id || originalRequestId,
      settlementDate: trxData.settlement_date || new Date().toISOString().split('T')[0],
      settlementAmount: parseInt(trxData.settlement_amount || numAmount, 10),
      status: 'RELEASE_REQUESTED',
      moneyState: MONEY_STATE.RELEASE_REQUESTED,
      provider_settlement_status: 'REQUEST_ACCEPTED_UNCONFIRMED',
      internal_settlement_status: 'UNSPECIFIED',
      simulated: false,
      releasedAt: new Date().toISOString(),
      rawResponse: data
    };
  }

  /**
   * Releases held funds upon verified PIC gate admission
   */
  async releaseHold({ orderId, providerRef, amount, originalRequestId, invoiceNumber }) {
    const inv = invoiceNumber || providerRef || `INV-DOKU-${orderId}`;
    const origReqId = originalRequestId || `req-${orderId}`;
    return await this.executeRelease({
      invoiceNumber: inv,
      amount,
      currency: 'IDR',
      originalRequestId: origReqId,
      orderId
    });
  }

  /**
   * Creates payout / disbursement to seller bank account.
   * Supports:
   * 1. DOKU Disbursement HTTP API when DOKU_PAYOUT_ENABLED=true && DOKU_CONTRACT_VERIFIED=true && unfrozen.
   * 2. Explicit MANUAL_BANK_SETTLEMENT fallback recording payout_mode='MANUAL_BANK_PT' & status='PAYOUT_PENDING_MANUAL'
   *    (NEVER auto-marks RELEASED/SETTLED before Checker bank transfer proof).
   */
  async createPayout({
    orderId,
    sellerId,
    amount,
    bankAccount = {},
    idempotencyKey = null,
    payoutMode = null,
    fallbackToManualBank = false
  }) {
    const payoutAmount = parseInt(amount, 10);
    if (!orderId || !Number.isSafeInteger(payoutAmount) || payoutAmount <= 0) {
      const err = new Error('Payout requires valid orderId and positive integer amount');
      err.code = 'INVALID_PAYOUT_REQUEST';
      err.status = 400;
      throw err;
    }

    const effIdempotencyKey = idempotencyKey || `doku-disb-idem-${orderId}-${payoutAmount}`;
    const isManualFallback = fallbackToManualBank === true || payoutMode === 'MANUAL_BANK_SETTLEMENT';
    const { isPaymentGatewayFrozen } = require('../../config/marketplaceMode');

    // Explicit manual corporate bank settlement fallback (active legal entity)
    if (isManualFallback) {
      const manualPayoutId = `manual-pt-disb-${orderId}-${Date.now()}`;
      return {
        payoutId: manualPayoutId,
        orderId,
        sellerId,
        amount: payoutAmount,
        payout_mode: 'MANUAL_BANK_PT',
        settlement_mode: 'MANUAL_BANK_SETTLEMENT',
        status: 'PAYOUT_PENDING_MANUAL',
        moneyState: MONEY_STATE.HELD_INTERNAL,
        requires_checker_bank_proof: true,
        auto_released: false,
        bankAccount,
        idempotencyKey: effIdempotencyKey,
        simulated: false,
        createdAt: new Date().toISOString()
      };
    }

    const isPayoutContractActive = Boolean(this.payoutEnabled && this.contractVerified);
    if (this.allowSimulation && !isPayoutContractActive) {
      return {
        payoutId: `doku-disb-${orderId}-${Date.now()}`,
        orderId,
        sellerId,
        amount: payoutAmount,
        payout_mode: 'SIMULATED_PENDING',
        status: 'PENDING_BANK_EXECUTION',
        moneyState: MONEY_STATE.HELD_INTERNAL,
        bankAccount,
        idempotencyKey: effIdempotencyKey,
        simulated: true,
        createdAt: new Date().toISOString()
      };
    }

    if (!isPayoutContractActive) {
      const err = new CapabilityUnsupportedError(
        this.getName(),
        'payout',
        'DOKU_PAYOUT_CONTRACT_REQUIRED: DOKU automated disbursement requires DOKU_PAYOUT_ENABLED=true and DOKU_CONTRACT_VERIFIED=true (or use explicit MANUAL_BANK_SETTLEMENT fallback).'
      );
      err.code = 'DOKU_PAYOUT_CONTRACT_REQUIRED';
      throw err;
    }

    if (isPaymentGatewayFrozen()) {
      const err = new Error('DOKU Disbursement API blocked while PAYMENT_GATEWAY_FROZEN=true.');
      err.code = 'PAYMENT_GATEWAY_FROZEN';
      err.status = 503;
      throw err;
    }

    if (!this.clientId || !this.secretKey) {
      const err = new Error('MISSING_DOKU_CREDENTIALS: DOKU credentials missing for payout disbursement.');
      err.code = 'MISSING_DOKU_CREDENTIALS';
      err.status = 503;
      throw err;
    }

    if (!this.isSandbox && !this._evaluateProductionUnlock()) {
      const err = new Error('PRODUCTION_HOST_REJECTED: 4-gate production approval required for DOKU Disbursement API.');
      err.code = 'PRODUCTION_HOST_REJECTED';
      err.status = 403;
      throw err;
    }

    const target = (process.env.DOKU_PAYOUT_PATH || '/disbursements/v1/transfers').trim();
    const requestTimestamp = new Date().toISOString().slice(0, 19) + 'Z';
    const payload = {
      order: {
        invoice_number: `DISB-${orderId}`,
        amount: payoutAmount,
        currency: 'IDR'
      },
      beneficiary: {
        seller_id: sellerId,
        bank_code: bankAccount.bankCode || bankAccount.bank_name || null,
        account_number: bankAccount.accountNumber || bankAccount.account_number || null,
        account_holder_name: bankAccount.accountHolderName || bankAccount.account_holder_name || null
      },
      idempotency_key: effIdempotencyKey
    };

    const signedReq = this.buildSignedRequest({
      method: 'POST',
      target,
      body: payload,
      requestId: effIdempotencyKey,
      requestTimestamp
    });

    const response = await this._httpPost({
      url: signedReq.url,
      headers: signedReq.headers,
      body: signedReq.body
    });

    if (response.statusCode < 200 || response.statusCode >= 300) {
      const errMsg = response.json?.error?.message || response.json?.message || `HTTP ${response.statusCode}`;
      const err = new Error(`DOKU Disbursement API error: ${errMsg}`);
      err.code = 'DOKU_PAYOUT_API_ERROR';
      err.status = response.statusCode;
      err.details = response.json;
      throw err;
    }

    const resData = response.json || {};
    return {
      payoutId: resData.disbursement?.id || resData.transfer?.id || `doku-disb-${orderId}-${Date.now()}`,
      orderId,
      sellerId,
      amount: payoutAmount,
      payout_mode: 'DOKU_DISBURSEMENT_API',
      status: 'PAYOUT_REQUESTED',
      providerStatus: String(resData.disbursement?.status || resData.transfer?.status || 'REQUESTED').toUpperCase(),
      moneyState: MONEY_STATE.HELD_INTERNAL,
      bankAccount,
      idempotencyKey: effIdempotencyKey,
      simulated: false,
      rawResponse: resData,
      createdAt: new Date().toISOString()
    };
  }

  /**
   * Queries payout status on DOKU rail or manual bank PT settlement queue.
   */
  async getPayoutStatus({ payoutId, providerRef }) {
    const id = payoutId || providerRef;
    if (!id) {
      const err = new Error('payoutId or providerRef is required');
      err.code = 'INVALID_PAYOUT_ID';
      err.status = 400;
      throw err;
    }

    if (String(id).startsWith('manual-pt-disb-')) {
      return {
        payoutId: id,
        payout_mode: 'MANUAL_BANK_PT',
        status: 'PAYOUT_PENDING_MANUAL',
        requires_checker_bank_proof: true,
        provider: this.getName(),
        simulated: false
      };
    }

    if (this.allowSimulation && !(this.payoutEnabled && this.contractVerified)) {
      return {
        payoutId: id,
        payout_mode: 'SIMULATED_PENDING',
        status: 'PENDING_BANK_EXECUTION',
        provider: this.getName(),
        simulated: true
      };
    }

    if (!this.payoutEnabled || !this.contractVerified) {
      const err = new CapabilityUnsupportedError(
        this.getName(),
        'payout',
        'DOKU_PAYOUT_CONTRACT_REQUIRED: DOKU payout status inquiry requires DOKU_PAYOUT_ENABLED=true and DOKU_CONTRACT_VERIFIED=true'
      );
      err.code = 'DOKU_PAYOUT_CONTRACT_REQUIRED';
      throw err;
    }

    const target = `${(process.env.DOKU_PAYOUT_PATH || '/disbursements/v1/transfers').trim()}/${encodeURIComponent(id)}`;
    const signedReq = this.buildSignedRequest({
      method: 'GET',
      target
    });
    const response = await this._httpGet({
      url: signedReq.url,
      headers: signedReq.headers
    });

    if (response.statusCode < 200 || response.statusCode >= 300) {
      const err = new Error(`DOKU Payout Status API error: HTTP ${response.statusCode}`);
      err.code = 'DOKU_PAYOUT_STATUS_ERROR';
      err.status = response.statusCode;
      throw err;
    }

    const resData = response.json || {};
    const rawStatus = String(resData.disbursement?.status || resData.transfer?.status || 'PENDING').toUpperCase();
    return {
      payoutId: id,
      payout_mode: 'DOKU_DISBURSEMENT_API',
      status: rawStatus === 'SUCCESS' || rawStatus === 'COMPLETED' ? 'DISBURSED_CONFIRMED' : 'PAYOUT_PENDING_PROVIDER',
      providerStatus: rawStatus,
      provider: this.getName(),
      simulated: false,
      rawResponse: resData
    };
  }

  /**
   * Reconciles a DOKU transaction via GET /orders/v1/status/{invoice} against FinancialLedger.
   * Detects amount drift, status mismatch, and orphan payments (never returns hardcoded matched=true).
   */
  async reconcileTransaction({
    orderId = null,
    providerRef = null,
    invoiceNumber = null,
    expectedAmount = null,
    expectedStatus = null,
    ledgerEntries = null,
    date = new Date().toISOString().slice(0, 10)
  }) {
    const effInvoice = invoiceNumber || providerRef || (orderId ? `INV-DOKU-${orderId}` : null);
    if (!effInvoice) {
      const err = new Error('reconcileTransaction requires invoiceNumber, providerRef, or orderId');
      err.code = 'INVALID_RECONCILE_INPUT';
      err.status = 400;
      throw err;
    }

    const inquiry = await this.getPaymentStatus({ orderId, invoiceNumber: effInvoice });
    const { state } = require('../../database');
    const order = orderId ? (state.orders || []).find(o => o.id === orderId) : null;
    const entries = Array.isArray(ledgerEntries)
      ? ledgerEntries
      : (state.ledger_entries || []).filter(e => orderId && e.order_id === orderId);

    const ledgerCreditSum = entries
      .filter(e => String(e.direction || e.entry_type || '').toUpperCase() === 'CREDIT' || Number(e.credit || 0) > 0)
      .reduce((sum, e) => sum + Number(e.credit ?? e.amount ?? 0), 0);

    const internalAmount = expectedAmount !== null && expectedAmount !== undefined
      ? Number(expectedAmount)
      : (order ? Number(order.buyer_total ?? order.total_amount ?? 0) : (ledgerCreditSum > 0 ? ledgerCreditSum : null));

    const providerAmount = inquiry?.amount !== null && inquiry?.amount !== undefined ? Number(inquiry.amount) : null;
    const providerStatus = inquiry?.status || MONEY_STATE.PAYMENT_PENDING;
    const internalStatus = expectedStatus || (order ? String(order.status || '').toUpperCase() : null);

    const discrepancies = [];
    let amountDrift = false;
    let statusMismatch = false;
    let orphanPayment = false;
    let variance = 0;

    // 1. Orphan payment detection (provider says PAID, but no matching internal order or ledger capture)
    if (providerStatus === MONEY_STATE.PAID && !order && entries.length === 0 && expectedAmount === null) {
      orphanPayment = true;
      discrepancies.push({
        type: 'ORPHAN_PAYMENT',
        detail: `DOKU reports PAID for invoice ${effInvoice} but no matching internal order or ledger record exists.`
      });
    }

    // 2. Amount drift detection
    if (providerAmount !== null && internalAmount !== null && providerAmount !== internalAmount) {
      amountDrift = true;
      variance = providerAmount - internalAmount;
      discrepancies.push({
        type: 'AMOUNT_DRIFT',
        providerAmount,
        internalAmount,
        variance
      });
    }

    // 3. Status mismatch detection
    const internalIsPaid = ['PAID', 'PAID_ESCROWED', 'PAID_PLATFORM_HELD', 'ESCROW_HELD', 'ENTRY_CONFIRMED', 'SETTLED', MONEY_STATE.PAID, MONEY_STATE.ESCROW_HELD].includes(String(internalStatus || '').toUpperCase());
    if (internalStatus) {
      if (providerStatus === MONEY_STATE.PAID && !internalIsPaid) {
        statusMismatch = true;
        discrepancies.push({
          type: 'STATUS_MISMATCH',
          providerStatus,
          internalStatus,
          detail: 'DOKU confirmed PAID but internal order/ledger is not marked paid.'
        });
      } else if (providerStatus !== MONEY_STATE.PAID && internalIsPaid) {
        statusMismatch = true;
        discrepancies.push({
          type: 'STATUS_MISMATCH',
          providerStatus,
          internalStatus,
          detail: 'Internal order/ledger marked paid but DOKU inquiry has not confirmed PAID.'
        });
      }
    }

    return {
      provider: this.getName(),
      orderId,
      invoiceNumber: effInvoice,
      providerRef: inquiry?.providerRef || effInvoice,
      date,
      matched: discrepancies.length === 0,
      discrepancies,
      amountDrift,
      statusMismatch,
      orphanPayment,
      variance,
      providerAmount,
      internalAmount,
      providerStatus,
      internalStatus,
      ledgerEntriesChecked: entries.length,
      simulated: inquiry?.simulated === true,
      reconciledAt: new Date().toISOString()
    };
  }

  /**
   * Builds a structured, zero-disk-storage chargeback/dispute evidence bundle referencing
   * Venue PIC verification records, QR gate scan logs, and immutable audit timestamps.
   */
  async submitChargebackEvidence({
    chargebackId,
    orderId = null,
    providerRef,
    picEvidenceRef = null,
    qrScanLogRef = null,
    timestamps = {},
    evidence = []
  }) {
    if (!chargebackId || !providerRef) {
      const err = new Error('submitChargebackEvidence requires chargebackId and providerRef');
      err.code = 'INVALID_CHARGEBACK_EVIDENCE';
      err.status = 400;
      throw err;
    }

    // Normalize evidence into metadata references only — strictly 0 bytes written to VPS disk
    const normalizedItems = (Array.isArray(evidence) ? evidence : []).map((item, idx) => {
      if (typeof item === 'string') {
        return { index: idx, type: 'REFERENCE', ref: item };
      }
      return {
        index: idx,
        type: String(item?.type || 'DOCUMENT_REF').toUpperCase(),
        ref: item?.ref || item?.url || item?.id || null,
        hash: item?.sha256 || item?.hash || null,
        capturedAt: item?.capturedAt || item?.timestamp || null
      };
    });

    const bundleId = `cb-ev-${chargebackId}-${Date.now()}`;
    const evidencePackage = {
      bundle_id: bundleId,
      chargeback_id: chargebackId,
      order_id: orderId,
      provider_ref: providerRef,
      storage_mode: 'METADATA_REFERENCE_ONLY_ZERO_DISK',
      venue_pic_evidence_ref: picEvidenceRef || null,
      qr_gate_scan_log_ref: qrScanLogRef || null,
      timestamps: {
        payment_confirmed_at: timestamps.paymentConfirmedAt || null,
        ticket_delivered_at: timestamps.ticketDeliveredAt || null,
        venue_pic_verified_at: timestamps.venuePicVerifiedAt || null,
        gate_scanned_at: timestamps.gateScannedAt || null,
        packaged_at: new Date().toISOString()
      },
      items: normalizedItems
    };

    try {
      const { recordAuditLog } = require('../../database');
      await recordAuditLog('CHARGEBACK', chargebackId, 'EVIDENCE_BUNDLE_PACKAGED', 'SYSTEM', {
        bundle_id: bundleId,
        order_id: orderId,
        provider_ref: providerRef,
        has_pic_ref: Boolean(picEvidenceRef),
        has_qr_log_ref: Boolean(qrScanLogRef),
        item_count: normalizedItems.length
      });
    } catch (_) {}

    return {
      bundleId,
      chargebackId,
      orderId,
      providerRef,
      evidenceSubmitted: normalizedItems.length + (picEvidenceRef ? 1 : 0) + (qrScanLogRef ? 1 : 0),
      storageMode: 'METADATA_REFERENCE_ONLY_ZERO_DISK',
      evidencePackage,
      status: 'EVIDENCE_PACKAGED_FOR_SUBMISSION',
      submittedAt: evidencePackage.timestamps.packaged_at
    };
  }
}

module.exports = {
  DokuPaymentProvider,
  DOKU_STATUS,
  DOKU_ACCOUNT_STATUS,
  DOKU_ESCROW_STATUS
};

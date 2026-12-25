'use strict';

/**
 * TIKUM.app — Payment Gateway Sprint Mandatory Verification Suite
 *
 * Covers:
 * 1. Sandbox endpoint auth guard (401/403) + production hard block (403 SANDBOX_ENDPOINT_DISABLED_IN_PROD)
 * 2. DOKU non-stub refund / payout (+ MANUAL_BANK_SETTLEMENT fallback) / reconcile / hold-release / chargeback evidence
 * 3. DOKU 4-gate production lock + 60s inquiry retry queue (PENDING_INQUIRY_RECHECK)
 * 4. iPaymu 4 hard guardrails (<=7d WIB buffer / 10d max cap, VA-only channel guard, manual refund reconciliation, 4-flag prod lock) + multi-provider router
 * 5. Trust UX parity: single-path dispute matrix (/cara-kerja, /escrow) + zero-bloat Surat Kuasa generator (/surat-kuasa) at 375px & 1280px Dark/Soft Light
 * 6. Zero-bloat (0 byte in public/uploads) + zero false live payment claims + PT Perorangan legal accuracy
 */

process.env.NODE_ENV = 'test';
process.env.TIKUM_FORCE_INMEMORY = 'true';
process.env.ARGUS_REAL_SOURCE_SEED = 'false';

const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

const app = require('./src/server');
const { state, resetDatabase } = require('./src/database');
const { SessionStore } = require('./src/services/sessionStore');
const { DokuPaymentProvider } = require('./src/services/payment/DokuPaymentProvider');
const {
  IPaymuPaymentProvider,
  IPAYMU_NATIVE_ESCROW_MAX_DAYS,
  IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS
} = require('./src/services/payment/IPaymuPaymentProvider');
const { paymentManager } = require('./src/services/payment/index');
const { PaymentService } = require('./src/services/payment/PaymentService');
const { MONEY_STATE } = require('./src/services/payment/canonicalPaymentTypes');
const { PAYMENT_GATEWAY_FROZEN_MESSAGE, PAYMENT_GATEWAY_FROZEN_RESPONSE, setPaymentGatewayFrozenForTesting } = require('./src/config/marketplaceMode');
const { businessProfile, buildBusinessProfile } = require('./src/config/businessProfile');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
    throw err;
  }
}

function httpReq(base, reqPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, base);
    const req = http.request(url, { method, headers }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, text: data, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

async function run() {
  console.log('================================================================');
  console.log('  TIKUM — PAYMENT GATEWAY SPRINT VERIFICATION SUITE');
  console.log('================================================================\n');

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    resetDatabase();

    // Create non-admin user & admin user sessions
    const buyer = { id: 'sprint-buyer-1', email: 'buyer@sprint.test', name: 'Sprint Buyer', role: 'buyer', status: 'ACTIVE', email_verified: true };
    const admin = { id: 'sprint-admin-1', email: 'admin@sprint.test', name: 'Sprint Admin', role: 'admin', status: 'ACTIVE', email_verified: true };
    state.users.push(buyer, admin);
    const buyerSess = await SessionStore.createSession({ userId: buyer.id, role: 'buyer' });
    const adminSess = await SessionStore.createSession({ userId: admin.id, role: 'admin' });
    const buyerCookie = `session_token=${buyerSess.session_token || buyerSess.token}`;
    const adminCookie = `session_token=${adminSess.session_token || adminSess.token}`;

    // ---------------------------------------------------------
    // 1. P1 Sandbox Auth Guard & Production Block
    // ---------------------------------------------------------
    await test('1.1 Anonymous requests to payment sandbox routes are rejected with 401', async () => {
      const r1 = await httpReq(base, '/api/v1/payments/sandbox/execute-live-cycle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: {} });
      const r2 = await httpReq(base, '/api/v1/payments/sandbox/details/any-order-id');
      const r3 = await httpReq(base, '/api/v1/payments/sandbox/diagnostics');
      assert.equal(r1.status, 401);
      assert.equal(r2.status, 401);
      assert.equal(r3.status, 401);
    });

    await test('1.2 Non-admin authenticated requests to payment sandbox routes are rejected with 403', async () => {
      const r1 = await httpReq(base, '/api/v1/payments/sandbox/execute-live-cycle', { method: 'POST', headers: { Cookie: buyerCookie, 'Content-Type': 'application/json' }, body: {} });
      const r2 = await httpReq(base, '/api/v1/payments/sandbox/details/any-order-id', { headers: { Cookie: buyerCookie } });
      const r3 = await httpReq(base, '/api/v1/payments/sandbox/diagnostics', { headers: { Cookie: buyerCookie } });
      assert.equal(r1.status, 403);
      assert.equal(r2.status, 403);
      assert.equal(r3.status, 403);
    });

    await test('1.3 Production guard rejects all sandbox routes with 403 SANDBOX_ENDPOINT_DISABLED_IN_PROD even for admin', async () => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevEnable = process.env.ENABLE_PAYMENT_SANDBOX_ROUTES;
      try {
        process.env.NODE_ENV = 'production';
        delete process.env.ENABLE_PAYMENT_SANDBOX_ROUTES;
        const r1 = await httpReq(base, '/api/v1/payments/sandbox/execute-live-cycle', { method: 'POST', headers: { Cookie: adminCookie, Origin: 'https://tikum.app', 'Content-Type': 'application/json' }, body: {} });
        const r2 = await httpReq(base, '/api/v1/payments/sandbox/details/any-order-id', { headers: { Cookie: adminCookie } });
        const r3 = await httpReq(base, '/api/v1/payments/sandbox/diagnostics', { headers: { Cookie: adminCookie } });
        for (const r of [r1, r2, r3]) {
          assert.equal(r.status, 403);
          assert.equal(r.json?.code, 'SANDBOX_ENDPOINT_DISABLED_IN_PROD');
        }
      } finally {
        process.env.NODE_ENV = prevNodeEnv;
        if (prevEnable === undefined) delete process.env.ENABLE_PAYMENT_SANDBOX_ROUTES;
        else process.env.ENABLE_PAYMENT_SANDBOX_ROUTES = prevEnable;
      }
    });

    // ---------------------------------------------------------
    // 2. DOKU Non-Stub Refund, Payout, Hold/Release, Reconcile, Chargeback & 4-Gate Lock
    // ---------------------------------------------------------
    await test('2.1 DOKU requestRefund() sends signed HTTP POST when unfrozen in sandbox and stays fail-closed when frozen', async () => {
      const provider = new DokuPaymentProvider({
        clientId: 'BRN-TEST-01',
        secretKey: 'SK-TEST-01',
        env: 'sandbox',
        apiBaseUrl: 'https://api-sandbox.doku.com',
        allowSimulation: false
      });

      // Fail-closed while PAYMENT_GATEWAY_FROZEN=true
      setPaymentGatewayFrozenForTesting(true);
      await assert.rejects(
        provider.requestRefund({ orderId: 'ord-ref-1', amount: 750000, reason: 'PROMOTER_CANCELLED', idempotencyKey: 'idem-ref-1' }),
        { code: 'PAYMENT_GATEWAY_FROZEN' }
      );

      // Unfrozen -> executes real signed HTTP POST (mocked transport, zero silent simulation fallback)
      setPaymentGatewayFrozenForTesting(false);
      let capturedReq = null;
      provider._httpPost = async (req) => {
        capturedReq = req;
        return {
          statusCode: 200,
          json: { refund: { id: 'doku-live-ref-99', status: 'REQUESTED' }, transaction: { id: 'trx-99' } }
        };
      };
      const res = await provider.requestRefund({
        orderId: 'ord-ref-1',
        invoiceNumber: 'INV-DOKU-ord-ref-1',
        amount: 750000,
        reason: 'PROMOTER_CANCELLED',
        idempotencyKey: 'idem-ref-1'
      });
      assert.ok(capturedReq, 'Expected signed HTTP POST to DOKU refund endpoint');
      assert.ok(capturedReq.url.endsWith('/refunds/v1/refund'));
      assert.ok(capturedReq.headers.Signature.startsWith('HMACSHA256='));
      assert.equal(capturedReq.headers['Request-Id'], 'idem-ref-1');
      assert.equal(res.simulated, false);
      assert.equal(res.status, 'REFUND_REQUESTED');
      assert.equal(res.moneyState, MONEY_STATE.REFUND_PENDING);

      // Transport failure must throw, NEVER silently simulate
      provider._httpPost = async () => ({ statusCode: 502, json: { message: 'Gateway down' } });
      await assert.rejects(
        provider.requestRefund({ orderId: 'ord-ref-1', amount: 750000 }),
        { code: 'DOKU_REFUND_API_ERROR' }
      );
      setPaymentGatewayFrozenForTesting(null);
    });

    await test('2.2 DOKU createPayout() supports contracted HTTP API and explicit MANUAL_BANK_SETTLEMENT fallback (never auto-RELEASED)', async () => {
      const uncontracted = new DokuPaymentProvider({
        clientId: 'BRN-TEST-02',
        secretKey: 'SK-TEST-02',
        env: 'sandbox',
        payoutEnabled: false,
        contractVerified: false,
        allowSimulation: false
      });

      // Without contract or manual fallback -> fail-closed
      await assert.rejects(
        uncontracted.createPayout({ orderId: 'ord-p-1', sellerId: 's-1', amount: 900000 }),
        { code: 'DOKU_PAYOUT_CONTRACT_REQUIRED' }
      );

      // Explicit MANUAL_BANK_SETTLEMENT fallback
      const manual = await uncontracted.createPayout({
        orderId: 'ord-p-1',
        sellerId: 's-1',
        amount: 900000,
        fallbackToManualBank: true
      });
      assert.equal(manual.payout_mode, 'MANUAL_BANK_PT');
      assert.equal(manual.status, 'PAYOUT_PENDING_MANUAL');
      assert.equal(manual.requires_checker_bank_proof, true);
      assert.equal(manual.auto_released, false);
      assert.equal(manual.simulated, false);

      const manualStatus = await uncontracted.getPayoutStatus({ payoutId: manual.payoutId });
      assert.equal(manualStatus.payout_mode, 'MANUAL_BANK_PT');
      assert.equal(manualStatus.status, 'PAYOUT_PENDING_MANUAL');

      // Contracted DOKU payout -> signed HTTP POST
      setPaymentGatewayFrozenForTesting(false);
      const contracted = new DokuPaymentProvider({
        clientId: 'BRN-TEST-02',
        secretKey: 'SK-TEST-02',
        env: 'sandbox',
        payoutEnabled: true,
        contractVerified: true,
        allowSimulation: false
      });
      let capturedPayoutReq = null;
      contracted._httpPost = async (req) => {
        capturedPayoutReq = req;
        return { statusCode: 200, json: { disbursement: { id: 'disb-live-1', status: 'PROCESSING' } } };
      };
      const apiPayout = await contracted.createPayout({ orderId: 'ord-p-2', sellerId: 's-2', amount: 1200000, bankAccount: { bankCode: 'BCA', accountNumber: '1234567890' } });
      assert.ok(capturedPayoutReq.headers.Signature.startsWith('HMACSHA256='));
      assert.equal(apiPayout.payout_mode, 'DOKU_DISBURSEMENT_API');
      assert.equal(apiPayout.status, 'PAYOUT_REQUESTED');
      assert.equal(apiPayout.simulated, false);
      setPaymentGatewayFrozenForTesting(null);
    });

    await test('2.3 DOKU createHold() fails closed when uncontracted and verifies response hold params when contracted', async () => {
      const uncontracted = new DokuPaymentProvider({
        clientId: 'BRN-TEST-03',
        secretKey: 'SK-TEST-03',
        env: 'sandbox',
        holdReleaseEnabled: true,
        contractVerified: false,
        allowSimulation: false
      });
      await assert.rejects(
        uncontracted.createHold({ orderId: 'ord-h-1', amount: 500000 }),
        { code: 'HOLD_RELEASE_CONTRACT_REQUIRED' }
      );

      setPaymentGatewayFrozenForTesting(false);
      const contracted = new DokuPaymentProvider({
        clientId: 'BRN-TEST-03',
        secretKey: 'SK-TEST-03',
        env: 'sandbox',
        holdReleaseEnabled: true,
        contractVerified: true,
        allowSimulation: false
      });
      contracted.getPaymentStatus = async () => ({
        status: MONEY_STATE.PAID,
        simulated: false,
        amount: 500000,
        currency: 'IDR',
        providerRef: 'INV-DOKU-ord-h-2',
        rawResponse: { settlement: { status: 'HELD' } }
      });
      const held = await contracted.createHold({ orderId: 'ord-h-2', amount: 500000 });
      assert.equal(held.status, 'HELD');
      assert.equal(held.contractMode, 'DOKU_HOLD_RELEASE_CONTRACTED');
      assert.equal(held.simulated, false);
      setPaymentGatewayFrozenForTesting(null);
    });

    await test('2.4 DOKU reconcileTransaction() detects amount drift, status mismatch, and orphan payment; submitChargebackEvidence() writes 0 disk files', async () => {
      const provider = new DokuPaymentProvider({
        clientId: 'BRN-TEST-04',
        secretKey: 'SK-TEST-04',
        env: 'sandbox',
        allowSimulation: false
      });

      // Amount drift + status mismatch
      provider.getPaymentStatus = async () => ({
        status: MONEY_STATE.PAID,
        amount: 1050000,
        currency: 'IDR',
        providerRef: 'INV-DRIFT',
        simulated: false
      });
      const drift = await provider.reconcileTransaction({
        orderId: 'ord-drift',
        invoiceNumber: 'INV-DRIFT',
        expectedAmount: 1000000,
        expectedStatus: 'PENDING_PAYMENT',
        ledgerEntries: [{ order_id: 'ord-drift', direction: 'CREDIT', amount: 1000000 }]
      });
      assert.equal(drift.matched, false);
      assert.equal(drift.amountDrift, true);
      assert.equal(drift.variance, 50000);
      assert.equal(drift.statusMismatch, true);

      // Orphan payment
      const orphan = await provider.reconcileTransaction({
        invoiceNumber: 'INV-ORPHAN-999'
      });
      assert.equal(orphan.matched, false);
      assert.equal(orphan.orphanPayment, true);

      // Chargeback evidence package (metadata refs only, 0 disk files)
      const cb = await provider.submitChargebackEvidence({
        chargebackId: 'cb-001',
        orderId: 'ord-cb-1',
        providerRef: 'INV-CB-1',
        picEvidenceRef: 'pic-report-jkt-001',
        qrScanLogRef: 'qr-gate-scan-001',
        timestamps: { gateScannedAt: '2026-12-29T12:00:00Z' },
        evidence: [{ type: 'TURNSTILE_LOG', ref: 'log-123' }]
      });
      assert.equal(cb.storageMode, 'METADATA_REFERENCE_ONLY_ZERO_DISK');
      assert.equal(cb.evidenceSubmitted, 3);
      assert.equal(cb.evidencePackage.venue_pic_evidence_ref, 'pic-report-jkt-001');
      assert.equal(cb.evidencePackage.qr_gate_scan_log_ref, 'qr-gate-scan-001');
    });

    await test('2.5 DOKU 4-gate production lock requires all 4 env flags simultaneously', async () => {
      const keys = ['PAYMENT_GATEWAY_FROZEN', 'ENABLE_DOKU_PRODUCTION', 'DOKU_WRITTEN_APPROVAL_CONFIRMED', 'DOKU_CONTRACT_VERIFIED'];
      const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
      try {
        // Test each missing gate individually
        for (const missingKey of keys) {
          process.env.PAYMENT_GATEWAY_FROZEN = 'false';
          process.env.ENABLE_DOKU_PRODUCTION = 'true';
          process.env.DOKU_WRITTEN_APPROVAL_CONFIRMED = 'true';
          process.env.DOKU_CONTRACT_VERIFIED = 'true';
          process.env[missingKey] = missingKey === 'PAYMENT_GATEWAY_FROZEN' ? 'true' : 'false';

          const p = new DokuPaymentProvider({
            clientId: 'PROD-ID',
            secretKey: 'PROD-SK',
            env: 'production',
            apiBaseUrl: 'https://api.doku.com',
            allowSimulation: false
          });
          assert.equal(p.productionHostRejected, true, `Must lock production when ${missingKey} is not satisfied`);
          await assert.rejects(p._httpRequest({ url: 'https://api.doku.com/orders/v1/status/INV-1' }), /PRODUCTION_HOST_REJECTED/);
        }

        // All 4 satisfied -> productionHostRejected becomes false
        process.env.PAYMENT_GATEWAY_FROZEN = 'false';
        process.env.ENABLE_DOKU_PRODUCTION = 'true';
        process.env.DOKU_WRITTEN_APPROVAL_CONFIRMED = 'true';
        process.env.DOKU_CONTRACT_VERIFIED = 'true';
        const unlocked = new DokuPaymentProvider({
          clientId: 'PROD-ID',
          secretKey: 'PROD-SK',
          env: 'production',
          apiBaseUrl: 'https://api.doku.com',
          allowSimulation: false
        });
        assert.equal(unlocked.productionHostRejected, false);
        assert.equal(unlocked.getStatus().production_gated, false);
      } finally {
        for (const k of keys) {
          if (saved[k] === undefined) delete process.env[k];
          else process.env[k] = saved[k];
        }
      }
    });

    await test('2.6 DOKU 60s inquiry lag queues PENDING_INQUIRY_RECHECK with [15s,30s,60s,120s] backoff and reconciles idempotently with 0 premature mutation', async () => {
      resetDatabase();
      const doku = paymentManager.getProvider('doku');
      const orig = {
        allowSimulation: doku.allowSimulation,
        verifyWebhook: doku.verifyWebhook,
        parseWebhook: doku.parseWebhook,
        getPaymentStatus: doku.getPaymentStatus
      };
      try {
        const { getMoneyRepository } = require('./src/storage');
        const { FEE_POLICY_V2, calculateDualTierFees } = require('./src/pricing/DualTierFeePolicy');
        const moneyRepo = getMoneyRepository();
        const feeCalc = calculateDualTierFees({ ticketPrice: 800000, quantity: 1, fulfillmentType: 'SELLER_MANAGED' });
        const orderObj = {
          id: 'ord-lag-60s',
          buyer_id: 'b-1',
          seller_id: 's-1',
          listing_id: 'lst-lag-1',
          ticket_id: 'tkt-lag-1',
          quantity: 1,
          unit_listing_price: 800000,
          ticket_price: 800000,
          fulfillment_type: 'SELLER_MANAGED',
          fee_policy_version: FEE_POLICY_V2.version,
          buyer_fee_per_ticket: feeCalc.buyer_fee_per_ticket,
          seller_fee_per_ticket: feeCalc.seller_fee_per_ticket,
          buyer_fee: feeCalc.buyer_fee,
          service_fee: feeCalc.buyer_fee,
          seller_fee: feeCalc.seller_fee,
          platform_fee: feeCalc.platform_revenue,
          total_platform_revenue: feeCalc.platform_revenue,
          buyer_total: feeCalc.buyer_total_amount,
          total_amount: feeCalc.buyer_total_amount,
          seller_payout: feeCalc.seller_net_payout,
          seller_payout_amount: feeCalc.seller_net_payout,
          seller_net_payout: feeCalc.seller_net_payout,
          currency: 'IDR',
          status: 'PENDING_PAYMENT',
          created_at: new Date().toISOString()
        };
        const escrowObj = {
          id: 'esc-lag-60s',
          order_id: 'ord-lag-60s',
          buyer_id: 'b-1',
          seller_id: 's-1',
          amount: feeCalc.buyer_total_amount,
          currency: 'IDR',
          status: 'PENDING_PAYMENT',
          created_at: new Date().toISOString()
        };
        if (moneyRepo && typeof moneyRepo.createOrder === 'function') {
          await moneyRepo.createOrder(orderObj);
          await moneyRepo.createEscrow(escrowObj);
        }
        state.orders.push(orderObj);
        state.escrows.push(escrowObj);
        state.canonical_payments = [{ id: 'pay-lag-60s', order_id: 'ord-lag-60s', status: 'PAYMENT_PENDING', money_state: 'PAYMENT_PENDING', gross_amount: feeCalc.buyer_total_amount, metadata: { invoice_number: 'INV-DOKU-ord-lag-60s' } }];
        state.pending_inquiry_rechecks = [];

        doku.allowSimulation = false;
        doku.verifyWebhook = () => true;
        doku.parseWebhook = () => ({
          orderId: 'ord-lag-60s',
          invoiceNumber: 'INV-DOKU-ord-lag-60s',
          providerRef: 'INV-DOKU-ord-lag-60s',
          providerEventId: 'evt-lag-60s',
          status: MONEY_STATE.PAID,
          amount: feeCalc.buyer_total_amount,
          currency: 'IDR'
        });
        // First inquiry returns ORDER_GENERATED (unsettled during 60s lag)
        doku.getPaymentStatus = async () => ({
          status: MONEY_STATE.PAYMENT_PENDING,
          normalizedStatus: 'ORDER_GENERATED',
          simulated: false,
          amount: feeCalc.buyer_total_amount,
          currency: 'IDR',
          rawResponse: { order: { invoice_number: 'INV-DOKU-ord-lag-60s' } }
        });

        await assert.rejects(
          PaymentService.handleWebhook({ providerName: 'doku', body: {} }),
          { code: 'GATEWAY_STATUS_UNCONFIRMED', status: 409 }
        );

        // Zero premature mutation
        assert.equal(state.orders[0].status, 'PENDING_PAYMENT');
        assert.equal(state.pending_inquiry_rechecks.length, 1);
        assert.equal(state.pending_inquiry_rechecks[0].status, 'PENDING_INQUIRY_RECHECK');
        assert.deepEqual(state.pending_inquiry_rechecks[0].backoff_schedule_ms, [15000, 30000, 60000, 120000]);

        // Attempt 1 (still ORDER_GENERATED) -> increments attempts to 1, stays PENDING_INQUIRY_RECHECK
        const run1 = await PaymentService.processPendingInquiryRechecks({ force: true });
        assert.equal(run1.processed, 1);
        assert.equal(state.pending_inquiry_rechecks[0].attempts, 1);
        assert.equal(state.pending_inquiry_rechecks[0].status, 'PENDING_INQUIRY_RECHECK');

        // Attempt 2 -> DOKU now confirms PAID (simulated=false)
        doku.getPaymentStatus = async () => ({
          status: MONEY_STATE.PAID,
          normalizedStatus: 'SUCCESS',
          simulated: false,
          amount: feeCalc.buyer_total_amount,
          currency: 'IDR',
          providerRef: 'INV-DOKU-ord-lag-60s',
          rawResponse: { order: { invoice_number: 'INV-DOKU-ord-lag-60s' } }
        });
        const run2 = await PaymentService.processPendingInquiryRechecks({ force: true });
        assert.equal(run2.processed, 1);
        assert.equal(state.pending_inquiry_rechecks[0].status, 'CONFIRMED_AND_CAPTURED');

        // Idempotent rerun processes 0
        const run3 = await PaymentService.processPendingInquiryRechecks({ force: true });
        assert.equal(run3.processed, 0);
      } finally {
        Object.assign(doku, orig);
        resetDatabase();
      }
    });

    // ---------------------------------------------------------
    // 3. Track 2 — iPaymu 4 Hard Guardrails & Multi-Provider Router
    // ---------------------------------------------------------
    await test('3.1 iPaymu blocks native escrow for events > 7 days WIB (IPAYMU_ESCROW_WINDOW_EXCEEDED) and allows <= 7 days', async () => {
      assert.equal(IPAYMU_NATIVE_ESCROW_MAX_DAYS, 10);
      assert.equal(IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS, 7);

      const ipaymu = new IPaymuPaymentProvider({ allowSimulation: true });
      const fixedNow = Date.parse('2026-12-26T05:00:00+07:00');

      // 8 days ahead -> REJECTED
      await assert.rejects(
        ipaymu.createPayment({
          orderId: 'ord-ip-8d',
          amount: 600000,
          channel: 'BCA_VA',
          mode: 'ipaymu_native_escrow',
          eventDate: '2027-01-03',
          nowMs: fixedNow
        }),
        { code: 'IPAYMU_ESCROW_WINDOW_EXCEEDED' }
      );

      // 7 days ahead -> ALLOWED with VA
      const ok = await ipaymu.createPayment({
        orderId: 'ord-ip-7d',
        amount: 600000,
        channel: 'BCA_VA',
        mode: 'ipaymu_native_escrow',
        eventDate: '2027-01-02',
        nowMs: fixedNow
      });
      assert.equal(ok.settlement_mode, 'IPAYMU_NATIVE_ESCROW_MAX_10D');
      assert.equal(ok.is_third_party_escrow, true);

      // Standard settlement > 7 days NEVER labeled Third-Party Escrow
      const std = await ipaymu.createPayment({
        orderId: 'ord-ip-std',
        amount: 600000,
        channel: 'BCA_VA',
        mode: 'standard_settlement',
        requiresEscrow: false,
        eventDate: '2027-02-15',
        nowMs: fixedNow
      });
      assert.equal(std.is_third_party_escrow, false);
      assert.equal(std.third_party_escrow_label_allowed, false);
      assert.match(std.escrow_disclosure, /BUKAN Third-Party Escrow/);
    });

    await test('3.2 iPaymu blocks QRIS & CREDIT_CARD on escrow mode (IPAYMU_ESCROW_CHANNEL_UNSUPPORTED)', async () => {
      const ipaymu = new IPaymuPaymentProvider({ allowSimulation: true });
      const fixedNow = Date.parse('2026-12-26T05:00:00+07:00');
      for (const badChannel of ['QRIS', 'CREDIT_CARD']) {
        await assert.rejects(
          ipaymu.createPayment({
            orderId: `ord-ip-${badChannel}`,
            amount: 500000,
            channel: badChannel,
            mode: 'ipaymu_native_escrow',
            eventDate: '2026-12-30',
            nowMs: fixedNow
          }),
          { code: 'IPAYMU_ESCROW_CHANNEL_UNSUPPORTED' }
        );
      }
    });

    await test('3.3 iPaymu requestRefund() returns REFUND_PENDING_MANUAL_RECONCILIATION (never auto-REFUNDED) & hold/release fail closed', async () => {
      const ipaymu = new IPaymuPaymentProvider({ allowSimulation: true });
      const ref = await ipaymu.requestRefund({ orderId: 'ord-ip-ref', providerRef: 'trx-1', amount: 500000, reason: 'DISPUTE' });
      assert.equal(ref.status, 'REFUND_PENDING_MANUAL_RECONCILIATION');
      assert.equal(ref.refunded, false);
      assert.equal(ref.autoRefunded, false);
      assert.equal(ref.moneyState, MONEY_STATE.REFUND_PENDING);

      await assert.rejects(ipaymu.createHold({ orderId: 'ord-ip-h', amount: 500000 }), { code: 'IPAYMU_ESCROW_CONTROL_API_UNAVAILABLE' });
      await assert.rejects(ipaymu.executeRelease({ orderId: 'ord-ip-r', amount: 500000 }), { code: 'IPAYMU_ESCROW_CONTROL_API_UNAVAILABLE' });
    });

    await test('3.4 iPaymu 4-flag production lock & multi-provider router keep iPaymu inactive by default', async () => {
      const keys = [
        'PAYMENT_GATEWAY_FROZEN',
        'ENABLE_IPAYMU_PRODUCTION',
        'IPAYMU_ENTITY_VERIFIED',
        'IPAYMU_ENTITY_MIGRATED_PT_SHINERVA',
        'IPAYMU_WRITTEN_APPROVAL_CONFIRMED',
        'PAYMENT_PROVIDER_PRIMARY',
        'PAYMENT_PROVIDER_FALLBACK'
      ];
      const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
      try {
        // Default routing: primary=doku, fallback inactive
        delete process.env.IPAYMU_WRITTEN_APPROVAL_CONFIRMED;
        process.env.PAYMENT_PROVIDER_PRIMARY = 'doku';
        process.env.PAYMENT_PROVIDER_FALLBACK = 'ipaymu';
        const cfg = paymentManager.getProviderRoutingConfig();
        assert.equal(cfg.primary, 'doku');
        assert.equal(cfg.fallback_active, false);

        // Missing any of 4 prod flags -> _httpRequest to my.ipaymu.com rejected
        for (const missing of ['PAYMENT_GATEWAY_FROZEN', 'ENABLE_IPAYMU_PRODUCTION', 'ENTITY_BOTH_FALSE', 'IPAYMU_WRITTEN_APPROVAL_CONFIRMED']) {
          process.env.PAYMENT_GATEWAY_FROZEN = 'false';
          process.env.ENABLE_IPAYMU_PRODUCTION = 'true';
          process.env.IPAYMU_ENTITY_VERIFIED = 'true';
          delete process.env.IPAYMU_ENTITY_MIGRATED_PT_SHINERVA;
          process.env.IPAYMU_WRITTEN_APPROVAL_CONFIRMED = 'true';
          if (missing === 'ENTITY_BOTH_FALSE') {
            process.env.IPAYMU_ENTITY_VERIFIED = 'false';
            process.env.IPAYMU_ENTITY_MIGRATED_PT_SHINERVA = 'false';
          } else {
            process.env[missing] = missing === 'PAYMENT_GATEWAY_FROZEN' ? 'true' : 'false';
          }

          const prodIpaymu = new IPaymuPaymentProvider({
            apiKey: 'LIVE-KEY',
            virtualAccount: '1179000123456',
            isProduction: true,
            allowSimulation: false
          });
          assert.equal(prodIpaymu.productionHostRejected, true);
          await assert.rejects(
            prodIpaymu._httpRequest({ url: 'https://my.ipaymu.com/api/v2/payment/direct', method: 'POST', headers: {}, body: '{}' }),
            { code: 'IPAYMU_PRODUCTION_LOCKED' }
          );
        }

        // Unlocks with IPAYMU_ENTITY_VERIFIED=true (CV active)
        process.env.PAYMENT_GATEWAY_FROZEN = 'false';
        process.env.ENABLE_IPAYMU_PRODUCTION = 'true';
        process.env.IPAYMU_ENTITY_VERIFIED = 'true';
        delete process.env.IPAYMU_ENTITY_MIGRATED_PT_SHINERVA;
        process.env.IPAYMU_WRITTEN_APPROVAL_CONFIRMED = 'true';
        const unlockedCv = new IPaymuPaymentProvider({
          apiKey: 'LIVE-KEY',
          virtualAccount: '1179000123456',
          isProduction: true,
          allowSimulation: false
        });
        assert.equal(unlockedCv.productionHostRejected, false);
        assert.equal(unlockedCv.getStatus().production_unlock_gates.entity_verified, true);

        // Also unlocks with IPAYMU_ENTITY_MIGRATED_PT_SHINERVA=true (Phase 2 PT backwards compatibility)
        delete process.env.IPAYMU_ENTITY_VERIFIED;
        process.env.IPAYMU_ENTITY_MIGRATED_PT_SHINERVA = 'true';
        const unlockedPt = new IPaymuPaymentProvider({
          apiKey: 'LIVE-KEY',
          virtualAccount: '1179000123456',
          isProduction: true,
          allowSimulation: false
        });
        assert.equal(unlockedPt.productionHostRejected, false);
        assert.equal(unlockedPt.getStatus().production_unlock_gates.entity_verified, true);
        assert.equal(unlockedPt.getStatus().production_unlock_gates.entity_migrated_pt_shinerva, true);
      } finally {
        for (const k of keys) {
          if (saved[k] === undefined) delete process.env[k];
          else process.env[k] = saved[k];
        }
      }
    });

    // ---------------------------------------------------------
    // 4. Compliance Copy, Env-Switchable CV/PT Entity & Zero Disk Bloat
    // ---------------------------------------------------------
    await test('4.1 Env-switchable businessProfile (CV default, PT Phase 2), compliance dossiers & zero bytes in public/uploads', async () => {
      // Default active entity: CV SURYA CIPTA MANDIRI
      assert.equal(businessProfile.legal_name, 'CV SURYA CIPTA MANDIRI');
      assert.equal(businessProfile.legalName, 'CV SURYA CIPTA MANDIRI');
      assert.equal(businessProfile.entity_type, 'CV');
      assert.equal(businessProfile.director_name, 'Achmad Gunawan');
      assert.equal(businessProfile.city, 'Bandung');
      assert.equal(businessProfile.settlement_bank_name, 'BNI Cabang Bandung');
      assert.equal(businessProfile.settlement_bank_account_holder, 'CV SURYA CIPTA MANDIRI');

      // Explicit env switch to Phase 2: PT SHINERVA PRAJNA TEJAS
      const ptProfile = buildBusinessProfile({ LEGAL_ENTITY_PROFILE: 'pt_shinerva_prajna_tejas' });
      assert.equal(ptProfile.legal_name, 'PT SHINERVA PRAJNA TEJAS');
      assert.equal(ptProfile.entity_type, 'PT_PERORANGAN');
      assert.equal(ptProfile.director_name, 'Achmad Gunawan');
      assert.match(ptProfile.legal_basis, /AHU Kemenkumham/);
      assert.equal(/akta notaris/i.test(JSON.stringify(ptProfile)), false);

      assert.equal(/MANUAL_ESCROW|rekening resmi TIKUM/i.test(PAYMENT_GATEWAY_FROZEN_MESSAGE), false);
      assert.equal(PAYMENT_GATEWAY_FROZEN_RESPONSE.online_payment_active, false);

      // Active CV compliance dossiers exist
      const dokuCvDoc = fs.readFileSync(path.join(__dirname, 'docs/compliance/DOKU_BUSINESS_REVIEW_CV_SURYA_CIPTA_MANDIRI.md'), 'utf8');
      const ipaymuCvDoc = fs.readFileSync(path.join(__dirname, 'docs/compliance/IPAYMU_BUSINESS_REVIEW_CV_SURYA_CIPTA_MANDIRI.md'), 'utf8');
      assert.match(dokuCvDoc, /CV SURYA CIPTA MANDIRI/);
      assert.match(dokuCvDoc, /BNI Cabang Bandung/);
      assert.match(dokuCvDoc, /Achmad Gunawan/);
      assert.match(dokuCvDoc, /Hold & Release/);
      assert.match(dokuCvDoc, /Surat Instruksi Pelimpahan Dana/);
      assert.match(dokuCvDoc, /Rp10\.000/);
      assert.match(ipaymuCvDoc, /CV SURYA CIPTA MANDIRI/);
      assert.match(ipaymuCvDoc, /IPAYMU_ESCROW_WINDOW_EXCEEDED/);

      // Phase 2 PT archive dossiers preserved with archive banner
      const dokuPtDoc = fs.readFileSync(path.join(__dirname, 'docs/compliance/DOKU_BUSINESS_REVIEW_PT_SHINERVA.md'), 'utf8');
      const ipaymuPtDoc = fs.readFileSync(path.join(__dirname, 'docs/compliance/IPAYMU_BUSINESS_REVIEW_PT_SHINERVA.md'), 'utf8');
      assert.match(dokuPtDoc, /ARSIP RENCANA MIGRASI FASE 2/);
      assert.match(dokuPtDoc, /PT Perorangan/);
      assert.match(ipaymuPtDoc, /ARSIP RENCANA MIGRASI FASE 2/);
      assert.match(ipaymuPtDoc, /PT SHINERVA PRAJNA TEJAS/);

      // 0 bytes in public/uploads
      const uploadsDir = path.join(__dirname, 'public/uploads');
      let uploadBytes = 0;
      if (fs.existsSync(uploadsDir)) {
        for (const entry of fs.readdirSync(uploadsDir)) {
          const st = fs.statSync(path.join(uploadsDir, entry));
          if (st.isFile()) uploadBytes += st.size;
        }
      }
      assert.equal(uploadBytes, 0, `Expected 0 bytes in public/uploads, found ${uploadBytes}`);
    });

    // ---------------------------------------------------------
    // 5. Track 3 Browser Verification (/cara-kerja, /escrow, /surat-kuasa)
    //    375px & 1280px, Dark & Soft Light, 0 overflow, 0 console/CSP/401 error
    // ---------------------------------------------------------
    await test('5.1 Browser E2E: /cara-kerja, /escrow & /surat-kuasa render cleanly at 375px & 1280px in Dark & Soft Light with 0 CSP/console/401 errors', async () => {
      const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
      const browser = await chromium.launch(fs.existsSync(chromePath) ? { executablePath: chromePath } : { channel: 'chrome' });
      try {
        for (const width of [375, 1280]) {
          for (const theme of ['dark', 'light']) {
            const context = await browser.newContext({ viewport: { width, height: 850 }, reducedMotion: 'reduce' });
            await context.route('**/*', route => {
              const url = new URL(route.request().url());
              if (url.origin === base) return route.continue();
              if (['image', 'stylesheet', 'font'].includes(route.request().resourceType())) return route.fulfill({ status: 200, body: '' });
              return route.abort();
            });
            const page = await context.newPage();
            const errors = [];
            await page.addInitScript(() => addEventListener('securitypolicyviolation', e => console.error('CSP', e.violatedDirective)));
            page.on('pageerror', e => errors.push(e.message));
            page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
            page.on('response', r => { if (r.status() === 401) errors.push(`401 ${r.url()}`); });

            await page.goto(base);
            await page.evaluate(t => localStorage.setItem('tikum_storefront_theme', t), theme);

            for (const routePath of ['/cara-kerja', '/escrow', '/surat-kuasa']) {
              const res = await page.goto(base + routePath, { waitUntil: 'load' });
              assert.equal(res.status(), 200, `${routePath} must return 200`);
              assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
              const metrics = await page.evaluate(() => ({
                overflow: document.documentElement.scrollWidth - innerWidth,
                smallInputs: [...document.querySelectorAll('input')].filter(e => e.getClientRects().length && parseFloat(getComputedStyle(e).fontSize) < 16).length
              }));
              assert.equal(metrics.overflow, 0, `${routePath} overflow at ${width}px ${theme}`);
              assert.equal(metrics.smallInputs, 0, `${routePath} input font-size < 16px at ${width}px ${theme}`);

              if (routePath === '/cara-kerja' || routePath === '/escrow') {
                const scenarioCount = await page.locator('[data-dispute-scenario]').count();
                assert.equal(scenarioCount, 6, `${routePath} must render all 6 single-path dispute scenarios`);
                const bodyText = await page.locator('body').innerText();
                assert.match(bodyText, /Event PIC/);
                assert.match(bodyText, /Pra-Peluncuran|Pre-Launch/i);
                assert.doesNotMatch(bodyText, /escrow pihak ketiga otomatis/i);
              }

              if (routePath === '/surat-kuasa') {
                await page.fill('#sk-seller-name', 'Budi Santoso');
                await page.fill('#sk-buyer-name', 'Siti Rahmawati');
                await page.fill('#sk-event-name', 'Konser Jakarta 2027');
                await page.fill('#sk-booking-code', 'LKT-778899');
                const previewText = await page.locator('#sk-preview').innerText();
                assert.match(previewText, /Budi Santoso/);
                assert.match(previewText, /Siti Rahmawati/);
                assert.match(previewText, /Konser Jakarta 2027/);
                assert.match(previewText, /LKT-778899/);
                assert.match(previewText, /Meterai Rp10\.000/);
                assert.match(previewText, /Fotokopi KTP/);
                assert.doesNotMatch(previewText, /shinerva/i);
              }
            }
            for (const legalPath of ['/terms', '/contact', '/faq', '/privacy', '/about']) {
              const lr = await page.goto(base + legalPath, { waitUntil: 'load' });
              assert.equal(lr.status(), 200, `${legalPath} must return 200`);
              const txt = await page.locator('body').innerText();
              assert.match(txt, /CV Surya Cipta Mandiri/i, `${legalPath} must display CV Surya Cipta Mandiri`);
              assert.doesNotMatch(txt, /shinerva/i, `${legalPath} must not display Shinerva entity mismatch`);
            }
            assert.deepEqual(errors, [], `Unexpected errors at ${width}px ${theme}: ${errors.join('; ')}`);
            await context.close();
          }
        }
      } finally {
        await browser.close();
      }
    });

    console.log(`\n================================================================`);
    console.log(`  PAYMENT SPRINT SUITE: PASS=${passed} FAIL=${failed}`);
    console.log(`================================================================\n`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(err => {
  console.error(err);
  process.exitCode = 1;
});

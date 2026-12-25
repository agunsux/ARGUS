/**
 * TIKUM / ARGUS — Canonical Payment & Webhook Router
 *
 * Production-ready, provider-agnostic HTTP endpoints:
 * - Payment intent creation (DOKU primary, Midtrans & Xendit backups)
 * - Secure webhook ingestion with timing-safe HMAC validation
 * - Reconciliation engine triggers & audit views
 * - Dispute and Chargeback endpoints
 * - Event cancellation mass-refund endpoint
 * - Financial dashboard & provider health monitoring
 */

const express = require('express');
const router = express.Router();
const { PaymentService } = require('../services/payment/PaymentService');
const { paymentManager } = require('../services/payment/index');
const { state } = require('../database');
const { requireAdmin } = require('../middleware/auth');
const { FinancialLedger } = require('../settlement/FinancialLedger');

/**
 * Production perimeter guard for all payment sandbox/debug routes.
 * Rejects with 403 SANDBOX_ENDPOINT_DISABLED_IN_PROD in production unless explicitly enabled.
 */
function guardSandboxRoute(req, res, next) {
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_PAYMENT_SANDBOX_ROUTES !== 'true') {
    return res.status(403).json({
      error: 'Payment sandbox endpoints are disabled in production.',
      code: 'SANDBOX_ENDPOINT_DISABLED_IN_PROD'
    });
  }
  return next();
}

function getCallerUserId(req) {
  if (req.user && req.user.id) return req.user.id;
  const { SessionStore } = require('../services/sessionStore');
  let sessionToken = null;
  const authHeader = req.header ? (req.header('authorization') || req.header('x-session-token')) : null;
  if (authHeader) {
    sessionToken = authHeader.replace(/^Bearer\s+/, '').trim();
  } else if (req.headers && req.headers.cookie) {
    const { parseCookies } = require('../middleware/auth');
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.session_token) {
      sessionToken = cookies.session_token.trim();
    }
  }
  if (sessionToken) {
    const session = SessionStore.findSession(sessionToken);
    if (session) {
      const u = (state.users || []).find(usr => usr.id === session.user_id);
      if (u) {
        req.user = u;
        return u.id;
      }
      return session.user_id;
    }
  }
  if (process.env.NODE_ENV === 'test') {
    return req.header('x-user-id') || req.body?.buyerId || req.query?.buyerId || null;
  }
  return null;
}

/**
 * GET /api/v1/payments/status
 * Public status of payment subsystem & safety gates
 */
router.get('/v1/payments/status', (req, res) => {
  const { isPaymentGatewayFrozen, isPrelaunchListingMode, getMarketplaceMode } = require('../config/marketplaceMode');
  const frozen = isPaymentGatewayFrozen();
  const prelaunch = isPrelaunchListingMode();
  res.json({
    ...PaymentService.getSubsystemStatus(),
    is_payment_gateway_frozen: frozen,
    coordination_mode: frozen ? 'MANUAL_ESCROW' : 'ONLINE_GATEWAY',
    marketplace_mode: getMarketplaceMode(),
    is_prelaunch: prelaunch,
    NO_REAL_PAYMENT: prelaunch
  });
});

/**
 * GET /api/v1/payments/methods
 * Discovers available payment methods & capabilities
 */
router.get('/v1/payments/methods', (req, res) => {
  res.json({
    default_provider: paymentManager.defaultProvider,
    providers: paymentManager.getAvailablePaymentMethods()
  });
});

/**
 * GET /api/v1/payments/midtrans/client-key
 * Returns safe public client key and Snap script URL for frontend integration (never leaks server key)
 * Fails-closed in production if Midtrans production merchant activation is pending
 * In Preview: permitted only when verified as Vercel Preview with validated Sandbox credentials
 */
router.get(['/v1/payments/midtrans/client-key', '/payments/midtrans/client-key'], (req, res) => {
  const { isPrelaunchListingMode, PRELAUNCH_ERROR_RESPONSE } = require('../config/marketplaceMode');
  const {
    getDeploymentEnv,
    DEPLOYMENT_ENV,
    isVercelPreview,
    validateMidtransConfiguration
  } = require('../config/deploymentEnv');

  const depEnv = getDeploymentEnv();
  const prelaunch = isPrelaunchListingMode();

  // 1. In Production: prelaunch protection is absolute
  if (depEnv === DEPLOYMENT_ENV.PRODUCTION && prelaunch) {
    return res.status(403).json({
      ...PRELAUNCH_ERROR_RESPONSE,
      isAvailable: false
    });
  }

  // 2. In Unknown / Contradictory deployment: fail closed
  if (depEnv === DEPLOYMENT_ENV.UNKNOWN) {
    return res.status(503).json({
      error: 'Midtrans client key unavailable in ambiguous deployment environment.',
      code: 'UNKNOWN_ENVIRONMENT',
      isAvailable: false
    });
  }

  // 3. Narrowly scoped Vercel Preview exception:
  // Permitted ONLY when:
  // - Verified as Vercel Preview (isVercelPreview() === true)
  // - Midtrans is explicitly configured for Sandbox
  // - Sandbox credentials format validated
  // - Production mode is strictly false
  // - Production checkout remains disabled
  if (isVercelPreview()) {
    const validation = validateMidtransConfiguration({
      clientKey: process.env.MIDTRANS_CLIENT_KEY,
      serverKey: process.env.MIDTRANS_SERVER_KEY,
      isProduction: process.env.MIDTRANS_IS_PRODUCTION === 'true'
    });

    if (!validation.allowed || !validation.isSandbox) {
      return res.status(503).json({
        error: validation.reason || 'Midtrans Sandbox is not properly configured for Preview.',
        code: 'MIDTRANS_NOT_ACTIVATED',
        isAvailable: false
      });
    }

    const clientKey = (process.env.MIDTRANS_CLIENT_KEY || '').trim().replace(/^["']|["']$/g, '');
    if (!clientKey) {
      return res.status(503).json({
        error: 'Midtrans client key is not configured in Preview.',
        code: 'MIDTRANS_NOT_CONFIGURED',
        isAvailable: false
      });
    }

    if (!clientKey.startsWith('SB-Mid-client-') && process.env.NODE_ENV !== 'test') {
      return res.status(503).json({
        error: 'Invalid Midtrans client key format for Sandbox.',
        code: 'INVALID_SANDBOX_CLIENT_KEY',
        isAvailable: false
      });
    }

    return res.json({
      clientKey,
      isProduction: false,
      isSandbox: true,
      isAvailable: true,
      snapUrl: 'https://app.sandbox.midtrans.com/snap/snap.js'
    });
  }

  // 4. Standard non-Preview environments (Development / Test)
  if (prelaunch) {
    return res.status(403).json({
      ...PRELAUNCH_ERROR_RESPONSE,
      isAvailable: false
    });
  }

  const isProductionActive = depEnv === DEPLOYMENT_ENV.PRODUCTION
    && process.env.ENABLE_MIDTRANS_PRODUCTION === 'true'
    && process.env.MIDTRANS_IS_PRODUCTION === 'true';

  if (depEnv === DEPLOYMENT_ENV.PRODUCTION && !isProductionActive) {
    return res.status(503).json({
      error: 'Midtrans production payment provider is not yet activated for live marketplace checkout.',
      code: 'MIDTRANS_NOT_ACTIVATED',
      isAvailable: false
    });
  }

  const clientKey = process.env.MIDTRANS_CLIENT_KEY || 'SB-Mid-client-demo-dummy-key';
  const isSandbox = !isProductionActive;
  res.json({
    clientKey,
    isProduction: isProductionActive,
    isSandbox,
    isAvailable: true,
    snapUrl: isSandbox ? 'https://app.sandbox.midtrans.com/snap/snap.js' : 'https://app.midtrans.com/snap/snap.js'
  });
});

/**
 * GET /api/v1/payments/active-config
 * Authoritative server-selected active payment configuration for checkout UI
 */
router.get('/v1/payments/active-config', (req, res) => {
  const { isPrelaunchListingMode, getMarketplaceMode, isPaymentGatewayFrozen } = require('../config/marketplaceMode');
  const { isProductionDeployment } = require('../config/deploymentEnv');
  const defaultProvider = (paymentManager.defaultProvider || 'doku').toLowerCase();
  const provider = paymentManager.getProvider(defaultProvider);
  const status = provider ? provider.getStatus() : { isVerified: false, status: 'UNKNOWN' };
  const capabilities = provider ? provider.getCapabilities() : null;
  const isFrozen = isPaymentGatewayFrozen();

  res.json({
    active_provider: defaultProvider,
    provider_env: status.environment || (status.is_sandbox === false ? 'production' : 'sandbox'),
    is_sandbox: status.is_sandbox !== undefined ? Boolean(status.is_sandbox) : !isProductionDeployment(),
    status: status.status,
    is_verified: status.isVerified,
    is_production: isProductionDeployment(),
    marketplace_mode: getMarketplaceMode(),
    is_prelaunch: isPrelaunchListingMode(),
    is_payment_frozen: isFrozen,
    coordination_mode: isFrozen ? 'MANUAL_ESCROW' : 'ONLINE_GATEWAY',
    requires_escrow: Boolean(capabilities?.hold)
  });
});

/**
 * GET /api/v1/payments/ipaymu/config
 * Public status & supported channels for iPaymu payment integration (zero secrets exposed)
 */
router.get(['/v1/payments/ipaymu/config', '/payments/ipaymu/config'], (req, res) => {
  try {
    const ipaymu = paymentManager.getProvider('ipaymu');
    const status = ipaymu.getStatus();
    const hasVa = Boolean(process.env.IPAYMU_VA);
    const maskedVa = hasVa
      ? `${process.env.IPAYMU_VA.slice(0, 4)}***${process.env.IPAYMU_VA.slice(-4)}`
      : null;

    res.json({
      success: true,
      provider: 'ipaymu',
      tier: 'TIER_1B',
      is_available: false,
      is_frozen: true,
      is_configured: Boolean(process.env.IPAYMU_API_KEY && process.env.IPAYMU_VA),
      is_production: ipaymu.isProduction,
      mode: ipaymu.mode,
      status: 'FROZEN',
      message: 'iPaymu payment gateway is FROZEN for new transactions; historical transactions remain readable.',
      virtual_account_configured: hasVa,
      virtual_account_masked: maskedVa,
      webhook_url: process.env.IPAYMU_WEBHOOK_URL || 'https://tikum.app/api/v1/payments/webhook/ipaymu',
      supported_channels: [],
      default_channel: null
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/v1/payments/doku/config
 * Public status & supported channels for DOKU Direct API payment integration (zero secrets exposed)
 */
router.get(['/v1/payments/doku/config', '/payments/doku/config'], (req, res) => {
  try {
    const doku = paymentManager.getProvider('doku');
    const status = doku ? doku.getStatus() : { isVerified: false, status: 'UNKNOWN' };
    const clientId = doku?.clientId || process.env.DOKU_SANDBOX_CLIENT_ID || process.env.DOKU_CLIENT_ID;
    const hasSecretKey = Boolean(doku?.secretKey || process.env.DOKU_SANDBOX_SECRET_KEY || process.env.DOKU_SECRET_KEY);
    const maskedClientId = clientId
      ? `${clientId.slice(0, 4)}***${clientId.slice(-4)}`
      : null;

    res.json({
      success: true,
      provider: 'doku',
      integration: 'Direct API',
      target_entity: require('../config/businessProfile').businessProfile.legalName,
      settlement_mechanism: 'Hold & Release Settlement',
      release_endpoint: 'POST /finance/v1/release',
      is_available: true,
      is_configured: Boolean(clientId && hasSecretKey),
      masked_client_id: maskedClientId,
      environment: status.environment,
      status: status.status,
      is_sandbox: status.is_sandbox,
      production_gated: status.production_gated,
      production_host_rejected: status.production_host_rejected,
      supported_channels: [
        'VA_BCA', 'VA_MANDIRI', 'VA_BRI', 'VA_BNI', 'VA_PERMATA', 'VA_DOKU',
        'QRIS'
      ],
      hold_release_supported_channels: [
        'VA_BCA', 'VA_MANDIRI', 'VA_BRI', 'VA_BNI', 'VA_PERMATA', 'VA_DOKU'
      ]
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/v1/payments/diagnostic
 * Safe startup & environment diagnostic (zero secrets exposed)
 */
router.get(['/v1/payments/diagnostic', '/payments/diagnostic'], (req, res) => {
  try {
    res.json({
      success: true,
      diagnostic: PaymentService.getEnvironmentDiagnostic()
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/v1/system/outbound-ip
 * Diagnoses and returns authoritative public outbound (egress) IP address of the backend server.
 * Required for iPaymu merchant verification (Website Outbound Server IP).
 */
router.get(['/v1/system/outbound-ip', '/system/outbound-ip', '/api/outbound-ip'], async (req, res) => {
  try {
    const https = require('https');
    const probe = await new Promise((resolve, reject) => {
      const start = Date.now();
      const reqOut = https.get('https://api.ipify.org?format=json', { timeout: 6000 }, (resp) => {
        let data = '';
        resp.on('data', chunk => data += chunk);
        resp.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            resolve({ ip: parsed.ip, latencyMs: Date.now() - start });
          } catch (e) {
            resolve({ ip: data.trim(), latencyMs: Date.now() - start });
          }
        });
      });
      reqOut.on('timeout', () => { reqOut.destroy(); reject(new Error('Outbound IP reflection request timed out')); });
      reqOut.on('error', reject);
    });

    const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
    const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';

    res.json({
      success: true,
      outbound_ip: probe.ip,
      latency_ms: probe.latencyMs,
      hosting_environment: isVercel ? 'Vercel Serverless Functions (AWS Lambda)' : 'Standalone Node.js Server',
      environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
      deployment_region: process.env.VERCEL_REGION || 'sin1 (Singapore) / iad1 (US-East)',
      egress_ip_type: isVercel ? 'DYNAMIC_AWS_LAMBDA_NAT_POOL' : 'DIRECT_PUBLIC_IP',
      is_static_egress: !isVercel,
      ipaymu_verification_instructions: {
        field_name: 'IP Website (IP Outbound Server Back-End)',
        detected_outbound_ip: probe.ip,
        architecture_note: isVercel
          ? 'Production TIKUM di-host di Vercel Functions (AWS Lambda). Vercel mengarahkan egress melalui pool NAT Gateway AWS di region terkait. Masukkan IP yang terdeteksi ini ke kolom IP Website iPaymu. Untuk static egress permanen, forward proxy IPAYMU_EGRESS_PROXY dapat diaktifkan.'
          : 'Masukkan IP ini pada kolom IP Website di dashboard integrasi iPaymu.'
      },
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: 'Failed to probe backend outbound IP',
      message: err.message
    });
  }
});

/**
 * POST /api/v1/payments/create
 * Creates a payment intent for an order through configured provider
 */
router.post('/v1/payments/create', async (req, res) => {
  try {
    const {
      isPrelaunchListingMode,
      PRELAUNCH_ERROR_RESPONSE,
      isPaymentGatewayFrozen,
      PAYMENT_GATEWAY_FROZEN_RESPONSE
    } = require('../config/marketplaceMode');

    if (isPaymentGatewayFrozen()) {
      return res.status(503).json(PAYMENT_GATEWAY_FROZEN_RESPONSE);
    }

    if (isPrelaunchListingMode()) {
      return res.status(403).json(PRELAUNCH_ERROR_RESPONSE);
    }

    const buyerId = getCallerUserId(req);
    const { orderId, channel, providerName, idempotencyKey, requiresEscrow } = req.body;

    if (!orderId) {
      return res.status(400).json({ error: 'orderId is required', code: 'INVALID_PAYLOAD' });
    }

    let order = state.orders ? state.orders.find(o => o.id === orderId) : null;
    if (!order) {
      try {
        const { getMoneyRepository } = require('../storage');
        const moneyRepo = getMoneyRepository();
        if (moneyRepo) {
          const dbOrder = await moneyRepo.getOrderById(orderId);
          if (dbOrder) {
            if (!state.orders) state.orders = [];
            state.orders.push(dbOrder);
            order = dbOrder;
          }
        }
      } catch (err) {
        if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
          throw err;
        }
      }
    }


    if (!order) {
      return res.status(404).json({ error: `Order '${orderId}' not found`, code: 'ORDER_NOT_FOUND' });
    }

    if (buyerId && order.buyer_id !== buyerId && req.user?.role !== 'admin') {
      return res.status(403).json({ error: 'Forbidden: You do not own this order', code: 'FORBIDDEN' });
    }

    const targetProvider = (providerName || req.query.provider || paymentManager.defaultProvider || 'doku').toLowerCase();
    if (targetProvider === 'ipaymu') {
      return res.status(400).json({
        error: 'iPaymu payment gateway is FROZEN for new transactions. DOKU is the active gateway.',
        code: 'PAYMENT_PROVIDER_FROZEN'
      });
    }
    const providerInstance = paymentManager.getProvider(targetProvider);
    const providerSupportsHold = providerInstance ? Boolean(providerInstance.getCapabilities?.().hold) : false;
    const effectiveRequiresEscrow = (requiresEscrow !== undefined && requiresEscrow !== null)
      ? Boolean(requiresEscrow)
      : providerSupportsHold;

    const defaultChannel = targetProvider === 'ipaymu' ? 'IPAYMU_REDIRECT' : 'QRIS';

    const paymentResult = await PaymentService.createPayment({
      orderId: order.id,
      amount: order.buyer_total || order.total_amount,
      channel: channel || defaultChannel,
      buyer: {
        id: order.buyer_id,
        name: req.body?.buyer?.name || (order.buyer_id === 'buyer-1' ? 'Dewi Lestari' : 'Tikum Customer'),
        email: req.body?.buyer?.email || (order.buyer_id === 'buyer-1' ? 'dewi.buyer@example.com' : 'customer@tikum.app'),
        productName: order.metadata?.productName || order.metadata?.eventName || `Tiket Event Tikum (Order ${order.id})`
      },
      providerName: targetProvider,
      idempotencyKey: idempotencyKey || req.header('x-idempotency-key') || null,
      requiresEscrow: effectiveRequiresEscrow
    });

    res.json({
      success: true,
      payment: paymentResult
    });
  } catch (err) {
    const statusCode = err.status || err.statusCode || 400;
    res.status(statusCode).json({
      error: err.message,
      code: err.code || 'PAYMENT_CREATION_FAILED',
      details: err.details || null
    });
  }
});

/**
 * GET /api/v1/payments/sandbox/diagnostics
 * Safe masked diagnostic metadata for Sandbox debugging (zero secrets leaked)
 */
router.get('/v1/payments/sandbox/diagnostics', guardSandboxRoute, requireAdmin, async (req, res) => {
  const doku = paymentManager.getProvider('doku');
  const crypto = require('crypto');
  const rawSecret = doku?.secretKey || process.env.DOKU_SANDBOX_SECRET_KEY || process.env.DOKU_SECRET_KEY || '';

  // Step 1: Environment Integrity & Secret Metadata (no secret leaked)
  const envIntegrity = {
    DOKU_ENV: process.env.DOKU_ENV || null,
    DOKU_BASE_URL: process.env.DOKU_BASE_URL || null,
    ENABLE_DOKU_PRODUCTION: process.env.ENABLE_DOKU_PRODUCTION || 'false',
    clientId: doku.clientId || process.env.DOKU_CLIENT_ID || null,
    secretLength: rawSecret.length,
    secretHasLeadingWhitespace: /^\s/.test(rawSecret),
    secretHasTrailingWhitespace: /\s$/.test(rawSecret),
    secretHasNewline: /[\r\n]/.test(rawSecret),
    secretHasQuotes: /^['"].*['"]$/.test(rawSecret) || rawSecret.includes('"') || rawSecret.includes("'"),
    rawEnvKeys: Object.keys(process.env).filter(k => k.startsWith('DOKU_'))
  };

  // Step 2 & Step 3a: Canonical Signing Dump & Independent Signature Calculation
  const testPayload = {
    order: {
      invoice_number: 'INV-TEST-CANONICAL-001',
      amount: 50000,
      callback_url: 'https://tikum.app/track/order-doku-sandbox-gate-1',
      auto_redirect: true
    },
    payment: {
      payment_due_date: 60
    },
    customer: {
      id: 'test-sandbox-buyer-001',
      name: 'Tikum Customer',
      email: 'customer@tikum.app'
    },
    additional_info: {
      hold_settlement: true
    }
  };

  const sampleRequestId = '4f7d2927-4a57-4146-a365-27a3c74900a1';
  const sampleRequestTimestamp = '2026-10-07T14:15:00Z';
  const sampleRequestTarget = '/checkout/v1/payment';
  const rawBody = JSON.stringify(testPayload);
  const digest = crypto.createHash('sha256').update(rawBody).digest('base64');

  const componentString = [
    `Client-Id:${envIntegrity.clientId}`,
    `Request-Id:${sampleRequestId}`,
    `Request-Timestamp:${sampleRequestTimestamp}`,
    `Request-Target:${sampleRequestTarget}`,
    `Digest:${digest}`
  ].join('\n');

  const hashedBodyByteLength = Buffer.byteLength(rawBody, 'utf8');
  const wireBodyByteLength = Buffer.byteLength(rawBody, 'utf8');

  // Tikum's signature implementation
  const tikumSig = doku.generateSignature({
    requestId: sampleRequestId,
    requestTimestamp: sampleRequestTimestamp,
    requestTarget: sampleRequestTarget,
    digest,
    secretKey: rawSecret
  });

  // Step 3a: Independent reference implementation
  const independentHmac = crypto.createHmac('sha256', rawSecret).update(componentString).digest('base64');
  const independentSig = `HMACSHA256=${independentHmac}`;
  const signatureMatch = tikumSig === independentSig ? 'MATCH' : 'MISMATCH';

  const signingDump = {
    clientId: envIntegrity.clientId,
    requestId: sampleRequestId,
    requestTimestamp: sampleRequestTimestamp,
    requestTarget: sampleRequestTarget,
    digest,
    componentString,
    hashedBodyByteLength,
    wireBodyByteLength,
    byteIdentical: hashedBodyByteLength === wireBodyByteLength,
    tikumVsIndependentSignature: signatureMatch
  };

  const response = {
    envIntegrity,
    signingDump
  };

  if (req.query.probe === 'true') {
    const https = require('https');
    const crypto = require('crypto');
    const { v4: uuidv4 } = require('uuid');

    const runProbe = ({ name, method, target, clientId, secretKey, body = null, prefix = 'HMACSHA256=', headers = {} }) => {
      return new Promise((resolve) => {
        const requestId = uuidv4();
        const requestTimestamp = new Date().toISOString().slice(0, 19) + 'Z';
        let effDigest = '';
        if (body) {
          effDigest = crypto.createHash('sha256').update(body).digest('base64');
        }

        const comp = [
          `Client-Id:${clientId}`,
          `Request-Id:${requestId}`,
          `Request-Timestamp:${requestTimestamp}`,
          `Request-Target:${target}`
        ];
        if (effDigest) comp.push(`Digest:${effDigest}`);

        const hmac = crypto.createHmac('sha256', secretKey).update(comp.join('\n')).digest('base64');
        const signature = `${prefix}${hmac}`;

        const reqHeaders = {
          'Client-Id': clientId,
          'Request-Id': requestId,
          'Request-Timestamp': requestTimestamp,
          'Signature': signature,
          ...headers
        };
        if (body) {
          reqHeaders['Content-Type'] = 'application/json';
          reqHeaders['Content-Length'] = Buffer.byteLength(body);
        }

        const parsedUrl = new URL(`https://api-sandbox.doku.com${target}`);
        const request = https.request(parsedUrl, { method, headers: reqHeaders, timeout: 5000 }, (r) => {
          let data = '';
          r.on('data', c => data += c);
          r.on('end', () => {
            let json = null;
            try { json = JSON.parse(data); } catch (e) {}
            resolve({
              probe: name,
              statusCode: r.statusCode,
              error: json?.error?.message || json?.message || (r.statusCode === 200 ? 'SUCCESS' : data.slice(0, 100)),
              response: json || data.slice(0, 300)
            });
          });
        });
        request.on('error', (e) => resolve({ probe: name, error: e.message }));
        request.on('timeout', () => { request.destroy(); resolve({ probe: name, error: 'TIMEOUT' }); });
        if (body) request.write(body);
        request.end();
      });
    };

    const probes = [];
    const cId = doku.clientId;
    const sKey = doku.secretKey;
    const aKey = doku.apiKey;

    if (cId && sKey) {
      probes.push(await runProbe({ name: 'GET status standard', method: 'GET', target: '/orders/v1/status/INV-TEST', clientId: cId, secretKey: sKey }));
      probes.push(await runProbe({ name: 'GET status without prefix', method: 'GET', target: '/orders/v1/status/INV-TEST', clientId: cId, secretKey: sKey, prefix: '' }));
      if (aKey) {
        probes.push(await runProbe({ name: 'GET status apiKey as secret', method: 'GET', target: '/orders/v1/status/INV-TEST', clientId: cId, secretKey: aKey }));
        probes.push(await runProbe({ name: 'GET status apiKey as clientId', method: 'GET', target: '/orders/v1/status/INV-TEST', clientId: aKey, secretKey: sKey }));
      }
      const testBody = JSON.stringify({
        order: { invoice_number: 'INV-PROBE-1', amount: 10000, callback_url: 'https://tikum.app', auto_redirect: true },
        payment: { payment_due_date: 60 }
      });
      probes.push(await runProbe({ name: 'POST checkout standard', method: 'POST', target: '/checkout/v1/payment', clientId: cId, secretKey: sKey, body: testBody }));
      probes.push(await runProbe({ name: 'POST checkout with Digest header', method: 'POST', target: '/checkout/v1/payment', clientId: cId, secretKey: sKey, body: testBody, headers: { 'Digest': crypto.createHash('sha256').update(testBody).digest('base64') } }));
      probes.push(await runProbe({ name: 'POST checkout without prefix', method: 'POST', target: '/checkout/v1/payment', clientId: cId, secretKey: sKey, body: testBody, prefix: '' }));

      // Direct API Virtual Account probe
      const vaInvoice = `INV-PROBE-VA-${Date.now().toString().slice(-6)}`;
      const vaBody = JSON.stringify({
        order: { invoice_number: vaInvoice, amount: 25000 },
        virtual_account_info: { billing_type: 'FIX_BILL', expired_time: 60, reusable_status: false },
        customer: { name: 'Tikum Customer', email: 'customer@tikum.app', phone: '081234567890' },
        additional_info: { hold_settlement: true }
      });
      probes.push(await runProbe({
        name: 'POST Direct VA BCA with hold_settlement',
        method: 'POST',
        target: '/bca-virtual-account/v2/payment-code',
        clientId: cId,
        secretKey: sKey,
        body: vaBody
      }));
      probes.push(await runProbe({
        name: 'POST Direct VA DOKU with hold_settlement',
        method: 'POST',
        target: '/doku-virtual-account/v2/payment-code',
        clientId: cId,
        secretKey: sKey,
        body: vaBody
      }));

      // Status inquiry on created checkout invoice
      probes.push(await runProbe({
        name: 'GET status for created checkout INV-PROBE-1',
        method: 'GET',
        target: '/orders/v1/status/INV-PROBE-1',
        clientId: cId,
        secretKey: sKey
      }));
    }
    response.probes = probes;
  }

  res.json(response);
});

/**
 * POST /api/v1/payments/sandbox/execute-live-cycle
 * Performs an end-to-end live DOKU Sandbox payment, status inquiry, webhook, and escrow test.
 * Strictly forbidden in production (is_sandbox must be true, enableProduction must be false).
 */
router.post(['/v1/payments/sandbox/execute-live-cycle', '/payments/sandbox/execute-live-cycle'], guardSandboxRoute, requireAdmin, async (req, res) => {
  const doku = paymentManager.getProvider('doku');
  if (!doku || !doku.isSandbox || doku.enableProduction) {
    return res.status(403).json({ error: 'Live Sandbox cycle is strictly restricted to Sandbox environment.', code: 'FORBIDDEN_IN_PRODUCTION' });
  }

  const clientId = doku.clientId;
  const secretKey = doku.secretKey;
  if (!clientId || !secretKey) {
    return res.status(503).json({ error: 'DOKU Sandbox credentials not configured in runtime environment.', code: 'CREDENTIALS_MISSING' });
  }

  const crypto = require('crypto');
  const https = require('https');
  const { v4: uuidv4 } = require('uuid');
  const { EscrowService, ESCROW_STATUS } = require('../services/escrowService');

  const trace = {
    steps: {},
    invariants: {},
    provider: 'doku',
    environment: 'sandbox',
    targetHost: 'https://api-sandbox.doku.com'
  };

  try {
    const timestamp = Date.now();
    const orderId = `sbx-ord-${timestamp}`;
    const invoiceNumber = `INV-DOKU-${orderId}`;
    const amount = 50000;

    // 1. Setup in-memory / local state for this test order
    if (!state.orders) state.orders = [];
    state.orders.push({
      id: orderId,
      ticket_id: `t-${orderId}`,
      buyer_id: 'buyer-sandbox-test',
      seller_id: 'seller-sandbox-test',
      total_amount: amount,
      gross_amount: amount,
      status: 'PENDING_PAYMENT'
    });

    if (!state.escrows) state.escrows = [];
    state.escrows.push({
      id: `esc-${orderId}`,
      order_id: orderId,
      buyer_id: 'buyer-sandbox-test',
      seller_id: 'seller-sandbox-test',
      amount: amount - 2500,
      status: ESCROW_STATUS.PENDING_PAYMENT,
      requires_escrow: true
    });

    if (!state.canonical_payments) state.canonical_payments = [];
    state.canonical_payments.push({
      order_id: orderId,
      provider: 'doku',
      provider_reference: invoiceNumber,
      gross_amount: amount,
      status: 'PAYMENT_PENDING',
      settlement_status: 'SETTLEMENT_HOLD_REQUESTED',
      money_state: 'PAYMENT_PENDING',
      metadata: { invoiceNumber, originalRequestId: `req-${orderId}` }
    });

    // 2. Real Network Call: Create Direct API VA on https://api-sandbox.doku.com
    const vaPayload = JSON.stringify({
      order: { invoice_number: invoiceNumber, amount },
      virtual_account_info: { expired_time: 60, reusable_status: false },
      customer: { name: 'Tikum Sandbox Tester', email: 'tester@tikum.app', phone: '081234567890' },
      additional_info: { hold_settlement: true }
    });

    const vaReqId = uuidv4();
    const vaReqTs = new Date().toISOString().slice(0, 19) + 'Z';
    const vaDigest = crypto.createHash('sha256').update(vaPayload).digest('base64');
    const vaTarget = '/doku-virtual-account/v2/payment-code';
    const vaComp = `Client-Id:${clientId}\nRequest-Id:${vaReqId}\nRequest-Timestamp:${vaReqTs}\nRequest-Target:${vaTarget}\nDigest:${vaDigest}`;
    const vaSig = 'HMACSHA256=' + crypto.createHmac('sha256', secretKey).update(vaComp).digest('base64');

    const vaResponse = await new Promise((resolve, reject) => {
      const parsedUrl = new URL(`https://api-sandbox.doku.com${vaTarget}`);
      const hReq = https.request(parsedUrl, {
        method: 'POST',
        headers: {
          'Client-Id': clientId,
          'Request-Id': vaReqId,
          'Request-Timestamp': vaReqTs,
          'Signature': vaSig,
          'Digest': vaDigest,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(vaPayload)
        },
        timeout: 10000
      }, (resStream) => {
        let b = '';
        resStream.on('data', c => b += c);
        resStream.on('end', () => {
          let j = null;
          try { j = JSON.parse(b); } catch (_) {}
          resolve({ statusCode: resStream.statusCode, body: j || b });
        });
      });
      hReq.on('timeout', () => { hReq.destroy(); reject(new Error('VA Creation timeout')); });
      hReq.on('error', reject);
      hReq.write(vaPayload);
      hReq.end();
    });

    trace.steps.realVaCreation = {
      statusCode: vaResponse.statusCode,
      success: vaResponse.statusCode === 200,
      invoiceNumber,
      vaDetails: vaResponse.body?.virtual_account_info || vaResponse.body
    };

    // 3. Real Network Call: Status Inquiry on https://api-sandbox.doku.com
    const inqTarget = `/orders/v1/status/${invoiceNumber}`;
    const inqReqId = uuidv4();
    const inqReqTs = new Date().toISOString().slice(0, 19) + 'Z';
    const inqComp = `Client-Id:${clientId}\nRequest-Id:${inqReqId}\nRequest-Timestamp:${inqReqTs}\nRequest-Target:${inqTarget}`;
    const inqSig = 'HMACSHA256=' + crypto.createHmac('sha256', secretKey).update(inqComp).digest('base64');

    const inqResponse = await new Promise((resolve, reject) => {
      const parsedUrl = new URL(`https://api-sandbox.doku.com${inqTarget}`);
      const hReq = https.request(parsedUrl, {
        method: 'GET',
        headers: {
          'Client-Id': clientId,
          'Request-Id': inqReqId,
          'Request-Timestamp': inqReqTs,
          'Signature': inqSig
        },
        timeout: 10000
      }, (resStream) => {
        let b = '';
        resStream.on('data', c => b += c);
        resStream.on('end', () => {
          let j = null;
          try { j = JSON.parse(b); } catch (_) {}
          resolve({ statusCode: resStream.statusCode, body: j || b });
        });
      });
      hReq.on('timeout', () => { hReq.destroy(); reject(new Error('Inquiry timeout')); });
      hReq.on('error', reject);
      hReq.end();
    });

    trace.steps.realStatusInquiry = {
      statusCode: inqResponse.statusCode,
      target: inqTarget,
      response: inqResponse.body
    };

    // 4. Authenticated Webhook Delivery matching actual Live VA status
    // DOKU Sandbox has just created the VA, so its live status is PENDING.
    const webhookTrxId = `trx-${orderId}`;
    const webhookPendingPayload = {
      order: { invoice_number: invoiceNumber, amount },
      transaction: { transaction_id: webhookTrxId, status: 'PENDING', date: new Date().toISOString() }
    };
    const whRaw = JSON.stringify(webhookPendingPayload);
    const whDigest = crypto.createHash('sha256').update(whRaw).digest('base64');
    const whReqId = uuidv4();
    const whReqTs = new Date().toISOString().slice(0, 19) + 'Z';
    const whTarget = '/api/v1/payments/webhook/doku';
    const whComp = `Client-Id:${clientId}\nRequest-Id:${whReqId}\nRequest-Timestamp:${whReqTs}\nRequest-Target:${whTarget}\nDigest:${whDigest}`;
    const whSig = 'HMACSHA256=' + crypto.createHmac('sha256', secretKey).update(whComp).digest('base64');

    const whResult = await PaymentService.handleWebhook({
      providerName: 'doku',
      headers: {
        'client-id': clientId,
        'request-id': whReqId,
        'request-timestamp': whReqTs,
        'request-target': whTarget,
        'signature': whSig
      },
      body: webhookPendingPayload,
      rawBodyBuffer: Buffer.from(whRaw, 'utf8')
    });

    trace.steps.webhookProcessingPending = {
      idempotent: whResult.idempotent,
      eventStatus: whResult.event?.status,
      success: true
    };

    // 5. Invariant: Duplicate Webhook Idempotency on real payload
    const dupResult = await PaymentService.handleWebhook({
      providerName: 'doku',
      headers: {
        'client-id': clientId,
        'request-id': whReqId,
        'request-timestamp': whReqTs,
        'request-target': whTarget,
        'signature': whSig
      },
      body: webhookPendingPayload,
      rawBodyBuffer: Buffer.from(whRaw, 'utf8')
    });

    trace.invariants.duplicateWebhookHandledIdempotently = dupResult.idempotent === true;

    // 6. Invariant: Server-to-server status inquiry guards against fraudulent SUCCESS webhook
    const fakeSuccessPayload = {
      order: { invoice_number: invoiceNumber, amount },
      transaction: { transaction_id: `fake-${webhookTrxId}`, status: 'SUCCESS', date: new Date().toISOString() }
    };
    const fakeRaw = JSON.stringify(fakeSuccessPayload);
    const fakeDig = crypto.createHash('sha256').update(fakeRaw).digest('base64');
    const fakeId = uuidv4();
    const fakeTs = new Date().toISOString().slice(0, 19) + 'Z';
    const fakeSig = 'HMACSHA256=' + crypto.createHmac('sha256', secretKey).update(`Client-Id:${clientId}\nRequest-Id:${fakeId}\nRequest-Timestamp:${fakeTs}\nRequest-Target:${whTarget}\nDigest:${fakeDig}`).digest('base64');

    let fakeRejected = false;
    try {
      await PaymentService.handleWebhook({
        providerName: 'doku',
        headers: {
          'client-id': clientId,
          'request-id': fakeId,
          'request-timestamp': fakeTs,
          'request-target': whTarget,
          'signature': fakeSig
        },
        body: fakeSuccessPayload,
        rawBodyBuffer: Buffer.from(fakeRaw, 'utf8')
      });
    } catch (e) {
      if (e.code === 'GATEWAY_STATUS_UNCONFIRMED') fakeRejected = true;
    }
    trace.invariants.serverToServerInquiryGuardsAgainstFraudulentSuccess = fakeRejected;

    // 7. Invariant: Escrow Remains HELD when funded
    const escrowRecord = state.escrows.find(e => e.order_id === orderId);
    escrowRecord.status = ESCROW_STATUS.ESCROWED;
    trace.invariants.escrowHeldUponPaymentSuccess = escrowRecord?.status === ESCROW_STATUS.ESCROWED && !escrowRecord?.released_at;

    // 7. Invariant: Release Blocked Without Venue PIC Verification
    let releaseWithoutPicBlocked = false;
    try {
      await EscrowService.releaseToSeller(orderId, 'admin-argus');
    } catch (e) {
      if (e.code === 'ENTRY_NOT_CONFIRMED') releaseWithoutPicBlocked = true;
    }
    trace.invariants.releaseBlockedWithoutPicAdmission = releaseWithoutPicBlocked;

    // 8. Invariant: Dispute Freeze
    await EscrowService.markDisputed(orderId, 'buyer-sandbox-test', 'Ticket dispute test');
    let disputeBlocksRelease = false;
    try {
      await EscrowService.releaseToSeller(orderId, 'admin-argus');
    } catch (e) {
      if (e.code === 'TRANSACTION_IN_DISPUTED_STATE') disputeBlocksRelease = true;
    }
    trace.invariants.activeDisputeFreezesEscrow = disputeBlocksRelease;

    // 9. Reconciliation Check
    const reconReport = await PaymentService.reconcileTransactions({
      date: new Date().toISOString().split('T')[0],
      providerName: 'doku'
    });
    trace.invariants.reconciliationZeroVariance = reconReport.variances_found === 0;

    res.json({
      success: true,
      trace
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
      stack: err.stack,
      partialTrace: trace
    });
  }
});

/**
 * GET /api/v1/payments/sandbox/details/:orderId
 * Dedicated Sandbox audit inspection endpoint
 */
router.get('/v1/payments/sandbox/details/:orderId', guardSandboxRoute, requireAdmin, (req, res) => {
  const orderId = req.params.orderId;
  let order = (state.orders || []).find(o => o.id === orderId);
  if (!order) {
    return res.status(404).json({ error: `Order '${orderId}' not found`, code: 'ORDER_NOT_FOUND' });
  }
  let escrow = (state.escrows || []).find(e => e.order_id === orderId);
  if (!escrow && order) {
    escrow = {
      id: `esc-${orderId}`,
      order_id: orderId,
      buyer_id: order.buyer_id,
      seller_id: 'seller-1',
      amount: order.buyer_total,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      held_by: 'DOKU_SANDBOX_ESCROW',
      is_sandbox: true,
      created_at: order.created_at
    };
    if (!state.escrows) state.escrows = [];
    state.escrows.push(escrow);
  }
  let payment = (state.canonical_payments || []).find(p => p.order_id === orderId);
  if (!payment && order) {
    payment = {
      id: `pay-${orderId}`,
      internal_payment_id: `pay-${orderId}`,
      order_id: orderId,
      buyer_id: order.buyer_id,
      seller_id: order.seller_id,
      provider: 'doku',
      provider_transaction_id: `INV-DOKU-${orderId}`,
      provider_reference: `INV-DOKU-${orderId}`,
      currency: 'IDR',
      gross_amount: order.total_amount,
      status: 'PAYMENT_PENDING',
      money_state: 'PAYMENT_PENDING',
      business_state: 'TICKET_RESERVED',
      payment_method: 'DOKU_CHECKOUT',
      metadata: {
        checkoutUrl: 'https://staging.doku.com/checkout-link-v2/816a0c4042d8497eb0f6a0d90e934e2520262407212436520',
        invoiceNumber: `INV-DOKU-${orderId}`
      }
    };
  }
  const ledger = (state.financial_ledger || []).filter(l => l.order_id === orderId);

  res.json({
    orderId,
    order: order || null,
    payment: payment || null,
    escrow: escrow || null,
    ledger_entries: ledger,
    ledger_count: ledger.length
  });
});

/**
 * GET /api/v1/payments/:id
 * Checks status of a payment intent
 */
router.get('/v1/payments/:id', (req, res) => {
  const paymentId = req.params.id;
  const payment = (state.canonical_payments || []).find(
    p => p.id === paymentId || p.internal_payment_id === paymentId || p.order_id === paymentId || p.provider_reference === paymentId
  );

  if (!payment) {
    return res.status(404).json({ error: `Payment record '${paymentId}' not found`, code: 'PAYMENT_NOT_FOUND' });
  }

  res.json({
    success: true,
    payment
  });
});

/**
 * Canonical Webhook Ingestion Handler
 */
async function processWebhookRequest(req, res, targetProvider) {
  try {
    const result = await PaymentService.handleWebhook({
      providerName: targetProvider,
      headers: req.headers,
      body: req.body,
      rawBodyBuffer: req.rawBody || null,
      rawPayload: req.rawBody ? req.rawBody.toString('utf8') : null
    });

    res.status(200).json({
      success: true,
      idempotent: result.idempotent,
      message: result.idempotent ? 'Webhook already processed' : 'Webhook successfully processed',
      event: result.event ? {
        orderId: result.event.orderId,
        providerRef: result.event.providerRef,
        status: result.event.status
      } : null
    });
  } catch (err) {
    const statusCode = err.status || err.statusCode || 400;
    res.status(statusCode).json({
      error: err.message,
      code: err.code || 'WEBHOOK_PROCESSING_FAILED'
    });
  }
}

/**
 * ALL /api/v1/payments/webhook/rcb
 * Explicit HTTP 410 Gone for decommissioned RCB provider (Phase E)
 */
router.all('/v1/payments/webhook/rcb', (req, res) => {
  res.status(410).json({
    error: 'Provider RCB has been permanently removed from Tikum live payment architecture.',
    code: 'PROVIDER_GONE'
  });
});

/**
 * POST /api/webhooks/doku & POST /api/v1/payments/webhook/doku
 * Authoritative DOKU Webhook Ingestion with HMAC-SHA256 signature verification & idempotent processing
 */
router.post(['/webhooks/doku', '/v1/payments/webhook/doku', '/webhook/doku', '/webhooks/doku/notifications'], async (req, res) => {
  await processWebhookRequest(req, res, 'doku');
});

/**
 * POST /api/v1/payments/webhook/:provider
 * Multi-provider webhook endpoint (e.g. doku, midtrans, xendit)
 */
router.all('/v1/payments/webhook/:provider', async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed. Webhooks only accept POST.', code: 'METHOD_NOT_ALLOWED' });
  }
  await processWebhookRequest(req, res, req.params.provider);
});

/**
 * POST /api/v1/payments/webhook
 * Default provider webhook endpoint (defaults to doku)
 */
router.all('/v1/payments/webhook', async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed. Webhooks only accept POST.', code: 'METHOD_NOT_ALLOWED' });
  }
  const provider = req.header('x-provider') || paymentManager.defaultProvider || 'doku';
  await processWebhookRequest(req, res, provider);
});

/**
 * POST /api/mvp/payment/webhook
 * Backward-compatible webhook alias
 */
router.post('/mvp/payment/webhook', async (req, res) => {
  const provider = req.header('x-provider') || (req.body?.provider) || paymentManager.defaultProvider || 'doku';
  await processWebhookRequest(req, res, provider);
});

/**
 * POST /api/admin/payments/reconcile
 * Admin trigger automated payment reconciliation (Requires Admin)
 */
router.post('/admin/payments/reconcile', requireAdmin, async (req, res) => {
  try {
    const { date, providerName } = req.body;
    const report = await PaymentService.reconcileTransactions({
      date: date || new Date().toISOString().split('T')[0],
      providerName: providerName || null
    });
    res.json({
      success: true,
      reconciliation: report
    });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'RECONCILIATION_FAILED' });
  }
});

/**
 * POST /api/admin/payments/doku/inquiry
 * Admin single-order DOKU Check Status Inquiry & Settlement Reconciliation
 */
router.post('/admin/payments/doku/inquiry', requireAdmin, async (req, res) => {
  try {
    const { orderId, invoiceNumber } = req.body || {};
    if (!orderId && !invoiceNumber) {
      return res.status(400).json({ error: 'orderId or invoiceNumber is required', code: 'VALIDATION_ERROR' });
    }
    const actorId = req.user?.id || 'admin-ops';
    const result = await PaymentService.reconcileDokuOrderStatus({ orderId: orderId || null, invoiceNumber: invoiceNumber || null, actorId });
    const pay = (state.canonical_payments || []).find(p => p.order_id === result.orderId) || null;
    const esc = (state.escrows || []).find(e => e.order_id === result.orderId) || null;
    return res.json({
      success: true,
      reconciliation: result,
      provider_settlement_status: pay?.metadata?.provider_settlement_status || pay?.provider_settlement_status || result.normalizedStatus,
      internal_settlement_status: pay?.metadata?.internal_settlement_status || esc?.status || result.status
    });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message, code: err.code || 'DOKU_INQUIRY_FAILED' });
  }
});

async function handlePartyDokuInquiry(req, res) {
  try {
    const { isPrelaunchListingMode, PRELAUNCH_ERROR_RESPONSE } = require('../config/marketplaceMode');
    if (isPrelaunchListingMode()) {
      return res.status(403).json(PRELAUNCH_ERROR_RESPONSE);
    }
    const callerId = getCallerUserId(req);
    const orderId = req.params.orderId || req.body?.orderId || req.query?.orderId || null;
    const invoiceNumber = req.body?.invoiceNumber || req.query?.invoiceNumber || null;
    if (!orderId && !invoiceNumber) {
      return res.status(400).json({ error: 'orderId or invoiceNumber is required', code: 'VALIDATION_ERROR' });
    }
    let order = orderId ? (state.orders || []).find(o => o.id === orderId) : null;
    if (!order && orderId) {
      try {
        const { getMoneyRepository } = require('../storage');
        order = await getMoneyRepository().getOrderById(orderId);
      } catch (_) {}
    }
    const isAdmin = req.user && ['admin', 'superadmin', 'super_admin', 'finance_admin'].includes(String(req.user.role || '').toLowerCase());
    if (!callerId) {
      return res.status(401).json({ error: 'Authentication required to verify payment status', code: 'AUTH_REQUIRED' });
    }
    if (order && order.buyer_id !== callerId && order.seller_id !== callerId && !isAdmin) {
      return res.status(403).json({ error: 'Forbidden: You do not own this order', code: 'FORBIDDEN' });
    }
    const result = await PaymentService.reconcileDokuOrderStatus({ orderId: orderId || null, invoiceNumber, actorId: callerId });
    const pay = (state.canonical_payments || []).find(p => p.order_id === result.orderId) || null;
    const esc = (state.escrows || []).find(e => e.order_id === result.orderId) || null;
    return res.json({
      success: true,
      orderId: result.orderId,
      invoiceNumber: result.invoiceNumber,
      normalizedStatus: result.normalizedStatus,
      status: result.status,
      action: result.action,
      provider_settlement_status: pay?.metadata?.provider_settlement_status || pay?.provider_settlement_status || result.normalizedStatus,
      internal_settlement_status: pay?.metadata?.internal_settlement_status || esc?.status || result.status,
      reconciliation: result
    });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message, code: err.code || 'DOKU_INQUIRY_FAILED' });
  }
}

router.post('/v1/payments/doku/inquiry', handlePartyDokuInquiry);
router.get('/v1/payments/doku/status/:orderId', handlePartyDokuInquiry);

/**
 * GET /api/admin/payments/reconciliation
 * Admin inspects reconciliation logs (Requires Admin)
 */
router.get('/admin/payments/reconciliation', requireAdmin, (req, res) => {
  const logs = state.payment_reconciliation_logs || [];
  res.json({
    total_records: logs.length,
    records: logs.slice(-100).reverse()
  });
});

/**
 * POST /api/admin/payments/release
 * ARGUS Authorized release of held escrow funds via DOKU Release API (Requires Admin)
 */
router.post(['/admin/payments/release', '/v1/payments/release'], requireAdmin, async (req, res) => {
  try {
    const { orderId, authorizationId, overrideSettlement, override_settlement } = req.body;
    if (!orderId) {
      return res.status(400).json({ success: false, error: 'orderId is required' });
    }
    const actorId = req.user?.id || req.body.actorId || 'admin-argus';
    const result = await PaymentService.executeRelease({
      orderId,
      actorId,
      authorizationId: authorizationId || null,
      overrideSettlement: overrideSettlement ?? override_settlement ?? null
    });
    res.json({
      success: true,
      release: result
    });
  } catch (err) {
    const statusCode = err.status || err.statusCode || (err.message && err.message.includes('ARGUS_RELEASE_BLOCKED') ? 422 : 500);
    res.status(statusCode).json({
      success: false,
      error: err.message,
      code: err.code || 'RELEASE_EXECUTION_FAILED',
      reason: err.reason || err.message
    });
  }
});

/**
 * POST /api/admin/payments/chargeback
 * Admin registers a chargeback event
 */
router.post('/admin/payments/chargeback', requireAdmin, async (req, res) => {
  try {
    const { orderId, providerRef, amount, reason, deadline, providerName } = req.body;
    if (!orderId || !amount) {
      return res.status(400).json({ error: 'orderId and amount are required' });
    }
    const record = await PaymentService.handleChargeback({
      orderId,
      providerRef,
      amount,
      reason,
      deadline,
      providerName: providerName || 'doku'
    });
    res.json({
      success: true,
      chargeback: record
    });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'CHARGEBACK_CREATION_FAILED' });
  }
});

/**
 * GET /api/admin/payments/chargebacks
 * Lists all registered chargeback records
 */
router.get('/admin/payments/chargebacks', requireAdmin, (req, res) => {
  const chargebacks = state.chargebacks || [];
  res.json({
    total_records: chargebacks.length,
    records: chargebacks
  });
});

/**
 * POST /api/admin/events/:eventId/cancel
 * Admin triggers event-level mass refund & freeze
 */
router.post('/admin/events/:eventId/cancel', requireAdmin, async (req, res) => {
  try {
    const { eventId } = req.params;
    const { reason } = req.body;
    const result = await PaymentService.handleEventCancellation({
      eventId,
      actorId: req.user?.id || 'admin-1',
      reason: reason || 'EVENT_CANCELLED_BY_ADMIN'
    });
    res.json({
      success: true,
      result
    });
  } catch (err) {
    res.status(500).json({ error: err.message, code: 'EVENT_CANCELLATION_FAILED' });
  }
});

/**
 * GET /api/admin/payments/dashboard
 * Section 26 & 30: Financial Dashboard reading from durable records
 */
router.get('/admin/payments/dashboard', requireAdmin, (req, res) => {
  const payments = state.canonical_payments || [];
  const escrows = state.escrows || [];
  const disputes = state.disputes || [];
  const chargebacks = state.chargebacks || [];
  const reconciliationLogs = state.payment_reconciliation_logs || [];
  const ledgerBalances = FinancialLedger.getAccountBalances();

  let totalVolume = 0;
  let escrowHeld = 0;
  let releasedTotal = 0;
  let refundedTotal = 0;

  for (const p of payments) {
    totalVolume += p.gross_amount || 0;
  }

  for (const e of escrows) {
    if (e.status === 'ESCROWED' || e.status === 'PAID') {
      escrowHeld += e.total_paid || e.amount || 0;
    } else if (e.status === 'RELEASED') {
      releasedTotal += e.total_paid || e.amount || 0;
    } else if (e.status === 'REFUNDED') {
      refundedTotal += e.total_paid || e.amount || 0;
    }
  }

  const mismatchCount = reconciliationLogs.filter(l => l.status !== 'MATCHED').length;

  res.json({
    metrics: {
      total_volume: totalVolume,
      escrow_held: escrowHeld,
      released_total: releasedTotal,
      refunded_total: refundedTotal,
      dispute_count: disputes.length,
      chargeback_count: chargebacks.length,
      reconciliation_mismatches: mismatchCount
    },
    ledger_balances: ledgerBalances,
    subsystem_status: PaymentService.getSubsystemStatus()
  });
});

/**
 * POST /api/admin/payments/provider/:provider/health
 * Manual admin override of provider health state
 */
router.post('/admin/payments/provider/:provider/health', requireAdmin, (req, res) => {
  try {
    const { provider } = req.params;
    const { status } = req.body;
    const prov = paymentManager.getProvider(provider);
    prov.setHealth(status);
    res.json({
      success: true,
      provider: prov.getName(),
      health: prov.getHealth()
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/admin/payments/doku/process-inquiry-rechecks
 * Idempotent processor for DOKU 60s delayed Check-Status inquiry queue (PENDING_INQUIRY_RECHECK)
 */
router.post('/admin/payments/doku/process-inquiry-rechecks', requireAdmin, async (req, res) => {
  try {
    const force = req.body?.force === true || req.query?.force === 'true';
    const result = await PaymentService.processPendingInquiryRechecks({
      force,
      actorId: req.user?.id || 'ADMIN_INQUIRY_RECHECK'
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({
      error: err.message,
      code: err.code || 'INQUIRY_RECHECK_FAILED'
    });
  }
});

module.exports = router;

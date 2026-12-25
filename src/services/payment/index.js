/**
 * ARGUS Payment Gateway Registry (Section 0, 3, 16, 23)
 *
 * Central registry managing regional payment providers:
 * - Primary Rail: DOKU (PT Nusa Satu Inti Artha) — Escrow & Hold & Release Settlement
 * - Backup #1: Midtrans (PT Midtrans / GoTo Financial) — Snap, Iris, Core API
 * - Backup #2: Xendit (PT Sinar Digital Terdepan) — xenPlatform, Invoices, Disbursements
 * - REMOVED: RCB (Completely deleted from production architecture)
 */

const { PaymentProvider, CapabilityUnsupportedError } = require('./PaymentProvider');
const { DokuPaymentProvider, DOKU_STATUS, DOKU_ACCOUNT_STATUS, DOKU_ESCROW_STATUS } = require('./DokuPaymentProvider');
const { MidtransPaymentProvider, MIDTRANS_STATUS } = require('./MidtransPaymentProvider');
const { XenditPaymentProvider, XENDIT_STATUS } = require('./XenditPaymentProvider');
const { IPaymuProvider, IPAYMU_STATUS } = require('./IPaymuProvider');
const {
  IPaymuPaymentProvider,
  IPAYMU_NATIVE_ESCROW_MAX_DAYS,
  IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS
} = require('./IPaymuPaymentProvider');

class PaymentManager {
  constructor() {
    this.providers = new Map();
    let rawDefault = (process.env.PAYMENT_PROVIDER_PRIMARY || process.env.DEFAULT_PAYMENT_PROVIDER || process.env.PAYMENT_PROVIDER || 'doku').toLowerCase();
    // iPaymu is never default unless explicitly approved in writing; default primary is DOKU
    if (rawDefault === 'ipaymu') {
      rawDefault = 'doku';
    }
    this.defaultProvider = rawDefault;
    this.primaryProvider = rawDefault;

    // Register primary and backup production providers
    this.registerProvider(new DokuPaymentProvider());
    this.registerProvider(new MidtransPaymentProvider());
    this.registerProvider(new XenditPaymentProvider());
    this.registerProvider(new IPaymuPaymentProvider());

    // Register DeterministicTestProvider in test environment if present
    if (process.env.NODE_ENV === 'test') {
      try {
        const { DeterministicTestProvider } = require('./DeterministicTestProvider');
        this.registerProvider(new DeterministicTestProvider());
      } catch (e) {
        // Safe skip if test provider not present
      }
    }
  }

  registerProvider(providerInstance) {
    if (!(providerInstance instanceof PaymentProvider)) {
      throw new Error('Provider must inherit from PaymentProvider');
    }
    this.providers.set(providerInstance.getName().toLowerCase(), providerInstance);
  }

  getProvider(name = this.defaultProvider) {
    const provider = this.providers.get((name || this.defaultProvider).toLowerCase());
    if (!provider) {
      throw new Error(`Payment provider '${name}' not supported or registered`);
    }
    return provider;
  }

  hasProvider(name) {
    if (!name) return false;
    return this.providers.has(name.toLowerCase());
  }

  setDefaultProvider(name) {
    if (!this.hasProvider(name)) {
      throw new Error(`Cannot set unknown provider '${name}' as default`);
    }
    const lower = name.toLowerCase();
    if (lower === 'ipaymu') {
      throw new Error("Cannot set frozen provider 'ipaymu' as default. DOKU is the active gateway.");
    }
    this.defaultProvider = lower;
  }

  /**
   * Resolves env-driven primary/fallback payment provider configuration.
   * Both primary (DOKU) and fallback (iPaymu) obey PAYMENT_GATEWAY_FROZEN and PRELAUNCH_LISTING_ONLY.
   * Fallback iPaymu stays inactive by default until IPAYMU_WRITTEN_APPROVAL_CONFIRMED === 'true'.
   */
  getProviderRoutingConfig() {
    const { isPaymentGatewayFrozen, isPrelaunchListingMode } = require('../../config/marketplaceMode');
    const primary = (process.env.PAYMENT_PROVIDER_PRIMARY || this.defaultProvider || 'doku').toLowerCase().trim() === 'ipaymu'
      ? 'doku'
      : (process.env.PAYMENT_PROVIDER_PRIMARY || this.defaultProvider || 'doku').toLowerCase().trim();
    const rawFallback = (process.env.PAYMENT_PROVIDER_FALLBACK || '').toLowerCase().trim() || null;
    const ipaymuApproved = process.env.IPAYMU_WRITTEN_APPROVAL_CONFIRMED === 'true';
    const gatewayFrozen = isPaymentGatewayFrozen();
    const prelaunchLocked = isPrelaunchListingMode();
    const fallbackActive = Boolean(
      rawFallback &&
      !gatewayFrozen &&
      !prelaunchLocked &&
      (rawFallback !== 'ipaymu' || ipaymuApproved)
    );
    return {
      primary,
      fallback: rawFallback,
      fallback_active: fallbackActive,
      ipaymu_written_approval_confirmed: ipaymuApproved,
      payment_gateway_frozen: gatewayFrozen,
      prelaunch_locked: prelaunchLocked
    };
  }

  /**
   * Get all active providers, their status, capabilities, and channels
   */
  getAvailablePaymentMethods() {
    const routingCfg = this.getProviderRoutingConfig();
    const list = [];
    for (const [name, provider] of this.providers.entries()) {
      const isFrozen = routingCfg.payment_gateway_frozen ||
        (name === 'ipaymu' && !(routingCfg.fallback === 'ipaymu' && routingCfg.fallback_active));
      list.push({
        provider: name,
        country: provider.getCountry(),
        countries: provider.getSupportedCountries ? provider.getSupportedCountries() : [provider.getCountry()],
        currencies: provider.getSupportedCurrencies ? provider.getSupportedCurrencies() : ['IDR'],
        status: isFrozen ? 'FROZEN' : (provider.getStatus ? provider.getStatus().status : 'UNKNOWN'),
        is_verified: isFrozen ? false : (provider.getStatus ? provider.getStatus().isVerified : false),
        is_frozen: isFrozen,
        health: isFrozen ? { status: 'FROZEN', message: 'Gateway frozen for new transactions; historical transactions remain readable.' } : (provider.getHealth ? provider.getHealth() : { status: 'ACTIVE' }),
        capabilities: provider.getCapabilities ? provider.getCapabilities() : null,
        channels: isFrozen ? [] : provider.getSupportedChannels()
      });
    }
    return list;
  }
}

const paymentManager = new PaymentManager();

module.exports = {
  PaymentManager,
  paymentManager,
  PaymentProvider,
  CapabilityUnsupportedError,
  DokuPaymentProvider,
  DOKU_STATUS,
  DOKU_ACCOUNT_STATUS,
  DOKU_ESCROW_STATUS,
  MidtransPaymentProvider,
  MIDTRANS_STATUS,
  XenditPaymentProvider,
  XENDIT_STATUS,
  IPaymuProvider,
  IPaymuPaymentProvider,
  IPAYMU_STATUS,
  IPAYMU_NATIVE_ESCROW_MAX_DAYS,
  IPAYMU_NATIVE_ESCROW_SAFE_BUFFER_DAYS
};

'use strict';

/**
 * TIKUM GTM Launch Accelerator Public Router
 * - POST /api/gtm/track (privacy-safe first-party funnel events, rate-limited, HTTP 202)
 * - GET /kalkulator-harga-tiket (SSR Anti-Calo Calculator, Dark-Only, 5 languages, JSON-LD)
 */

const express = require('express');
const router = express.Router();

const GtmFunnelRepository = require('../storage/GtmFunnelRepository');
const { FEE_POLICY_V2 } = require('../pricing/DualTierFeePolicy');
const { renderFooterHtml, businessProfile } = require('../config/businessProfile');
const { t } = require('../i18n');
const {
  HEADER_VARIANTS,
  renderSharedHeadAssets,
  renderSharedFooterScripts,
  renderSharedHeader,
  resolveRequestLocale
} = require('../ui/sharedHeader');

// Per-IP sliding window rate limiter: max 60 funnel events per minute
const trackBuckets = new Map();
const TRACK_LIMIT = 60;
const TRACK_WINDOW_MS = 60 * 1000;

function checkTrackRateLimit(ip) {
  const key = ip || 'unknown';
  const now = Date.now();
  const recent = (trackBuckets.get(key) || []).filter(ts => now - ts < TRACK_WINDOW_MS);
  if (recent.length >= TRACK_LIMIT) {
    trackBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  trackBuckets.set(key, recent);
  return true;
}

router._resetTrackRateLimitForTests = () => trackBuckets.clear();

function esc(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return String(req.ip || req.socket?.remoteAddress || 'unknown');
}

/**
 * POST /api/gtm/track
 * Captures sanitized, non-PII GTM funnel events.
 */
router.post('/api/gtm/track', async (req, res) => {
  try {
    const ip = resolveClientIp(req);
    if (!checkTrackRateLimit(ip)) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT_EXCEEDED',
        error: 'Too many tracking events. Please slow down.'
      });
    }

    const body = req.body || {};
    await GtmFunnelRepository.trackFunnelEvent({
      ...body,
      locale: body.locale || resolveRequestLocale(req)
    });

    return res.status(202).json({ ok: true });
  } catch (err) {
    const status = err.status || 400;
    return res.status(status).json({
      ok: false,
      code: err.code || 'INVALID_FUNNEL_EVENT',
      error: err.message || 'Invalid funnel event payload'
    });
  }
});

/**
 * Renders 3 JSON-LD blocks for /kalkulator-harga-tiket:
 * WebApplication + BreadcrumbList + FAQPage (4 human-written Q&As).
 */
function buildCalculatorJsonLd(locale) {
  const origin = businessProfile.canonicalDomain || 'https://tikum.app';
  const pageUrl = `${origin}/kalkulator-harga-tiket`;

  const webApp = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: t('calculator.heroTitle', locale),
    url: pageUrl,
    applicationCategory: 'FinanceApplication',
    operatingSystem: 'Web',
    inLanguage: locale,
    description: t('calculator.metaDesc', locale),
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'IDR'
    },
    provider: {
      '@type': 'Organization',
      name: businessProfile.legalEntity || 'PT SHINERVA PRAJNA TEJAS',
      url: origin
    }
  };

  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: t('nav.home', locale), item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: t('calculator.heroTitle', locale), item: pageUrl }
    ]
  };

  const faqPage = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [1, 2, 3, 4].map(idx => ({
      '@type': 'Question',
      name: t(`calculator.faq${idx}Q`, locale),
      acceptedAnswer: {
        '@type': 'Answer',
        text: t(`calculator.faq${idx}A`, locale)
      }
    }))
  };

  return { webApp, breadcrumbs, faqPage };
}

/**
 * GET /kalkulator-harga-tiket
 * Server-Side Rendered Anti-Scalper Price & Dual-Tier Fee Calculator.
 */
router.get('/kalkulator-harga-tiket', (req, res) => {
  const locale = resolveRequestLocale(req);
  const canonicalUrl = `${businessProfile.canonicalDomain || 'https://tikum.app'}/kalkulator-harga-tiket`;
  const { webApp, breadcrumbs, faqPage } = buildCalculatorJsonLd(locale);
  const tr = (key) => esc(t(key, locale));

  const html = `<!DOCTYPE html>
<html lang="${esc(locale)}" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${tr('calculator.pageTitle')}</title>
  <meta name="description" content="${tr('calculator.metaDesc')}">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${canonicalUrl}">
  <link rel="alternate" hreflang="id" href="${canonicalUrl}">
  <link rel="alternate" hreflang="en" href="${canonicalUrl}?lang=en">
  <link rel="alternate" hreflang="ms" href="${canonicalUrl}?lang=ms">
  <link rel="alternate" hreflang="tl" href="${canonicalUrl}?lang=tl">
  <link rel="alternate" hreflang="th" href="${canonicalUrl}?lang=th">
  <link rel="alternate" hreflang="x-default" href="${canonicalUrl}">

  <meta property="og:type" content="website">
  <meta property="og:title" content="${tr('calculator.pageTitle')}">
  <meta property="og:description" content="${tr('calculator.metaDesc')}">
  <meta property="og:url" content="${canonicalUrl}">
  <meta property="og:site_name" content="TIKUM">

  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${tr('calculator.pageTitle')}">
  <meta name="twitter:description" content="${tr('calculator.metaDesc')}">

  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  ${renderSharedHeadAssets()}
  <link rel="stylesheet" href="/css/style.css">
  <script type="application/ld+json">${JSON.stringify(webApp)}</script>
  <script type="application/ld+json">${JSON.stringify(breadcrumbs)}</script>
  <script type="application/ld+json">${JSON.stringify(faqPage)}</script>
  <style>
    .calc-shell { max-width: 1060px; margin: 0 auto; padding: 36px 20px 64px; }
    .calc-hero { text-align: center; max-width: 740px; margin: 0 auto 28px; }
    .calc-pill { display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px; border-radius: 999px; background: var(--palette-primary-blue, #15365B); border: 1px solid rgba(227, 111, 69, 0.55); color: var(--palette-warm-sand, #F3EBDD); font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
    .calc-grid { display: grid; grid-template-columns: 1.05fr 0.95fr; gap: 22px; align-items: start; }
    .calc-card { background: var(--palette-surface, #24364D); border: 1px solid rgba(203, 213, 225, 0.22); border-radius: 16px; padding: 24px; }
    .calc-field { margin-bottom: 16px; }
    .calc-label { display: block; font-size: 13px; font-weight: 700; color: var(--palette-warm-sand, #F3EBDD); margin-bottom: 6px; }
    .calc-input { width: 100%; box-sizing: border-box; background: var(--palette-midnight-navy, #172333); border: 1px solid rgba(203, 213, 225, 0.28); border-radius: 10px; padding: 12px 14px; color: #FFFFFF; font-size: 15px; font-weight: 600; min-height: 44px; }
    .calc-input:focus { outline: 2px solid var(--palette-terracotta, #E36F45); border-color: var(--palette-terracotta, #E36F45); }
    .calc-tier-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .calc-tier-option { display: flex; flex-direction: column; gap: 4px; padding: 12px; border-radius: 10px; background: var(--palette-midnight-navy, #172333); border: 1.5px solid rgba(203, 213, 225, 0.22); cursor: pointer; transition: border-color 0.16s ease, background 0.16s ease; }
    .calc-tier-option.is-selected { border-color: var(--palette-terracotta, #E36F45); background: rgba(21, 54, 91, 0.72); }
    .calc-tier-option input { margin-right: 6px; accent-color: #E36F45; }
    .calc-verdict { border-radius: 12px; padding: 14px 16px; margin-bottom: 16px; font-weight: 800; font-size: 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; border: 1px solid transparent; }
    .calc-verdict--fair { background: rgba(16, 185, 129, 0.16); border-color: rgba(16, 185, 129, 0.5); color: #34D399; }
    .calc-verdict--upper { background: rgba(245, 158, 11, 0.18); border-color: rgba(245, 158, 11, 0.55); color: #FDE68A; }
    .calc-verdict--overprice { background: rgba(239, 68, 68, 0.18); border-color: rgba(239, 68, 68, 0.55); color: #FCA5A5; }
    .calc-metrics { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }
    .calc-metric-box { background: var(--palette-midnight-navy, #172333); border: 1px solid rgba(203, 213, 225, 0.2); border-radius: 10px; padding: 12px 14px; }
    .calc-metric-label { font-size: 11.5px; color: var(--palette-secondary-text, #CBD5E1); margin-bottom: 4px; }
    .calc-metric-value { font-size: 17px; font-weight: 800; color: #FFFFFF; font-variant-numeric: tabular-nums; }
    .calc-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 14px; }
    .calc-btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; padding: 10px 14px; border-radius: 9px; font-size: 13px; font-weight: 700; cursor: pointer; text-decoration: none; border: 1px solid rgba(203, 213, 225, 0.28); background: var(--palette-midnight-navy, #172333); color: #FFFFFF; min-height: 44px; box-sizing: border-box; }
    .calc-btn--primary { background: var(--palette-terracotta, #E36F45); border-color: var(--palette-terracotta, #E36F45); color: #FFFFFF; }
    .calc-btn--blue { background: var(--palette-primary-blue, #15365B); border-color: rgba(227, 111, 69, 0.5); color: var(--palette-warm-sand, #F3EBDD); }
    .calc-faq-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; margin-top: 16px; }
    .calc-faq-item { background: var(--palette-surface, #24364D); border: 1px solid rgba(203, 213, 225, 0.2); border-radius: 12px; padding: 16px; }
    @media (max-width: 820px) {
      .calc-grid { grid-template-columns: 1fr; }
      .calc-tier-grid, .calc-metrics { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body class="dark-mode">
  ${renderSharedHeader({ variant: HEADER_VARIANTS.PUBLIC, activeNav: 'calculator', locale })}

  <main class="calc-shell">
    <div class="calc-hero">
      <div class="calc-pill"><i class="fa-solid fa-scale-balanced" aria-hidden="true"></i> <span data-i18n="calculator.heroPill">${tr('calculator.heroPill')}</span></div>
      <h1 style="font-size:clamp(1.65rem, 3.2vw, 2.35rem); font-weight:800; color:#FFFFFF; margin:14px 0 10px;" data-i18n="calculator.heroTitle">${tr('calculator.heroTitle')}</h1>
      <p style="font-size:15px; color:#CBD5E1; line-height:1.6; margin:0;" data-i18n="calculator.heroSubtitle">${tr('calculator.heroSubtitle')}</p>
    </div>

    <div class="calc-grid">
      <section class="calc-card" aria-labelledby="calcInputsHeading">
        <h2 id="calcInputsHeading" style="font-size:17px; font-weight:800; color:#FFFFFF; margin:0 0 16px;" data-i18n="calculator.inputsTitle">${tr('calculator.inputsTitle')}</h2>

        <div class="calc-field">
          <label for="calcFaceValue" class="calc-label" data-i18n="calculator.faceValueLabel">${tr('calculator.faceValueLabel')}</label>
          <input type="number" id="calcFaceValue" class="calc-input" min="100000" step="50000" value="1000000" inputmode="numeric">
        </div>

        <div class="calc-field">
          <label for="calcOfferedPrice" class="calc-label" data-i18n="calculator.offeredPriceLabel">${tr('calculator.offeredPriceLabel')}</label>
          <input type="number" id="calcOfferedPrice" class="calc-input" min="100000" step="50000" value="1150000" inputmode="numeric">
        </div>

        <div class="calc-field">
          <label for="calcQuantity" class="calc-label" data-i18n="calculator.quantityLabel">${tr('calculator.quantityLabel')}</label>
          <select id="calcQuantity" class="calc-input">
            <option value="1" selected>1</option>
            <option value="2">2</option>
            <option value="3">3</option>
            <option value="4">4</option>
          </select>
        </div>

        <div class="calc-field" style="margin-bottom:0;">
          <span class="calc-label" data-i18n="calculator.tierLabel">${tr('calculator.tierLabel')}</span>
          <div class="calc-tier-grid">
            <label class="calc-tier-option is-selected" id="tierCardSelf">
              <span style="font-size:13.5px; font-weight:700; color:#FFFFFF;">
                <input type="radio" name="calcTier" value="SELLER_MANAGED" checked>
                <span data-i18n="calculator.tierSelfTitle">${tr('calculator.tierSelfTitle')}</span>
              </span>
              <span style="font-size:11.5px; color:#CBD5E1; line-height:1.45;" data-i18n="calculator.tierSelfDesc">${tr('calculator.tierSelfDesc')}</span>
            </label>
            <label class="calc-tier-option" id="tierCardPic">
              <span style="font-size:13.5px; font-weight:700; color:#FFFFFF;">
                <input type="radio" name="calcTier" value="TIKUM_VENUE_PIC">
                <span data-i18n="calculator.tierPicTitle">${tr('calculator.tierPicTitle')}</span>
              </span>
              <span style="font-size:11.5px; color:#CBD5E1; line-height:1.45;" data-i18n="calculator.tierPicDesc">${tr('calculator.tierPicDesc')}</span>
            </label>
          </div>
        </div>
      </section>

      <section class="calc-card" aria-live="polite">
        <div id="calcVerdictBadge" class="calc-verdict calc-verdict--fair">
          <span id="calcVerdictText" data-i18n="calculator.verdictFair">${tr('calculator.verdictFair')}</span>
          <span id="calcMarkupPct" style="font-variant-numeric:tabular-nums;">+15.0%</span>
        </div>

        <div id="calcMinPriceWarning" style="display:none; background:rgba(239,68,68,0.16); border:1px solid rgba(239,68,68,0.45); color:#FCA5A5; border-radius:10px; padding:10px 12px; font-size:12.5px; font-weight:700; margin-bottom:14px;">
          <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
          <span data-i18n="calculator.minPriceWarn">${tr('calculator.minPriceWarn')}</span>
        </div>

        <div class="calc-metrics">
          <div class="calc-metric-box">
            <div class="calc-metric-label" data-i18n="calculator.maxFairLabel">${tr('calculator.maxFairLabel')}</div>
            <div class="calc-metric-value" id="calcMaxFairValue">Rp 1.300.000</div>
          </div>
          <div class="calc-metric-box">
            <div class="calc-metric-label" data-i18n="calculator.markupDeltaLabel">${tr('calculator.markupDeltaLabel')}</div>
            <div class="calc-metric-value" id="calcDeltaValue">+Rp 150.000</div>
          </div>
          <div class="calc-metric-box">
            <div class="calc-metric-label" data-i18n="calculator.buyerTotalLabel">${tr('calculator.buyerTotalLabel')}</div>
            <div class="calc-metric-value" id="calcBuyerTotal" style="color:#E36F45;">Rp 1.219.000</div>
          </div>
          <div class="calc-metric-box">
            <div class="calc-metric-label" data-i18n="calculator.platformFeeLabel">${tr('calculator.platformFeeLabel')}</div>
            <div class="calc-metric-value" id="calcPlatformFee" style="color:#F3EBDD;">Rp 69.000</div>
          </div>
          <div class="calc-metric-box" style="grid-column:1 / -1;">
            <div class="calc-metric-label" data-i18n="calculator.sellerNetLabel">${tr('calculator.sellerNetLabel')}</div>
            <div class="calc-metric-value" id="calcSellerNet" style="color:#34D399;">Rp 1.081.000</div>
            <div style="font-size:11.5px; color:#CBD5E1; margin-top:4px;" data-i18n="calculator.listingFeeFree">${tr('calculator.listingFeeFree')}</div>
          </div>
        </div>

        <p style="font-size:12px; color:#CBD5E1; line-height:1.5; margin:0;" data-i18n="calculator.holdPolicyNote">${tr('calculator.holdPolicyNote')}</p>

        <div class="calc-actions">
          <button type="button" id="btnCopyCalcSummary" class="calc-btn">
            <i class="fa-solid fa-copy" aria-hidden="true"></i>
            <span data-i18n="calculator.copySummaryBtn">${tr('calculator.copySummaryBtn')}</span>
          </button>
          <a id="btnShareCalcWa" href="https://wa.me/?text=https%3A%2F%2Ftikum.app%2Fkalkulator-harga-tiket" target="_blank" rel="noopener noreferrer" class="calc-btn">
            <i class="fa-brands fa-whatsapp" style="color:#34D399;" aria-hidden="true"></i>
            <span data-i18n="calculator.shareWaBtn">${tr('calculator.shareWaBtn')}</span>
          </a>
          <a id="btnShareCalcX" href="https://twitter.com/intent/tweet?url=https%3A%2F%2Ftikum.app%2Fkalkulator-harga-tiket" target="_blank" rel="noopener noreferrer" class="calc-btn">
            <i class="fa-brands fa-x-twitter" aria-hidden="true"></i>
            <span data-i18n="calculator.shareXBtn">${tr('calculator.shareXBtn')}</span>
          </a>
        </div>

        <div class="calc-actions" style="margin-top:12px; padding-top:14px; border-top:1px solid rgba(203,213,225,0.18);">
          <a href="/events" class="calc-btn calc-btn--blue" style="flex:1; min-width:180px;">
            <i class="fa-solid fa-calendar-check" aria-hidden="true"></i>
            <span data-i18n="calculator.ctaBrowseEvents">${tr('calculator.ctaBrowseEvents')}</span>
          </a>
          <a href="/deal/create?utm_source=calculator&utm_medium=cta&utm_campaign=anti_calo_tool" data-gtm-sell-cta="1" class="calc-btn calc-btn--primary" style="flex:1; min-width:180px;">
            <i class="fa-solid fa-plus-circle" aria-hidden="true"></i>
            <span data-i18n="calculator.ctaSellTicket">${tr('calculator.ctaSellTicket')}</span>
          </a>
        </div>
      </section>
    </div>

    <section style="margin-top:36px;">
      <h2 style="font-size:20px; font-weight:800; color:#FFFFFF; margin:0 0 8px;" data-i18n="calculator.faqTitle">${tr('calculator.faqTitle')}</h2>
      <div class="calc-faq-grid">
        ${[1, 2, 3, 4].map(idx => `
        <article class="calc-faq-item">
          <h3 style="font-size:14.5px; font-weight:700; color:#F3EBDD; margin:0 0 6px;" data-i18n="calculator.faq${idx}Q">${tr(`calculator.faq${idx}Q`)}</h3>
          <p style="font-size:13px; color:#CBD5E1; line-height:1.55; margin:0;" data-i18n="calculator.faq${idx}A">${tr(`calculator.faq${idx}A`)}</p>
        </article>`).join('')}
      </div>
    </section>
  </main>

  ${renderFooterHtml(locale)}
  <script src="/js/pricing.js"></script>
  <script src="/js/gtm-funnel.js"></script>
  ${renderSharedFooterScripts()}
  <script>
    (function () {
      var policy = ${JSON.stringify(FEE_POLICY_V2)};
      var trackTimer = null;

      function tr(key, fallback) {
        if (window.TikumI18n && typeof window.TikumI18n.t === 'function') {
          return window.TikumI18n.t(key, fallback);
        }
        return fallback;
      }

      function fmtRp(num) {
        var n = Math.round(Number(num) || 0);
        return 'Rp ' + n.toLocaleString('id-ID');
      }

      function getSelectedTier() {
        var checked = document.querySelector('input[name="calcTier"]:checked');
        return checked ? checked.value : 'SELLER_MANAGED';
      }

      function calculateAndRender(shouldTrack) {
        var face = Math.max(0, parseInt(document.getElementById('calcFaceValue').value, 10) || 0);
        var offered = Math.max(0, parseInt(document.getElementById('calcOfferedPrice').value, 10) || 0);
        var qty = Math.max(1, Math.min(4, parseInt(document.getElementById('calcQuantity').value, 10) || 1));
        var tier = getSelectedTier();

        document.getElementById('tierCardSelf').classList.toggle('is-selected', tier === 'SELLER_MANAGED');
        document.getElementById('tierCardPic').classList.toggle('is-selected', tier === 'TIKUM_VENUE_PIC');

        var maxMarkupPct = Number(policy.maximum_markup_percent || 30);
        var minPrice = Number(policy.minimum_listing_price || 500000);
        var maxFair = face > 0 ? Math.floor(face * (1 + maxMarkupPct / 100)) : 0;
        var pctDiff = face > 0 ? ((offered - face) / face) * 100 : 0;
        var deltaPerTicket = offered - face;

        var feeResult = (window.TikumPricing && typeof window.TikumPricing.calculateDualTierFees === 'function')
          ? window.TikumPricing.calculateDualTierFees({ ticketPrice: offered, quantity: qty, fulfillmentType: tier, policyVersion: 'V2_DUAL_TIER' })
          : { buyer_total_amount: offered * qty, buyer_fee: 0, seller_net_payout: offered * qty };

        var verdictBadge = document.getElementById('calcVerdictBadge');
        var verdictText = document.getElementById('calcVerdictText');
        var pctLabel = document.getElementById('calcMarkupPct');
        verdictBadge.classList.remove('calc-verdict--fair', 'calc-verdict--upper', 'calc-verdict--overprice');

        var verdictCode = 'FAIR';
        if (face <= 0 || offered <= 0) {
          verdictBadge.classList.add('calc-verdict--upper');
          verdictText.textContent = tr('calculator.verdictPrompt', 'Masukkan harga resmi & harga tawaran');
          pctLabel.textContent = '-';
          verdictCode = 'EMPTY';
        } else if (pctDiff > maxMarkupPct + 0.0001) {
          verdictBadge.classList.add('calc-verdict--overprice');
          verdictText.textContent = tr('calculator.verdictOverprice', 'TERINDIKASI OVERPRICE / CALO (> +30%) — DITOLAK DI TIKUM');
          pctLabel.textContent = (pctDiff >= 0 ? '+' : '') + pctDiff.toFixed(1) + '%';
          verdictCode = 'OVERPRICE';
        } else if (pctDiff > 15.0001) {
          verdictBadge.classList.add('calc-verdict--upper');
          verdictText.textContent = tr('calculator.verdictUpper', 'BATAS ATAS WAJAR TIKUM');
          pctLabel.textContent = '+' + pctDiff.toFixed(1) + '%';
          verdictCode = 'UPPER_BOUND';
        } else {
          verdictBadge.classList.add('calc-verdict--fair');
          verdictText.textContent = tr('calculator.verdictFair', 'HARGA WAJAR');
          pctLabel.textContent = (pctDiff >= 0 ? '+' : '') + pctDiff.toFixed(1) + '%';
          verdictCode = 'FAIR';
        }

        document.getElementById('calcMinPriceWarning').style.display = (offered > 0 && offered < minPrice) ? 'block' : 'none';
        document.getElementById('calcMaxFairValue').textContent = face > 0 ? fmtRp(maxFair) : '-';
        document.getElementById('calcDeltaValue').textContent = face > 0
          ? (deltaPerTicket >= 0 ? '+' + fmtRp(deltaPerTicket) : '-' + fmtRp(Math.abs(deltaPerTicket)))
          : '-';
        document.getElementById('calcBuyerTotal').textContent = fmtRp(feeResult.buyer_total_amount || 0);
        document.getElementById('calcPlatformFee').textContent = fmtRp(feeResult.buyer_fee || 0);
        document.getElementById('calcSellerNet').textContent = fmtRp(feeResult.seller_net_payout || 0);

        var summaryText = [
          'Hasil Cek Harga Tiket Anti-Calo TIKUM:',
          '- Harga Resmi: ' + fmtRp(face) + ' | Tawaran: ' + fmtRp(offered) + ' (' + pctLabel.textContent + ')',
          '- Vonis: ' + verdictText.textContent,
          '- Batas Maks +30%: ' + fmtRp(maxFair),
          '- Total All-in Pembeli (' + qty + 'x): ' + fmtRp(feeResult.buyer_total_amount || 0) + ' (Fee: ' + fmtRp(feeResult.buyer_fee || 0) + ')',
          '- Estimasi Dana Bersih Penjual: ' + fmtRp(feeResult.seller_net_payout || 0),
          'Cek sendiri: https://tikum.app/kalkulator-harga-tiket?utm_source=calculator_share'
        ].join('\\n');

        document.getElementById('btnShareCalcWa').href = 'https://wa.me/?text=' + encodeURIComponent(summaryText);
        document.getElementById('btnShareCalcX').href = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent('Cek kewajaran harga tiket konser (batas anti-calo +30%) di TIKUM: ' + verdictText.textContent + ' (' + pctLabel.textContent + ')') + '&url=' + encodeURIComponent('https://tikum.app/kalkulator-harga-tiket?utm_source=x&utm_medium=social&utm_campaign=calculator_share');

        if (shouldTrack && window.TikumGtm) {
          clearTimeout(trackTimer);
          trackTimer = setTimeout(function () {
            window.TikumGtm.track('CALCULATOR_USED', null, {
              face_value: face,
              offered_price: offered,
              quantity: qty,
              tier: tier,
              verdict: verdictCode
            });
          }, 500);
        }
        return summaryText;
      }

      document.getElementById('calcFaceValue').addEventListener('input', function () { calculateAndRender(true); });
      document.getElementById('calcOfferedPrice').addEventListener('input', function () { calculateAndRender(true); });
      document.getElementById('calcQuantity').addEventListener('change', function () { calculateAndRender(true); });
      document.querySelectorAll('input[name="calcTier"]').forEach(function (el) {
        el.addEventListener('change', function () { calculateAndRender(true); });
      });

      document.getElementById('btnCopyCalcSummary').addEventListener('click', function () {
        var txt = calculateAndRender(false).replace('utm_source=calculator_share', 'utm_source=calculator_copy');
        if (window.TikumGtm) {
          window.TikumGtm.copyText(txt);
          window.TikumGtm.track('SHARE_CLICKED', null, { channel: 'calculator_copy' });
        }
        var span = this.querySelector('span');
        var orig = span.textContent;
        span.textContent = tr('calculator.copiedMsg', 'Ringkasan tersalin!');
        setTimeout(function () { span.textContent = orig; }, 1800);
      });

      document.getElementById('btnShareCalcWa').addEventListener('click', function () {
        if (window.TikumGtm) window.TikumGtm.track('SHARE_CLICKED', null, { channel: 'calculator_whatsapp' });
      });
      document.getElementById('btnShareCalcX').addEventListener('click', function () {
        if (window.TikumGtm) window.TikumGtm.track('SHARE_CLICKED', null, { channel: 'calculator_x' });
      });

      window.addEventListener('tikum:locale-change', function () { calculateAndRender(false); });

      if (window.TikumPricing && typeof window.TikumPricing.loadFeePolicyConfig === 'function') {
        window.TikumPricing.loadFeePolicyConfig().then(function (cfg) {
          if (cfg && cfg.v2_dual_tier) policy = cfg.v2_dual_tier;
          calculateAndRender(false);
        });
      }
      calculateAndRender(false);
    })();
  </script>
</body>
</html>`;

  res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=600');
  res.setHeader('Vary', 'Cookie, Accept-Language');
  return res.type('html').send(html);
});

module.exports = router;

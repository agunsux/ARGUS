/**
 * TIKUM Trust Authority Pages Router
 * Delivers authoritative SSR trust infrastructure pages across 5 canonical locales (id, en, ms, tl, th):
 * - /how-it-works
 * - /buyer-protection (/panduan-pembeli, /how-to-buy)
 * - /seller-protection (/panduan-penjual, /how-to-sell)
 * - /ticket-verification
 * - /escrow
 * - /disputes (/dispute-resolution)
 * - /about, /fees, /seller-terms, /resale-policy, /payment-flow
 *
 * Grounding Invariant:
 * Strictly documents real TIKUM platform-held settlement safeguards, gate verification, and dispute resolution mechanisms.
 * Never invents nonexistent capabilities. Truthful copy without absolute claims.
 */

const express = require('express');
const { renderSidebarTemplate, renderSidebarHeader, styles, themeScript, drawerScript } = require('../ui/sidebarStorefront');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const router = express.Router();
const { TechnicalSEOService } = require('../seo/TechnicalSEOService');
const { StructuredDataFactory } = require('../seo/StructuredDataFactory');
const { renderFooterHtml, businessProfile } = require('../config/businessProfile');
const { t, normalizeLocale } = require('../i18n');
const { getTrustCopy, getSinglePathDisputeMatrix } = require('./trustPagesLocales');

function renderSinglePathDisputeMatrixHtml(lang, { showPrelaunchNotice = true } = {}) {
  const dm = getSinglePathDisputeMatrix(lang);
  if (!dm) return '';
  return `
    <section id="kalau-ada-masalah" aria-labelledby="dispute-matrix-heading" style="margin-top:28px; background:var(--surface-card, var(--palette-surface, #24364D)); border:1px solid var(--border-subtle, rgba(203,213,225,0.22)); border-radius:14px; padding:24px;">
      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:10px; margin-bottom:10px;">
        <span style="display:inline-flex; align-items:center; gap:6px; background:rgba(227,111,69,0.16); color:var(--palette-terracotta, #E36F45); border:1px solid rgba(227,111,69,0.45); border-radius:999px; padding:4px 12px; font-size:12px; font-weight:700;">
          <i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${escHtml(dm.picHighlightBadge)}
        </span>
      </div>
      <h2 id="dispute-matrix-heading" style="font-size:21px; font-weight:800; color:var(--text-primary, #FFFFFF); margin:0 0 8px;">${escHtml(dm.heading)}</h2>
      <p style="font-size:14px; color:var(--text-muted, #CBD5E1); line-height:1.6; margin:0 0 16px;">${escHtml(dm.subtitle)}</p>

      ${showPrelaunchNotice ? `<div role="note" style="background:var(--surface-elevated, var(--palette-midnight-navy, #172333)); border-left:4px solid var(--palette-terracotta, #E36F45); border-radius:8px; padding:12px 14px; margin-bottom:18px; font-size:13px; color:var(--text-muted, #CBD5E1); line-height:1.55;">
        <strong style="color:var(--text-primary, #FFFFFF);"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></strong> ${escHtml(dm.prelaunchNotice)}
      </div>` : ''}

      <div style="display:flex; flex-direction:column; gap:12px;">
        ${dm.rows.map(row => `
          <article data-dispute-scenario="${escHtml(row.code)}" style="background:var(--surface-elevated, var(--palette-midnight-navy, #172333)); border:1px solid ${row.highlight ? 'rgba(227,111,69,0.65)' : 'var(--border-subtle, rgba(203,213,225,0.22))'}; border-radius:10px; padding:16px;">
            <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:baseline; gap:8px; margin-bottom:8px;">
              <h3 style="font-size:15.5px; font-weight:700; color:var(--text-primary, #FFFFFF); margin:0;">${escHtml(row.scenario)}</h3>
              <span style="font-size:12.5px; font-weight:700; color:${row.code === 'BUYER_NO_SHOW' ? 'var(--text-muted, #CBD5E1)' : '#10b981'};">${escHtml(row.outcome)}</span>
            </div>
            <p style="font-size:13.5px; color:var(--text-muted, #CBD5E1); line-height:1.6; margin:0;">${escHtml(row.path)}</p>
          </article>
        `).join('')}
      </div>

      <div style="margin-top:18px; display:flex; flex-wrap:wrap; gap:12px; align-items:center;">
        <a href="/surat-kuasa" class="btn btn-secondary" style="min-height:44px; display:inline-flex; align-items:center; gap:8px;">
          <i class="fa-solid fa-file-signature" aria-hidden="true"></i>
          <span>${escHtml(dm.suratKuasaCta)}</span>
        </a>
      </div>
    </section>
  `;
}
const {
  renderSharedFooterScripts,
  resolveRequestLocale
} = require('../ui/sharedHeader');

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolveRequestLang(req) {
  return normalizeLocale(resolveRequestLocale(req));
}

function renderPicCoverage(lang) {
  const copy = (tag, key, attrs = '') => `<${tag}${attrs} data-i18n="picCoverage.${key}">${escHtml(t(`picCoverage.${key}`, lang))}</${tag}>`;
  return `<section class="pic-coverage" aria-labelledby="pic-coverage-heading">
    ${copy('h2', 'heading', ' id="pic-coverage-heading"')}
    ${['regular', 'other', 'operation'].map(key => copy('p', key)).join('\n')}
    <a href="${businessProfile.whatsappUrl}" target="_blank" rel="noopener noreferrer">WhatsApp: ${businessProfile.whatsappDisplayNumber}</a>
  </section>`;
}

const termsTemplate = readFileSync(path.join(__dirname, '../../public/terms.html'), 'utf8');
const createTemplate = readFileSync(path.join(__dirname, '../../public/create.html'), 'utf8');
router.get('/terms', (req, res) => {
  const lang = resolveRequestLang(req);
  res.vary('Cookie').type('html').send(renderSidebarTemplate(termsTemplate, { locale: lang })
    .replace(/<!-- PIC_COVERAGE_START -->[\s\S]*?<!-- PIC_COVERAGE_END -->/, () => renderPicCoverage(lang)));
});

router.get(['/create', '/deal/create'], (req, res) => {
  const lang = resolveRequestLang(req);
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.vary('Cookie').type('html').send(createTemplate
    .replace('<html lang="id"', `<html lang="${lang}"`)
    .replace('<body>', req.user ? '<body data-auth="1">' : '<body data-auth="0">')
    .replace(/(data-i18n="picCoverage\.(\w+)"[^>]*>)[^<]*/g, (_, tag, key) => tag + escHtml(t(`picCoverage.${key}`, lang))));
});

function renderTrustLayout({ lang = 'id', title, description, canonicalPath, h1, h1Key, subtitle, subtitleKey, breadcrumbKey, breadcrumbs, faqPairs = [], contentHtml, closingBlock = null }) {
  const loc = normalizeLocale(lang);
  const breadcrumbJsonLd = StructuredDataFactory.createBreadcrumbSchema(breadcrumbs);
  const faqJsonLd = faqPairs.length > 0 ? StructuredDataFactory.createFAQSchema(faqPairs) : null;
  const jsonLd = faqPairs.length > 0 ? [breadcrumbJsonLd, faqJsonLd] : breadcrumbJsonLd;

  const headMeta = TechnicalSEOService.renderHeadMeta({
    title,
    description,
    canonicalPath,
    jsonLd
  });

  const faqSectionHtml = faqPairs.length > 0 ? `
    <section style="margin-top:40px; background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:32px;">
      <h2 style="font-size:22px; font-weight:800; color:var(--palette-soft-white, #FFFFFF); margin-bottom:20px;"><i class="fa-solid fa-circle-question" style="color:var(--palette-terracotta, #E36F45);"></i> <span data-i18n="trust.faqHeading">${escHtml(t('trust.faqHeading', loc))}</span></h2>
      <div style="display:flex; flex-direction:column; gap:16px;">
        ${faqPairs.map(pair => `
          <div style="background:var(--palette-midnight-navy, #172333); border:1px solid rgba(203,213,225,0.2); border-radius:10px; padding:20px;">
            <h3 style="font-size:16px; font-weight:700; color:var(--palette-soft-white, #FFFFFF); margin:0 0 8px;"${pair.qKey ? ` data-i18n="${pair.qKey}"` : ''}>${pair.q}</h3>
            <p style="font-size:14px; color:var(--palette-secondary-text, #CBD5E1); line-height:1.6; margin:0;"${pair.aKey ? ` data-i18n="${pair.aKey}"` : ''}>${pair.a}</p>
          </div>
        `).join('')}
      </div>
    </section>
  ` : '';

  const closingHtml = closingBlock ? `
    <div style="margin-top:32px; background:var(--palette-primary-blue, #15365B); border:1px solid rgba(227,111,69,0.55); border-radius:12px; padding:28px; text-align:center;">
      <h3 style="font-size:20px; font-weight:800; color:var(--palette-soft-white, #FFFFFF); margin:0 0 18px;">${escHtml(closingBlock.heading)}</h3>
      <div style="display:flex; justify-content:center; gap:12px; flex-wrap:wrap;">
        <a href="/events" class="btn btn-secondary" style="min-height:44px; display:inline-flex; align-items:center; gap:8px;">${escHtml(closingBlock.browseCta)}</a>
        <a href="/deal/create" class="btn btn-primary" style="min-height:44px; display:inline-flex; align-items:center; gap:8px;">${escHtml(closingBlock.sellCta)}</a>
      </div>
    </div>
  ` : `
    <div style="margin-top:40px; background:var(--palette-primary-blue, #15365B); border:1px solid rgba(227,111,69,0.55); border-radius:12px; padding:28px; text-align:center;">
      <h3 style="font-size:20px; font-weight:800; color:var(--palette-soft-white, #FFFFFF); margin-bottom:8px;" data-i18n="trust.readyHeading">${escHtml(t('trust.readyHeading', loc))}</h3>
      <p style="color:var(--palette-secondary-text, #CBD5E1); font-size:14px; margin-bottom:20px;" data-i18n="trust.readySubtitle">${escHtml(t('trust.readySubtitle', loc))}</p>
      <div style="display:flex; justify-content:center; gap:12px; flex-wrap:wrap;">
        <a href="/events" class="btn btn-primary"><i class="fa-solid fa-calendar-days"></i> <span data-i18n="trust.browseCatalogBtn">${escHtml(t('trust.browseCatalogBtn', loc))}</span></a>
        <a href="/create" class="btn btn-secondary"><i class="fa-solid fa-plus-circle"></i> <span data-i18n="trust.sellMyTicketBtn">${escHtml(t('trust.sellMyTicketBtn', loc))}</span></a>
      </div>
    </div>
  `;

  return `<!DOCTYPE html>
<html lang="${loc}" data-storefront data-sidebar-parity>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${headMeta}
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  ${themeScript}
  ${drawerScript}
  <link rel="stylesheet" href="/css/tikum-tokens.css">
  <link rel="stylesheet" href="/css/header-shared.css">
  <link rel="stylesheet" href="/css/style.css">
  ${canonicalPath === '/buyer-protection' || canonicalPath === '/panduan-pembeli' ? '<link rel="stylesheet" href="/css/pic-coverage.css">' : ''}
  ${styles}
</head>
<body>
  ${renderSidebarHeader(loc)}
  <main class="container" style="padding-top:40px; padding-bottom:60px; max-width:920px;">
    <nav style="font-size:13px; color:var(--palette-secondary-text, #CBD5E1); margin-bottom:20px;">
      <a href="/" style="color:var(--palette-warm-sand, #F3EBDD); text-decoration:none;" data-i18n="nav.home">${escHtml(t('nav.home', loc))}</a> &rsaquo;
      <span style="color:var(--palette-soft-white, #FFFFFF);"${breadcrumbKey ? ` data-i18n="${breadcrumbKey}"` : ''}>${escHtml(breadcrumbs[breadcrumbs.length - 1].name)}</span>
    </nav>

    <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:36px; margin-bottom:30px;">
      <div class="hero-pill" data-i18n="trust.badge"><i class="fa-solid fa-shield-halved"></i> <span>${escHtml(t('trust.badge', loc))}</span></div>
      <h1 style="font-size:32px; font-weight:800; color:var(--palette-soft-white, #FFFFFF); margin:14px 0 8px;"${h1Key ? ` data-i18n="${h1Key}"` : ''}>${h1}</h1>
      <p style="color:var(--palette-secondary-text, #CBD5E1); font-size:16px; line-height:1.6;"${subtitleKey ? ` data-i18n="${subtitleKey}"` : ''}>${subtitle}</p>
    </div>

    ${contentHtml}
    ${faqSectionHtml}
    ${closingHtml}
  </main>
  ${renderFooterHtml(loc, { whatsappSectionId: ['/buyer-protection', '/panduan-pembeli'].includes(canonicalPath) ? 'pic-coverage-heading' : undefined })}
  ${renderSharedFooterScripts()}
</body>
</html>`;
}

// -------------------------------------------------------------
// 1. /how-it-works & /cara-kerja
// -------------------------------------------------------------
router.get(['/how-it-works', '/cara-kerja'], (req, res) => {
  const lang = resolveRequestLang(req);
  const copy = getTrustCopy('howItWorks', lang);

  const renderSteps = (items) => items.map((step, idx) => `
    <article class="ck-step">
      <div class="ck-step-num" aria-hidden="true">${idx + 1}</div>
      <div>
        <h3>${escHtml(step.title)}</h3>
        <p>${escHtml(step.desc)}</p>
      </div>
    </article>
  `).join('');

  const fee = copy.feeBlock;
  const checks = copy.checksBlock;
  const sk = copy.suratKuasaBlock;

  const contentHtml = `
    <div class="ck-notice" role="note">${escHtml(copy.prelaunchBox)}</div>

    <div class="ck-tabs" role="tablist" aria-label="Pilih alur transaksi">
      <button type="button" role="tab" id="ck-tab-buy" class="ck-tab" data-ck-tab aria-selected="true" aria-controls="ck-panel-buy">${escHtml(copy.tabBuy)}</button>
      <button type="button" role="tab" id="ck-tab-sell" class="ck-tab" data-ck-tab aria-selected="false" aria-controls="ck-panel-sell" tabindex="-1">${escHtml(copy.tabSell)}</button>
    </div>

    <section id="ck-panel-buy" class="ck-tabpanel" role="tabpanel" aria-labelledby="ck-tab-buy">
      ${renderSteps(copy.buySteps)}
    </section>

    <section id="ck-panel-sell" class="ck-tabpanel" role="tabpanel" aria-labelledby="ck-tab-sell" hidden>
      ${renderSteps(copy.sellSteps)}
    </section>

    <section class="ck-card" aria-labelledby="ck-fee-heading">
      <h2 id="ck-fee-heading">${escHtml(fee.heading)}</h2>
      <p class="ck-lead">${escHtml(fee.subtitle)}</p>
      <div class="ck-fee-rows">
        <div class="ck-fee-row"><span>${escHtml(fee.rowPriceLabel)}</span><strong>${escHtml(fee.rowPriceVal)}</strong></div>
        <div class="ck-fee-row"><span>${escHtml(fee.rowFeeLabel)}</span><span>${escHtml(fee.rowFeeVal)}</span></div>
        <div class="ck-fee-row total"><span>${escHtml(fee.rowNetLabel)}</span><span>${escHtml(fee.rowNetVal)}</span></div>
      </div>
      <p style="font-size:13px; color:var(--text-muted,#CBD5E1); margin:12px 0 0; line-height:1.5;">${escHtml(fee.note)}</p>
    </section>

    ${renderSinglePathDisputeMatrixHtml(lang, { showPrelaunchNotice: false })}

    <section class="ck-card" aria-labelledby="ck-checks-heading">
      <h2 id="ck-checks-heading">${escHtml(checks.heading)}</h2>
      <div class="ck-checks" style="margin-top:14px;">
        ${checks.items.map(item => `
          <article class="ck-check-item">
            <h3>${escHtml(item.title)}</h3>
            <p>${escHtml(item.desc)}</p>
          </article>
        `).join('')}
      </div>
    </section>

    <section class="ck-card" aria-labelledby="ck-sk-heading">
      <h2 id="ck-sk-heading">${escHtml(sk.heading)}</h2>
      <p class="ck-lead">${escHtml(sk.body)}</p>
      <a href="/surat-kuasa" class="btn btn-secondary" style="min-height:44px; display:inline-flex; align-items:center; gap:8px;">${escHtml(sk.cta)}</a>
    </section>
    <script src="/js/cara-kerja-tabs.js" defer></script>
  `;

  const html = renderTrustLayout({
    lang,
    title: copy.title,
    description: copy.description,
    canonicalPath: '/how-it-works',
    h1: copy.h1,
    subtitle: copy.subtitle,
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: copy.breadcrumb, url: '/how-it-works' }
    ],
    faqPairs: copy.faqs,
    contentHtml,
    closingBlock: copy.closingBlock
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 2. /buyer-protection, /panduan-pembeli & /how-to-buy
// -------------------------------------------------------------
router.get(['/buyer-protection', '/panduan-pembeli', '/how-to-buy'], (req, res) => {
  const lang = resolveRequestLang(req);
  const bp = (key) => t(`buyerProtectionPage.${key}`, lang);
  const bpEsc = (key) => escHtml(bp(key));

  const contentHtml = `
    <div style="display:flex; flex-direction:column; gap:24px;">

      <!-- 1. Legal Entity & Brand Profile -->
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:12px;">
          <span style="background:var(--palette-primary-blue, #15365B); color:#F3EBDD; border:1px solid rgba(203,213,225,0.28); font-weight:800; font-size:11px; padding:4px 10px; border-radius:6px; letter-spacing:0.5px; text-transform:uppercase;" data-i18n="buyerProtectionPage.entityBadge">${bpEsc('entityBadge')}</span>
          <span style="color:#CBD5E1; font-size:13px;" data-i18n="buyerProtectionPage.operatedBy">${bpEsc('operatedBy')}</span>
        </div>
        <h2 style="color:#FFFFFF; font-size:22px; font-weight:800; margin:0 0 10px;" data-i18n="buyerProtectionPage.entityHeading">${bpEsc('entityHeading')}</h2>
        <p style="color:#CBD5E1; font-size:14px; line-height:1.7; margin:0 0 16px;" data-i18n="buyerProtectionPage.entityDescHtml" data-i18n-html="1">
          ${bp('entityDescHtml')}
        </p>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:16px; background:var(--palette-midnight-navy, #172333); border:1px solid rgba(203,213,225,0.22); border-radius:10px; padding:18px;">
          <div>
            <div style="font-size:12px; color:#CBD5E1; font-weight:700; text-transform:uppercase; margin-bottom:4px;" data-i18n="buyerProtectionPage.addressLabel">${bpEsc('addressLabel')}</div>
            <div style="color:#FFFFFF; font-size:13px; font-weight:600;">${escHtml(businessProfile.legalName)}</div>
            <div style="color:#CBD5E1; font-size:13px; line-height:1.5;">Jl. Pasirluyu No. 79<br>Bandung 40254, Indonesia</div>
          </div>
          <div>
            <div style="font-size:12px; color:#CBD5E1; font-weight:700; text-transform:uppercase; margin-bottom:4px;" data-i18n="buyerProtectionPage.supportLabel">${bpEsc('supportLabel')}</div>
            <div style="color:#CBD5E1; font-size:13px; line-height:1.6;">
              <span data-i18n="buyerProtectionPage.emailLabel">${bpEsc('emailLabel')}</span> <a href="mailto:support@tikum.app" style="color:#E36F45; text-decoration:none; font-weight:600;">support@tikum.app</a><br>
              <a href="#pic-coverage-heading">WhatsApp Support</a><br>
              <span data-i18n="buyerProtectionPage.hoursLabel">${bpEsc('hoursLabel')}</span> <span data-i18n="buyerProtectionPage.hoursValue">${bpEsc('hoursValue')}</span>
            </div>
          </div>
        </div>
      </div>

      ${renderPicCoverage(lang)}
      <!-- 2. Products & Services -->
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#FFFFFF; font-size:20px; font-weight:800; margin:0 0 16px;"><i class="fa-solid fa-list-check" style="color:#E36F45;"></i> <span data-i18n="buyerProtectionPage.servicesHeading">${bpEsc('servicesHeading')}</span></h2>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:16px;">
          <div style="background:var(--palette-midnight-navy, #172333); border:1px solid rgba(203,213,225,0.22); border-radius:10px; padding:18px;">
            <h3 style="color:#F3EBDD; font-size:16px; font-weight:700; margin:0 0 8px;"><i class="fa-solid fa-ticket" style="color:#E36F45;"></i> <span data-i18n="buyerProtectionPage.service1Title">${bpEsc('service1Title')}</span></h3>
            <p style="color:#CBD5E1; font-size:13px; line-height:1.6; margin:0;" data-i18n="buyerProtectionPage.service1Desc">${bpEsc('service1Desc')}</p>
          </div>
          <div style="background:var(--palette-midnight-navy, #172333); border:1px solid rgba(203,213,225,0.22); border-radius:10px; padding:18px;">
            <h3 style="color:#F3EBDD; font-size:16px; font-weight:700; margin:0 0 8px;"><i class="fa-solid fa-shield-check" style="color:#E36F45;"></i> <span data-i18n="buyerProtectionPage.service2Title">${bpEsc('service2Title')}</span></h3>
            <p style="color:#CBD5E1; font-size:13px; line-height:1.6; margin:0;" data-i18n="buyerProtectionPage.service2Desc">${bpEsc('service2Desc')}</p>
          </div>
          <div style="background:var(--palette-midnight-navy, #172333); border:1px solid rgba(203,213,225,0.22); border-radius:10px; padding:18px;">
            <h3 style="color:#F3EBDD; font-size:16px; font-weight:700; margin:0 0 8px;"><i class="fa-solid fa-user-shield" style="color:#E36F45;"></i> <span data-i18n="buyerProtectionPage.service3Title">${bpEsc('service3Title')}</span></h3>
            <p style="color:#CBD5E1; font-size:13px; line-height:1.6; margin:0;" data-i18n="buyerProtectionPage.service3Desc">${bpEsc('service3Desc')}</p>
          </div>
        </div>
      </div>

      <!-- 3. How It Works -->
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#FFFFFF; font-size:20px; font-weight:800; margin:0 0 16px;"><i class="fa-solid fa-circle-nodes" style="color:#E36F45;"></i> <span data-i18n="buyerProtectionPage.howHeading">${bpEsc('howHeading')}</span></h2>
        <div style="display:flex; flex-direction:column; gap:14px;">
          <div style="display:flex; gap:14px; align-items:flex-start;">
            <div style="background:#15365B; border:1px solid rgba(227,111,69,0.55); color:#FFFFFF; font-weight:800; width:28px; height:28px; border-radius:50%; display:flex; align-items:center; justify-content:center; flex-shrink:0; font-size:13px;">1</div>
            <div>
              <strong style="color:#FFFFFF; font-size:14px;" data-i18n="buyerProtectionPage.step1Title">${bpEsc('step1Title')}</strong>
              <div style="color:#CBD5E1; font-size:13px; line-height:1.5;" data-i18n="buyerProtectionPage.step1DescHtml" data-i18n-html="1">${bp('step1DescHtml')}</div>
            </div>
          </div>
          <div style="display:flex; gap:14px; align-items:flex-start;">
            <div style="background:#15365B; border:1px solid rgba(227,111,69,0.55); color:#FFFFFF; font-weight:800; width:28px; height:28px; border-radius:50%; display:flex; align-items:center; justify-content:center; flex-shrink:0; font-size:13px;">2</div>
            <div>
              <strong style="color:#FFFFFF; font-size:14px;" data-i18n="buyerProtectionPage.step2Title">${bpEsc('step2Title')}</strong>
              <div style="color:#CBD5E1; font-size:13px; line-height:1.5;" data-i18n="buyerProtectionPage.step2Desc">${bpEsc('step2Desc')}</div>
            </div>
          </div>
          <div style="display:flex; gap:14px; align-items:flex-start;">
            <div style="background:#15365B; border:1px solid rgba(227,111,69,0.55); color:#FFFFFF; font-weight:800; width:28px; height:28px; border-radius:50%; display:flex; align-items:center; justify-content:center; flex-shrink:0; font-size:13px;">3</div>
            <div>
              <strong style="color:#FFFFFF; font-size:14px;" data-i18n="buyerProtectionPage.step3Title">${bpEsc('step3Title')}</strong>
              <div style="color:#CBD5E1; font-size:13px; line-height:1.5;" data-i18n="buyerProtectionPage.step3DescHtml" data-i18n-html="1">${bp('step3DescHtml')}</div>
            </div>
          </div>
          <div style="display:flex; gap:14px; align-items:flex-start;">
            <div style="background:#E36F45; color:#FFFFFF; font-weight:800; width:28px; height:28px; border-radius:50%; display:flex; align-items:center; justify-content:center; flex-shrink:0; font-size:13px;">4</div>
            <div>
              <strong style="color:#FFFFFF; font-size:14px;" data-i18n="buyerProtectionPage.step4Title">${bpEsc('step4Title')}</strong>
              <div style="color:#CBD5E1; font-size:13px; line-height:1.5;" data-i18n="buyerProtectionPage.step4Desc">${bpEsc('step4Desc')}</div>
            </div>
          </div>
        </div>
      </div>

      <!-- 4. Transparent Dual-Tier V2 Pricing Policy -->
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;" id="pricing-details">
        <h2 style="color:#FFFFFF; font-size:20px; font-weight:800; margin:0 0 8px;"><i class="fa-solid fa-tags" style="color:#E36F45;"></i> <span data-i18n="buyerProtectionPage.pricingHeading">${bpEsc('pricingHeading')}</span></h2>
        <p style="color:#CBD5E1; font-size:13px; margin:0 0 16px;" data-i18n="buyerProtectionPage.pricingLead">${bpEsc('pricingLead')}</p>
        <div style="overflow-x:auto;">
          <table style="width:100%; border-collapse:collapse; font-size:13px; color:#CBD5E1; text-align:left;">
            <thead>
              <tr style="border-bottom:1px solid rgba(203,213,225,0.25); color:#F3EBDD;">
                <th style="padding:10px 12px;" data-i18n="buyerProtectionPage.colComponent">${bpEsc('colComponent')}</th>
                <th style="padding:10px 12px;" data-i18n="buyerProtectionPage.colRate">${bpEsc('colRate')}</th>
                <th style="padding:10px 12px;" data-i18n="buyerProtectionPage.colDesc">${bpEsc('colDesc')}</th>
              </tr>
            </thead>
            <tbody>
              <tr style="border-bottom:1px solid rgba(203,213,225,0.16);">
                <td style="padding:10px 12px; font-weight:700; color:#FFFFFF;" data-i18n="buyerProtectionPage.tierBName">${bpEsc('tierBName')}</td>
                <td style="padding:10px 12px; color:#F3EBDD; font-weight:700;" data-i18n="buyerProtectionPage.tierBRate">${bpEsc('tierBRate')}</td>
                <td style="padding:10px 12px;" data-i18n="buyerProtectionPage.tierBDesc">${bpEsc('tierBDesc')}</td>
              </tr>
              <tr style="border-bottom:1px solid rgba(203,213,225,0.16);">
                <td style="padding:10px 12px; font-weight:700; color:#FFFFFF;" data-i18n="buyerProtectionPage.tierAName">${bpEsc('tierAName')}</td>
                <td style="padding:10px 12px; color:#E36F45; font-weight:700;" data-i18n="buyerProtectionPage.tierARate">${bpEsc('tierARate')}</td>
                <td style="padding:10px 12px;" data-i18n="buyerProtectionPage.tierADesc">${bpEsc('tierADesc')}</td>
              </tr>
              <tr style="border-bottom:1px solid rgba(203,213,225,0.16);">
                <td style="padding:10px 12px; font-weight:700; color:#FFFFFF;" data-i18n="buyerProtectionPage.listingFeeName">${bpEsc('listingFeeName')}</td>
                <td style="padding:10px 12px; color:#F3EBDD; font-weight:700;" data-i18n="buyerProtectionPage.listingFeeRate">${bpEsc('listingFeeRate')}</td>
                <td style="padding:10px 12px;" data-i18n="buyerProtectionPage.listingFeeDesc">${bpEsc('listingFeeDesc')}</td>
              </tr>
              <tr style="border-bottom:1px solid rgba(203,213,225,0.16);">
                <td style="padding:10px 12px; font-weight:700; color:#FFFFFF;" data-i18n="buyerProtectionPage.minPriceName">${bpEsc('minPriceName')}</td>
                <td style="padding:10px 12px;" data-i18n="buyerProtectionPage.minPriceRate">${bpEsc('minPriceRate')}</td>
                <td style="padding:10px 12px;" data-i18n="buyerProtectionPage.minPriceDesc">${bpEsc('minPriceDesc')}</td>
              </tr>
              <tr>
                <td style="padding:10px 12px; font-weight:700; color:#FFFFFF;" data-i18n="buyerProtectionPage.markupCapName">${bpEsc('markupCapName')}</td>
                <td style="padding:10px 12px; color:#E36F45; font-weight:700;" data-i18n="buyerProtectionPage.markupCapRate">${bpEsc('markupCapRate')}</td>
                <td style="padding:10px 12px;" data-i18n="buyerProtectionPage.markupCapDesc">${bpEsc('markupCapDesc')}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 5. Checkout & DOKU Sandbox Integration -->
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(227,111,69,0.45); border-radius:14px; padding:28px;">
        <div style="display:flex; align-items:center; gap:10px; margin-bottom:10px;">
          <span style="background:var(--palette-primary-blue, #15365B); color:#F3EBDD; border:1px solid rgba(203,213,225,0.28); font-weight:800; font-size:11px; padding:4px 10px; border-radius:6px; text-transform:uppercase;" data-i18n="buyerProtectionPage.dokuBadge">${bpEsc('dokuBadge')}</span>
        </div>
        <h2 style="color:#FFFFFF; font-size:20px; font-weight:800; margin:0 0 10px;"><i class="fa-solid fa-cash-register" style="color:#E36F45;"></i> <span data-i18n="buyerProtectionPage.dokuHeading">${bpEsc('dokuHeading')}</span></h2>
        <p style="color:#CBD5E1; font-size:14px; line-height:1.7; margin:0 0 16px;" data-i18n="buyerProtectionPage.dokuDescHtml" data-i18n-html="1">
          ${bp('dokuDescHtml')}
        </p>
        <div style="background:var(--palette-midnight-navy, #172333); border:1px solid rgba(203,213,225,0.22); border-radius:10px; padding:16px; font-size:13px; color:#CBD5E1; line-height:1.6;">
          <strong style="color:#F3EBDD;"><i class="fa-solid fa-triangle-exclamation" style="color:#E36F45;"></i> <span data-i18n="buyerProtectionPage.reviewerNoticeTitle">${bpEsc('reviewerNoticeTitle')}</span></strong><br>
          <span data-i18n="buyerProtectionPage.reviewerNoticeDescHtml" data-i18n-html="1">${bp('reviewerNoticeDescHtml')}</span>
        </div>
      </div>

      <!-- 6. Refund & Dispute Policies -->
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#FFFFFF; font-size:20px; font-weight:800; margin:0 0 12px;"><i class="fa-solid fa-rotate-left" style="color:#E36F45;"></i> <span data-i18n="buyerProtectionPage.refundHeading">${bpEsc('refundHeading')}</span></h2>
        <p style="color:#CBD5E1; font-size:13px; line-height:1.6; margin:0 0 16px;" data-i18n="buyerProtectionPage.refundLeadHtml" data-i18n-html="1">
          ${bp('refundLeadHtml')}
        </p>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:16px;">
          <div style="background:var(--palette-midnight-navy, #172333); border-left:4px solid #10b981; border-radius:8px; padding:16px;">
            <strong style="color:#10b981; font-size:14px; display:block; margin-bottom:6px;" data-i18n="buyerProtectionPage.eligibleTitle">${bpEsc('eligibleTitle')}</strong>
            <ul style="color:#CBD5E1; font-size:12.5px; line-height:1.6; margin:0; padding-left:18px;">
              <li data-i18n="buyerProtectionPage.eligible1">${bpEsc('eligible1')}</li>
              <li data-i18n="buyerProtectionPage.eligible2">${bpEsc('eligible2')}</li>
              <li data-i18n="buyerProtectionPage.eligible3">${bpEsc('eligible3')}</li>
              <li data-i18n="buyerProtectionPage.eligible4">${bpEsc('eligible4')}</li>
            </ul>
          </div>
          <div style="background:var(--palette-midnight-navy, #172333); border-left:4px solid #ef4444; border-radius:8px; padding:16px;">
            <strong style="color:#ef4444; font-size:14px; display:block; margin-bottom:6px;" data-i18n="buyerProtectionPage.nonEligibleTitle">${bpEsc('nonEligibleTitle')}</strong>
            <ul style="color:#CBD5E1; font-size:12.5px; line-height:1.6; margin:0; padding-left:18px;">
              <li data-i18n="buyerProtectionPage.nonEligible1">${bpEsc('nonEligible1')}</li>
              <li data-i18n="buyerProtectionPage.nonEligible2">${bpEsc('nonEligible2')}</li>
              <li data-i18n="buyerProtectionPage.nonEligible3">${bpEsc('nonEligible3')}</li>
            </ul>
          </div>
        </div>
      </div>

      <!-- 7. Quick Links Navigation -->
      <div style="background:var(--palette-midnight-navy, #172333); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:24px; text-align:center;">
        <h3 style="color:#FFFFFF; font-size:18px; font-weight:800; margin:0 0 12px;" data-i18n="buyerProtectionPage.quickNavHeading">${bpEsc('quickNavHeading')}</h3>
        <div style="display:flex; justify-content:center; gap:12px; flex-wrap:wrap;">
          <a href="/" class="btn btn-secondary btn-sm"><i class="fa-solid fa-house"></i> <span data-i18n="buyerProtectionPage.quickHome">${bpEsc('quickHome')}</span></a>
          <a href="/events" class="btn btn-secondary btn-sm"><i class="fa-solid fa-calendar-days"></i> <span data-i18n="buyerProtectionPage.quickEvents">${bpEsc('quickEvents')}</span></a>
          <a href="/pay" class="btn btn-secondary btn-sm"><i class="fa-solid fa-cash-register"></i> <span data-i18n="buyerProtectionPage.quickCheckout">${bpEsc('quickCheckout')}</span></a>
          <a href="/terms" class="btn btn-secondary btn-sm"><i class="fa-solid fa-file-contract"></i> <span data-i18n="buyerProtectionPage.quickTerms">${bpEsc('quickTerms')}</span></a>
          <a href="/refund-policy" class="btn btn-secondary btn-sm"><i class="fa-solid fa-rotate-left"></i> <span data-i18n="buyerProtectionPage.quickRefund">${bpEsc('quickRefund')}</span></a>
          <a href="/contact" class="btn btn-secondary btn-sm"><i class="fa-solid fa-address-book"></i> <span data-i18n="buyerProtectionPage.quickContact">${bpEsc('quickContact')}</span></a>
        </div>
      </div>

    </div>
  `;

  const faqPairs = [
    { q: bpEsc('faq1Q'), a: bpEsc('faq1A'), qKey: 'buyerProtectionPage.faq1Q', aKey: 'buyerProtectionPage.faq1A' },
    { q: bpEsc('faq2Q'), a: bpEsc('faq2A'), qKey: 'buyerProtectionPage.faq2Q', aKey: 'buyerProtectionPage.faq2A' },
    { q: bpEsc('faq3Q'), a: bpEsc('faq3A'), qKey: 'buyerProtectionPage.faq3Q', aKey: 'buyerProtectionPage.faq3A' },
    { q: bpEsc('faq4Q'), a: bpEsc('faq4A'), qKey: 'buyerProtectionPage.faq4Q', aKey: 'buyerProtectionPage.faq4A' }
  ];

  const canonicalPath = '/buyer-protection';

  const html = renderTrustLayout({
    lang,
    title: bp('metaTitle'),
    description: bp('metaDesc'),
    canonicalPath,
    h1: bpEsc('h1'),
    h1Key: 'buyerProtectionPage.h1',
    subtitle: bpEsc('subtitle'),
    subtitleKey: 'buyerProtectionPage.subtitle',
    breadcrumbKey: 'buyerProtectionPage.breadcrumb',
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: bp('breadcrumb'), url: canonicalPath }
    ],
    faqPairs,
    contentHtml
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 3. /seller-protection, /panduan-penjual & /how-to-sell
// -------------------------------------------------------------
router.get(['/seller-protection', '/panduan-penjual', '/how-to-sell'], (req, res) => {
  const lang = resolveRequestLang(req);
  const copy = getTrustCopy('sellerProtection', lang);

  const contentHtml = `
    <div style="display:flex; flex-direction:column; gap:20px;">
      ${copy.cards.map((c, idx) => `
      <div style="background:var(--palette-surface, #24364D); border:1px solid ${idx === 0 ? 'rgba(227,111,69,0.45)' : 'rgba(203,213,225,0.22)'}; border-radius:12px; padding:24px;">
        <h3 style="color:${c.color}; font-size:18px; margin:0 0 8px;"><i class="fa-solid ${c.icon}"></i> ${c.title}</h3>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.6; margin:0;">${c.body}</p>
      </div>
      `).join('')}
    </div>
  `;

  const html = renderTrustLayout({
    lang,
    title: copy.title,
    description: copy.description,
    canonicalPath: '/seller-protection',
    h1: copy.h1,
    subtitle: copy.subtitle,
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: copy.breadcrumb, url: '/seller-protection' }
    ],
    faqPairs: copy.faqs,
    contentHtml
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 4. /ticket-verification
// -------------------------------------------------------------
router.get('/ticket-verification', (req, res) => {
  const lang = resolveRequestLang(req);
  const copy = getTrustCopy('ticketVerification', lang);

  const contentHtml = `
    <div style="display:flex; flex-direction:column; gap:20px;">
      ${copy.cards.map(c => `
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:12px; padding:24px;">
        <h3 style="color:${c.color}; font-size:18px; margin:0 0 8px;"><i class="fa-solid ${c.icon}"></i> ${c.title}</h3>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.6; margin:0;">${c.body}</p>
      </div>
      `).join('')}
    </div>
  `;

  const html = renderTrustLayout({
    lang,
    title: copy.title,
    description: copy.description,
    canonicalPath: '/ticket-verification',
    h1: copy.h1,
    subtitle: copy.subtitle,
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: copy.breadcrumb, url: '/ticket-verification' }
    ],
    faqPairs: copy.faqs,
    contentHtml
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 5. /escrow
// -------------------------------------------------------------
router.get('/escrow', (req, res) => {
  const lang = resolveRequestLang(req);
  const copy = getTrustCopy('escrow', lang);

  const contentHtml = `
    <div style="display:flex; flex-direction:column; gap:20px;">
      ${copy.cards.map(c => `
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:12px; padding:24px;">
        <h3 style="color:${c.color}; font-size:18px; margin:0 0 8px;"><i class="fa-solid ${c.icon}"></i> ${c.title}</h3>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.6; margin:0;">${c.body}</p>
      </div>
      `).join('')}
    </div>
    ${renderSinglePathDisputeMatrixHtml(lang)}
  `;

  const html = renderTrustLayout({
    lang,
    title: copy.title,
    description: copy.description,
    canonicalPath: '/escrow',
    h1: copy.h1,
    subtitle: copy.subtitle,
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: copy.breadcrumb, url: '/escrow' }
    ],
    faqPairs: copy.faqs,
    contentHtml
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 6. /disputes & /dispute-resolution
// -------------------------------------------------------------
router.get(['/disputes', '/dispute-resolution'], (req, res) => {
  const lang = resolveRequestLang(req);
  const copy = getTrustCopy('disputes', lang);

  const contentHtml = `
    <div style="display:flex; flex-direction:column; gap:20px;">
      ${copy.cards.map(c => `
      <div style="background:var(--palette-surface, #24364D); border:1px solid ${c.border || 'rgba(203,213,225,0.22)'}; border-radius:12px; padding:24px;">
        <h3 style="color:${c.color}; font-size:18px; margin:0 0 8px;"><i class="fa-solid ${c.icon}"></i> ${c.title}</h3>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.6; margin:0;">${c.body}</p>
      </div>
      `).join('')}
    </div>
  `;

  const html = renderTrustLayout({
    lang,
    title: copy.title,
    description: copy.description,
    canonicalPath: '/disputes',
    h1: copy.h1,
    subtitle: copy.subtitle,
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: copy.breadcrumb, url: '/disputes' }
    ],
    faqPairs: copy.faqs,
    contentHtml
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 7. /about — Official Business Identity & Operational Disclosures
// -------------------------------------------------------------
router.get('/about', (req, res) => {
  const lang = resolveRequestLang(req);
  const copy = getTrustCopy('about', lang);

  const contentHtml = `
    <div style="display:flex; flex-direction:column; gap:24px;">
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(227,111,69,0.45); border-radius:14px; padding:28px;">
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:12px;">
          <span style="background:rgba(16,185,129,0.15); color:#10b981; font-weight:800; font-size:11px; padding:4px 10px; border-radius:6px; letter-spacing:0.5px; text-transform:uppercase;">${copy.entityBadge}</span>
          <span style="color:#CBD5E1; font-size:13px;">${copy.operatedBy}</span>
        </div>
        <h2 style="color:#f8fafc; font-size:22px; font-weight:800; margin:0 0 10px;">${copy.heading}</h2>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.7; margin:0 0 16px;">${copy.body}</p>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:16px; background:var(--palette-midnight-navy, #172333); border:1px solid rgba(203,213,225,0.22); border-radius:10px; padding:18px;">
          <div>
            <div style="font-size:12px; color:#CBD5E1; font-weight:700; text-transform:uppercase; margin-bottom:4px;">${copy.addressLabel}</div>
            <div style="color:#f8fafc; font-size:13px; font-weight:600;">${escHtml(businessProfile.legalName)}</div>
            <div style="color:#cbd5e1; font-size:13px; line-height:1.5;">Jl. Pasirluyu No. 79<br>Bandung 40254, Indonesia</div>
          </div>
          <div>
            <div style="font-size:12px; color:#CBD5E1; font-weight:700; text-transform:uppercase; margin-bottom:4px;">${copy.contactLabel}</div>
            <div style="color:#cbd5e1; font-size:13px; line-height:1.6;">
              Email: <a href="mailto:support@tikum.app" style="color:#38bdf8; text-decoration:none; font-weight:600;">support@tikum.app</a><br>
              WhatsApp: <a href="${businessProfile.whatsappUrl}" target="_blank" rel="noopener noreferrer" style="color:#34d399; text-decoration:none; font-weight:600;">${businessProfile.whatsappDisplayNumber}</a><br>
              ${copy.hours}
            </div>
          </div>
        </div>
      </div>

      <div style="background:var(--palette-surface, #24364D); border:1px solid #f59e0b; border-radius:14px; padding:28px;">
        <h3 style="color:#f59e0b; font-size:18px; font-weight:700; margin:0 0 10px;"><i class="fa-solid fa-triangle-exclamation"></i> ${copy.disclaimerTitle}</h3>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.7; margin:0;">${copy.disclaimerBody}</p>
      </div>

      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:18px;">
        ${copy.pillars.map(p => `
        <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:12px; padding:22px;">
          <h3 style="color:${p.color}; font-size:16px; margin:0 0 8px;"><i class="fa-solid ${p.icon}"></i> ${p.title}</h3>
          <p style="color:#cbd5e1; font-size:13px; line-height:1.6; margin:0;">${p.body}</p>
        </div>
        `).join('')}
      </div>
    </div>
  `;

  const html = renderTrustLayout({
    lang,
    title: copy.title,
    description: copy.description,
    canonicalPath: '/about',
    h1: copy.h1,
    subtitle: copy.subtitle,
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: copy.breadcrumb, url: '/about' }
    ],
    faqPairs: copy.faqs,
    contentHtml
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 8. /fees — Platform Fees & Transparent Pricing Structure
// -------------------------------------------------------------
router.get('/fees', (req, res) => {
  const lang = resolveRequestLang(req);
  const copy = getTrustCopy('fees', lang);

  const contentHtml = `
    <div style="display:flex; flex-direction:column; gap:24px;">
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#FFFFFF; font-size:20px; font-weight:800; margin:0 0 16px;"><i class="fa-solid fa-receipt" style="color:#E36F45;"></i> ${copy.heading}</h2>
        <p style="color:#CBD5E1; font-size:14px; line-height:1.6; margin:0 0 20px;">${copy.lead}</p>
        <div style="overflow-x:auto;">
          <table style="width:100%; border-collapse:collapse; font-size:13.5px; text-align:left;">
            <thead>
              <tr style="border-bottom:2px solid rgba(203,213,225,0.25); color:#F3EBDD;">
                <th style="padding:12px;">${copy.cols[0]}</th>
                <th style="padding:12px;">${copy.cols[1]}</th>
                <th style="padding:12px;">${copy.cols[2]}</th>
              </tr>
            </thead>
            <tbody>
              ${copy.rows.map((r, i) => `
              <tr style="border-bottom:1px solid rgba(203,213,225,0.16);">
                <td style="padding:12px; color:#FFFFFF; font-weight:700;">${r[0]}</td>
                <td style="padding:12px; color:${(i === 2 || i === 3) ? '#E36F45' : '#F3EBDD'}; font-weight:700;">${r[1]}</td>
                <td style="padding:12px; color:#CBD5E1;">${r[2]}</td>
              </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        <div style="margin-top:20px; background:var(--palette-midnight-navy, #172333); border:1px solid rgba(227,111,69,0.45); border-radius:10px; padding:18px;">
          <h3 style="color:#E36F45; font-size:15px; margin:0 0 6px;"><i class="fa-solid fa-money-bill-transfer"></i> ${copy.flowHeading}</h3>
          <p style="color:#CBD5E1; font-size:13px; line-height:1.6; margin:0;">${copy.flowBodyHtml}</p>
        </div>
      </div>
    </div>
  `;

  const html = renderTrustLayout({
    lang,
    title: copy.title,
    description: copy.description,
    canonicalPath: '/fees',
    h1: copy.h1,
    subtitle: copy.subtitle,
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: copy.breadcrumb, url: '/fees' }
    ],
    faqPairs: copy.faqs,
    contentHtml
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 9. /seller-terms — Seller Obligations & Listing Requirements
// -------------------------------------------------------------
router.get('/seller-terms', (req, res) => {
  const lang = resolveRequestLang(req);
  const copy = getTrustCopy('sellerTerms', lang);

  const contentHtml = `
    <div style="display:flex; flex-direction:column; gap:24px;">
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#f8fafc; font-size:20px; font-weight:800; margin:0 0 16px;"><i class="fa-solid fa-handshake" style="color:#10b981;"></i> ${copy.heading}</h2>
        <div style="display:flex; flex-direction:column; gap:16px;">
          ${copy.items.map(it => `
          <div style="background:var(--palette-midnight-navy, #172333); border:1px solid ${it.border || 'rgba(203,213,225,0.22)'}; border-radius:10px; padding:20px;">
            <h3 style="color:${it.color}; font-size:16px; margin:0 0 8px;">${it.title}</h3>
            <p style="color:#cbd5e1; font-size:13.5px; line-height:1.6; margin:0;">${it.body}</p>
          </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  const html = renderTrustLayout({
    lang,
    title: copy.title,
    description: copy.description,
    canonicalPath: '/seller-terms',
    h1: copy.h1,
    subtitle: copy.subtitle,
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: copy.breadcrumb, url: '/seller-terms' }
    ],
    faqPairs: copy.faqs,
    contentHtml
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 10. /resale-policy — Secondary Ticket Resale & Organizer Policy
// -------------------------------------------------------------
router.get('/resale-policy', (req, res) => {
  const lang = resolveRequestLang(req);
  const copy = getTrustCopy('resalePolicy', lang);

  const contentHtml = `
    <div style="display:flex; flex-direction:column; gap:24px;">
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#f8fafc; font-size:20px; font-weight:800; margin:0 0 12px;"><i class="fa-solid fa-circle-nodes" style="color:#38bdf8;"></i> ${copy.roleTitle}</h2>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.7; margin:0 0 14px;">${copy.roleBody}</p>
      </div>
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#f8fafc; font-size:20px; font-weight:800; margin:0 0 12px;"><i class="fa-solid fa-scale-balanced" style="color:#10b981;"></i> ${copy.capTitle}</h2>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.7; margin:0 0 14px;">${copy.capLead}</p>
        <ul style="color:#cbd5e1; font-size:13.5px; line-height:1.8; margin:0; padding-left:20px;">
          ${copy.capBullets.map(b => `<li>${b}</li>`).join('')}
        </ul>
      </div>
      <div style="background:var(--palette-surface, #24364D); border:1px solid #f59e0b; border-radius:14px; padding:28px;">
        <h2 style="color:#f59e0b; font-size:20px; font-weight:800; margin:0 0 12px;"><i class="fa-solid fa-triangle-exclamation"></i> ${copy.restrictTitle}</h2>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.7; margin:0 0 14px;">${copy.restrictBody}</p>
        <div style="background:var(--palette-midnight-navy, #172333); border:1px solid rgba(203,213,225,0.22); border-radius:10px; padding:18px; font-size:13px; color:#cbd5e1; line-height:1.6;">
          <strong>${copy.restrictNoticeTitle}</strong><br>${copy.restrictNoticeBody}
        </div>
      </div>
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#f8fafc; font-size:20px; font-weight:800; margin:0 0 12px;"><i class="fa-solid fa-truck-ramp-box" style="color:#38bdf8;"></i> ${copy.methodsTitle}</h2>
        <ul style="color:#cbd5e1; font-size:13.5px; line-height:1.8; margin:0; padding-left:20px;">
          ${copy.methods.map(m => `<li>${m}</li>`).join('')}
        </ul>
      </div>
      <div style="background:var(--palette-surface, #24364D); border:1px solid #ef4444; border-radius:14px; padding:28px;">
        <h2 style="color:#f87171; font-size:20px; font-weight:800; margin:0 0 12px;"><i class="fa-solid fa-ban"></i> ${copy.prohibitedTitle}</h2>
        <ul style="color:#cbd5e1; font-size:13.5px; line-height:1.8; margin:0; padding-left:20px;">
          ${copy.prohibited.map(p => `<li>${p}</li>`).join('')}
        </ul>
      </div>
    </div>
  `;

  const html = renderTrustLayout({
    lang,
    title: copy.title,
    description: copy.description,
    canonicalPath: '/resale-policy',
    h1: copy.h1,
    subtitle: copy.subtitle,
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: copy.breadcrumb, url: '/resale-policy' }
    ],
    faqPairs: copy.faqs,
    contentHtml
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 11. /payment-flow — Funds Flow & Double-Entry Ledger Truth
// -------------------------------------------------------------
router.get('/payment-flow', (req, res) => {
  const lang = resolveRequestLang(req);
  const copy = getTrustCopy('paymentFlow', lang);

  const contentHtml = `
    <div style="display:flex; flex-direction:column; gap:24px;">
      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(227,111,69,0.45); border-radius:14px; padding:28px;">
        <div style="display:flex; align-items:center; gap:10px; margin-bottom:12px;">
          <span style="background:rgba(16,185,129,0.15); color:#10b981; font-weight:800; font-size:11px; padding:4px 10px; border-radius:6px; text-transform:uppercase;">${copy.badge}</span>
        </div>
        <h2 style="color:#f8fafc; font-size:20px; font-weight:800; margin:0 0 12px;"><i class="fa-solid fa-vault" style="color:#10b981;"></i> ${copy.archTitle}</h2>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.7; margin:0 0 16px;">${copy.archBody}</p>
        <div style="background:var(--palette-midnight-navy, #172333); border:1px solid rgba(203,213,225,0.22); border-radius:10px; padding:18px; font-size:13.5px; color:#f8fafc; line-height:1.6;">
          <strong style="color:#f59e0b;"><i class="fa-solid fa-circle-exclamation"></i> ${copy.nonBankTitle}</strong><br>${copy.nonBankBody}
        </div>
      </div>

      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#f8fafc; font-size:20px; font-weight:800; margin:0 0 16px;"><i class="fa-solid fa-book-journal-whills" style="color:#38bdf8;"></i> ${copy.ledgerTitle}</h2>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.6; margin:0 0 16px;">${copy.ledgerLead}</p>
        <div style="overflow-x:auto;">
          <table style="width:100%; border-collapse:collapse; font-size:13px; text-align:left;">
            <thead>
              <tr style="border-bottom:2px solid #334155; color:#94a3b8;">
                <th style="padding:10px;">${copy.ledgerCols[0]}</th>
                <th style="padding:10px;">${copy.ledgerCols[1]}</th>
                <th style="padding:10px;">${copy.ledgerCols[2]}</th>
              </tr>
            </thead>
            <tbody>
              ${copy.ledgerRows.map(r => `
              <tr style="border-bottom:1px solid rgba(203,213,225,0.16);">
                <td style="padding:10px; color:${r[1]}; font-family:monospace; font-weight:700;">${r[0]}</td>
                <td style="padding:10px; color:#cbd5e1;">${r[2]}</td>
                <td style="padding:10px; color:#cbd5e1;">${r[3]}</td>
              </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#f8fafc; font-size:20px; font-weight:800; margin:0 0 12px;"><i class="fa-solid fa-clock-rotate-left" style="color:#38bdf8;"></i> ${copy.releaseTitle}</h2>
        <ul style="color:#cbd5e1; font-size:13.5px; line-height:1.8; margin:0; padding-left:20px;">
          ${copy.releaseItems.map(i => `<li>${i}</li>`).join('')}
        </ul>
      </div>

      <div style="background:var(--palette-surface, #24364D); border:1px solid rgba(203,213,225,0.22); border-radius:14px; padding:28px;">
        <h2 style="color:#f8fafc; font-size:20px; font-weight:800; margin:0 0 12px;"><i class="fa-solid fa-rotate-left" style="color:#f43f5e;"></i> ${copy.refundTitle}</h2>
        <p style="color:#cbd5e1; font-size:14px; line-height:1.7; margin:0 0 14px;">${copy.refundLead}</p>
        <ul style="color:#cbd5e1; font-size:13.5px; line-height:1.8; margin:0; padding-left:20px;">
          ${copy.refundItems.map(i => `<li>${i}</li>`).join('')}
        </ul>
      </div>

      <div style="background:var(--palette-surface, #24364D); border:1px solid #334155; border-radius:14px; padding:24px;">
        <h3 style="color:#facc15; font-size:16px; margin:0 0 8px;"><i class="fa-solid fa-gavel"></i> ${copy.regTitle}</h3>
        <p style="color:#cbd5e1; font-size:13px; line-height:1.6; margin:0;">${copy.regBody}</p>
      </div>
    </div>
  `;

  const html = renderTrustLayout({
    lang,
    title: copy.title,
    description: copy.description,
    canonicalPath: '/payment-flow',
    h1: copy.h1,
    subtitle: copy.subtitle,
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: copy.breadcrumb, url: '/payment-flow' }
    ],
    faqPairs: copy.faqs,
    contentHtml
  });

  res.type('html').send(html);
});

// -------------------------------------------------------------
// 12. /surat-kuasa — Client-Side Zero-Storage Surat Kuasa Generator
// -------------------------------------------------------------
router.get('/surat-kuasa', (req, res) => {
  const lang = resolveRequestLang(req);
  const isEn = lang === 'en';
  const title = isEn
    ? 'Surat Kuasa Generator (Client-Side, Zero Storage) — Ticket Wristband Exchange | Tikum'
    : 'Generator Surat Kuasa Penukaran Tiket & Wristband (Gratis, 100% Client-Side) | Tikum';
  const description = isEn
    ? 'Free client-side administrative tool for events that officially allow wristband collection by authorization letter. Zero bytes stored on server.'
    : 'Alat bantu administrasi gratis khusus untuk event yang secara resmi mengizinkan penukaran dengan surat kuasa. 0 byte disimpan di server — lindungi data pribadi sesuai UU PDP.';

  const contentHtml = `
    <style>
      .sk-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; }
      .sk-field { display: flex; flex-direction: column; gap: 6px; }
      .sk-field label { font-size: 13px; font-weight: 700; color: var(--text-primary, #FFFFFF); }
      .sk-field input {
        width: 100%;
        box-sizing: border-box;
        font-size: 16px;
        min-height: 44px;
        padding: 10px 12px;
        border-radius: 8px;
        border: 1px solid var(--border-subtle, rgba(203,213,225,0.28));
        background: var(--surface-elevated, var(--palette-midnight-navy, #172333));
        color: var(--text-primary, #FFFFFF);
      }
      .sk-sheet {
        background: #FFFFFF;
        color: #111827;
        border-radius: 12px;
        padding: 28px;
        border: 1px solid rgba(15, 23, 42, 0.16);
        font-family: Georgia, "Times New Roman", serif;
        line-height: 1.65;
        font-size: 14px;
        overflow-wrap: anywhere;
      }
      .sk-sheet h2 { text-align: center; font-size: 18px; letter-spacing: 0.6px; margin: 0 0 4px; color: #111827; text-transform: uppercase; }
      .sk-sheet .sk-sub { text-align: center; font-size: 13px; color: #374151; margin: 0 0 18px; }
      .sk-sheet table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; }
      .sk-sheet td { padding: 3px 4px; vertical-align: top; color: #111827; }
      .sk-sheet td:first-child { width: 150px; font-weight: 700; }
      .sk-sign-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 24px; text-align: center; }
      .sk-meterai-box {
        display: inline-block;
        border: 1px dashed #6b7280;
        padding: 10px 14px;
        margin: 12px 0;
        font-size: 11px;
        color: #4b5563;
        font-family: sans-serif;
      }
      @media print {
        header, footer, nav, #tikum-left-sidebar, .sk-no-print { display: none !important; }
        body, main.container { background: #FFFFFF !important; color: #111827 !important; padding: 0 !important; margin: 0 !important; max-width: 100% !important; }
        .sk-sheet { border: none !important; box-shadow: none !important; padding: 0 !important; }
      }
    </style>

    <div style="display:flex; flex-direction:column; gap:22px;">
      <section class="sk-no-print" style="background:var(--surface-card, var(--palette-surface, #24364D)); border:1px solid rgba(201,88,60,0.55); border-radius:12px; padding:18px 20px;">
        <div style="font-size:13.5px; color:var(--text-primary, #F2F0EC); font-weight:700; margin-bottom:6px;">
          <i class="fa-solid fa-shield-halved" style="color:#C9583C;" aria-hidden="true"></i>
          ${isEn ? 'Important Legal &amp; Personal Data Protection Notice (UU PDP)' : 'Catatan Penting Administrasi &amp; Perlindungan Data Pribadi (UU PDP)'}
        </div>
        <p style="font-size:13px; color:var(--text-muted, #CBD5E1); line-height:1.55; margin:0 0 6px;">
          ${isEn
            ? 'Free administrative tool strictly for events whose promoter officially permits redemption via Surat Kuasa. Surat Kuasa is not proof of ticket ownership and does not supersede promoter Terms & Conditions.'
            : 'Alat bantu administrasi gratis khusus untuk event yang secara resmi mengizinkan penukaran dengan surat kuasa. Surat Kuasa bukan bukti kepemilikan tiket dan tidak menggantikan Syarat & Ketentuan promotor.'}
        </p>
        <p style="font-size:13px; color:var(--text-muted, #CBD5E1); line-height:1.55; margin:0;">
          ${isEn
            ? 'For personal data safety (UU PDP) and to prevent booth fraud, never share photos/scans of ID cards, barcodes, or e-vouchers on social media or with unverified parties.'
            : 'Demi keamanan data pribadi (UU PDP) dan mencegah penyalahgunaan di loket, jangan pernah menyebarkan foto/scan KTP, barcode, atau e-voucher ke media sosial maupun pihak yang belum terverifikasi.'}
        </p>
      </section>

      <section class="sk-no-print" style="background:var(--surface-card, var(--palette-surface, #24364D)); border:1px solid rgba(16,185,129,0.45); border-radius:12px; padding:18px 20px;">
        <div style="font-size:13.5px; color:var(--text-primary, #FFFFFF); font-weight:700; margin-bottom:4px;">
          <i class="fa-solid fa-lock" style="color:#10b981;" aria-hidden="true"></i>
          ${isEn ? 'Client-Side Only — Zero Bytes Stored on Server' : 'Client-Side — 0 Byte Disimpan di Server'}
        </div>
        <p style="font-size:13px; color:var(--text-muted, #CBD5E1); line-height:1.55; margin:0;">
          ${isEn
            ? 'All identity and booking details stay strictly in your browser memory to generate a printable PDF via your browser Print dialog. TIKUM never uploads, logs, or stores your NIK or Surat Kuasa files.'
            : 'Seluruh data identitas (NIK) dan kode booking diproses sepenuhnya di browser Anda untuk dicetak / Save as PDF. TIKUM tidak pernah mengunggah, mencatat, atau menyimpan file Surat Kuasa ke server atau disk.'}
        </p>
      </section>

      <section class="sk-no-print" style="background:var(--surface-card, var(--palette-surface, #24364D)); border:1px solid var(--border-subtle, rgba(203,213,225,0.22)); border-radius:14px; padding:24px;">
        <h2 style="font-size:18px; font-weight:800; color:var(--text-primary, #FFFFFF); margin:0 0 16px;">
          <i class="fa-solid fa-pen-to-square" style="color:var(--palette-terracotta, #E36F45);" aria-hidden="true"></i>
          ${isEn ? 'Fill Power of Attorney Details' : 'Isi Data Surat Kuasa'}
        </h2>
        <form id="sk-form" autocomplete="off">
          <div class="sk-grid">
            <div class="sk-field">
              <label for="sk-seller-name">${isEn ? 'Seller Full Name (Grantor)' : 'Nama Lengkap Penjual (Pemberi Kuasa)'}</label>
              <input id="sk-seller-name" name="sellerName" type="text" placeholder="Contoh: Budi Santoso" />
            </div>
            <div class="sk-field">
              <label for="sk-seller-nik">${isEn ? 'Seller NIK (16 digits)' : 'NIK Penjual (16 digit KTP)'}</label>
              <input id="sk-seller-nik" name="sellerNik" type="text" inputmode="numeric" maxlength="20" placeholder="3273xxxxxxxxxxxx" />
            </div>
            <div class="sk-field">
              <label for="sk-buyer-name">${isEn ? 'Buyer Full Name (Recipient)' : 'Nama Lengkap Pembeli (Penerima Kuasa)'}</label>
              <input id="sk-buyer-name" name="buyerName" type="text" placeholder="Contoh: Siti Rahmawati" />
            </div>
            <div class="sk-field">
              <label for="sk-buyer-nik">${isEn ? 'Buyer NIK (16 digits)' : 'NIK Pembeli (16 digit KTP)'}</label>
              <input id="sk-buyer-nik" name="buyerNik" type="text" inputmode="numeric" maxlength="20" placeholder="3171xxxxxxxxxxxx" />
            </div>
            <div class="sk-field">
              <label for="sk-event-name">${isEn ? 'Event / Concert Name' : 'Nama Event / Konser'}</label>
              <input id="sk-event-name" name="eventName" type="text" placeholder="Contoh: BTS World Tour Jakarta 2026" />
            </div>
            <div class="sk-field">
              <label for="sk-event-date">${isEn ? 'Event Date' : 'Tanggal Event'}</label>
              <input id="sk-event-date" name="eventDate" type="date" />
            </div>
            <div class="sk-field">
              <label for="sk-seat-category">${isEn ? 'Category / Seat Number' : 'Kategori / Nomor Kursi'}</label>
              <input id="sk-seat-category" name="seatCategory" type="text" placeholder="Contoh: CAT 1 Seated — Row B Seat 12" />
            </div>
            <div class="sk-field">
              <label for="sk-booking-code">${isEn ? 'Official Booking Code' : 'Kode Booking / Nomor E-Voucher'}</label>
              <input id="sk-booking-code" name="bookingCode" type="text" placeholder="Contoh: LKT-982341-ID" />
            </div>
          </div>

          <div style="margin-top:20px; display:flex; flex-wrap:wrap; gap:12px;">
            <button id="sk-print-btn" type="button" class="btn btn-primary" style="min-height:44px; min-width:44px;">
              <i class="fa-solid fa-print" aria-hidden="true"></i>
              ${isEn ? 'Print / Save as PDF' : 'Cetak / Simpan PDF'}
            </button>
            <button id="sk-reset-btn" type="button" class="btn btn-secondary" style="min-height:44px; min-width:44px;">
              <i class="fa-solid fa-rotate-left" aria-hidden="true"></i>
              ${isEn ? 'Reset Form' : 'Kosongkan Isian'}
            </button>
          </div>
        </form>
      </section>

      <section class="sk-no-print" style="background:var(--surface-card, var(--palette-surface, #24364D)); border:1px solid rgba(227,111,69,0.5); border-radius:14px; padding:22px;">
        <h2 style="font-size:17px; font-weight:800; color:var(--text-primary, #FFFFFF); margin:0 0 10px;">
          <i class="fa-solid fa-list-check" style="color:var(--palette-terracotta, #E36F45);" aria-hidden="true"></i>
          ${isEn ? 'Mandatory Wristband Exchange Checklist' : 'Checklist Wajib Penukaran Wristband di Venue'}
        </h2>
        <ul style="margin:0; padding-left:20px; font-size:13.5px; color:var(--text-muted, #CBD5E1); line-height:1.7;">
          <li><strong style="color:var(--text-primary, #FFFFFF);">Meterai Rp10.000</strong> — ditempel di kolom tanda tangan Pemberi Kuasa dan ditandatangani menyentuh sebagian meterai.</li>
          <li><strong style="color:var(--text-primary, #FFFFFF);">Identitas Asli di Loket Resmi (Tanpa Ekspos KTP ke Pembeli)</strong> — pada skema pendampingan PIC Loket Penukaran TIKUM, penjual hadir membawa KTP asli untuk ditunjukkan langsung kepada petugas loket resmi promotor. Demi kepatuhan UU PDP, <strong>jangan mengirim foto/scan KTP penjual kepada pembeli</strong>.</li>
          <li><strong style="color:var(--text-primary, #FFFFFF);">KTP Asli Pembeli</strong> (Penerima Kuasa) yang sesuai dengan NIK pada surat ini bila promotor mengizinkan penukaran melalui perwakilan.</li>
          <li><strong style="color:var(--text-primary, #FFFFFF);">E-Voucher / Bukti Pembelian Resmi Langsung dari Aplikasi Primer</strong> sesuai Kode Booking di atas (<em>screenshot</em> QR tidak berlaku; pastikan event tidak berstatus <code>NON_TRANSFERABLE_ID_LOCK</code>).</li>
        </ul>
      </section>

      <section id="sk-preview" class="sk-sheet" aria-label="Pratinjau Dokumen Surat Kuasa">
        <h2>SURAT KUASA PENUKARAN TIKET / WRISTBAND</h2>
        <p class="sk-sub">Dokumen Penyerahan Kuasa Pengambilan Tiket Fisik / Gelang Acara</p>
        <p>Saya yang bertanda tangan di bawah ini (selanjutnya disebut <strong>Pemberi Kuasa</strong>):</p>
        <table>
          <tr><td>Nama Lengkap</td><td>: <span data-sk-out="sellerName">................................................</span></td></tr>
          <tr><td>NIK (KTP)</td><td>: <span data-sk-out="sellerNik">................................................</span></td></tr>
        </table>
        <p>Dengan ini memberikan kuasa penuh kepada (selanjutnya disebut <strong>Penerima Kuasa</strong>):</p>
        <table>
          <tr><td>Nama Lengkap</td><td>: <span data-sk-out="buyerName">................................................</span></td></tr>
          <tr><td>NIK (KTP)</td><td>: <span data-sk-out="buyerNik">................................................</span></td></tr>
        </table>
        <p>Untuk mewakili saya melakukan penukaran e-voucher menjadi tiket fisik / wristband serta menggunakan tiket acara dengan rincian sebagai berikut:</p>
        <table>
          <tr><td>Nama Event</td><td>: <span data-sk-out="eventName">................................................</span></td></tr>
          <tr><td>Tanggal Event</td><td>: <span data-sk-out="eventDate">................................................</span></td></tr>
          <tr><td>Kategori / Kursi</td><td>: <span data-sk-out="seatCategory">................................................</span></td></tr>
          <tr><td>Kode Booking</td><td>: <span data-sk-out="bookingCode">................................................</span></td></tr>
        </table>
        <p>Demikian Surat Kuasa ini saya buat dengan sebenarnya tanpa paksaan dari pihak mana pun untuk dipergunakan sebagaimana mestinya sesuai ketentuan promotor acara, dan dibubuhi <strong>Meterai Rp10.000</strong>. Verifikasi identitas asli pemberi kuasa dilakukan langsung oleh petugas loket resmi promotor sesuai syarat &amp; ketentuan acara serta prinsip perlindungan data pribadi (UU PDP).</p>
        <p style="margin-top:14px;">Dibuat pada tanggal: <span data-sk-out="signedDate"></span></p>
        <div class="sk-sign-grid">
          <div>
            <div><strong>Penerima Kuasa</strong></div>
            <div style="height:68px;"></div>
            <div>(<span data-sk-out="buyerName">................................................</span>)</div>
          </div>
          <div>
            <div><strong>Pemberi Kuasa</strong></div>
            <div><span class="sk-meterai-box">Tempel Meterai<br>Rp10.000</span></div>
            <div>(<span data-sk-out="sellerName">................................................</span>)</div>
          </div>
        </div>
      </section>
    </div>
    <script src="/js/surat-kuasa.js" defer></script>
  `;

  const html = renderTrustLayout({
    lang,
    title,
    description,
    canonicalPath: '/surat-kuasa',
    h1: isEn ? 'Client-Side Surat Kuasa Generator' : 'Generator Surat Kuasa Penukaran Tiket',
    subtitle: isEn
      ? 'Free administrative tool for events that officially allow redemption by power of attorney. Not proof of ticket ownership.'
      : 'Alat bantu administrasi gratis khusus untuk event yang secara resmi mengizinkan penukaran dengan surat kuasa — 0 byte disimpan di server, selaras UU PDP.',
    breadcrumbs: [
      { name: t('nav.home', lang), url: '/' },
      { name: 'Surat Kuasa', url: '/surat-kuasa' }
    ],
    faqPairs: [],
    contentHtml
  });

  res.type('html').send(html);
});

module.exports = router;

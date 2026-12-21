const { t, normalizeLocale, getLocaleMeta, PHASE1_LOCALES } = require('../i18n');

const links = {
  home: ['/', 'nav.home', 'Beranda'], events: ['/events', 'nav.events', 'Katalog Event'],
  sell: ['/deal/create', 'nav.sellTicket', 'Jual Tiket'], archive: ['/past-events', 'footer.pastEvents', 'Arsip Event'],
  account: ['/login', 'nav.account', 'Tiket & Akun Saya'], how: ['/cara-kerja', 'footer.how', 'Cara Kerja'],
  faq: ['/faq', 'footer.faq', 'FAQ & Bantuan'], deal: ['/deal', 'nav.dealRoomLookup', 'Buka Deal'],
  blog: ['/blog', 'nav.blog', 'Blog'], terms: ['/terms', 'footer.terms', 'Syarat & Ketentuan'],
  privacy: ['/privacy', 'footer.privacyPolicy', 'Privasi'], refund: ['/refund-policy', 'footer.refundPolicy', 'Kebijakan Refund'],
  contact: ['/contact', 'footer.contactUs', 'Kontak']
};

const esc = text => String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

function link(name, locale, cls = '', signedIn = false) {
  const [href, key, fallback] = links[name];
  return `<a href="${name === 'account' && signedIn ? '/account' : href}"${cls ? ` class="${cls}"` : ''} data-i18n="${key}">${esc(t(key, locale) || fallback)}</a>`;
}

function renderLocaleSelect(id, locale, cls = 'store-lang-select') {
  const active = normalizeLocale(locale);
  const options = PHASE1_LOCALES.map(entry =>
    `<option value="${esc(entry.code)}"${entry.code === active ? ' selected' : ''} lang="${esc(entry.bcp47)}">${esc(entry.native)}</option>`
  ).join('');
  return `<select id="${esc(id)}" class="${esc(cls)}" data-tikum-lang-select aria-label="Pilih bahasa / Select language">${options}</select>`;
}

const quickLanguages = '<div class="tikum-lang-pair" role="group" aria-label="Bahasa / Language"><button type="button" data-quick-lang="id" aria-label="Bahasa Indonesia">ID</button><button type="button" data-quick-lang="en" aria-label="English">EN</button></div>';

function renderSidebarHeader(locale = 'id', signedIn = false, { language = true } = {}) {
  const active = normalizeLocale(locale);
  const meta = getLocaleMeta(active);
  const logo = '<img src="/images/tikum-horizontal-light.svg" width="112" height="32" alt="TIKUM">';
  return `<header class="store-nav"><div class="store-wrap nav-inner">
    <button type="button" id="tikum-hamburger-btn" class="store-hamburger" aria-controls="tikum-left-sidebar" aria-expanded="false" aria-label="Menu TIKUM">☰</button>
    <a href="/" class="store-logo">${logo}</a>
    <nav class="desktop-links" aria-label="Navigasi utama">${['events', 'how', 'faq'].map(name => link(name, active)).join('')}</nav>
    ${quickLanguages}
    ${language ? `<button type="button" id="btnLangToggle" class="lang-toggle-btn theme-button" data-active-lang="${esc(active)}" aria-label="Bahasa / Language (${esc(meta.native)})" title="${esc(meta.native)}">${esc(meta.native)}</button>` : ''}
    ${link('account', active, 'desktop-login', signedIn)}${link('sell', active, 'store-cta')}
  </div></header>
  <aside id="tikum-left-sidebar" class="store-drawer" role="dialog" aria-modal="true" aria-label="Menu TIKUM" aria-hidden="true" inert>
    <div class="store-drawer-backdrop"></div><div class="store-drawer-panel">
      <div class="store-drawer-head"><a href="/" class="store-drawer-logo">${logo}</a><button type="button" id="tikum-drawer-close" class="store-drawer-close" aria-label="Tutup menu">×</button></div>
      <nav class="store-drawer-nav" aria-label="Navigasi utama">${['home', 'sell', 'archive', 'account', 'how', 'faq'].map(name => link(name, active, `store-nav-item${name === 'sell' ? ' store-nav-accent' : ''}`, signedIn)).join('')}</nav>
      <div class="store-drawer-footer">${quickLanguages}
        <label class="store-lang-field" for="tikum-drawer-lang"><span class="store-lang-label" data-i18n="settings.language">Bahasa / Language</span>${renderLocaleSelect('tikum-drawer-lang', active, 'store-lang-select')}</label>
        <button type="button" class="store-theme-toggle" data-store-theme><span data-theme-icon aria-hidden="true"></span><span data-theme-label>Tema / Theme</span></button>
      </div>
    </div>
  </aside>`;
}

function renderSidebarFooter(locale = 'id') {
  const active = normalizeLocale(locale);
  return `<footer class="store-footer"><div class="store-wrap"><nav aria-label="Tautan footer">${['events', 'how', 'faq', 'deal', 'blog', 'terms', 'privacy', 'refund', 'contact'].map(name => link(name, active)).join('')}</nav>${renderLocaleSelect('footerLangSelect', active, 'store-lang-select')}</div></footer>`;
}

const styles = '<link rel="stylesheet" href="/css/storefront.css">\n<link rel="stylesheet" href="/css/sidebar-storefront.css">';
const themeScript = '<script src="/js/storefront-theme.js"></script>';
const drawerScript = '<script defer src="/js/storefront-drawer.js"></script>';

function renderSidebarTemplate(template, { locale = 'id', signedIn = false } = {}) {
  const active = normalizeLocale(locale);
  const meta = getLocaleMeta(active);
  return template.replace('<html lang="id"', `<html lang="${esc(meta.bcp47)}" data-default-locale="${esc(active)}" data-locale="${esc(active)}"`)
    .replace('<body>', `<body data-auth="${signedIn ? 1 : 0}">`)
    .replace('<!-- TIKUM_SIDEBAR_HEADER -->', () => renderSidebarHeader(active, signedIn, { language: !template.includes('id="btnLangToggle"') }))
    .replace('<!-- TIKUM_SIDEBAR_FOOTER -->', () => renderSidebarFooter(active));
}

module.exports = { quickLanguages, renderSidebarHeader, renderSidebarFooter, renderSidebarTemplate, renderLocaleSelect, styles, themeScript, drawerScript };

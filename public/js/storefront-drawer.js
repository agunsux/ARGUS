/**
 * TIKUM Storefront — Left Sidebar Drawer controller
 *
 * One implementation shared by the homepage and the event detail page
 * (both are `data-storefront` documents). The markup is server-rendered;
 * this file only wires behaviour so the two surfaces cannot drift.
 */
(() => {
  'use strict';

  if (window.__tikumDrawerBound) return;
  window.__tikumDrawerBound = true;

  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function markActiveNav(overlay) {
    const path = location.pathname || '/';
    overlay.querySelectorAll('a.store-nav-item').forEach((link) => {
      const href = (link.getAttribute('href') || '').split(/[?#]/)[0] || '/';
      const isHome = href === '/';
      const active = isHome
        ? path === '/' || path === '/events' || path.indexOf('/events/') === 0
        : path === href || path.indexOf(`${href}/`) === 0;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }

  function init() {
    const overlay = document.getElementById('tikum-left-sidebar');
    const trigger = document.getElementById('tikum-hamburger-btn');
    if (!overlay || !trigger) return;

    const panel = overlay.querySelector('.store-drawer-panel');
    const closeBtn = document.getElementById('tikum-drawer-close');
    if (!panel) return;

    let lastFocused = null;
    let previousOverflow = '';

    // Closed drawer should be invisible to assistive tech and keyboard tabbing.
    overlay.setAttribute('aria-hidden', 'true');
    overlay.inert = true;
    markActiveNav(overlay);

    function isOpen() {
      return overlay.classList.contains('is-open');
    }

    function openDrawer() {
      if (isOpen()) return;
      lastFocused = document.activeElement;
      previousOverflow = document.body.style.overflow;
      overlay.inert = false;
      overlay.setAttribute('aria-hidden', 'false');
      overlay.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      document.body.style.overflow = 'hidden';
      requestAnimationFrame(() => {
        (closeBtn || panel.querySelector(FOCUSABLE) || panel).focus({ preventScroll: true });
      });
    }

    function closeDrawer({ restoreFocus = true } = {}) {
      if (!isOpen()) return;
      overlay.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      document.body.style.overflow = previousOverflow;
      const finish = () => {
        if (isOpen()) return;
        overlay.setAttribute('aria-hidden', 'true');
        overlay.inert = true;
      };
      // Let the 220ms slide finish before removing the drawer from the a11y tree.
      window.setTimeout(finish, 240);
      if (restoreFocus) {
        const target = trigger;
        requestAnimationFrame(() => target.focus({ preventScroll: true }));
      }
    }

    trigger.addEventListener('click', () => {
      if (isOpen()) closeDrawer();
      else openDrawer();
    });

    overlay.addEventListener('click', (event) => {
      if (event.target === overlay || event.target.classList.contains('store-drawer-backdrop')) {
        closeDrawer();
      }
    });

    if (closeBtn) closeBtn.addEventListener('click', () => closeDrawer());

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isOpen()) {
        event.preventDefault();
        closeDrawer();
      }
    });

    overlay.querySelectorAll('a.store-nav-item').forEach((link) => {
      link.addEventListener('click', () => closeDrawer({ restoreFocus: false }));
    });

    // Keep keyboard focus inside the open drawer.
    overlay.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab' || !isOpen()) return;
      const nodes = Array.from(panel.querySelectorAll(FOCUSABLE)).filter((node) => node.offsetParent !== null);
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    // Swipe-left to dismiss (touch only, horizontal intent required so vertical scroll still works).
    let startX = 0;
    let startY = 0;
    let tracking = false;
    panel.addEventListener('touchstart', (event) => {
      if (event.touches.length !== 1) return;
      tracking = true;
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
    }, { passive: true });
    panel.addEventListener('touchend', (event) => {
      if (!tracking) return;
      tracking = false;
      const dx = event.changedTouches[0].clientX - startX;
      const dy = event.changedTouches[0].clientY - startY;
      if (dx < -60 && Math.abs(dx) > Math.abs(dy) * 1.4) closeDrawer();
    }, { passive: true });

    // Header logo / brand links inside the drawer should behave like nav links.
    overlay.querySelectorAll('.store-drawer-logo').forEach((link) => {
      link.addEventListener('click', () => closeDrawer({ restoreFocus: false }));
    });

    // Wire native-label language selectors inside drawer and footer so pages without header-shared.js also switch live.
    const langSelects = Array.from(document.querySelectorAll('#tikum-drawer-lang, #footerLangSelect, select[data-tikum-lang-select]'));
    const shortcuts = document.querySelectorAll('[data-quick-lang]');
    shortcuts.forEach(button => button.addEventListener('click', () => {
      if (window.TikumI18n) {
        window.TikumI18n.setLocale(button.dataset.quickLang, { syncUrl: true });
        return;
      }
      const select = overlay.querySelector('[data-tikum-lang-select]');
      if (!select) return;
      select.value = button.dataset.quickLang;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }));
    const syncSelects = (code) => {
      const raw = String(code || '').toLowerCase();
      const norm = (raw === 'fil' || raw.indexOf('fil-') === 0 || raw.indexOf('tl-') === 0) ? 'tl'
        : (raw === 'zh' || raw === 'zh-cn' || raw === 'zh-sg' || raw.indexOf('zh-hans') === 0) ? 'zh-Hans'
        : (raw === 'in' || raw.indexOf('id-') === 0) ? 'id'
        : raw.split('-')[0];
      shortcuts.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.quickLang === norm)));
      langSelects.forEach((sel) => {
        if (Array.from(sel.options).some((o) => o.value === norm)) sel.value = norm;
      });
    };
    const activeInitial = (window.TikumI18n && typeof window.TikumI18n.getLang === 'function')
      ? window.TikumI18n.getLang()
      : (document.documentElement.getAttribute('data-locale') || document.documentElement.lang || 'id');
    syncSelects(activeInitial);

    langSelects.forEach((sel) => {
      if (sel.getAttribute('data-drawer-lang-bound') === '1') return;
      sel.setAttribute('data-drawer-lang-bound', '1');
      sel.addEventListener('change', () => {
        const nextCode = sel.value;
        if (window.TikumHeaderShared && typeof window.TikumHeaderShared.applySelectedLocale === 'function') {
          window.TikumHeaderShared.applySelectedLocale(nextCode);
        } else if (window.TikumI18n && typeof window.TikumI18n.setLocale === 'function') {
          window.TikumI18n.setLocale(nextCode, { syncUrl: true });
        } else {
          try {
            localStorage.setItem('tikum_locale', nextCode);
            localStorage.setItem('tikum_lang', nextCode);
          } catch (_) {}
          document.cookie = 'tikum_locale=' + encodeURIComponent(nextCode) + ';path=/;max-age=31536000;SameSite=Lax';
          document.cookie = 'tikum_lang=' + encodeURIComponent(nextCode) + ';path=/;max-age=31536000;SameSite=Lax';
          document.documentElement.setAttribute('data-locale', nextCode);
          const bcpMap = { id: 'id-ID', en: 'en', th: 'th-TH', vi: 'vi-VN', tl: 'fil-PH', ms: 'ms-MY', 'zh-Hans': 'zh-Hans' };
          document.documentElement.lang = bcpMap[nextCode] || nextCode;
          window.dispatchEvent(new CustomEvent('tikum:locale-change', { detail: { locale: nextCode, bcp47: bcpMap[nextCode] || nextCode, lang: nextCode } }));
        }
        syncSelects(nextCode);
      });
    });

    window.addEventListener('tikum:locale-change', (event) => {
      const next = event && event.detail && (event.detail.locale || event.detail.lang);
      if (next) syncSelects(next);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();

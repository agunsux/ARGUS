/**
 * TIKUM Shared Header Runtime (Dark-Mode Locked, 6 Variants, 7 Phase-1 Languages, Keyboard-Accessible)
 * Displays native language names (never flags alone) and switches live without unnecessary full reload.
 */
(function () {
  'use strict';

  var PHASE1_LANGS = [
    { code: 'id', bcp47: 'id-ID', short: 'ID', native: 'Bahasa Indonesia' },
    { code: 'en', bcp47: 'en', short: 'EN', native: 'English' },
    { code: 'th', bcp47: 'th-TH', short: 'TH', native: 'ไทย' },
    { code: 'vi', bcp47: 'vi-VN', short: 'VI', native: 'Tiếng Việt' },
    { code: 'tl', bcp47: 'fil-PH', short: 'FIL', native: 'Filipino' },
    { code: 'ms', bcp47: 'ms-MY', short: 'MS', native: 'Bahasa Melayu' },
    { code: 'zh-Hans', bcp47: 'zh-Hans', short: '中文', native: '简体中文' }
  ];

  function getActiveLang() {
    if (window.TikumI18n && typeof window.TikumI18n.getLang === 'function') {
      return window.TikumI18n.getLang() || 'id';
    }
    return document.documentElement.getAttribute('data-locale') || document.documentElement.lang || 'id';
  }

  function getLangMeta(code) {
    var norm = String(code || 'id').trim().toLowerCase().replace(/_/g, '-');
    if (norm === 'fil' || norm.indexOf('fil-') === 0 || norm.indexOf('tl-') === 0) norm = 'tl';
    if (norm === 'in' || norm.indexOf('in-') === 0 || norm.indexOf('id-') === 0) norm = 'id';
    if (norm === 'zh' || norm === 'zh-cn' || norm === 'zh-sg' || norm.indexOf('zh-hans') === 0) norm = 'zh-Hans';
    for (var i = 0; i < PHASE1_LANGS.length; i++) {
      var entry = PHASE1_LANGS[i];
      if (entry.code.toLowerCase() === norm.toLowerCase() || norm.indexOf(entry.code.toLowerCase() + '-') === 0) {
        return entry;
      }
    }
    return PHASE1_LANGS[0];
  }

  function closeAllLangMenus(exceptMenu) {
    document.querySelectorAll('.tikum-lang-menu.is-open').forEach(function (menu) {
      if (menu !== exceptMenu) {
        menu.classList.remove('is-open');
        var trigger = menu.parentElement && menu.parentElement.querySelector('[aria-expanded]');
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
      }
    });
  }

  function renderTriggerLabel(btn, langCode) {
    var meta = getLangMeta(langCode);
    btn.setAttribute('data-active-lang', meta.code);
    btn.setAttribute('aria-label', 'Pilih bahasa / Select language (' + meta.native + ')');
    btn.setAttribute('title', meta.native);
    btn.innerHTML = '<i class="fa-solid fa-globe" aria-hidden="true"></i> <span class="tikum-lang-current">' + meta.native + '</span> <i class="fa-solid fa-chevron-down" style="font-size:10px;opacity:0.75;" aria-hidden="true"></i>';
  }

  function updateAllMenus(langCode) {
    var meta = getLangMeta(langCode);
    document.querySelectorAll('.tikum-lang-wrap').forEach(function (wrap) {
      var trigger = wrap.querySelector('[data-tikum-lang-trigger]');
      if (trigger) renderTriggerLabel(trigger, meta.code);
      wrap.querySelectorAll('.tikum-lang-option').forEach(function (opt) {
        var active = opt.getAttribute('data-lang-code') === meta.code;
        opt.classList.toggle('is-active', active);
        opt.setAttribute('aria-checked', String(active));
        var check = opt.querySelector('.tikum-lang-check');
        if (check) check.textContent = active ? '✓' : '';
      });
    });
    document.querySelectorAll('select[data-tikum-lang-select], #storeLanguage, #accountLanguageSelect').forEach(function (sel) {
      if (sel.value !== meta.code) sel.value = meta.code;
    });
  }

  function applySelectedLocale(langCode) {
    if (window.TikumI18n && typeof window.TikumI18n.setLocale === 'function') {
      window.TikumI18n.setLocale(langCode, { syncUrl: true });
    } else if (window.TikumI18n && typeof window.TikumI18n.setLang === 'function') {
      window.TikumI18n.setLang(langCode, { syncUrl: true });
    } else {
      try {
        localStorage.setItem('tikum_locale', langCode);
        localStorage.setItem('tikum_lang', langCode);
      } catch (_) {}
      document.cookie = 'tikum_locale=' + encodeURIComponent(langCode) + ';path=/;max-age=31536000;SameSite=Lax';
      document.cookie = 'tikum_lang=' + encodeURIComponent(langCode) + ';path=/;max-age=31536000;SameSite=Lax';
      var meta = getLangMeta(langCode);
      document.documentElement.lang = meta.bcp47;
      document.documentElement.setAttribute('data-locale', meta.code);
      window.dispatchEvent(new CustomEvent('tikum:locale-change', { detail: { locale: meta.code, bcp47: meta.bcp47, lang: meta.code } }));
    }
    updateAllMenus(langCode);
  }

  function enhanceLanguageSwitchers() {
    var selectors = '#langToggle, #btnLangToggle, #footerLangToggle, .lang-toggle-btn, .lang-switcher-pill, .btn-lang-toggle';
    document.querySelectorAll(selectors).forEach(function (btn) {
      if (btn.getAttribute('data-tikum-lang-enhanced') === '1') return;
      btn.setAttribute('data-tikum-lang-enhanced', '1');
      btn.setAttribute('data-tikum-lang-trigger', '1');
      btn.setAttribute('aria-haspopup', 'menu');
      btn.setAttribute('aria-expanded', 'false');

      if (btn.hasAttribute('onclick')) {
        btn.removeAttribute('onclick');
      }

      var wrap = btn.closest('.tikum-lang-wrap');
      if (!wrap) {
        wrap = document.createElement('span');
        wrap.className = 'tikum-lang-wrap';
        btn.parentNode.insertBefore(wrap, btn);
        wrap.appendChild(btn);
      }

      var menu = wrap.querySelector('.tikum-lang-menu');
      if (!menu) {
        menu = document.createElement('div');
        menu.className = 'tikum-lang-menu';
        if (btn.id === 'footerLangToggle' || btn.closest('footer')) {
          menu.classList.add('tikum-lang-menu--up');
        }
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', 'Language selector');

        var items = [];
        PHASE1_LANGS.forEach(function (lang, idx) {
          var item = document.createElement('button');
          item.type = 'button';
          item.className = 'tikum-lang-option';
          item.setAttribute('role', 'menuitemradio');
          item.setAttribute('data-lang-code', lang.code);
          item.setAttribute('lang', lang.bcp47);
          item.setAttribute('aria-checked', 'false');
          item.setAttribute('tabindex', '-1');
          item.innerHTML = '<span>' + lang.native + '</span><span style="display:inline-flex;align-items:center;gap:6px;"><span class="tikum-lang-code">' + lang.short + '</span><span class="tikum-lang-check" aria-hidden="true"></span></span>';
          item.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            applySelectedLocale(lang.code);
            closeAllLangMenus(null);
            btn.focus();
          });
          item.addEventListener('keydown', function (e) {
            var nextIdx = -1;
            if (e.key === 'ArrowDown') nextIdx = (idx + 1) % items.length;
            else if (e.key === 'ArrowUp') nextIdx = (idx - 1 + items.length) % items.length;
            else if (e.key === 'Home') nextIdx = 0;
            else if (e.key === 'End') nextIdx = items.length - 1;
            else if (e.key === 'Escape') {
              e.preventDefault();
              closeAllLangMenus(null);
              btn.focus();
              return;
            } else if (e.key === 'Tab') {
              closeAllLangMenus(null);
              return;
            }
            if (nextIdx >= 0) {
              e.preventDefault();
              items[nextIdx].focus();
            }
          });
          items.push(item);
          menu.appendChild(item);
        });
        wrap.appendChild(menu);

        btn.addEventListener('keydown', function (e) {
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            if (!menu.classList.contains('is-open')) {
              e.preventDefault();
              closeAllLangMenus(menu);
              menu.classList.add('is-open');
              btn.setAttribute('aria-expanded', 'true');
              var activeEl = menu.querySelector('.tikum-lang-option.is-active') || items[0];
              if (activeEl) activeEl.focus();
            }
          }
        });
      }

      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        var willOpen = !menu.classList.contains('is-open');
        closeAllLangMenus(willOpen ? menu : null);
        menu.classList.toggle('is-open', willOpen);
        btn.setAttribute('aria-expanded', String(willOpen));
        if (willOpen) {
          var activeOpt = menu.querySelector('.tikum-lang-option.is-active') || menu.querySelector('.tikum-lang-option');
          if (activeOpt) activeOpt.focus();
        }
      });
    });

    // Bind any standalone native <select data-tikum-lang-select> controls (footer / drawer / account settings)
    document.querySelectorAll('select[data-tikum-lang-select]').forEach(function (sel) {
      if (sel.getAttribute('data-tikum-select-bound') === '1') return;
      sel.setAttribute('data-tikum-select-bound', '1');
      sel.addEventListener('change', function () {
        applySelectedLocale(sel.value);
      });
    });

    updateAllMenus(getActiveLang());
  }

  function initSharedDrawers() {
    document.querySelectorAll('.tikum-mobile-toggle').forEach(function (toggle) {
      if (toggle.getAttribute('data-bound-drawer') === '1') return;
      toggle.setAttribute('data-bound-drawer', '1');
      toggle.addEventListener('click', function () {
        var targetId = toggle.getAttribute('aria-controls');
        var drawer = targetId ? document.getElementById(targetId) : document.querySelector('.tikum-mobile-drawer');
        if (drawer) {
          var open = !drawer.classList.contains('is-open');
          drawer.classList.toggle('is-open', open);
          toggle.setAttribute('aria-expanded', String(open));
          document.body.style.overflow = open ? 'hidden' : '';
          return;
        }
        var opsSidebar = document.querySelector('.ops-sidebar');
        if (opsSidebar) {
          var opsOpen = !opsSidebar.classList.contains('is-mobile-open');
          opsSidebar.classList.toggle('is-mobile-open', opsOpen);
          toggle.setAttribute('aria-expanded', String(opsOpen));
        }
      });
    });

    document.querySelectorAll('.tikum-mobile-drawer').forEach(function (drawer) {
      if (drawer.getAttribute('data-bound-close') === '1') return;
      drawer.setAttribute('data-bound-close', '1');
      function closeDrawer() {
        drawer.classList.remove('is-open');
        document.body.style.overflow = '';
        document.querySelectorAll('.tikum-mobile-toggle[aria-controls="' + drawer.id + '"]').forEach(function (btn) {
          btn.setAttribute('aria-expanded', 'false');
        });
      }
      var backdrop = drawer.querySelector('.tikum-mobile-drawer__backdrop');
      if (backdrop) backdrop.addEventListener('click', closeDrawer);
      drawer.querySelectorAll('[data-drawer-close], a').forEach(function (el) {
        el.addEventListener('click', closeDrawer);
      });
    });

    var shell = document.getElementById('appShell');
    var mobToggle = document.getElementById('sidebarToggleMobile');
    var closeMob = document.getElementById('sidebarCloseMobile');
    var backdrop = document.getElementById('sidebarBackdrop');
    if (shell && mobToggle && !mobToggle.getAttribute('data-shared-bound') && typeof window.initAppShell !== 'function') {
      mobToggle.setAttribute('data-shared-bound', '1');
      mobToggle.addEventListener('click', function () {
        shell.classList.add('sidebar-open');
        document.body.style.overflow = 'hidden';
      });
      if (closeMob) {
        closeMob.addEventListener('click', function () {
          shell.classList.remove('sidebar-open');
          document.body.style.overflow = '';
        });
      }
      if (backdrop) {
        backdrop.addEventListener('click', function () {
          shell.classList.remove('sidebar-open');
          document.body.style.overflow = '';
        });
      }
    }
  }

  function initGlobalEvents() {
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.tikum-lang-wrap')) {
        closeAllLangMenus(null);
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeAllLangMenus(null);
        document.querySelectorAll('.tikum-mobile-drawer.is-open').forEach(function (d) {
          d.classList.remove('is-open');
          document.body.style.overflow = '';
        });
        var opsSidebar = document.querySelector('.ops-sidebar.is-mobile-open');
        if (opsSidebar) opsSidebar.classList.remove('is-mobile-open');
      }
    });
    window.addEventListener('tikum:locale-change', function (e) {
      var lang = e && e.detail && e.detail.locale ? e.detail.locale : getActiveLang();
      updateAllMenus(lang);
    });
  }

  function boot() {
    if (window.TikumTheme && typeof window.TikumTheme.set === 'function') {
      window.TikumTheme.set('dark');
    }
    enhanceLanguageSwitchers();
    initSharedDrawers();
    initGlobalEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  window.TikumHeaderShared = {
    enhanceLanguageSwitchers: enhanceLanguageSwitchers,
    updateAllMenus: updateAllMenus,
    applySelectedLocale: applySelectedLocale,
    languages: PHASE1_LANGS
  };
})();

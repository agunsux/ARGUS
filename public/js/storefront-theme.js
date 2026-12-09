/**
 * TIKUM Storefront — Dark / Soft-Light Theme Engine
 *
 * Single source of truth for the storefront theme. Runs synchronously in the
 * <head> (before first paint) so there is no flash of the wrong theme, and
 * persists the choice in localStorage across every storefront route
 * (/, /events/:slug, …).
 *
 * The legacy i18n.js engine defers to this module whenever the document root
 * carries the `data-storefront` attribute.
 */
(() => {
  'use strict';

  // Guard against a duplicated <script> include toggling twice per click.
  if (window.__tikumStorefrontThemeBound) return;
  window.__tikumStorefrontThemeBound = true;

  const STORAGE_KEY = 'tikum_storefront_theme';
  const root = document.documentElement;

  const LABELS = {
    id: { dark: 'Gelap', light: 'Terang', aria: 'Ganti tema terang atau gelap' },
    en: { dark: 'Dark', light: 'Light', aria: 'Toggle light or dark theme' },
    ms: { dark: 'Gelap', light: 'Cerah', aria: 'Tukar tema cerah atau gelap' },
    tl: { dark: 'Madilim', light: 'Maliwanag', aria: 'Ilipat ang maliwanag o madilim na tema' },
    th: { dark: 'มืด', light: 'สว่าง', aria: 'สลับธีมสว่างหรือมืด' }
  };

  function currentLang() {
    const lang = String(root.lang || 'id').toLowerCase().slice(0, 2);
    return LABELS[lang] ? lang : 'id';
  }

  function labelFor(theme) {
    return LABELS[currentLang()][theme === 'light' ? 'light' : 'dark'];
  }

  function apply(theme) {
    const light = theme === 'light';
    root.dataset.theme = light ? 'light' : 'dark';
    root.style.colorScheme = light ? 'light' : 'dark';

    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute('content', light ? '#F3F0EA' : '#0E1014');

    document.querySelectorAll('[data-store-theme]').forEach((button) => {
      const icon = button.querySelector('[data-theme-icon]') || button.firstElementChild;
      if (icon) icon.textContent = light ? '☾' : '☀';
      const label = button.querySelector('[data-theme-label]');
      if (label) label.textContent = labelFor(theme);
      button.setAttribute('aria-pressed', String(light));
      button.setAttribute('aria-label', LABELS[currentLang()].aria);
    });

    window.dispatchEvent(new CustomEvent('tikum:theme-change', { detail: { theme: root.dataset.theme } }));
  }

  let theme = 'dark';
  try {
    if (localStorage.getItem(STORAGE_KEY) === 'light') theme = 'light';
  } catch (_) {
    /* storage unavailable — stay on the dark default */
  }

  // Synchronous first paint.
  apply(theme);

  function bind() {
    apply(theme);
    document.querySelectorAll('[data-store-theme]').forEach((button) => {
      if (button.getAttribute('data-theme-bound') === '1') return;
      button.setAttribute('data-theme-bound', '1');
      button.addEventListener('click', () => {
        theme = theme === 'light' ? 'dark' : 'light';
        try {
          localStorage.setItem(STORAGE_KEY, theme);
        } catch (_) {
          /* storage unavailable — theme still applies for this page */
        }
        apply(theme);
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind, { once: true });
  } else {
    bind();
  }

  window.TikumStorefrontTheme = {
    get: () => theme,
    set: (next) => {
      theme = next === 'light' ? 'light' : 'dark';
      try {
        localStorage.setItem(STORAGE_KEY, theme);
      } catch (_) {
        /* storage unavailable */
      }
      apply(theme);
      return theme;
    },
    toggle: () => {
      theme = theme === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem(STORAGE_KEY, theme);
      } catch (_) {
        /* storage unavailable */
      }
      apply(theme);
      return theme;
    }
  };
})();

(() => {
  'use strict';
  const key = 'tikum_storefront_theme'; // Legacy pages keep their own theme policy.
  const root = document.documentElement;
  function apply(theme) {
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#EAE6DF' : '#0E1014');
    document.querySelectorAll('[data-store-theme]').forEach(button => {
      button.firstElementChild.textContent = theme === 'dark' ? '☀' : '☾';
      button.setAttribute('aria-pressed', String(theme === 'light'));
      button.setAttribute('aria-label', document.documentElement.lang === 'en' ? 'Light theme' : 'Tema terang');
    });
  }
  let theme = 'dark';
  try { if (localStorage.getItem(key) === 'light') theme = 'light'; } catch (_) { /* storage unavailable */ }
  apply(theme);
  document.addEventListener('DOMContentLoaded', () => {
    apply(theme);
    for (const button of document.querySelectorAll('[data-store-theme]')) button.addEventListener('click', () => {
      theme = theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(key, theme); } catch (_) { /* storage unavailable */ }
      apply(theme);
    });
  });
})();
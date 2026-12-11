'use strict';

(() => {
  const DISMISS_KEY = 'tikum_pwa_dismissed_at';
  const COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

  function isDismissed(value, now = Date.now()) {
    const at = Number(value);
    return Number.isFinite(at) && at > 0 && at <= now && now - at < COOLDOWN_MS;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { isDismissed, COOLDOWN_MS };
    return;
  }

  const { pathname, protocol, port } = window.location;
  const banner = document.getElementById('pwa-install');
  if (!banner || protocol !== 'https:' || port || /^\/admin(?:\/|\.|$)/i.test(pathname) ||
      !('serviceWorker' in navigator)) return;

  const standalone = window.matchMedia('(display-mode: standalone)');
  const ua = navigator.userAgent;
  const isiOS = /iP(?:hone|ad|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const iosSafari = isiOS && /Version\/[\d.]+.*Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  const action = banner.querySelector('[data-pwa-action]');
  const guidance = banner.querySelector('[data-pwa-ios]');
  let installEvent;
  let dismissedHere = false;
  let installed = false;

  function modalOpen() {
    return [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].some(modal =>
      !modal.closest('[hidden], [inert], [aria-hidden="true"]') &&
      modal.getClientRects().length > 0 && getComputedStyle(modal).visibility === 'visible');
  }

  function render() {
    let stored;
    try { stored = localStorage.getItem(DISMISS_KEY); } catch { /* Storage may be blocked. */ }
    action.hidden = !installEvent;
    guidance.hidden = Boolean(installEvent) || !iosSafari;
    const hide = installed || standalone.matches || navigator.standalone === true || dismissedHere ||
      isDismissed(stored) || (action.hidden && guidance.hidden) || modalOpen();
    if (banner.hidden !== hide) banner.hidden = hide;
  }

  function dismiss() {
    dismissedHere = true;
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* Dismiss for this page. */ }
    render();
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installEvent = event;
    render();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    installEvent = undefined;
    render();
  });
  window.addEventListener('storage', event => {
    if (event.key === DISMISS_KEY || event.key === null) render();
  });
  standalone.addEventListener?.('change', render);
  banner.querySelector('[data-pwa-dismiss]').addEventListener('click', dismiss);
  action.addEventListener('click', async () => {
    const pending = installEvent;
    if (!pending || banner.hidden) return;
    installEvent = undefined;
    try {
      await pending.prompt();
      const choice = await pending.userChoice;
      if (choice.outcome === 'dismissed') dismiss();
      else installed = choice.outcome === 'accepted';
    } catch { /* Native prompt may no longer be available. */ }
    render();
  });

  // Re-evaluate after the storefront drawer or an accessible modal changes state.
  new MutationObserver(records => {
    if (records.some(record => !banner.contains(record.target))) render();
  }).observe(document.body, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ['open', 'hidden', 'inert', 'aria-hidden', 'aria-modal', 'class', 'style'],
  });
  render();
  navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {});
})();
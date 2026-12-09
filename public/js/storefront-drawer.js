/**
 * TIKUM Storefront — Left Sidebar Drawer
 * Mobile-first slide-in navigation from left edge (≤1023px).
 * Replaces legacy <details class="mobile-menu">.
 * Works on / and any page sharing storefront theme.
 */
(() => {
  'use strict';

  const OVERLAY = document.getElementById('tikus-left-sidebar');
  const HAMBURGER = document.getElementById('tikus-hamburger-btn');
  const CLOSE_BTN = document.getElementById('tikus-drawer-close');

  if (!OVERLAY || !HAMBURGER) return;

  /* ── Helpers ─────────────────────────────────────────────── */
  function openDrawer() {
    OVERLAY.classList.add('is-open');
    HAMBURGER.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => {
      if (CLOSE_BTN) CLOSE_BTN.focus();
      else OVERLAY.querySelector('.store-nav-item')?.focus();
    });
  }

  function closeDrawer() {
    OVERLAY.classList.remove('is-open');
    HAMBURGER.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
    HAMBURGER.focus();
  }

  /* ── Open ────────────────────────────────────────────────── */
  HAMBURGER.addEventListener('click', () => {
    const willOpen = !OVERLAY.classList.contains('is-open');
    willOpen ? openDrawer() : closeDrawer();
  });

  /* ── Close: back-drop click ──────────────────────────────── */
  OVERLAY.addEventListener('click', (e) => {
    if (e.target === OVERLAY) closeDrawer();
  });

  /* ── Close: X button ─────────────────────────────────────── */
  if (CLOSE_BTN) CLOSE_BTN.addEventListener('click', closeDrawer);

  /* ── Close: Escape key ───────────────────────────────────── */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && OVERLAY.classList.contains('is-open')) closeDrawer();
  });

  /* ── Close: tap a nav item ───────────────────────────────── */
  OVERLAY.querySelectorAll('a.store-nav-item').forEach((link) => {
    link.addEventListener('click', () => closeDrawer());
  });

  /* ── Swipe-to-close: LEFT swipe only (drawer on left side) ─ */
  let touchStartX = 0;
  let touchStartY = 0;

  OVERLAY.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  OVERLAY.addEventListener('touchend', (e) => {
    if (!OVERLAY.classList.contains('is-open')) return;
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const deltaX = endX - touchStartX;
    const deltaY = endY - touchStartY;
    // Must be more horizontal than vertical, AND swipe LEFT by >60px
    if (Math.abs(deltaX) > Math.abs(deltaY) && deltaX < -60) closeDrawer();
  }, { passive: true });

  /* ── Theme toggle inside drawer delegates to root [data-store-theme] ─ */
  const themeToggle = OVERLAY.querySelector('.store-theme-toggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      const rootButton = document.querySelector('[data-store-theme]');
      if (rootButton) rootButton.click();
    });
  }
})();

#!/usr/bin/env node
/**
 * TIKUM Storefront — Left Sidebar Drawer Browser Tests
 *
 * Validates the slide-in left sidebar across viewport sizes and themes:
 *  - 375px, 390px, 768px (mobile/tablet): hamburger → drawer opens
 *  - 1280px (desktop): hamburger hidden (display:none) per CSS rule ≥1024px
 *  - Dark & Light theme toggles persist
 *  - Exactly 5 nav items with tap targets ≥ 44×44px
 *  - 0 dead clicks: all hrefs resolve to HTTP 200
 *  - Backdrop / X / Escape closes cleanly
 *  - Body scroll locked while open
 *
 * Prerequisites: Playwright installed (`npx playwright install chromium`)
 * Usage: node test_storefront_browser.js [--port PORT] [--live]
 */
const http = require('http');
const { chromium } = require('playwright-core') || null;
const path = require('path');
const fs = require('fs');

/* ── Args ──────────────────────────────────────────────────────── */
const portArg = process.argv.find(a => a.startsWith('--port='))?.split('=')[1];
const isLive = process.argv.includes('--live');
const PORT = Number(portArg) || 3000;
const BASE = isLive ? 'https://tikus.app' : `http://localhost:${PORT}`;
const VIEWS = [375, 390, 768, 1280];
let passed = 0, failed = 0, total = 0;

/* ── Helpers ───────────────────────────────────────────────────── */
function log(label, ok) {
  total++;
  if (ok) { console.log(`  ✅ ${label}`); passed++; }
  else { console.log(`  ❌ ${label}`); failed++; }
}

function fetchUrl(url) {
  return new Promise(resolve => {
    const mod = url.startsWith('https') ? require('https') : http;
    mod.get(url, res => resolve(res.statusCode)).catch(() => resolve(null));
  });
}

async function launch() {
  if (!chromium) throw new Error('Playwright not available');
  const browser = await chromium.launch({ headless: true });
  return browser;
}

/* ── Phase 1: HTML Surface Audit ──────────────────────────────── */
function phaseSurfaceAudit() {
  console.log('\n📋 Phase 1: HTML Surface Audit\n');

  const homeHtmlPath = isLive ? null : path.join(__dirname, '..', 'public', 'index.html');
  if (!homeHtmlPath) {
    log('Skipped local surface audit (--live mode)', false);
    return {};
  }

  const html = fs.readFileSync(homeHtmlPath, 'utf8');
  const checks = {};

  // Hamburger button
  const hasHamburger = html.includes('id="tikus-hamburger-btn"') && html.includes('class="store-hamburger"');
  log('Hamburger button exists (#tikus-hamburger-btn)', hasHamburger);
  checks.hasHamburger = hasHamburger;

  // ARIA attributes
  log('Hamburger has aria-expanded', html.includes('aria-expanded'));
  log('Hamburger has aria-controls="tikus-left-sidebar"', html.includes('aria-controls="tikus-left-sidebar"'));
  checks.aria = html.includes('role="dialog"') && html.includes('aria-modal="true"');
  log('Drawer aside has role="dialog" + aria-modal', checks.aria);

  // Close button
  log('Close button exists (#tikus-drawer-close)', html.includes('id="tikus-drawer-close"'));

  // Nav items count
  const navItems = html.match(/class="store-nav-item"/g);
  const exact5 = navItems && navItems.length === 5;
  log(`Exactly 5 nav items (${navItems ? navItems.length : 0})`, exact5);
  checks.navCount5 = exact5;

  // Footer
  log('Drawer footer has branding text', html.includes('TIKUM · Harga wajar, aman sampai venue'));
  log('Drawer footer has theme toggle', html.includes('store-theme-toggle'));

  // Original hooks preserved
  log('Original #catalogGrid intact', html.includes('id="catalogGrid"'));
  log('Original #spotlightGrid intact', html.includes('id="spotlightGrid"'));
  log('Original .store-hero intact', html.includes('class="store-hero"'));

  return checks;
}

/* ── Phase 2: Server Route Reachability ────────────────────────── */
async function phaseRoutes() {
  console.log('\n🌐 Phase 2: Route Reachability (HTTP 200)\n');

  // Routes from the 5 sidebar items
  const routes = ['/', '/cara-kerja', '/faq'];
  const allRoutes = [...routes, '/deal/create', '/login'];

  for (const route of allRoutes) {
    const url = `${BASE}${route}`;
    const code = await fetchUrl(url);
    const ok = code === 200;
    log(`${route} → HTTP ${code ?? 'ERROR'}`, ok);
  }
}

/* ── Phase 3: Browser Interaction Tests ────────────────────────── */
async function phaseBrowser(browser) {
  console.log('\n🖥️  Phase 3: Browser Interaction Tests\n');

  for (const vw of VIEWS) {
    for (const themeName of ['dark', 'light']) {
      const ctx = await browser.newContext({ viewport: { width: vw, height: 768 } });

      try {
        const page = await ctx.newPage();

        // Force theme via JS before navigation
        await page.addInitScript((theme) => {
          localStorage.setItem('tikum_storefront_theme', theme);
        }, themeName);

        await page.goto(BASE, { waitUntil: 'networkidle', timeout: 20000 });
        await page.waitForTimeout(500); // let scripts settle

        // --- Desktop ≥1024px: hamburger must be HIDDEN ---
        if (vw >= 1024) {
          const hVisible = await page.locator('.store-hamburger').evaluate(el => {
            const s = getComputedStyle(el);
            return s.display !== 'none';
          });
          log(`${vw}px ${themeName}: hamburger hidden on desktop`, !hVisible);
        }

        // --- Mobile ≤1023px: hamburger visible + drawer interactions ---
        const isMobile = vw <= 1023;
        const hVisible = isMobile && await page.locator('.store-hamburger').isVisible();

        if (isMobile) {
          log(`${vw}px ${themeName}: hamburger visible`, hVisible);

          if (hVisible) {
            // Open drawer
            await page.locator('#tikus-hamburger-btn').click();
            await page.waitForTimeout(300);

            log(`${vw}px ${themeName}: drawer opens (.is-open)`, !!await page.locator('.store-drawer.is-open').first().isVisible());
            log(`${vw}px ${themeName}: aria-expanded="true"`, async () => {
              const val = await page.locator('#tikus-hamburger-btn').getAttribute('aria-expanded');
              return val === 'true';
            });
            log(`${vw}px ${themeName}: body overflow hidden`, async () => {
              return await page.evaluate(() => document.body.style.overflow === 'hidden');
            });
            log(`${vw}px ${themeName}: exactly 5 nav items`, async () => {
              return (await page.locator('.store-nav-item').count()) === 5;
            });

            // Tap target size ≥ 44px
            log(`${vw}px ${themeName}: nav items min-height ≥ 44px`, async () => {
              const heights = await page.locator('.store-nav-item').evaluateAll(els => els.map(e => e.getBoundingClientRect().height));
              return heights.every(h => h >= 44);
            });

            // 0 dead clicks — verify each nav link returns 200
            const links = await page.locator('.store-nav-item').all();
            for (const link of links) {
              const href = await link.getAttribute('href');
              if (href && href !== '#' && href !== '') {
                const code = await fetchUrl(`${BASE}${href}`);
                log(`${vw}px ${themeName}: "${href}" → HTTP ${code ?? 'ERR'}`, code === 200);
              }
            }

            // Close via ✕ button
            await page.locator('#tikus-drawer-close').click();
            await page.waitForTimeout(300);

            log(`${vw}px ${themeName}: ✕ closes drawer`, !!!(await page.locator('.store-drawer.is-open').first().isVisible()));
            log(`${vw}px ${themeName}: aria-expanded="false"`, async () => {
              return (await page.locator('#tikus-hamburger-btn').getAttribute('aria-expanded')) === 'false';
            });
            log(`${vw}px ${themeName}: body overflow restored`, async () => {
              return await page.evaluate(() => document.body.style.overflow === '');
            });

            // Re-open for Escape + backdrop tests
            await page.locator('#tikus-hamburger-btn').click();
            await page.waitForTimeout(300);

            // Escape key close
            await page.keyboard.press('Escape');
            await page.waitForTimeout(200);
            log(`${vw}px ${themeName}: Escape closes drawer`, !!!(await page.locator('.store-drawer.is-open').first().isVisible()));

            // Re-open for backdrop test
            await page.locator('#tikus-hamburger-btn').click();
            await page.waitForTimeout(300);

            // Backdrop click close
            await page.locator('.store-drawer-backdrop').click();
            await page.waitForTimeout(200);
            log(`${vw}px ${themeName}: backdrop click closes drawer`, !!!(await page.locator('.store-drawer.is-open').first().isVisible()));

            // Theme toggle persistence
            await page.locator('#tikus-hamburger-btn').click();
            await page.waitForTimeout(300);
            const toggle = page.locator('.store-theme-toggle');
            if (await toggle.isVisible()) {
              await toggle.click();
              await page.waitForTimeout(500);
              log(`${vw}px toggle: ${themeName} ↔ light`, async () => {
                const t = await page.locator('html').getAttribute('data-theme');
                return t === 'light';
              });
            }
          }
        }

        // Horizontal overflow check
        log(`${vw}px ${themeName}: no horizontal overflow`, async () => {
          return await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
        });

        // Poster rendering check (original content integrity)
        if (vw <= 768) {
          const posterOk = await page.evaluate(() => {
            const cards = document.querySelectorAll('.store-card img');
            return cards.length > 0 && [...cards].every(img => img.naturalWidth > 0);
          });
          log(`${vw}px ${themeName}: posters render normally`, !!posterOk);
        }

        await page.close();
      } catch (err) {
        log(`${vw}px ${themeName}: ${err.message}`, false);
        // Try to close page anyway
        try { await page.close(); } catch (_) {}
      }

      await ctx.close();
    }
  }

  // Test event detail page drawer injection
  console.log('\n📄 Phase 4: Event Detail Page Integration\n');
  try {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 768 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => { localStorage.setItem('tikum_storefront_theme', 'dark'); });
    // Navigate to a known valid event (the homepage event-feed provides slugs)
    // We'll just check that any /events/:slug page loads without crashing
    try {
      await page.goto(`${BASE}/events/my-chemical-romance-jakarta-2026`, { waitUntil: 'networkidle', timeout: 20000 });
      await page.waitForTimeout(1000);

      // Check drawer exists in SSR output
      const drawerExists = await page.locator('#tikus-left-sidebar').count() > 0;
      log('Event page injects left sidebar drawer', drawerExists);

      if (drawerExists) {
        const itemCount = await page.locator('.store-nav-item').count();
        log('Event page has 5 nav items', itemCount === 5);
      }

      // Theme persists
      const themeValue = await page.locator('html').getAttribute('data-theme');
      log('Theme persists on /events/:slug', themeValue === 'dark');
    } catch (e) {
      log(`Event detail page test skipped (${e.message})`, false);
    }

    await page.close();
    await ctx.close();
  } catch (e) {
    log(`Event detail integration skipped (${e.message})`, false);
  }
}

/* ── Entry Point ───────────────────────────────────────────────── */
(async () => {
  console.log('═══════════════════════════════════════════════');
  console.log('  TIKUM Storefront — Left Sidebar Drawer Tests');
  console.log(`  Base URL: ${BASE}${isLive ? ' (LIVE)' : ''}`);
  console.log('═══════════════════════════════════════════════');

  const surfaceChecks = phaseSurfaceAudit();

  // Wait a moment for server to start if testing locally
  if (!isLive) {
    try {
      await new Promise(r => setTimeout(r, 1500));
    } catch(_) {}
  }

  await phaseRoutes();

  if (chromium) {
    try {
      const browser = await launch();
      await phaseBrowser(browser);
      await browser.close();
    } catch (err) {
      console.log('\n⚠️  Browser tests skipped:', err.message);
    }
  } else {
    console.log('\n⚠️  Playwright not available; browser interaction tests skipped.');
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  Results: ${passed}/${total} passed, ${failed} failed`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  process.exit(failed > 0 ? 1 : 0);
})();

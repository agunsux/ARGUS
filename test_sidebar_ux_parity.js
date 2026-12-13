const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
Object.assign(process.env, { NODE_ENV: 'test', TIKUM_FORCE_INMEMORY: 'true', ARGUS_REAL_SOURCE_SEED: 'false', PAYMENT_GATEWAY_FROZEN: 'true' });
const app = require('./src/server');
const { state } = require('./src/database');
const { SessionStore } = require('./src/services/sessionStore');

const widths = [375, 390, 768, 1280];
const routes = ['/', '/events', '/deal/create', '/past-events', '/login', '/signup', '/account', '/profile', '/app', '/app/buyer', '/app/seller', '/cara-kerja', '/faq', '/deal', '/blog', '/terms', '/privacy', '/refund-policy', '/contact', '/about', '/how-to-buy', '/how-to-sell', '/ticket-verification', '/fees', '/payment-flow', '/seller-terms', '/resale-policy', '/disputes'];
const guestRedirects = new Set(['/profile', '/app', '/app/buyer', '/app/seller']);
const authRoutes = ['/account', '/profile', '/app/buyer', '/app/seller'];
const copy = /\b(?:midtrans|xendit)\b|escrow pihak ketiga otomatis/i;

async function run() {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  let browser;
  try {
    browser = await chromium.launch(process.env.CHROME_PATH || fs.existsSync(chrome)
      ? { executablePath: process.env.CHROME_PATH || chrome } : { channel: 'chrome' });
    const user = { id: 'sidebar-ux-user', email: 'sidebar-ux@example.test', name: 'Sidebar Tester', role: 'seller', status: 'ACTIVE', email_verified: true, created_at: '2026-01-01T00:00:00Z' };
    state.users.push(user);
    const session = await SessionStore.createSession({ userId: user.id, role: user.role });
    const checkedLinks = new Set();
    const failures = [];
    let cases = 0;
    async function matrix(width, theme, auth) {
      const context = await browser.newContext({ viewport: { width, height: 850 }, reducedMotion: 'reduce' });
      if (auth) await context.addCookies([{ name: 'session_token', value: session.session_token || session.token, url: base, httpOnly: true }]);
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        // Make fixture runs independent of third-party icon/fonts and imagery.
        if (url.origin === base) return route.continue();
        if (['image', 'stylesheet', 'font'].includes(route.request().resourceType())) return route.fulfill({ status: 200, body: '' });
        return route.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(3000);
      let errors = [];
      await page.addInitScript(() => addEventListener('securitypolicyviolation', event => console.error('CSP', event.violatedDirective)));
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
      page.on('response', response => { if (response.status() === 401) errors.push(`401 ${response.url()}`); });
      const cdp = await context.newCDPSession(page);
      cdp.on('Audits.issueAdded', ({ issue }) => {
        if (['DeprecationIssue', 'ContentSecurityPolicyIssue'].includes(issue.code)) errors.push(issue.code);
      });
      await cdp.send('Audits.enable');
      try {
        await page.goto(base);
        await page.evaluate(theme => { localStorage.setItem('tikum_storefront_theme', theme); }, theme);
        for (const path of auth ? authRoutes : routes) {
          const label = `${auth ? 'session' : 'guest'} ${width} ${theme} ${path}`;
          try {
            errors = [];
            const response = await page.goto(base + path, { waitUntil: 'load' });
            assert.equal(response.status(), 200);
            if (!auth && guestRedirects.has(path)) assert.equal(new URL(page.url()).pathname, '/login');
            const root = page.locator('html');
            assert.equal(await root.getAttribute('data-theme'), theme);
            const read = () => page.evaluate(() => ({
              body: getComputedStyle(document.body).backgroundColor,
              overflow: document.documentElement.scrollWidth - innerWidth,
              smallInputs: [...document.querySelectorAll('input')].filter(e => e.getClientRects().length && parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.id || e.name),
              legacy: Boolean(document.querySelector('#appShell, #appSidebar, script[src="/js/theme.js"]'))
            }));
            assert.deepEqual(await read(), { body: theme === 'dark' ? 'rgb(14, 16, 20)' : 'rgb(234, 230, 223)', overflow: 0, smallInputs: [], legacy: false });
            const hamburger = page.locator('#tikum-hamburger-btn');
            const drawer = page.locator('#tikum-left-sidebar');
            const close = drawer.locator('#tikum-drawer-close');
            await hamburger.click();
            assert.equal(await hamburger.getAttribute('aria-expanded'), 'true');
            await page.waitForFunction(() => document.getElementById('tikum-left-sidebar').contains(document.activeElement));
            for (const target of [hamburger, close, ...await drawer.locator('.store-nav-item, [data-store-theme]').all()]) {
              const box = await target.boundingBox();
              assert.ok(box && Math.round(box.width) >= 44 && Math.round(box.height) >= 44, `small target ${await target.textContent()}: ${JSON.stringify(box)}`);
            }
            const toggle = drawer.locator('[data-store-theme]');
            await toggle.click();
            assert.equal(await root.getAttribute('data-theme'), theme === 'dark' ? 'light' : 'dark');
            await toggle.click();
            assert.equal(await page.evaluate(() => localStorage.getItem('tikum_storefront_theme')), theme);
            assert.equal((await read()).overflow, 0);
            await close.click();
            assert.equal(await hamburger.getAttribute('aria-expanded'), 'false');
            const links = await page.locator('#tikum-left-sidebar a[href], footer a[href]').evaluateAll(els => els.map(a => a.getAttribute('href')));
            for (const href of links) {
              if (href.startsWith('#')) {
                assert.ok(href.length > 1 && await page.evaluate(id => !!document.getElementById(id), decodeURIComponent(href.slice(1))), `broken anchor ${href}`);
              } else if (href.startsWith('/') && !href.startsWith('//') && !checkedLinks.has(href)) {
                const status = (await context.request.get(base + href, { headers: { Accept: 'text/html' } })).status();
                assert.equal(status, 200, href);
                checkedLinks.add(href);
              }
            }
            assert.doesNotMatch(await page.locator('body').innerText(), copy);
            assert.deepEqual(errors, []);
            cases++;
          } catch (error) { const failure = `${label}: ${error.message}`; failures.push(failure); console.error(failure); }
        }
      } finally { await context.close(); }
    }
    for (const width of widths) await Promise.all(['dark', 'light'].flatMap(theme => [matrix(width, theme, false), matrix(width, theme, true)]));
    console.log(`Sidebar UX: ${cases} passed, ${failures.length} failed; ${checkedLinks.size} internal destinations checked.`);
    assert.deepEqual(failures, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
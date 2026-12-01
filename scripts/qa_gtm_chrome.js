'use strict';

/**
 * Real Headless Chrome CDP QA for GTM Launch Accelerator
 * Tests Desktop (1366x768) or Mobile (375x812) across:
 * - /kalkulator-harga-tiket (Rp1.000.000 vs Rp1.500.000 -> OVERPRICE, Rp1.200.000 -> BATAS ATAS WAJAR)
 * - /deal/create?event=<activeId> (#eventSelect auto-selected + PIC coverage indicator)
 * - /events (catalog cards + supply/share actions)
 * - /admin (GTM Command & Supply-Demand Matcher tab + Social Kit modal)
 *
 * Strictly In-Memory; isolated Chrome user-data-dir cleaned in finally.
 */

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

process.env.NODE_ENV = 'test';
process.env.TIKUM_FORCE_INMEMORY = 'true';
process.env.ARGUS_REAL_SOURCE_SEED = 'false';
for (const key of Object.keys(process.env)) {
  if (/DATABASE_URL$|^TEST_DATABASE_SCHEMA$|^VERCEL/.test(key)) delete process.env[key];
}

const app = require('../src/server');
const { state, resetDatabase } = require('../src/database');
const { canonicalRegistry } = require('../src/discovery/CanonicalEventRegistry');
const { SessionStore } = require('../src/services/sessionStore');
const { adminSecurityStore } = require('../src/storage/AdminSecurityStore');
const WaitlistDispatchRepository = require('../src/storage/WaitlistDispatchRepository');
const GtmFunnelRepository = require('../src/storage/GtmFunnelRepository');

async function until(fn, message, timeout = 5000) {
  const deadline = Date.now() + timeout;
  do {
    const val = await fn();
    if (val) return val;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error(message);
}

async function main() {
  const [width, height] = (process.argv[2] || '1366x768').split('x').map(Number);
  assert(width > 0 && height > 0, 'Provide WIDTHxHEIGHT');
  const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'tikum-gtm-cdp-'));

  await resetDatabase();
  WaitlistDispatchRepository.resetInMemory();
  GtmFunnelRepository.resetInMemory();

  const nowIso = new Date().toISOString();
  const activeEv = {
    id: 'ev-qa-jkt-2027',
    event_id: 'ev-qa-jkt-2027',
    slug: 'ev-qa-jkt-2027',
    name: 'QA Jakarta Mega Fest 2027',
    title: 'QA Jakarta Mega Fest 2027',
    canonical_name: 'QA Jakarta Mega Fest 2027',
    venue_name: 'Gelora Bung Karno',
    venue: 'Gelora Bung Karno',
    city: 'Jakarta',
    venue_city: 'Jakarta',
    country: 'Indonesia',
    category: 'CONCERT',
    event_type: 'CONCERT',
    start_date: '2027-10-15',
    date: '2027-10-15',
    min_price: 1000000,
    status: 'ON_SALE',
    lifecycle_status: 'UPCOMING',
    is_verified: true,
    public_visibility: true,
    verification_status: 'PRIMARY_SOURCE_VERIFIED',
    source_url: 'https://tikum.app/events',
    evidence_hash: 'sha256-qa-jkt-2027',
    verified_at: nowIso
  };
  if (!state.events.some(e => e.id === activeEv.id)) state.events.push(activeEv);
  if (canonicalRegistry && typeof canonicalRegistry.upsertEvent === 'function') {
    try { canonicalRegistry.upsertEvent(activeEv); } catch (_) {}
  } else if (canonicalRegistry && canonicalRegistry.events instanceof Map) {
    canonicalRegistry.events.set(activeEv.id, activeEv);
  }

  await WaitlistDispatchRepository.upsertWaitlistRequest({
    eventId: activeEv.id,
    eventTitle: activeEv.title,
    contactWhatsApp: '081255556666',
    quantity: 2,
    utmSource: 'x_launch'
  });

  const sellerUser = {
    id: 'usr-qa-seller-1',
    name: 'QA Seller',
    email: 'qa-seller@tikum.app',
    phone: '6281200004444',
    role: 'SELLER',
    email_verified: true,
    kyc_status: 'VERIFIED',
    seller_verified: true,
    status: 'ACTIVE',
    metadata: {
      full_name: 'QA Seller',
      whatsapp: '6281200004444',
      city: 'Jakarta',
      address: 'Jakarta Selatan',
      payout_bank_name: 'BCA',
      payout_account_number: '1234567890',
      identity_doc_ref: 'KTP-QA-SELLER-1'
    }
  };
  state.users.push(sellerUser);
  if (!state.seller_profiles) state.seller_profiles = [];
  state.seller_profiles.push({
    user_id: sellerUser.id,
    kyc_status: 'VERIFIED',
    payout_bank: 'BCA',
    payout_account_masked: '****7890',
    nik_hash: 'KTP-QA-SELLER-1',
    status: 'ACTIVE'
  });
  const sellerSession = await SessionStore.createSession({ userId: sellerUser.id, role: 'SELLER', email: sellerUser.email });
  const adminUser = { id: 'admin-1', role: 'ADMIN', email: 'admin@tikum.app', name: 'Ops Admin', status: 'ACTIVE' };
  const adminSession = await SessionStore.createSession({ userId: adminUser.id, role: 'ADMIN', email: adminUser.email });
  adminSecurityStore.registerTestSession(adminSession.session_token, adminUser);

  const server = http.createServer((req, res) => app(req, res));
  let chrome;
  let socket;

  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    chrome = spawn(chromePath, [
      '--headless=new',
      '--no-first-run',
      '--disable-background-networking',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank'
    ], { stdio: 'ignore' });

    let launchErr;
    chrome.on('error', err => { launchErr = err; });
    const debugPort = await until(async () => {
      if (launchErr) throw launchErr;
      return fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').then(s => s.split('\n')[0], () => null);
    }, 'Chrome DevToolsActivePort not ready');

    const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(r => r.json());
    socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });

    let seq = 0;
    const pending = new Map();
    const errors = [];
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 5000);
      pending.set(id, data => {
        clearTimeout(timer);
        if (data.error) reject(new Error(data.error.message));
        else resolve(data.result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });

    socket.addEventListener('message', ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.id) {
        const cb = pending.get(msg.id);
        pending.delete(msg.id);
        cb?.(msg);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(`Runtime.exception: ${msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text}`);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(`console.error: ${msg.params.args.map(a => a.value || a.description).join(' ')}`);
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        const txt = String(msg.params.entry.text || '');
        if (!txt.includes('favicon.ico')) errors.push(`Log.error: ${txt}`);
      }
      if (msg.method === 'Fetch.requestPaused') {
        const { requestId, request } = msg.params;
        if (request.url.startsWith(origin + '/')) {
          send('Fetch.continueRequest', { requestId }).catch(e => errors.push(e.message));
        } else {
          // Block external CDN/font/script latency cleanly in offline QA without breaking DOM
          send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Content-Type', value: 'text/css' }],
            body: ''
          }).catch(e => errors.push(e.message));
        }
      }
    });

    const evaluate = async (expression) => {
      const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || 'Eval error');
      return res.result.value;
    };

    await Promise.all(['Page', 'Runtime', 'Log', 'Network', 'Fetch'].map(d => send(`${d}.enable`)));
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 });

    async function assertPageClean(label) {
      const overflow = await evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
      assert.equal(overflow, 0, `${label}: expected 0px horizontal overflow, got ${overflow}px`);
      const brokenImgs = await evaluate('Array.from(document.images).filter(i => i.complete && i.naturalWidth === 0).map(i => i.src)');
      assert.deepEqual(brokenImgs, [], `${label}: broken images detected: ${JSON.stringify(brokenImgs)}`);
      assert.deepEqual(errors, [], `${label}: console/JS errors detected: ${JSON.stringify(errors)}`);
    }

    // 1. /kalkulator-harga-tiket
    errors.length = 0;
    await send('Page.navigate', { url: `${origin}/kalkulator-harga-tiket` });
    await until(() => evaluate(`document.readyState === 'complete' && Boolean(document.getElementById('calcVerdictText'))`), 'Calculator load timeout');
    await evaluate(`(() => {
      const f = document.getElementById('calcFaceValue');
      const o = document.getElementById('calcOfferedPrice');
      f.value = '1000000'; f.dispatchEvent(new Event('input', { bubbles: true }));
      o.value = '1500000'; o.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const overVerdict = await evaluate(`document.getElementById('calcVerdictText').textContent`);
    assert(/OVERPRICE|> \+30%/i.test(overVerdict), `Expected OVERPRICE verdict for 1.5M vs 1M, got: ${overVerdict}`);

    await evaluate(`(() => {
      const o = document.getElementById('calcOfferedPrice');
      o.value = '1200000'; o.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const upperVerdict = await evaluate(`document.getElementById('calcVerdictText').textContent`);
    assert(/BATAS ATAS WAJAR/i.test(upperVerdict), `Expected BATAS ATAS WAJAR verdict for 1.2M vs 1M, got: ${upperVerdict}`);
    await assertPageClean('/kalkulator-harga-tiket');
    console.log(`[PASS] Chrome ${width}x${height} /kalkulator-harga-tiket: verdicts verified, 0 errors, 0px overflow`);

    // 2. /deal/create?event=<activeId> (authenticated verified seller so #formCard & PIC indicator render)
    errors.length = 0;
    await send('Network.setCookie', {
      name: 'session_token',
      value: sellerSession.session_token,
      url: origin,
      path: '/'
    });
    await send('Page.navigate', { url: `${origin}/deal/create?event=${activeEv.id}&utm_source=qa_chrome` });
    await until(() => evaluate(`Boolean(document.getElementById('formCard')?.getClientRects().length) && document.querySelector('#eventSelect option[value="${activeEv.id}"]') && document.getElementById('eventSelect').value === '${activeEv.id}'`), '/deal/create ?event= auto-select timeout');
    const picRegularVisible = await evaluate(`Boolean(document.getElementById('picCoverageRegular')?.getClientRects().length)`);
    assert.equal(picRegularVisible, true, 'PIC Jabodetabek-Bandung indicator must become visible when Jakarta event auto-selected');
    const savedUtm = await evaluate(`sessionStorage.getItem('tikum_gtm_utm_v1') || ''`);
    assert(savedUtm.includes('qa_chrome'), 'UTM must persist in sessionStorage');
    await assertPageClean('/deal/create?event=...');
    console.log(`[PASS] Chrome ${width}x${height} /deal/create?event=${activeEv.id}: auto-selected + PIC indicator + UTM sessionStorage`);

    // 3. /events
    errors.length = 0;
    await send('Page.navigate', { url: `${origin}/events` });
    await until(() => evaluate(`document.readyState === 'complete' && document.querySelectorAll('.event-card-item').length > 0`), '/events load timeout');
    const hasBridge = await evaluate(`Boolean(document.querySelector('a[href*="/deal/create?event="]') && document.querySelector('[data-gtm-share="whatsapp"]'))`);
    assert.equal(hasBridge, true, '/events cards must render supply bridge and share buttons');
    await assertPageClean('/events');
    console.log(`[PASS] Chrome ${width}x${height} /events: supply bridge + share buttons, 0 errors, 0px overflow`);

    // 4. /admin -> GTM Command Tab
    errors.length = 0;
    await send('Network.setCookie', {
      name: 'session_token',
      value: adminSession.session_token,
      url: origin,
      path: '/'
    });
    await send('Page.navigate', { url: `${origin}/admin` });
    await until(() => evaluate(`document.readyState === 'complete' && Boolean(document.getElementById('navGtmCommand'))`), '/admin load timeout');
    await evaluate(`document.getElementById('navGtmCommand').click()`);
    await until(() => evaluate(`document.getElementById('gtmKpiWaitlist')?.textContent !== '-' && document.getElementById('gtmGapMatrixBody')?.textContent.includes('QA Jakarta Mega Fest 2027')`), 'Admin GTM Command matrix load timeout');
    await evaluate(`document.querySelector('[data-gtm-social-kit="${activeEv.id}"]').click()`);
    await until(() => evaluate(`document.getElementById('gtmSocialKitModal')?.style.display === 'flex' && Boolean(document.getElementById('gtmPromoText_x_twitter'))`), 'Social kit modal timeout');
    await assertPageClean('/admin (GTM Command)');
    console.log(`[PASS] Chrome ${width}x${height} /admin GTM Command: matrix + Social Kit modal, 0 errors, 0px overflow`);
  } finally {
    socket?.close();
    if (chrome?.pid) {
      if (process.platform === 'win32') {
        spawnSync('taskkill.exe', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore', timeout: 3000 });
      } else {
        chrome.kill();
      }
    }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

main().then(() => process.exit(0), (err) => {
  console.error(err);
  process.exit(1);
});

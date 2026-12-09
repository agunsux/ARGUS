'use strict';

// Run with STOREFRONT_CHROME pointing to a local Chrome/Chromium executable.
process.env.NODE_ENV = 'test';
process.env.MARKETPLACE_MODE = 'PRELAUNCH_LISTING_ONLY';
process.env.PAYMENT_GATEWAY_FROZEN = 'true';
for (const key of Object.keys(process.env)) if (/DATABASE_URL|TEST_DATABASE_SCHEMA|^VERCEL$/.test(key)) delete process.env[key];
process.env.SIMULATE_NOW = '2026-12-09T11:00:00+07:00';

const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');

async function until(fn, label) {
  for (let i = 0; i < 120; i++) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  assert.fail(`Timed out: ${label}`);
}

async function main() {
  assert.ok(process.env.STOREFRONT_CHROME, 'Set STOREFRONT_CHROME to a local Chromium executable');
  const profile = await mkdtemp(join(tmpdir(), 'tikum-browser-'));
  const app = require('./src/server');
  const fixture = { is_verified:true, verification_status:'PRIMARY_SOURCE_VERIFIED', status:'UPCOMING', venue_name:'Storefront Arena',
    country:'Indonesia', country_code:'ID', currency:'IDR', official_price_verified:true, official_price_source_url:'https://promoter.example/event',
    source_url:'https://promoter.example/event', official_ticket_url:'https://promoter.example/event', artist:'Fixture Artist', category:'CONCERT', event_type:'CONCERT' };
  const cdn = 'https://s1.ticketm.net/tikum-browser-fixture/';
  const visual = { image_source_type:'OFFICIAL_TICKETING', image_source_url:'https://www.ticketmaster.com/event/fixture',
    image_verified_at:'2026-12-09T00:00:00Z' };
  canonicalRegistry.events.clear(); canonicalRegistry.slugMap.clear();
  for (const [slug, city, price, date, extra] of [
    ['e2e-sold-out','Jakarta',850000,'2026-12-20',{...visual, banner_url:cdn+'official.png',ticket_status:'SOLD_OUT',ticket_status_verified:true,popularity_score:120}],
    ['e2e-concert','Jakarta',950000,'2026-12-24',{...visual, poster_url:cdn+'missing.png'}],
    ['e2e-festival','Bandung',650000,'2027-01-03',{category:'FESTIVAL',event_type:'FESTIVAL'}],
    ['e2e-too-soon','Jakarta',650000,'2026-12-12',{high_demand:true}]
  ]) {
    canonicalRegistry.events.set(slug, {...fixture, ...extra, id:slug, event_id:slug, slug, city, min_price:price, start_date:date, canonical_name:`Fixture ${slug}` });
    canonicalRegistry.slugMap.set(slug,slug);
  }
  const server = app.listen(0,'127.0.0.1');
  const chrome = spawn(process.env.STOREFRONT_CHROME, ['--headless=new','--disable-gpu','--disable-background-networking','--disable-extensions',
    '--no-first-run','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'], {stdio:'ignore'});
  const exited = once(chrome,'exit');
  let ws;
  try {
    if (!server.listening) await once(server,'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const port = await until(async () => (await readFile(join(profile,'DevToolsActivePort'),'utf8').catch(() => '')).split('\n')[0], 'Chromium startup');
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
    const pending = new Map(); let id = 0;
    const cspErrors = [], requests = [], interceptionErrors = [];
    ws.addEventListener('message', ({data}) => {
      const message = JSON.parse(data);
      if (message.id) { const cb = pending.get(message.id); pending.delete(message.id); cb?.(message); }
      if (message.method === 'Log.entryAdded' && /content.security.policy/i.test(message.params.entry.text)) cspErrors.push(message.params.entry.text);
      if (message.method === 'Network.loadingFailed' && message.params.blockedReason === 'csp') cspErrors.push(message.params);
      if (message.method === 'Fetch.requestPaused') intercept(message.params).catch(err => interceptionErrors.push(err));
    });
    await new Promise((resolve,reject) => { ws.addEventListener('open',resolve,{once:true}); ws.addEventListener('error',reject,{once:true}); });
    const send = (method, params={}) => new Promise((resolve,reject) => {
      const n = ++id;
      pending.set(n, m => m.error ? reject(new Error(m.error.message)) : resolve(m.result));
      ws.send(JSON.stringify({id:n,method,params}));
    });
    async function js(expression) {
      const ans = await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      if (ans.exceptionDetails) throw new Error(ans.exceptionDetails.exception?.description || expression);
      return ans.result.value;
    }
    async function intercept({ requestId, request }) {
      if (!request.url.startsWith(cdn)) return send('Fetch.failRequest', { requestId,errorReason:'Aborted' });
      requests.push(request);
      const official = request.url.endsWith('/official.png');
      const body = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh1sAAAAASUVORK5CYII=';
      await send('Fetch.fulfillRequest',{requestId,responseCode:official ? 200 : 404,
        responseHeaders:[{name:'Content-Type',value:'image/png'},{name:'Cache-Control',value:'no-store'}],body:official ? body : ''});
    }
    await send('Network.enable');
    await send('Log.enable');
    await send('Fetch.enable',{patterns:[{urlPattern:'https://*'}]});
    async function navigate(path, ready) {
      await send('Page.navigate',{url:origin+path});
      await until(async () => await js(`document.readyState === 'complete' && (${ready})`).catch(() => false), path);
    }
    async function change(id, value) { await js(`{const el=document.getElementById(${JSON.stringify(id)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));}`); }
    const feed = await (await fetch(`${origin}/api/events/home-feed`)).json();
    assert.ok(feed.events.some(e => e.slug === 'e2e-sold-out'), 'Fixture missing from gated feed');
    assert.equal(feed.events.find(e => e.slug === 'e2e-sold-out').poster_url,cdn+'official.png');
    assert.match((await fetch(origin)).headers.get('content-security-policy'), /img-src 'self' data: https:/);
    try { await navigate('/', 'document.querySelector(".store-card") !== null'); }
    catch (error) { console.error(await js('({url:location.href, status:document.querySelector("#catalogStatus")?.textContent, scripts:[...document.scripts].map(s=>s.src)})')); throw error; }
    assert.equal(await js('document.documentElement.dataset.theme'),'dark');
    async function poster(selector, suffix, external = false) {
      const target = `document.querySelector(${JSON.stringify(selector)})`;
      await js(`${target}.scrollIntoView()`);
      await until(() => js(`${target}.complete && ${target}.naturalWidth > 0 && ${target}.currentSrc.endsWith(${JSON.stringify(suffix)})`), suffix);
      if (external) assert.deepEqual(await js(`[${target}.referrerPolicy,${target}.loading]`), ['no-referrer','lazy']);
    }
    await poster('a[href*="/e2e-sold-out"] img', cdn+'official.png', true);
    await poster('a[href*="/e2e-festival"] img', '/assets/storefront-fallback.svg');
    const links = await js('[...new Set([...document.querySelectorAll("a[href]")].map(a => a.pathname))]');
    for (const path of links) assert.equal((await fetch(origin+path)).status,200,path);
    assert.match(await js('document.querySelector("#spotlight .store-card").getAttribute("href")'), /e2e-sold-out/);
    assert.equal(await js(`!!document.querySelector('a[href*="/e2e-too-soon"]')`),false);
    await change('cityFilter','Bandung');
    assert.deepEqual(await js('[...document.querySelectorAll(".store-card")].map(e=>e.pathname)'),['/events/e2e-festival']);
    await change('dateFilter','month');
    assert.equal(await js('document.querySelectorAll(".store-card").length'),0);
    await change('dateFilter','horizon');
    assert.equal(await js('document.querySelectorAll(".store-card").length'),1);
    await change('cityFilter',''); await change('categoryFilter','festival');
    assert.equal(await js('document.querySelectorAll(".store-card").length'),1);
    await change('categoryFilter',''); await change('sortFilter','price');
    assert.equal(await js('document.querySelector("#catalogGrid .store-card").pathname'),'/events/e2e-festival');
    await js(`{const e=document.querySelector('#searchInput');e.value='storefront arena e2e-concert';e.dispatchEvent(new Event('input'));document.querySelector('#store-search').requestSubmit();}`);
    assert.equal(await js('document.activeElement.id'),'catalogTitle');
    assert.equal(await js('document.querySelectorAll(".store-card").length'),1);
    await poster('.store-card img', '/assets/storefront-fallback.svg');
    assert.ok(requests.some(r => r.url === cdn+'missing.png'));
    await js('document.querySelector("[data-store-theme]").click()');
    await change('storeLanguage','en');
    await until(async () => await js('document.documentElement.lang === "en" && !!document.querySelector(".store-card")').catch(() => false), 'language switch');
    assert.equal(await js('document.documentElement.dataset.theme'),'light');
    for (const width of [375,390,768,1280]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
      await navigate('/?lang=id', 'document.querySelector(".store-card") !== null && document.documentElement.lang === "id"');
      if (width < 768) {
        await js('document.querySelector(".mobile-menu summary").click()');
        assert.equal(await js('document.querySelector(".mobile-menu").open'),true);
        await js('document.querySelector(".mobile-menu summary").click()');
      }
      const layout = () => js(`({overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        small:[...document.querySelectorAll('.store-nav :is(a,button,summary),.store-filters :is(a,select),.store-search :is(input,button),.event-seo-container :is(a,button,select,input:not([type=checkbox])),[data-store-theme]')].filter(e=>e.checkVisibility()&&(Math.round(e.getBoundingClientRect().height)<44||Math.round(e.getBoundingClientRect().width)<44)).map(e=>[e.id||e.textContent,e.getBoundingClientRect().height,e.getBoundingClientRect().width])})`);
      for (const theme of ['light','dark']) {
        assert.equal(await js('document.documentElement.dataset.theme'),theme);
        assert.deepEqual(await layout(),{overflow:0,small:[]},`home ${width} ${theme}`);
        await js('document.querySelector("[data-store-theme]").click()');
      }
      await js('document.querySelector("#spotlight a").click()');
      await until(async () => await js('!!document.querySelector(".event-hero")').catch(() => false), 'event card click');
      await poster('.event-poster img', cdn+'official.png', true);
      for (const theme of ['light','dark']) {
        assert.equal(await js('document.documentElement.dataset.theme'),theme);
        assert.deepEqual(await layout(),{overflow:0,small:[]},`event ${width} ${theme}`);
        await js('document.querySelector("[data-store-theme]").click()');
      }
      console.log(`PASS home + detail at ${width}px in both themes`);
    }
    await navigate('/events/e2e-concert', '!!document.querySelector(".event-poster img")');
    await poster('.event-poster img', '/e2e-concert/poster.svg');
    assert.equal(await js('document.querySelector(".event-poster").dataset.imageStatus'), 'FALLBACK');
    await js('document.querySelector(".event-poster img").dispatchEvent(new Event("error"))');
    await poster('.event-poster img', '/assets/storefront-fallback.svg');
    assert.ok(requests.some(r => r.url === cdn+'official.png'));
    for (const req of requests) assert.ok(!Object.keys(req.headers).some(h => h.toLowerCase() === 'referer'));
    assert.deepEqual(cspErrors, []);
    assert.deepEqual(interceptionErrors, []);
    console.log(`PASS ${links.length} distinct homepage route targets, search, filters, poster fallback, language, menu and persistent theme`);
  } finally {
    ws?.close(); server.close(); chrome.kill();
    await exited.catch(() => {});
    await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:250}).catch(() => {});
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; });
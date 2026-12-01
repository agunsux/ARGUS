'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

process.env.NODE_ENV = 'test';
for (const key of Object.keys(process.env)) if (/DATABASE_URL$|^VERCEL/.test(key)) delete process.env[key];
const app = require('../src/server');
const { adminSession } = require('../test_blog_seo_geo_scheduler');
const { getBlogStore } = require('../src/blog/store');
const { initialPosts } = require('./seed_initial_blog_posts');

async function wait(fn, name) {
  for (let i = 0; i < 180; i++) { const result = await fn(); if (result) return result; await delay(75); }
  throw new Error(`Timeout: ${name}`);
}
async function check(origin, token, slug, width, height) {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'tikum-blog-cdp-'));
  let chrome, socket;
  try {
    chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new','--no-first-run','--disable-background-networking','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'], { stdio:'ignore' });
    let launchError; chrome.once('error', e => { launchError = e; });
    const port = await wait(async () => {
      if (launchError) throw launchError;
      return fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8').then(text => text.split('\n')[0], () => null);
    }, 'Chrome DevTools');
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
    socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open',resolve,{ once:true }); socket.addEventListener('error',reject,{ once:true }); });
    const pending = new Map(), consoleErrors = [], exceptions = [];
    let seq = 0;
    socket.addEventListener('message', ({data}) => {
      const message = JSON.parse(data);
      pending.get(message.id)?.(message);
      const p = message.params;
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
      if (message.method === 'Runtime.consoleAPICalled' && p.type === 'error') consoleErrors.push(p.args.map(a => a.value || a.description).join(' '));
      if (message.method === 'Log.entryAdded' && p.entry.level === 'error') consoleErrors.push(p.entry.text);
    });
    const send = (method, params = {}) => new Promise((resolve,reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 5000);
      pending.set(id, m => { clearTimeout(timer); pending.delete(id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); });
      socket.send(JSON.stringify({id,method,params}));
    });
    for (const domain of ['Page','Runtime','Log','Network']) await send(`${domain}.enable`);
    await send('Emulation.setDeviceMetricsOverride', { width,height,deviceScaleFactor:1,mobile:width<500 });
    await send('Network.setCookie', { name:'session_token', value:token, url:origin, httpOnly:true, sameSite:'Strict' });
    const evalValue = async expression => (await send('Runtime.evaluate',{expression,returnByValue:true})).result.value;
    for (const route of ['/blog',`/blog/${slug}`,'/admin?tab=blog-studio']) {
      consoleErrors.length = 0; exceptions.length = 0;
      await send('Page.navigate',{url:origin+route});
      await wait(() => evalValue(`location.href === ${JSON.stringify(origin+route)} && document.readyState === 'complete'`),route);
      if (route.startsWith('/admin')) {
        await wait(() => evalValue(`!document.querySelector('#viewBlogStudio').hidden && !!document.querySelector('#studio-queue tr')`), 'Studio data');
        await evalValue(`document.querySelector('#studio-editor [name=title]').value='Di era digital'; document.querySelector('#studio-editor [name=title]').dispatchEvent(new Event('input',{bubbles:true}));`);
        await wait(() => evalValue(`document.querySelector('#studio-audit').textContent.includes('di era digital')`),'live audit');
      } else if (route !== '/blog') {
        assert(await evalValue(`!!document.querySelector('article h1') && !!document.querySelector('details summary')`));
        await evalValue(`document.querySelector('details summary').click()`);
        assert(await evalValue(`document.querySelector('details').open`));
      }
      const result = await evalValue(`({ overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), brokenImages: [...document.images].filter(i=>i.complete && !i.naturalWidth).length })`);
      assert.deepEqual({ ...result, consoleErrors, exceptions }, { overflow:0, brokenImages:0, consoleErrors:[], exceptions:[] }, `${width}x${height} ${route}`);
      console.log(`[PASS] ${width}x${height} ${route}: 0 console errors, 0 exceptions, 0px overflow, 0 broken images`);
    }
  } finally {
    socket?.close();
    if (chrome?.pid) {
      if (process.platform === 'win32') spawnSync('taskkill.exe',['/PID',String(chrome.pid),'/T','/F'],{ stdio:'ignore',timeout:3000 });
      else chrome.kill();
    }
    await fs.rm(profile,{ recursive:true,force:true,maxRetries:10,retryDelay:150 });
  }
}
async function main() {
  const seeds = await initialPosts();
  await getBlogStore().batch(seeds,{seed:true});
  const server = app.listen(0,'127.0.0.1');
  try {
    await new Promise((ok,fail)=>{server.once('listening',ok);server.once('error',fail);});
    const token = adminSession(), origin = `http://127.0.0.1:${server.address().port}`;
    for (const [width,height] of [[1366,768],[375,812]]) await check(origin,token,seeds[0].slug,width,height);
  } finally { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
}
main().then(()=>process.exit(0),err=>{ console.error(err);process.exit(1); });
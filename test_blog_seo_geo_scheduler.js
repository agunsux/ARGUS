'use strict';
process.env.NODE_ENV = 'test';
const assert = require('node:assert/strict');
const app = require('./src/server');
const { adminSecurityStore } = require('./src/storage/AdminSecurityStore');
const { SessionStore } = require('./src/services/sessionStore');
const { GeoSeoScorer } = require('./src/blog/GeoSeoScorer');
const { initialPosts } = require('./scripts/seed_initial_blog_posts');
const { validate, getBlogStore } = require('./src/blog/store');

function adminSession() {
  const user = { id: 'admin-1', email: 'admin@tikum.app', name: 'Editorial QA', role: 'ADMIN', status: 'ACTIVE' };
  const { session_token: token } = SessionStore.createSession({ userId: user.id, role: 'admin' });
  adminSecurityStore.registerTestSession(token, user);
  return token;
}
async function main() {
  const fs = require('node:fs');
  for (const route of ['sitemap.xml', 'robots.txt']) assert(!fs.existsSync(require('node:path').join(__dirname, 'public', route)), `Static ${route} would shadow Vercel SSR`);
  const seeds = await initialPosts(new Date('2026-12-01T02:00:00+07:00'));
  assert.equal(seeds[2].scheduled_publish_at, '2026-12-04T02:00:00.000Z');
  assert.equal(seeds[3].scheduled_publish_at, '2026-12-08T02:00:00.000Z');
  for (const post of seeds) {
    const a = validate(post).geo_audit_json;
    assert(a.geo_score >= 85 && a.word_count > 700 && a.slop_hits.length === 0, JSON.stringify(a));
  }
  const scored = post => GeoSeoScorer.evaluate({ ...post, updated_at: '2026-12-01T00:00:00Z' });
  const score = scored(seeds[0]).geo_score;
  const slop = scored({ ...seeds[0], title: `${seeds[0].title} Di Era Digital. Selain itu, selain itu, selain itu,` });
  assert.deepEqual(slop.slop_hits.map(x => x.phrase), ['di era digital', 'selain itu,']);
  assert.equal(slop.geo_score, score - 15);
  assert.equal(scored({ ...seeds[0], title: 'Selain itu, selain itu, lebih lanjut,' }).slop_hits.length, 0);
  console.log('[PASS] Editorial scorer, recurrence thresholds, four seed audits and WIB calendar');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const token = adminSession();
  async function request(path, status, { method = 'GET', data, auth, otherOrigin, bearer } = {}) {
    const response = await fetch(origin + path, { method, headers: { origin: otherOrigin || origin,
      ...(auth || bearer ? { authorization: `Bearer ${auth ? token : bearer}` } : {}), ...(data ? { 'content-type': 'application/json' } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
    const text = await response.text();
    assert.equal(response.status, status, `${method} ${path}: ${text.slice(0, 200)}`);
    return { text, headers: response.headers, json: () => JSON.parse(text) };
  }
  const admin = '/api/admin/blog';
  const cron = '/api/cron/publish-scheduled-blogs';
  try {
    for (const [p,m] of [['/overview','GET'],['/posts','GET'],['/posts','POST'],['/posts/abc','PUT'],['/posts/abc/preview','GET'],['/import-batch','POST'],['/run-publisher','POST']]) await request(admin+p, 401, { method:m });
    await request(admin+'/posts', 403, { method:'POST', auth:true, otherOrigin:'https://not-the-app.invalid', data: seeds[0] });
    const future = new Date(Date.now() + 86400000).toISOString(), due = new Date(Date.now() - 1000).toISOString();
    const [post, draft, duePost] = await Promise.all([
      { ...seeds[0], body_markdown: `${seeds[0].body_markdown}\n\n<script>alert(42)</script> [unsafe](javascript:alert)` },
      { ...seeds[1], status:'DRAFT' }, { ...seeds[2], scheduled_publish_at:due }
    ].map(data => request(admin+'/posts', 201, { method:'POST', data, auth:true }).then(r => r.json().post)));
    const upcoming = { ...seeds[3], scheduled_publish_at:future };
    const payload = { dryRun:true, posts:[upcoming] };
    const dry = await request(admin+'/import-batch', 200, { method:'POST', data:payload, auth:true });
    assert.deepEqual(dry.json().posts[0].geo_audit_json.slop_hits, []);
    assert.equal(await getBlogStore().lookupSlug(upcoming.slug).then(r => r.exists), false);
    await request(admin+'/import-batch', 409, { method:'POST', data:{ ...payload, posts:[upcoming,upcoming] }, auth:true });
    await request(admin+'/import-batch', 201, { method:'POST', data:{ ...payload,dryRun:false }, auth:true });
    await request(admin+'/import-batch', 409, { method:'POST', data:payload, auth:true });
    for (const slug of [draft.slug, upcoming.slug, 'not-a-real-editorial']) await request(`/blog/${slug}?preview=1`, 404);
    const preview = await request(`${admin}/posts/${draft.id}/preview`, 200, { auth:true });
    assert.match(preview.headers.get('x-robots-tag'), /noindex/);
    for (const p of [post, duePost]) {
      const { text } = await request(`/blog/${p.slug}`, 200);
      const schemas = [...text.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)].map(m => JSON.parse(m[1])['@type']);
      assert.deepEqual(schemas, ['BlogPosting','BreadcrumbList','FAQPage']);
      assert(text.includes(`rel="canonical" href="https://tikum.app/blog/${p.slug}"`));
      assert.match(text, /Ringkasan Cepat/); assert.match(text, /Catatan Redaksi/);
      assert.doesNotMatch(text, /<script>alert|href="javascript:|\bargus\b/i);
    }
    const index = await request('/blog?category=PRICE_GUIDE&q=Harga&lang=th', 200);
    assert.match(index.text, /lang="th"/); assert(index.text.includes(post.slug)); assert(!index.text.includes(duePost.slug));
    for (const p of ['/llms.txt','/llms-full.txt','/blog/rss.xml','/sitemap.xml','/robots.txt']) {
      const { text, headers } = await request(p, 200);
      assert.doesNotMatch(text, /\bargus\b/i);
      if (p !== '/robots.txt') { assert(text.includes(duePost.slug), p); assert(!text.includes(upcoming.slug), p); assert(!text.includes(draft.slug), p); }
      else { assert.match(text, /OAI-SearchBot/); assert.match(text, /Disallow: \/api\/cron\//); }
      if (p.endsWith('rss.xml')) assert.match(headers.get('content-type'), /^application\/rss\+xml; charset=utf-8/i);
    }
    delete process.env.CRON_SECRET;
    await request(cron, 401);
    process.env.CRON_SECRET = 'fixture-blog-cron-12345';
    await request(cron, 401, { bearer:'incorrect' });
    for (const n of [1,0]) assert.equal((await request(cron, 200, { bearer:process.env.CRON_SECRET })).json().run.published_count,n);
    assert.equal((await getBlogStore().get(duePost.id)).published_at, due);
    await request(`${admin}/posts/${draft.id}`, 200, { method:'PUT', data:{ status:'SCHEDULED', scheduled_publish_at:due }, auth:true });
    assert.equal((await request(admin+'/run-publisher', 200, { method:'POST',auth:true })).json().run.trigger_source, 'ADMIN_MANUAL');
    await request(`${admin}/posts/${post.id}`, 200, { method:'PUT', data:{ status:'ARCHIVED' }, auth:true });
    await request(`/blog/${post.slug}`,404);
    const overview = (await request(admin+'/overview',200,{ auth:true })).json();
    assert.equal(overview.published, 2); assert.equal(overview.runs.length,3);
    assert(Object.values(overview.endpoints).every(status => status === 200));
    console.log('[PASS] Real HTTP SSR, feeds, admin identity/origin/CRUD/import, cron idempotence and publisher logs (isolated store)');
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
if (require.main === module) main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
module.exports = { adminSession };
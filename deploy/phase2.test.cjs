const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { once } = require('node:events');

// Dedicated test process; never inherit DB, Storage, or payment credentials.
for (const key of Object.keys(process.env)) {
  if (/DATABASE_URL|^(VERCEL|EVIDENCE_|ARGUS_|ENABLE_|PAYMENT_|MARKETPLACE_MODE|TRUST_PROXY)/.test(key)) delete process.env[key];
}
Object.assign(process.env, { NODE_ENV: 'test', MARKETPLACE_MODE: 'PRELAUNCH_LISTING_ONLY',
  ENABLE_INTERNAL_SCHEDULER: 'false', ARGUS_REAL_SOURCE_SEED: 'false', ENABLE_DEMO_SEEDING: 'false' });

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}`;
}

const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');
function multipart({ count = 1, bytes = png, name = 'synthetic.png', type = 'image/png' } = {}) {
  const body = new FormData();
  for (let i = 0; i < count; i++) body.append('proof', new Blob([bytes], { type }), name);
  return body;
}

test('private evidence: authenticated upload, validation and read after clearing legacy cache', async t => {
  const objects = new Map();
  const storage = await listen(t, http.createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer mock-only') return res.writeHead(401).end();
    if (req.method === 'POST' && req.url.startsWith('/storage/v1/object/test-private/')) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      objects.set(req.url.split('/test-private/')[1], Buffer.concat(chunks));
      return res.writeHead(200).end();
    }
    const key = req.url.split('/test-private/')[1];
    if (req.method === 'GET' && req.url.startsWith('/storage/v1/object/authenticated/') && objects.has(key)) return res.end(objects.get(key));
    res.writeHead(404).end();
  }));
  Object.assign(process.env, { EVIDENCE_STORAGE_URL: storage, EVIDENCE_STORAGE_KEY: 'mock-only',
    EVIDENCE_STORAGE_BUCKET: 'test-private', EVIDENCE_STORAGE_LOCAL_MOCK: 'true' });
  const { uploadEvidence, FILE_LIMIT } = require('../src/verification/privateEvidence');
  const { createEvidenceBundle, verifyBundleIntegrity } = require('../src/verification/evidence');
  const { state } = require('../src/database');
  const app = express();
  app.use(express.json());
  // Test identities injected only into a local harness, never the application server.
  app.use((req, res, next) => {
    const id = req.get('x-test-identity');
    if (id) req.user = { id, role: 'seller', status: id === 'suspended' ? 'SUSPENDED' : 'ACTIVE' };
    next();
  });
  app.post('/store', uploadEvidence, async (req, res) => {
    res.json(await createEvidenceBundle('temp-synthetic', req.user.id, req.files));
  });
  app.use('/api/mvp', require('../src/api/mvpRouter'));
  const url = await listen(t, http.createServer(app));
  const owner = { 'x-test-identity': 'seller-a' };
  const post = (body, headers = owner) => fetch(`${url}/store`, { method: 'POST', body, headers });
  assert.equal((await post(multipart(), {})).status, 401);
  assert.equal((await post(multipart(), { 'x-test-identity': 'suspended' })).status, 403);
  assert.equal((await post(multipart({ count: 6 }))).status, 413);
  assert.equal((await post(multipart({ bytes: Buffer.alloc(FILE_LIMIT + 1) }))).status, 413);
  assert.equal((await post(multipart({ name: 'wrong.pdf' }))).status, 415);
  assert.equal((await post(multipart({ bytes: Buffer.from('not png') }))).status, 415);
  assert.equal(objects.size, 0);
  const upload = await post(multipart({ name: '../safe.png' }));
  assert.equal(upload.status, 200);
  const bundle = await upload.json();
  assert.equal(bundle.files[0].originalname, 'safe.png');
  assert.equal(bundle.files[0].objectKey, undefined);
  assert.equal(objects.size, 2);
  assert.notDeepEqual(objects.get(`v1/${bundle.id}/0.enc`), png);
  state.evidence_bundles = state.evidence_bundles.filter(item => item.id !== bundle.id);
  assert.equal((await verifyBundleIntegrity(bundle.id)).verified, true);
  const file = `${url}/api/mvp/evidence/${bundle.id}/file`;
  assert.equal((await fetch(file)).status, 401);
  assert.equal((await fetch(file, { headers: { 'x-test-identity': 'seller-b' } })).status, 403);
  const signed = await fetch(`${url}/api/mvp/evidence/signed-url`, { method: 'POST',
    headers: { ...owner, 'content-type': 'application/json' }, body: JSON.stringify({ evidenceId: bundle.id }) });
  assert.equal(signed.status, 200);
  const { signedUrl } = await signed.json();
  assert.equal((await fetch(`${url}${signedUrl}`)).status, 401);
  assert.equal((await fetch(`${url}${signedUrl}`, { headers: { 'x-test-identity': 'seller-b' } })).status, 403);
  const download = await fetch(`${url}${signedUrl}`, { headers: owner });
  assert.equal(download.status, 200);
  assert.match(download.headers.get('cache-control'), /no-store/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
});

test('readiness probes SELECT 1, reports degraded on timeout and does not leak DB details', async t => {
  const { createReadiness } = require('../src/observability/readiness');
  const app = express();
  let queries = 0;
  app.get('/ok', createReadiness({ connectionString: 'mock', createPool: () => ({
    on() {}, async connect() { return { async query(sql) { assert.equal(sql, 'SELECT 1'); queries++; }, release() {} }; }
  }) }));
  app.get('/timeout', createReadiness({ connectionString: 'mock', timeoutMs: 50,
    createPool: () => ({ on() {}, connect: () => new Promise(() => {}) }) }));
  const url = await listen(t, http.createServer(app));
  const ok = await fetch(`${url}/ok`);
  assert.equal(ok.status, 200);
  assert.equal(queries, 1);
  assert.deepEqual(Object.keys(await ok.json()).sort(), ['mode', 'status', 'timestamp']);
  const degraded = await fetch(`${url}/timeout`);
  assert.equal(degraded.status, 503);
  assert.equal((await degraded.json()).status, 'degraded');
});

test('proxy hop boundary and scheduler off by default', async t => {
  const { proxyHops } = require('../src/config/reverseProxy');
  const { startInternalScheduler } = require('../src/jobs/internalScheduler');
  assert.equal(proxyHops({}), 0);
  assert.throws(() => proxyHops({ TRUST_PROXY: 'true' }));
  assert.equal(await startInternalScheduler(), undefined);
  const app = express();
  app.set('trust proxy', proxyHops({ TRUST_PROXY: '1' }));
  app.get('/', (req, res) => res.json({ ip: req.ip }));
  const url = await listen(t, http.createServer(app));
  const result = await fetch(url, { headers: { 'X-Forwarded-For': '192.0.2.1, 198.51.100.1' } });
  assert.equal((await result.json()).ip, '198.51.100.1');
});

test('real Express app leaves uploads unavailable and reports liveness without a PostgreSQL target', async t => {
  const url = await listen(t, http.createServer(require('../src/server')));
  assert.equal((await fetch(`${url}/uploads/synthetic.png`)).status, 404);
  assert.equal((await fetch(`${url}/health`)).status, 200);
  const readiness = await fetch(`${url}/api/health`);
  assert.equal(readiness.status, 503);
  assert.equal((await readiness.json()).mode, 'PRELAUNCH_LISTING_ONLY');
});
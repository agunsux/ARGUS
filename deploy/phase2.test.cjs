const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { once } = require('node:events');

// Dedicated test process; never inherit DB, Storage, or payment credentials.
for (const key of Object.keys(process.env)) {
  if (/DATABASE_URL|^(ADMIN_|VERCEL|EVIDENCE_|ARGUS_|ENABLE_|PAYMENT_|MARKETPLACE_MODE|TRUST_PROXY)/.test(key)) delete process.env[key];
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
    if (id) req.user = { id, role: id.startsWith('pic-') ? 'pic' : id.startsWith('buyer-') ? 'buyer' : 'seller',
      status: id === 'suspended' ? 'SUSPENDED' : 'ACTIVE' };
    if (id?.startsWith('admin-')) {
      Object.assign(req.user, { email: 'admin@tikum.app', role: 'ADMIN' });
      req.adminAuthenticated = id === 'admin-verified';
    }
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

  const repositories = require('../src/storage');
  const originalMoney = repositories.getMoneyRepository();
  const originalMarket = repositories.getMarketplaceRepository();
  const originalUsers = repositories.getUserRepository();
  t.after(() => {
    repositories.setMoneyRepository(originalMoney);
    repositories.setMarketplaceRepository(originalMarket);
    repositories.setUserRepository(originalUsers);
    delete process.env.VERCEL;
  });
  repositories.setMoneyRepository({
    async getOrderById(id) { return id === 'order-a' ? { buyer_id: 'buyer-a', seller_id: 'seller-a', canonical_event_id: 'event-a' } : null; },
    async getDisputeById(id) { return id === 'dispute-a' ? { order_id: 'order-a' } : null; }
  });
  repositories.setMarketplaceRepository({ async getTicketById(id) {
    return id === 'ticket-legacy' ? { current_owner_id: 'seller-a' } : null;
  }, async listPicAssignments() {
    return [{ event_id: 'event-a', pic_user_id: 'pic-a', status: 'ACTIVE', event_date: new Date().toISOString().slice(0, 10) },
      { event_id: 'event-a', pic_user_id: 'pic-expired', status: 'ACTIVE', event_date: '2000-01-01' }];
  } });
  const synthetic = [{ buffer: png, size: png.length, originalname: 'proof.png', mimetype: 'image/png' }];
  for (const subject of ['ticket-order-a', 'gate-order-a', 'dispute-dispute-a']) {
    const saved = await createEvidenceBundle(subject, 'pic-a', synthetic);
    state.evidence_bundles = state.evidence_bundles.filter(item => item.id !== saved.id);
    const endpoint = `${url}/api/mvp/evidence/${saved.id}/file`;
    for (const [id, status] of [['pic-a', 200], ['pic-b', 403], ['pic-expired', 403],
      ['buyer-a', 200], ['buyer-b', 403], ['seller-a', 200], ['seller-b', 403],
      ['admin-verified', 200], ['admin-unverified', 403]]) {
      assert.equal((await fetch(endpoint, { headers: { 'x-test-identity': id } })).status, status, `${subject}: ${id}`);
    }
    const wrongOrder = await fetch(`${url}/api/mvp/evidence/signed-url`, { method: 'POST',
      headers: { ...owner, 'content-type': 'application/json' },
      body: JSON.stringify({ evidenceId: saved.id, orderId: 'different-order' }) });
    assert.equal(wrongOrder.status, 403);
  }
  const legacyDir = await require('node:fs/promises').mkdtemp(require('node:path').join(require('node:os').tmpdir(), 'tikum-legacy-'));
  process.env.EVIDENCE_LEGACY_DIR = legacyDir;
  t.after(async () => {
    delete process.env.EVIDENCE_LEGACY_DIR;
    await require('node:fs/promises').rm(legacyDir, { recursive: true });
  });
  const legacyFile = require('node:path').join(legacyDir, 'legacy.png');
  const outsideFile = __filename;
  await require('node:fs/promises').writeFile(legacyFile, png);
  state.evidence_bundles.push({ id: 'phase2-legacy', ticket_id: 'ticket-legacy', uploader_id: 'seller-a',
    files_json: JSON.stringify([legacyFile, outsideFile, `${legacyFile}.missing`].map(path => ({ path, mimetype: 'image/png' }))) });
  const legacy = `${url}/api/mvp/evidence/phase2-legacy/file`;
  assert.deepEqual(Buffer.from(await (await fetch(legacy, { headers: owner })).arrayBuffer()), png);
  assert.equal((await fetch(legacy, { headers: { 'x-test-identity': 'seller-b' } })).status, 403);
  for (const index of [1, 2]) {
    const response = await fetch(`${legacy}/${index}`, { headers: owner });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { code: 'EVIDENCE_FILE_NOT_FOUND' });
  }

  // Real Vercel entry point and normal authentication middleware, with a local repository double.
  repositories.setUserRepository({ async ensureInitialized() {}, async listUsers() { return []; },
    async getSessionByTokenHash(token) {
      return token === 'synthetic-seller-session' ? {
        user: { id: 'seller-a', status: 'ACTIVE', role: 'SELLER' }, session: { revoked: false }
      } : null;
    }
  });
  process.env.VERCEL = '1';
  const entry = await listen(t, http.createServer(require('../api/index')));
  const auth = { Authorization: 'Bearer synthetic-seller-session' };
  const fromVps = await fetch(`${entry}/api/mvp/evidence/${bundle.id}/file`, { headers: auth });
  assert.equal(fromVps.status, 200);
  assert.deepEqual(Buffer.from(await fromVps.arrayBuffer()), png);
  const { ListingService: listingService } = require('../src/services/listingService');
  const originalCreateListing = listingService.createListing;
  t.after(() => { listingService.createListing = originalCreateListing; });
  listingService.createListing = async ({ evidenceBundleId }) => ({ listing: { evidence_bundle_id: evidenceBundleId } });
  for (const route of ['listings', 'seller/listing']) {
    const body = multipart();
    body.append('isDraft', 'true');
    body.append('eventId', 'synthetic-event');
    body.append('fulfillmentType', 'SELLER_MANAGED');
    const uploaded = await fetch(`${entry}/api/mvp/${route}`, { method: 'POST', headers: auth, body });
    const payload = await uploaded.json();
    assert.equal(uploaded.status, 201, JSON.stringify(payload));
    const id = payload.listing.evidence_bundle_id;
    assert.ok(id);
    state.evidence_bundles = state.evidence_bundles.filter(item => item.id !== id);
    const readBack = await fetch(`${url}/api/mvp/evidence/${id}/file`, { headers: owner });
    assert.equal(readBack.status, 200);
    assert.deepEqual(Buffer.from(await readBack.arrayBuffer()), png);
  }
  delete process.env.VERCEL;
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

test('all pg.Pool instances attach idle error listeners and handle 57P01 without crashing', async t => {
  const { Pool } = require('pg');
  const { PostgresUserRepository } = require('../src/storage/PostgresUserRepository');
  const { PostgresMarketplaceRepository } = require('../src/storage/PostgresMarketplaceRepository');
  const { PostgresMoneyRepository } = require('../src/storage/PostgresMoneyRepository');
  const { PostgresCatalogRepository } = require('../src/discovery/repository/PostgresCatalogRepository');
  const { DemandCaptureService } = require('../src/discovery/DemandCaptureService');
  const { createConfiguredPool } = require('../src/storage/connectionPool');

  const originalConnect = Pool.prototype.connect;
  const originalQuery = Pool.prototype.query;
  const originalDbUrl = process.env.DATABASE_URL;
  const observedPools = new Set();
  const syntheticError = Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' });

  t.after(async () => {
    Pool.prototype.connect = originalConnect;
    Pool.prototype.query = originalQuery;
    if (originalDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDbUrl;
    for (const pool of observedPools) {
      await pool.end().catch(() => {});
    }
  });

  function captureAndAbort() {
    observedPools.add(this);
    assert.ok(this.listenerCount('error') >= 1, 'pool must register an error listener before I/O');
    assert.doesNotThrow(() => this.emit('error', syntheticError));
    return Promise.reject(new Error('synthetic-abort-after-pool-check'));
  }

  Pool.prototype.connect = captureAndAbort;
  Pool.prototype.query = captureAndAbort;

  const conn = 'postgresql://smoke:synthetic-local-only@isolated-db:5432/smoke?sslmode=disable';
  const userRepo = new PostgresUserRepository({ connectionString: conn });
  const marketRepo = new PostgresMarketplaceRepository({ connectionString: conn });
  const moneyRepo = new PostgresMoneyRepository({ connectionString: conn });
  const catalogRepo = new PostgresCatalogRepository({ connectionString: conn, skipMigrations: true });

  await Promise.all([
    userRepo.init(),
    marketRepo.init(),
    moneyRepo.init(),
    catalogRepo.init()
  ]);
  assert.equal(observedPools.size, 4, 'all 4 repository pools should be inspected');

  process.env.DATABASE_URL = conn;
  const demandService = new DemandCaptureService();
  const demandPool = demandService.getPool();
  assert.ok(demandPool, 'DemandCaptureService.getPool() should return a pool');
  observedPools.add(demandPool);
  assert.ok(demandPool.listenerCount('error') >= 1, 'DemandCaptureService pool must register an error listener');
  assert.doesNotThrow(() => demandPool.emit('error', syntheticError));

  const sharedPool = createConfiguredPool(conn);
  assert.ok(sharedPool, 'createConfiguredPool should return a pool');
  observedPools.add(sharedPool);
  assert.ok(sharedPool.listenerCount('error') >= 1, 'SharedPool must register an error listener');
  assert.doesNotThrow(() => sharedPool.emit('error', syntheticError));
});

test('connectionPool respects sslmode=disable for local/container DBs and preserves SSL for production', async t => {
  const { normalizeConnectionString, createConfiguredPool } = require('../src/storage/connectionPool');

  const smokeUrl = 'postgresql://smoke:synthetic-local-only@isolated-db:5432/smoke?sslmode=disable';
  const normalizedSmoke = normalizeConnectionString(smokeUrl);
  assert.match(normalizedSmoke, /sslmode=disable/);
  const smokePool = createConfiguredPool(smokeUrl);
  t.after(() => smokePool.end().catch(() => {}));
  assert.equal(smokePool.options.ssl, false);

  const prodUrl = 'postgresql://user:pass@ep-prod.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';
  const normalizedProd = normalizeConnectionString(prodUrl);
  assert.doesNotMatch(normalizedProd, /channel_binding=/);
  assert.doesNotMatch(normalizedProd, /sslmode=/);
  const prodPool = createConfiguredPool(prodUrl);
  t.after(() => prodPool.end().catch(() => {}));
  assert.deepEqual(prodPool.options.ssl, { rejectUnauthorized: false });
});

test('/sitemap.xml falls back gracefully to static snapshot when blog_posts query fails', async t => {
  const { createPublicRouter } = require('../src/blog/blogRouter');
  const failingStore = {
    async publicList() {
      throw Object.assign(new Error('relation "public.blog_posts" does not exist'), { code: '42P01' });
    }
  };
  const app = express();
  app.use(createPublicRouter(failingStore));
  const url = await listen(t, http.createServer(app));

  const getRes = await fetch(`${url}/sitemap.xml`);
  assert.equal(getRes.status, 200);
  assert.match(getRes.headers.get('content-type') || '', /application\/xml/i);
  const body = await getRes.text();
  assert.match(body, /<urlset\b/);
  assert.match(body, /https:\/\/tikum\.app\//);

  const headRes = await fetch(`${url}/sitemap.xml`, { method: 'HEAD' });
  assert.equal(headRes.status, 200);
  assert.match(headRes.headers.get('content-type') || '', /application\/xml/i);
});
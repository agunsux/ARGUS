const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createReadiness } = require('./src/observability/readiness');

async function run(handler) {
  const result = {};
  const res = {
    set(key, value) { result[key] = value; return this; },
    status(code) { result.code = code; return this; },
    json(body) { result.body = body; return this; },
  };
  await handler({}, res);
  return result;
}

test('readiness remains uncached, with the production connection and total timeout budgets', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let completeConnect;
  let connects = 0;
  let releases = 0;
  const handler = createReadiness({ connectionString: 'postgres://fixture.invalid/test', createPool(options) {
    assert.equal(options.connectionTimeoutMillis, 1500);
    assert.equal(options.idleTimeoutMillis, 5000);
    assert.equal(options.query_timeout, 850);
    return { on() {}, connect() { connects++; return new Promise(resolve => { completeConnect = resolve; }); } };
  } });
  const first = run(handler);
  const second = run(handler);
  await Promise.resolve();
  assert.equal(connects, 1);
  t.mock.timers.tick(1600);
  completeConnect({ async query(sql) { assert.equal(sql, 'SELECT 1'); }, release() { releases++; } });
  for (const result of await Promise.all([first, second])) {
    assert.equal(result.code, 200);
    assert.equal(result['Cache-Control'], 'no-store');
    assert.equal(result.body.status, 'ok');
  }
  assert.equal(releases, 1);

  let resolved = false;
  const timed = run(handler).then(result => { resolved = true; return result; });
  await Promise.resolve();
  assert.equal(connects, 2);
  t.mock.timers.tick(2399);
  await Promise.resolve();
  assert.equal(resolved, false);
  t.mock.timers.tick(1);
  const result = await timed;
  assert.equal(result.code, 503);
  assert.equal(result['Cache-Control'], 'no-store');
  assert.equal(result.body.status, 'degraded');
  completeConnect({ async query() {}, release() {} });
});

test('readiness cannot pass when database initialization failed', async () => {
  const result = await run(createReadiness({ connectionString: 'postgres://fixture.invalid/test',
    initialized: Promise.resolve(false), createPool: () => assert.fail('must not connect') }));
  assert.equal(result.code, 503);
  assert.equal(result.body.status, 'degraded');
});
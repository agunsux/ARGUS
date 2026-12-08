const { Pool } = require('pg');
const { getMarketplaceMode } = require('../config/marketplaceMode');

function createReadiness({ connectionString = process.env.TARGET_DATABASE_URL || process.env.DATABASE_URL,
  initialized = Promise.resolve(true), createPool = options => new Pool(options), timeoutMs = 2400 } = {}) {
  let pool;
  let pending;
  async function check() {
    if (!connectionString || !await initialized) return false;
    if (!pool) {
      pool = createPool({ connectionString, max: 1, idleTimeoutMillis: 5000,
        allowExitOnIdle: true, connectionTimeoutMillis: 1500, query_timeout: 850 });
      pool.on('error', () => {});
    }
    const client = await pool.connect();
    try {
      await client.query('SELECT 1');
      client.release();
      return true;
    } catch (error) {
      client.release(error);
      return false;
    }
  }
  async function handler(req, res) {
    pending ||= check().catch(() => false).finally(() => { pending = undefined; });
    let timer;
    const ok = await Promise.race([pending, new Promise(resolve => { timer = setTimeout(resolve, timeoutMs, false); })]);
    clearTimeout(timer);
    res.set('Cache-Control', 'no-store').status(ok ? 200 : 503)
      .json({ status: ok ? 'ok' : 'degraded', mode: getMarketplaceMode(), timestamp: new Date().toISOString() });
  }
  return handler;
}

module.exports = { createReadiness };
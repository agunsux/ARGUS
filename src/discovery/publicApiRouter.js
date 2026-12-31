'use strict';

/**
 * Public Read-Only Event API Router (/api/public/*)
 *
 * Strictly GET/HEAD only, cached, CORS-open for read-only discovery,
 * allowlist-projected with zero PII or internal fields.
 */

const express = require('express');
const { canonicalRegistry } = require('./CanonicalEventRegistry');
const { ensureCatalogHydrated } = require('./ensureCatalogHydrated');
const {
  getPublicEvents,
  getPublicEventBySlug,
  getPublicCities,
  buildOpenApiSpec,
  toWibIso
} = require('./publicCatalogProjection');

const PUBLIC_CACHE_HEADER = 'public, s-maxage=300, stale-while-revalidate=600';

function createPublicApiRouter(options = {}) {
  const router = express.Router();
  const getEventsOverride = typeof options.getEvents === 'function' ? options.getEvents : null;

  // Reject all non-read-only methods explicitly
  router.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD, OPTIONS');
      return res.status(405).json({ error: 'Method Not Allowed. Public API is strictly read-only.', code: 'METHOD_NOT_ALLOWED' });
    }
    next();
  });

  // Hydrate catalog when running against Postgres (skip when mock fixture supplied)
  router.use(async (req, res, next) => {
    if (getEventsOverride) return next();
    const needsHydration = canonicalRegistry.getAllEvents().length === 0 ||
      (!canonicalRegistry._hydratedFromRepo && Boolean(process.env.TARGET_DATABASE_URL || process.env.DATABASE_URL) && process.env.NODE_ENV !== 'test');
    if (needsHydration) {
      try { await ensureCatalogHydrated(); } catch (_) {}
    }
    next();
  });

  const resolveEvents = () => (getEventsOverride ? getEventsOverride() : null);

  router.get('/events', (req, res) => {
    res.setHeader('Cache-Control', PUBLIC_CACHE_HEADER);
    const payload = getPublicEvents(req.query, { events: resolveEvents() });
    res.json(payload);
  });

  router.get('/events/:slug', (req, res) => {
    res.setHeader('Cache-Control', PUBLIC_CACHE_HEADER);
    const event = getPublicEventBySlug(req.params.slug, { events: resolveEvents() });
    if (!event) {
      return res.status(404).json({ error: 'Event not found', code: 'NOT_FOUND' });
    }
    res.json({
      source: 'tikum.app',
      generated_at: toWibIso(new Date()),
      event
    });
  });

  router.get('/cities', (req, res) => {
    res.setHeader('Cache-Control', PUBLIC_CACHE_HEADER);
    res.json(getPublicCities({ events: resolveEvents() }));
  });

  router.get('/openapi.json', (req, res) => {
    res.setHeader('Cache-Control', PUBLIC_CACHE_HEADER);
    res.json(buildOpenApiSpec());
  });

  return router;
}

module.exports = createPublicApiRouter();
module.exports.createPublicApiRouter = createPublicApiRouter;

'use strict';

const PRIVATE_NO_STORE = 'private, no-store, max-age=0';
const IMMUTABLE_ASSET_CACHE = 'public, max-age=31536000, immutable';
const SEO_FEED_CACHE = 'public, s-maxage=1800, stale-while-revalidate=86400';
const PUBLIC_SSR_CACHE = 'public, s-maxage=300, stale-while-revalidate=1800';
const PUBLIC_BLOG_CACHE = 'public, s-maxage=600, stale-while-revalidate=3600';
const PUBLIC_READ_API_SHORT = 'public, s-maxage=300, stale-while-revalidate=1800';
const PUBLIC_READ_API_MEDIUM = 'public, s-maxage=600, stale-while-revalidate=3600';
const PUBLIC_READ_API_LONG = 'public, s-maxage=1800, stale-while-revalidate=86400';

const SESSION_COOKIE_PATTERN = /(?:^|;\s*)(?:session_token|admin_session|tikum_session)=/i;

const PRIVATE_EXACT_OR_PREFIXES = [
  '/admin',
  '/app',
  '/buyer-dashboard.html',
  '/seller-dashboard.html',
  '/profile',
  '/account',
  '/pay',
  '/deal',
  '/offers',
  '/track',
  '/login',
  '/signup',
  '/register',
  '/create',
  '/verify-email',
  '/uploads',
  '/health',
  '/api/admin',
  '/api/cron',
  '/api/v1/payments',
  '/webhooks',
  '/api/auth',
  '/api/dashboard',
  '/api/gtm',
  '/api/mvp/waitlist',
  '/api/mvp/auth',
  '/api/mvp/admin',
  '/api/mvp/seller',
  '/api/mvp/orders',
  '/api/mvp/offers',
  '/api/mvp/negotiations',
  '/api/mvp/disputes',
  '/api/discovery/admin',
  '/api/discovery/jobs',
  '/api/discovery/lifecycle',
  '/api/discovery/promoters/import',
  '/api/content/scheduler',
  '/api/discovery/ingest',
  '/api/discovery/telemetry',
  '/api/discovery/reconciliation',
  '/api/discovery/audit',
  '/api/discovery/supply',
  '/api/discovery/conflicts',
  '/api/discovery/source-audit'
];

const SEO_FEED_PATHS = new Set([
  '/robots.txt',
  '/sitemap.xml',
  '/llms.txt',
  '/llms-full.txt',
  '/blog/rss.xml',
  '/blog/feed.xml'
]);

const STATIC_PREFIXES = [
  '/images/',
  '/assets/',
  '/css/',
  '/js/',
  '/fonts/',
  '/img/'
];

const STATIC_EXT_REGEX = /\.(?:svg|png|jpg|jpeg|webp|woff2|woff|css|js|ico)$/i;

const PUBLIC_SSR_PREFIXES = [
  '/events',
  '/venues',
  '/artists',
  '/cities',
  '/categories',
  '/promoters/apmi',
  '/how-it-works',
  '/buyer-protection',
  '/panduan-pembeli',
  '/how-to-buy',
  '/seller-protection',
  '/panduan-penjual',
  '/how-to-sell',
  '/ticket-verification',
  '/escrow',
  '/disputes',
  '/dispute-resolution',
  '/about',
  '/fees',
  '/seller-terms',
  '/resale-policy',
  '/payment-flow',
  '/terms',
  '/privacy',
  '/faq',
  '/contact',
  '/refund-policy',
  '/past-events'
];

function matchesPrefix(pathname, prefix) {
  return pathname === prefix || pathname.startsWith(prefix + '/') || pathname.startsWith(prefix + '.');
}

function hasAuthCredential(req) {
  if (!req) return false;
  if (req.user || req.adminAuthenticated) return true;
  const headers = req.headers || {};
  if (headers.authorization || headers['x-session-token'] || headers['x-admin-key'] || headers['x-api-key']) {
    return true;
  }
  if (typeof headers.cookie === 'string' && SESSION_COOKIE_PATTERN.test(headers.cookie)) {
    return true;
  }
  return false;
}

function resolveEdgeCachePolicy(req) {
  const method = String(req?.method || 'GET').toUpperCase();
  const rawPath = String(req?.originalUrl || req?.path || req?.url || '/').split('?')[0];
  const pathname = rawPath.toLowerCase();
  const query = req?.query || {};
  const headers = req?.headers || {};

  // Non-GET, preview mode, clock simulation, authenticated sessions, and sensitive routes stay strictly private.
  if (method !== 'GET' && method !== 'HEAD') {
    return { mode: 'private', header: PRIVATE_NO_STORE, enforce: true };
  }
  if (query.preview === '1' || query.now || headers['x-simulate-clock'] || hasAuthCredential(req)) {
    return { mode: 'private', header: PRIVATE_NO_STORE, enforce: true };
  }
  if (PRIVATE_EXACT_OR_PREFIXES.some(prefix => matchesPrefix(pathname, prefix))) {
    return { mode: 'private', header: PRIVATE_NO_STORE, enforce: true };
  }

  // Static CDN assets (outside /api/ and /admin*)
  if (!pathname.startsWith('/api/') && !pathname.startsWith('/admin')) {
    if (
      STATIC_PREFIXES.some(prefix => pathname.startsWith(prefix)) ||
      pathname === '/favicon.svg' ||
      pathname === '/manifest.json' ||
      STATIC_EXT_REGEX.test(pathname)
    ) {
      return { mode: 'static', header: IMMUTABLE_ASSET_CACHE, enforce: true };
    }
  }

  // SEO / GEO machine feeds
  if (SEO_FEED_PATHS.has(pathname)) {
    return { mode: 'public', header: SEO_FEED_CACHE, enforce: true, stripCookieVary: true };
  }

  // Blog editorial hub and article SSR
  if (matchesPrefix(pathname, '/blog') || matchesPrefix(pathname, '/guides')) {
    return { mode: 'public', header: PUBLIC_BLOG_CACHE, enforce: false, stripCookieVary: true };
  }

  // Root HTML homepage (JSON health check falls through safely)
  if (pathname === '/') {
    const accept = String(headers.accept || '');
    if (!accept || accept.includes('text/html') || accept.includes('*/*')) {
      return { mode: 'public', header: PUBLIC_SSR_CACHE, enforce: false, stripCookieVary: true };
    }
    return { mode: 'private', header: PRIVATE_NO_STORE, enforce: true };
  }

  // Public SSR authority & catalog pages
  if (PUBLIC_SSR_PREFIXES.some(prefix => matchesPrefix(pathname, prefix))) {
    return { mode: 'public', header: PUBLIC_SSR_CACHE, enforce: false };
  }

  // Public Read APIs (s-maxage 120s-3600s)
  if (
    pathname === '/api/events/archived' ||
    pathname === '/api/events/past' ||
    pathname === '/api/discovery/events/archived' ||
    pathname === '/api/discovery/events/past' ||
    pathname === '/api/discovery/past-events'
  ) {
    return { mode: 'public', header: PUBLIC_READ_API_MEDIUM, enforce: false, stripCookieVary: true };
  }

  if (
    pathname === '/api/config/fee-policy' ||
    pathname === '/api/business-profile'
  ) {
    return { mode: 'public', header: PUBLIC_READ_API_LONG, enforce: false, stripCookieVary: true };
  }

  if (
    pathname === '/api/discovery/hero-concerts' ||
    pathname === '/api/discovery/sources' ||
    pathname === '/api/discovery/events-qualified' ||
    matchesPrefix(pathname, '/api/discovery/event-policy-registry') ||
    matchesPrefix(pathname, '/api/discovery/promoters/apmi') ||
    matchesPrefix(pathname, '/api/discovery/demand/stats') ||
    (pathname.startsWith('/api/discovery/events/') && !pathname.endsWith('/poster.svg'))
  ) {
    return { mode: 'public', header: PUBLIC_READ_API_SHORT, enforce: false, stripCookieVary: true };
  }

  // Explicitly pass through dynamic catalog/listing endpoints (/api/events, /api/events/home-feed, /api/mvp/events, /api/mvp/listings)
  // so existing zero-staleness router guarantees remain intact.
  return { mode: 'passthrough', header: null, enforce: false };
}

function appendVaryToken(res, token) {
  const existing = res.getHeader('Vary');
  const current = Array.isArray(existing)
    ? existing.join(', ')
    : String(existing || '');
  const tokens = current.split(',').map(t => t.trim()).filter(Boolean);
  if (!tokens.some(t => t.toLowerCase() === token.toLowerCase())) {
    tokens.push(token);
  }
  res.setHeader('Vary', tokens.join(', '));
}

function removeVaryToken(res, token) {
  const existing = res.getHeader('Vary');
  if (!existing) return;
  const current = Array.isArray(existing) ? existing.join(', ') : String(existing);
  const tokens = current
    .split(',')
    .map(t => t.trim())
    .filter(t => t && t.toLowerCase() !== token.toLowerCase());
  if (tokens.length > 0) {
    res.setHeader('Vary', tokens.join(', '));
  } else {
    res.removeHeader('Vary');
  }
}

function edgeCacheHeaders(req, res, next) {
  const initialPolicy = resolveEdgeCachePolicy(req);
  if (initialPolicy.header && !res.getHeader('Cache-Control')) {
    res.setHeader('Cache-Control', initialPolicy.header);
  }

  if (res._edgeCacheWrapped) {
    return next();
  }
  res._edgeCacheWrapped = true;

  const origWriteHead = res.writeHead;
  res.writeHead = function wrappedWriteHead(statusCode, reasonPhrase, headersObj) {
    const policy = resolveEdgeCachePolicy(req);
    const numericStatus = Number(statusCode) || res.statusCode || 200;
    const setsCookie = Boolean(res.getHeader('Set-Cookie'));

    if (policy.mode === 'private' || setsCookie || (policy.mode === 'static' && numericStatus >= 400)) {
      res.setHeader('Cache-Control', PRIVATE_NO_STORE);
      appendVaryToken(res, 'Cookie');
    } else if (policy.mode === 'static' && numericStatus >= 200 && numericStatus < 300) {
      res.setHeader('Cache-Control', IMMUTABLE_ASSET_CACHE);
      removeVaryToken(res, 'Cookie');
    } else if (policy.mode === 'public') {
      if (numericStatus >= 400) {
        res.setHeader('Cache-Control', PRIVATE_NO_STORE);
      } else if (policy.enforce || !res.getHeader('Cache-Control')) {
        res.setHeader('Cache-Control', policy.header);
      }
      if (policy.stripCookieVary) {
        removeVaryToken(res, 'Cookie');
      }
    }

    return origWriteHead.apply(this, arguments);
  };

  return next();
}

module.exports = {
  edgeCacheHeaders,
  resolveEdgeCachePolicy,
  PRIVATE_NO_STORE,
  IMMUTABLE_ASSET_CACHE,
  SEO_FEED_CACHE,
  PUBLIC_SSR_CACHE,
  PUBLIC_BLOG_CACHE,
  PUBLIC_READ_API_SHORT,
  PUBLIC_READ_API_MEDIUM,
  PUBLIC_READ_API_LONG
};

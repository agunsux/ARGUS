const express = require('express');
const path = require('path');
const { initializeDatabase } = require('./database');
const trustApi = require('./public/trust_api');

const app = express();
require('./ui/pwaRoutes')(app);
const PORT = process.env.PORT || 3000;
const { proxyHops } = require('./config/reverseProxy');
const { createReadiness } = require('./observability/readiness');
app.set('trust proxy', proxyHops());

// Admin CSV promoter import accepts larger JSON payloads (CSV up to 2 MB).
// Scoped parser must run BEFORE the default 100kb json parser so it wins.
const csvJsonParser = express.json({ limit: '3mb' });
app.use('/api/discovery/promoters/import', (req, res, next) => {
  csvJsonParser(req, res, (err) => {
    if (err) {
      const tooLarge = err.type === 'entity.too.large';
      return res.status(tooLarge ? 413 : (err.status || err.statusCode || 400)).json({
        error: tooLarge ? 'CSV payload exceeds the maximum allowed size' : 'Invalid JSON request body',
        code: tooLarge ? 'FILE_TOO_LARGE' : 'INVALID_BODY'
      });
    }
    next();
  });
});

// Configure body parsing (preserve rawBody buffer for cryptographic webhook HMAC verification)
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: true }));

// Egress & payload bandwidth observability (privacy-preserving)
const { egressTrackerMiddleware } = require('./middleware/egressTracker');
app.use(egressTrackerMiddleware);

// Initialize DB
const dbPromise = initializeDatabase().then(() => true).catch(err => {
  console.error('Failed to initialize database:', err.code || 'INITIALIZATION_FAILED');
  return false;
});
app.get('/api/health', createReadiness({ initialized: dbPromise }));
app.get('/favicon.ico', (_req, res) => res.status(204).end());
app.use('/uploads', (req, res) => res.sendStatus(404));

// Prevent indexing of auth, account, transaction, and submission form surfaces.
app.use((req, res, next) => {
  const p = req.path || '';
  if (/^\/(?:login|signup|register|account|profile|create|deal|pay|app|admin\/login)(?:\.html|\/|$)/i.test(p)) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
});

// Ensure database tables are created before handling any request
app.use(async (req, res, next) => {
  try {
    await dbPromise;
    next();
  } catch (e) {
    next(e);
  }
});

const { resolveUser, resolveUserAsync, isAdminRole } = require('./middleware/auth');
const { isAdminIdentity } = require('./config/adminIdentity');
const { requireAdminIdentity, adminOrigin } = require('./middleware/adminSecurity');

// Early durable authentication resolution: pre-populate req.user, req.session, req.role
app.use(async (req, res, next) => {
  try {
    await resolveUserAsync(req);
  } catch (err) {
    // Fail safe
  }
  next();
});

// Mount the only administrator authentication entry points before all legacy routers.
app.use('/api/admin', require('./api/adminAuthRouter'));
app.use((req, res, next) => {
  // Stop legacy routers from re-resolving a rejected credential from local caches.
  if (req.authRejected && req.path.startsWith('/api/') && !req.path.startsWith('/api/auth/') && !req.path.startsWith('/api/cron/')) {
    return res.status(401).json({ code: 'AUTH_REQUIRED', error: 'Authentication required.' });
  }
  next();
});
app.use(['/api/admin', '/api/mvp/admin'], requireAdminIdentity);
app.post('/api/mvp/auth/login', (req, res, next) => {
  const { state } = require('./database');
  const candidate = state.users.find(u => u.id === req.body?.usernameOrId || u.email === req.body?.usernameOrId);
  if (isAdminRole(candidate?.role)) return res.status(401).json({ code: 'AUTH_FAILED', error: 'Invalid user credentials' });
  next();
});
// Cookie-authenticated admin mutations outside the /api/admin namespace also need CSRF protection.
app.use((req, res, next) => req.adminAuthenticated ? adminOrigin(req, res, next) : next());

// Canonical Host Enforcement: Redirect legacy public Vercel hostnames to https://tikum.app
const LEGACY_PUBLIC_HOSTS = new Set([
  'argus-trust-infrastructure.vercel.app',
  'argus-trust-infrastructure-shinerva.vercel.app',
  'argus-trust-infrastructure-git-main-shinerva.vercel.app'
]);

app.use((req, res, next) => {
  const rawHost = req.hostname || '';
  const host = rawHost.split(':')[0].toLowerCase();
  if (LEGACY_PUBLIC_HOSTS.has(host)) {
    const targetUrl = `https://tikum.app${req.originalUrl || req.url || '/'}`;
    return res.redirect(301, targetUrl);
  }
  next();
});

// Dynamic blog, institutional discovery feeds, and legacy editorial URLs precede static files.
app.use(require('./blog/blogRouter').createPublicRouter());

// Institutional and static file delivery
const publicDir = path.resolve(__dirname, '../public');
const sendFileOpts = { dotfiles: 'allow' };
const { readFileSync } = require('node:fs');
const { renderSidebarTemplate } = require('./ui/sidebarStorefront');
const { resolveRequestLocale } = require('./i18n');
const sidebarPage = file => {
  const template = readFileSync(path.join(publicDir, `${file}.html`), 'utf8');
  return (req, res) => res.set('Cache-Control', 'private, no-store').vary('Cookie').vary('Authorization')
    .type('html').send(renderSidebarTemplate(template, { locale: resolveRequestLocale(req), signedIn: Boolean(req.user) }));
};
const buyerSidebar = sidebarPage('buyer-dashboard');
const sellerSidebar = sidebarPage('seller-dashboard');

// Scope the image policy to the public storefront, not account/payment routes.
app.get(['/', '/index.html', '/events', '/events/:slug'], (req, res, next) => {
  res.setHeader('Content-Security-Policy', "img-src 'self' data: https:");
  next();
});

function wantsHtml(req) {
  const accept = req.headers.accept || '';
  return accept.includes('text/html') || accept.includes('application/xhtml+xml');
}

function wantsJson(req) {
  const accept = req.headers.accept || '';
  return accept.includes('application/json');
}

// Role-aware authenticated entry point: /app
app.get('/app', (req, res) => {
  const user = resolveUser(req);
  if (!user) {
    if (wantsJson(req)) {
      return res.status(401).json({
        error: 'Authentication required. Invalid or missing session.',
        code: 'AUTH_REQUIRED',
        redirect_url: '/login?redirect=%2Fapp'
      });
    }
    return res.redirect(302, '/login?redirect=%2Fapp');
  }

  if ((user.status || '').toUpperCase() === 'SUSPENDED') {
    if (wantsHtml(req)) return res.redirect(302, '/login?error=ACCOUNT_SUSPENDED');
    return res.status(403).json({
      error: 'Account is suspended. Access denied.',
      code: 'USER_SUSPENDED'
    });
  }

  if (isAdminRole(user.role)) {
    return res.redirect(302, '/admin');
  }
  if ((user.role || '').toUpperCase() === 'SELLER') {
    return res.redirect(302, '/app/seller');
  }
  return res.redirect(302, '/app/buyer');
});

// Buyer Dashboard surface (protected)
app.get(['/app/buyer', '/buyer-dashboard.html'], (req, res) => {
  const user = resolveUser(req);
  if (!user) {
    if (wantsJson(req)) {
      return res.status(401).json({
        error: 'Authentication required. Invalid or missing session.',
        code: 'AUTH_REQUIRED',
        redirect_url: '/login?redirect=%2Fapp%2Fbuyer'
      });
    }
    return res.redirect(302, '/login?redirect=%2Fapp%2Fbuyer');
  }

  if ((user.status || '').toUpperCase() === 'SUSPENDED') {
    if (wantsHtml(req)) return res.redirect(302, '/login?error=ACCOUNT_SUSPENDED');
    return res.status(403).json({
      error: 'Account is suspended. Access denied.',
      code: 'USER_SUSPENDED'
    });
  }

  return buyerSidebar(req, res);
});

// Seller Dashboard surface (protected)
app.get(['/app/seller', '/seller-dashboard.html'], (req, res) => {
  const user = resolveUser(req);
  if (!user) {
    if (wantsJson(req)) {
      return res.status(401).json({
        error: 'Authentication required. Invalid or missing session.',
        code: 'AUTH_REQUIRED',
        redirect_url: '/login?redirect=%2Fapp%2Fseller'
      });
    }
    return res.redirect(302, '/login?redirect=%2Fapp%2Fseller');
  }

  if ((user.status || '').toUpperCase() === 'SUSPENDED') {
    if (wantsHtml(req)) return res.redirect(302, '/login?error=ACCOUNT_SUSPENDED');
    return res.status(403).json({
      error: 'Account is suspended. Access denied.',
      code: 'USER_SUSPENDED'
    });
  }

  return sellerSidebar(req, res);
});

// Dedicated admin login surface (public)
app.get('/admin/login', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const user = resolveUser(req);
  if (isAdminIdentity(user) && req.adminAuthenticated) {
    return res.redirect(302, '/admin');
  }
  return res.sendFile(path.join(publicDir, 'admin-login.html'), sendFileOpts);
});

// Enforce admin authorization boundary before static handler.
// Browser navigation (Accept: text/html) is redirected to /admin/login;
// API clients receive explicit 401/403 JSON.
app.get(['/admin', '/admin.html'], (req, res) => {
  const user = resolveUser(req);

  if (!user) {
    if (wantsHtml(req)) return res.redirect(302, '/admin/login');
    return res.status(401).json({
      error: 'Authentication required. Invalid or missing session.',
      code: 'AUTH_REQUIRED'
    });
  }

  if ((user.status || '').toUpperCase() === 'SUSPENDED') {
    if (wantsHtml(req)) return res.redirect(302, '/admin/login?error=USER_SUSPENDED');
    return res.status(403).json({
      error: 'Account is suspended. Access denied.',
      code: 'USER_SUSPENDED'
    });
  }

  if (!isAdminIdentity(user) || !req.adminAuthenticated) {
    if (wantsHtml(req)) return res.redirect(302, '/admin/login?error=ADMIN_ACCESS_REQUIRED');
    return res.status(403).json({
      error: `Forbidden: role '${user.role}' not permitted for this action`,
      code: 'FORBIDDEN'
    });
  }

  return res.sendFile(path.join(publicDir, 'admin.html'), sendFileOpts);
});

// Serve front-end files
app.get(['/register', '/signup', '/signup.html'], sidebarPage('signup'));
app.get(['/login', '/login.html'], sidebarPage('login'));
app.get(['/account', '/account.html'], sidebarPage('account'));
const profileSidebar = sidebarPage('profile');
app.get(['/profile', '/profile.html'], (req, res) => {
  if (!req.user) return res.redirect(302, `/login?next=${encodeURIComponent(req.originalUrl)}`);
  return profileSidebar(req, res);
});
app.get(['/deal', '/pay', '/pay.html', '/deal/:id', '/pay/:id'], (req, res, next) => {
  if (req.path === '/deal/create') return next();
  return paySidebar(req, res);
});
const paySidebar = sidebarPage('pay');
for (const page of ['faq', 'contact', 'privacy', 'refund-policy']) {
  app.get([`/${page}`, `/${page}.html`], sidebarPage(page));
}
app.get('/terms.html', (req, res) => res.redirect(302, '/terms'));
app.use(express.static(publicDir, sendFileOpts));

// Mount Public Read-Only GEO Event API (/api/public/*)
const publicApiRouter = require('./discovery/publicApiRouter');
app.use('/api/public', publicApiRouter);

// Mount Trust APIs
app.use(trustApi);

// Mount Canonical Payment & Webhook Router (DOKU Primary Escrow + Multi-Provider Rails)
app.get('/api/config/fee-policy', (req, res) => {
  const { CanonicalFeeEngine } = require('./pricing/CanonicalFeeEngine');
  const { FEE_POLICY_V2, FEE_POLICY_V3 } = require('./pricing/DualTierFeePolicy');
  const { PRICING_CONFIG } = require('./config/pricingConfig');
  const configured = String(process.env.ACTIVE_FEE_POLICY_VERSION || process.env.TIKUM_PRICING_POLICY || '').trim();
  const activeVersion = ['TIKUM_FEE_POLICY_V1', 'V2_DUAL_TIER', 'V3_HYBRID'].includes(configured)
    ? configured
    : (PRICING_CONFIG.ACTIVE_FEE_POLICY_VERSION || 'TIKUM_FEE_POLICY_V1');
  const activePolicy = activeVersion === FEE_POLICY_V3.version
    ? FEE_POLICY_V3
    : (activeVersion === FEE_POLICY_V2.version ? FEE_POLICY_V2 : CanonicalFeeEngine.getActivePolicy());
  res.json({
    active_policy_version: activeVersion,
    version: activeVersion,
    active_policy: activePolicy,
    v1_policy: CanonicalFeeEngine.getActivePolicy(),
    v2_dual_tier: FEE_POLICY_V2,
    v3_hybrid: FEE_POLICY_V3
  });
});
const paymentRouter = require('./api/paymentRouter');
app.use('/api', paymentRouter);
app.use('/webhooks', paymentRouter);

// Mount MVP Transaction Trust Loop APIs
const mvpRouter = require('./api/mvpRouter');
app.use('/api/mvp', mvpRouter);

// Mount Epic 4.0 Structured Offer APIs
const offerRouter = require('./api/offerRouter');
app.use('/api', offerRouter);
app.use('/api/mvp', offerRouter);

// Mount Official Ticketing Partner & Affiliate Router
const partnerRouter = require('./api/partnerRouter');
app.use(partnerRouter);

// Mount Authenticated Cron APIs (Daily 00:05 WIB Past-Event Archival)
const cronRouter = require('./api/cronRouter');
app.use('/api/cron', cronRouter);

// Mount Epic: Event Discovery & SEO Engine
const discoveryRouter = require('./discovery/discoveryRouter');
app.use(discoveryRouter);

// Mount Entity SEO Router (Venues, Artists, Cities, Categories)
const entityRouter = require('./discovery/entityRouter');
app.use(entityRouter);

// Mount Trust Authority Pages (/how-it-works, /buyer-protection, /seller-protection, /ticket-verification, /escrow, /disputes)
const trustPagesRouter = require('./trust/trustPagesRouter');
app.use(trustPagesRouter);

// Mount Content Admin Control Center
const contentAdminRouter = require('./api/contentAdminRouter');
app.use(contentAdminRouter);

// Mount Admin Trust Control Center (Epics M & N)
const adminTrustRouter = require('./api/adminTrustRouter');
app.use('/api/admin/trust', adminTrustRouter);

// Mount Admin Control Plane APIs (Epic 5.1)
const adminRouter = require('./api/adminRouter');
app.use('/api/admin', adminRouter);

// Mount Role-Based Marketplace Dashboard APIs (Buyer & Seller)
const dashboardRouter = require('./api/dashboardRouter');
app.use('/api/dashboard', dashboardRouter);

// Mount Canonical Authentication APIs (Magic Link, Sessions)
const authRouter = require('./api/authRouter');
app.use('/api/auth', authRouter);

// Mount Canonical Email, Inbound Webhook, Contact Form & Inbox APIs
const emailRouter = require('./api/emailRouter');
app.use('/api', emailRouter);

app.get('/admin/inbox', (req, res) => res.redirect(302, '/admin?tab=inbox'));

// Explicit Institutional Frontend Page Delivery
const { businessProfile } = require('./config/businessProfile');
app.get('/api/business-profile', (req, res) => res.json(businessProfile));

app.get('/verify-email', (req, res, next) => {
  req.url = '/verify-email' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
  require('./api/authRouter')(req, res, next);
});
app.get('/offers', (req, res) => res.sendFile(path.join(publicDir, 'offers.html'), sendFileOpts));
app.get('/track/:id', (req, res) => res.sendFile(path.join(publicDir, 'track.html'), sendFileOpts));
app.get('/track', (req, res) => res.sendFile(path.join(publicDir, 'track.html'), sendFileOpts));
app.get(['/past-events', '/past-events.html'], (req, res) => res.sendFile(path.join(publicDir, 'past-events.html'), sendFileOpts));
app.get(['/refunds', '/refund'], (req, res) => res.redirect('/refund-policy'));
app.get('/baton', (req, res) => res.sendFile(path.join(publicDir, 'baton.html'), sendFileOpts));
app.get('/hero', (req, res) => res.sendFile(path.join(publicDir, 'hero.html'), sendFileOpts));

// Root and health endpoints for API health check (local + Vercel rewrite)
app.get('/', (req, res, next) => {
  if (req.accepts('html')) {
    return res.sendFile(path.join(publicDir, 'index.html'), sendFileOpts);
  }
  res.json({
    service: "ARGUS Trust Infrastructure",
    status: "healthy",
    version: "1.0.0",
    timestamp: new Date().toISOString()
  });
});

app.get('/health', (req, res) => {
  res.json({
    service: "ARGUS Trust Infrastructure",
    status: "healthy",
    version: "1.0.0",
    timestamp: new Date().toISOString()
  });
});

// Basic error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal Server Error', message: err.message });
});

// Start listener only when running standalone locally
if (require.main === module && !process.env.VERCEL) {
  const { startInternalScheduler } = require('./jobs/internalScheduler');
  app.listen(PORT, process.env.BIND_HOST || '127.0.0.1', () => {
    console.log(`ARGUS Trust Infrastructure listening on port ${PORT}`);
  });
  dbPromise.then(ready => ready && startInternalScheduler()).catch(() => {
    console.error('[Scheduler] Startup failed');
  });
}

module.exports = app;

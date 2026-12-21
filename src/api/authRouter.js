/**
 * TIKUM / ARGUS — Canonical Authentication Router
 * 
 * Durable PostgreSQL-backed authentication and identity management:
 * - POST /api/auth/signup         : User registration with bcrypt hashing, unique email, default BUYER role
 * - POST /api/auth/login          : Password authentication, SHA-256 session hash, HttpOnly cookie
 * - GET  /api/auth/me             : Current authenticated user profile
 * - GET  /api/auth/session        : Active session details
 * - POST /api/auth/logout         : Session revocation in DB & local store, cookie cleared
 * - POST /api/auth/password-reset : Secure password reset
 * - POST /api/auth/magic-link     : Passwordless authentication flow
 * - GET  /api/auth/verify         : Magic link token verification
 */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { getUserRepository } = require('../storage');
const { MagicLinkService } = require('../services/magicLinkService');
const { SessionStore } = require('../services/sessionStore');
const { authenticate, requireAuth, resolveUser, parseCookies } = require('../middleware/auth');
const { recordAuditLog, state, hashPassword, verifyPassword } = require('../database');
const { emailService } = require('../services/emailService');
const { ADMIN_EMAIL, normalizeEmail, isAdminRole } = require('../config/adminIdentity');

router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  return require('../middleware/adminSecurity').adminOrigin(req, res, next);
});

/**
 * POST /api/auth/signup
 * Standard user registration.
 * Minimum fields: email, password, name.
 * Password hashed using bcrypt cost 12.
 * Default role is BUYER (server-enforced).
 * Rejects duplicate email (case-insensitive).
 */
router.post('/signup', async (req, res) => {
  const { email, password, name } = req.body || {};

  // Validate input presence
  if (!email || typeof email !== 'string' || !email.trim()) {
    return res.status(400).json({ error: 'Email is required', code: 'INVALID_EMAIL' });
  }
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail === ADMIN_EMAIL) {
    return res.status(403).json({ error: 'Registration unavailable for this identity.', code: 'FORBIDDEN' });
  }
  if (!emailRegex.test(normalizedEmail)) {
    return res.status(400).json({ error: 'Invalid email address format', code: 'INVALID_EMAIL' });
  }

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Name is required', code: 'INVALID_NAME' });
  }

  if (!password || typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters', code: 'INVALID_PASSWORD' });
  }

  const userRepo = getUserRepository();
  const passwordHash = bcrypt.hashSync(password, 12);
  const userId = `usr-${uuidv4()}`;

  let createdUser;
  try {
    createdUser = await userRepo.createUser({
      id: userId,
      email: normalizedEmail,
      name: name.trim(),
      role: 'BUYER', // Default signup role MUST always be BUYER. Never trust client role.
      status: 'ACTIVE',
      password_hash: passwordHash
    });
  } catch (err) {
    if (err.code === 'IDENTITY_CONFLICT' || (err.message && err.message.includes('already exists'))) {
      return res.status(409).json({ error: 'Email already registered', code: 'EMAIL_ALREADY_REGISTERED' });
    }
    console.error('[AuthRouter:Signup] Error creating user:', err.message);
    return res.status(500).json({ error: 'Failed to register user', code: 'INTERNAL_ERROR' });
  }

  // Synchronize in-memory cache for legacy components
  if (state.users && Array.isArray(state.users)) {
    const idx = state.users.findIndex(u => u.id === createdUser.id);
    if (idx >= 0) {
      state.users[idx] = { ...state.users[idx], ...createdUser, password: passwordHash, password_hash: passwordHash };
    } else {
      state.users.push({ ...createdUser, password: passwordHash, password_hash: passwordHash });
    }
  }

  // Audit event in durable auth audit log
  userRepo.recordAuthAudit({
    userId: createdUser.id,
    eventType: 'USER_REGISTERED',
    success: true,
    ipAddress: req.ip || req.connection?.remoteAddress || null,
    userAgent: req.headers['user-agent'] || null,
    metadata: { email: normalizedEmail, role: createdUser.role }
  }).catch(() => {});

  recordAuditLog('AUTH', createdUser.id, 'USER_REGISTERED', createdUser.id, {
    email: normalizedEmail,
    role: createdUser.role
  }).catch(() => {});

  // Never return password or password_hash
  return res.status(201).json({
    success: true,
    message: 'User registered successfully',
    user: {
      id: createdUser.id,
      email: createdUser.email,
      name: createdUser.name,
      role: createdUser.role,
      status: createdUser.status,
      created_at: createdUser.created_at
    }
  });
});

// Alias POST /api/auth/register -> /signup
router.post('/register', (req, res, next) => {
  req.url = '/signup';
  router.handle(req, res, next);
});

/**
 * POST /api/auth/login
 * Standard password login.
 * Validates email and password against stored bcrypt hash in PostgreSQL.
 * Creates authenticated session in durable UserRepository and SessionStore.
 * Sets secure HttpOnly cookie session_token.
 */
router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  const ip = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers['user-agent'] || null;

  if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Email and password are required', code: 'INVALID_INPUT' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const userRepo = getUserRepository();

  // Retrieve user with password hash from authoritative store
  let user = await userRepo.getUserByEmail(normalizedEmail, true);

  // Fallback to local state.users if not found in repository (e.g. initial memory state)
  if (!user && state.users) {
    user = state.users.find(u => u.email && u.email.toLowerCase() === normalizedEmail);
  }

  const storedHash = user?.password_hash || user?.password;
  if (normalizeEmail(email) === ADMIN_EMAIL || isAdminRole(user?.role)) {
    return res.status(401).json({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
  }
  let isValid = false;

  if (user && storedHash) {
    if (storedHash.startsWith('$2a$') || storedHash.startsWith('$2b$') || storedHash.startsWith('$2y$')) {
      isValid = bcrypt.compareSync(password, storedHash);
    } else {
      isValid = verifyPassword(password, storedHash);
    }
  }

  if (!isValid) {
    userRepo.recordAuthAudit({
      userId: user?.id || null,
      eventType: 'LOGIN_FAILED',
      success: false,
      ipAddress: ip,
      userAgent,
      metadata: { email: normalizedEmail, reason: 'INVALID_CREDENTIALS' }
    }).catch(() => {});

    return res.status(401).json({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
  }

  // Check account suspension (fail closed if suspended in DB or in-memory state)
  const stateUser = (state.users || []).find(u => u.id === user.id || (u.email && u.email.toLowerCase() === normalizedEmail));
  const isSuspended = (user?.status && user.status.toUpperCase() === 'SUSPENDED') ||
                      (stateUser?.status && stateUser.status.toUpperCase() === 'SUSPENDED');
  if (isSuspended) {
    userRepo.recordAuthAudit({
      userId: user.id,
      eventType: 'LOGIN_SUSPENDED',
      success: false,
      ipAddress: ip,
      userAgent,
      metadata: { email: normalizedEmail, reason: 'ACCOUNT_SUSPENDED' }
    }).catch(() => {});

    return res.status(403).json({ error: 'Account is suspended. Access denied.', code: 'ACCOUNT_SUSPENDED' });
  }

  // Create session in authoritative repository
  const sessionRes = await userRepo.createSession({
    userId: user.id,
    role: user.role,
    ip,
    userAgent
  });
  const session = sessionRes.session;

  // Mirror session to local SessionStore and state.sessions for synchronous lookup compatibility
  try {
    const rawSessions = SessionStore.getAll();
    const tokenHash = crypto.createHash('sha256').update(session.session_token).digest('hex');
    const nowIso = new Date().toISOString();
    const expiresAt = session.expires_at || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    rawSessions.push({
      session_token: session.session_token,
      session_token_hash: tokenHash,
      user_id: user.id,
      role: user.role,
      user_agent: userAgent,
      ip: ip,
      created_at: nowIso,
      last_active_at: nowIso,
      expires_at: expiresAt,
      revoked: false,
      revoked_at: null,
      revoked_reason: null
    });
    SessionStore.saveAll(rawSessions);

    if (!state.sessions) state.sessions = [];
    state.sessions.push(session);
  } catch (_) {}

  // Touch last_login_at in durable repository
  const now = new Date().toISOString();
  await userRepo.updateUser(user.id, { last_login_at: now }).catch(() => {});
  user.last_login_at = now;

  // Set secure HttpOnly cookie
  const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL;
  const cookieOptions = [
    `session_token=${session.session_token}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${24 * 60 * 60}`
  ];
  if (isProd) {
    cookieOptions.push('Secure');
  }
  res.setHeader('Set-Cookie', cookieOptions.join('; '));

  // Record audit log
  userRepo.recordAuthAudit({
    userId: user.id,
    eventType: 'USER_LOGIN',
    success: true,
    ipAddress: ip,
    userAgent,
    metadata: { sessionId: session.id }
  }).catch(() => {});

  recordAuditLog('AUTH', user.id, 'USER_LOGIN', user.id, {
    ip,
    session_id: session.id
  }).catch(() => {});

  return res.status(200).json({
    success: true,
    message: 'Login successful',
    session_token: session.session_token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      status: user.status || 'ACTIVE',
      last_login_at: user.last_login_at
    }
  });
});

function normalizeWhatsApp(phone) {
  if (!phone || typeof phone !== 'string') return '';
  let clean = phone.replace(/[^\d+]/g, '').trim();
  if (!clean) return '';
  if (clean.startsWith('+62')) return clean;
  if (clean.startsWith('62')) return '+' + clean;
  if (clean.startsWith('0')) return '+62' + clean.slice(1);
  if (clean.startsWith('8')) return '+62' + clean;
  if (clean.startsWith('+')) return clean;
  return '+62' + clean;
}

function maskSensitiveRef(val, keep = 4) {
  if (!val || typeof val !== 'string') return '';
  const str = val.trim();
  if (str.length <= keep) return '****' + str;
  return '****' + str.slice(-keep);
}

const verificationResendCooldowns = new Map();

/**
 * GET /api/auth/me
 * Returns current authenticated user profile.
 */
router.get('/me', requireAuth, (req, res) => {
  res.status(200).json({
    authenticated: true,
    user: {
      id: req.user.id,
      name: req.user.name,
      email: req.user.email,
      role: req.user.role,
      status: req.user.status || 'ACTIVE',
      created_at: req.user.created_at,
      last_login_at: req.user.last_login_at,
      preferred_locale: (req.user.metadata && req.user.metadata.preferred_locale) || null
    }
  });
});

/**
 * GET /api/auth/me/profile
 * Returns unified profile data with UU PDP data minimization & completeness calculations.
 */
router.get('/me/profile', requireAuth, async (req, res) => {
  try {
    const userRepo = getUserRepository();
    const user = await userRepo.getUserById(req.user.id) || req.user;
    const sellerProfile = await userRepo.getSellerProfile(req.user.id);
    const meta = user.metadata && typeof user.metadata === 'object' ? user.metadata : {};

    const email = user.email || '';
    const emailVerified = Boolean(
      user.email_verified ||
      meta.email_verified ||
      meta.email_verified_at ||
      (user.email && user.status === 'ACTIVE' && meta.auth_provider === 'MAGIC_LINK')
    );
    const fullName = user.name || user.display_name || meta.full_name || '';
    const rawWa = user.phone || meta.whatsapp || '';
    const whatsapp = rawWa ? normalizeWhatsApp(String(rawWa)) : '';
    const city = meta.city || '';
    const address = meta.address || '';

    const buyerProfileComplete = Boolean(emailVerified && fullName.trim() && whatsapp.trim());

    const sellerKycStatus = sellerProfile?.kyc_status || 'UNVERIFIED';
    const rawIdentityRef = sellerProfile?.nik_hash || meta.identity_doc_ref || '';
    const identityDocRefMasked = rawIdentityRef ? maskSensitiveRef(rawIdentityRef) : null;
    const payoutBankName = sellerProfile?.payout_bank || meta.payout_bank_name || '';
    const rawPayoutAcct = sellerProfile?.payout_account_masked || meta.payout_account_number || '';
    const payoutAccountMasked = rawPayoutAcct ? maskSensitiveRef(rawPayoutAcct) : null;
    const payoutAccountHolder = sellerProfile?.display_name || meta.payout_account_holder || fullName || '';
    const sellerIdentitySubmitted = Boolean(rawIdentityRef || sellerProfile?.requested_at);

    const sellerProfileComplete = Boolean(
      emailVerified &&
      fullName.trim() &&
      whatsapp.trim() &&
      (address.trim() || city.trim()) &&
      payoutBankName.trim() &&
      (payoutAccountMasked || rawPayoutAcct) &&
      sellerIdentitySubmitted
    );

    return res.status(200).json({
      success: true,
      profile: {
        id: user.id,
        email,
        email_verified: emailVerified,
        full_name: fullName,
        whatsapp,
        city,
        address,
        buyer_profile_complete: buyerProfileComplete,
        seller_kyc_status: sellerKycStatus,
        identity_doc_ref: identityDocRefMasked,
        payout_bank_name: payoutBankName,
        payout_account_number: payoutAccountMasked,
        payout_account_holder: payoutAccountHolder,
        seller_identity_submitted: sellerIdentitySubmitted,
        seller_profile_complete: sellerProfileComplete,
        preferred_locale: meta.preferred_locale || null,
        role: user.role || 'BUYER'
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal memuat profil.', code: 'PROFILE_FETCH_FAILED' });
  }
});

/**
 * PUT /api/auth/me/profile
 * Updates contact, address, and payout profiles durably across DB & memory.
 */
router.put('/me/profile', requireAuth, async (req, res) => {
  try {
    const userRepo = getUserRepository();
    const userId = req.user.id;
    const body = req.body || {};

    const user = await userRepo.getUserById(userId) || req.user;
    const meta = { ...(user.metadata && typeof user.metadata === 'object' ? user.metadata : {}) };

    if (body.full_name !== undefined) {
      meta.full_name = String(body.full_name).trim().slice(0, 120);
    }
    if (body.whatsapp !== undefined || body.phone !== undefined) {
      const rawWa = body.whatsapp !== undefined ? body.whatsapp : body.phone;
      meta.whatsapp = normalizeWhatsApp(String(rawWa));
    }
    if (body.city !== undefined) {
      meta.city = String(body.city).trim().slice(0, 100);
    }
    if (body.address !== undefined) {
      meta.address = String(body.address).trim().slice(0, 255);
    }
    if (body.preferred_locale !== undefined && body.preferred_locale !== '') {
      const { parseStrictLocale } = require('../i18n');
      const parsedLocale = parseStrictLocale(String(body.preferred_locale));
      if (!parsedLocale) {
        return res.status(400).json({ success: false, error: 'Unsupported locale.', code: 'UNSUPPORTED_LOCALE' });
      }
      meta.preferred_locale = parsedLocale;
    }

    // User table updates
    const userUpdates = { metadata: meta };
    if (meta.full_name) {
      userUpdates.name = meta.full_name;
      userUpdates.display_name = meta.full_name;
    }
    if (meta.whatsapp) {
      userUpdates.phone = meta.whatsapp;
    }
    await userRepo.updateUser(userId, userUpdates);

    // Synchronize in-memory user
    const memUser = (state.users || []).find(u => u.id === userId);
    if (memUser) {
      if (userUpdates.name) memUser.name = userUpdates.name;
      if (userUpdates.display_name) memUser.display_name = userUpdates.display_name;
      if (userUpdates.phone) memUser.phone = userUpdates.phone;
      memUser.metadata = { ...(memUser.metadata || {}), ...meta };
    }

    // Seller fields if provided
    const bankName = body.payout_bank_name || body.bank_name || body.payout_bank;
    const acctNum = body.payout_account_number || body.bank_account_number;
    const acctHolder = body.payout_account_holder || body.bank_account_holder || meta.full_name;
    const docRef = body.identity_doc_ref || body.nik;

    let sellerProfile = await userRepo.getSellerProfile(userId);
    const hasValidBankDetails = Boolean(bankName && String(bankName).trim() && acctNum && String(acctNum).trim());
    if (hasValidBankDetails || (body.seller_profile_submit && (bankName || acctNum))) {
      const existingSp = sellerProfile || {};
      const spUpdates = {
        user_id: userId,
        display_name: acctHolder ? String(acctHolder).trim().slice(0, 120) : (existingSp.display_name || userUpdates.name || user.name),
        payout_bank: bankName ? String(bankName).trim().slice(0, 60) : (existingSp.payout_bank || null),
        payout_account_masked: acctNum ? String(acctNum).trim().slice(0, 60) : (existingSp.payout_account_masked || null),
        nik_hash: docRef ? String(docRef).trim().slice(0, 128) : (existingSp.nik_hash || null),
        kyc_status: existingSp.kyc_status === 'VERIFIED' ? 'VERIFIED' : 'PENDING_REVIEW',
        requested_at: existingSp.requested_at || new Date().toISOString()
      };
      sellerProfile = await userRepo.upsertSellerProfile(userId, spUpdates);

      // In-memory sync
      if (!state.seller_profiles) state.seller_profiles = [];
      const spIdx = state.seller_profiles.findIndex(p => p.user_id === userId);
      if (spIdx >= 0) {
        state.seller_profiles[spIdx] = { ...state.seller_profiles[spIdx], ...sellerProfile };
      } else {
        state.seller_profiles.push(sellerProfile);
      }
    }

    // Recompute completeness
    const emailVerified = Boolean(
      user.email_verified ||
      meta.email_verified ||
      meta.email_verified_at ||
      (user.email && user.status === 'ACTIVE' && meta.auth_provider === 'MAGIC_LINK')
    );
    const fullName = userUpdates.name || user.name || '';
    const whatsapp = userUpdates.phone || user.phone || '';
    const buyerProfileComplete = Boolean(emailVerified && fullName.trim() && whatsapp.trim());

    const rawIdentityRef = sellerProfile?.nik_hash || meta.identity_doc_ref || '';
    const identityDocRefMasked = rawIdentityRef ? maskSensitiveRef(rawIdentityRef) : null;
    const payoutBankName = sellerProfile?.payout_bank || meta.payout_bank_name || '';
    const rawPayoutAcct = sellerProfile?.payout_account_masked || meta.payout_account_number || '';
    const payoutAccountMasked = rawPayoutAcct ? maskSensitiveRef(rawPayoutAcct) : null;
    const payoutAccountHolder = sellerProfile?.display_name || meta.payout_account_holder || fullName || '';
    const sellerIdentitySubmitted = Boolean(rawIdentityRef || sellerProfile?.requested_at);

    const sellerProfileComplete = Boolean(
      emailVerified &&
      fullName.trim() &&
      whatsapp.trim() &&
      (meta.address || meta.city) &&
      payoutBankName.trim() &&
      (payoutAccountMasked || rawPayoutAcct) &&
      sellerIdentitySubmitted
    );

    return res.status(200).json({
      success: true,
      message: 'Profil berhasil diperbarui.',
      profile: {
        id: userId,
        email: user.email,
        email_verified: emailVerified,
        full_name: fullName,
        whatsapp,
        city: meta.city || '',
        address: meta.address || '',
        preferred_locale: meta.preferred_locale || null,
        buyer_profile_complete: buyerProfileComplete,
        seller_kyc_status: sellerProfile?.kyc_status || 'UNVERIFIED',
        identity_doc_ref: identityDocRefMasked,
        payout_bank_name: payoutBankName,
        payout_account_number: payoutAccountMasked,
        payout_account_holder: payoutAccountHolder,
        seller_identity_submitted: sellerIdentitySubmitted,
        seller_profile_complete: sellerProfileComplete,
        preferred_locale: meta.preferred_locale || null,
        role: user.role || 'BUYER'
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal memperbarui profil.', code: 'PROFILE_UPDATE_FAILED' });
  }
});

/**
 * POST /api/auth/verify-email/request and /resend-verification
 * Sends verification link with open-redirect safe next parameter.
 */
router.post(['/verify-email/request', '/resend-verification'], async (req, res) => {
  let user = null;
  const userRepo = getUserRepository();
  if (req.user) {
    user = req.user;
  } else {
    try {
      const { resolveUserAsync } = require('../middleware/auth');
      user = await resolveUserAsync(req);
    } catch (e) {
      console.error('FAILED TO RESOLVE USER ASYNC:', e);
    }
  }

  const email = (req.body?.email || user?.email || '').trim().toLowerCase();
  const nextParam = req.body?.next || req.query?.next || '/';
  const safeNext = MagicLinkService.validateRedirectUrl(nextParam);

  if (!email) {
    return res.status(400).json({ success: false, error: 'Email wajib diisi.', code: 'EMAIL_REQUIRED' });
  }

  // 60-second cooldown per email
  const now = Date.now();
  const lastSent = verificationResendCooldowns.get(email) || 0;
  if (now - lastSent < 60000) {
    const remaining = Math.ceil((60000 - (now - lastSent)) / 1000);
    return res.status(429).json({
      success: false,
      error: `Silakan tunggu ${remaining} detik sebelum meminta email verifikasi lagi.`,
      code: 'RATE_LIMITED',
      retryAfter: remaining,
      cooldown_remaining: remaining
    });
  }

  if (!user) {
    user = await userRepo.getUserByEmail(email) || (state.users || []).find(u => u.email && u.email.toLowerCase() === email);
  }
  if (!user) {
    return res.status(200).json({
      success: true,
      message: 'Jika email terdaftar, email verifikasi telah dikirim.',
      cooldownSeconds: 60,
      cooldown_seconds: 60
    });
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  if (!state.email_verification_tokens) state.email_verification_tokens = [];
  state.email_verification_tokens.push({
    id: `evt-${uuidv4()}`,
    user_id: user.id,
    email: user.email,
    token_hash: tokenHash,
    next: safeNext,
    expires_at: expiresAt,
    used: false
  });

  verificationResendCooldowns.set(email, now);

  const baseUrl = MagicLinkService.resolveBaseUrl();
  const verifyUrl = `${baseUrl}/verify-email?token=${rawToken}&next=${encodeURIComponent(safeNext)}`;

  try {
    await emailService.sendVerificationEmail({
      to: user.email,
      code: rawToken,
      name: user.name || 'Pengguna Tikum'
    });
  } catch (err) {
    console.error('[AuthRouter:VerifyEmail] Failed to send email:', err.message);
  }

  return res.status(200).json({
    success: true,
    message: 'Email verifikasi telah dikirim. Periksa kotak masuk Anda.',
    cooldownSeconds: 60,
    cooldown_seconds: 60
  });
});

/**
 * GET /api/auth/verify-email
 * Verifies email token, marks email_verified = true, establishes session, and redirects to safe next.
 */
router.get('/verify-email', async (req, res) => {
  const token = req.query.token;
  const nextParam = req.query.next;
  const safeNext = MagicLinkService.validateRedirectUrl(nextParam);

  if (!token) {
    if (req.accepts('json') && !req.accepts('html')) {
      return res.status(400).json({ success: false, error: 'Token verifikasi diperlukan.', code: 'INVALID_TOKEN' });
    }
    return res.redirect(`/login?error=INVALID_TOKEN&next=${encodeURIComponent(safeNext)}`);
  }

  const tokenHash = crypto.createHash('sha256').update(String(token).trim()).digest('hex');
  let tokenRecord = (state.email_verification_tokens || []).find(
    t => t.token_hash === tokenHash && !t.used
  );

  const userRepo = getUserRepository();
  if (!tokenRecord && userRepo && typeof userRepo.getMagicLinkTokenByHash === 'function') {
    try {
      const dbToken = await userRepo.getMagicLinkTokenByHash(tokenHash);
      if (dbToken && !dbToken.used && !dbToken.db_expired) {
        tokenRecord = {
          id: dbToken.id,
          user_id: dbToken.user_id,
          email: dbToken.email,
          token_hash: dbToken.token_hash,
          next: dbToken.redirect_url || safeNext,
          expires_at: dbToken.expires_at,
          used: false
        };
      }
    } catch (_) {}
  }

  if (!tokenRecord || new Date(tokenRecord.expires_at).getTime() < Date.now()) {
    if (req.accepts('json') && !req.accepts('html')) {
      return res.status(400).json({ success: false, error: 'Token verifikasi tidak valid atau kedaluwarsa.', code: 'TOKEN_EXPIRED' });
    }
    return res.redirect(`/login?error=TOKEN_EXPIRED&next=${encodeURIComponent(safeNext)}`);
  }

  // Mark token used
  tokenRecord.used = true;
  tokenRecord.used_at = new Date().toISOString();
  if (userRepo && typeof userRepo.consumeMagicLinkToken === 'function') {
    await userRepo.consumeMagicLinkToken(tokenHash).catch(() => {});
  }

  const user = (tokenRecord.user_id ? await userRepo.getUserById(tokenRecord.user_id) : null) ||
    (tokenRecord.email ? await userRepo.getUserByEmail(tokenRecord.email) : null) ||
    (state.users || []).find(u => (tokenRecord.user_id && u.id === tokenRecord.user_id) || (tokenRecord.email && u.email && u.email.toLowerCase() === tokenRecord.email.toLowerCase()));
  if (!user) {
    if (req.accepts('json') && !req.accepts('html')) {
      return res.status(404).json({ success: false, error: 'Pengguna tidak ditemukan.', code: 'USER_NOT_FOUND' });
    }
    return res.redirect('/login?error=USER_NOT_FOUND');
  }

  // Update user email_verified in Postgres & memory
  const meta = { ...(user.metadata && typeof user.metadata === 'object' ? user.metadata : {}), email_verified: true, email_verified_at: new Date().toISOString() };
  await userRepo.updateUser(user.id, { metadata: meta }).catch(() => {});
  user.email_verified = true;
  user.metadata = meta;
  const memUser = (state.users || []).find(u => u.id === user.id);
  if (memUser) {
    memUser.email_verified = true;
    memUser.metadata = meta;
  }

  // Create or refresh session
  const ip = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers['user-agent'] || null;
  const sessionRes = await userRepo.createSession({ userId: user.id, role: user.role, ip, userAgent });
  const session = sessionRes.session;

  const cookieOptions = [
    `session_token=${session.session_token}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${24 * 60 * 60}`
  ];
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    cookieOptions.push('Secure');
  }
  res.setHeader('Set-Cookie', cookieOptions.join('; '));

  // Determine landing route
  const targetNext = MagicLinkService.validateRedirectUrl(tokenRecord.next || nextParam || '/');
  const sellerProfile = await userRepo.getSellerProfile(user.id);
  const fullName = user.name || '';
  const phone = user.phone || meta.whatsapp || '';
  const isSeller = (user.role || '').toUpperCase() === 'SELLER';

  let redirectDestination = targetNext;
  if (isSeller) {
    const isSellerComplete = Boolean(fullName && phone && (meta.address || meta.city) && (sellerProfile?.payout_bank || meta.payout_bank_name) && (sellerProfile?.payout_account_masked || meta.payout_account_number));
    if (!isSellerComplete) {
      redirectDestination = `/profile?setup=seller&next=${encodeURIComponent(targetNext)}&verified=true`;
    } else {
      redirectDestination = `${targetNext}${targetNext.includes('?') ? '&' : '?'}verified=true`;
    }
  } else {
    const isBuyerComplete = Boolean(fullName && phone);
    if (!isBuyerComplete) {
      redirectDestination = `/profile?setup=buyer&next=${encodeURIComponent(targetNext)}&verified=true`;
    } else {
      redirectDestination = `${targetNext}${targetNext.includes('?') ? '&' : '?'}verified=true`;
    }
  }

  if (req.accepts('json') && !req.accepts('html')) {
    return res.status(200).json({
      success: true,
      email_verified: true,
      redirect: redirectDestination,
      user: { id: user.id, email: user.email, name: user.name, role: user.role }
    });
  }

  return res.redirect(redirectDestination);
});

/**
 * POST /api/auth/password-reset/request
 * Request user password reset link.
 * Generic response prevents email enumeration.
 */
router.post('/password-reset/request', async (req, res) => {
  const { email } = req.body || {};
  if (!email || typeof email !== 'string' || !email.trim()) {
    return res.status(400).json({ error: 'Email is required', code: 'INVALID_EMAIL' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const userRepo = getUserRepository();
  const user = await userRepo.getUserByEmail(normalizedEmail) || (state.users || []).find(
    u => u.email && u.email.toLowerCase() === normalizedEmail
  );

  const genericResponse = {
    success: true,
    message: 'Jika identitas diizinkan, permintaan diproses. Penerimaan email belum dikonfirmasi.'
  };

  if (!user || normalizedEmail === ADMIN_EMAIL || isAdminRole(user.role)) {
    return res.status(200).json(genericResponse);
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const now = Date.now();
  const expiresAt = new Date(now + 30 * 60 * 1000).toISOString(); // 30 minutes

  const tokenRecord = {
    id: `uprt-${uuidv4()}`,
    user_id: user.id,
    email: user.email,
    token_hash: tokenHash,
    created_at: new Date(now).toISOString(),
    expires_at: expiresAt,
    used: false,
    used_at: null,
    ip_address: req.ip || req.connection?.remoteAddress || null
  };

  if (!state.password_reset_tokens) {
    state.password_reset_tokens = [];
  }
  state.password_reset_tokens.push(tokenRecord);

  const resetUrl = `https://tikum.app/auth/reset-password?token=${rawToken}`;

  try {
    await emailService.sendPasswordResetEmail({
      to: user.email,
      resetToken: rawToken,
      resetUrl,
      name: user.name
    });
  } catch (err) {
    console.error('[AuthRouter:PasswordReset] Failed to send reset email:', err.message);
  }

  userRepo.recordAuthAudit({
    userId: user.id,
    eventType: 'PASSWORD_RESET_REQUESTED',
    success: true,
    ipAddress: tokenRecord.ip_address,
    metadata: { tokenId: tokenRecord.id }
  }).catch(() => {});

  recordAuditLog('AUTH', user.id, 'PASSWORD_RESET_REQUESTED', 'SYSTEM', {
    ip: tokenRecord.ip_address,
    token_id: tokenRecord.id
  }).catch(() => {});

  return res.status(200).json(genericResponse);
});

/**
 * POST /api/auth/password-reset/confirm
 * Verifies reset token and updates user password.
 */
router.post('/password-reset/confirm', async (req, res) => {
  const { token, newPassword } = req.body || {};

  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: 'Token reset password is required', code: 'INVALID_TOKEN' });
  }

  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 8) {
    return res.status(400).json({ error: 'Password baru minimal 8 karakter', code: 'INVALID_PASSWORD' });
  }

  const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');
  const tokenRecord = (state.password_reset_tokens || []).find(
    t => t.token_hash === tokenHash && !t.used
  );

  if (!tokenRecord) {
    return res.status(400).json({ error: 'Token tidak valid atau sudah pernah digunakan', code: 'INVALID_TOKEN' });
  }

  const isExpired = new Date(tokenRecord.expires_at).getTime() < Date.now();
  if (isExpired) {
    return res.status(400).json({ error: 'Token reset password telah kedaluwarsa', code: 'TOKEN_EXPIRED' });
  }

  const userRepo = getUserRepository();
  const user = await userRepo.getUserById(tokenRecord.user_id) || (state.users || []).find(u => u.id === tokenRecord.user_id || u.email === tokenRecord.email);
  if (!user) {
    return res.status(404).json({ error: 'Pengguna tidak ditemukan', code: 'USER_NOT_FOUND' });
  }

  tokenRecord.used = true;
  tokenRecord.used_at = new Date().toISOString();

  const newHash = bcrypt.hashSync(newPassword, 12);
  await userRepo.updateUserPassword(user.id, newHash);

  // Update in-memory user record
  user.password = newHash;
  user.password_hash = newHash;
  user.updated_at = new Date().toISOString();

  // Invalidate all active sessions for user in durable database & local store
  await userRepo.revokeAllUserSessions(user.id, null, 'USER_PASSWORD_RESET');
  SessionStore.invalidateAllSessions(user.id);

  userRepo.recordAuthAudit({
    userId: user.id,
    eventType: 'PASSWORD_RESET_COMPLETED',
    success: true,
    ipAddress: req.ip || req.connection?.remoteAddress || null
  }).catch(() => {});

  recordAuditLog('AUTH', user.id, 'PASSWORD_RESET_COMPLETED', user.id, {
    ip: req.ip || req.connection?.remoteAddress || null
  }).catch(() => {});

  return res.status(200).json({
    success: true,
    message: 'Password berhasil diperbarui. Silakan login kembali.'
  });
});

/**
 * POST /api/auth/magic-link
 * Request passwordless authentication link.
 */
router.post('/magic-link', async (req, res) => {
  const { email, redirectUrl } = req.body || {};
  const { resolveRequestLocale } = require('../i18n');
  const locale = resolveRequestLocale(req);
  const ip = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers['user-agent'] || null;

  try {
    const result = await MagicLinkService.requestMagicLink({
      email,
      ip,
      userAgent,
      redirectUrl,
      lang: locale
    });

    res.status(200).json(result);
  } catch (err) {
    const statusCode = err.status || (err.code === 'INVALID_EMAIL' ? 400 : (err.code === 'RATE_LIMIT_EXCEEDED' ? 429 : 500));
    res.status(statusCode).json({
      error: err.message,
      code: err.code || 'AUTH_REQUEST_FAILED',
      ...(err.retryAfter ? { retryAfter: err.retryAfter } : {})
    });
  }
});

/**
 * HEAD /api/auth/verify
 * Email client / security scanner preflight guard: never consume single-use token on HEAD requests.
 */
router.head('/verify', (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  return res.status(200).end();
});

/**
 * GET /api/auth/verify
 * Verifies single-use magic link token and establishes session.
 */
router.get('/verify', (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  return res.type('html').send('<!doctype html><html lang="id"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Verifikasi TIKUM</title><h1>Masuk ke TIKUM</h1><p id="status">Klik tombol untuk menggunakan tautan sekali pakai.</p><button id="verify" type="button">Konfirmasi masuk</button><script src="/js/auth-verify.js" defer></script></html>');
});
router.post('/verify', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  if (req.method === 'HEAD') {
    return res.status(200).end();
  }

  const token = req.body?.token;
  const redirectParam = req.body?.redirect;
  const ip = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers['user-agent'] || null;
  const acceptsJson = true;

  try {
    const verification = await MagicLinkService.verifyMagicLink({
      token,
      ip,
      userAgent,
      redirectUrl: redirectParam
    });

    const sessionToken = verification.session.session_token;
    const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL;

    // Set secure HttpOnly session cookie
    const cookieOptions = [
      `session_token=${sessionToken}`,
      'HttpOnly',
      'Path=/',
      'SameSite=Lax',
      `Max-Age=${24 * 60 * 60}`
    ];
    if (isProd) {
      cookieOptions.push('Secure');
    }

    res.setHeader('Set-Cookie', cookieOptions.join('; '));

    if (acceptsJson) {
      return res.status(200).json({
        success: true,
        message: 'Authentication successful',
        session_token: sessionToken,
        user: verification.user,
        redirect: verification.redirectUrl
      });
    } else {
      return res.redirect(verification.redirectUrl || '/');
    }
  } catch (err) {
    const statusCode = err.status || 401;

    if (acceptsJson) {
      return res.status(statusCode).json({
        error: err.message,
        code: err.code || 'VERIFICATION_FAILED'
      });
    } else {
      const safeCode = encodeURIComponent(err.code || 'INVALID_TOKEN');
      return res.redirect(`/login?error=${safeCode}`);
    }
  }
});

/**
 * PUT /api/auth/me/preferences/locale
 * Persists authenticated user's explicit language preference across sessions/devices.
 * Rejects unsupported and reserved future locales (km-KH, my-MM, lo-LA).
 */
router.put('/me/preferences/locale', requireAuth, async (req, res) => {
  try {
    const { parseStrictLocale, getLocaleMeta } = require('../i18n');
    const rawLocale = req.body && (req.body.locale || req.body.lang);
    const parsed = parseStrictLocale(typeof rawLocale === 'string' ? rawLocale : '');
    if (!parsed) {
      return res.status(400).json({ success: false, error: 'Unsupported or reserved locale.', code: 'UNSUPPORTED_LOCALE' });
    }
    const userRepo = getUserRepository();
    const user = await userRepo.getUserById(req.user.id) || req.user;
    const meta = { ...(user.metadata && typeof user.metadata === 'object' ? user.metadata : {}), preferred_locale: parsed };
    await userRepo.updateUser(req.user.id, { metadata: meta });
    const memUser = (state.users || []).find(u => u.id === req.user.id);
    if (memUser) memUser.metadata = { ...(memUser.metadata || {}), preferred_locale: parsed };

    const locMeta = getLocaleMeta(parsed);
    const cookieOpts = ['Path=/', 'SameSite=Lax', 'Max-Age=31536000'];
    res.setHeader('Set-Cookie', [
      `tikum_locale=${encodeURIComponent(parsed)}; ${cookieOpts.join('; ')}`,
      `tikum_lang=${encodeURIComponent(parsed)}; ${cookieOpts.join('; ')}`
    ]);
    return res.status(200).json({
      success: true,
      preferred_locale: parsed,
      bcp47: locMeta.bcp47,
      native: locMeta.native
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to save locale preference.', code: 'LOCALE_SAVE_FAILED' });
  }
});

/**
 * GET /api/auth/session
 * Returns trusted identity & active session metadata.
 */
router.get('/session', authenticate, (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.status(200).json({
    authenticated: true,
    user: {
      id: req.user.id,
      name: req.user.name,
      email: req.user.email,
      role: req.user.role,
      status: req.user.status || 'ACTIVE',
      created_at: req.user.created_at,
      preferred_locale: (req.user.metadata && req.user.metadata.preferred_locale) || null
    },
    session: {
      created_at: req.session.created_at,
      expires_at: req.session.expires_at,
      session_token: req.session.session_token
    }
  });
});

/**
 * POST /api/auth/logout
 * Terminates active session in durable database & local store, clears cookie.
 */
router.post('/logout', async (req, res) => {
  if (req.adminAuthenticated || parseCookies(req.headers.cookie).session_token?.startsWith('adm-')) {
    return require('../middleware/adminSecurity').adminOrigin(req, res, async () => {
      try {
        const token = req.session?.session_token || parseCookies(req.headers.cookie).session_token;
        await require('../storage/AdminSecurityStore').adminSecurityStore.revoke(token);
        const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL;
        res.setHeader('Set-Cookie', `session_token=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`);
        return res.json({ success: true });
      } catch (_) { return res.status(503).json({ code: 'ADMIN_AUTH_UNAVAILABLE' }); }
    });
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  const user = req.user || resolveUser(req);
  let token = req.session?.session_token;

  if (!token) {
    const authHeader = req.header ? (req.header('authorization') || req.header('x-session-token')) : null;
    if (authHeader) {
      token = authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : authHeader.trim();
    }
  }

  if (!token && req.headers && req.headers.cookie) {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.session_token) token = cookies.session_token.trim();
  }

  if (!token && req.body?.session_token) {
    token = req.body.session_token.trim();
  }

  const userRepo = getUserRepository();
  if (token) {
    await userRepo.revokeSession(token, 'USER_LOGOUT');
    SessionStore.revokeSession(token, 'USER_LOGOUT');
    if (state.sessions) {
      state.sessions = state.sessions.filter(s => s.session_token !== token);
    }
  }

  // Clear cookie (matching Secure attribute in production)
  const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL;
  const clearCookieOpts = [
    'session_token=',
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
    'SameSite=Lax'
  ];
  if (isProd) {
    clearCookieOpts.push('Secure');
  }
  res.setHeader('Set-Cookie', clearCookieOpts.join('; '));

  const actorId = user ? user.id : 'ANONYMOUS';
  const tokenHash = token ? crypto.createHash('sha256').update(token).digest('hex') : null;
  userRepo.recordAuthAudit({
    userId: user ? user.id : null,
    eventType: 'USER_LOGOUT',
    success: true,
    ipAddress: req.ip || req.connection?.remoteAddress || null,
    userAgent: req.headers['user-agent'] || null,
    metadata: { tokenRevoked: !!token }
  }).catch(() => {});

  recordAuditLog('AUTH', actorId, 'SESSION_REVOKED', 'SYSTEM', {
    session_token_hash: tokenHash,
    user_id: user ? user.id : null
  }).catch(() => {});

  recordAuditLog('AUTH', actorId, 'LOGOUT', 'USER', {
    user_id: user ? user.id : null
  }).catch(() => {});

  res.status(200).json({
    success: true,
    message: 'Logged out successfully'
  });
});

module.exports = router;

/**
 * TIKUM / ARGUS — In-Memory User & Authentication Repository
 *
 * Mock implementation used strictly in isolated tests without PostgreSQL.
 */

const crypto = require('crypto');
const { UserRepository } = require('./UserRepository');

class InMemoryUserRepository extends UserRepository {
  constructor() {
    super();
    this.users = new Map();
    this.userRoles = new Map(); // userId -> Set of roles
    this.sessions = new Map();  // tokenHash -> session
    this.magicLinkTokens = new Map(); // tokenHash -> tokenRecord
    this.auditEvents = [];
    this.initialized = false;
  }

  async ensureInitialized() {
    if (!this.initialized) await this.init();
  }

  async init() {
    this.seedBaseline();
    this.initialized = true;
    return true;
  }

  seedBaseline() {
    const defaultHash = '$2b$12$4S3malXpyvpXvygwPeNE1.Yc6W2iP9APUve9Gi1EqG3Jt39bDUZS.'; // 'pilot123'
    const baseline = [
      { id: 'admin-1', email: 'ops@argus.id', name: 'Trust Officer ARGUS', role: 'ADMIN', password_hash: defaultHash },
      { id: 'seller-1', email: 'budi.seller@example.com', name: 'Budi Santoso', role: 'SELLER', password_hash: defaultHash },
      { id: 'buyer-1', email: 'dewi.buyer@example.com', name: 'Dewi Lestari', role: 'BUYER', password_hash: defaultHash },
      { id: 'buyer-2', email: 'rina.buyer@example.com', name: 'Rina Wijaya', role: 'BUYER', password_hash: defaultHash },
      { id: 'pic-1', email: 'pic.test@argus.id', name: 'Test PIC Officer', role: 'pic', password_hash: defaultHash },
      { id: 'seller-xp-1', email: 'seller-xp-1@test.tikum.app', name: 'Seller Cross-Process', role: 'SELLER', password_hash: defaultHash },
      { id: 'buyer-xp-1', email: 'buyer-xp-1@test.tikum.app', name: 'Buyer Cross-Process', role: 'BUYER', password_hash: defaultHash }
    ];

    const nowIso = new Date().toISOString();
    for (const u of baseline) {
      if (!this.users.has(u.id)) {
        const initialMetadata = (u.id === 'seller-1' || u.id === 'seller-xp-1')
          ? {
              seller_profile: {
                user_id: u.id,
                kyc_status: 'VERIFIED',
                nik_hash: 'hash-ktp-budi-327101',
                active_listing_limit: 10,
                verified_at: nowIso,
                verified_by: 'SYSTEM',
                updated_at: nowIso
              }
            }
          : {};
        this.users.set(u.id, {
          ...u,
          display_name: u.name,
          status: 'ACTIVE',
          metadata: initialMetadata,
          created_at: nowIso,
          updated_at: nowIso,
          last_login_at: null
        });
        const roles = new Set([u.role]);
        this.userRoles.set(u.id, roles);
      }
    }
  }

  async createUser(userData) {
    await this.ensureInitialized();
    const id = userData.id || `usr-${crypto.randomUUID()}`;
    const rawEmail = userData.email ? String(userData.email).trim() : null;
    const normEmail = rawEmail ? rawEmail.toLowerCase() : null;
    const rawUsername = userData.username ? String(userData.username).trim() : null;
    const normUsername = rawUsername ? rawUsername.toLowerCase() : null;

    for (const u of this.users.values()) {
      if (normEmail && u.email && u.email.toLowerCase() === normEmail) {
        const err = new Error('User with this email already exists');
        err.code = 'IDENTITY_CONFLICT';
        err.status = 409;
        throw err;
      }
      if (normUsername && u.username && u.username.toLowerCase() === normUsername) {
        const err = new Error('User with this username already exists');
        err.code = 'IDENTITY_CONFLICT';
        err.status = 409;
        throw err;
      }
    }

    const role = (userData.role || 'BUYER').toUpperCase();
    const user = {
      id,
      email: rawEmail,
      username: rawUsername,
      name: userData.name || userData.displayName || 'User',
      display_name: userData.display_name || userData.displayName || userData.name || 'User',
      phone: userData.phone || null,
      role,
      status: (userData.status || 'ACTIVE').toUpperCase(),
      password_hash: userData.password_hash || userData.passwordHash || null,
      metadata: userData.metadata ? { ...userData.metadata } : {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      last_login_at: null
    };

    this.users.set(id, user);
    this.userRoles.set(id, new Set([role]));
    return user;
  }

  async getUserById(id, includeSecrets = false) {
    await this.ensureInitialized();
    const user = this.users.get(id);
    if (!user) return null;
    if (includeSecrets) return { ...user };
    const { password_hash, ...safe } = user;
    return safe;
  }

  async getUserByEmail(email, includeSecrets = false) {
    await this.ensureInitialized();
    if (!email) return null;
    const norm = String(email).trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.email && u.email.toLowerCase() === norm) {
        if (includeSecrets) return { ...u };
        const { password_hash, ...safe } = u;
        return safe;
      }
    }
    return null;
  }

  async getUserByUsername(username, includeSecrets = false) {
    await this.ensureInitialized();
    if (!username) return null;
    const norm = String(username).trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.username && u.username.toLowerCase() === norm) {
        if (includeSecrets) return { ...u };
        const { password_hash, ...safe } = u;
        return safe;
      }
    }
    return null;
  }

  async updateUser(id, updates) {
    await this.ensureInitialized();
    const user = this.users.get(id);
    if (!user) return null;
    const mergedUpdates = { ...updates };
    if (updates && updates.metadata && typeof updates.metadata === 'object') {
      mergedUpdates.metadata = {
        ...(user.metadata || {}),
        ...updates.metadata
      };
    }
    Object.assign(user, mergedUpdates, { updated_at: new Date().toISOString() });
    return this.getUserById(id);
  }

  async updateUserPassword(id, passwordHash) {
    await this.ensureInitialized();
    const user = this.users.get(id);
    if (!user) return false;
    user.password_hash = passwordHash;
    user.updated_at = new Date().toISOString();
    return true;
  }

  async updateUserStatus(id, status) {
    await this.ensureInitialized();
    const user = this.users.get(id);
    if (!user) return null;
    user.status = status.toUpperCase();
    user.updated_at = new Date().toISOString();
    return { id: user.id, status: user.status };
  }

  async listUsers(filter = {}) {
    await this.ensureInitialized();
    let list = Array.from(this.users.values());
    if (filter.role) {
      list = list.filter(u => (u.role || '').toUpperCase() === filter.role.toUpperCase());
    }
    if (filter.status) {
      list = list.filter(u => (u.status || '').toUpperCase() === filter.status.toUpperCase());
    }
    return list;
  }

  async listAllUsers(filter = {}) {
    return this.listUsers(filter);
  }

  async createSession({ userId, role, ip = null, userAgent = null, ttlMs = 24 * 60 * 60 * 1000, token = null }) {
    if (userId === 'admin' || userId === 'admin@tikum.app' || (process.env.NODE_ENV !== 'test' && require('../config/adminIdentity').isAdminRole(role))) {
      throw new Error('ADMIN_MAGIC_LINK_REQUIRED');
    }
    await this.ensureInitialized();
    if (userId && !this.users.has(userId)) {
      try {
        const { state } = require('../database');
        const memU = (state.users || []).find(u => u.id === userId);
        if (memU) {
          this.users.set(userId, { ...memU });
        }
      } catch (_) {}
    }
    const rawToken = token || (process.env.NODE_ENV === 'test' && require('../config/adminIdentity').isAdminRole(role)
      ? `adm-test-${crypto.randomBytes(16).toString('hex')}`
      : `ses-${crypto.randomBytes(24).toString('hex')}`);
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

    if (process.env.NODE_ENV === 'test' && require('../config/adminIdentity').isAdminRole(role)) {
      try {
        const { adminSecurityStore } = require('./AdminSecurityStore');
        adminSecurityStore.registerTestSession(rawToken, { id: userId, role }, ttlMs);
      } catch (_) {}
    }

    // Enforce concurrent session limit (max 3 active sessions per user)
    const activeSessions = [];
    for (const [h, s] of this.sessions.entries()) {
      if (s.user_id === userId && !s.revoked && new Date(s.expires_at) > now) {
        activeSessions.push(s);
      }
    }
    if (activeSessions.length >= 3) {
      activeSessions.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      const toRevoke = activeSessions.length - 3 + 1;
      for (let i = 0; i < toRevoke; i++) {
        activeSessions[i].revoked = true;
        activeSessions[i].revoked_at = now.toISOString();
        activeSessions[i].revoked_reason = 'CONCURRENT_SESSION_LIMIT';
      }
    }

    const session = {
      id: `ses-${crypto.randomUUID()}`,
      user_id: userId,
      session_token_hash: tokenHash,
      role: role.toUpperCase(),
      ip_address: ip,
      user_agent: userAgent,
      expires_at: expiresAt,
      revoked: false,
      revoked_at: null,
      revoked_reason: null,
      created_at: now.toISOString(),
      last_seen_at: now.toISOString()
    };

    this.sessions.set(tokenHash, session);
    return {
      rawToken,
      session: {
        ...session,
        session_token: rawToken
      }
    };
  }

  async getSessionByTokenHash(tokenHashOrRaw) {
    await this.ensureInitialized();
    if (!tokenHashOrRaw) return null;

    let session = this.sessions.get(tokenHashOrRaw);
    if (!session) {
      const hash = crypto.createHash('sha256').update(tokenHashOrRaw).digest('hex');
      session = this.sessions.get(hash);
    }

    if (!session || session.revoked) return null;
    if (new Date(session.expires_at) <= new Date()) return null;

    let user = this.users.get(session.user_id);
    if (!user) {
      try {
        const { state } = require('../database');
        const memU = (state.users || []).find(u => u.id === session.user_id);
        if (memU) {
          user = { ...memU };
          this.users.set(user.id, user);
        }
      } catch (_) {}
    }
    if (!user || user.status !== 'ACTIVE') return null;

    session.last_seen_at = new Date().toISOString();

    return {
      session: {
        id: session.id,
        user_id: session.user_id,
        role: session.role,
        expires_at: session.expires_at,
        created_at: session.created_at,
        last_seen_at: session.last_seen_at
      },
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        display_name: user.display_name,
        role: user.role,
        status: user.status,
        metadata: {
          preferred_locale: (user.metadata && user.metadata.preferred_locale) || null
        }
      }
    };
  }

  async revokeSession(tokenHashOrRaw, reason = 'LOGOUT') {
    await this.ensureInitialized();
    if (!tokenHashOrRaw) return false;

    let session = this.sessions.get(tokenHashOrRaw);
    if (!session) {
      const hash = crypto.createHash('sha256').update(tokenHashOrRaw).digest('hex');
      session = this.sessions.get(hash);
    }

    if (session && !session.revoked) {
      session.revoked = true;
      session.revoked_at = new Date().toISOString();
      session.revoked_reason = reason;
      return true;
    }
    return false;
  }

  async revokeAllUserSessions(userId, exceptTokenHashOrRaw = null, reason = 'SECURITY_REVOCATION') {
    await this.ensureInitialized();
    let count = 0;
    const exceptHash = exceptTokenHashOrRaw
      ? crypto.createHash('sha256').update(exceptTokenHashOrRaw).digest('hex')
      : null;

    for (const [hash, session] of this.sessions.entries()) {
      if (session.user_id === userId && !session.revoked) {
        if (exceptTokenHashOrRaw && (hash === exceptTokenHashOrRaw || hash === exceptHash)) continue;
        session.revoked = true;
        session.revoked_at = new Date().toISOString();
        session.revoked_reason = reason;
        count++;
      }
    }
    return count;
  }

  async listActiveSessionsForUser(userId) {
    await this.ensureInitialized();
    const now = new Date();
    const list = [];
    for (const s of this.sessions.values()) {
      if (s.user_id === userId && !s.revoked && new Date(s.expires_at) > now) {
        list.push({
          id: s.id,
          user_id: s.user_id,
          role: s.role,
          ip_address: s.ip_address || null,
          user_agent: s.user_agent || null,
          created_at: s.created_at,
          last_seen_at: s.last_seen_at,
          expires_at: s.expires_at
        });
      }
    }
    return list.sort((a, b) => new Date(b.last_seen_at || 0) - new Date(a.last_seen_at || 0));
  }

  async getUserRoles(userId) {
    await this.ensureInitialized();
    const roles = this.userRoles.get(userId);
    return roles ? Array.from(roles) : [];
  }

  async assignUserRole(userId, role, assignedBy = 'SYSTEM') {
    await this.ensureInitialized();
    let roles = this.userRoles.get(userId);
    if (!roles) {
      roles = new Set();
      this.userRoles.set(userId, roles);
    }
    roles.add(role.toUpperCase());
    return { user_id: userId, role: role.toUpperCase(), assigned_by: assignedBy };
  }

  async revokeUserRole(userId, role) {
    await this.ensureInitialized();
    const roles = this.userRoles.get(userId);
    if (roles) {
      return roles.delete(role.toUpperCase());
    }
    return false;
  }

  async saveMagicLinkToken(tokenRecord) {
    await this.ensureInitialized();
    if (!tokenRecord || !tokenRecord.token_hash) return null;
    const copy = {
      id: tokenRecord.id,
      user_id: tokenRecord.user_id || null,
      email: String(tokenRecord.email || '').toLowerCase().trim(),
      token_hash: tokenRecord.token_hash,
      created_at: tokenRecord.created_at || new Date().toISOString(),
      expires_at: tokenRecord.expires_at,
      used: Boolean(tokenRecord.used),
      used_at: tokenRecord.used_at || null,
      ip_address: tokenRecord.ip_address || null,
      user_agent: tokenRecord.user_agent || null,
      redirect_url: tokenRecord.redirect_url || '/'
    };
    this.magicLinkTokens.set(copy.token_hash, copy);
    return { ...copy };
  }

  async getMagicLinkTokenByHash(tokenHash) {
    await this.ensureInitialized();
    if (!tokenHash) return null;
    const rec = this.magicLinkTokens.get(tokenHash);
    if (!rec) return null;
    return {
      ...rec,
      db_expired: Boolean(!rec.expires_at || new Date(rec.expires_at) <= new Date())
    };
  }

  async consumeMagicLinkToken(tokenHash, usedAtIso = new Date().toISOString()) {
    await this.ensureInitialized();
    if (!tokenHash) return false;
    const rec = this.magicLinkTokens.get(tokenHash);
    if (!rec || rec.used) return false;
    if (!rec.expires_at || new Date(rec.expires_at) <= new Date()) return false;
    rec.used = true;
    rec.used_at = usedAtIso;
    return true;
  }

  async recordAuthAudit(auditData) {
    await this.ensureInitialized();
    const record = {
      id: `aae-${crypto.randomUUID()}`,
      user_id: auditData.userId || null,
      event_type: auditData.eventType,
      success: auditData.success !== false,
      ip_address: auditData.ipAddress || null,
      user_agent: auditData.userAgent || null,
      metadata: auditData.metadata || {},
      created_at: new Date().toISOString()
    };
    this.auditEvents.push(record);
    return record;
  }

  async listRecentAuthAuditEvents(limit = 100, userId = null) {
    await this.ensureInitialized();
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
    let filtered = this.auditEvents;
    if (userId) {
      filtered = filtered.filter(e => e.user_id === userId);
    }
    return filtered
      .slice(-safeLimit)
      .reverse()
      .map(e => ({
        id: e.id,
        user_id: e.user_id,
        event_type: e.event_type,
        success: e.success,
        ip_address: e.ip_address,
        user_agent: e.user_agent,
        created_at: e.created_at
      }));
  }

  async getSellerProfile(userId) {
    await this.ensureInitialized();
    if (!userId) return null;
    const user = this.users.get(userId);
    if (!user) return null;
    const sp = user.metadata && user.metadata.seller_profile ? user.metadata.seller_profile : null;
    if (!sp) return null;
    return {
      user_id: user.id,
      kyc_status: sp.kyc_status || 'UNVERIFIED',
      active_listing_limit: typeof sp.active_listing_limit === 'number' ? sp.active_listing_limit : 10,
      nik_hash: sp.nik_hash || null,
      display_name: sp.display_name || user.display_name || user.name || null,
      payout_bank: sp.payout_bank || null,
      payout_account_masked: sp.payout_account_masked || null,
      requested_at: sp.requested_at || null,
      verified_at: sp.verified_at || null,
      verified_by: sp.verified_by || null,
      rejection_reason: sp.rejection_reason || null,
      suspension_reason: sp.suspension_reason || null,
      updated_at: sp.updated_at || user.updated_at || null
    };
  }

  async upsertSellerProfile(userId, profileUpdates = {}) {
    await this.ensureInitialized();
    if (!userId) return null;
    const user = this.users.get(userId);
    if (!user) return null;

    const existingMeta = user.metadata && typeof user.metadata === 'object' ? user.metadata : {};
    const existingSp = existingMeta.seller_profile && typeof existingMeta.seller_profile === 'object'
      ? existingMeta.seller_profile
      : {};

    const nowIso = new Date().toISOString();
    const nextSp = {
      ...existingSp,
      user_id: userId,
      kyc_status: profileUpdates.kyc_status || existingSp.kyc_status || 'UNVERIFIED',
      active_listing_limit: typeof profileUpdates.active_listing_limit === 'number'
        ? profileUpdates.active_listing_limit
        : (typeof existingSp.active_listing_limit === 'number' ? existingSp.active_listing_limit : 10),
      ...profileUpdates,
      updated_at: nowIso
    };

    user.metadata = {
      ...existingMeta,
      seller_profile: nextSp
    };
    user.updated_at = nowIso;

    return this.getSellerProfile(userId);
  }

  async listSellerProfiles(filter = {}) {
    await this.ensureInitialized();
    const results = [];
    for (const user of this.users.values()) {
      const sp = await this.getSellerProfile(user.id);
      const isSellerRole = (user.role || '').toUpperCase() === 'SELLER';
      if (sp || isSellerRole) {
        if (filter.kyc_status && (!sp || sp.kyc_status !== filter.kyc_status)) continue;
        results.push({
          user_id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          user_status: user.status,
          kyc_status: sp ? sp.kyc_status : 'UNVERIFIED',
          active_listing_limit: sp ? sp.active_listing_limit : 10,
          seller_profile: sp
        });
      }
    }
    return results;
  }

  reset() {
    this.users.clear();
    this.userRoles.clear();
    this.sessions.clear();
    this.magicLinkTokens.clear();
    this.auditEvents = [];
    this.seedBaseline();
  }
}

module.exports = { InMemoryUserRepository };

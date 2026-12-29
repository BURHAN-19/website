'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getConfig } = require('./env');
const { FileStore, ensureDir } = require('./store');
const sec = require('./security');
const val = require('./validators');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

const BLOCKED_PREFIXES = [
  '/private',
  '/data',
  '/server',
  '/scripts',
  '/lib',
  '/api/', // Handled before static
  '/.env',
  '/.git',
  '/package.json',
  '/serve.ps1',
  '/push.ps1',
  '/vercel.json',
  '/server.js',
  '/readme.md',
];

const PUBLIC_COLLECTIONS = new Set(['notices', 'events', 'gallery', 'staff']);
const ADMIN_COLLECTIONS = new Set(['notices', 'events', 'gallery', 'staff', 'inquiries', 'students', 'fee_records', 'classes']);

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.end(body);
}

function sendRedirect(res, location) {
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.end();
}

function sendFile(res, filePath, contentType) {
  const data = fs.readFileSync(filePath);
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType || MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream');
  res.setHeader('Content-Length', data.length);
  res.end(data);
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Payload too large.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const raw = await readRawBody(req, maxBytes);
  if (!raw.length) return {};
  try {
    const parsed = JSON.parse(raw.toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw Object.assign(new Error('Invalid JSON payload.'), { statusCode: 400 });
  }
}

function createApp(rootDir) {
  const config = getConfig(rootDir);
  if (!config.sessionSecret || config.sessionSecret.length < 32) {
    if (config.isProd) {
      throw new Error('SESSION_SECRET must be set in .env and be at least 32 characters long in production.');
    }
    config.sessionSecret = crypto.randomBytes(48).toString('hex');
  }
  const store = new FileStore(config);
  ensureDir(config.uploadDir);

  function getSession(req) {
    const cookies = sec.parseCookies(req.headers.cookie);
    const cookieVal = cookies[sec.SESSION_COOKIE_NAME];
    if (!cookieVal) return null;
    const rawToken = sec.verifySignedSessionCookieValue(cookieVal, config.sessionSecret);
    if (!rawToken) return null;
    const sessionKey = sec.sha256Hex(rawToken);
    const sessions = store.getSessions();
    const sess = sessions[sessionKey];
    if (!sess || sess.expiresAt <= Date.now()) return null;
    const users = store.getUsers();
    const user = users.find((u) => u.id === sess.userId);
    if (!user) return null;
    return { sessionKey, session: sess, user };
  }

  function createSession(req, res, user, rememberMe = false) {
    const rawToken = sec.randomToken(32);
    const sessionKey = sec.sha256Hex(rawToken);
    const csrfToken = sec.randomToken(24);
    const ttlMs = rememberMe
      ? config.sessionRememberDays * 24 * 60 * 60 * 1000
      : config.sessionTtlHours * 60 * 60 * 1000;
    const now = Date.now();
    const sessions = store.getSessions();
    sessions[sessionKey] = {
      userId: user.id,
      csrfToken,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + ttlMs,
      ip: sec.getClientIp(req),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
    };
    store.saveSessions(sessions);

    const cookieValue = sec.makeSignedSessionCookieValue(rawToken, config.sessionSecret);
    const cookie = sec.serializeCookie(sec.SESSION_COOKIE_NAME, cookieValue, {
      httpOnly: true,
      sameSite: 'Strict',
      secure: sec.shouldUseSecureCookie(req, config),
      maxAge: Math.floor(ttlMs / 1000),
      path: '/',
    });
    res.setHeader('Set-Cookie', cookie);
    return { sessionKey, csrfToken, expiresAt: now + ttlMs };
  }

  function clearSessionCookie(req, res) {
    const cookie = sec.serializeCookie(sec.SESSION_COOKIE_NAME, '', {
      httpOnly: true,
      sameSite: 'Strict',
      secure: sec.shouldUseSecureCookie(req, config),
      maxAge: 0,
      expires: new Date(0),
      path: '/',
    });
    res.setHeader('Set-Cookie', cookie);
  }

  function requireAuth(req, res) {
    const ctx = getSession(req);
    if (!ctx) {
      sendJson(res, 401, { error: 'Authentication required.' });
      return null;
    }
    return ctx;
  }

  function requireCsrf(req, res, session) {
    if (!sec.isAllowedOrigin(req, config)) {
      sendJson(res, 403, { error: 'Cross-origin request blocked.' });
      return false;
    }
    const headerToken = String(req.headers['x-csrf-token'] || '');
    if (!headerToken || !sec.safeEqualString(headerToken, session.csrfToken)) {
      sendJson(res, 403, { error: 'Invalid or missing CSRF token.' });
      return false;
    }
    return true;
  }

  // Rate limiting helpers
  function checkRateLimit(bucketKey, maxAttempts, windowMs, lockoutMs) {
    const limits = store.getRateLimits();
    const now = Date.now();
    const entry = limits[bucketKey];
    if (!entry) return { allowed: true };
    if (entry.lockedUntil && entry.lockedUntil > now) {
      return { allowed: false, retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000) };
    }
    if (now - entry.firstAttemptAt > windowMs) {
      delete limits[bucketKey];
      store.saveRateLimits(limits);
      return { allowed: true };
    }
    if (entry.count >= maxAttempts) {
      entry.lockedUntil = now + lockoutMs;
      limits[bucketKey] = entry;
      store.saveRateLimits(limits);
      return { allowed: false, retryAfterSeconds: Math.ceil(lockoutMs / 1000) };
    }
    return { allowed: true };
  }

  function recordFailure(bucketKey, maxAttempts, windowMs, lockoutMs) {
    const limits = store.getRateLimits();
    const now = Date.now();
    const entry = limits[bucketKey];
    if (!entry || now - entry.firstAttemptAt > windowMs) {
      limits[bucketKey] = { count: 1, firstAttemptAt: now, lockedUntil: 0 };
    } else {
      entry.count += 1;
      if (entry.count >= maxAttempts) {
        entry.lockedUntil = now + lockoutMs;
      }
      limits[bucketKey] = entry;
    }
    store.saveRateLimits(limits);
  }

  function clearFailures(bucketKey) {
    const limits = store.getRateLimits();
    if (limits[bucketKey]) {
      delete limits[bucketKey];
      store.saveRateLimits(limits);
    }
  }

  function safeUser(user) {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      name: user.name,
      role: user.role,
      badge: user.badge || 'Admin',
      avatar: user.avatar || '/assets/images/principal.jpg',
      passwordChangedAt: user.passwordChangedAt,
    };
  }

  function buildPublicContent() {
    const db = store.getDb();
    const content = db.website_content || {};
    const onlyPublished = (arr) => (Array.isArray(arr) ? arr.filter((i) => i.status === 'published') : []);
    return {
      general: content.general || {},
      hero: content.hero || {},
      leadership: content.leadership || {},
      fees: content.fees || {},
      about: content.about || {},
      notices: onlyPublished(db.notices),
      events: onlyPublished(db.events).sort((a, b) => String(a.eventDate || '').localeCompare(String(b.eventDate || ''))),
      gallery: onlyPublished(db.gallery),
      faculty: onlyPublished(db.staff),
    };
  }

  function buildStats() {
    const db = store.getDb();
    const countByPub = (arr) => {
      const list = Array.isArray(arr) ? arr : [];
      const published = list.filter((x) => x.status === 'published').length;
      return { total: list.length, published, draft: list.length - published };
    };
    const inquiries = Array.isArray(db.inquiries) ? db.inquiries : [];
    const students = Array.isArray(db.students) ? db.students : [];
    const fees = Array.isArray(db.fee_records) ? db.fee_records : [];
    const totalBilled = fees.reduce((s, r) => s + (Number(r.netPayable) || 0), 0);
    const totalCollected = fees.filter((r) => r.status === 'paid').reduce((s, r) => s + (Number(r.netPayable) || 0), 0);

    return {
      announcements: countByPub(db.notices),
      events: countByPub(db.events),
      gallery: countByPub(db.gallery),
      faculty: countByPub(db.staff),
      inquiries: {
        total: inquiries.length,
        new: inquiries.filter((i) => i.status === 'new').length,
      },
      students: { total: students.length },
      fees: {
        totalBilled,
        totalCollected,
        recoveryRate: totalBilled > 0 ? Math.round((totalCollected / totalBilled) * 100) : 0,
      },
    };
  }

  async function handle(req, res) {
    try {
      const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      let pathname = decodeURIComponent(parsedUrl.pathname);
      const method = (req.method || 'GET').toUpperCase();

      // Normalize trailing slashes (except root)
      const lowerPath = pathname.toLowerCase();

      const isAdminOrAuth =
        lowerPath === '/admin' ||
        lowerPath.startsWith('/admin/') ||
        lowerPath.startsWith('/api/admin') ||
        lowerPath.startsWith('/api/auth');

      sec.applySecurityHeaders(res, req, { noStore: isAdminOrAuth, isAdmin: isAdminOrAuth });

      // Block private/sensitive paths outright
      if (pathname.includes('..') || pathname.includes('\0') || pathname.includes('\\')) {
        return sendJson(res, 403, { error: 'Forbidden' });
      }
      if (BLOCKED_PREFIXES.some((p) => p !== '/api/' && (lowerPath === p || lowerPath.startsWith(p + '/') || lowerPath.startsWith(p + '.')))) {
        return sendJson(res, 403, { error: 'Forbidden' });
      }

      // ------------------------------------------------------------------
      // 1. AUTH ENDPOINTS
      // ------------------------------------------------------------------
      if (pathname === '/api/auth/csrf' && method === 'GET') {
        const csrf = sec.randomToken(24);
        const cookie = sec.serializeCookie(sec.LOGIN_CSRF_COOKIE_NAME, csrf, {
          httpOnly: false,
          sameSite: 'Strict',
          secure: sec.shouldUseSecureCookie(req, config),
          maxAge: 3600,
          path: '/',
        });
        res.setHeader('Set-Cookie', cookie);
        return sendJson(res, 200, { csrfToken: csrf });
      }

      if (pathname === '/api/auth/me' && method === 'GET') {
        const ctx = requireAuth(req, res);
        if (!ctx) return;
        return sendJson(res, 200, {
          authenticated: true,
          user: safeUser(ctx.user),
          csrfToken: ctx.session.csrfToken,
        });
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        if (!sec.isAllowedOrigin(req, config)) {
          return sendJson(res, 403, { error: 'Cross-origin login blocked.' });
        }
        const cookies = sec.parseCookies(req.headers.cookie);
        const cookieCsrf = cookies[sec.LOGIN_CSRF_COOKIE_NAME] || '';
        const headerCsrf = String(req.headers['x-csrf-token'] || '');
        if (!cookieCsrf || !headerCsrf || !sec.safeEqualString(cookieCsrf, headerCsrf)) {
          return sendJson(res, 403, { error: 'Invalid security token. Please refresh and try again.' });
        }

        const body = await readJsonBody(req, 16 * 1024);
        const identifier = val.cleanStr(body.username || body.email || '', 150).toLowerCase();
        const password = typeof body.password === 'string' ? body.password : '';
        const rememberMe = Boolean(body.rememberMe);
        const ip = sec.getClientIp(req);

        const winMs = config.rateLimitWindowMinutes * 60 * 1000;
        const lockMs = config.rateLimitLockoutMinutes * 60 * 1000;
        const ipKey = `login_ip:${ip}`;
        const userKey = `login_user:${ip}:${identifier}`;

        const ipLimit = checkRateLimit(ipKey, config.rateLimitMaxAttempts * 2, winMs, lockMs);
        if (!ipLimit.allowed) {
          res.setHeader('Retry-After', String(ipLimit.retryAfterSeconds));
          return sendJson(res, 429, {
            error: `Too many failed login attempts. Try again in ${Math.ceil(ipLimit.retryAfterSeconds / 60)} minute(s).`,
            retryAfterSeconds: ipLimit.retryAfterSeconds,
          });
        }
        const usrLimit = checkRateLimit(userKey, config.rateLimitMaxAttempts, winMs, lockMs);
        if (!usrLimit.allowed) {
          res.setHeader('Retry-After', String(usrLimit.retryAfterSeconds));
          return sendJson(res, 429, {
            error: `Account temporarily locked due to repeated failures. Try again in ${Math.ceil(usrLimit.retryAfterSeconds / 60)} minute(s).`,
            retryAfterSeconds: usrLimit.retryAfterSeconds,
          });
        }

        const users = store.getUsers();
        if (users.length === 0) {
          return sendJson(res, 503, {
            error: 'No administrator account exists yet. Run scripts/create-admin.ps1 or scripts/create-admin.js to create the first admin.',
          });
        }

        const user = users.find((u) => u.username === identifier || u.email === identifier);
        const emailAllowed =
          !config.allowedAdminEmails.length ||
          (user && config.allowedAdminEmails.includes(String(user.email || '').toLowerCase()));
        const hashToCheck = user ? user.passwordHash : sec.DUMMY_HASH;
        const ok = sec.verifyPassword(password, hashToCheck) && Boolean(user) && Boolean(emailAllowed);

        if (!ok) {
          recordFailure(ipKey, config.rateLimitMaxAttempts * 2, winMs, lockMs);
          if (identifier) recordFailure(userKey, config.rateLimitMaxAttempts, winMs, lockMs);
          store.logAudit({
            user: identifier || 'Unknown',
            action: 'AUTH_LOGIN_FAILED',
            details: `Failed login attempt from IP ${ip}.`,
            ip,
          });
          return sendJson(res, 401, { error: 'Invalid username/email or password.' });
        }

        clearFailures(ipKey);
        clearFailures(userKey);
        const sess = createSession(req, res, user, rememberMe);
        store.logAudit({
          user: user.name,
          action: 'AUTH_LOGIN',
          details: `Signed in successfully (${user.username}).`,
          ip,
        });
        return sendJson(res, 200, {
          success: true,
          user: safeUser(user),
          csrfToken: sess.csrfToken,
        });
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        const ctx = getSession(req);
        if (ctx) {
          if (!requireCsrf(req, res, ctx.session)) return;
          const sessions = store.getSessions();
          delete sessions[ctx.sessionKey];
          store.saveSessions(sessions);
          store.logAudit({
            user: ctx.user.name,
            action: 'AUTH_LOGOUT',
            details: `Signed out and invalidated session (${ctx.user.username}).`,
            ip: sec.getClientIp(req),
          });
        }
        clearSessionCookie(req, res);
        return sendJson(res, 200, { success: true });
      }

      if (pathname === '/api/auth/change-password' && method === 'POST') {
        const ctx = requireAuth(req, res);
        if (!ctx) return;
        if (!requireCsrf(req, res, ctx.session)) return;

        const body = await readJsonBody(req, 16 * 1024);
        const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
        const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
        const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : newPassword;

        if (!sec.verifyPassword(currentPassword, ctx.user.passwordHash)) {
          return sendJson(res, 400, { error: 'Current password is incorrect.' });
        }
        if (newPassword !== confirmPassword) {
          return sendJson(res, 400, { error: 'New passwords do not match.' });
        }
        if (newPassword === currentPassword) {
          return sendJson(res, 400, { error: 'New password must be different from your current password.' });
        }
        const policyErr = sec.validatePasswordPolicy(newPassword);
        if (policyErr) {
          return sendJson(res, 400, { error: policyErr });
        }

        const users = store.getUsers();
        const idx = users.findIndex((u) => u.id === ctx.user.id);
        if (idx === -1) return sendJson(res, 404, { error: 'User account not found.' });

        users[idx].passwordHash = sec.hashPassword(newPassword, config.pbkdf2Iterations);
        users[idx].passwordChangedAt = new Date().toISOString();
        users[idx].updatedAt = users[idx].passwordChangedAt;
        store.saveUsers(users);

        // Invalidate ALL sessions for this user, then issue a fresh rotated session
        const sessions = store.getSessions();
        for (const [k, s] of Object.entries(sessions)) {
          if (s.userId === ctx.user.id) delete sessions[k];
        }
        store.saveSessions(sessions);
        const nextSess = createSession(req, res, users[idx], false);

        store.logAudit({
          user: ctx.user.name,
          action: 'SECURITY_PASSWORD_CHANGED',
          details: `Password updated and all other sessions invalidated (${ctx.user.username}).`,
          ip: sec.getClientIp(req),
        });
        return sendJson(res, 200, { success: true, csrfToken: nextSess.csrfToken });
      }

      // ------------------------------------------------------------------
      // 2. PUBLIC API ENDPOINTS
      // ------------------------------------------------------------------
      if (pathname === '/api/public/content' && method === 'GET') {
        res.setHeader('Cache-Control', 'no-cache');
        return sendJson(res, 200, buildPublicContent());
      }

      if (pathname === '/api/public/inquiries' && method === 'POST') {
        const ip = sec.getClientIp(req);
        const lim = checkRateLimit(`inq:${ip}`, config.inquiryRateLimitPerHour, 60 * 60 * 1000, 60 * 60 * 1000);
        if (!lim.allowed) {
          res.setHeader('Retry-After', String(lim.retryAfterSeconds));
          return sendJson(res, 429, { error: 'Too many inquiries submitted. Please try again later.' });
        }
        recordFailure(`inq:${ip}`, config.inquiryRateLimitPerHour, 60 * 60 * 1000, 60 * 60 * 1000);

        const body = await readJsonBody(req, 32 * 1024);
        const parsed = val.validateInquiryPublic(body);
        if (parsed.error) return sendJson(res, 400, { error: parsed.error });

        const db = store.getDb();
        const item = { id: `inq_${crypto.randomBytes(6).toString('hex')}`, ...parsed.data };
        db.inquiries.unshift(item);
        store.saveDb(db);
        store.logAudit({
          user: item.parentName,
          action: 'INQUIRY_RECEIVED',
          details: `Public website inquiry for ${item.studentName} (${item.grade}).`,
          ip,
        });
        return sendJson(res, 201, { success: true, id: item.id });
      }

      // ------------------------------------------------------------------
      // 3. PROTECTED ADMIN API ENDPOINTS (Zero Public Access + CSRF)
      // ------------------------------------------------------------------
      if (pathname.startsWith('/api/admin/')) {
        const ctx = requireAuth(req, res);
        if (!ctx) return;

        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
          if (!requireCsrf(req, res, ctx.session)) return;
        }

        const ip = sec.getClientIp(req);

        // Dashboard stats
        if (pathname === '/api/admin/stats' && method === 'GET') {
          return sendJson(res, 200, buildStats());
        }

        // Full bootstrap snapshot
        if (pathname === '/api/admin/bootstrap' && method === 'GET') {
          const db = store.getDb();
          return sendJson(res, 200, {
            user: safeUser(ctx.user),
            csrfToken: ctx.session.csrfToken,
            stats: buildStats(),
            website_content: db.website_content,
            settings: db.settings,
            notices: db.notices,
            events: db.events,
            gallery: db.gallery,
            staff: db.staff,
            inquiries: db.inquiries,
            students: db.students,
            fee_records: db.fee_records,
            classes: db.classes,
            audit_logs: store.getAuditLogs().slice(0, 50),
          });
        }

        // Audit logs
        if (pathname === '/api/admin/audit-logs' && method === 'GET') {
          return sendJson(res, 200, { items: store.getAuditLogs().slice(0, 100) });
        }

        // Backup export
        if (pathname === '/api/admin/backup' && method === 'GET') {
          store.logAudit({ user: ctx.user.name, action: 'BACKUP_EXPORTED', details: 'Exported school database backup JSON.', ip });
          return sendJson(res, 200, store.getDb(), {
            'Content-Disposition': `attachment; filename="AOK_Backup_${new Date().toISOString().slice(0, 10)}.json"`,
          });
        }

        // Backup restore
        if (pathname === '/api/admin/restore' && method === 'POST') {
          const body = await readJsonBody(req, 5 * 1024 * 1024);
          if (!body || typeof body !== 'object' || !Array.isArray(body.notices) || !Array.isArray(body.gallery)) {
            return sendJson(res, 400, { error: 'Invalid backup schema.' });
          }
          const seed = store.getSeed();
          const nextDb = {
            website_content: body.website_content ? val.validateWebsiteContent(body.website_content).data : seed.website_content,
            settings: body.settings ? (val.validateSettings(body.settings).data || seed.settings) : seed.settings,
            notices: body.notices.map((n, i) => ({ id: val.cleanStr(n.id || `not_${Date.now()}_${i}`, 60), ...(val.validateNotice(n, true).data || {}) })).filter((n) => n.title),
            events: Array.isArray(body.events) ? body.events.map((e, i) => ({ id: val.cleanStr(e.id || `evt_${Date.now()}_${i}`, 60), ...(val.validateEvent(e).data || {}) })).filter((e) => e.title) : [],
            gallery: body.gallery.map((g, i) => ({ id: val.cleanStr(g.id || `gal_${Date.now()}_${i}`, 60), ...(val.validateGalleryItem(g).data || {}) })).filter((g) => g.title && g.image),
            staff: Array.isArray(body.staff) ? body.staff.map((s, i) => ({ id: val.cleanStr(s.id || `stf_${Date.now()}_${i}`, 60), ...(val.validateStaff(s).data || {}) })).filter((s) => s.name) : [],
            inquiries: Array.isArray(body.inquiries) ? body.inquiries : [],
            students: Array.isArray(body.students) ? body.students : [],
            fee_records: Array.isArray(body.fee_records) ? body.fee_records : [],
            classes: Array.isArray(body.classes) ? body.classes : seed.classes,
          };
          store.saveDb(nextDb);
          store.logAudit({ user: ctx.user.name, action: 'BACKUP_RESTORED', details: 'Restored database from JSON backup.', ip });
          return sendJson(res, 200, { success: true });
        }

        // Website content (CMS)
        if (pathname === '/api/admin/content') {
          if (method === 'GET') {
            return sendJson(res, 200, store.getDb().website_content || {});
          }
          if (method === 'PUT' || method === 'POST') {
            const body = await readJsonBody(req, 512 * 1024);
            const parsed = val.validateWebsiteContent(body);
            if (parsed.error) return sendJson(res, 400, { error: parsed.error });
            const db = store.getDb();
            db.website_content = parsed.data;
            store.saveDb(db);
            store.logAudit({ user: ctx.user.name, action: 'CMS_UPDATED', details: 'Updated website banner, contact info, leadership, fees, and about content.', ip });
            return sendJson(res, 200, { success: true, content: db.website_content });
          }
        }

        if (pathname === '/api/admin/content/reset' && method === 'POST') {
          const db = store.getDb();
          db.website_content = store.getSeed().website_content;
          store.saveDb(db);
          store.logAudit({ user: ctx.user.name, action: 'CMS_RESET', details: 'Reset website content to default seed.', ip });
          return sendJson(res, 200, { success: true, content: db.website_content });
        }

        // Settings
        if (pathname === '/api/admin/settings') {
          if (method === 'GET') return sendJson(res, 200, store.getDb().settings || {});
          if (method === 'PUT') {
            const body = await readJsonBody(req, 64 * 1024);
            const parsed = val.validateSettings(body);
            if (parsed.error) return sendJson(res, 400, { error: parsed.error });
            const db = store.getDb();
            db.settings = { ...db.settings, ...parsed.data };
            store.saveDb(db);
            store.logAudit({ user: ctx.user.name, action: 'SETTINGS_UPDATED', details: 'Updated school profile and bank challan settings.', ip });
            return sendJson(res, 200, { success: true, settings: db.settings });
          }
        }

        // Secure Image Upload (JSON base64 payload with magic-byte verification, NO SVG)
        if (pathname === '/api/admin/upload' && method === 'POST') {
          const body = await readJsonBody(req, config.maxUploadBytes * 2);
          const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : '';
          const match = /^data:(image\/(?:jpeg|jpg|png|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
          if (!match) {
            return sendJson(res, 400, { error: 'Unsupported file format. Only JPEG, PNG, GIF, and WebP images are allowed.' });
          }
          const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
          if (!buffer.length || buffer.length > config.maxUploadBytes) {
            return sendJson(res, 400, { error: `Image must be smaller than ${Math.round(config.maxUploadBytes / (1024 * 1024))} MB.` });
          }
          const detected = sec.detectImageType(buffer);
          if (!detected) {
            return sendJson(res, 400, { error: 'Invalid image file signature. Upload rejected for security.' });
          }
          const filename = `img_${crypto.randomBytes(12).toString('hex')}${detected.ext}`;
          const destPath = path.join(config.uploadDir, filename);
          fs.writeFileSync(destPath, buffer);
          store.logAudit({
            user: ctx.user.name,
            action: 'MEDIA_UPLOADED',
            details: `Uploaded ${detected.mime} image (${filename}, ${Math.round(buffer.length / 1024)} KB).`,
            ip,
          });
          return sendJson(res, 201, { success: true, url: `/uploads/${filename}`, filename, mime: detected.mime, size: buffer.length });
        }

        // Quick fee mark paid
        const feePayMatch = /^\/api\/admin\/fee_records\/([a-zA-Z0-9_-]+)\/pay$/.exec(pathname);
        if (feePayMatch && method === 'POST') {
          const id = feePayMatch[1];
          const db = store.getDb();
          const idx = db.fee_records.findIndex((r) => r.id === id);
          if (idx === -1) return sendJson(res, 404, { error: 'Fee record not found.' });
          const receiptNo = `REC-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`;
          db.fee_records[idx] = {
            ...db.fee_records[idx],
            status: 'paid',
            paidDate: new Date().toISOString().slice(0, 10),
            paymentMethod: 'Cash (School Counter)',
            receiptNo,
          };
          if (db.fee_records[idx].studentId) {
            const stuIdx = db.students.findIndex((s) => s.id === db.fee_records[idx].studentId);
            if (stuIdx !== -1) db.students[stuIdx].feeStatus = 'paid';
          }
          store.saveDb(db);
          store.logAudit({ user: ctx.user.name, action: 'FEE_PAID', details: `Marked fee ${db.fee_records[idx].challanNo} paid (${receiptNo}).`, ip });
          return sendJson(res, 200, { success: true, item: db.fee_records[idx] });
        }

        // Quick publish/draft status toggle
        const toggleMatch = /^\/api\/admin\/(notices|events|gallery|staff)\/([a-zA-Z0-9_-]+)\/status$/.exec(pathname);
        if (toggleMatch && (method === 'PATCH' || method === 'POST')) {
          const [, col, id] = toggleMatch;
          const body = await readJsonBody(req, 16 * 1024);
          const nextStatus = val.validatePubStatus(body.status, '');
          if (!nextStatus || !val.VALID_PUB_STATUS.has(nextStatus)) {
            return sendJson(res, 400, { error: 'Status must be "draft" or "published".' });
          }
          const db = store.getDb();
          const idx = db[col].findIndex((i) => i.id === id);
          if (idx === -1) return sendJson(res, 404, { error: 'Item not found.' });
          db[col][idx].status = nextStatus;
          db[col][idx].updatedAt = new Date().toISOString();
          store.saveDb(db);
          store.logAudit({ user: ctx.user.name, action: 'CONTENT_STATUS', details: `Set ${col}/${id} status to ${nextStatus}.`, ip });
          return sendJson(res, 200, { success: true, item: db[col][idx] });
        }

        // Generic collection CRUD
        const colMatch = /^\/api\/admin\/([a-z_]+)(?:\/([a-zA-Z0-9_-]+))?$/.exec(pathname);
        if (colMatch) {
          const [, col, id] = colMatch;
          if (!ADMIN_COLLECTIONS.has(col)) return sendJson(res, 404, { error: 'Unknown resource.' });
          const db = store.getDb();

          if (method === 'GET') {
            if (id) {
              const found = db[col].find((x) => x.id === id);
              return found ? sendJson(res, 200, found) : sendJson(res, 404, { error: 'Not found.' });
            }
            return sendJson(res, 200, { items: db[col] });
          }

          if (method === 'POST' && !id) {
            const body = await readJsonBody(req, 128 * 1024);
            let parsed;
            let prefix = col.slice(0, 3);
            if (col === 'notices') parsed = val.validateNotice(body);
            else if (col === 'events') parsed = val.validateEvent(body);
            else if (col === 'gallery') parsed = val.validateGalleryItem(body);
            else if (col === 'staff') parsed = val.validateStaff(body);
            else if (col === 'students') parsed = val.validateStudent(body);
            else if (col === 'fee_records') {
              const fp = val.validateFeePayment(body);
              if (fp.error) return sendJson(res, 400, fp);
              const stu = db.students.find((s) => s.id === fp.data.studentId);
              if (!stu) return sendJson(res, 404, { error: 'Selected student not found.' });
              const challanNo = `CHL-${new Date().getFullYear()}-${101 + db.fee_records.length}`;
              const receiptNo = `REC-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`;
              parsed = {
                data: {
                  challanNo,
                  studentId: stu.id,
                  studentName: stu.fullName,
                  rollNo: stu.rollNo,
                  grade: stu.grade,
                  month: fp.data.month,
                  tuitionFee: fp.data.amount,
                  discount: 0,
                  arrears: 0,
                  netPayable: fp.data.amount,
                  dueDate: new Date().toISOString().slice(0, 10),
                  paidDate: new Date().toISOString().slice(0, 10),
                  status: 'paid',
                  paymentMethod: fp.data.paymentMethod,
                  receiptNo,
                },
              };
              const sIdx = db.students.findIndex((s) => s.id === stu.id);
              if (sIdx !== -1) db.students[sIdx].feeStatus = 'paid';
            } else {
              return sendJson(res, 405, { error: 'Method not allowed for this resource.' });
            }
            if (parsed.error) return sendJson(res, 400, { error: parsed.error });
            if (col === 'students' && !parsed.data.rollNo) {
              parsed.data.rollNo = `AOK-${new Date().getFullYear()}-${String(db.students.length + 1).padStart(3, '0')}`;
            }
            const item = { id: `${prefix}_${crypto.randomBytes(6).toString('hex')}`, ...parsed.data };
            db[col].unshift(item);
            store.saveDb(db);
            store.logAudit({ user: ctx.user.name, action: `${col.toUpperCase()}_CREATED`, details: `Created ${col} item ${item.title || item.name || item.fullName || item.id}.`, ip });
            return sendJson(res, 201, { success: true, item });
          }

          if ((method === 'PUT' || method === 'PATCH') && id) {
            const idx = db[col].findIndex((x) => x.id === id);
            if (idx === -1) return sendJson(res, 404, { error: 'Item not found.' });
            const body = await readJsonBody(req, 128 * 1024);
            const merged = { ...db[col][idx], ...body };
            let parsed;
            if (col === 'notices') parsed = val.validateNotice(merged, true);
            else if (col === 'events') parsed = val.validateEvent(merged);
            else if (col === 'gallery') parsed = val.validateGalleryItem(merged);
            else if (col === 'staff') parsed = val.validateStaff(merged);
            else if (col === 'students') parsed = val.validateStudent(merged);
            else if (col === 'inquiries') parsed = val.validateInquiryUpdate(merged);
            else return sendJson(res, 405, { error: 'Method not allowed.' });
            if (parsed.error) return sendJson(res, 400, { error: parsed.error });
            db[col][idx] = { ...db[col][idx], ...parsed.data, id };
            store.saveDb(db);
            store.logAudit({ user: ctx.user.name, action: `${col.toUpperCase()}_UPDATED`, details: `Updated ${col} item ${id}.`, ip });
            return sendJson(res, 200, { success: true, item: db[col][idx] });
          }

          if (method === 'DELETE' && id) {
            const before = db[col].length;
            db[col] = db[col].filter((x) => x.id !== id);
            if (db[col].length === before) return sendJson(res, 404, { error: 'Item not found.' });
            store.saveDb(db);
            store.logAudit({ user: ctx.user.name, action: `${col.toUpperCase()}_DELETED`, details: `Deleted ${col} item ${id}.`, ip });
            return sendJson(res, 200, { success: true });
          }
        }

        return sendJson(res, 404, { error: 'Admin API endpoint not found.' });
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API endpoint not found.' });
      }

      // ------------------------------------------------------------------
      // 4. PROTECTED ADMIN ROUTES (Zero Public Access)
      // ------------------------------------------------------------------
      if (pathname === '/admin/login' || pathname === '/admin/login.html') {
        const ctx = getSession(req);
        if (ctx) return sendRedirect(res, '/admin');
        const loginFile = path.join(config.rootDir, 'admin', 'login.html');
        return sendFile(res, loginFile, 'text/html; charset=utf-8');
      }

      // Allow only login page assets (admin.css, auth.js, login.js) publicly
      if (pathname === '/admin/css/admin.css' || pathname === '/admin/js/auth.js' || pathname === '/admin/js/login.js') {
        const assetPath = path.join(config.rootDir, pathname.slice(1));
        if (fs.existsSync(assetPath)) return sendFile(res, assetPath);
      }

      // Protected admin dashboard assets (admin.js, api.js)
      if (pathname.startsWith('/admin/assets/')) {
        const ctx = getSession(req);
        if (!ctx) return sendJson(res, 401, { error: 'Authentication required.' });
        const fileName = path.basename(pathname);
        if (!/^[a-zA-Z0-9._-]+\.(js|css)$/.test(fileName)) return sendJson(res, 404, { error: 'Not found.' });
        const filePath = path.join(config.rootDir, 'private', 'admin', fileName);
        if (!fs.existsSync(filePath)) return sendJson(res, 404, { error: 'Not found.' });
        return sendFile(res, filePath);
      }

      // Protected admin HTML page (all /admin* paths except login)
      if (pathname === '/admin' || pathname === '/admin/' || pathname === '/admin/index.html') {
        const ctx = getSession(req);
        if (!ctx) return sendRedirect(res, '/admin/login');
        const adminHtml = path.join(config.rootDir, 'private', 'admin', 'index.html');
        if (!fs.existsSync(adminHtml)) return sendJson(res, 500, { error: 'Admin dashboard template missing.' });
        return sendFile(res, adminHtml, 'text/html; charset=utf-8');
      }

      if (pathname.startsWith('/admin/')) {
        const ctx = getSession(req);
        if (!ctx) return sendRedirect(res, '/admin/login');
        return sendJson(res, 404, { error: 'Not found.' });
      }

      // ------------------------------------------------------------------
      // 5. UPLOADED MEDIA (Strictly validated image extensions only)
      // ------------------------------------------------------------------
      if (pathname.startsWith('/uploads/')) {
        const fileName = path.basename(pathname);
        if (!/^img_[a-f0-9]{24}\.(jpg|png|gif|webp)$/i.test(fileName)) {
          return sendJson(res, 404, { error: 'Not found.' });
        }
        const filePath = path.join(config.uploadDir, fileName);
        if (!fs.existsSync(filePath)) return sendJson(res, 404, { error: 'Not found.' });
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return sendFile(res, filePath);
      }

      // ------------------------------------------------------------------
      // 6. PUBLIC STATIC FILES
      // ------------------------------------------------------------------
      let relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      let fullPath = path.resolve(config.rootDir, relPath);
      const rootResolved = path.resolve(config.rootDir);
      if (!fullPath.startsWith(rootResolved + path.sep) && fullPath !== rootResolved) {
        return sendJson(res, 403, { error: 'Forbidden' });
      }
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isDirectory()) {
        fullPath = path.join(fullPath, 'index.html');
      } else if (!fs.existsSync(fullPath) && fs.existsSync(fullPath + '.html')) {
        fullPath = fullPath + '.html';
      }

      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        return sendFile(res, fullPath);
      }

      const notFoundPath = path.join(config.rootDir, '404.html');
      if (fs.existsSync(notFoundPath)) {
        const data = fs.readFileSync(notFoundPath);
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Content-Length', data.length);
        return res.end(data);
      }
      return sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      const code = err.statusCode || 500;
      const msg = code >= 500 ? 'Internal server error.' : err.message;
      if (code >= 500) console.error('[AOK Server Error]', err);
      if (!res.headersSent) return sendJson(res, code, { error: msg });
      res.end();
    }
  }

  return { handle, config, store };
}

module.exports = { createApp };

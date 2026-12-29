'use strict';

const fs = require('fs');
const path = require('path');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

class FileStore {
  constructor(config) {
    this.config = config;
    this.dataDir = config.dataDir;
    this.seedPath = path.join(config.rootDir, 'server', 'seed.json');
    this.dbPath = path.join(this.dataDir, 'db.json');
    this.usersPath = path.join(this.dataDir, 'users.json');
    this.sessionsPath = path.join(this.dataDir, 'sessions.json');
    this.rateLimitsPath = path.join(this.dataDir, 'rate-limits.json');
    this.auditPath = path.join(this.dataDir, 'audit-logs.json');
    ensureDir(this.dataDir);
    ensureDir(config.uploadDir);
  }

  getSeed() {
    return readJsonFile(this.seedPath, {
      website_content: {},
      settings: {},
      notices: [],
      events: [],
      gallery: [],
      staff: [],
      inquiries: [],
      students: [],
      fee_records: [],
      classes: [],
      audit_logs: [],
    });
  }

  getDb() {
    if (!fs.existsSync(this.dbPath)) {
      const seed = this.getSeed();
      writeJsonAtomic(this.dbPath, seed);
      return seed;
    }
    const db = readJsonFile(this.dbPath, null);
    if (!db || typeof db !== 'object') {
      const seed = this.getSeed();
      writeJsonAtomic(this.dbPath, seed);
      return seed;
    }
    for (const key of ['notices', 'events', 'gallery', 'staff', 'inquiries', 'students', 'fee_records', 'classes']) {
      if (!Array.isArray(db[key])) db[key] = [];
    }
    if (!db.website_content || typeof db.website_content !== 'object') db.website_content = {};
    if (!db.settings || typeof db.settings !== 'object') db.settings = {};
    return db;
  }

  saveDb(db) {
    writeJsonAtomic(this.dbPath, db);
    return db;
  }

  getUsers() {
    const data = readJsonFile(this.usersPath, []);
    return Array.isArray(data) ? data : [];
  }

  saveUsers(users) {
    writeJsonAtomic(this.usersPath, users);
    return users;
  }

  getSessions() {
    const data = readJsonFile(this.sessionsPath, {});
    const now = Date.now();
    let dirty = false;
    const active = {};
    if (data && typeof data === 'object') {
      for (const [key, sess] of Object.entries(data)) {
        if (sess && sess.expiresAt && sess.expiresAt > now) {
          active[key] = sess;
        } else {
          dirty = true;
        }
      }
    }
    if (dirty) writeJsonAtomic(this.sessionsPath, active);
    return active;
  }

  saveSessions(sessions) {
    writeJsonAtomic(this.sessionsPath, sessions);
    return sessions;
  }

  getRateLimits() {
    const data = readJsonFile(this.rateLimitsPath, {});
    return data && typeof data === 'object' ? data : {};
  }

  saveRateLimits(limits) {
    writeJsonAtomic(this.rateLimitsPath, limits);
    return limits;
  }

  getAuditLogs() {
    const logs = readJsonFile(this.auditPath, []);
    return Array.isArray(logs) ? logs : [];
  }

  logAudit(entry) {
    const logs = this.getAuditLogs();
    logs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      user: String(entry.user || 'System').slice(0, 100),
      action: String(entry.action || 'ACTION').slice(0, 60),
      details: String(entry.details || '').slice(0, 500),
      ip: String(entry.ip || '').slice(0, 80),
    });
    const trimmed = logs.slice(0, 200);
    writeJsonAtomic(this.auditPath, trimmed);
    return trimmed[0];
  }
}

module.exports = { FileStore, ensureDir, readJsonFile, writeJsonAtomic };

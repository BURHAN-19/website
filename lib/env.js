'use strict';

const fs = require('fs');
const path = require('path');

let loaded = false;

function loadEnv(rootDir) {
  if (loaded) return process.env;
  loaded = true;

  const baseDir = rootDir || path.resolve(__dirname, '..');
  const envPath = path.join(baseDir, '.env');
  if (!fs.existsSync(envPath)) return process.env;

  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) continue;
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
  return process.env;
}

function getConfig(rootDir) {
  loadEnv(rootDir);
  const baseDir = rootDir || path.resolve(__dirname, '..');
  const dataDir = path.resolve(baseDir, process.env.DATA_DIR || './data');
  const uploadDir = path.resolve(baseDir, process.env.UPLOAD_DIR || './uploads');

  return {
    rootDir: baseDir,
    port: parseInt(process.env.PORT || '3000', 10) || 3000,
    nodeEnv: process.env.NODE_ENV || 'development',
    isProd: (process.env.NODE_ENV || 'development') === 'production',
    sessionSecret: process.env.SESSION_SECRET || '',
    sessionTtlHours: Math.max(1, parseInt(process.env.SESSION_TTL_HOURS || '8', 10) || 8),
    sessionRememberDays: Math.max(1, parseInt(process.env.SESSION_REMEMBER_DAYS || '7', 10) || 7),
    cookieSecure: (process.env.COOKIE_SECURE || 'auto').toLowerCase(),
    rateLimitMaxAttempts: Math.max(1, parseInt(process.env.RATE_LIMIT_MAX_ATTEMPTS || '5', 10) || 5),
    rateLimitWindowMinutes: Math.max(1, parseInt(process.env.RATE_LIMIT_WINDOW_MINUTES || '15', 10) || 15),
    rateLimitLockoutMinutes: Math.max(1, parseInt(process.env.RATE_LIMIT_LOCKOUT_MINUTES || '15', 10) || 15),
    inquiryRateLimitPerHour: Math.max(1, parseInt(process.env.INQUIRY_RATE_LIMIT_PER_HOUR || '10', 10) || 10),
    pbkdf2Iterations: Math.max(100000, parseInt(process.env.PBKDF2_ITERATIONS || '210000', 10) || 210000),
    allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
    allowedAdminEmails: (process.env.ALLOWED_ADMIN_EMAILS || '')
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean),
    dataDir,
    uploadDir,
    maxUploadBytes: Math.max(1, parseInt(process.env.MAX_UPLOAD_MB || '5', 10) || 5) * 1024 * 1024,
  };
}

module.exports = { loadEnv, getConfig };

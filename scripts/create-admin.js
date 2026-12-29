#!/usr/bin/env node
'use strict';

/**
 * Interactive / Env-driven First Admin Account Setup (Zero Hardcoded Passwords)
 * Usage:
 *   node scripts/create-admin.js
 * Or non-interactive:
 *   AOK_INIT_ADMIN_USER=admin AOK_INIT_ADMIN_EMAIL=admin@aokschool.online AOK_INIT_ADMIN_NAME="Principal" AOK_INIT_ADMIN_PASS="..." node scripts/create-admin.js
 */

const path = require('path');
const readline = require('readline');
const crypto = require('crypto');
const { getConfig } = require('../lib/env');
const { FileStore } = require('../lib/store');
const { hashPassword, validatePasswordPolicy } = require('../lib/security');

function ask(rl, question) {
  return new Promise((resolve) => rl.question(question, (ans) => resolve(ans.trim())));
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const onData = (char) => {
      char = char + '';
      switch (char) {
        case '\n':
        case '\r':
        case '\u0004':
          process.stdin.removeListener('data', onData);
          break;
        default:
          process.stdout.clearLine(0);
          process.stdout.cursorTo(0);
          process.stdout.write(question + '*'.repeat(Math.max(0, rl.line.length)));
          break;
      }
    };
    process.stdin.on('data', onData);
    rl.question(question, (value) => {
      process.stdout.write('\n');
      rl.close();
      resolve(value);
    });
  });
}

(async () => {
  const config = getConfig(path.resolve(__dirname, '..'));
  const store = new FileStore(config);
  const users = store.getUsers();

  let username = process.env.AOK_INIT_ADMIN_USER || '';
  let email = process.env.AOK_INIT_ADMIN_EMAIL || '';
  let name = process.env.AOK_INIT_ADMIN_NAME || '';
  let password = process.env.AOK_INIT_ADMIN_PASS || '';
  let role = process.env.AOK_INIT_ADMIN_ROLE || 'Super Administrator';

  if (!username || !email || !name || !password) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    console.log('\n=== The Ambassadors of Knowledge — Admin Account Setup ===');
    if (!username) username = await ask(rl, 'Admin username (e.g. principal): ');
    if (!email) email = await ask(rl, 'Admin email (e.g. principal@aokschool.online): ');
    if (!name) name = await ask(rl, 'Full display name: ');
    rl.close();

    if (!password) {
      password = await askHidden('Password (min 10 chars, upper, lower, digit, symbol): ');
      const confirm = await askHidden('Confirm password: ');
      if (password !== confirm) {
        console.error('Error: Passwords do not match.');
        process.exit(1);
      }
    }
  }

  username = username.trim().toLowerCase();
  email = email.trim().toLowerCase();
  name = name.trim();

  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    console.error('Error: Username must be 3-40 chars (letters, numbers, ., _, -).');
    process.exit(1);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    console.error('Error: Valid email address is required.');
    process.exit(1);
  }
  if (config.allowedAdminEmails.length > 0 && !config.allowedAdminEmails.includes(email)) {
    console.error(`Error: Email "${email}" is not in ALLOWED_ADMIN_EMAILS in .env.`);
    process.exit(1);
  }
  if (!name) {
    console.error('Error: Display name is required.');
    process.exit(1);
  }

  const pwdErr = validatePasswordPolicy(password);
  if (pwdErr) {
    console.error('Error:', pwdErr);
    process.exit(1);
  }

  const existingIdx = users.findIndex((u) => u.username === username || u.email === email);
  const passwordHash = hashPassword(password, config.pbkdf2Iterations);
  const now = new Date().toISOString();

  if (existingIdx !== -1) {
    console.error(`Error: Account with username "${username}" or email "${email}" already exists.`);
    console.error('Refusing to overwrite an existing admin account. Remove it manually from data/users.json to reset.');
    process.exit(1);
  }

  const user = {
    id: `usr_${crypto.randomBytes(8).toString('hex')}`,
    username,
    email,
    name,
    role,
    badge: 'Admin',
    avatar: '/assets/images/principal.jpg',
    passwordHash,
    createdAt: now,
    updatedAt: now,
    passwordChangedAt: now,
  };

  users.push(user);
  store.saveUsers(users);
  store.logAudit({
    user: name,
    action: 'ADMIN_CREATED',
    details: `Admin account created via CLI setup script (${username}).`,
    ip: 'local-cli',
  });

  console.log(`\nSuccess! Admin account "${username}" created in ${store.usersPath}`);
  console.log('Password was stored ONLY as a salted PBKDF2-SHA256 hash.');
})();

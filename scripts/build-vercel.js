'use strict';

/**
 * Copies ONLY explicitly allowlisted public assets into ./public for Vercel static hosting.
 * Keeps private/, server/, lib/, scripts/, data/, .env, and serve.ps1 completely off the public CDN.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'public');

const PUBLIC_FILES = [
  'index.html',
  'about.html',
  'academics.html',
  'fees.html',
  'contact.html',
  '404.html',
  'robots.txt',
  'sitemap.xml',
  'admin/login.html',
  'admin/css/admin.css',
  'admin/js/auth.js',
  'admin/js/login.js',
];

const PUBLIC_DIRS = ['assets', 'css', 'js'];

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const rel of PUBLIC_FILES) {
  const s = path.join(root, rel);
  if (!fs.existsSync(s)) continue;
  const d = path.join(out, rel);
  fs.mkdirSync(path.dirname(d), { recursive: true });
  fs.copyFileSync(s, d);
}

for (const dir of PUBLIC_DIRS) {
  const s = path.join(root, dir);
  if (fs.existsSync(s)) copyDir(s, path.join(out, dir));
}

console.log('Built isolated public/ output directory for Vercel.');

'use strict';

const path = require('path');
const { createApp } = require('../lib/app');

let appInstance = null;
function getApp() {
  if (!appInstance) {
    appInstance = createApp(path.resolve(__dirname, '..'));
  }
  return appInstance;
}

module.exports = async (req, res) => {
  // Restore original requested path if forwarded by vercel.json rewrite query param
  const parsed = new URL(req.url || '/', 'http://localhost');
  const originalPath = parsed.searchParams.get('__path');
  if (originalPath) {
    parsed.searchParams.delete('__path');
    const qs = parsed.searchParams.toString();
    req.url = originalPath + (qs ? `?${qs}` : '');
  }
  return getApp().handle(req, res);
};

'use strict';

const http = require('http');
const path = require('path');
const { createApp } = require('./lib/app');

const rootDir = path.resolve(__dirname);
const { handle, config, store } = createApp(rootDir);

const server = http.createServer((req, res) => handle(req, res));

server.listen(config.port, () => {
  const userCount = store.getUsers().length;
  console.log('\n========================================================');
  console.log(' The Ambassadors of Knowledge - Secure Server');
  console.log(` Public Website:  http://localhost:${config.port}/`);
  console.log(` Admin Login:     http://localhost:${config.port}/admin/login`);
  console.log(` Admin Accounts:  ${userCount} configured`);
  if (userCount === 0) {
    console.log(' [!] No admin accounts yet. Run: npm run create-admin');
  }
  console.log('========================================================\n');
});

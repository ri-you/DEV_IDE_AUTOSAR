/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { app, BrowserWindow, shell } = require('electron');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const configured = process.argv.includes('--configured');
let directory, server, opened, deadline = setTimeout(() => { console.error('Account UI timed out'); app.exit(1); }, 45000);
async function waitFor(window, expression) { for (let i = 0; i < 200; i++) { if (await window.webContents.executeJavaScript(expression)) return; await new Promise(resolve => setTimeout(resolve, 30)); } throw Error('UI timeout: ' + expression); }
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-account-ui-')); app.setPath('userData', directory);
  const config = require('../src/config/account.cjs');
  // A temporary, isolated broker exercises real IPC and loopback callbacks without third-party accounts.
  if (configured) {
    server = http.createServer(async (req, res) => {
      for await (const chunk of req) { /* drain request */ }
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/token') res.end(JSON.stringify({ access_token: 'test-secret-access', refresh_token: 'test-secret-refresh', expires_in: 3600, token_type: 'Bearer' }));
      else if (req.url === '/session') res.end(JSON.stringify({ id: 'test-user', name: 'Li Yang', email: 'li@example.com', provider: 'google' }));
      else if (req.url === '/activation') res.end(JSON.stringify({ status: 'active', plan: 'Pro', expires_at: new Date(Date.now() + 86400000).toISOString() }));
      else { res.statusCode = 204; res.end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    for (const id of ['authorize', 'token', 'session', 'activation', 'logout']) config[`${id}Url`] = `http://127.0.0.1:${server.address().port}/${id}`;
    config.allowLoopbackHttp = true;
    // Do not prompt for OS keychain access in an automated UI check.
    require('../src/core/account-vault.cjs').AccountVault.prototype.available = async () => false;
  }
  shell.openExternal = async url => { opened = new URL(url); };
  require('../src/main.cjs'); await app.whenReady();
  for (let i = 0; i < 100 && !BrowserWindow.getAllWindows().length; i++) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0]; if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  await waitFor(window, "!!window.studio && document.getElementById('account-email-submit') && !document.getElementById('account-email-submit').disabled");
  await js("document.getElementById('account-toggle').click()"); await waitFor(window, "document.getElementById('account-dialog').open");
  assert.equal(await js("document.querySelectorAll('[data-account-provider]').length"), 3);
  assert.equal(await js("document.getElementById('account-email').type"), 'email');
  assert.equal(await js("document.getElementById('account-signed-in').hidden"), true);
  await js("document.querySelector('[data-account-provider=google]').click()");
  if (configured) {
    await waitFor(window, "!document.getElementById('account-pending').hidden");
    assert.ok(opened); assert.equal(opened.searchParams.get('provider'), 'google');
    const callback = new URL(opened.searchParams.get('redirect_uri')); callback.searchParams.set('state', opened.searchParams.get('state')); callback.searchParams.set('code', 'test-app-code');
    assert.equal((await fetch(callback)).status, 200);
    await waitFor(window, "!document.getElementById('account-signed-in').hidden && document.getElementById('account-activation').dataset.status==='active'");
    assert.equal(await js("document.getElementById('account-name').textContent"), 'Li Yang');
    assert.doesNotMatch(JSON.stringify(await js('window.studio.accountState()')), /test-secret/);
    await fs.writeFile('/tmp/local-code-account-signed-in.png', (await window.webContents.capturePage()).toPNG());
    await js("document.getElementById('account-logout').click()"); await waitFor(window, "!document.getElementById('account-signed-out').hidden && !document.getElementById('account-email-submit').disabled");
  } else {
    await waitFor(window, "!document.getElementById('account-message').hidden"); assert.equal(opened, undefined);
    assert.match(await js("document.getElementById('account-message').textContent"), /尚未配置/);
  }
  for (const locale of ['en', 'ja', 'zh-TW', 'zh-CN']) {
    await js(`window.studio.setLocale('${locale}')`); await waitFor(window, `document.documentElement.lang==='${locale}'`);
    const bounds = await js("(()=>{const d=document.getElementById('account-dialog'),p=document.querySelector('.account-providers');return {dialog:d.scrollWidth<=d.clientWidth+2,buttons:p.scrollWidth<=p.clientWidth+2};})()");
    assert.ok(bounds.dialog && bounds.buttons, `${locale} account dialog overflow`);
  }
  window.setSize(1000, 680);
  const bounds = await js("(()=>{const a=document.getElementById('account-toggle').getBoundingClientRect(),b=document.querySelector('.topbar').getBoundingClientRect();return {left:a.left,right:a.right,width:b.width};})()");
  assert.ok(bounds.left > 0 && bounds.right <= bounds.width);
  await fs.writeFile('/tmp/local-code-account-login.png', (await window.webContents.capturePage()).toPNG());
  await js("document.getElementById('account-close').click()"); assert.equal(await js("document.getElementById('account-dialog').open"), false);
  console.log(`Account UI smoke passed (${configured ? 'configured callback, activation, logout' : 'empty service config'}, four languages, 1000px window).`);
  clearTimeout(deadline); if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  window.destroy(); await fs.rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); app.exit(0);
})().catch(async error => { console.error(error); clearTimeout(deadline); if (server) server.closeAllConnections(); if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => {}); app.exit(1); });

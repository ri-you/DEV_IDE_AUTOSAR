/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { AccountApi } = require('../src/core/account-api.cjs');
const { AccountVault } = require('../src/core/account-vault.cjs');
const { AccountService } = require('../src/core/account-service.cjs');
const blankConfig = require('../src/config/account.cjs');
const fakeStorage = () => {
  const key = crypto.randomBytes(32);
  return {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async value => { const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key, iv); const bytes = Buffer.concat([cipher.update(value), cipher.final()]); return Buffer.concat([iv, cipher.getAuthTag(), bytes]); },
    decryptStringAsync: async bytes => { const cipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12)); cipher.setAuthTag(bytes.subarray(12, 28)); return { result: Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString(), shouldReEncrypt: false }; }
  };
};
async function fixture(t, extra = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-account-'));
  let now = Date.now(), authorize, opens = [], seen = [];
  const control = { licenseStatus: 200, sessionStatus: 200, tokenStatus: 200, expires: 3600, license: 'active', exchangeGate: null };
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const data = body ? JSON.parse(body) : null; seen.push({ route: req.url, token: req.headers.authorization, data });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/token') {
      if (data.grant_type === 'authorization_code') {
        assert.equal(data.redirect_uri, authorize.searchParams.get('redirect_uri'));
        assert.equal(crypto.createHash('sha256').update(data.code_verifier).digest('base64url'), authorize.searchParams.get('code_challenge'));
        if (control.exchangeGate) await control.exchangeGate;
      }
      res.statusCode = control.tokenStatus;
      res.end(JSON.stringify({ access_token: 'secret-access', refresh_token: 'secret-rotated-refresh', expires_in: control.expires, token_type: 'Bearer' }));
    } else if (req.url === '/session') { res.statusCode = control.sessionStatus; res.end(JSON.stringify({ id: '42', name: 'Li Yang', email: 'li@example.com', provider: authorize?.searchParams.get('provider') || 'google', private_secret: 'never-public' })); }
    else if (req.url === '/activation') { if (control.licenseGate) await control.licenseGate; res.statusCode = control.licenseStatus; res.end(JSON.stringify({ status: control.license, plan: 'Pro', expires_at: new Date(now + 86400000).toISOString() })); }
    else if (req.url === '/logout') { res.statusCode = 204; res.end(); }
    else { res.statusCode = 404; res.end('{}'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const config = { ...blankConfig, ...Object.fromEntries(['authorize', 'token', 'session', 'activation', 'logout'].map(id => [`${id}Url`, `${origin}/${id}`])), allowLoopbackHttp: true, ...extra };
  const vault = new AccountVault(directory, fakeStorage());
  const make = () => new AccountService({ api: new AccountApi(config), vault, now: () => now, openExternal: async url => { opens.push(url); authorize = new URL(url); } });
  const service = make(); const services = [service];
  t.after(async () => { for (const item of services) item.dispose(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive: true, force: true }); });
  const callback = (params = {}) => { const url = new URL(authorize.searchParams.get('redirect_uri')); url.searchParams.set('state', authorize.searchParams.get('state')); url.searchParams.set('code', 'one-use-code'); for (const [key, value] of Object.entries(params)) { if (value === null) url.searchParams.delete(key); else url.searchParams.set(key, value); } return url; };
  return { service, vault, config, control, seen, opens, callback, directory, advance: ms => { now += ms; }, restore: () => { const item = make(); services.push(item); return item; } };
}
test('empty or unsafe broker config never launches a browser or accesses stored credentials', async () => {
  for (const config of [blankConfig, { ...blankConfig, authorizeUrl: 'https://example.com/authorize' }]) {
    const service = new AccountService({ api: new AccountApi(config), vault: { load() { assert.fail('vault should not load'); } }, openExternal() { assert.fail('no browser'); } });
    await assert.rejects(service.login('google'), /尚未配置/); assert.equal(service.view().authenticated, false); assert.equal(service.pending, null);
  }
});
test('browser PKCE sign-in validates account and activation; public state never leaks credentials; restore verifies server', async t => {
  const f = await fixture(t); await f.service.login('google');
  assert.equal(f.service.view().phase, 'waiting'); assert.equal(f.service.view().authenticated, false);
  const wrong = await fetch(f.callback({ state: 'wrong' })); assert.equal(wrong.status, 400); assert.equal(f.seen.length, 0);
  const unicode = await fetch(f.callback({ state: '界'.repeat(43) })); assert.equal(unicode.status, 400);
  const response = await fetch(f.callback()); assert.equal(response.status, 200);
  const view = f.service.view(); assert.equal(view.authenticated, true); assert.equal(view.activation.status, 'active'); assert.equal(view.user.name, 'Li Yang'); assert.equal(view.persistent, true);
  assert.doesNotMatch(JSON.stringify(view), /secret-|never-public|accessToken|refreshToken/);
  assert.doesNotMatch(await fs.readFile(f.vault.file, 'utf8'), /secret-|Li Yang|li@example/);
  const restored = f.restore(); await restored.init(); assert.equal(restored.view().activation.status, 'active'); assert.equal(f.seen.filter(x => x.route === '/session').length, 2);
  const before = f.seen.length; const replay = await fetch(f.callback()).catch(() => null); if (replay) assert.equal(replay.status, 400); assert.equal(f.seen.length, before);
  await restored.logout(); assert.equal(restored.view().authenticated, false); await assert.rejects(fs.stat(f.vault.file), { code: 'ENOENT' });
});
test('cancelled or timed-out sign-in cannot be resurrected by a delayed token response', async t => {
  const f = await fixture(t); let release;
  f.control.exchangeGate = new Promise(resolve => { release = resolve; });
  await f.service.login('github');
  const response = fetch(f.callback());
  for (let i = 0; i < 100 && !f.seen.some(x => x.route === '/token'); i++) await new Promise(resolve => setTimeout(resolve, 5));
  f.service.cancel(); release(); await response.catch(() => {});
  await new Promise(resolve => setImmediate(resolve)); assert.equal(f.service.view().authenticated, false); assert.equal(f.service.view().phase, 'idle'); assert.equal(f.seen.filter(x => x.route === '/session').length, 0);
  await assert.rejects(fs.stat(f.vault.file), { code: 'ENOENT' });
});
test('authorization denial and timeout leave no logged-in state', async t => {
  const f = await fixture(t, { loginTimeoutMs: 40 }); await f.service.login('apple');
  await fetch(f.callback({ code: null, error: 'access_denied' })); assert.match(f.service.view().error, /取消/); assert.equal(f.service.pending, null);
  await f.service.login('email', 'li@example.com'); await new Promise(resolve => setTimeout(resolve, 70)); assert.match(f.service.view().error, /超时/); assert.equal(f.service.view().authenticated, false);
});
test('activation outage preserves signed-in account but never claims activation; revocation and expiry are distinct', async t => {
  const f = await fixture(t); f.control.licenseStatus = 503; await f.service.login('google'); await fetch(f.callback());
  assert.equal(f.service.view().authenticated, true); assert.equal(f.service.view().activation.status, 'unverified');
  f.control.licenseStatus = 200; f.control.license = 'revoked'; await f.service.refresh(); assert.equal(f.service.view().activation.status, 'revoked');
  f.control.license = 'active'; await f.service.refresh(); f.advance(86400001); assert.equal(f.service.view().activation.status, 'unverified');
  f.control.sessionStatus = 401; await f.service.refresh(); assert.equal(f.service.view().authenticated, false); await assert.rejects(fs.stat(f.vault.file), { code: 'ENOENT' });
});
test('refresh rotates tokens even when activation is offline; changing issuer never sends stored tokens', async t => {
  const f = await fixture(t); await f.service.login('google'); await fetch(f.callback()); f.advance(3590000); f.control.licenseStatus = 503;
  await f.service.refresh(); assert.equal(f.service.view().authenticated, true); assert.equal(f.service.view().activation.status, 'unverified');
  assert.equal(f.seen.find(x => x.data?.grant_type === 'refresh_token').data.refresh_token, 'secret-rotated-refresh');
  const saved = await f.vault.load(); assert.ok(saved.expiresAt > Date.now() + 3600000);
  saved.issuer = 'https://other-service.example'; await f.vault.save(saved); const count = f.seen.length;
  const restored = f.restore(); await restored.init(); assert.equal(restored.view().authenticated, false); assert.equal(f.seen.length, count);
});
test('Linux plaintext backend uses memory only; unavailable storage and corrupted data are handled', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-account-vault-')); t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const vault = new AccountVault(directory, { isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'basic_text' }, 'linux');
  assert.equal(await vault.save({ accessToken: 'must-not-write' }), false); await assert.rejects(fs.stat(vault.file), { code: 'ENOENT' });
  const encrypted = new AccountVault(directory, fakeStorage()); await fs.writeFile(encrypted.file, '{broken'); await assert.rejects(encrypted.load(), /无法读取/);
});

test('cancel while activation is being checked never commits the pending user session', async t => {
  const f = await fixture(t); let release;
  f.control.licenseGate = new Promise(resolve => { release = resolve; }); t.after(() => release());
  await f.service.login('google'); const response = fetch(f.callback());
  for (let i = 0; i < 100 && !f.seen.some(x => x.route === '/activation'); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(f.service.view().authenticated, false); f.service.cancel(); release(); await response.catch(() => {});
  assert.equal(f.service.view().authenticated, false); assert.equal(f.service.pending, null);
  await assert.rejects(fs.stat(f.vault.file), { code: 'ENOENT' });
});
test('logout during refresh prevents late state and encrypted credentials from returning', async t => {
  const f = await fixture(t); await f.service.login('google'); await fetch(f.callback()); let release;
  f.control.licenseGate = new Promise(resolve => { release = resolve; }); t.after(() => release());
  const count = f.seen.filter(x => x.route === '/activation').length, refresh = f.service.refresh();
  for (let i = 0; i < 100 && f.seen.filter(x => x.route === '/activation').length === count; i++) await new Promise(resolve => setTimeout(resolve, 5));
  await f.service.logout(); release(); await refresh;
  assert.equal(f.service.view().authenticated, false); await assert.rejects(fs.stat(f.vault.file), { code: 'ENOENT' });
});
test('activation expires independently of a still-valid access token', async t => {
  const f = await fixture(t); f.control.expires = 172800; await f.service.login('google'); await fetch(f.callback()); f.advance(86400001);
  assert.equal(f.service.view().authenticated, true); assert.equal(f.service.view().activation.status, 'expired');
});
test('broker endpoints require trusted origin and API errors never expose raw response bodies', async () => {
  const base = { ...blankConfig, ...Object.fromEntries(['authorize', 'token', 'session', 'activation', 'logout'].map(id => [`${id}Url`, `https://auth.example/${id}`])) };
  assert.equal(new AccountApi(base).configured, true);
  for (const url of ['http://auth.example/token', 'https://other.example/token', 'https://user:password@auth.example/token', 'https://auth.example/token?secret=x']) assert.equal(new AccountApi({ ...base, tokenUrl: url }).configured, false);
  let options;
  const api = new AccountApi(base, async (_url, opts) => { options = opts; return new Response('LEAKED-TOKEN', { status: 401 }); });
  await assert.rejects(api.user('test-token'), error => error.unauthorized && !error.message.includes('LEAKED'));
  assert.equal(options.redirect, 'error'); assert.equal(options.headers.Authorization, 'Bearer test-token');
});

test('cancel during secure storage encryption clears the queued credential write before it can restore a session', async t => {
  const f = await fixture(t); let release, entered = false;
  const gate = new Promise(resolve => { release = resolve; }); t.after(() => release());
  // Gate encryption inside the vault queue, as when a keychain prompt remains open.
  const encrypt = f.vault.safeStorage.encryptStringAsync;
  f.vault.safeStorage.encryptStringAsync = async plain => { entered = true; await gate; return encrypt(plain); };
  await f.service.login('google'); const response = fetch(f.callback());
  for (let i = 0; i < 100 && !entered; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(entered, true); assert.equal(f.service.view().authenticated, false);
  f.service.cancel(); release(); await response.catch(() => {}); await f.vault.queue;
  assert.equal(f.service.view().authenticated, false); await assert.rejects(fs.stat(f.vault.file), { code: 'ENOENT' });
});

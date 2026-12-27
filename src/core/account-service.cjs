/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const http = require('node:http');
const { randomBytes, createHash, timingSafeEqual } = require('node:crypto');
const { profile, tokens, activation, providerIds } = require('./account-api.cjs');
const unknownLicense = () => ({ status: 'unverified', plan: '', expiresAt: null, verifiedAt: null });
const equal = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string') return false; const aa = Buffer.from(a), bb = Buffer.from(b); return aa.length === bb.length && timingSafeEqual(aa, bb); };
const messages = new Set(['登录服务尚未配置，请稍后再试', '暂不支持这种登录方式', '登录已过期，请重新登录', '账号服务暂时不可用，请稍后重试', '账号服务返回的数据无效', '账号服务返回的用户信息无效', '账号服务返回的登录凭据无效', '账号服务返回的激活信息无效', '保存的登录状态无法读取，请重新登录']);
const publicError = error => messages.has(error?.message) ? error.message : '无法连接账号服务，请检查网络后重试';
class AccountService {
  constructor({ api, vault, openExternal, changed = () => {}, focus = () => {}, now = Date.now }) {
    Object.assign(this, { api, vault, openExternal, changed, focus, now });
    this.session = null; this.license = unknownLicense(); this.phase = 'idle'; this.error = ''; this.warning = ''; this.generation = 0; this.pending = null; this.timer = null; this.controller = null; this.persistent = false;
  }
  view() {
    const authenticated = !!this.session && this.session.expiresAt > this.now();
    const license = authenticated ? { ...this.license } : unknownLicense();
    if (license.status === 'active' && license.expiresAt !== null && license.expiresAt <= this.now()) license.status = 'expired';
    return { configured: this.api.configured, providers: this.api.providers, authenticated, user: authenticated ? { ...this.session.user } : null, activation: license, phase: this.phase, error: this.error, warning: this.warning, persistent: this.persistent };
  }
  emit() { this.changed(this.view()); return this.view(); }
  init() { return this.initializing ||= this.restore(); }
  async restore() {
    if (!this.api.configured) return this.view();
    const generation = this.generation;
    try {
      const saved = await this.vault.load();
      if (generation !== this.generation || !saved) return this.view();
      if (saved.issuer !== this.api.issuer || saved.clientId !== this.api.config.clientId || !providerIds.has(saved.user?.provider) || typeof saved.accessToken !== 'string' || !saved.accessToken || saved.accessToken.length > 8192 || typeof saved.refreshToken !== 'string' || saved.refreshToken.length > 8192 || !Number.isFinite(saved.expiresAt)) { await this.vault.clear(); return this.view(); }
      saved.user = profile(saved.user, saved.user.provider);
      this.session = saved; this.persistent = true;
      return await this.refresh();
    } catch (error) { if (generation === this.generation) { this.error = publicError(error); this.emit(); } }
    return this.view();
  }
  async persist(generation, candidate = this.session) {
    if (generation !== this.generation || !candidate) return;
    try {
      const persistent = await this.vault.save(candidate);
      if (generation !== this.generation) return;
      this.persistent = persistent; this.warning = persistent ? '' : '系统安全存储不可用，本次登录仅在应用运行期间保留';
    } catch {
      if (generation !== this.generation) return;
      this.persistent = false; this.warning = '系统安全存储不可用，本次登录仅在应用运行期间保留';
      await this.vault.clear().catch(() => {});
    }
  }
  schedule() {
    clearTimeout(this.timer);
    if (!this.session) return;
    const remaining = this.session.expiresAt - this.now();
    if (remaining <= 0) return;
    // Failed refresh is retried at expiry, never in a tight timer loop.
    let delay = this.error ? remaining : Math.max(1000, remaining - 60000);
    if (this.license.status === 'active' && this.license.expiresAt > this.now()) delay = Math.min(delay, this.license.expiresAt - this.now());
    this.timer = setTimeout(() => { this.refresh().catch(() => {}); }, delay); this.timer.unref?.();
  }
  stopPending() {
    const pending = this.pending; this.pending = null;
    if (pending) { clearTimeout(pending.timeout); pending.server.close(); pending.server.closeIdleConnections?.(); }
  }
  invalidate() { const pendingSave = this.pending?.persisting; ++this.generation; if (pendingSave) this.vault.clear().catch(() => {}); this.controller?.abort(); this.controller = null; this.stopPending(); clearTimeout(this.timer); }
  async login(provider, email = '') {
    await this.init(); this.api.assertConfigured();
    if (!this.api.providers.includes(provider)) throw Error('暂不支持这种登录方式');
    if (typeof email !== 'string' || email.length > 254 || /[\x00-\x20\x7f]/.test(email) || email && !/^[^@]+@[^@]+\.[^@]+$/.test(email)) throw Error('请输入有效的邮箱地址');
    if (this.phase !== 'idle') return this.view();
    this.invalidate(); const generation = this.generation;
    this.error = ''; this.phase = 'waiting'; this.emit();
    const controller = this.controller = new AbortController();
    const state = randomBytes(32).toString('base64url'), verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const server = http.createServer((request, response) => { this.callback(request, response, pending).catch(() => { if (!response.writableEnded) response.end('Sign-in could not be completed. Return to Local Code Studio.'); }); });
    server.headersTimeout = 5000; server.requestTimeout = 10000;
    const pending = { generation, controller, server, state, verifier, provider, consumed: false };
    this.pending = pending;
    try {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      server.on('error', () => { if (generation === this.generation) this.failLogin('无法启动登录回调，请重新登录'); });
      if (generation !== this.generation) { server.close(); return this.view(); }
      pending.redirectUri = `http://127.0.0.1:${server.address().port}/oauth/callback`;
      pending.url = this.api.authorization(provider, pending.redirectUri, state, challenge, email);
      pending.timeout = setTimeout(() => { if (generation === this.generation) this.failLogin('登录等待已超时，请重试'); }, this.api.config.loginTimeoutMs || 180000); pending.timeout.unref?.();
      await this.openExternal(pending.url);
    } catch (error) { if (generation === this.generation) this.failLogin(error?.code === 'EACCES' || error?.code === 'EADDRINUSE' ? '无法启动登录回调，请重新登录' : publicError(error)); }
    return this.view();
  }
  async callback(request, response, pending) {
    response.setHeader('Content-Type', 'text/plain; charset=utf-8'); response.setHeader('Cache-Control', 'no-store'); response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'"); response.setHeader('X-Content-Type-Options', 'nosniff');
    const reject = () => { response.statusCode = 400; response.end('Invalid or expired sign-in request.'); };
    if (!pending.redirectUri || request.method !== 'GET' || request.headers.host !== new URL(pending.redirectUri).host || (request.url?.length || 0) > 8192 || pending !== this.pending || pending.consumed) return reject();
    const url = new URL(request.url, pending.redirectUri);
    if (url.pathname !== '/oauth/callback' || url.searchParams.getAll('state').length !== 1 || !equal(url.searchParams.get('state'), pending.state)) return reject();
    const codes = url.searchParams.getAll('code'), errors = url.searchParams.getAll('error');
    if (errors.length === 1 && !codes.length) { this.failLogin('登录已取消或未获授权'); response.end('Sign-in was cancelled. Return to Local Code Studio.'); return; }
    if (errors.length || codes.length !== 1 || !codes[0] || codes[0].length > 4096 || /[\x00-\x20\x7f]/.test(codes[0])) return reject();
    pending.consumed = true; this.phase = 'exchanging'; this.emit();
    const generation = pending.generation, signal = pending.controller.signal;
    try {
      const credential = tokens(await this.api.exchange(codes[0], pending.verifier, pending.redirectUri, signal), this.now());
      const user = profile(await this.api.user(credential.accessToken, signal), pending.provider);
      if (generation !== this.generation) return reject();
      let license = unknownLicense();
      try { license = activation(await this.api.license(credential.accessToken, signal), this.now()); }
      catch (error) { if (generation === this.generation) { if (error.unauthorized) throw error; this.error = '登录成功，激活状态暂时无法验证，请重试'; } }
      if (generation !== this.generation) return reject();
      const candidate = { ...credential, user, issuer: this.api.issuer, clientId: this.api.config.clientId };
      pending.persisting = true;
      await this.persist(generation, candidate);
      if (generation !== this.generation) return reject();
      this.session = candidate; this.license = license;
      this.stopPending(); this.phase = 'idle'; this.controller = null; this.schedule(); this.emit(); try { this.focus(); } catch { /* The originating window may have closed. */ }
      response.end('Sign-in completed. You can return to Local Code Studio and close this page.');
    } catch (error) {
      if (generation === this.generation) { this.session = null; this.failLogin(publicError(error)); }
      response.statusCode = 400; response.end('Sign-in could not be completed. Return to Local Code Studio and try again.');
    }
  }
  failLogin(message) { this.invalidate(); this.phase = 'idle'; this.error = message; this.schedule(); this.emit(); }
  cancel() { if (this.pending) { this.invalidate(); this.phase = 'idle'; this.error = ''; this.schedule(); } return this.emit(); }
  async reopen() { if (this.pending && !this.pending.consumed) { try { await this.openExternal(this.pending.url); } catch { this.error = '无法打开浏览器，请重试'; } } return this.emit(); }
  async refresh() {
    if (!this.session || this.phase !== 'idle') return this.view();
    const generation = this.generation, controller = this.controller = new AbortController(), signal = controller.signal;
    this.phase = 'refreshing'; this.error = ''; this.license = unknownLicense(); this.emit();
    try {
      let credential = this.session;
      if (credential.expiresAt - this.now() < 60000) {
        if (!credential.refreshToken) { const error = Error('登录已过期，请重新登录'); error.unauthorized = true; throw error; }
        credential = { ...credential, ...tokens(await this.api.refresh(credential.refreshToken, signal), this.now(), credential.refreshToken) };
      }
      if (generation !== this.generation) return this.view();
      this.session = credential;
      const user = profile(await this.api.user(credential.accessToken, signal), credential.user.provider);
      if (generation !== this.generation) return this.view();
      this.session = { ...credential, user };
      const license = activation(await this.api.license(credential.accessToken, signal), this.now());
      if (generation !== this.generation) return this.view();
      this.license = license;
    } catch (error) {
      if (generation !== this.generation) return this.view();
      this.error = publicError(error);
      if (error.unauthorized) { this.session = null; this.persistent = false; await this.vault.clear().catch(() => {}); }
    }
    if (generation !== this.generation) return this.view();
    // Persist rotated credentials even when the activation endpoint is temporarily offline.
    await this.persist(generation);
    if (generation !== this.generation) return this.view();
    this.phase = 'idle'; this.controller = null; this.schedule(); return this.emit();
  }
  async logout() {
    const previous = this.session; this.invalidate(); const generation = this.generation;
    this.session = null; this.license = unknownLicense(); this.phase = 'idle'; this.error = ''; this.warning = ''; this.persistent = false; this.emit();
    try { await this.vault.clear(); } catch { if (generation === this.generation) this.warning = '保存的登录状态未能清除，请重试退出登录'; }
    if (previous) try { await this.api.logout(previous); } catch { if (generation === this.generation) this.error = '已在本机退出，远程会话注销失败'; }
    return this.emit();
  }
  dispose() { this.invalidate(); }
}
module.exports = { AccountService };

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const providerIds = new Set(['email', 'google', 'apple', 'github']);
const text = (value, limit) => typeof value === 'string' && value.length <= limit && !/[\0-\x1f\x7f]/.test(value) ? value.trim() : '';
function profile(input, provider) {
  const id = text(input?.id, 200), name = text(input?.name, 120), email = text(input?.email, 254);
  if (!id) throw Error('账号服务返回的用户信息无效');
  return { id, name: name || email || 'Local Code 用户', email, provider: providerIds.has(input.provider) ? input.provider : provider };
}
function tokens(input, now, previousRefresh = '') {
  const accessToken = text(input?.access_token, 8192), refreshToken = text(input?.refresh_token, 8192) || previousRefresh;
  if (!accessToken || (typeof input.token_type === 'string' ? input.token_type.toLowerCase() : '') !== 'bearer' || !Number.isFinite(input.expires_in) || input.expires_in <= 0 || input.expires_in > 604800) throw Error('账号服务返回的登录凭据无效');
  return { accessToken, refreshToken, expiresAt: now + input.expires_in * 1000 };
}
function activation(input, now) {
  if (!['active', 'inactive', 'expired', 'revoked'].includes(input?.status)) throw Error('账号服务返回的激活信息无效');
  const expiresAt = input.expires_at == null ? null : Date.parse(input.expires_at);
  if (expiresAt !== null && !Number.isFinite(expiresAt)) throw Error('账号服务返回的激活信息无效');
  return { status: input.status === 'active' && expiresAt !== null && expiresAt <= now ? 'expired' : input.status, plan: text(input.plan, 100), expiresAt, verifiedAt: now };
}
class AccountApi {
  constructor(config, fetcher = fetch) {
    this.config = config; this.fetch = fetcher; this.configured = false;
    this.providers = (config.providers || [...providerIds]).filter(id => providerIds.has(id));
    try {
      const urls = ['authorizeUrl', 'tokenUrl', 'sessionUrl', 'activationUrl', 'logoutUrl'].map(key => new URL(config[key]));
      const allowed = url => url.protocol === 'https:' || config.allowLoopbackHttp === true && url.protocol === 'http:' && url.hostname === '127.0.0.1';
      if (urls.some(url => !allowed(url) || url.username || url.password || url.search || url.hash || url.origin !== urls[0].origin) || !text(config.clientId, 200) || !this.providers.length) return;
      this.issuer = urls[0].origin; this.configured = true;
    } catch { /* Empty endpoints deliberately leave authentication unavailable. */ }
  }
  assertConfigured() { if (!this.configured) throw Error('登录服务尚未配置，请稍后再试'); }
  async request(endpoint, { token, body, signal } = {}) {
    this.assertConfigured();
    const response = await this.fetch(this.config[endpoint], { method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(12000)]), headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!response.ok) { const error = Error(response.status === 401 ? '登录已过期，请重新登录' : '账号服务暂时不可用，请稍后重试'); error.unauthorized = response.status === 401; throw error; }
    if (response.status === 204) return {};
    const reader = response.body?.getReader(); if (!reader) throw Error('账号服务返回的数据无效');
    const parts = []; let length = 0;
    try { while (true) { const item = await reader.read(); if (item.done) break; length += item.value.length; if (length > 65536) { await reader.cancel(); throw Error('账号服务返回的数据无效'); } parts.push(Buffer.from(item.value)); } }
    finally { reader.releaseLock(); }
    try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw Error('账号服务返回的数据无效'); }
  }
  authorization(provider, redirectUri, state, challenge, email) {
    this.assertConfigured(); if (!this.providers.includes(provider)) throw Error('暂不支持这种登录方式');
    const url = new URL(this.config.authorizeUrl);
    for (const [key, value] of Object.entries({ client_id: this.config.clientId, response_type: 'code', provider, redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: 'S256', ...(email ? { login_hint: email } : {}) })) url.searchParams.set(key, value);
    return url.href;
  }
  exchange(code, verifier, redirectUri, signal) { return this.request('tokenUrl', { signal, body: { grant_type: 'authorization_code', client_id: this.config.clientId, code, code_verifier: verifier, redirect_uri: redirectUri } }); }
  refresh(refreshToken, signal) { return this.request('tokenUrl', { signal, body: { grant_type: 'refresh_token', client_id: this.config.clientId, refresh_token: refreshToken } }); }
  user(token, signal) { return this.request('sessionUrl', { token, signal }); }
  license(token, signal) { return this.request('activationUrl', { token, signal }); }
  logout(session) { return this.request('logoutUrl', { token: session.accessToken, body: { client_id: this.config.clientId, ...(session.refreshToken ? { refresh_token: session.refreshToken } : {}) } }); }
}
module.exports = { AccountApi, profile, tokens, activation, providerIds };

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const $ = id => document.getElementById(`account-${id}`), dialog = $('dialog');
  const text = (id, key) => window.i18n.text($(id), key);
  let state = null, busy = false;
  const providerNames = { email: '邮箱登录', google: 'Google', apple: 'Apple ID', github: 'GitHub' };
  const licenseNames = { active: '已激活', inactive: '未激活', expired: '授权已过期', revoked: '授权已撤销', unverified: '待验证' };
  function render(next) {
    if (next) state = next;
    if (!state) return;
    const pending = ['waiting', 'exchanging'].includes(state.phase), signedIn = state.authenticated;
    $('signed-out').hidden = pending || signedIn; $('pending').hidden = !pending; $('signed-in').hidden = pending || !signedIn;
    $('unconfigured').hidden = state.configured;
    $('toggle').dataset.status = signedIn ? state.activation.status === 'active' ? 'active' : 'signed-in' : 'signed-out';
    $('initials').hidden = !signedIn; $('toggle').querySelector('svg').style.display = signedIn ? 'none' : '';
    $('initials').textContent = signedIn ? Array.from(state.user.name || state.user.email).slice(0, 2).join('').toUpperCase() : '';
    text('phase', state.phase === 'exchanging' ? '正在确认登录状态…' : '正在等待浏览器登录…');
    $('reopen').disabled = state.phase !== 'waiting' || busy;
    if (signedIn) {
      $('name').textContent = state.user.name; $('user-email').textContent = state.user.email;
      text('provider', providerNames[state.user.provider] || '邮箱登录');
      text('activation', licenseNames[state.activation.status] || '待验证'); $('activation').dataset.status = state.activation.status;
      $('plan-row').hidden = !state.activation.plan; $('plan').textContent = state.activation.plan;
      $('expiry-row').hidden = !state.activation.expiresAt; $('expiry').textContent = state.activation.expiresAt ? new Date(state.activation.expiresAt).toLocaleString(document.documentElement.lang) : '';
    }
    $('message').hidden = !state.error; if (state.error) text('message', state.error);
    $('warning').hidden = !state.warning; if (state.warning) text('warning', state.warning);
    $('refresh').disabled = busy || state.phase === 'refreshing'; $('logout').disabled = busy;
    $('email-submit').disabled = busy || !state.providers.includes('email');
    document.querySelectorAll('[data-account-provider]').forEach(button => { button.disabled = busy || !state.providers.includes(button.dataset.accountProvider); });
  }
  async function action(fn) {
    if (busy) return; busy = true; render();
    try { render(await fn()); }
    catch (error) { if (state) render({ ...state, error: error.message }); }
    finally { busy = false; render(); }
  }
  $('toggle').addEventListener('click', () => { if (!dialog.open) dialog.showModal(); action(() => window.studio.accountState()); });
  $('close').addEventListener('click', () => dialog.close());
  $('email-form').addEventListener('submit', event => { event.preventDefault(); action(() => window.studio.accountLogin('email', $('email').value.trim())); });
  document.querySelectorAll('[data-account-provider]').forEach(button => button.addEventListener('click', () => action(() => window.studio.accountLogin(button.dataset.accountProvider))));
  $('reopen').addEventListener('click', () => action(() => window.studio.accountReopen()));
  $('cancel').addEventListener('click', () => action(() => window.studio.accountCancel()));
  $('refresh').addEventListener('click', () => action(() => window.studio.accountRefresh()));
  $('logout').addEventListener('click', () => action(() => window.studio.accountLogout()));
  window.studio.onAccount(render);
  window.addEventListener('language-changed', () => render());
  action(() => window.studio.accountState());
})();

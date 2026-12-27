/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { chromium } = require('playwright-core');

class BrowserControl {
  constructor({ engine = chromium, platform = process.platform } = {}) {
    this.engine = engine;
    this.platform = platform;
    this.browser = null;
    this.page = null;
  }

  async launch() {
    if (this.browser?.isConnected()) return;
    const channels = this.platform === 'win32' ? ['msedge', 'chrome'] : ['chrome', 'msedge'];
    let lastError;
    for (const channel of channels) {
      try {
        this.browser = await this.engine.launch({ channel, headless: false, timeout: 15000 });
        this.page = await this.browser.newPage();
        this.page.setDefaultTimeout(10000);
        return;
      } catch (error) { lastError = error; }
    }
    throw new Error(`无法启动浏览器。请安装 Chrome 或 Edge，并确认当前登录的是桌面会话。${lastError ? ` ${lastError.message.slice(0, 180)}` : ''}`);
  }

  async run(action, args = {}, signal) {
    signal?.throwIfAborted();
    if (action === 'open') {
      let url;
      try { url = new URL(args.url); } catch { throw new Error('浏览器地址无效'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || args.url.length > 2048) throw new Error('只支持不含内嵌凭据的 HTTP/HTTPS 地址');
      await this.launch();
      await this.page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
      signal?.throwIfAborted();
      return this.read();
    }
    if (!this.page || !this.browser?.isConnected()) throw new Error('请先打开网页');
    if (action === 'read') return this.read();
    if (action === 'click' || action === 'fill') {
      const role = args.role, name = args.name;
      if (typeof role !== 'string' || !/^[a-z]{2,24}$/.test(role) || typeof name !== 'string' || !name.trim() || name.length > 200) throw new Error('请用页面快照中的控件角色和名称定位');
      const target = this.page.getByRole(role, { name, exact: true });
      if (await target.count() !== 1) throw new Error(`找到 ${await target.count()} 个“${name}”控件，请重新读取页面并选择唯一目标`);
      if (action === 'fill') {
        if (typeof args.text !== 'string' || args.text.length > 4000) throw new Error('输入文本不能超过 4000 字符');
        await target.fill(args.text);
      } else await target.click();
      signal?.throwIfAborted();
      return this.read();
    }
    if (action === 'back') { await this.page.goBack({ waitUntil: 'domcontentloaded', timeout: 30000 }); return this.read(); }
    if (action === 'close') { await this.close(); return '已关闭由本工具打开的浏览器'; }
    throw new Error('不支持的浏览器操作');
  }

  async read() {
    const page = this.page;
    const title = await page.title().catch(() => '');
    const snapshot = await page.locator('body').ariaSnapshot({ timeout: 10000 }).catch(async () => await page.locator('body').innerText({ timeout: 10000 }));
    return `网页：${title}\n地址：${page.url()}\n控件与内容：\n${snapshot.slice(0, 14000)}`;
  }

  async close() {
    const browser = this.browser;
    this.browser = null; this.page = null;
    await browser?.close();
  }
}

module.exports = { BrowserControl };

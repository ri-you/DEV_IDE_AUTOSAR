/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { spawn } = require('node:child_process');
const { stopProcess } = require('./task-runner.cjs');

class LspClient {
  constructor({ file, args, cwd, env, label = 'Java', windowsVerbatimArguments = false, onNotification = () => {}, onRequest = async () => null, onExit = () => {} }) {
    this.label = label;
    this.nextId = 0; this.pending = new Map(); this.buffer = Buffer.alloc(0); this.closed = false; this.stderr = '';
    this.onNotification = onNotification; this.onRequest = onRequest;
    this.child = spawn(file, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments, detached: process.platform !== 'win32' });
    this.exited = new Promise(resolve => this.child.once('close', resolve));
    this.child.stdout.on('data', chunk => { try { this.consume(chunk); } catch (error) { this.fail(error); stopProcess(this.child); } });
    this.child.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk.toString('utf8')).slice(-8000); });
    this.child.stdin.on('error', error => this.fail(error));
    this.child.once('error', error => { this.fail(error); onExit(error); });
    this.child.once('close', code => { const error = Error(`${this.label} 语言服务已结束（${code ?? '未知'}）`); this.fail(error); onExit(error); });
  }
  send(message) {
    if (this.closed) throw Error(`${this.label} 语言服务未连接`);
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
    if (body.length > 16 * 1024 * 1024) throw Error('语言服务消息过大');
    this.child.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]));
  }
  notify(method, params) { this.send({ method, params }); }
  request(method, params, timeoutMs = 30000) {
    if (this.pending.size >= 100) return Promise.reject(Error('语言服务请求过多，请稍后重试'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id); reject(Error(`${this.label} 语言服务请求超时，项目可能仍在建立索引`));
        try { this.notify('$/cancelRequest', { id }); } catch {}
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ id, method, params }); } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  consume(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > 17 * 1024 * 1024) throw Error('语言服务响应过大');
    while (this.buffer.length) {
      const end = this.buffer.indexOf('\r\n\r\n');
      if (end < 0) { if (this.buffer.length > 8192) throw Error('语言服务消息头无效'); return; }
      const length = this.buffer.subarray(0, end).toString('ascii').match(/(?:^|\r\n)Content-Length:\s*(\d+)(?:\r\n|$)/i);
      if (!length || Number(length[1]) > 16 * 1024 * 1024) throw Error('语言服务消息长度无效');
      const size = Number(length[1]);
      if (this.buffer.length < end + 4 + size) return;
      const message = JSON.parse(this.buffer.subarray(end + 4, end + 4 + size).toString('utf8'));
      this.buffer = this.buffer.subarray(end + 4 + size);
      if (message.method) {
        if (message.id !== undefined) Promise.resolve().then(() => this.onRequest(message.method, message.params)).then(result => {
          if (!this.closed) this.send({ id: message.id, result: result ?? null });
        }).catch(() => { if (!this.closed) this.send({ id: message.id, error: { code: -32603, message: 'Client request failed' } }); });
        else this.onNotification(message.method, message.params);
      } else {
        const pending = this.pending.get(message.id);
        if (pending) {
          clearTimeout(pending.timer); this.pending.delete(message.id);
          if (message.error) pending.reject(Error(String(message.error.message || `${this.label} 语言服务请求失败`))); else pending.resolve(message.result);
        }
      }
    }
  }
  fail(error) {
    this.closed = true;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
  }
  close() {
    if (!this.closed) this.fail(Error(`${this.label} 语言服务已停止`));
    if (this.child.exitCode === null && this.child.signalCode === null) stopProcess(this.child);
    return this.exited;
  }
}
module.exports = { LspClient };

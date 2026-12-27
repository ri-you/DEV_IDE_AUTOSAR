/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
class AccountVault {
  constructor(directory, safeStorage, platform = process.platform) { this.file = path.join(directory, 'account-session.enc'); this.safeStorage = safeStorage; this.platform = platform; this.queue = Promise.resolve(); }
  async available() {
    const storage = this.safeStorage;
    if (!storage) return false;
    const available = storage.isAsyncEncryptionAvailable ? await storage.isAsyncEncryptionAvailable() : storage.isEncryptionAvailable();
    return available && !(this.platform === 'linux' && !['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(storage.getSelectedStorageBackend?.()));
  }
  async load() {
    let data;
    try { if ((await fs.stat(this.file)).size > 131072) throw Error(); data = JSON.parse(await fs.readFile(this.file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw Error('保存的登录状态无法读取，请重新登录'); }
    if (!await this.available()) return null;
    try {
      if (data.version !== 1 || typeof data.ciphertext !== 'string') throw Error();
      const bytes = Buffer.from(data.ciphertext, 'base64');
      const decrypted = this.safeStorage.decryptStringAsync ? await this.safeStorage.decryptStringAsync(bytes) : this.safeStorage.decryptString(bytes);
      return JSON.parse(typeof decrypted === 'string' ? decrypted : decrypted.result);
    } catch { throw Error('保存的登录状态无法读取，请重新登录'); }
  }
  save(session) { return this.run(async () => {
    if (!await this.available()) { await fs.rm(this.file, { force: true }); return false; }
    const storage = this.safeStorage, plain = JSON.stringify(session);
    const encrypted = storage.encryptStringAsync ? await storage.encryptStringAsync(plain) : storage.encryptString(plain);
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    try { await fs.writeFile(temporary, JSON.stringify({ version: 1, ciphertext: encrypted.toString('base64') }), { flag: 'wx', mode: 0o600 }); await fs.rename(temporary, this.file); return true; }
    finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
  }); }
  clear() { return this.run(() => fs.rm(this.file, { force: true })); }
  run(action) { const result = this.queue.then(action); this.queue = result.catch(() => {}); return result; }
}
module.exports = { AccountVault };

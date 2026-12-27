/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { stopProcess } = require('./task-runner.cjs');

// Read exported login variables once, before commands start. Keep the result in
// memory only: environment values must never enter terminal output or task logs.
function loadTerminalEnvironment(shell, env, { signal, timeoutMs = 5000, cwd } = {}) {
  if (signal?.aborted) return Promise.resolve({ ...env });
  return new Promise(resolve => {
    const marker = `\0STUDIO_ENV_${randomUUID()}\0`;
    const command = `printf '\\000${marker.slice(1, -1)}\\000'; command /usr/bin/env -0`;
    let child, finished = false, bytes = 0;
    const chunks = [];
    const finish = success => {
      if (finished) return;
      finished = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel);
      let result = { ...env };
      if (success) {
        const output = Buffer.concat(chunks).toString('utf8'), start = output.indexOf(marker);
        if (start >= 0) { result = {}; for (const item of output.slice(start + marker.length).split('\0')) {
          const equals = item.indexOf('='), name = item.slice(0, equals);
          if (equals > 0 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !['PWD', 'OLDPWD', 'SHLVL', '_'].includes(name)) result[name] = item.slice(equals + 1);
        } }
      }
      resolve(result);
    };
    const cancel = () => { stopProcess(child); finish(false); };
    const timer = setTimeout(cancel, timeoutMs); timer.unref();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      child = spawn(shell, ['-lc', command], { cwd, env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, detached: process.platform !== 'win32' });
      child.stdout.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 1024 * 1024) cancel(); else if (!finished) chunks.push(chunk);
      });
      child.once('error', () => finish(false));
      child.once('close', code => finish(code === 0));
    } catch { finish(false); }
  });
}

module.exports = { loadTerminalEnvironment };

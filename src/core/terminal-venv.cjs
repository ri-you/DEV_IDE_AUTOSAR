/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');

async function directoryEnvironment(cwd, boundary, base, platform) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  let current = await fs.realpath(cwd).catch(() => cwd);
  let limit = await fs.realpath(boundary).catch(() => boundary);
  const relative = paths.relative(limit, current);
  const inside = relative !== '..' && !relative.startsWith('..' + paths.sep) && !paths.isAbsolute(relative);
  if (!inside) limit = paths.parse(current).root;
  while (current) {
    const prefix = paths.join(current, '.venv');
    const bin = paths.join(prefix, platform === 'win32' ? 'Scripts' : 'bin');
    const python = paths.join(bin, platform === 'win32' ? 'python.exe' : 'python');
    try {
      const [config, executable] = await Promise.all([fs.stat(paths.join(prefix, 'pyvenv.cfg')), fs.stat(python)]);
      if (config.isFile() && executable.isFile()) {
        if (platform !== 'win32') await fs.access(python, require('node:fs').constants.X_OK);
        const env = { ...base };
        const pathKey = platform === 'win32' ? Object.keys(env).find(key => key.toLowerCase() === 'path') || 'Path' : 'PATH';
        env[pathKey] = bin + (platform === 'win32' ? ';' : ':') + (env[pathKey] || '');
        env.VIRTUAL_ENV = prefix;
        delete env.VIRTUAL_ENV_PROMPT;
        delete env.PYTHONHOME;
        return env;
      }
    } catch { /* Missing, incomplete or inaccessible environments are ignored. */ }
    if (current === limit) break;
    const parent = paths.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return { ...base };
}

module.exports = { directoryEnvironment };

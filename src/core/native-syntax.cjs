/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const vm = require('node:vm');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { findProgram } = require('./project-runtime.cjs');
const cache = new Map();
const pythonScript = 'import sys, json\ntry:\n    compile(sys.stdin.read(), "<source>", "exec", dont_inherit=True)\n    errors = []\nexcept (SyntaxError, ValueError) as e:\n    errors = [{"line": getattr(e, "lineno", 1) or 1, "message": getattr(e, "msg", str(e))}]\nprint(json.dumps(errors))\n';
function pythonCompile(executable, text, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['-I', '-S', '-c', pythonScript], { cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, signal });
    let output = '', failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); }, 3000); timer.unref?.();
    child.stdout.on('data', bytes => { output += bytes.toString(); if (output.length > 65536) { failed = true; child.kill(); } });
    child.stderr.resume(); child.stdin.on('error', () => {});
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => { clearTimeout(timer); if (failed || code !== 0) return reject(Error('原生语法预检未完成')); try { resolve(JSON.parse(output)); } catch { reject(Error('原生语法预检返回无效结果')); } });
    child.stdin.end(text);
  });
}
async function nativeSyntax(name, before, after, { signal } = {}) {
  signal?.throwIfAborted();
  let engine, compiler;
  if (/\.cjs$/i.test(name)) {
    engine = 'V8/CommonJS'; compiler = async text => { try { new vm.Script(text, { filename: '<source>' }); return []; } catch (error) { return [{ line: Number(error.stack?.match(/<source>:(\d+)/)?.[1]) || 1, message: error.message }]; } };
  } else if (/\.(?:py|pyw|pyi)$/i.test(name)) {
    engine = 'CPython/compile';
    const executable = await findProgram(process.platform === 'win32' ? ['python3.exe', 'python.exe'] : ['python3', 'python'], process.env);
    if (!executable) return { available: false, engine, reason: '未找到 Python，未完成编译级语法预检；仍需使用工程解释器验证' };
    compiler = text => pythonCompile(executable, text, signal);
    engine += `:${executable}`;
  } else return null;
  const inspect = async text => {
    if (text === null) return [];
    const key = engine + ':' + createHash('sha256').update(text).digest('hex');
    if (cache.has(key)) return cache.get(key);
    const errors = (await compiler(text)).map(error => ({ ...error, fingerprint: error.message }));
    signal?.throwIfAborted(); cache.set(key, errors); if (cache.size > 160) cache.delete(cache.keys().next().value); return errors;
  };
  try { return { available: true, engine: engine.split(':')[0], before: await inspect(before), after: await inspect(after) }; }
  catch { signal?.throwIfAborted(); return { available: false, engine: engine.split(':')[0], reason: '原生语法预检未完成，仍需工程编译或测试验证' }; }
}
module.exports = { nativeSyntax };

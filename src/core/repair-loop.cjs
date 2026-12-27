/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { createHash } = require('node:crypto');
const passed = result => result.exitCode === 0 && !result.cancelled && !result.timedOut && !result.skipped && !result.outputLimited;
// Keep the originally approved checks fixed: a repair cannot make success by dropping a failing check.
async function verifyAndRepair({ commands, execute, propose, apply, approve, scan, signal, enabled = true, maxRepairs = 3, onProgress = () => {} }) {
  const checks = structuredClone(commands), seen = new Set(), rounds = [];
  let repairs = 0, status = 'no-checks';
  while (checks.length) {
    signal?.throwIfAborted();
    const results = [];
    for (const command of checks) {
      signal?.throwIfAborted();
      const result = await execute(command); results.push(result);
      if (result.cancelled || result.skipped || result.timedOut || result.toolUnavailable) break;
    }
    rounds.push({ repair: repairs, results });
    const failures = results.filter(result => !passed(result));
    if (!failures.length && results.length === checks.length) { status = 'passed'; break; }
    if (signal?.aborted || failures.some(result => result.cancelled)) { status = 'cancelled'; break; }
    if (failures.some(result => result.toolUnavailable)) { status = 'tool-unavailable'; break; }
    if (failures.some(result => result.skipped || result.timedOut || result.exitCode === null || result.outputLimited)) { status = 'execution-stopped'; break; }
    if (!enabled || !propose || repairs >= maxRepairs) { status = 'failed'; break; }
    const evidence = failures.map(result => {
      const errors = (result.diagnostics || []).filter(item => item.severity !== 'warning').map(item => [item.path,item.line,item.message]);
      return [result.command, result.exitCode, errors.length ? errors : result.output];
    });
    const fingerprint = createHash('sha256').update(JSON.stringify(evidence).replace(/\d+(?:\.\d+)?\s*(?:ms|seconds?|s)\b/g, '<duration>')).digest('hex');
    if (seen.has(fingerprint)) { status = 'repeated-error'; break; }
    seen.add(fingerprint);
    onProgress({ repair: repairs + 1, maxRepairs });
    await scan();
    const pending = await propose({ failures, commands: checks, repair: repairs + 1 });
    signal?.throwIfAborted();
    if (!pending?.changes?.length) { status = 'no-fix'; break; }
    if (!await approve(pending)) { status = 'declined'; break; }
    signal?.throwIfAborted();
    await apply(pending);
    repairs++;
    await scan();
  }
  return { status, repairs, rounds, verification: rounds.at(-1)?.results || [] };
}
module.exports = { verifyAndRepair, passed };

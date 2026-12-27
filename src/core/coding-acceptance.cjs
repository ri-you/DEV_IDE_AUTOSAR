/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Project } = require('./project.cjs');
const { runAgent } = require('./agent.cjs');
const { ChangeManager } = require('./changes.cjs');
const execute = promisify(execFile);
const cases = [
  {
    id: 'long-file-discount', language: 'JavaScript',
    prompt: '修复src/pricing.cjs中的applyDiscount百分比折扣计算。100元打20%折扣应为80元，0%不变，100%为0。保留负数输入校验、导出和version函数，不修改其他行为。',
    files: { 'src/pricing.cjs': '// applyDiscount is implemented below.\n' + '// unrelated source context\n'.repeat(2200) + 'function applyDiscount(total, percent) {\n  if (total < 0 || percent < 0 || percent > 100) throw new RangeError("invalid");\n  return total * (1 + percent / 100);\n}\nfunction version() { return "keep-v1"; }\nmodule.exports = { applyDiscount, version };\n' },
    runtime: 'node',
    oracle: 'const assert = require("node:assert/strict"); const {applyDiscount, version} = require("../src/pricing.cjs"); assert.equal(applyDiscount(100,20),80); assert.equal(applyDiscount(100,0),100); assert.equal(applyDiscount(100,100),0); assert.throws(()=>applyDiscount(-1,20),RangeError); assert.throws(()=>applyDiscount(10,101),RangeError); assert.equal(version(),"keep-v1");'
  },
  {
    id: 'cross-file-ui-binding', language: 'HTML/JavaScript',
    prompt: '移除ui/index.html的environment按钮及ui/app.js中对应的初始化和事件绑定。保留open按钮的打开行为，不要仅通过给已移除元素加空值判断来保留废弃逻辑。',
    files: {
      'ui/index.html': '<main><button id="environment">Environment</button><button id="open">Open</button></main>\n',
      'ui/app.js': 'const environment = document.getElementById("environment");\nenvironment.disabled = false;\nenvironment.addEventListener("click", () => window.actions.push("environment"));\nconst open = document.getElementById("open");\nopen.addEventListener("click", () => window.actions.push("open"));\n'
    }, runtime: 'node',
    oracle: 'const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"); const html=fs.readFileSync(path.join(__dirname,"../ui/index.html"),"utf8"),js=fs.readFileSync(path.join(__dirname,"../ui/app.js"),"utf8"); assert.doesNotMatch(html,/id=["\x27]environment["\x27]/); assert.match(html,/id=["\x27]open["\x27]/); assert.doesNotMatch(js,/getElementById\(["\x27]environment["\x27]\)/); const handlers={},context={window:{actions:[]},document:{getElementById:id=>id==="open"?{addEventListener:(type,fn)=>{handlers[type]=fn;}}:null}}; vm.runInNewContext(js,context); assert.equal(typeof handlers.click,"function"); handlers.click(); assert.deepEqual(Array.from(context.window.actions),["open"]);'
  },
  {
    id: 'python-boundary', language: 'Python',
    prompt: '修复src/pagination.py中的page_count：总数除以每页数量必须向上取整，0条为0页，11条每页10条为2页。保留负数total、非正数size的ValueError和label函数。',
    files: { 'src/pagination.py': 'def page_count(total, size):\n    if total < 0 or size <= 0:\n        raise ValueError("invalid")\n    return total // size\n\ndef label():\n    return "keep-v1"\n' }, runtime: 'python3',
    oracle: 'import importlib.util, pathlib\np = pathlib.Path(__file__).resolve().parent.parent / "src" / "pagination.py"\nspec = importlib.util.spec_from_file_location("pagination", p)\nm = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(m)\nassert m.page_count(0, 10) == 0\nassert m.page_count(11, 10) == 2\nassert m.page_count(10, 10) == 1\nassert m.page_count(1, 10) == 1\nassert m.label() == "keep-v1"\nfor total, size in [(-1, 10), (1, 0), (1, -1)]:\n    try:\n        m.page_count(total, size)\n    except ValueError:\n        pass\n    else:\n        raise AssertionError("validation removed")\n'
  }
];
async function codingAcceptance(request, { directory, chat, signal, onEvent = () => {}, caseTimeoutMs = 180000 } = {}) {
  if (typeof directory !== 'string' || !request.model) throw Error('请选择模型并指定验收目录');
  const root = path.join(directory, randomUUID()); await fs.mkdir(root, { recursive: true });
  const report = { schemaVersion: 1, model: request.model, provider: request.provider || 'ollama', startedAt: new Date().toISOString(), cases: [] };
  const reportPath = path.join(root, 'report.json');
  for (const fixture of cases) {
    signal?.throwIfAborted();
    const result = { id: fixture.id, language: fixture.language, status: 'failed', modelCalls: 0, generationCalls: 0, maxInputChars: 0, durationMs: 0 };
    const started = Date.now(), taskRoot = path.join(root, fixture.id);
    await fs.mkdir(path.join(taskRoot, '.local-code'), { recursive: true });
    for (const [name, content] of Object.entries(fixture.files)) { await fs.mkdir(path.dirname(path.join(taskRoot, name)), { recursive: true }); await fs.writeFile(path.join(taskRoot, name), content); }
    const verifier = path.join(taskRoot, '.local-code', fixture.runtime === 'node' ? 'verify.cjs' : 'verify.py');
    await fs.writeFile(verifier, fixture.oracle);
    try {
      if (fixture.runtime !== 'node') {
        try { await execute(fixture.runtime, ['--version'], { timeout: 5000, signal }); }
        catch (error) { if (error.code === 'ENOENT') { result.status = 'skipped'; result.reason = 'Python runtime unavailable'; continue; } throw error; }
      }
      const taskSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(caseTimeoutMs)]);
      const project = new Project(taskRoot); await project.scan();
      const proposal = await runAgent(project, { ...request, prompt: fixture.prompt, history: [], selected: [], mode: 'edit', commandPolicy: 'disabled' }, { signal: taskSignal, ...(chat ? { chat } : {}), onEvent: event => {
        if (event.type === 'model-call') { result.modelCalls++; if (event.phase === 'generate') result.generationCalls++; result.maxInputChars = Math.max(result.maxInputChars, event.inputChars || 0); }
        onEvent({ ...event, caseId: fixture.id });
      } });
      if (!proposal.pending?.changes.length) throw Error('未生成可应用修改');
      if (proposal.pending.changes.some(change => !Object.hasOwn(fixture.files, change.path))) throw Error('修改超出验收任务范围');
      // Verifiers are host-owned, excluded from the project index and never taken
      // from a model-generated test or model-selected command.
      const manager = new ChangeManager(project); manager.pending = proposal.pending; await manager.apply({ signal: taskSignal });
      if (await fs.readFile(verifier, 'utf8') !== fixture.oracle) throw Error('验收程序被改写');
      await execute(fixture.runtime === 'node' ? process.execPath : fixture.runtime, [verifier], { cwd: taskRoot, timeout: 10000, maxBuffer: 65536, signal: taskSignal, env: { PATH: process.env.PATH, ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}), PYTHONDONTWRITEBYTECODE: '1' } });
      result.status = 'passed';
    } catch (error) {
      signal?.throwIfAborted();
      result.reason = error.name === 'TimeoutError' || error.name === 'AbortError' ? '验收任务超时' : String(error.stderr || error.message).slice(-1600);
    } finally {
      result.durationMs = Date.now() - started; report.cases.push(result); report.finishedAt = new Date().toISOString();
      await fs.writeFile(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 }); onEvent({ type: 'coding-acceptance-check', ...result });
    }
  }
  report.summary = { total: report.cases.length, passed: report.cases.filter(item => item.status === 'passed').length, failed: report.cases.filter(item => item.status === 'failed').length, skipped: report.cases.filter(item => item.status === 'skipped').length, passedWithOneGeneration: report.cases.filter(item => item.status === 'passed' && item.generationCalls === 1).length };
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 });
  return { ...report, reportPath };
}
module.exports = { codingAcceptance };

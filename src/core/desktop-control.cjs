/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const path = require('node:path');
const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');

class DesktopControl {
  constructor({ platform = process.platform, packaged = false, resourcesPath = process.resourcesPath, spawnProcess = spawn } = {}) {
    this.platform = platform;
    this.packaged = packaged;
    this.resourcesPath = resourcesPath;
    this.spawnProcess = spawnProcess;
    this.inspectedPid = null;
    this.inspectedIds = new Set();
    this.writableInputs = [];
    this.pendingText = null;
    this.bounds = [];
  }

  command() {
    if (this.platform === 'win32') return {
      file: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', this.packaged ? path.join(this.resourcesPath, 'runtime', 'native-windows', 'DesktopControl.ps1') : path.join(__dirname, '..', 'native', 'windows', 'DesktopControl.ps1')]
    };
    if (this.platform === 'linux') return { file:'python3', args:[this.packaged?path.join(this.resourcesPath,'app.asar.unpacked','src','native','linux','DesktopControl.py'):path.join(__dirname,'..','native','linux','DesktopControl.py')] };
    throw new Error('当前系统不支持桌面控件操作');
  }

  macOSModule() {
    const location = this.packaged ? path.join(this.resourcesPath, 'runtime', 'desktop-control.node') : path.join(__dirname, '..', '..', 'build', 'runtime', 'darwin-arm64', 'desktop-control.node');
    try { return require(location); }
    catch (error) { throw new Error(`macOS 桌面控件模块无法加载：${error.message}`); }
  }

  prepare(action, args = {}) {
    if (!['list', 'inspect', 'find', 'press', 'setValue', 'sendText', 'key','activate','shortcut','click','drag'].includes(action)) throw new Error('不支持的桌面操作');
    const request = { action };
    if (action !== 'list') {
      if (!Number.isInteger(args.pid) || args.pid <= 0) throw new Error('请先列出软件并选择 PID');
      request.pid = args.pid;
    }
    if(['shortcut','click','drag'].includes(action)){
      if(this.inspectedPid!==args.pid)throw new Error('请先读取目标软件的最新界面快照');
      if(action==='shortcut'){if(typeof args.key!=='string'||!/^(?:(?:CTRL|CMD|ALT|SHIFT|SUPER)\+){0,4}(?:[A-Z0-9]|Return|Escape|Tab|Space|Backspace|Delete|Left|Right|Up|Down|Home|End|F(?:[1-9]|1[0-2]))$/.test(args.key))throw new Error('快捷键格式无效');request.key=args.key;}
      else {for(const key of action==='drag'?['x','y','toX','toY']:['x','y']){if(!Number.isFinite(args[key])||Math.abs(args[key])>50000)throw new Error('鼠标坐标无效');request[key]=args[key];}const contains=(x,y)=>this.bounds.some(b=>x>=b.x&&y>=b.y&&x<=b.x+b.width&&y<=b.y+b.height);if(!contains(args.x,args.y)||action==='drag'&&!contains(args.toX,args.toY))throw new Error('坐标不在最新读取的目标窗口范围内');}
    }
    if (action === 'find') {
      if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 100) throw new Error('查找控件需要 query，填写联系人或控件名称');
      request.query = this.platform === 'win32' && args.query.trim() === 'AXTextArea' ? 'ControlType.Edit' : args.query.trim();
    }
    if (action === 'press' || action === 'setValue' || action === 'sendText' || action === 'key') {
      const idPattern = /^w\d+(?:\/\d+){0,8}$/;
      const aliases = [args.url, args.query, ...(action === 'press' ? [args.text] : [])].filter(value => typeof value === 'string' && idPattern.test(value));
      const supplied = args.elementId || aliases[0];
      const candidates = this.inspectedPid === args.pid ? this.writableInputs : [];
      const id = supplied || (action === 'sendText' && candidates.length === 1 ? candidates[0] : null);
      if (action === 'sendText' && !supplied && candidates.length > 1) throw new Error('找到多个可写输入框，请从 find 结果中指定正确的 elementId');
      if (action === 'sendText' && !supplied && candidates.length === 0) throw new Error('没有找到可自动选用的输入框；请先 find(pid, query:"AXTextArea")，或指定刚找到的可写控件 elementId');
      if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('桌面操作必须使用 elementId；可填写刚才 find 返回的控件 ID，不能传 role、描述文字或网页地址');
      if (aliases.some(value => value !== id)) throw new Error('多个字段中的控件 ID 不一致，请重新读取界面');
      request.elementId = id;
    }
    if (action === 'setValue' || action === 'sendText') {
      if (typeof args.text !== 'string' || args.text.length > 4000) throw new Error('输入文本不能超过 4000 字符');
      request.text = args.text;
    }
    if (action === 'key') {
      if (args.key !== 'Return') throw new Error('当前只支持在输入框中按回车');
      if (!this.pendingText || this.pendingText.pid !== args.pid || this.pendingText.elementId !== request.elementId) throw new Error('请先向同一个输入框写入文字，再请求回车');
      request.key = 'Return';
      request.expectedText = this.pendingText.text;
    }
    if ((action === 'press' || action === 'setValue' || action === 'sendText') && (this.inspectedPid !== args.pid || !this.inspectedIds.has(request.elementId))) throw new Error('控件不在最新界面快照中，请先使用 inspect 或 find 查找目标控件');
    return request;
  }

  async run(action, args = {}, signal) {
    signal?.throwIfAborted();
    const request = this.prepare(action, args);
    if (action === 'sendText') {
      await this.run('setValue', { pid: request.pid, elementId: request.elementId, text: request.text }, signal);
      const sent = JSON.parse(await this.run('key', { pid: request.pid, elementId: request.elementId, key: 'Return' }, signal));
      return JSON.stringify({ ...sent, action: 'sendText' });
    }
    const output = this.platform === 'darwin'
      ? { code: 0, stdout: await this.macOSModule().run(JSON.stringify(request)), stderr: '' }
      : await new Promise((resolve, reject) => {
        const command = this.command();
        const child = this.spawnProcess(command.file, command.args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, signal });
        let stdout = '', stderr = '', settled = false;
        const stdoutDecoder = new StringDecoder('utf8'), stderrDecoder = new StringDecoder('utf8');
        const timer = setTimeout(() => child.kill(), 20000);
        const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(value); };
        child.on('error', error => finish(new Error(`无法启动桌面辅助工具：${error.message}`)));
        child.stdout.on('data', chunk => { stdout += stdoutDecoder.write(chunk); if (stdout.length > 150000) child.kill(); });
        child.stderr.on('data', chunk => { stderr += stderrDecoder.write(chunk); if (stderr.length > 5000) stderr = stderr.slice(-5000); });
        child.on('close', code => finish(null, { code, stdout: stdout + stdoutDecoder.end(), stderr: stderr + stderrDecoder.end() }));
        child.stdin.on('error', () => {});
        child.stdin.end(JSON.stringify(request));
      });
    signal?.throwIfAborted();
    let result;
    try { result = JSON.parse(output.stdout); }
    catch { throw new Error(`桌面辅助工具未返回有效结果${output.stderr ? `：${output.stderr.slice(-300)}` : ''}`); }
    if (!result.ok || output.code !== 0) throw new Error(result.error || '桌面辅助工具执行失败');
    if (action === 'inspect') {
      const ids = new Set();this.bounds=[];
      const collect = node => { if (!node || typeof node !== 'object') return; if (typeof node.id === 'string') ids.add(node.id); if(node.bounds)this.bounds.push(node.bounds); for (const child of node.children || []) collect(child); };
      for (const node of Array.isArray(result.result) ? result.result : []) collect(node);
      this.inspectedPid = args.pid;
      this.inspectedIds = ids;
      this.writableInputs = [];
    }
    if (action === 'find') {
      if (this.inspectedPid !== args.pid) { this.inspectedPid = args.pid; this.inspectedIds.clear(); }
      this.writableInputs = [];
      for (const match of result.result?.matches || []) {
        if (typeof match.id === 'string') this.inspectedIds.add(match.id);if(match.bounds)this.bounds.push(match.bounds);
        if (typeof match.selectableAncestorId === 'string') this.inspectedIds.add(match.selectableAncestorId);
        if (match.canSetValue === true && /^(AXTextArea|ControlType\.Edit|text|entry|password text)$/i.test(match.role || '') && typeof match.id === 'string') this.writableInputs.push(match.id);
      }
      this.writableInputs = [...new Set(this.writableInputs)];
    }
    let response = result.result;
    if (action === 'setValue') {
      this.pendingText = { pid: args.pid, elementId: request.elementId, text: request.text };
      response = { ...result.result, note: '文字已写入输入框，尚未发送；如果用户要求发送，请在确认后执行 nextAction', nextAction: { tool: 'desktop', action: 'key', arguments: { pid: args.pid, elementId: request.elementId, key: 'Return' } } };
    }
    if (['press','key','activate','shortcut','click','drag'].includes(action)) {
      this.inspectedPid = null;this.bounds=[];
      this.inspectedIds.clear();
      this.writableInputs = [];
      this.pendingText = null;
    }
    return JSON.stringify(response).slice(0, 18000);
  }
}

module.exports = { DesktopControl };

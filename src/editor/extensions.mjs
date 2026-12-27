/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

import { registerExtension, getBuiltinExtensions } from '@codingame/monaco-vscode-api/extensions';
import { readVsix } from './vsix.mjs';

const prefix = 'studio.vsix.';
const builtin = new Set(getBuiltinExtensions().map(ext => ext.identifier.id.toLowerCase()));
const installed = () => Object.keys(localStorage).filter(key => key.startsWith(prefix));
const keyFor = ({ publisher, name }) => prefix + (publisher + '.' + name).toLowerCase();

const disabled = key => 'studio.disabled.' + key.slice(prefix.length);
const active = new Map();
const metadata = new Map();
function register(key, data) {
  const {manifest, resources} = data;
  if (key !== keyFor(manifest) || builtin.has(key.slice(prefix.length))) throw Error('IDENTITY');
  const ext = registerExtension(manifest);
  const urls = Object.entries(resources).map(([path,content]) => ext.registerFileUrl(path,
    'data:application/octet-stream;base64,' + new TextEncoder().encode(content).toBase64()));
  active.set(key, { ext, urls });
  metadata.set(key,manifest);
  return ext;
}
async function unload(key) {
  const handle = active.get(key);
  if (!handle) return;
  await handle.ext.dispose();
  handle.urls.forEach(url => url.dispose());
  active.delete(key);
}
const parse = key => readVsix(Uint8Array.fromBase64(localStorage.getItem(key)));
export function loadExtensions() {
  for (const key of installed()) {
    if (localStorage.getItem(disabled(key))) continue;
    try { register(key, parse(key)); }
    catch (error) { console.warn('VSIX', key, error); }
  }
}
function list() {
  return installed().map(key => {
    const id = key.slice(prefix.length);
    try {
      const manifest = metadata.get(key) || parse(key).manifest;
      metadata.set(key, manifest);
      return {id, name:manifest.name, publisher:manifest.publisher, version:manifest.version, enabled:active.has(key)};
    } catch { return { id, name:id, version:'', enabled:false }; }
  });
}
async function install(encoded, expected) {
  const data = readVsix(Uint8Array.fromBase64(encoded));
  const key = keyFor(data.manifest);
  if (expected && (prefix + expected.id !== key || expected.version !== data.manifest.version)) throw Error('IDENTITY');
  if (builtin.has(key.slice(prefix.length))) throw Error('BUILTIN');
  const previous = localStorage.getItem(key), enabled = active.has(key);
  if (previous && previous !== encoded && !parent.confirm(key.slice(prefix.length) + ' → ' + data.manifest.version + ' ?')) return false;
  await unload(key);
  try {
    localStorage.setItem(key, encoded);
    await register(key, data).whenReady();
    localStorage.removeItem(disabled(key));
  } catch (error) {
    await unload(key);
    if (previous) {
      localStorage.setItem(key, previous);
      if (enabled) await register(key, parse(key)).whenReady();
    } else localStorage.removeItem(key);
    throw error;
  }
  return true;
}
async function change(id, action) {
  const key = prefix + id;
  if (!installed().includes(key)) throw Error('IDENTITY');
  if (action === 'enable') {
    if (!active.has(key)) {
      try { await register(key, parse(key)).whenReady(); }
      catch (error) { await unload(key); throw error; }
    }
    localStorage.removeItem(disabled(key));
  } else {
    await unload(key);
    if (action === 'remove') {
      localStorage.removeItem(key);
      metadata.delete(key);
      localStorage.removeItem(disabled(key));
    } else localStorage.setItem(disabled(key),'1');
  }
}
export const extensionManager = { list, install, change };

export function manageExtensions(editor) {
  const dialog = document.querySelector('dialog');
  const input = dialog.querySelector('input');
  const status = dialog.querySelector('output');
  const t = key => parent.i18n.t(key);
  function refresh() {
    const list = dialog.querySelector('section');
    list.replaceChildren();
    for (const key of installed()) {
      const row = document.createElement('p');
      const button = document.createElement('button');
      button.textContent = t('移除');
      button.onclick = async () => {
        await change(key.slice(prefix.length), 'remove');
        parent.dispatchEvent(new Event('extensions-changed'));
        status.textContent = t('扩展已更新');
        refresh();
      };
      row.append(key.slice(prefix.length), button);
      list.append(row);
    }
  }
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 4194304) throw new Error('VSIX size');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!await install(bytes.toBase64())) return;
      parent.dispatchEvent(new Event('extensions-changed'));
      status.textContent = t('扩展已更新');
      refresh();
    } catch {
      status.textContent = t('无法导入，请检查插件格式、大小和可用空间');
    } finally { input.value = ''; }
  };
  function open() {
    dialog.querySelector('strong').textContent = t('本地 VSIX 扩展');
    dialog.querySelector('small').textContent = t('仅导入可信的语言、语法和代码片段包，限 4 MB，不支持脚本');
    status.textContent = '';
    refresh();
    dialog.showModal();
  }
  let action;
  function register() {
    action?.dispose();
    action = editor.addAction({ id: 'studio.extensions', label: t('本地 VSIX 扩展'),
      contextMenuGroupId: '9_studio', run: open });
  }
  register();
  parent.addEventListener('language-changed', register);
}

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DesktopControl } = require('../src/core/desktop-control.cjs');
app.commandLine.appendSwitch('force-renderer-accessibility');
let directory;
const timer = setTimeout(() => { console.error('Native desktop acceptance timeout'); app.exit(1); }, 60000);

(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-desktop-'));
  app.setPath('userData', directory);
  await app.whenReady();
  app.setAccessibilitySupportEnabled(true);
  const window = new BrowserWindow({ width: 600, height: 300, webPreferences: { contextIsolation: true, nodeIntegration: false } });
  await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html><head><title>Studio platform acceptance</title></head><body><label>Studio platform input<input aria-label="Studio platform input"></label><button onclick="document.body.dataset.pressed=\'yes\'">Studio platform apply</button></body></html>'));
  const desktop = new DesktopControl();
  let input;
  for (let attempt = 0; attempt < 20; attempt++) {
    const result = JSON.parse(await desktop.run('find', { pid: process.pid, query: 'Studio platform input' }));
    input = result.matches.find(match => match.canSetValue);
    if (input) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(input, 'Native accessibility backend did not expose the test input');
  await desktop.run('setValue', { pid: process.pid, elementId: input.id, text: '跨平台 中文输入 🌍' });
  assert.equal(await window.webContents.executeJavaScript('document.querySelector("input").value'), '跨平台 中文输入 🌍');
  const buttons = JSON.parse(await desktop.run('find', { pid: process.pid, query: 'Studio platform apply' }));
  const button = buttons.matches.find(match => /button/i.test(match.role));
  assert.ok(button, 'Native accessibility backend did not expose the test button');
  await desktop.run('press', { pid: process.pid, elementId: button.id });
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await window.webContents.executeJavaScript('document.body.dataset.pressed === "yes"')) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(await window.webContents.executeJavaScript('document.body.dataset.pressed'), 'yes');
  console.log(`PASS ${process.platform}: native control discovery, Unicode text input and accessible button activation`);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  clearTimeout(timer);
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  try { if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  finally { app.exit(process.exitCode || 0); }
});

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { discoverRuntimes } = require('../src/core/project-runtime.cjs');
const { javaRelease } = require('../src/core/java-language.cjs');
let directory, window;
const deadline = setTimeout(() => { console.error('Java navigation UI timeout'); app.exit(1); }, 90000);
async function wait(expression) {
  for (let i = 0; i < 600; i++) { if (await window.webContents.executeJavaScript(expression)) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'studio-java-navigation-ui-')));
  const project = path.join(directory, 'project'), name = 'src/main/java/demo/Main.java', helper = 'src/main/java/demo/Greeter.java';
  await fs.mkdir(path.dirname(path.join(project, name)), { recursive: true }); await fs.mkdir(path.join(directory, 'data'));
  const main = 'package demo;\npublic class Main {\n public String run() { return Greeter.greet("there"); }\n}\n';
  const greeter = 'package demo;\npublic class Greeter {\n public static String greet(String name) { return "hello " + name; }\n public static String greet(int number) { return "number"; }\n}\n';
  await Promise.all([fs.writeFile(path.join(project, name), main), fs.writeFile(path.join(project, helper), greeter)]);
  const jdkList = (await discoverRuntimes(project, process.env)).java;
  let jdk = jdkList[0]?.path;
  for (const item of jdkList) if (await javaRelease(item.path) === 17) { jdk = item.path; break; }
  assert.ok(jdk, 'A local JDK is required for this integration test');
  app.setPath('userData', path.join(directory, 'data'));
  dialog.showOpenDialog = async (_window, options) => ({ canceled: false, filePaths: [options?.title?.includes('JDK') ? jdk : project] });
  require('../src/main.cjs'); await app.whenReady();
  while (!BrowserWindow.getAllWindows().length) await new Promise(resolve => setTimeout(resolve, 20));
  window = BrowserWindow.getAllWindows()[0];
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  await wait("!running && !writing && !connecting"); await js("void openProjectPath()");
  await wait("document.getElementById('project-config-dialog').open");
  await js("document.querySelector('[data-capability=\"springboot\"] input').click()");
  assert.equal(await js("document.getElementById('project-jdk').offsetParent!==null"), true);
  await js("document.getElementById('project-jdk-discover').click()"); await wait("!document.getElementById('project-jdk-discover').disabled");
  assert.ok(await js("document.querySelectorAll('#project-jdk-options option').length>0"));
  await js("document.getElementById('project-jdk-choose').click()");
  await wait("document.getElementById('project-jdk').value.length>0 && !document.getElementById('project-jdk-check').disabled");
  assert.equal(await js("document.getElementById('project-jdk').value"), jdk);
  await fs.writeFile('/tmp/local-code-springboot-jdk.png', (await window.webContents.capturePage()).toPNG());
  await js("document.getElementById('project-config-save').click()");
  await wait("!document.getElementById('project-config-dialog').open && !document.getElementById('build-debug').disabled");
  assert.equal((await js('studio.buildConfig()')).config.runtime.javaHome, jdk);
  await js("document.getElementById('build-debug').click()");
  assert.equal(await js("document.getElementById('build-dialog').open"), true);
  assert.equal(await js("document.getElementById('runtime-java').value"), jdk);
  await js("$('java-tools').open=true;$('runtime-discover').click()");
  await wait("!$('runtime-discover').disabled");
  await js("$('mavenProfiles').value='local,qa';$('mavenRepository').value='repo path';$('gradleUserHome').value='cache';$('launch-new').click();$('launch-type').value='java-main';$('launch-type').dispatchEvent(new Event('change'));$('launch-entry').value='demo.Main';$('launch-springProfiles').value='local';$('build-save').click()");
  await wait("!$('build-dialog').open && !$('build-debug').disabled");
  const config = (await js('studio.buildConfig()')).config;
  assert.equal(config.runtime.mavenProfiles,'local,qa');
  assert.equal(config.runtime.mavenRepository,'repo path');
  assert.equal(config.runtime.gradleUserHome,'cache');
  assert.equal(config.launches[0].springProfiles,'local');
  await js(`openFile(${JSON.stringify(name)})`);
  const caret = main.indexOf('greet') + 2;
  await js(`document.getElementById('code-input').focus();document.getElementById('code-input').setSelectionRange(${caret},${caret});document.getElementById('code-input').dispatchEvent(new KeyboardEvent('keydown',{key:'F12',bubbles:true}))`);
  await wait(`currentFile===${JSON.stringify(helper)}`);
  assert.equal(await js("document.getElementById('code-input').selectionStart"), greeter.indexOf('greet'));
  await js("document.getElementById('java-back').click()"); await wait(`currentFile===${JSON.stringify(name)}`);
  assert.equal(await js("document.getElementById('code-input').selectionStart"), caret);
  await js(`openFile(${JSON.stringify(helper)})`);
  const unsaved = greeter.replace(' public static String greet(String', '\n public static String greet(String');
  await js(`document.getElementById('code-input').value=${JSON.stringify(unsaved)};document.getElementById('code-input').dispatchEvent(new Event('input',{bubbles:true}));openFile(${JSON.stringify(name)})`);
  await wait(`currentFile===${JSON.stringify(name)}`);
  await js(`document.getElementById('code-input').setSelectionRange(${caret},${caret});document.getElementById('code-input').dispatchEvent(new MouseEvent('click',{metaKey:true,bubbles:true}))`);
  await wait(`currentFile===${JSON.stringify(helper)}`);
  assert.equal(await js("document.getElementById('code-input').selectionStart"), unsaved.indexOf('greet'));
  assert.equal(await fs.readFile(path.join(project, helper), 'utf8'), greeter);
  await js(`openFile(${JSON.stringify(name)})`);
  const string = main.indexOf('String') + 2;
  await js(`document.getElementById('code-input').setSelectionRange(${string},${string});document.getElementById('java-definition').click()`);
  await wait("document.getElementById('java-source-dialog').open");
  assert.match(await js("document.getElementById('java-source-content').textContent"), /class String/);
  await fs.writeFile('/tmp/local-code-java-navigation.png', (await window.webContents.capturePage()).toPNG());
  await js("$('java-source-dialog').close(); window.javaFrame = $('studio-editor').contentWindow; window.javaEd = javaFrame.studio.editor; void 0");
  const partial = main.replace('greet("there")', 'gre');
  await js(`javaEd.setValue(${JSON.stringify(partial)});javaEd.setPosition({lineNumber:3,column:${partial.split('\n')[2].indexOf('gre') + 4}});javaEd.focus();javaEd.trigger('keyboard','editor.action.triggerSuggest',{})`);
  await wait("[...javaFrame.document.querySelectorAll('.suggest-widget .monaco-list-row')].some(row=>row.textContent.includes('greet'))");
  const prefix = main.replace('Greeter.greet("there")','new ArrayLis');
  await js(`javaEd.trigger('keyboard','hideSuggestWidget',{});javaEd.setValue(${JSON.stringify(prefix)});javaEd.setPosition({lineNumber:3,column:${prefix.split('\n')[2].indexOf('ArrayLis')+9}});javaEd.trigger('keyboard','editor.action.triggerSuggest',{})`);
  await wait("[...javaFrame.document.querySelectorAll('.suggest-widget .monaco-list-row')].some(row=>row.textContent.includes('ArrayList'))");
  await js("javaEd.trigger('keyboard','acceptSelectedSuggestion',{})");
  await wait("javaEd.getValue().includes('import java.util.ArrayList;')");
  await js("javaEd.trigger('keyboard','hideSuggestWidget',{});javaEd.setValue('package demo; public class Main { int x = missingVariable; }')");
  await wait("javaFrame.studio.monaco.editor.getModelMarkers({owner:'studio.java'}).some(m=>m.message.includes('missingVariable'))");
  await js(`javaEd.setValue(${JSON.stringify(main)});javaEd.getAction('editor.action.formatDocument').run()`);
  assert.notEqual(await js("javaEd.getValue()"), main);
  assert.equal(await fs.readFile(path.join(project, name), 'utf8'), main);
  console.log('PASS: Java completion list, diagnostics and formatting on unsaved documents');
  console.log('PASS: Spring Boot JDK picker/discovery/persistence, shared environment entry, real F12/Cmd-click cross-file navigation, overload selection, history, unsaved source sync and read-only JDK source');
})().then(() => 0).catch(error => { console.error(error); return 1; }).then(async code => {
  clearTimeout(deadline);
  if (window && !window.isDestroyed()) { await window.webContents.executeJavaScript('studio.javaStop()').catch(() => {}); window.destroy(); }
  if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(code);
});

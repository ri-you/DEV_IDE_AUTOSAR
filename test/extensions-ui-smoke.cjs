/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const {app, BrowserWindow} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {zipSync,strToU8} = require('fflate');
const live = process.argv.includes('--live');
let dir;
const timeout = setTimeout(()=>{console.error('Extension UI timeout');app.exit(1)},90000);
async function run() {
  dir = await fs.mkdtemp(path.join(os.tmpdir(),'studio-extensions-'));
  app.setPath('userData',dir);
  const registry = require('../src/core/extension-market.cjs');
  const fixture = {name:'example',publisher:'studioTest',version:'1.0.0',id:'studiotest.example'};
  const bytes = zipSync({'extension/package.json':strToU8(JSON.stringify({...fixture,contributes:{
    languages:[{id:'example',extensions:['.example']}]
  }}))});
  if(!live){
    registry.search=async()=>({items:[fixture],more:false});
    registry.download=async()=> Buffer.from(bytes).toString('base64');
  }
  require('../src/main.cjs');
  await app.whenReady();
  while (!BrowserWindow.getAllWindows().length) await new Promise(r=>setTimeout(r,20));
  const win=BrowserWindow.getAllWindows()[0];
  const js = code=>win.webContents.executeJavaScript(code);
  win.webContents.on('console-message', e=>{ if(e.level==='error')console.log(e.message.slice(0,200)); });
  if(win.webContents.isLoading()) await new Promise(r=>win.webContents.once('did-finish-load',r));
  async function wait(expression) {
    for(let n=0;n<(live?480:80);n++){
      if(await js(expression))return;
      await new Promise(r=>setTimeout(r,100));
    }
    throw Error(expression+' '+await js("$('extensions-panel').innerText.slice(0,350)"));
  }
  await wait("!!$('studio-editor').contentWindow.studio?.extensionManager");
  const id = live?'nicholashsiang.vscode-react-snippet':fixture.id;
  await js(`$('extensions-toggle').click();$('ext-query').value='${id}';$('ext-query').dispatchEvent(new Event('input'))`);
  const row=`document.querySelector('[data-extension="${id}"]')`;
  await wait('!!'+row);
  await fs.writeFile(path.join(os.tmpdir(),'studio-market-preview.png'),(await win.webContents.capturePage()).toPNG());
  await js(row+".querySelector('button').click()");
  await wait("!$('ext-results').querySelector('button')?.disabled && $('studio-editor').contentWindow.studio.extensionManager.list().some(x=>x.enabled)");
  await js("$('ext-installed').click()");
  await wait('!!'+row);
  if(!live) assert.ok(await js("$('studio-editor').contentWindow.studio.languageService.isRegisteredLanguageId('example')"));
  for(const enabled of [false,true]){
    await js(row+".querySelector('button').click()");
    await wait(`!${row}.querySelector('button').disabled && $('studio-editor').contentWindow.studio.extensionManager.list()[0].enabled===${enabled}`);
  }
  if(!live){
    const loaded = new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
    win.webContents.reload();
    await loaded;
    await wait("!!$('studio-editor').contentWindow.studio?.languageService.isRegisteredLanguageId('example')");
    await js("$('extensions-toggle').click();$('ext-installed').click()");
    await wait('!!'+row);
  }
  await js("window.confirm=()=>true;"+row+".querySelector('button:last-child').click()");
  await wait("!$('studio-editor').contentWindow.studio.extensionManager.list().length");
  if(!live) await wait("!$('studio-editor').contentWindow.studio.languageService.isRegisteredLanguageId('example')");
  await js("$('extensions-toggle').click()");
  assert.ok(await js("$('search').offsetWidth>0"));
  console.log('PASS: search, install, enable/disable, remove, return to explorer',id);
}
run().then(()=>0).catch(e=>{console.error(e);return 1}).then(async code=>{
  clearTimeout(timeout);
  for(const win of BrowserWindow.getAllWindows())win.destroy();
  if(dir)await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  app.exit(code);
});

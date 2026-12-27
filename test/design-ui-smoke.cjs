/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { app, BrowserWindow, dialog }=require('electron');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const model=require('../src/ui/design-model.js');let directory;
const deadline=setTimeout(()=>{console.error('Design UI timeout');app.exit(1)},60000);
(async()=>{
 directory=await fs.mkdtemp(path.join(os.tmpdir(),'studio-design-ui-'));const project=path.join(directory,'Architecture');await fs.mkdir(project);await fs.writeFile(path.join(project,'readme.md'),'hello');
 app.setPath('userData',directory);dialog.showOpenDialog=async()=>({canceled:false,filePaths:[project]});require('../src/main.cjs');await app.whenReady();
 while(!BrowserWindow.getAllWindows().length)await new Promise(r=>setTimeout(r,20));const win=BrowserWindow.getAllWindows()[0];if(win.webContents.isLoading())await new Promise(r=>win.webContents.once('did-finish-load',r));
 const js=c=>win.webContents.executeJavaScript(c).catch(e=>{console.error("Expression:",c);throw e;});const wait=async c=>{for(let i=0;i<160;i++){if(await js(c))return;await new Promise(r=>setTimeout(r,50));}throw Error(c)};
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error'||e.level===3){errors.push(e.message);console.error('Renderer:',e.message)}});
 await wait("!running && !writing && !connecting");await js("void openProjectPath()");await wait("document.getElementById('project-config-dialog').open");
 await js("document.querySelector('[data-capability=design] input').checked=true;document.getElementById('project-config-save').click()");await wait("currentFile==='main.design'&&!writing");
 assert.equal(await js('info.projectConfig.type'),'design');assert.equal(await js("document.getElementById('code').hidden"),true);assert.ok(model.parse(await fs.readFile(path.join(project,'main.design'),'utf8')));
 await js("document.getElementById('design-add').click();document.getElementById('design-add').click()");assert.equal(await js("document.querySelectorAll('[data-node-id]').length"),2);
 await js("const input=document.querySelector('.design-inspector input');input.value='保存模块';input.dispatchEvent(new Event('change'));document.getElementById('design-connect').click()");assert.equal(await js("document.querySelectorAll('[data-edge-id]').length"),1);
 const before=await js("JSON.parse(fileBuffers.get(currentFile).text).nodes[1]");const box=await js("(()=>{const r=document.querySelectorAll('[data-node-id] rect')[1].getBoundingClientRect();return {x:Math.round(r.x+35),y:Math.round(r.y+35)}})()");
 win.webContents.sendInputEvent({type:'mouseDown',x:box.x,y:box.y,button:'left',clickCount:1});win.webContents.sendInputEvent({type:'mouseMove',x:box.x+50,y:box.y+30,button:'left'});win.webContents.sendInputEvent({type:'mouseUp',x:box.x+50,y:box.y+30,button:'left',clickCount:1});
 await wait(`JSON.parse(fileBuffers.get(currentFile).text).nodes[1].x>${before.x}`);const moved=await js("JSON.parse(fileBuffers.get(currentFile).text).nodes[1]");assert.equal(moved.x,before.x+50);assert.equal(moved.y,before.y+30);
 await js("document.getElementById('design-undo').click()");assert.equal(await js("JSON.parse(fileBuffers.get(currentFile).text).nodes[1].x"),before.x);await js("document.getElementById('design-redo').click()");
 for(const locale of ['en','ja','zh-TW','zh-CN']) {await js(`window.studio.setLocale('${locale}')`);await wait(`window.i18n.locale==='${locale}'`);assert.equal(await js("document.querySelectorAll('[data-node-id] .design-label')[1].textContent"),'保存模块');assert.equal(await js("document.querySelector('#design-from option:nth-child(2)').textContent"),'保存模块');}
 await js("document.getElementById('save-file').click()");await wait('!writing&&dirtyPaths().length===0');const stored=model.parse(await fs.readFile(path.join(project,'main.design'),'utf8'));assert.equal(stored.nodes[1].x,moved.x);assert.equal(stored.edges.length,1);
 await js("document.getElementById('design-new').click();document.getElementById('design-new-name').value='other.design';document.getElementById('design-new-create').click()");await wait("currentFile==='other.design'");assert.equal(await js("document.querySelectorAll('[data-node-id]').length"),0);
 await js("openFile('main.design')");await wait("currentFile==='main.design'&&document.querySelectorAll('[data-node-id]').length===2");assert.equal(await js("JSON.parse(fileBuffers.get(currentFile).text).edges.length"),1);
 await js("document.getElementById('design-source').click();document.getElementById('code-input').value='broken';document.getElementById('code-input').dispatchEvent(new Event('input'));document.getElementById('design-source').click()");assert.equal(await js("document.getElementById('code').hidden"),false);assert.ok(await js("document.querySelector('.design-error').textContent"));
 await js(`document.getElementById('code-input').value=${JSON.stringify(model.serialize(stored))};document.getElementById('code-input').dispatchEvent(new Event('input'));document.getElementById('design-source').click()`);assert.equal(await js("document.getElementById('code').hidden"),true);
 await fs.writeFile(path.join(project,'invalid.design'),'{}');await js("(async()=>{updateProject(await window.studio.refresh());await openFile('invalid.design')})()");await wait("currentFile==='invalid.design'");assert.equal(await js("document.getElementById('code').hidden"),false);assert.equal(await fs.readFile(path.join(project,'invalid.design'),'utf8'),'{}');
 await js("openFile('main.design')");await wait("currentFile==='main.design'");await fs.writeFile('/tmp/studio-design-ui.png',(await win.webContents.capturePage()).toPNG());assert.deepEqual(errors,[]);console.log('PASS: automatic creation, graph editor, real drag, connections, undo/redo, save/reopen, multiple files, four languages, protected labels and invalid-file source fallback');
})().then(async()=>{clearTimeout(deadline);if(directory)await fs.rm(directory,{recursive:true,force:true});app.exit(0)}).catch(async e=>{console.error(e);clearTimeout(deadline);if(directory)await fs.rm(directory,{recursive:true,force:true});app.exit(1)});

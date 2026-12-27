/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const {app,BrowserWindow,Menu,dialog}=require('electron');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
let directory;const repairPrompts=[];const deadline=setTimeout(()=>{console.error('Engineering UI timed out');app.exit(1);},60000);
async function waitFor(window,expression){for(let i=0;i<200;i++){if(await window.webContents.executeJavaScript(expression))return;await new Promise(r=>setTimeout(r,50));}throw Error('UI timeout: '+expression);}
(async()=>{
 directory=await fs.mkdtemp(path.join(os.tmpdir(),'studio-engineering-ui-'));app.setPath('userData',directory);
 const root=path.join(directory,'project');await fs.mkdir(root);
 await fs.writeFile(path.join(root,'main.js'),'const answer = 0;\nmodule.exports = {answer};\n');
 await fs.writeFile(path.join(root,'check.test.cjs'),"const {answer}=require('./main.js');require('node:assert/strict').equal(answer,0);\n");
 await fs.writeFile(path.join(root,'CMakeLists.txt'),'project(Test C)\n');
 await fs.writeFile(path.join(root,'CMakePresets.json'),JSON.stringify({version:3,configurePresets:[{name:'debug',binaryDir:'${sourceDir}/build'}],buildPresets:[{name:'build-debug',configurePreset:'debug'}]}));
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'});git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('add','.');git('commit','-qm','initial');
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root]});let repairReviews=0;
 dialog.showMessageBox=async(_window,options)=>{if(options.detail?.includes('missing'))repairReviews++;return {response:1};};
 require('../src/core/providers.cjs').chat=async request=>{
  if(request.prompt.startsWith('Fix the compiler'))repairPrompts.push(request.prompt);
  if(request.outputSchema?.properties?.taskType){const data=request.chatMessages[1].content;return JSON.stringify(data.includes('"path":"main.js"')?{taskType:'edit',done:true,reason:'ready',actions:[]}:{taskType:'edit',done:false,reason:'read source',actions:[{type:'read',path:'main.js',startLine:1,limit:200}]});}
  if(request.outputSchema?.properties?.changes){const repair=request.prompt.startsWith('Fix the compiler');return JSON.stringify({summary:repair?'Repair missing symbol':'Introduce a test change',changes:[{path:'main.js',action:'replace',search:repair?'const answer = missing;':'const answer = 0;',replace:repair?'const answer = 0;':'const answer = missing;'}],verification:[{command:'node',args:['--test','check.test.cjs']}]});}
  return 'Verified actual test results.';
 };
 require('../src/main.cjs');await app.whenReady();for(let i=0;i<100&&!BrowserWindow.getAllWindows().length;i++)await new Promise(r=>setTimeout(r,20));const window=BrowserWindow.getAllWindows()[0];if(window.webContents.isLoading())await new Promise(r=>window.webContents.once('did-finish-load',r));
 const js=code=>window.webContents.executeJavaScript(code).catch(error=>{console.error('Failed expression:',code);throw error;});await waitFor(window,'!!window.studio && !!window.i18n');
 const errors=[];window.webContents.on('console-message',event=>{if(event.level==='error'||event.level===3)errors.push(event.message);});
 await js("(async()=>showProject(await window.studio.open()))()");await waitFor(window,'!!info && !document.getElementById("build-debug").disabled');
 await js("document.getElementById('build-debug').click()");assert.equal(await js("document.getElementById('cmake-configure-preset').options.length"),2);
 await js("document.getElementById('cmake-configure-preset').value='debug';document.getElementById('cmake-configure-preset').dispatchEvent(new Event('change'))");assert.equal(await js("document.getElementById('cmake-build-preset').value"),'build-debug');assert.equal(await js("document.getElementById('cmake-managed').checked"),true);await js("document.getElementById('build-dialog').close()");
 const command="node --test check.test.cjs";
 await js(`window.studio.buildSave({system:'custom',build:${JSON.stringify(command)},run:'',debug:'',environment:{STUDIO_TEST_FLAG:'enabled'},timeoutSeconds:120})`);
 const request={provider:'ollama',base:'http://127.0.0.1:11434',apiKey:'',model:'test',prompt:'Make a code change and test it. '+ 'Relevant context. '.repeat(150)+' LATEST_CONSTRAINT_KEEP_MENU',mode:'edit',selected:['main.js'],history:[],commandPolicy:'auto-checks'};
 const proposal=await js(`window.studio.run(${JSON.stringify(request)})`);assert.equal(proposal.changes.length,1);
 const applied=await js(`window.studio.apply({repair:true,taskId:${JSON.stringify(proposal.task.id)}})`);assert.equal(applied.status,'passed');assert.equal(applied.repairs,1);assert.ok(repairPrompts.some(prompt=>prompt.includes('LATEST_CONSTRAINT_KEEP_MENU')));assert.equal(repairReviews,1);assert.match(await fs.readFile(path.join(root,'main.js'),'utf8'),/answer = 0/);
 const tasks=await js('window.studio.taskList()');assert.equal(tasks.length,2);assert.ok((await js(`window.studio.taskRead('${tasks[0].taskId}',0)`)).text.length>0);
 assert.equal(await js("document.getElementById('engineering-toggle') === null"),true);
 Menu.getApplicationMenu().items.find(item=>item.label==='工具').submenu.items.find(item=>item.label==='工程工具').click(null,window);await waitFor(window,"document.querySelectorAll('#engineering-list .engineering-row').length===2");assert.equal(await js("document.getElementById('app-log-panel').hidden"),false);assert.equal(await js("document.getElementById('engineering-dialog')===null"),true);
 await js("document.querySelector('#engineering-list button').click()");await waitFor(window,"!document.getElementById('task-log-content').hidden");
 const checkpoints=await js('window.studio.checkpointList()');assert.equal(checkpoints.length,2);await js(`window.studio.checkpointRestore('${checkpoints.at(-1).id}')`);assert.match(await fs.readFile(path.join(root,'main.js'),'utf8'),/answer = 0/);
 await fs.writeFile(path.join(root,'main.js'),'const answer = missing;\nmodule.exports = {answer};\n');
 const failedBuild=await js("window.studio.buildRun('build')");assert.notEqual(failedBuild.exitCode,0);
 const repairedBuild=await js(`window.studio.buildRepair(${JSON.stringify(request)})`);assert.equal(repairedBuild.status,'passed');assert.equal(repairedBuild.repairs,1);assert.equal(repairReviews,2);
 await js("document.getElementById('engineering-view').value='worktrees';document.getElementById('engineering-view').dispatchEvent(new Event('change'))");await waitFor(window,"!document.getElementById('worktree-create-row').hidden");await js("document.getElementById('worktree-create').click()");await waitFor(window,"document.querySelectorAll('#engineering-list .engineering-row').length===1");const trees=await js('window.studio.worktreeList()');assert.equal(trees.length,1);assert.equal(await js("document.getElementById('engineering-feedback').textContent"),'');assert.equal(await fs.readFile(path.join(trees[0].path,'main.js'),'utf8'),await fs.readFile(path.join(root,'main.js'),'utf8'));
 await js("window.appLog('project','info','原工程专属日志'); window.appLog('model','info','公共连接日志')");
 await js(`(async()=>showProject(await window.studio.openPath(${JSON.stringify(trees[0].path)})))()`);
 await js("window.appLog('project','info','工作树专属日志');window.appLogs.openView('activity')");
 const scopedLogs=await js("[...document.querySelectorAll('.app-log-message')].map(item=>item.textContent)");assert.ok(!scopedLogs.includes('原工程专属日志'));assert.ok(scopedLogs.includes('工作树专属日志'));assert.ok(scopedLogs.includes('公共连接日志'));
 assert.equal((await js('window.studio.taskList()')).length,0);
 await js("window.appLogs.openView('tasks')");await waitFor(window,"document.getElementById('engineering-feedback').textContent==='暂无记录'");
 await js("window.appLogs.openView('activity')");

 await js("window.studio.setLocale('ja')");await waitFor(window,"document.documentElement.lang==='ja'");assert.ok(Menu.getApplicationMenu().items.find(item=>item.label==='ツール').submenu.items.some(item=>item.label==='開発ツール'));
 await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
 await fs.writeFile('/tmp/studio-engineering-japanese.png',(await window.webContents.capturePage()).toPNG());
 await waitFor(window,'!vcsLoading');await js('info=null');assert.deepEqual(errors,[]);console.log('PASS: desktop repair approval, real verification, CMake presets, full logs, persistent recovery, isolated Git worktrees and Japanese UI');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{clearTimeout(deadline);for(const window of BrowserWindow.getAllWindows())window.destroy();if(directory)await fs.rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200});app.exit(process.exitCode||0);});

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {runTask,listTasks,readTaskLog,diagnostic}=require('../src/core/task-runner.cjs');
test('large compilation output stays on disk without terminating the build and first errors survive the tail',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-task-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const bytes=3*1024*1024;
 const result=await runTask({file:process.execPath,args:['-e',`console.log('main.cpp:3:2: error: missing value');process.stdout.write('x'.repeat(${bytes}));console.log('build completed');`],cwd:root,logDirectory:root});
 assert.equal(result.exitCode,0);assert.equal(result.outputLimited,false);assert.equal(result.diagnostics[0].line,3);assert.ok(result.truncated);assert.match(result.output,/build completed/);
 assert.ok((await fs.stat(result.logPath)).size>bytes);assert.equal((await listTasks(root,root))[0].taskId,result.taskId);
 const log=await readTaskLog(root,result.taskId);assert.match(log.text,/missing value/);assert.ok(!log.done);assert.equal(log.nextOffset,65536);
 await assert.rejects(readTaskLog(root,'../secret'));
});
test('GCC and MSVC diagnostics resolve paths without allowing outside-project navigation',()=>{
 assert.deepEqual(diagnostic('src/main.cpp(8,2): error C2065: undeclared symbol','/tmp/project'),{path:'src/main.cpp',line:8,column:2,severity:'error',message:'undeclared symbol'});
 assert.equal(diagnostic('../outside.cpp:1: error: bad','/tmp/project'),null);
});
test('paged logs preserve UTF-8 characters across byte boundaries',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-log-utf8-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const id='00000000-0000-0000-0000-000000000000';const expected='中文日本語🌍'.repeat(20);await fs.writeFile(path.join(root,id+'.log'),expected);let offset=0,actual='';
 for(let n=0;n<200;n++){const page=await readTaskLog(root,id,offset,7);actual+=page.text;assert.ok(page.nextOffset>offset);offset=page.nextOffset;if(page.done)break;}assert.equal(actual,expected);
});
test('compiler errors retain priority when a build emits hundreds of warnings',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-diagnostics-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const result=await runTask({file:process.execPath,args:['-e',"for(let i=0;i<510;i++)console.log('main.c:1: warning: unused');console.error('main.c:2: error: failed');process.exitCode=1;"],cwd:root,logDirectory:root});
 assert.equal(result.exitCode,1);assert.ok(result.diagnostics.some(d=>d.severity==='error'&&d.line===2));assert.equal(result.diagnostics.length,500);
});

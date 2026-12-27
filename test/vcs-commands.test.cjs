/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {Project}=require('../src/core/project.cjs');
const {prepareOperation,planOperation,executeOperation}=require('../src/core/vcs-commands.cjs');
async function fixture(t){const base=await fs.mkdtemp(path.join(os.tmpdir(),'studio-vcs-menu-'));t.after(()=>fs.rm(base,{recursive:true,force:true}));const root=await fs.realpath(base);const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'});git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');return {root,git};}
test('commit selected files preserves separately staged changes outside the clicked folder',async t=>{
 const {root,git}=await fixture(t);await fs.mkdir(path.join(root,'src'));await fs.writeFile(path.join(root,'src','中文 name.js'),'old');await fs.writeFile(path.join(root,'outside.js'),'old');git('add','.');git('commit','-qm','initial');await fs.writeFile(path.join(root,'outside.js'),'outside');git('add','outside.js');await fs.writeFile(path.join(root,'src','中文 name.js'),'inside');const project=new Project(root);await project.scan();
 const prepared=await prepareOperation(project,'src','commit');const result=await executeOperation(project,prepared,{message:'message with `literal` and $HOME\nsecond line',paths:['src/中文 name.js']},{logDirectory:path.join(root,'logs')});assert.equal(result.exitCode,0,result.output);assert.equal(git('show','HEAD:outside.js'),'old');assert.equal(git('show','HEAD:src/中文 name.js'),'inside');assert.match(git('diff','--cached','--name-only'),/outside.js/);assert.match(git('log','-1','--format=%B'),/\$HOME/);
 await assert.rejects(executeOperation(project,prepared,{message:'bad',paths:['outside.js']}));
});
test('stage and initial commit support new files without sweeping unrelated files into the index',async t=>{
 const {root,git}=await fixture(t);await fs.writeFile(path.join(root,'new.js'),'new');await fs.writeFile(path.join(root,'other.js'),'other');const project=new Project(root);await project.scan();const add=await prepareOperation(project,'','add');assert.equal((await executeOperation(project,add,{paths:['new.js']},{logDirectory:path.join(root,'logs')})).exitCode,0);assert.equal(git('diff','--cached','--name-only').trim(),'new.js');await project.refreshVcs();const commit=await prepareOperation(project,'','commit');const result=await executeOperation(project,commit,{message:'first',paths:['new.js']},{logDirectory:path.join(root,'logs')});assert.equal(result.exitCode,0,result.output);assert.equal(git('ls-tree','--name-only','HEAD').trim(),'new.js');
});
test('fetch, fast-forward pull, and push operate against a real local bare remote',async t=>{
 const {root,git}=await fixture(t),remote=path.join(root,'remote.git');execFileSync('git',['init','--bare','-q',remote]);await fs.writeFile(path.join(root,'a.js'),'one');git('add','a.js');git('commit','-qm','one');git('branch','-M','main');git('remote','add','origin',remote);git('push','-qu','origin','main');const project=new Project(root);await project.scan();
 for(const action of ['fetch','pull','push']){const prepared=await prepareOperation(project,'a.js',action);assert.equal(prepared.repositoryWide,true);const result=await executeOperation(project,prepared,{remote:'origin',branch:'main'},{logDirectory:path.join(root,'logs')});assert.equal(result.exitCode,0,result.output);}
});
test('Git remote arguments reject injected options and SVN commands use peg-safe scoped targets',()=>{
 const git={kind:'git',action:'pull',relative:'a.js',root:'/tmp',entries:[]};assert.deepEqual(planOperation(git,{remote:'origin',branch:'main'}).args,['pull','--ff-only','origin','main']);for(const remote of ['--force','origin;echo bad','../outside','$(whoami)'])assert.throws(()=>planOperation(git,{remote}));
 const svn={kind:'svn',action:'commit',relative:'src',root:'/tmp',entries:[{path:'src/file@x.js',status:'M'}]};assert.deepEqual(planOperation(svn,{message:'changed',paths:['src/file@x.js']}).args,['--non-interactive','commit','-m','changed','--','src/file@x.js@']);assert.throws(()=>planOperation(svn,{message:'',paths:['src/file@x.js']}));
 for(const action of ['status','diff','log','update','cleanup'])assert.ok(planOperation({...svn,action,scopeIsDirectory:true}).args.includes('src@'));
});

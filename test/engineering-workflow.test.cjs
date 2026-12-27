/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {Project}=require('../src/core/project.cjs'),{prepare,ChangeManager}=require('../src/core/changes.cjs'),{CheckpointStore}=require('../src/core/checkpoints.cjs'),{WorktreeStore}=require('../src/core/worktrees.cjs'),{verifyAndRepair}=require('../src/core/repair-loop.cjs'),{runCommand}=require('../src/core/commands.cjs');
async function fixture(t){const base=await fs.mkdtemp(path.join(os.tmpdir(),'studio-engineering-'));t.after(()=>fs.rm(base,{recursive:true,force:true}));const root=path.join(base,'project');await fs.mkdir(root);return {base,root};}
test('real compiler failure is reviewed, repaired, recompiled and restored from a persistent checkpoint',async t=>{
 try{execFileSync('clang',['--version']);}catch{t.skip('clang unavailable');return;}
 const {base,root}=await fixture(t);await fs.writeFile(path.join(root,'main.c'),'int main(void) { return missing; }\n');const project=new Project(root);await project.scan();const store=new CheckpointStore(path.join(base,'checkpoints')),manager=new ChangeManager(project,store);let reviews=0;
 const result=await verifyAndRepair({commands:[{command:'clang',args:['-fsyntax-only','main.c']}],scan:()=>project.scan(),execute:spec=>runCommand(root,spec,{approve:async()=>true,logDirectory:path.join(base,'logs')}),propose:async({failures})=>{assert.equal(failures[0].diagnostics[0].path,'main.c');return prepare(project,{summary:'Fix missing symbol',changes:[{path:'main.c',action:'replace',search:'missing',replace:'0'}]},['main.c']);},approve:async()=>{reviews++;return true;},apply:async pending=>{manager.pending=pending;await manager.apply();}});
 assert.equal(result.status,'passed');assert.equal(reviews,1);assert.equal(result.rounds.length,2);
 const records=await new CheckpointStore(path.join(base,'checkpoints')).list(root);assert.equal(records.length,1);await store.restore(project,manager,records[0].id);assert.match(await fs.readFile(path.join(root,'main.c'),'utf8'),/missing/);
});
test('checkpoint restoration combines multiple repairs and refuses external edits atomically',async t=>{
 const {base,root}=await fixture(t),project=new Project(root),store=new CheckpointStore(path.join(base,'data')),manager=new ChangeManager(project,store);await fs.writeFile(path.join(root,'a.js'),'one');await project.scan();
 for(const [before,after]of [['one','two'],['two','three']]){manager.pending=await prepare(project,{summary:after,changes:[{path:'a.js',action:'replace',search:before,replace:after}]},['a.js']);await manager.apply();await project.scan();}
 const records=await store.list(root);await fs.writeFile(path.join(root,'a.js'),'external');await assert.rejects(store.restore(project,manager,records.at(-1).id),/外部修改/);assert.equal(await fs.readFile(path.join(root,'a.js'),'utf8'),'external');await fs.writeFile(path.join(root,'a.js'),'three');await store.restore(project,manager,records.at(-1).id);assert.equal(await fs.readFile(path.join(root,'a.js'),'utf8'),'one');
});
test('Git worktree isolates a committed snapshot and does not overwrite uncommitted source changes',async t=>{
 const {base,root}=await fixture(t);const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'});git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');await fs.writeFile(path.join(root,'main.js'),'committed');git('add','main.js');git('commit','-qm','initial');await fs.writeFile(path.join(root,'main.js'),'uncommitted');
 const store=new WorktreeStore(path.join(base,'worktrees')),record=await store.create(root,'HEAD');assert.equal(await fs.readFile(path.join(record.path,'main.js'),'utf8'),'committed');await fs.writeFile(path.join(record.path,'main.js'),'isolated');assert.equal(await fs.readFile(path.join(root,'main.js'),'utf8'),'uncommitted');assert.equal((await store.list())[0].id,record.id);await assert.rejects(store.create(root,'--help'));
});

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const { runTask } = require('./task-runner.cjs');
const actions = {
 git: [{id:'status',label:'查看状态'},{id:'diff',label:'查看未暂存差异'},{id:'staged-diff',label:'查看暂存差异'},{id:'log',label:'查看历史'},{id:'add',label:'添加到暂存区'},{id:'commit',label:'提交…'},{id:'fetch',label:'获取 Fetch…'},{id:'pull',label:'拉取 Pull…'},{id:'push',label:'推送 Push…'}],
 svn: [{id:'status',label:'查看状态'},{id:'diff',label:'查看差异'},{id:'log',label:'查看历史'},{id:'add',label:'添加到版本控制'},{id:'commit',label:'提交…'},{id:'update',label:'更新 Update…'},{id:'cleanup',label:'清理工作副本…'}]
};
const mutating = new Set(['add','commit','fetch','pull','push','update','cleanup']);
function vcsEnvironment() {
 const env = {...process.env,GIT_TERMINAL_PROMPT:'0',GIT_LITERAL_PATHSPECS:'1',GIT_PAGER:'cat',PAGER:'cat'};
 for(const key of Object.keys(env))if(/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|CONFIG.*)$/i.test(key))delete env[key];
 if(process.platform!=='win32')env.PATH=`${env.PATH||'/usr/bin:/bin'}:/opt/homebrew/bin:/usr/local/bin`;
 return env;
}
async function repositoryInfo(project) {
 const vcs=await project.refreshVcs();
 if(!actions[vcs.kind])throw new Error('当前项目不是 Git 或 SVN 工作副本');
 let repositoryRoot=project.root,branch='';
 if(vcs.kind==='git'){
  const {stdout}=await exec('git',['-C',project.root,'rev-parse','--show-toplevel'],{env:vcsEnvironment(),timeout:6000});repositoryRoot=await fs.realpath(stdout.trim());
  const info=await exec('git',['-C',project.root,'symbolic-ref','--quiet','--short','HEAD'],{env:vcsEnvironment(),timeout:6000}).catch(()=>null);branch=info?.stdout.trim()||'HEAD (detached)';
 }
 return {kind:vcs.kind,repositoryRoot,branch};
}
async function prepareOperation(project, relative, action) {
 await project.revealPath(relative);
 const repo=await repositoryInfo(project);
 if(!actions[repo.kind].some(item=>item.id===action))throw new Error('版本控制操作无效');
 const vcs=await project.refreshVcs();
 const entries=vcs.entries.filter(item=>!relative||item.path===relative||item.path.startsWith(relative+'/'));
 const absolute=path.resolve(project.root,relative||'.');const stat=await fs.lstat(absolute).catch(()=>null);
 return {...repo,scopeIsDirectory:stat?.isDirectory()||!relative,root:project.root,relative,action,mutating:mutating.has(action),entries,repositoryWide:['fetch','pull','push'].includes(action)};
}
function remoteArgument(value) {
 if(value===undefined||value==='')return '';
 if(typeof value!=='string'||value.length>200||!/^\w[\w./-]*$/.test(value)||value.includes('..')||value.endsWith('/'))throw new Error('远端或分支名称无效');return value;
}
function planOperation(prepared, input={}) {
 const {kind,action,relative}=prepared;
 if(!actions[kind]?.some(item=>item.id===action))throw new Error('版本控制操作无效');
 const scope=relative||'.';let args=[];
 if(kind==='git') {
  switch(action) {
   case 'status':args=['status','--short','--',scope];break;
   case 'diff':args=['diff','--no-ext-diff','--',scope];break;
   case 'staged-diff':args=['diff','--cached','--no-ext-diff','--',scope];break;
   case 'log':args=['log','-30','--oneline','--decorate','--',scope];break;
   case 'add':args=['add','--',...commitPaths(prepared,input.paths,true)];break;
   case 'commit':args=['commit','--only','-m',commitMessage(input.message),'--',...commitPaths(prepared,input.paths)];break;
   case 'fetch':case 'push':case 'pull':{
    const remote=remoteArgument(input.remote),branch=remoteArgument(input.branch);
    if(branch&&!remote)throw new Error('指定分支时请同时填写远端');
    args=[action,...(action==='pull'?['--ff-only']:[]),...(remote?[remote]:[]),...(branch?[branch]:[])];break;
   }
  }
 } else {
  const target=scope+'@';
  switch(action){
   case 'status':args=['status','--',target];break;
   case 'diff':args=['diff','--',target];break;
   case 'log':args=['log','--limit','30','--',target];break;
   case 'add':args=['add','--force','--',...commitPaths(prepared,input.paths,true).map(name=>name+'@')];break;
   case 'commit':args=['commit','-m',commitMessage(input.message),'--',...commitPaths(prepared,input.paths).map(name=>name+'@')];break;
   case 'update':args=['update','--',target];break;
   case 'cleanup':args=['cleanup','--',(prepared.scopeIsDirectory?scope:path.posix.dirname(scope))+'@'];break;
  }
  args.unshift('--non-interactive');
 }
 return {file:kind,args,cwd:prepared.root,command:[kind,...args.map(value=>JSON.stringify(value))].join(' ')};
}
function commitMessage(message){if(typeof message!=='string'||!message.trim()||message.length>8000||message.includes('\0'))throw new Error('请填写提交说明');return message;}
function commitPaths(prepared,paths,allowUntracked=false){
 if(!Array.isArray(paths)||!paths.length||paths.length>200||new Set(paths).size!==paths.length)throw new Error('请选择 1–200 个提交文件');
 const candidates=new Map(prepared.entries.map(entry=>[entry.path,entry]));
 for(const name of paths){const item=candidates.get(name);if(!item||item.directory||(allowUntracked?['C','!']:['?','C','!']).includes(item.status))throw new Error('只能提交已纳入版本控制且无冲突的文件');}
 return paths;
}
async function executeOperation(project, prepared, input, options={}) {
 if(project.root!==prepared.root)throw new Error('项目已切换，请重新选择文件');
 const fresh=await prepareOperation(project,prepared.relative,prepared.action);
 if(fresh.kind!==prepared.kind||fresh.repositoryRoot!==prepared.repositoryRoot)throw new Error('版本库已变化，请重新打开菜单');
 const spec=planOperation(fresh,input);
 if(fresh.action==='commit')for(const name of input.paths)await project.resolve(name,{create:true});
 return runTask({...spec,env:vcsEnvironment(),timeoutSeconds:600,...options});
}
module.exports={actions,mutating,prepareOperation,planOperation,executeOperation,vcsEnvironment};

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs=require('node:fs/promises'),path=require('node:path'),{execFile}=require('node:child_process'),{promisify}=require('node:util'),{randomUUID}=require('node:crypto');
const exec=promisify(execFile);
const gitEnv=()=>{const env={...process.env,GIT_TERMINAL_PROMPT:'0'};for(const key of Object.keys(env))if(/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|CONFIG.*)$/i.test(key))delete env[key];return env;};
class WorktreeStore{
 constructor(directory){this.directory=directory;this.file=path.join(directory,'worktrees.json');this.queue=Promise.resolve();}
 async list(){try{return JSON.parse(await fs.readFile(this.file,'utf8'));}catch(error){if(error.code==='ENOENT')return [];throw error;}}
 async create(root,ref='HEAD'){
  const operation=this.queue.catch(()=>{}).then(async()=>{
   if(typeof ref!=='string'||!ref||ref.length>200||ref.startsWith('-')||/[\0\r\n]/.test(ref))throw new Error('Git 引用无效');
   const {stdout:top}=await exec('git',['-C',root,'rev-parse','--show-toplevel'],{env:gitEnv()});const repository=await fs.realpath(top.trim());
   if(repository!==await fs.realpath(root))throw new Error('请打开 Git 仓库根目录后创建工作树');
   const {stdout:sha}=await exec('git',['-C',repository,'rev-parse','--verify',ref+'^{commit}'],{env:gitEnv()});
   const id=randomUUID();await fs.mkdir(this.directory,{recursive:true,mode:0o700});const folder=path.join(await fs.realpath(this.directory),id);
   await exec('git',['-C',repository,'worktree','add','--detach',folder,sha.trim()],{env:gitEnv(),timeout:120000,maxBuffer:4*1024*1024});
   const records=await this.list(),record={id,root:repository,path:folder,ref,commit:sha.trim(),createdAt:new Date().toISOString()};records.push(record);
   const temp=this.file+'.tmp';try{await fs.writeFile(temp,JSON.stringify(records),{mode:0o600});await fs.rename(temp,this.file);}catch(error){throw new Error(`工作树已创建，但记录失败：${folder} (${error.message})`);}return record;
  });this.queue=operation;return operation;
 }
}
module.exports={WorktreeStore};

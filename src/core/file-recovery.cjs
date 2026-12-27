/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs=require('node:fs/promises'),{constants}=require('node:fs');
const {createHash}=require('node:crypto');
const digest=content=>createHash('sha256').update(content).digest('hex');
async function snapshot(file){try{const s=await fs.lstat(file);if(s.isSymbolicLink()||!s.isFile())throw Error('可恢复操作仅支持普通文件');if(s.size>32*1024*1024)throw Error('文件超过 32 MB 备份限制');const bytes=await fs.readFile(file);return {hash:digest(bytes),data:bytes.toString('base64'),mode:s.mode&0o777};}catch(e){if(e.code==='ENOENT')return null;throw e;}}
class FileRecovery {
 constructor(store){this.store=store;this.busy=new Set();}
 async begin(action,args){
  const before=action==='mkdir'?null:await snapshot(args.path);
  if(action==='write'&&!args.overwrite&&before)throw Object.assign(Error('文件已存在，未覆盖'),{code:'EEXIST'});
  if(['move','trash'].includes(action)&&!before)throw Object.assign(Error('源文件不存在'),{code:'ENOENT'});
  if(action==='move'&&await snapshot(args.destination))throw Object.assign(Error('目标文件已存在'),{code:'EEXIST'});
  return this.store.create({kind:'file',root:args.root||null,state:'prepared',action,path:args.path,destination:args.destination||null,before,afterHash:action==='write'?digest(Buffer.from(args.content)):action==='move'?before?.hash:null});
 }
 async applied(record){await this.store.update(record,{state:'applied'});return record.id;}
 async restore(id,files,signal){
  if(this.busy.has(id))throw Error('此备份正在恢复');this.busy.add(id);
  try{
   const r=await this.store.get(id);if(r.kind!=='file'||!['applied','partial'].includes(r.state))throw Error('备份不可恢复');
   const file=await files.checked(r.path,'write',signal);let current=await snapshot(file);
   if(r.action==='write'){
    if(current?.hash!==r.afterHash)throw Error('文件已发生外部修改，已停止恢复');
    signal?.throwIfAborted();
    if(r.before){const {ChangeManager}=require('./changes.cjs');await new ChangeManager({resolve:async()=>file,read:async()=>fs.readFile(file,'utf8')}).write([{path:file,before:Buffer.from(current.data,'base64').toString('utf8'),after:Buffer.from(r.before.data,'base64').toString('utf8')}],false);}
    else await files.shell.trashItem(file);
   }else if(r.action==='trash'){
    if(current)throw Error('原路径已存在文件，已停止恢复');if(!r.before)throw Error('没有可恢复的文件内容');signal?.throwIfAborted();await fs.writeFile(file,Buffer.from(r.before.data,'base64'),{flag:'wx',mode:r.before.mode});
   }else if(r.action==='move'){
    const destination=await files.checked(r.destination,'write',signal),target=await snapshot(destination);
    if(current?.hash===r.before?.hash&&!target){await this.store.update(r,{state:'restored'});return r;}
    if(target?.hash!==r.afterHash||current&&current.hash!==r.before?.hash)throw Error('移动后的文件已发生外部修改，已停止恢复');
    signal?.throwIfAborted();if(!current)await fs.copyFile(destination,file,constants.COPYFILE_EXCL);
    if((await snapshot(file))?.hash!==r.before.hash||(await snapshot(destination))?.hash!==r.afterHash)throw Error('恢复校验失败，两处文件均已保留');
    await fs.unlink(destination);
   }else throw Error('此操作请手动恢复');
   const restored=await snapshot(file);if(r.before?restored?.hash!==r.before.hash:restored!==null)throw Error('恢复后校验失败');
   await this.store.update(r,{state:'restored'});return r;
  }finally{this.busy.delete(id);}
 }
}
module.exports={FileRecovery,snapshot,digest};

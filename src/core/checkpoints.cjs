/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs=require('node:fs/promises'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
class CheckpointStore{
 constructor(directory){this.directory=directory;}
 folder(root){return path.join(this.directory,createHash('sha256').update(root).digest('hex'));}
 async save(root,pending){
  const id=randomUUID(),folder=this.folder(root);await fs.mkdir(folder,{recursive:true,mode:0o700});
  const latest=(await this.list(root))[0];
  const createdAt=new Date(Math.max(Date.now(),latest?Date.parse(latest.createdAt)+1:0)).toISOString();
  const record={id,root,createdAt,summary:pending.summary||'',state:'active',changes:pending.changes.map(({path,before,after})=>({path,before,after}))};
  await fs.writeFile(path.join(folder,id+'.json'),JSON.stringify(record),{flag:'wx',mode:0o600});return id;
 }
 async list(root){
  const folder=this.folder(root),files=await fs.readdir(folder).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
  const items=await Promise.all(files.filter(name=>/^[\da-f-]{36}\.json$/.test(name)).map(name=>fs.readFile(path.join(folder,name),'utf8').then(JSON.parse)));
  return items.filter(record=>record.root===root).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 }
 async restore(project,manager,id){
  const records=(await this.list(project.root)).filter(record=>record.state==='active');
  const index=records.findIndex(record=>record.id===id);if(index<0)throw new Error('检查点不存在或已恢复');
  const sequence=records.slice(0,index+1),merged=new Map();
  for(const record of sequence)for(const change of record.changes){
   await project.resolve(change.path,{create:true});
   const existing=merged.get(change.path);
   if(existing&&existing.after!==change.after)throw new Error('检查点之间存在未记录的外部修改，无法恢复');
   merged.set(change.path,{path:change.path,before:existing?existing.before:change.after,after:change.before});
  }
  // One validated transaction restores all affected paths, never overwriting subsequent external edits.
  await manager.write([...merged.values()],false);
  for(const record of sequence){record.state='restored';const file=path.join(this.folder(project.root),record.id+'.json'),temp=file+'.tmp';await fs.writeFile(temp,JSON.stringify(record),{mode:0o600});await fs.rename(temp,file);}
  manager.pending=null;manager.undoState=null;
 }
 async markRestored(root,id){const records=await this.list(root),record=records.find(item=>item.id===id);if(!record)return;record.state='restored';await fs.writeFile(path.join(this.folder(root),id+'.json'),JSON.stringify(record),{mode:0o600});}
 async remove(root,id){await fs.unlink(path.join(this.folder(root),id+'.json'));}
}
module.exports={CheckpointStore};

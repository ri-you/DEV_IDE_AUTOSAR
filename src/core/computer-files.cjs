/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs=require('node:fs/promises'),path=require('node:path'),{constants,createReadStream}=require('node:fs'),{createHash}=require('node:crypto');
const hash=text=>createHash('sha256').update(text).digest('hex');
async function hashFile(file,signal){const h=createHash('sha256');for await(const chunk of createReadStream(file)){signal?.throwIfAborted();h.update(chunk);}return h.digest('hex');}
const inside=(root,target)=>{const relative=path.relative(root,target);return relative===''||relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);};
class ComputerFiles {
 constructor({locations,authorize=async()=>false,shell={},onPermissionError=async()=>{},recovery,root=null}){this.recovery=recovery;this.root=root;this.locations=locations;this.authorize=authorize;this.shell=shell;this.onPermissionError=onPermissionError;}
 async prepare(action,args={}){
  if(action==='locations')return {};
  if(!['list','stat','read','write','mkdir','move','trash','open'].includes(action))throw Error('不支持的文件操作');
  const locations=await this.locations(),base=locations[args.location||'desktop'];
  if(!base)throw Error('文件位置无效，请先调用 files.locations');
  const resolve=value=>{if(typeof value!=='string'||!value||value.includes('\0')||value.length>4096)throw Error('文件路径无效');const expanded=value==='~'?locations.home:value.startsWith('~/')||value.startsWith('~\\')?path.join(locations.home,value.slice(2)):value;return path.isAbsolute(expanded)?path.normalize(expanded):path.resolve(base,expanded);};
  const request={path:resolve(args.path||'.'),location:args.location||'desktop'};
  if(action==='write'){if(typeof args.content!=='string'||Buffer.byteLength(args.content)>1024*1024||args.content.includes('\0'))throw Error('文件内容必须是 1 MB 以内的 UTF-8 文本');request.content=args.content;request.overwrite=args.overwrite===true;if(request.overwrite&&!/^[a-f0-9]{64}$/.test(args.expectedHash||''))throw Error('覆盖前请先读取文件并提供 expectedHash');request.expectedHash=args.expectedHash;}
  if(action==='move')request.destination=resolve(args.destination);
  if(action==='list'){request.offset=Number.isInteger(args.offset)&&args.offset>=0?args.offset:0;}
  return request;
 }
 async checked(absolute,mode,signal,scope){
  signal?.throwIfAborted();const locations=await this.locations();const roots=Object.entries(locations).filter(([key,root])=>root&&inside(root,absolute)&&(key!=='home'||scope==='home'||root===absolute)).map(([,root])=>root).sort((a,b)=>b.length-a.length);
  let grantRoot=roots[0]||path.dirname(absolute);
  // Canonicalize the scope but reject links beneath it, including the final target.
  while(true){try{grantRoot=await fs.realpath(grantRoot);break;}catch(e){if(e.code!=='ENOENT')throw e;const parent=path.dirname(grantRoot);if(parent===grantRoot)throw e;grantRoot=parent;}}
  if(roots[0]&&grantRoot!==await fs.realpath(roots[0]).catch(()=>null))throw Error('目标授权目录尚不存在，请先在系统中创建或选择现有目录');
  const originalRoot=roots[0];if(originalRoot){const real=await fs.realpath(originalRoot).catch(()=>originalRoot);if(real!==originalRoot)absolute=path.join(real,path.relative(originalRoot,absolute));}
  if(!inside(grantRoot,absolute))throw Error('文件路径超出授权目录');
  if(!await this.authorize(grantRoot,mode,signal))throw Object.assign(Error('用户未授权访问此文件夹'),{code:'PERMISSION_DENIED'});signal?.throwIfAborted();
  let current=grantRoot;for(const part of path.relative(grantRoot,absolute).split(path.sep).filter(Boolean)){current=path.join(current,part);try{if((await fs.lstat(current)).isSymbolicLink())throw Error('不允许通过符号链接操作文件');}catch(e){if(e.code!=='ENOENT')throw e;}}
  return absolute;
 }
 async run(action,args={},signal){
  const a=await this.prepare(action,args);if(action==='locations')return JSON.stringify(await this.locations());
  const mode=['write','mkdir','move','trash'].includes(action)?'write':'read';
  try{
   a.path=await this.checked(a.path,mode,signal,a.location);
   if(action==='list'){const entries=await fs.readdir(a.path,{withFileTypes:true});entries.sort((a,b)=>a.name.localeCompare(b.name));return JSON.stringify({path:a.path,offset:a.offset,total:entries.length,entries:entries.slice(a.offset,a.offset+100).map(e=>({name:e.name,directory:e.isDirectory(),symlink:e.isSymbolicLink()}))});}
   if(action==='stat'){const s=await fs.lstat(a.path);return JSON.stringify({path:a.path,directory:s.isDirectory(),bytes:s.size,modified:s.mtime.toISOString()});}
   if(action==='read'){if((await fs.stat(a.path)).size>1024*1024)throw Error('文件超过 1 MB 读取限制');const content=await fs.readFile(a.path,'utf8');if(content.includes('\0')||content.includes('\uFFFD'))throw Error('仅支持 UTF-8 文本文件');const result={path:a.path,hash:hash(content),bytes:Buffer.byteLength(content),truncated:content.length>8000,content:content.slice(0,8000)};while(JSON.stringify(result).length>17000&&result.content.length){result.content=result.content.slice(0,Math.floor(result.content.length*.8));result.truncated=true;}return JSON.stringify(result);}
   if(action==='write'){
    signal?.throwIfAborted();
    const backup=this.recovery?await this.recovery.begin(action,{...a,root:this.root}):null;
    if(a.overwrite){const before=await fs.readFile(a.path,'utf8');if(hash(before)!==a.expectedHash)throw Error('文件已在外部修改，已停止覆盖');const {ChangeManager}=require('./changes.cjs');await new ChangeManager({resolve:async()=>a.path,read:async()=>fs.readFile(a.path,'utf8')}).write([{path:a.path,before,after:a.content}],false);}
    else await fs.writeFile(a.path,a.content,{encoding:'utf8',flag:'wx'});
    const actual=await fs.readFile(a.path,'utf8');if(actual!==a.content)throw Error('文件写入后校验失败');return JSON.stringify({path:a.path,created:!a.overwrite,verified:true,bytes:Buffer.byteLength(actual),hash:hash(actual),recoveryId:backup?await this.recovery.applied(backup):undefined});
   }
   if(action==='mkdir'){signal?.throwIfAborted();await fs.mkdir(a.path,{recursive:true});if(!(await fs.stat(a.path)).isDirectory())throw Error('文件夹创建校验失败');return JSON.stringify({path:a.path,verified:true});}
   if(action==='move'){
    a.destination=await this.checked(a.destination,'write',signal,a.location);if(!(await fs.stat(a.path)).isFile())throw Error('当前移动工具仅支持普通文件');
    const before=await hashFile(a.path,signal),backup=this.recovery?await this.recovery.begin(action,{...a,root:this.root}):null;let copied=false;
    try{signal?.throwIfAborted();await fs.copyFile(a.path,a.destination,constants.COPYFILE_EXCL);copied=true;
     const [dest,source]=await Promise.all([hashFile(a.destination,signal),hashFile(a.path,signal)]);if(dest!==before||source!==before)throw Error('移动校验失败，源文件已保留');signal?.throwIfAborted();await fs.unlink(a.path);
     return JSON.stringify({from:a.path,path:a.destination,verified:true,recoveryId:backup?await this.recovery.applied(backup):undefined});
    }catch(error){
     if(copied){const [source,dest]=await Promise.all([hashFile(a.path).catch(()=>null),hashFile(a.destination).catch(()=>null)]);
      if(source===before&&dest===before){await fs.unlink(a.destination);if(backup)await this.recovery.store.update(backup,{state:'rolled-back'});}
      else {if(backup)await this.recovery.store.update(backup,{state:'partial'});error.message+=' · 移动部分完成，请在文件恢复记录中检查两处路径';}}
     throw error;
    }
   }
   if(action==='trash'){const backup=this.recovery?await this.recovery.begin(action,{...a,root:this.root}):null;signal?.throwIfAborted();await this.shell.trashItem(a.path);try{await fs.lstat(a.path);throw Error('文件仍然存在，无法确认已移入回收站');}catch(e){if(e.code!=='ENOENT')throw e;}return JSON.stringify({path:a.path,trashed:true,verified:true,recoveryId:backup?await this.recovery.applied(backup):undefined});}
   if(action==='open'){await fs.stat(a.path);signal?.throwIfAborted();const error=await this.shell.openPath(a.path);if(error)throw Error(error);return JSON.stringify({path:a.path,opened:true});}
  }catch(e){if(['EACCES','EPERM','EROFS'].includes(e.code))await this.onPermissionError(a.path,e);throw e;}
 }
}
module.exports={ComputerFiles,inside,hash};

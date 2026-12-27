/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const {spawn}=require('node:child_process');
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {StringDecoder}=require('node:string_decoder');
const os=require('node:os');
const DEFAULT_LOG_DIRECTORY=path.join(os.tmpdir(),'local-code-task-logs');
const stripAnsi=text=>text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
function diagnostic(line,cwd){
  let match=line.match(/^(.+?):(\d+)(?::(\d+))?:\s*(fatal error|error|warning|note)(?:\s+[A-Za-z]\d+)?:\s*(.*)$/i);
  if(!match){const m=line.match(/^(.+?)\((\d+)(?:,(\d+))?\)\s*:\s*(fatal error|error|warning|note)(?:\s+\w+)?:\s*(.*)$/i);if(m)match=m;}
  if(!match)return null;
  const absolute=path.resolve(cwd,match[1].trim()),relative=path.relative(cwd,absolute);
  if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))return null;
  return {path:relative.split(path.sep).join('/'),line:Number(match[2]),column:Number(match[3]||1),severity:match[4].toLowerCase().includes('error')?'error':match[4].toLowerCase(),message:match[5].slice(0,4000)};
}
function stopProcess(child){
 if(!child?.pid)return;
 if(process.platform==='win32'){
  const killer=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});killer.on('error',()=>child.kill());
 }else {try{process.kill(-child.pid,'SIGTERM');}catch{child.kill();}const timer=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}},1500);timer.unref();child.once('close',()=>clearTimeout(timer));}
}
async function runTask({file,args=[],cwd,env=process.env,windowsVerbatimArguments=false,preserveOutputAnsi=false,timeoutSeconds=1800,signal,logDirectory=DEFAULT_LOG_DIRECTORY,onOutput=()=>{},onChild=()=>{},command=''}){
 signal?.throwIfAborted();
 const taskId=randomUUID(),startedAt=new Date().toISOString();
 await fsp.mkdir(logDirectory,{recursive:true,mode:0o700});
 const logPath=path.join(logDirectory,taskId+'.log'),metaPath=path.join(logDirectory,taskId+'.json');
 const log=fs.createWriteStream(logPath,{flags:'wx',mode:0o600});
 await new Promise((resolve,reject)=>{log.once('open',resolve);log.once('error',reject);});
 return new Promise(resolve=>{
  let output='',received=0,preview=0,timedOut=false,cancelled=false,logError=null,childError=null,closed=false;
  const diagnostics=[],partial={stdout:'',stderr:''},decoders={stdout:new StringDecoder('utf8'),stderr:new StringDecoder('utf8')};
  const addDiagnostic=item=>{if(!item)return;if(diagnostics.length<500)diagnostics.push(item);else if(item.severity==='error'){const index=diagnostics.findIndex(d=>d.severity!=='error');if(index>=0)diagnostics[index]=item;}};
  const child=spawn(file,args,{cwd,env,windowsHide:true,windowsVerbatimArguments,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});onChild(child);
  const cancel=()=>{cancelled=true;stopProcess(child);};
  const timer=setTimeout(()=>{timedOut=true;stopProcess(child);},Math.min(86400,Math.max(1,Number(timeoutSeconds)||1800))*1000);
  signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
  const consume=(stream,data)=>{
   const displayData=data;
   data=stripAnsi(data);received+=Buffer.byteLength(data);output=(output+data).slice(-64000);
   if(!logError && !log.write(data)){child.stdout.pause();child.stderr.pause();}
   partial[stream]+=data;
   const lines=partial[stream].split(/\r?\n/);partial[stream]=lines.pop().slice(-16000);
   for(const line of lines){const item=diagnostic(line,cwd);addDiagnostic(item);}
   if(preview<2*1024*1024){preview+=Buffer.byteLength(displayData);onOutput(stream,preserveOutputAnsi?displayData:data);if(preview>=2*1024*1024)onOutput('stderr','\n[Live preview limit reached; complete output is saved in the task log.]\n');}
  };
  log.on('drain',()=>{child.stdout.resume();child.stderr.resume();});
  log.on('error',error=>{logError=error.message;child.stdout.resume();child.stderr.resume();stopProcess(child);});
  for(const stream of ['stdout','stderr'])child[stream].on('data',chunk=>consume(stream,decoders[stream].write(chunk)));
  child.once('error',error=>{childError=error.message;consume('stderr',`\n无法启动命令：${error.message}。请检查该程序是否已安装并位于 PATH 中。\n`);});
  child.once('close',async(exitCode,exitSignal)=>{
   if(closed)return;closed=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);
   for(const stream of ['stdout','stderr']){const tail=decoders[stream].end();if(tail)consume(stream,tail);const item=diagnostic(partial[stream],cwd);addDiagnostic(item);}
   await new Promise(done=>{if(log.destroyed)return done();log.once('error',done);log.end(done);});
   const result={taskId,command,cwd,startedAt,finishedAt:new Date().toISOString(),exitCode:childError ? null : exitCode,signal:exitSignal,timedOut,cancelled,truncated:received>64000,outputLimited:Boolean(logError),logError,childError,output,bytes:received,logPath,diagnostics};
   try{await fsp.writeFile(metaPath,JSON.stringify(result),{mode:0o600});}catch(error){result.logError=error.message;result.outputLimited=true;}
   resolve(result);
  });
 });
}
async function listTasks(directory=DEFAULT_LOG_DIRECTORY,root){
 await fsp.mkdir(directory,{recursive:true});
 const files=(await fsp.readdir(directory)).filter(name=>/^[\da-f-]{36}\.json$/.test(name));
 const entries=await Promise.all(files.map(name=>fsp.readFile(path.join(directory,name),'utf8').then(JSON.parse).catch(()=>null)));
 return entries.filter(entry=>entry&&(!root||entry.cwd===root||entry.cwd.startsWith(root+path.sep))).sort((a,b)=>b.startedAt.localeCompare(a.startedAt)).slice(0,100).map(({output,...entry})=>entry);
}
async function readTaskLog(directory,id,offset=0,limit=65536){
 if(!/^[\da-f-]{36}$/.test(id)||!Number.isSafeInteger(offset)||offset<0)throw new Error('Invalid task log request');
 const handle=await fsp.open(path.join(directory,id+'.log'),'r');
 try{const buffer=Buffer.alloc(Math.min(1024*1024,Math.max(4,Number(limit)||65536)));const {bytesRead}=await handle.read(buffer,0,buffer.length,offset);const size=(await handle.stat()).size;const decoder=new StringDecoder('utf8');let text=decoder.write(buffer.subarray(0,bytesRead));let consumed=bytesRead;if(offset+bytesRead<size&&decoder.lastNeed)consumed-=decoder.lastTotal-decoder.lastNeed;else text+=decoder.end();return {text,nextOffset:offset+consumed,totalBytes:size,done:offset+consumed>=size};}finally{await handle.close();}
}
module.exports={runTask,stopProcess,diagnostic,listTasks,readTaskLog};

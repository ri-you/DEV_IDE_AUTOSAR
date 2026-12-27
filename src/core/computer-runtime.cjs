/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const {ComputerFiles}=require('./computer-files.cjs');
const {validateCommand,runCommand}=require('./commands.cjs');
const path=require('node:path'),fs=require('node:fs/promises');
function computerRuntime(context,{app,shell,permissions,desktop,browser,describeImages,attachmentCapability,desktopCapturer,screen,logDirectory,onEvent,request,signal,recovery}){
 const locations=async()=>({desktop:app.getPath('desktop'),documents:app.getPath('documents'),downloads:app.getPath('downloads'),home:app.getPath('home'),...(context.project?{project:context.project.root}:{})});
 const files=new ComputerFiles({locations,shell,recovery,root:context.project?.root||null,authorize:(root,mode,s)=>permissions.authorize(root,mode,s),onPermissionError:target=>permissions.failure(target)});
 const desktopTool={prepare:async(action,args)=>action==='screenshot'?{}:desktop.prepare(action,args),async run(action,args,s){
  if(action==='screenshot'){
   const capability=await attachmentCapability(request,s);if(!capability.supported)throw Error(capability.reason);await permissions.ensure('screen',s);
   const primary=screen.getPrimaryDisplay();const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:primary.size.width,height:primary.size.height}});s?.throwIfAborted();const matched=sources.find(item=>String(item.display_id)===String(primary.id));const source=matched||sources[0];if(!source||source.thumbnail.isEmpty())throw Error('没有获得可用的屏幕画面，请检查屏幕录制权限');
   const image=source.thumbnail.toPNG().toString('base64');const description=await describeImages({...request,signal:s,images:[{mime:'image/png',data:image}],prompt:request.prompt+'\nDescribe actionable screen targets with their approximate center coordinates in image pixels, and distinguish them from facts. Do not guess hidden controls.'});
   return JSON.stringify({displayId:source.display_id||null,displayName:source.name,bounds:matched?primary.bounds:null,imageSize:source.thumbnail.getSize(),inputScaleFactor:process.platform==='win32'?primary.scaleFactor:1,description,note:'Screenshot coordinates are image pixels. Convert to logical desktop coordinates using bounds and imageSize, then multiply by inputScaleFactor for Windows physical-pixel input before clicking. Verify the target belongs to the chosen application. If bounds is null, display mapping is unknown: do not click using screenshot coordinates; use accessible controls.'});
  }
  if(action!=='list')await permissions.ensure('desktop',s);
  try{return await desktop.run(action,args,s);}catch(e){if(/EACCES|EPERM|access.*denied|权限|not permitted|AT-SPI|xdotool|Wayland|pyatspi/i.test(e.message)){permissions.desktopConsent=false;await permissions.failure(e.message,'desktop');}throw e;}
 }};
 const system={async prepare(action,args){if(action!=='run')throw Error('不支持的系统操作');const spec=validateCommand({...args,cwd:'.'});if(typeof args.cwd!=='string'||!path.isAbsolute(args.cwd))throw Error('命令必须指定真实的绝对工作目录');return {...spec,cwd:await fs.realpath(args.cwd)};},async run(action,args,s){const spec=await this.prepare(action,args);if(!await permissions.authorize(spec.cwd,'write',s))throw Object.assign(Error('用户未授权执行目录'),{code:'PERMISSION_DENIED'});s?.throwIfAborted();const result=await runCommand(spec.cwd,{...spec,cwd:'.'},{policy:'ask',approve:async()=>true,signal:s,logDirectory,onEvent});return JSON.stringify({...result,logPath:undefined,output:String(result.output||'').slice(-14000)});}};
 return {browser,desktop:desktopTool,files,system};
}
module.exports={computerRuntime};

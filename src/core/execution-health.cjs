/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs=require('node:fs/promises'),path=require('node:path'),{execFile}=require('node:child_process');
function probe(file,args){return new Promise(resolve=>execFile(file,args,{timeout:6000,maxBuffer:16000,windowsHide:true},(error,stdout,stderr)=>resolve({ok:!error,detail:String(stdout||stderr||error?.message||'').trim().slice(0,800)})));}
async function executionHealth({permissions,desktop,request,models,attachmentCapability,platform=process.platform,env=process.env}){
 const rows=[{name:'系统权限',state:'info',detail:JSON.stringify(permissions.status(),null,2),help:'执行与系统权限'}];
 const tools=['git','svn','cmake','node',...(platform==='win32'?[]:['cc','python3'])];const results=await Promise.all(tools.map(name=>probe(name,['--version'])));
 tools.forEach((name,i)=>rows.push({name,state:results[i].ok?'ready':'missing',detail:results[i].detail,help:'请安装对应工具并将其加入 PATH，然后重新检查。'}));
 if(platform==='darwin'){try{desktop.macOSModule();rows.push({name:'桌面控制组件',state:'ready',detail:'macOS native module loaded'});}catch(e){rows.push({name:'桌面控制组件',state:'missing',detail:e.message,help:'重新安装应用或重新编译桌面控制组件。'});}}
 else if(platform==='linux'){
  for(const [name,file,args]of [['AT-SPI','python3',['-c','import pyatspi; print("AT-SPI ready")']],['xdotool','xdotool',['--version']]]){const result=await probe(file,args);rows.push({name,state:result.ok?'ready':'missing',detail:result.detail,help:name==='AT-SPI'?'请安装 python3-pyatspi 并启用桌面辅助功能。':'请安装 xdotool；Wayland 会话请使用可访问控件。'});}
  rows.push({name:'桌面会话',state:env.XDG_SESSION_TYPE==='wayland'||env.WAYLAND_DISPLAY?'limited':env.DISPLAY?'ready':'missing',detail:env.XDG_SESSION_TYPE||env.WAYLAND_DISPLAY||env.DISPLAY||'No graphical session',help:'Wayland 请使用可访问控件；通用鼠标输入当前仅支持 X11。'});
 }else if(platform==='win32'){const result=await probe('powershell.exe',['-NoProfile','-NonInteractive','-Command','Add-Type -AssemblyName UIAutomationClient; [System.Windows.Automation.AutomationElement].FullName']);rows.push({name:'桌面控制组件',state:result.ok?'ready':'missing',detail:result.detail,help:'请确认 PowerShell 和 UI Automation 可用，目标程序与本应用使用相同权限级别。'});}
 const candidates=platform==='darwin'?['/Applications/Google Chrome.app','/Applications/Microsoft Edge.app']:platform==='win32'?[path.join(env.PROGRAMFILES||'C:\\Program Files','Google/Chrome/Application/chrome.exe'),path.join(env['PROGRAMFILES(X86)']||'C:\\Program Files (x86)','Microsoft/Edge/Application/msedge.exe')]:['/usr/bin/google-chrome','/usr/bin/microsoft-edge','/opt/google/chrome/chrome'];
 const found=await Promise.all(candidates.map(p=>fs.access(p).then(()=>p).catch(()=>null)));rows.push({name:'浏览器',state:found.some(Boolean)?'ready':'unconfirmed',detail:found.filter(Boolean).join('\n'),help:'请安装 Chrome 或 Edge；自定义安装位置需要实际启动验证。'});
 if(request?.model){try{const signal=AbortSignal.timeout(15000);const [list,vision]=await Promise.all([models(request),attachmentCapability(request,signal)]);const present=list.some(m=>(typeof m==='string'?m:m.id||m.name)===request.model);rows.push({name:'当前模型',state:present?'ready':'unconfirmed',detail:request.model,help:'模型连接成功仅代表服务可用，请继续运行真实模型验收。'},{name:'视觉能力',state:vision.supported?'ready':'limited',detail:vision.reason||request.model});}catch(e){rows.push({name:'当前模型',state:'missing',detail:e.message,help:'请检查连接地址、凭据和模型名称。'});}}
 else rows.push({name:'当前模型',state:'missing',detail:'',help:'请先连接并选择模型。'});
 return rows;
}
module.exports={executionHealth,probe};

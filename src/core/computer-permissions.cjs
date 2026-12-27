/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const path=require('node:path');
const {inside}=require('./computer-files.cjs');
class ComputerPermissions {
 constructor({app,window,dialog,shell,systemPreferences,platform=process.platform,env=process.env,t=x=>x,onEvent=async()=>{}}){Object.assign(this,{app,window,dialog,shell,systemPreferences,platform,env,t});this.onEvent=onEvent;this.grants=[];this.desktopConsent=false;this.screenConsent=false;}
 status(){return {platform:this.platform,accessibility:this.platform==='darwin'?this.systemPreferences.isTrustedAccessibilityClient(false):'system-dependent',screen:this.platform==='darwin'?this.systemPreferences.getMediaAccessStatus('screen'):'system-dependent',session:this.env.XDG_SESSION_TYPE||'',folders:this.grants.map(g=>({...g}))};}
 async authorize(root,mode,signal){
  signal?.throwIfAborted();if(this.grants.some(g=>inside(g.root,root)&&(g.mode==='write'||mode==='read')))return true;
  const answer=await this.dialog.showMessageBox(this.window,{type:'question',title:this.t('授权文件夹访问'),message:this.t(mode==='write'?'允许助手在此文件夹读写文件？':'允许助手读取此文件夹？'),detail:root+'\n\n'+this.t('授权仅在本次应用会话有效，可在“执行与系统权限”中撤销。读取的内容可能发送给当前模型；命令执行以当前用户权限运行，不受此目录授权范围限制。'),buttons:[this.t('取消'),this.t('允许访问')],defaultId:0,cancelId:0,noLink:true});
  signal?.throwIfAborted();await this.onEvent({type:'computer-folder-permission',root,mode,allowed:answer.response===1});if(answer.response!==1)return false;this.grants.push({root:path.resolve(root),mode});return true;
 }
 async ensure(kind,signal){
  signal?.throwIfAborted();if(kind==='desktop'&&this.platform==='darwin'&&this.systemPreferences.isTrustedAccessibilityClient(false)){this.desktopConsent=true;return;}
  if(kind==='desktop'&&this.desktopConsent)return;if(kind==='screen'&&this.screenConsent&&(this.platform!=='darwin'||this.systemPreferences.getMediaAccessStatus('screen')==='granted'))return;
  let tips=this.platform==='darwin'?kind==='screen'?'macOS 需要“屏幕与系统音频录制”权限。授权后可能需要重新启动应用；请在系统设置完成授权后重试。':'macOS 需要“辅助功能”权限。请在系统设置中允许 Local Code Studio，然后重新检查。':this.platform==='win32'?'Windows 桌面控制使用 UI Automation。受控文件夹或更高权限的软件可能拒绝访问；请按系统提示允许应用。不会自动提权或关闭系统保护。':'Linux 控件操作需要桌面会话和 AT-SPI（python3-pyatspi）。X11 鼠标和快捷键还需要 xdotool。Wayland 的通用鼠标注入需要桌面门户，本版本仅提供可访问控件操作；文件和命令工具可正常使用。';
  if(kind==='screen'&&this.platform==='linux')tips='Linux 屏幕共享可能弹出桌面门户对话框。请选择要共享的屏幕并明确允许；若桌面共享服务或图形会话不可用，读取将停止并返回错误。';
  if(kind==='screen'&&this.platform==='win32')tips='允许助手读取屏幕用于当前任务。Windows 隐私或企业安全策略可能阻止捕获；若被阻止，不会绕过系统保护。';
  const title=kind==='screen'?'允许读取屏幕':'允许桌面控制';
  const answer=await this.dialog.showMessageBox(this.window,{type:'question',title:this.t('系统权限'),message:this.t(title),detail:this.t(tips)+(kind==='screen'?'\n'+this.t('屏幕内容会提供给当前视觉模型分析，请先隐藏无关的隐私内容。'):''),buttons:[this.t('取消'),this.t(this.platform==='darwin'?'打开系统设置':'同意并继续')],defaultId:0,cancelId:0,noLink:true});
  signal?.throwIfAborted();if(answer.response!==1)throw Object.assign(Error('用户未同意所需的系统权限'),{code:'PERMISSION_DENIED'});
  if(this.platform==='darwin'){
   if(kind==='desktop')this.systemPreferences.isTrustedAccessibilityClient(true);
   await this.shell.openExternal('x-apple.systempreferences:com.apple.preference.security?'+(kind==='screen'?'Privacy_ScreenCapture':'Privacy_Accessibility'));
   const allowed=kind==='screen'?this.systemPreferences.getMediaAccessStatus('screen')==='granted':this.systemPreferences.isTrustedAccessibilityClient(false);
   if(!allowed)throw Object.assign(Error('请完成系统授权后重试，当前尚未获得权限'),{code:'PERMISSION_DENIED'});
  }
  if(kind==='screen')this.screenConsent=true;else this.desktopConsent=true;
 }
 async failure(target,kind='files'){
  let detail=this.platform==='darwin'?'请检查 macOS“隐私与安全性 → 文件与文件夹”。如该位置确实需要，可在“完全磁盘访问权限”中授权本应用。':this.platform==='win32'?'请检查 Windows 安全中心的“受控文件夹访问”，允许本应用访问目标位置，或选择当前用户可写的文件夹。':'请检查目录所有者、读写权限以及 Flatpak/Snap 沙箱目录授权。可通过系统文件夹选择器重新选择允许访问的位置。';
  if(kind==='desktop')detail=this.platform==='darwin'?'请在 macOS 系统设置 → 隐私与安全性 → 辅助功能中允许本应用，然后重新检查。':this.platform==='win32'?'请确认目标程序与本应用使用相同的权限级别，系统安全桌面和更高权限窗口可能阻止自动操作。':'请安装 python3-pyatspi，启用桌面辅助功能；X11 通用输入需要 xdotool。Wayland 请使用可访问控件，当前不提供通用鼠标注入。';
  const result=await this.dialog.showMessageBox(this.window,{type:'warning',title:this.t(kind==='desktop'?'桌面操作被系统拒绝':'文件访问被系统拒绝'),message:target,detail:this.t(detail),buttons:kind==='desktop'&&this.platform!=='darwin'?[this.t('关闭')]:[this.t('关闭'),this.t(this.platform==='linux'?'选择授权文件夹':'打开系统设置')],defaultId:0,cancelId:0,noLink:true});
  if(result.response===1){if(this.platform==='darwin')await this.shell.openExternal('x-apple.systempreferences:com.apple.preference.security?'+(kind==='desktop'?'Privacy_Accessibility':'Privacy_FilesAndFolders'));else if(this.platform==='win32')await this.shell.openExternal('windowsdefender://ransomwareprotection');else await this.chooseFolder();}
 }
 async chooseFolder(){const answer=await this.dialog.showOpenDialog(this.window,{title:this.t('选择授权文件夹'),properties:['openDirectory']});if(!answer.canceled&&answer.filePaths[0])return this.authorize(answer.filePaths[0],'write');return false;}
 async manage(){const state=this.status();const result=await this.dialog.showMessageBox(this.window,{type:'info',title:this.t('执行与系统权限'),message:this.t('聊天与编程助手均可调用实际执行工具'),detail:this.t('操作确认与系统权限是两回事：即使选择完全授权，操作系统要求的授权仍需你本人同意。')+'\n\n'+this.t('系统：{platform}\n桌面控制：{desktop}\n屏幕读取：{screen}\n桌面会话：{session}\n已授权目录：{folders}',{platform:({darwin:'macOS',win32:'Windows',linux:'Linux'})[this.platform]||this.platform,desktop:this.t(this.platform==='darwin'?(state.accessibility?'已授权':'未授权'):(this.desktopConsent?'本次会话已同意':'操作时请求')),screen:this.t(this.platform==='darwin'?(state.screen==='granted'?'已授权':'未授权'):(this.screenConsent?'本次会话已同意':'操作时请求')),session:state.session||this.t('系统默认'),folders:state.folders.length?state.folders.map(g=>g.root+' ('+this.t(g.mode==='write'?'读写':'只读')+')').join('\n'):this.t('无')}),buttons:[this.t('关闭'),this.t('桌面控制权限'),this.t('屏幕读取权限'),this.t('选择授权文件夹'),this.t('撤销目录授权')],defaultId:0,cancelId:0,noLink:true});if(result.response===1)await this.ensure('desktop');if(result.response===2)await this.ensure('screen');if(result.response===3)await this.chooseFolder();if(result.response===4){this.grants=[];this.desktopConsent=false;this.screenConsent=false;}return this.status();}
}
module.exports={ComputerPermissions};

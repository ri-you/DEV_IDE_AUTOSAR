/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
 const $=id=>document.getElementById(id),api=window.studio,dialog=$('vcs-dialog');let prepared=null,executing=false;
 const labels={status:'查看状态',diff:'查看差异','staged-diff':'查看暂存差异',log:'查看历史',add:'添加到版本控制',commit:'提交…',fetch:'获取 Fetch…',pull:'拉取 Pull…',push:'推送 Push…',update:'更新 Update…',cleanup:'清理工作副本…'};
 function title(){if(prepared)window.i18n.text($('vcs-title'),'{kind} · {action}',{kind:prepared.kind==='git'?'Git':'SVN',action:window.i18n.t(labels[prepared.action])});}
 window.addEventListener('language-changed',title);
 function feedback(key,values={}){window.i18n.text($('vcs-feedback'),key,values);}
 function lock(value){executing=value;$('vcs-execute').disabled=value;$('vcs-close').disabled=value;$('vcs-cancel').disabled=value;$('vcs-stop').hidden=!value;dialog.querySelectorAll('input,textarea').forEach(element=>{element.disabled=value || (element.id==='vcs-message'&&prepared?.action!=='commit') || (element.type==='checkbox'&&element.dataset.unavailable==='true');});}
 window.openVcsOperation=async(relative,action)=>{
  if(running||writing)return;
  if(!await resolveDrafts())return;
  const data=await api.vcsPrepare(relative,action);
  if(data.mutating&&hasChanges)return notify('请先应用或放弃待确认的代码修改',true);
  prepared=data;$('vcs-message').value='';$('vcs-message').disabled=data.action!=='commit';$('vcs-remote').value='';$('vcs-branch').value='';$('vcs-output').textContent='';$('vcs-output').hidden=true;window.i18n.release($('vcs-feedback'));$('vcs-feedback').textContent='';
  title();
  $('vcs-scope').textContent=`${data.root}\n${data.repositoryWide?data.repositoryRoot:relative||'.'}${data.branch?' · '+data.branch:''}`;
  window.i18n.text($('vcs-note'),data.repositoryWide?'此操作作用于整个 Git 版本库，使用已配置的远端和认证。':data.action==='commit'?(data.kind==='git'?'提交所选文件的当前内容；其他目录的暂存修改不会一并提交。':'仅提交勾选的文件。'):'操作范围为当前右键选中的文件或目录。');
  $('vcs-commit-fields').hidden=!['commit','add'].includes(action);$('vcs-message-field').hidden=action!=='commit';window.i18n.text($('vcs-file-note'),action==='add'?'选择要添加的文件。':'选择要提交的文件；未跟踪文件请先添加，冲突文件请先解决冲突。');$('vcs-remote-fields').hidden=!data.repositoryWide;
  $('vcs-files').replaceChildren();
  for(const entry of data.entries){if(entry.directory)continue;const row=document.createElement('label');row.className='vcs-file-row';const input=document.createElement('input');input.type='checkbox';input.value=entry.path;const unavailable=(action==='add'?['C','!']:['?','C','!']).includes(entry.status);input.dataset.unavailable=String(unavailable);input.checked=!unavailable;input.disabled=unavailable;const name=document.createElement('span');name.dataset.i18nIgnore='';name.textContent=`${entry.status} · ${entry.path}`;row.append(input,name);$('vcs-files').append(row);}
  lock(false);dialog.showModal();if(action==='commit')$('vcs-message').focus();
  if(!data.mutating)await execute();
 };
 async function execute(){
  if(executing||!prepared)return;
  const data=prepared,input={message:$('vcs-message').value,paths:[...document.querySelectorAll('#vcs-files input:checked')].map(item=>item.value),remote:$('vcs-remote').value.trim(),branch:$('vcs-branch').value.trim()};
  if(data.action==='add'&&!input.paths.length){feedback('请选择文件');return;}
  if(data.action==='commit'&&(!input.message.trim()||!input.paths.length)){feedback('请填写提交说明并选择文件');return;}
  lock(true);writing=true;controls();feedback('正在执行版本控制操作…');
  window.appLog('project','info',window.logText('{kind} · {action}',{kind:data.kind,action:window.logText(labels[data.action])}));
  try {
   const response=await api.vcsExecute(data.id,input);updateProject(response.info);if(data.mutating)canUndo=false;
   const result=response.result,success=result.exitCode===0&&!result.cancelled&&!result.timedOut&&!result.outputLimited;
   $('vcs-output').hidden=false;$('vcs-output').textContent=result.output||window.i18n.t('命令没有文本输出');
   feedback(success?'版本控制操作完成':'版本控制操作失败；请查看输出或完整日志');
   window.appLog('project',success?'success':'error',window.logText('{kind} · {action} · 退出码 {code}',{kind:data.kind,action:window.logText(labels[data.action]),code:result.exitCode??'?'}));
   if(currentFile&&response.info.files.some(item=>item.path===currentFile))await openFile(currentFile,true);else if(currentFile)showEmptyEditor();
   $('vcs-execute').hidden=true;
  }catch(error){window.i18n.release($('vcs-feedback'));$('vcs-feedback').textContent=error.message;$('vcs-execute').hidden=true;}
  finally{writing=false;controls();lock(false);}
 }
 $('vcs-form').onsubmit=event=>{event.preventDefault();execute();};
 $('vcs-close').onclick=$('vcs-cancel').onclick=()=>dialog.close();$('vcs-stop').onclick=()=>api.cancel();
 dialog.addEventListener('cancel',event=>{if(executing)event.preventDefault();});
 const original=window.openVcsOperation;window.openVcsOperation=async(...args)=>{$('vcs-execute').hidden=false;return original(...args);};
})();

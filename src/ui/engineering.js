/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
 const $=id=>document.getElementById(id),api=window.studio;
 let currentTask=null,offset=0,busy=false,viewVersion=0,readingLog=false;
 const setText=(element,key,values={})=>window.i18n.text(element,key,values);
 function button(key,handler){const item=document.createElement('button');item.type='button';setText(item,key);item.onclick=async()=>{if(busy)return;busy=true;item.disabled=true;try{await handler();}catch(error){$('engineering-feedback').textContent=error.message;}finally{busy=false;item.disabled=false;}};return item;}
 async function readMore(){if(readingLog)return;readingLog=true;$('task-log-more').disabled=true;const id=currentTask;try{const page=await api.taskRead(id,offset);if(id!==currentTask)return;$('task-log-content').textContent+=page.text;offset=page.nextOffset;$('task-log-more').hidden=page.done;}catch(error){if(id===currentTask)throw error;}finally{readingLog=false;$('task-log-more').disabled=false;}}
 async function refresh(){
  const version=++viewVersion;
  const view=$('engineering-view').value,list=$('engineering-list');if(['activity','executions','recovery','health','acceptance'].includes(view))return;window.i18n.release($('engineering-feedback'));list.replaceChildren();$('engineering-feedback').textContent='';$('task-log-content').hidden=true;$('task-log-more').hidden=true;$('worktree-create-row').hidden=view!=='worktrees';
  if(!info){setText($('engineering-feedback'),'请先打开项目');return;}
  const records=view==='checkpoints'?await api.checkpointList():view==='worktrees'?await api.worktreeList():await api.taskList();
  if(version!==viewVersion||view!==$('engineering-view').value)return;
  if(!records.length){setText($('engineering-feedback'),'暂无记录');return;}
  for(const record of records){
   if(view==='diagnostics'){
    for(const item of record.diagnostics||[]){const row=document.createElement('div');row.className='engineering-row';const text=document.createElement('span');text.dataset.i18nIgnore='';text.textContent=`${item.path}:${item.line}:${item.column} · ${item.severity} · ${item.message}`;row.append(text,button('跳转到代码',async()=>{
      if(running||writing)return;
      await openFile(item.path,true);const code=$('code-input'),lines=code.value.split('\n'),start=lines.slice(0,item.line-1).reduce((sum,line)=>sum+line.length+1,0)+(item.column-1);code.focus();code.setSelectionRange(start,start);window.codeEditor.select(start);code.scrollTop=Math.max(0,(item.line-4)*parseFloat(getComputedStyle(code).lineHeight));
    }));list.append(row);}
    continue;
   }
   const row=document.createElement('div');row.className='engineering-row';const text=document.createElement('span');text.dataset.i18nIgnore='';
   text.textContent=view==='tasks'?`${record.command} · ${record.exitCode ?? '?'} · ${record.startedAt}`:view==='checkpoints'?`${record.summary} · ${record.createdAt} · ${record.files.join(', ')}`:`${record.ref} · ${record.path}`;row.append(text);
   if(view==='tasks')row.append(button('查看完整日志',async()=>{currentTask=record.taskId;offset=0;$('task-log-content').textContent='';$('task-log-content').hidden=false;await readMore();}));
   if(view==='checkpoints'&&record.state==='active')row.append(button('恢复检查点',async()=>{
    if(running||writing||dirtyPaths().length||hasChanges)throw new Error(window.i18n.t('请先保存文件并结束当前任务'));
    writing=true;controls();try{const result=await api.checkpointRestore(record.id);if(result){updateProject(result);clearChanges();canUndo=false;if(currentFile&&result.files.some(file=>file.path===currentFile))await openFile(currentFile,true);else showEmptyEditor();await refresh();}}finally{writing=false;controls();}
   }));
   if(view==='worktrees')row.append(button('打开工作树',async()=>{
    if(running||writing||dirtyPaths().length||hasChanges)throw new Error(window.i18n.t('请先保存文件并结束当前任务'));
    await showProject(await api.openPath(record.path));
   }));
   list.append(row);
  }
  if(!list.children.length)setText($('engineering-feedback'),'暂无记录');
 }
 api.onOpenEngineering(()=>window.appLogs.openView('tasks'));
 $('engineering-view').onchange=()=>refresh().catch(error=>$('engineering-feedback').textContent=error.message);
 $('task-log-more').onclick=()=>readMore().catch(error=>$('engineering-feedback').textContent=error.message);
 $('worktree-create').onclick=async()=>{
  if(busy||running||writing||hasChanges||dirtyPaths().length)return;
  busy=true;$('worktree-create').disabled=true;
  try{await api.worktreeCreate($('worktree-ref').value);await refresh();}catch(error){$('engineering-feedback').textContent=error.message;}finally{busy=false;$('worktree-create').disabled=false;}
 };
 window.addEventListener('project-updated',()=>{currentTask=null;offset=0;viewVersion++;$('task-log-content').textContent='';if(window.appLogs.activeTab==='logs')refresh().catch(error=>$('engineering-feedback').textContent=error.message);});
 window.addEventListener('bottom-tab-changed',event=>{if(event.detail.tab==='logs')refresh().catch(error=>$('engineering-feedback').textContent=error.message);});
 window.addEventListener('task-complete',()=>{if(window.appLogs.activeTab==='logs')refresh().catch(error=>$('engineering-feedback').textContent=error.message);});
})();

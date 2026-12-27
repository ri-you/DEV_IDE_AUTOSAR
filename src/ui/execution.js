/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
 const api=window.studio,$=id=>document.getElementById(id),T=(node,key,values={})=>window.i18n.text(node,key,values);
 const custom=new Set(['executions','recovery','health','acceptance']);let busy=false,version=0,healthPromise=null;
 const stateNames={running:'执行中',interrupted:'意外中断',paused:'已暂停',cancelled:'已取消',failed:'失败',completed:'已验证完成','needs-verification':'效果待确认',denied:'已拒绝',applied:'可恢复',prepared:'操作待核实',partial:'部分完成',restored:'已恢复','rolled-back':'已回滚',passed:'通过',ready:'可用',missing:'缺少或不可用',limited:'受限',unconfirmed:'待验证',info:'信息'};
 const text=(tag,value)=>{const n=document.createElement(tag);n.dataset.i18nIgnore='';n.textContent=value;return n;};
 function button(key,fn,id){const b=document.createElement('button');b.type='button';if(id)b.id=id;T(b,key);b.onclick=async()=>{if(busy)return;busy=true;b.disabled=true;try{await fn();}catch(e){T($('engineering-feedback'),e.message);}finally{busy=false;b.disabled=false;}};return b;}
 async function details(id){const record=await api.executionRead(id);const output=$('task-log-content');output.hidden=false;output.textContent=JSON.stringify(record,null,2);$('task-log-more').hidden=true;document.querySelectorAll('.execution-command-log').forEach(n=>n.remove());for(const taskId of record.commandTasks||[]){let offset=0;const b=button('查看完整命令日志',async()=>{const page=await api.executionLog(id,taskId,offset);if(offset===0)output.textContent='';offset=page.nextOffset;output.textContent+=page.text;T(b,'继续读取日志');b.hidden=page.done;});b.className='execution-command-log';output.before(b);}}
 window.openExecutionRecord=async id=>{window.appLogs.openView('executions');await refresh();await details(id);};
 async function refresh(){
  const view=$('engineering-view').value;if(!custom.has(view))return;const ticket=++version,list=$('engineering-list');list.replaceChildren();$('worktree-create-row').hidden=true;$('task-log-more').hidden=true;$('task-log-content').hidden=true;T($('engineering-feedback'),'');
  if(view==='health'){
   const intro=text('p','');T(intro,'检查执行组件、系统权限、命令工具和当前模型；检查不会修改系统配置。');list.append(intro,button('重新检查',async()=>showHealth(list,ticket),'execution-health-run'),button('执行与系统权限',()=>api.computerPermissions()),button('连接设置',()=>openConnectionSettings()));await showHealth(list,ticket);return;
  }
  if(view==='acceptance'){
   const intro=text('p','');T(intro,'使用当前真实模型，在专用测试目录验收创建、覆盖、移动和编译修复；会调用模型并产生正常用量。');list.append(intro,button('开始模型验收',async()=>{const connection=window.activeModelConnection();if(!connection)throw Error(window.i18n.t('请先连接并选择模型'));const stop=button('停止',()=>api.cancel());stop.onclick=()=>api.cancel();list.append(stop);try{const record=await api.executionAcceptance(connection);await details(record.id);}finally{stop.remove();await refresh();}},'execution-acceptance-run'));
  }
  const records=await api.executionList();if(ticket!==version||view!==$('engineering-view').value)return;
  const filtered=records.filter(r=>view==='recovery'?r.kind==='file':view==='acceptance'?r.kind==='acceptance':r.kind==='task');
  if(!filtered.length){const p=text('p','');T(p,'暂无记录');list.append(p);return;}
  for(const record of filtered){const row=document.createElement('div');row.className='engineering-row';const heading=text('span',`${record.prompt||record.action||record.model||''} · ${window.i18n.t(stateNames[record.state]||record.state)} · ${record.createdAt}${record.steps?' · '+record.steps+' '+window.i18n.t('步'):''}${record.path?' · '+record.path:''}`);row.append(heading,button('查看执行记录',()=>details(record.id)));
   if(view==='recovery'&&['applied','partial'].includes(record.state))row.append(button('恢复文件操作',async()=>{await api.executionRestore(record.id);await refresh();}));
   if(record.kind==='task'&&record.mode==='chat'&&['paused','interrupted','cancelled','failed','needs-verification'].includes(record.state))row.append(button('继续任务',async()=>{await window.generalChatResume(record);await refresh();}));
   if(record.state==='running'&&record.mode==='chat'){const pause=button('暂停任务',()=>api.executionPause()),cancel=button('停止',()=>api.cancel());row.append(pause,cancel);}
   if(record.plan?.length){const plan=document.createElement('ol');plan.dataset.i18nIgnore='';for(const item of record.plan)plan.append(text('li',item));row.append(plan);}
   if(record.checks)for(const check of record.checks){const p=text('p',`${check.passed?'✓':'✗'} ${window.i18n.t(check.name)}`);row.append(p);}
   list.append(row);
  }
 }
 async function showHealth(list,ticket){
  T($('engineering-feedback'),'正在检查执行环境…');const rows=await (healthPromise ||= api.executionHealth(window.activeModelConnection()).finally(()=>{healthPromise=null;}));if(ticket!==version||$('engineering-view').value!=='health')return;
  list.querySelectorAll('.execution-health-row').forEach(n=>n.remove());
  for(const item of rows){const row=document.createElement('details');row.className='execution-health-row';const summary=text('summary',`${window.i18n.t(item.name)} · ${window.i18n.t(stateNames[item.state]||item.state)}`);row.append(summary,text('pre',item.detail||''));if(item.help){const p=document.createElement('p');T(p,item.help);row.append(p);}list.append(row);}T($('engineering-feedback'),'检查完成');
 }
 $('engineering-view').addEventListener('change',()=>refresh().catch(e=>T($('engineering-feedback'),e.message)));
 api.onOpenExecution(view=>window.appLogs.openView(view));
 api.onEvent(event=>{if(event.type==='execution-updated'&&!busy)refresh().catch(e=>T($('engineering-feedback'),e.message));if(event.type==='acceptance-check')window.appLog('assistant',event.passed?'success':'error',{raw:window.i18n.t(event.name)+' · '+window.i18n.t(event.passed?'通过':'失败')},{global:true});});
 for(const name of ['bottom-tab-changed','project-updated','language-changed'])window.addEventListener(name,()=>{if(window.appLogs.activeTab==='logs'&&!busy)refresh().catch(e=>T($('engineering-feedback'),e.message));});
})();

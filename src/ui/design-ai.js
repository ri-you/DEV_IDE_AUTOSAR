/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
 const T=(n,key)=>window.i18n.text(n,key),M=window.designModel,R=window.designRenderer;
 const dialog=document.createElement('dialog');dialog.id='design-ai-dialog';dialog.className='build-dialog design-ai-dialog';
 const title=document.createElement('h2');T(title,'AI 设计');const prompt=document.createElement('textarea');prompt.id='design-ai-prompt';prompt.rows=4;window.i18n.text(prompt,'描述需要添加或修改的设计内容…',{},'placeholder');
 const status=document.createElement('p'),preview=document.createElement('div');preview.className='design-ai-preview';
 const summary=document.createElement('p'),diff=document.createElement('details'),diffTitle=document.createElement('summary'),diffBody=document.createElement('pre');T(diffTitle,'查看数据差异');diffBody.dataset.i18nIgnore='';diff.append(diffTitle,diffBody);
 const actions=document.createElement('div');actions.className='build-dialog-actions';let baseline=null,proposal=null,busy=false,generation=0;
 function button(id,key,fn){const b=document.createElement('button');b.id=id;b.type='button';T(b,key);b.onclick=fn;return b;}
 const close=button('design-ai-close','关闭',()=>{if(busy)window.studio.cancel();generation++;busy=false;generate.disabled=false;dialog.close();});
 const generate=button('design-ai-generate','生成预览',async()=>{
  if(busy||!baseline||!prompt.value.trim())return;const connection=window.activeModelConnection();if(!connection){T(status,'请先连接并选择模型');return;}
  const ticket=++generation,target=baseline;busy=true;generate.disabled=apply.disabled=true;T(status,'正在生成设计预览…');
  try{const result=await window.studio.designPropose({...connection,prompt:prompt.value,content:target.content});if(!dialog.open||ticket!==generation)return;proposal=result;summary.dataset.i18nIgnore='';summary.textContent=result.summary;preview.replaceChildren();
   for(const [label,content]of [['当前设计',baseline.content],['建议设计',result.content]]){const panel=document.createElement('section'),heading=document.createElement('strong');T(heading,label);const doc=M.hydrate(M.parse(content)),page=doc.pages[0],svg=R.S('svg',{xmlns:'http://www.w3.org/2000/svg',viewBox:`0 0 ${page.width} ${page.height}`,width:'100%',height:260});R.render(svg,doc,page.id,{editing:false});panel.append(heading,svg);preview.append(panel);}
   const before=M.parse(baseline.content),after=M.parse(result.content),changes=[];for(const n of after.nodes){const old=before.nodes.find(x=>x.id===n.id);if(JSON.stringify(n)!==JSON.stringify(old))changes.push({id:n.id,before:old?{...old,image:old.image?'[image]':undefined}:null,after:{...n,image:n.image?'[image]':undefined}});}for(const n of before.nodes)if(!after.nodes.some(x=>x.id===n.id))changes.push({id:n.id,before:{...n,image:n.image?'[image]':undefined},after:null});diffBody.textContent=JSON.stringify({nodes:changes,edges:{before:before.edges,after:after.edges},pages:{before:before.pages,after:after.pages}},null,2);
   T(status,'预览已校验，应用后可继续编辑并手动保存。');apply.disabled=false;
  }catch(e){if(ticket===generation)T(status,e.message);}finally{if(ticket===generation){busy=false;generate.disabled=false;}}
 });
 const apply=button('design-ai-apply','应用设计',()=>{if(!proposal||!baseline)return;try{const current=window.designEditor.snapshot();if(current?.root!==baseline.root||current?.path!==baseline.path)throw Error('设计图已变化，请重新生成预览');window.designEditor.applyProposal(baseline.content,proposal.content);window.appLog('edit','success',{raw:proposal.summary});dialog.close();}catch(e){T(status,e.message);}});apply.disabled=true;
 actions.append(close,generate,apply);dialog.append(title,prompt,status,summary,preview,diff,actions);document.body.append(dialog);
 dialog.addEventListener('cancel',()=>{if(busy)window.studio.cancel();generation++;busy=false;generate.disabled=false;});
 window.addEventListener('design-ai-open',()=>{baseline=window.designEditor.snapshot();if(!baseline)return;proposal=null;apply.disabled=true;preview.replaceChildren();summary.textContent=diffBody.textContent=status.textContent='';dialog.showModal();prompt.focus();});
})();

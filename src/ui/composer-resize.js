/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
 const input=document.getElementById('prompt'),handle=document.getElementById('composer-resizer'),sidebar=document.getElementById('chat-sidebar');
 const storageKey='composer:height',minimum=70,defaultHeight=input.getBoundingClientRect().height||104;
 let desired=Number(localStorage.getItem(storageKey))||defaultHeight,drag=null;
 const maximum=()=>{
  const composer=input.parentElement,style=getComputedStyle(composer);
  const extra=composer.getBoundingClientRect().height-input.getBoundingClientRect().height+parseFloat(style.marginTop)+parseFloat(style.marginBottom);
  const fixed=[...sidebar.children].filter(child=>child!==composer&&!child.classList.contains('messages')&&!child.classList.contains('general-chat')).reduce((sum,child)=>{const css=getComputedStyle(child);return sum+child.getBoundingClientRect().height+(parseFloat(css.marginTop)||0)+(parseFloat(css.marginBottom)||0);},0);
  return Math.max(minimum,Math.min(360,sidebar.clientHeight*.45,sidebar.clientHeight-fixed-extra-80));
 };
 function paint(save=false){
  const height=Math.max(minimum,Math.min(maximum(),desired));input.style.height=height+'px';input.style.maxHeight=maximum()+'px';
  handle.setAttribute('aria-valuemin',String(minimum));handle.setAttribute('aria-valuemax',String(Math.round(maximum())));handle.setAttribute('aria-valuenow',String(Math.round(height)));
  if(save)localStorage.setItem(storageKey,String(desired));
 }
 function finish(event){if(!drag)return;const id=drag.id;drag=null;handle.classList.remove('dragging');if(handle.hasPointerCapture(id))handle.releasePointerCapture(id);if(event?.type!=='pointercancel')paint(true);}
 handle.addEventListener('pointerdown',event=>{
  if(event.button!==0||input.disabled)return;event.preventDefault();
  drag={id:event.pointerId,y:event.clientY,height:input.getBoundingClientRect().height};handle.setPointerCapture(event.pointerId);handle.classList.add('dragging');
 });
 handle.addEventListener('pointermove',event=>{
  if(!drag||event.pointerId!==drag.id)return;desired=Math.max(minimum,Math.min(maximum(),drag.height+drag.y-event.clientY));paint();
 });
 handle.addEventListener('pointerup',finish);handle.addEventListener('pointercancel',finish);handle.addEventListener('lostpointercapture',()=>{if(drag)finish();});
 handle.addEventListener('dblclick',()=>{desired=defaultHeight;paint(true);});
 handle.addEventListener('keydown',event=>{
  if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key)||input.disabled)return;event.preventDefault();
  const height=input.getBoundingClientRect().height,step=event.shiftKey?32:12;
  desired=event.key==='Home'?minimum:event.key==='End'?maximum():height+(event.key==='ArrowUp'?step:-step);desired=Math.max(minimum,Math.min(maximum(),desired));paint(true);
 });
 const observer=new ResizeObserver(()=>paint());observer.observe(sidebar);observer.observe(input.parentElement);for(const child of sidebar.children)if(!child.classList.contains('messages')&&!child.classList.contains('general-chat'))observer.observe(child);
 window.addEventListener('blur',()=>finish());paint();
})();

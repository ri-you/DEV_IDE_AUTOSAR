/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

/* SVG-only renderer: user content is always assigned as text, never HTML. */
(function() {
  const ns='http://www.w3.org/2000/svg';
  const S=(tag,attrs={})=>{const n=document.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))if(v!==undefined)n.setAttribute(k,String(v));return n;};
  function state(doc,n,key) {const seen=new Set();while(n&&!seen.has(n.id)){if(n[key])return true;seen.add(n.id);n=doc.nodes.find(p=>p.id===n.parentId);}return false;}
  function opacity(doc,n){let value=1;const seen=new Set();while(n&&!seen.has(n.id)){value*=n.opacity;seen.add(n.id);n=doc.nodes.find(p=>p.id===n.parentId);}return value;}
  function lines(value,width,size) {const result=[];for(const row of String(value).split('\n')){let line='',used=0;for(const c of Array.from(row)){const w=/[^\x00-\xff]/.test(c)?size:size*.59;if(used+w>width&&line){result.push(line);line='';used=0;}line+=c;used+=w;}result.push(line);}return result;}
  function boundary(n,x,y) {const cx=n.x+n.width/2,cy=n.y+n.height/2,dx=x-cx,dy=y-cy,scale=1/Math.max(Math.abs(dx)/(n.width/2),Math.abs(dy)/(n.height/2),.001);return {x:cx+dx*scale,y:cy+dy*scale};}
  function route(a,b,style) {
    const start=boundary(a,b.x+b.width/2,b.y+b.height/2),end=boundary(b,a.x+a.width/2,a.y+a.height/2),mx=(start.x+end.x)/2,my=(start.y+end.y)/2;
    const d=style==='elbow'?`M ${start.x} ${start.y} H ${mx} V ${end.y} H ${end.x}`:style==='curve'?`M ${start.x} ${start.y} C ${mx} ${start.y}, ${mx} ${end.y}, ${end.x} ${end.y}`:`M ${start.x} ${start.y} L ${end.x} ${end.y}`;
    return {d,x:mx,y:my};
  }
  function render(svg,doc,pageId,{selection=new Set(),editing=true,grid=false}={}) {
    svg.replaceChildren();const page=doc.pages.find(p=>p.id===pageId)||doc.pages[0];svg.setAttribute('viewBox',`0 0 ${page.width} ${page.height}`);
    const defs=S('defs');svg.append(defs);const bg=S('rect',{x:0,y:0,width:page.width,height:page.height,fill:page.background,'data-background':'true'});svg.append(bg);
    if(grid){const pattern=S('pattern',{id:'design-grid',width:20,height:20,patternUnits:'userSpaceOnUse'});pattern.append(S('circle',{cx:1,cy:1,r:.8,fill:'#80998b',opacity:.3}));defs.append(pattern);svg.append(S('rect',{width:page.width,height:page.height,fill:'url(#design-grid)','pointer-events':'none'}));}
    const visible=doc.nodes.filter(n=>n.pageId===pageId&&!state(doc,n,'hidden'));
    const nodeDraw=n=>{
      const g=S('g',{'data-node-id':n.id,class:`design-node${selection.has(n.id)?' selected':''}${state(doc,n,'locked')?' locked':''}`,opacity:opacity(doc,n),transform:n.rotation?`rotate(${n.rotation} ${n.x+n.width/2} ${n.y+n.height/2})`:undefined});
      const title=S('title');title.textContent=n.label+(n.description?'\n'+n.description:'');g.append(title);
      const common={fill:n.type==='text'||n.type==='group'?'none':n.color,stroke:n.type==='group'?'none':n.stroke,'stroke-width':n.strokeWidth,'stroke-dasharray':n.dashed?'7 5':undefined};
      if(n.type==='ellipse')g.append(S('ellipse',{cx:n.x+n.width/2,cy:n.y+n.height/2,rx:n.width/2,ry:n.height/2,...common}));
      else if(n.type==='diamond')g.append(S('polygon',{points:`${n.x+n.width/2},${n.y} ${n.x+n.width},${n.y+n.height/2} ${n.x+n.width/2},${n.y+n.height} ${n.x},${n.y+n.height/2}`,...common}));
      else g.append(S('rect',{x:n.x,y:n.y,width:n.width,height:n.height,rx:n.radius,...common}));
      const clipId='clip-'+n.id.replace(/[^a-zA-Z0-9_-]/g,'_')+'-'+visible.indexOf(n);const clip=S('clipPath',{id:clipId});clip.append(S('rect',{x:n.x+4,y:n.y+4,width:Math.max(1,n.width-8),height:Math.max(1,n.height-8),rx:n.radius}));defs.append(clip);
      if(n.type==='image'&&n.image)g.append(S('image',{x:n.x,y:n.y,width:n.width,height:n.height,href:n.image,preserveAspectRatio:'xMidYMid meet','clip-path':`url(#${clipId})`}));
      const content=S('g',{'clip-path':`url(#${clipId})`,'pointer-events':'none'});
      if(!['frame','group','image'].includes(n.type)) {
        const middle=['button','input','ellipse','diamond'].includes(n.type),maxWidth=n.width-(n.type==='diamond'?70:24),wrapped=lines(n.label,maxWidth,n.fontSize),maxLines=Math.max(1,Math.floor((n.height-16)/(n.fontSize*1.35)));
        const lineText=wrapped.slice(0,maxLines);if(wrapped.length>maxLines)lineText[lineText.length-1]+='…';
        const centered=n.align==='center'||['ellipse','diamond'].includes(n.type),right=n.align==='right',x=centered?n.x+n.width/2:right?n.x+n.width-12:n.x+12;
        const label=S('text',{x,y:middle?n.y+n.height/2-(lineText.length-1)*n.fontSize*.675+n.fontSize*.35:n.y+12+n.fontSize,fill:n.textColor,'font-size':n.fontSize,'font-weight':n.bold?700:400,'font-family':'sans-serif','text-anchor':centered?'middle':right?'end':'start',class:'design-label'});
        lineText.forEach((line,i)=>{const t=S('tspan',{x,dy:i?n.fontSize*1.35:0});t.textContent=line;label.append(t);});content.append(label);
        if(n.description&&!middle&&n.type!=='text'){const desc=S('text',{x:n.x+12,y:n.y+20+(lineText.length+1)*n.fontSize*1.35,fill:n.textColor,opacity:.72,'font-size':Math.max(10,n.fontSize-2),'font-family':'sans-serif'});lines(n.description,n.width-24,Math.max(10,n.fontSize-2)).slice(0,10).forEach((line,i)=>{const t=S('tspan',{x:n.x+12,dy:i?n.fontSize*1.25:0});t.textContent=line;desc.append(t);});content.append(desc);}
      }
      g.append(content);if(n.type==='frame'&&editing){const title=S('text',{x:n.x,y:Math.max(14,n.y-9),fill:'#90a99b','font-size':12,'font-family':'sans-serif',class:'design-frame-name'});title.textContent=n.label;g.append(title);}return g;
    };
    // Containers behind edges and components; document order controls each level.
    for(const n of visible.filter(n=>['frame','group'].includes(n.type)))svg.append(nodeDraw(n));
    for(const e of doc.edges){const a=visible.find(n=>n.id===e.from),b=visible.find(n=>n.id===e.to);if(!a||!b)continue;const r=route(a,b,e.style),g=S('g',{'data-edge-id':e.id,class:`design-edge${selection.has(e.id)?' selected':''}`});
      for(const side of ['start','end'])if(e.arrow===side||e.arrow==='both'){const markerId='arrow-'+side+'-'+doc.edges.indexOf(e),m=S('marker',{id:markerId,viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:7,markerHeight:7,orient:'auto-start-reverse'});m.append(S('path',{d:'M 0 0 L 10 5 L 0 10 z',fill:e.color}));defs.append(m);}
      if(editing)g.append(S('path',{d:r.d,class:'design-edge-hit',fill:'none',stroke:'transparent','stroke-width':16}));
      g.append(S('path',{d:r.d,fill:'none',stroke:e.color,'stroke-width':e.width,'stroke-dasharray':e.dashed?'7 5':undefined,'marker-start':e.arrow==='start'||e.arrow==='both'?`url(#arrow-start-${doc.edges.indexOf(e)})`:undefined,'marker-end':e.arrow==='end'||e.arrow==='both'?`url(#arrow-end-${doc.edges.indexOf(e)})`:undefined}));
      const label=S('text',{x:r.x,y:r.y-9,'text-anchor':'middle',fill:e.color,'font-size':12,'font-family':'sans-serif','paint-order':'stroke',stroke:page.background,'stroke-width':4});label.textContent=e.label;g.append(label);svg.append(g);
    }
    for(const n of visible.filter(n=>!['frame','group'].includes(n.type)))svg.append(nodeDraw(n));
    if(editing)for(const n of visible.filter(n=>selection.has(n.id))){const box=S('rect',{x:n.x,y:n.y,width:n.width,height:n.height,fill:'none',stroke:'#72dcac','stroke-width':1.5,'stroke-dasharray':state(doc,n,'locked')?'5 4':undefined,'pointer-events':'none','data-selection':'true'});svg.append(box);
      if(selection.size===1&&!state(doc,n,'locked')) {for(const [corner,x,y]of [['nw',n.x,n.y],['ne',n.x+n.width,n.y],['sw',n.x,n.y+n.height],['se',n.x+n.width,n.y+n.height]])svg.append(S('rect',{x:x-4,y:y-4,width:8,height:8,fill:'#d9fff0',stroke:'#45876b','data-resize':corner,'data-owner':n.id,class:'design-handle'}));
        for(const [x,y]of [[n.x+n.width/2,n.y],[n.x+n.width,n.y+n.height/2],[n.x+n.width/2,n.y+n.height],[n.x,n.y+n.height/2]])svg.append(S('circle',{cx:x,cy:y,r:4,fill:'#8ccaff',stroke:'#172c36','data-port':n.id,class:'design-port'}));
      }
    }
  }
  async function png(svg,scale=1) {
    const xml=new XMLSerializer().serializeToString(svg),url=URL.createObjectURL(new Blob([xml],{type:'image/svg+xml'}));
    try {const image=new Image();await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('无法生成导出图片'));image.src=url;});const canvas=document.createElement('canvas');canvas.width=Number(svg.getAttribute('width'))*scale;canvas.height=Number(svg.getAttribute('height'))*scale;if(canvas.width*canvas.height>24e6)throw Error('导出图片尺寸过大，请缩小页面尺寸');canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/png').split(',')[1];}finally{URL.revokeObjectURL(url);}
  }
  window.designRenderer={render,S,state,route,png};
})();

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

/* Portable .design format and geometry. Version 1 files remain readable. */
(function(root) {
  const TYPES = ['module','rect','ellipse','diamond','text','frame','group','button','input','card','note','image'];
  const MAX_BYTES = 8 * 1024 * 1024;
  const empty = () => ({ format:'local-code-studio-design', version:1, nodes:[], edges:[] });
  const color = v => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v);
  const num = (v,min,max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  const str = (v,max=200) => typeof v === 'string' && v.length <= max;
  const id = v => str(v,100) && v.length > 0;
  function parse(text) {
    const d=JSON.parse(text);
    if(!d || d.format!=='local-code-studio-design' || d.version!==1 || !Array.isArray(d.nodes) || !Array.isArray(d.edges)) throw Error('设计文件格式无效或版本不受支持');
    if(d.nodes.length>500 || d.edges.length>1000) throw Error('设计图最多支持 500 个模块和 1000 条连线');
    const ids=new Map(), edgeIds=new Set(), pages=new Set();
    if(d.pages!==undefined) {
      if(!Array.isArray(d.pages)||!d.pages.length||d.pages.length>50)throw Error('设计页面数据无效');
      for(const p of d.pages) {if(!p||!id(p.id)||pages.has(p.id)||!str(p.name)||!num(p.width,200,12000)||!num(p.height,200,12000)||!color(p.background))throw Error('设计页面数据无效');pages.add(p.id);}
    }
    for(const n of d.nodes) {
      if(!n||!id(n.id)||ids.has(n.id)||!str(n.label)||!str(n.description,2000)||!num(n.x,0,12000)||!num(n.y,0,12000)||!color(n.color))throw Error('设计图模块数据无效');
      if(n.type!==undefined&&!TYPES.includes(n.type))throw Error('设计图模块数据无效');
      for(const [key,min,max] of [['width',20,8000],['height',20,8000],['rotation',-360,360],['opacity',0,1],['strokeWidth',0,20],['fontSize',8,96],['radius',0,100]]) if(n[key]!==undefined&&!num(n[key],min,max))throw Error('设计图模块数据无效');
      for(const key of ['stroke','textColor'])if(n[key]!==undefined&&!color(n[key]))throw Error('设计图模块数据无效');
      for(const key of ['locked','hidden','bold','dashed'])if(n[key]!==undefined&&typeof n[key]!=='boolean')throw Error('设计图模块数据无效');
      if(n.align!==undefined&&!['left','center','right'].includes(n.align))throw Error('设计图模块数据无效');
      if(n.pageId!==undefined&&!pages.has(n.pageId))throw Error('设计页面数据无效');
      if(n.linkPage!==undefined&&n.linkPage!==''&&!pages.has(n.linkPage))throw Error('设计页面数据无效');
      if(n.image!==undefined&&(!str(n.image,2*1024*1024)||!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(n.image)))throw Error('仅支持 PNG、JPEG 和 WebP 图片');
      if(n.source!==undefined){const s=n.source;if(!s||!str(s.path,4096)||!s.path||s.path.startsWith('/')||/[\\:\0]/.test(s.path)||s.path.split('/').some(p=>!p||p==='.'||p==='..')||s.line!==undefined&&(!Number.isInteger(s.line)||s.line<1||s.line>10000000)||s.symbol!==undefined&&!str(s.symbol,300))throw Error('代码关联数据无效');}
      ids.set(n.id,n);
    }
    for(const n of d.nodes) if(n.parentId) {
      const seen=new Set([n.id]);let p=n;
      while(p.parentId) {const parent=ids.get(p.parentId);if(!parent||!['frame','group'].includes(parent.type)||parent.pageId!==n.pageId||seen.has(parent.id))throw Error('设计图容器关系无效');seen.add(parent.id);p=parent;}
    }
    for(const e of d.edges) {
      if(!e||!id(e.id)||edgeIds.has(e.id)||ids.has(e.id)||!ids.has(e.from)||!ids.has(e.to)||e.from===e.to||!str(e.label)||ids.get(e.from).pageId!==ids.get(e.to).pageId)throw Error('设计图连线数据无效');
      if(e.color!==undefined&&!color(e.color)||e.width!==undefined&&!num(e.width,.5,20)||e.style!==undefined&&!['straight','elbow','curve'].includes(e.style)||e.arrow!==undefined&&!['none','start','end','both'].includes(e.arrow)||e.dashed!==undefined&&typeof e.dashed!=='boolean')throw Error('设计图连线数据无效');
      edgeIds.add(e.id);
    }
    if(d.components!==undefined) {
      if(!Array.isArray(d.components)||d.components.length>50)throw Error('组件库数据无效');
      const used=new Set();for(const c of d.components) {if(!c||!id(c.id)||used.has(c.id)||!str(c.name)||!Array.isArray(c.nodes)||c.nodes.length>200)throw Error('组件库数据无效');used.add(c.id);parse(JSON.stringify({...empty(),nodes:c.nodes,edges:c.edges}));}
    }
    return d;
  }
  function hydrate(d) {
    const result=structuredClone(d);
    result.pages ||= [{id:'page-main',name:'Page 1',width:4200,height:3200,background:'#131b19'}];
    result.components ||= [];
    result.nodes=result.nodes.map(n=>({type:'module',width:190,height:100,rotation:0,opacity:1,stroke:'#688474',strokeWidth:1.5,textColor:'#e2eee5',fontSize:14,radius:10,align:'left',bold:false,locked:false,hidden:false,dashed:false,pageId:result.pages[0].id,...n}));
    result.edges=result.edges.map(e=>({style:'straight',arrow:'end',color:'#91b6a0',width:2,dashed:false,...e}));
    return result;
  }
  const bounds = nodes => nodes.length ? {x:Math.min(...nodes.map(n=>n.x)),y:Math.min(...nodes.map(n=>n.y)),right:Math.max(...nodes.map(n=>n.x+(n.width||190))),bottom:Math.max(...nodes.map(n=>n.y+(n.height||100)))} : {x:0,y:0,right:0,bottom:0};
  function descendants(d,selection) {const found=new Set(selection);let changed=true;while(changed){changed=false;for(const n of d.nodes)if(n.parentId&&found.has(n.parentId)&&!found.has(n.id)){found.add(n.id);changed=true;}}return d.nodes.filter(n=>found.has(n.id));}
  function fragment(d,selection) {
    const nodes=structuredClone(descendants(d,selection));const ids=new Set(nodes.map(n=>n.id));
    for(const n of nodes){delete n.pageId;delete n.linkPage;if(!ids.has(n.parentId))delete n.parentId;}
    return {nodes,edges:structuredClone(d.edges.filter(e=>ids.has(e.from)&&ids.has(e.to)))};
  }
  function insert(d,fragment,pageId,offset,uid) {
    // Validate fragments before touching the live document.
    parse(JSON.stringify({...empty(),nodes:fragment.nodes,edges:fragment.edges}));
    const ids=new Map(fragment.nodes.map(n=>[n.id,uid()])), b=bounds(fragment.nodes);
    const p=d.pages.find(p=>p.id===pageId);const dx=Math.max(-b.x,Math.min(offset.x,p.width-b.right)),dy=Math.max(-b.y,Math.min(offset.y,p.height-b.bottom));
    const nodes=structuredClone(fragment.nodes).map(n=>({...n,id:ids.get(n.id),pageId,x:Math.max(0,n.x+dx),y:Math.max(0,n.y+dy),...(n.parentId?{parentId:ids.get(n.parentId)}:{})}));
    const edges=structuredClone(fragment.edges).map(e=>({...e,id:uid(),from:ids.get(e.from),to:ids.get(e.to)}));d.nodes.push(...nodes);d.edges.push(...edges);return nodes.map(n=>n.id);
  }
  function align(nodes,kind) {
    if(nodes.length<2)return;
    const b=bounds(nodes);
    for(const n of nodes) {if(kind==='left')n.x=b.x;if(kind==='right')n.x=b.right-n.width;if(kind==='center')n.x=(b.x+b.right-n.width)/2;if(kind==='top')n.y=b.y;if(kind==='bottom')n.y=b.bottom-n.height;if(kind==='middle')n.y=(b.y+b.bottom-n.height)/2;}
    if(['horizontal','vertical'].includes(kind)&&nodes.length>=3){const horizontal=kind==='horizontal',pos=horizontal?'x':'y',size=horizontal?'width':'height',sorted=[...nodes].sort((a,b)=>a[pos]-b[pos]);const total=sorted.reduce((v,n)=>v+n[size],0),gap=(sorted.at(-1)[pos]+sorted.at(-1)[size]-sorted[0][pos]-total)/(nodes.length-1);let next=sorted[0][pos];for(const n of sorted){n[pos]=next;next+=n[size]+gap;}}
  }
  const presets = {
    module:{label:'模块',width:190,height:100,color:'#354f43'},rect:{label:'矩形',width:180,height:100,color:'#334858'},ellipse:{label:'椭圆',width:150,height:100,color:'#4e4266'},diamond:{label:'判断',width:160,height:120,color:'#625337'},text:{label:'双击编辑文字',width:220,height:60,color:'#131b19',strokeWidth:0,fontSize:20},frame:{label:'画板',width:800,height:600,color:'#f5f7fa',textColor:'#243447',stroke:'#8c9baa',radius:0},group:{label:'组合',width:200,height:120,color:'#131b19',strokeWidth:0},button:{label:'按钮',width:140,height:44,color:'#76c894',textColor:'#123322',align:'center',bold:true},input:{label:'请输入内容',width:240,height:44,color:'#f8fafc',textColor:'#738092',stroke:'#b2bcc8',radius:6},card:{label:'卡片标题',description:'在这里填写内容',width:260,height:160,color:'#243b39'},note:{label:'便签',description:'记录设计说明',width:200,height:160,color:'#f5dc8a',textColor:'#4a4026',stroke:'#d7b95e'},image:{label:'图片',width:240,height:180,color:'#293b42'}
  };
  function node(type,uid,x=40,y=40) {return {id:uid(),type,label:'',description:'',x,y,width:190,height:100,color:'#354f43',rotation:0,opacity:1,stroke:'#688474',strokeWidth:1.5,textColor:'#e2eee5',fontSize:14,radius:10,align:'left',bold:false,locked:false,hidden:false,dashed:false,...presets[type]};}
  function template(kind,uid) {
    const nodes=[],edges=[];const add=(type,x,y,props={})=>{const n={...node(type,uid,x,y),...props};nodes.push(n);return n;};
    if(kind==='architecture') {
      const a=add('module',40,150,{label:'客户端'}),b=add('module',340,150,{label:'API 服务'}),c=add('module',640,60,{label:'业务服务'}),d=add('module',640,250,{label:'数据库'});
      for(const [from,to,label] of [[a,b,'HTTP'],[b,c,'RPC'],[c,d,'SQL']])edges.push({id:uid(),from:from.id,to:to.id,label,style:'elbow',arrow:'end',color:'#91b6a0',width:2});
    } else {
      const mobile=kind==='mobile';const frame=add('frame',40,40,{label:mobile?'移动端画板':'网页画板',width:mobile?390:1024,height:mobile?844:720});
      const child=(type,x,y,props)=>add(type,x+40,y+40,{parentId:frame.id,...props});
      child('rect',0,0,{label:mobile?'我的应用':'产品工作台',width:frame.width,height:64,color:'#243d38',textColor:'#f4fff8',radius:0});
      child('text',28,100,{label:mobile?'欢迎回来':'项目概览',width:300,height:50,textColor:'#243447',fontSize:28,bold:true});
      child('input',28,175,{label:'搜索内容',width:mobile?334:500});
      child('card',28,250,{label:'项目卡片',description:'说明、状态与设计内容',width:mobile?334:420,height:200,color:'#e3efe9',textColor:'#243447',stroke:'#c0d7c9'});
      child('button',28,490,{label:'开始使用',width:mobile?334:180});
    }
    return {nodes,edges};
  }
  const api={empty,parse,hydrate,serialize:d=>JSON.stringify(d,null,2)+'\n',isDesign:p=>/\.design$/i.test(p||''),TYPES,MAX_BYTES,bounds,descendants,fragment,insert,align,presets,node,template};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.designModel=api;
})(globalThis);

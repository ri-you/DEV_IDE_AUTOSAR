/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const model = require('../src/ui/design-model.js');
const { createDesign } = require('../src/core/design.cjs');
const { Project } = require('../src/core/project.cjs');
const { saveFiles } = require('../src/core/editor.cjs');
const { validateProjectConfig, ProjectConfigStore } = require('../src/core/project-config.cjs');
test('design schema accepts graph data and rejects ambiguous or dangling references', () => {
  const doc=model.empty();doc.nodes=[{id:'a',label:'A',description:'test',x:20,y:40,color:'#354f43'},{id:'b',label:'B',description:'',x:200,y:40,color:'#354f43'}];doc.edges=[{id:'e',from:'a',to:'b',label:'API'}];
  assert.deepEqual(model.parse(model.serialize(doc)),doc);
  doc.edges[0].to='missing';assert.throws(()=>model.parse(model.serialize(doc)));doc.edges=[];doc.nodes[1].id='a';assert.throws(()=>model.parse(model.serialize(doc)));doc.nodes[1].id='b';doc.nodes[0].x=-1;assert.throws(()=>model.parse(model.serialize(doc)));
  assert.throws(()=>model.parse('{"version":99}'));
});
test('design capability persists alongside AUTOSAR and software modes',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-design-config-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  assert.equal(validateProjectConfig({type:'design'}).capabilities.design,true);
  const input={type:'design',capabilities:{design:true,autosar:true,web:true}};const store=new ProjectConfigStore(root);await store.save('/project',input);
  assert.equal((await new ProjectConfigStore(root).get('/project')).type,'design');assert.equal((await store.get('/project')).capabilities.autosar,true);
});
test('design creation preserves existing data, indexes multiple diagrams and saves with external conflict protection',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-design-files-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const project=new Project(root);
  await createDesign(project);const initial=await fs.readFile(path.join(root,'main.design'),'utf8');await createDesign(project,'main.design',{preserve:true});assert.equal(await fs.readFile(path.join(root,'main.design'),'utf8'),initial);
  await assert.rejects(createDesign(project,'main.design'));await assert.rejects(createDesign(project,'../outside.design'));await assert.rejects(createDesign(project,'bad.json'));
  await createDesign(project,'second.design');await fs.symlink(root,path.join(root,'alias'),process.platform==='win32'?'junction':'dir');await assert.rejects(createDesign(project,'alias/second.design',{preserve:true}));
  const scan=await project.scan();assert.equal(scan.files.filter(f=>f.path.endsWith('.design')).length,2);assert.equal(scan.capabilityEvidence.design.count,2);
  const changed=model.empty();changed.nodes=[{id:'a',label:'Saved',description:'note',x:50,y:60,color:'#354f43'}];const content=model.serialize(changed);await saveFiles(project,[{path:'main.design',original:initial,content}]);assert.deepEqual(model.parse(await project.read('main.design')),changed);await createDesign(project,'main.design',{preserve:true});assert.deepEqual(model.parse(await project.read('main.design')),changed);
  await fs.writeFile(path.join(root,'main.design'),'external');await assert.rejects(saveFiles(project,[{path:'main.design',original:content,content:initial}]));assert.equal(await project.read('main.design'),'external');
});
test('extended design migrates old documents without losing labels, and rejects unsafe images and parent cycles',()=>{
 const old=model.empty();old.nodes=[{id:'old',label:'原始名称',description:'原始说明',x:10,y:20,color:'#123456'}];
 const d=model.hydrate(model.parse(model.serialize(old)));assert.equal(d.nodes[0].width,190);assert.equal(d.nodes[0].label,'原始名称');assert.equal(d.nodes[0].pageId,d.pages[0].id);assert.doesNotThrow(()=>model.parse(model.serialize(d)));
 d.nodes[0].image='https://example.com/a.svg';assert.throws(()=>model.parse(model.serialize(d)));delete d.nodes[0].image;
 d.nodes[0].type='group';d.nodes[0].parentId='old';assert.throws(()=>model.parse(model.serialize(d)));delete d.nodes[0].parentId;d.nodes[0].width=NaN;assert.throws(()=>model.parse(model.serialize(d)));
});
test('group copy and reusable components preserve internal links and remap every identity on paste',()=>{
 let seq=0;const uid=()=>String(++seq),d=model.hydrate(model.empty());
 const f=model.template('web',uid);const added=model.insert(d,f,d.pages[0].id,{x:0,y:0},uid);assert.equal(added.length,6);const frame=d.nodes.find(n=>n.type==='frame');assert.equal(model.descendants(d,[frame.id]).length,6);
 const copy=model.fragment(d,[frame.id]);assert.ok(copy.nodes.every(n=>n.pageId===undefined));const again=model.insert(d,copy,d.pages[0].id,{x:30,y:30},uid);assert.equal(new Set(d.nodes.map(n=>n.id)).size,12);assert.ok(!again.some(id=>added.includes(id)));assert.doesNotThrow(()=>model.parse(model.serialize(d)));
 const arch=model.template('architecture',uid),before=d.edges.length;model.insert(d,arch,d.pages[0].id,{x:0,y:800},uid);assert.equal(d.edges.length,before+3);assert.ok(d.edges.every(e=>d.nodes.some(n=>n.id===e.from)&&d.nodes.some(n=>n.id===e.to)));
 d.components.push({id:'component',name:'Reusable',...copy});assert.doesNotThrow(()=>model.parse(model.serialize(d)));
});
test('alignment and equal spacing operate on actual bounds',()=>{
 const nodes=[{x:10,y:10,width:100,height:50},{x:300,y:30,width:50,height:60},{x:550,y:60,width:150,height:40}];
 model.align(nodes,'top');assert.deepEqual(nodes.map(n=>n.y),[10,10,10]);model.align(nodes,'horizontal');assert.equal(nodes[1].x-(nodes[0].x+nodes[0].width),nodes[2].x-(nodes[1].x+nodes[1].width));model.align(nodes,'center');assert.equal(nodes[0].x+nodes[0].width/2,nodes[1].x+nodes[1].width/2);
});
test('page and reusable library validation blocks dangling references and cross-page connections',()=>{
 const d=model.hydrate(model.empty());d.pages.push({id:'other',name:'Other',width:1000,height:800,background:'#ffffff'});let count=0;const uid=()=>String(++count);const a={...model.node('rect',uid),pageId:d.pages[0].id},b={...model.node('rect',uid),pageId:'other'};d.nodes.push(a,b);d.edges.push({id:'edge',from:a.id,to:b.id,label:''});assert.throws(()=>model.parse(model.serialize(d)));d.edges=[];a.linkPage='missing';assert.throws(()=>model.parse(model.serialize(d)));delete a.linkPage;d.components=[{id:'bad',name:'Bad',nodes:[a],edges:[]}];assert.throws(()=>model.parse(model.serialize(d)));
});
test('image-bearing designs larger than the code-file cap round-trip while code remains capped',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-design-large-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const p=new Project(root);await createDesign(p);await fs.writeFile(path.join(root,'code.txt'),'small');await p.scan();const original=await p.read('main.design'),d=model.hydrate(model.empty());const n={...model.node('image',()=> 'image'),pageId:d.pages[0].id,image:'data:image/png;base64,'+'A'.repeat(400000)};d.nodes.push(n);const content=model.serialize(d);assert.doesNotThrow(()=>model.parse(content));await saveFiles(p,[{path:'main.design',original,content}]);await p.scan();assert.equal(await p.read('main.design'),content);await assert.rejects(saveFiles(p,[{path:'code.txt',original:'small',content:'x'.repeat(300000)}]));
});

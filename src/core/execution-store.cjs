/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const validId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
const redact = value => String(value ?? '').replace(/(Bearer\s+)[^\s"\\]+/gi, '$1[redacted]').replace(/((?:api[_ -]?key|authorization)\s*["']?\s*[:=]\s*["']?)[^\s,"'\\]+/gi, '$1[redacted]');
class ExecutionStore {
  constructor(directory) { this.directory=directory; this.queue=Promise.resolve(); this.active=new Set(); }
  file(id) { if(!validId(id))throw Error('执行记录无效');return path.join(this.directory,id+'.json'); }
  async get(id) { return JSON.parse(await fs.readFile(this.file(id),'utf8')); }
  async save(record) {
    const operation=this.queue.catch(()=>{}).then(async()=>{
      await fs.mkdir(this.directory,{recursive:true,mode:0o700});const file=this.file(record.id),temp=file+'.'+randomUUID()+'.tmp';
      try{await fs.writeFile(temp,JSON.stringify(record),{mode:0o600});await fs.rename(temp,file);}catch(e){await fs.unlink(temp).catch(()=>{});throw e;}
    });this.queue=operation;await operation;return record;
  }
  async create(input) { const record={id:randomUUID(),kind:'task',state:'running',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),steps:0,events:[],messages:[],failures:[],plan:[],...input};return this.save(record); }
  async update(record,patch={}) { Object.assign(record,patch,{updatedAt:new Date().toISOString()});return this.save(record); }
  async event(record,event) { const clean=value=>typeof value==='string'?redact(value):Array.isArray(value)?value.map(clean):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,clean(v)])):value;const safe=clean(event);record.events.push({...safe,at:new Date().toISOString()});return this.update(record); }
  async list(kind,root) {
    await this.queue;const names=await fs.readdir(this.directory).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    const records=await Promise.all(names.filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).map(n=>this.get(n.slice(0,-5))));
    return records.filter(r=>(!kind||r.kind===kind)&&(root===undefined||!r.root||r.root===root)).map(r=>({...r,state:r.state==='running'&&!this.active.has(r.id)?'interrupted':r.state})).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  }
}
module.exports={ExecutionStore,validId,redact};

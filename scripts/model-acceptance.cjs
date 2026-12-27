/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const path=require('node:path');
const {modelAcceptance}=require('../src/core/model-acceptance.cjs'),{ExecutionStore}=require('../src/core/execution-store.cjs');
const args=process.argv.slice(2),value=name=>{const index=args.indexOf('--'+name);return index<0?undefined:args[index+1];};
const model=value('model');if(!model){console.error('Usage: node scripts/model-acceptance.cjs --provider ollama --base http://127.0.0.1:11434 --model MODEL');process.exit(2);}
const directory=path.resolve(value('directory')||path.join(__dirname,'..','artifacts','model-acceptance')),controller=new AbortController();process.on('SIGINT',()=>controller.abort());
modelAcceptance({provider:value('provider')||'ollama',base:value('base')||'http://127.0.0.1:11434',apiKey:process.env.STUDIO_MODEL_API_KEY||'',model,locale:value('locale')||'zh-CN'},{directory:path.join(directory,'fixtures'),store:new ExecutionStore(path.join(directory,'records')),signal:controller.signal,onEvent:event=>{if(event.type==='acceptance-check')console.log((event.passed?'PASS ':'FAIL ')+event.name);if(event.type==='computer-tool-start')console.log(event.tool+' '+event.action);}}).then(record=>{console.log(JSON.stringify({id:record.id,state:record.state,model:record.model,checks:record.checks.map(({events,...c})=>c)},null,2));process.exitCode=record.state==='passed'?0:1;}).catch(error=>{console.error(error.message);process.exitCode=1;});

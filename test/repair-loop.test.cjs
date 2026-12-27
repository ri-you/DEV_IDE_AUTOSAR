/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test=require('node:test'),assert=require('node:assert/strict');
const {verifyAndRepair}=require('../src/core/repair-loop.cjs');
const check={command:'npm',args:['test']};
const failed={command:'npm test',exitCode:1,output:'main.c:2: error: undeclared symbol'};
test('repairs failures with reviewed changes and reruns the original checks',async()=>{
 let fixed=false, approvals=0, proposals=0;const executions=[];
 const result=await verifyAndRepair({commands:[check],execute:async spec=>{executions.push(spec);return fixed?{exitCode:0}:failed;},scan:async()=>{},propose:async()=>{proposals++;return {changes:[{path:'main.c'}],verification:[]};},approve:async()=>{approvals++;return true;},apply:async()=>{fixed=true;}});
 assert.equal(result.status,'passed');assert.equal(result.repairs,1);assert.equal(approvals,1);assert.equal(proposals,1);assert.deepEqual(executions,[check,check]);
});
test('stops repeated compiler errors, declined changes, execution failure, and repair limits',async()=>{
 const base={commands:[check],execute:async()=>failed,scan:async()=>{},propose:async()=>({changes:[{path:'main.c'}]}),approve:async()=>true,apply:async()=>{}};
 assert.equal((await verifyAndRepair(base)).status,'repeated-error');
 assert.equal((await verifyAndRepair({...base,approve:async()=>false})).status,'declined');
 assert.equal((await verifyAndRepair({...base,maxRepairs:0})).status,'failed');
 assert.equal((await verifyAndRepair({...base,execute:async()=>({...failed,timedOut:true})})).status,'execution-stopped');
 assert.equal((await verifyAndRepair({...base,propose:async()=>null})).status,'no-fix');
});
test('cancellation after approval does not write a patch',async()=>{
 const controller=new AbortController();let applied=false;
 await assert.rejects(verifyAndRepair({commands:[check],signal:controller.signal,execute:async()=>failed,scan:async()=>{},propose:async()=>({changes:[{}]}),approve:async()=>{controller.abort();return true;},apply:async()=>{applied=true;}}));
 assert.equal(applied,false);
});

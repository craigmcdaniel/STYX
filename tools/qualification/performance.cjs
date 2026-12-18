'use strict';
const {performance}=require('node:perf_hooks');
const {SequentialCoordinator}=require('../../bridge/orchestration/coordinator.cjs');
const {plan,gateway}=require('../../tests/fixtures/synthetic-orchestration.cjs');
const {CardModel}=(()=>{const x=require('../../dist/resources.js');return {CardModel:x};})();
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {DuckDBInstance}=require('@duckdb/node-api');
(async()=>{
 const metrics={};const measure=async(name,fn)=>{const t=performance.now();const v=await fn();metrics[name+'_ms']=+(performance.now()-t).toFixed(3);return v;};
 const cpu=process.cpuUsage(),rss=process.memoryUsage().rss;
 await measure('cold_module_startup',()=>{const p=spawnSync(process.execPath,['-e',"require('./bridge/orchestration/planner.cjs')"],{cwd:path.resolve(__dirname,'../..'),timeout:30000});if(p.status!==0)throw Error('startup failed');});
 const snapshot=await measure('snapshot_load',()=>JSON.parse(fs.readFileSync(path.join(__dirname,'../../samples/full.json'),'utf8')));
 const {connectStdio}=require('../../bridge/styx-client.cjs');
 await measure('provider_discovery',async()=>{
   const client=await connectStdio({command:process.execPath,args:[path.join(__dirname,'../../tests/qualification/fixtures/mcp-server.cjs'),'normal'],approvedTools:['add'],timeout:1500});
   try{if(client.tools.length!==1)throw Error('discovery failed');}finally{client.close();}
 });
 const p=await measure('plan',()=>plan());
 const g=gateway(),e=new SequentialCoordinator({gateway:g,completedLimit:10});
 await measure('50_simulated_runs',async()=>{for(let i=0;i<50;i++){const r=e.start(p,{idempotencyKey:'qual-'+i});const s=await e.wait(r.run.runId);if(s.run.status!=='succeeded')throw Error('run failed');}});
 const last=e.start(p,{idempotencyKey:'qual-49'});await e.wait(last.run.runId);
 await measure('1000_poll_reads',()=>{for(let i=0;i<1000;i++)e.get(last.run.runId);});
 await measure('history_reads',()=>{for(let i=0;i<100;i++)e.getEvents(e.start(p,{idempotencyKey:'qual-49'}).run.runId);});
 await measure('resource_calculation',()=>CardModel.calculate(snapshot));
 const db=await DuckDBInstance.create(':memory:'),c=await db.connect();
 try{await measure('duckdb_query',()=>c.runAndReadAll('SELECT sum(i) FROM range(100000) t(i)'));}finally{c.closeSync();db.closeSync();}
 const used=process.cpuUsage(cpu);metrics.cpu_ms=(used.user+used.system)/1000;
 metrics.rss_start_bytes=rss;metrics.rss_end_bytes=process.memoryUsage().rss;
 metrics.synthetic_invocations=g.calls.filter(x=>x[0]==='invoke').length;
 if(metrics.synthetic_invocations!==100)throw Error('unexpected dispatch count');
 console.log(JSON.stringify(metrics));
})().catch(e=>{console.error(e.message);process.exitCode=1;});

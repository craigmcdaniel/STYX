'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),{webcrypto}=require('node:crypto');
const native=require('../tools/browser-workflow-entry.cjs');
test('browser bundle preserves planner identity and executes only simulation',async()=>{
 const ctx=vm.createContext({crypto:webcrypto,TextEncoder,TextDecoder,performance,setTimeout,clearTimeout,AbortController});
 vm.runInContext('globalThis.structuredClone=v=>JSON.parse(JSON.stringify(v))',ctx);
 vm.runInContext(fs.readFileSync('dist/workflow-engine.js','utf8'),ctx);
 const expected=native.createPlan(native.examples()[1],{capabilities:native.catalog}).plan;
 const actual=vm.runInContext('JSON.stringify(StyxWorkflow.createPlan(StyxWorkflow.examples()[1],{capabilities:StyxWorkflow.catalog}).plan)',ctx);
 assert.deepEqual(JSON.parse(actual),expected);
 const result=await vm.runInContext(`(async()=>{
   const w=StyxWorkflow,e=new w.SequentialCoordinator({gateway:w.createSimulation()});
   const p=w.createPlan(w.examples()[1],{capabilities:w.catalog}).plan;
   const id=e.start(p,{idempotencyKey:'browser-test'}).run.runId;
   const s=await e.wait(id);return JSON.stringify(s);
 })()`,ctx);
 const s=JSON.parse(result);assert.equal(s.run.status,'succeeded');
 assert.equal(s.receipts.length,3);assert.ok(s.receipts.every(r=>r.source==='simulation'));
});

test('browser UUID helper falls back to cryptographic bytes without native randomUUID',()=>{
 const random={getRandomValues(bytes){bytes.fill(0xab);return bytes;}};
 const ctx=vm.createContext({crypto:random,Uint8Array,globalThis:null});
 ctx.globalThis=ctx;
 vm.runInContext(fs.readFileSync('dist/uuid.js','utf8'),ctx);
 const value=vm.runInContext('globalThis.styxRandomUUID()',ctx);
 assert.match(value,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
test('browser UUID helper fails closed when secure randomness is unavailable',()=>{
 const ctx=vm.createContext({crypto:{},Uint8Array,globalThis:null});
 ctx.globalThis=ctx;
 vm.runInContext(fs.readFileSync('dist/uuid.js','utf8'),ctx);
 assert.throws(()=>vm.runInContext('globalThis.styxRandomUUID()',ctx),/Cryptographically secure random IDs are unavailable/);
});

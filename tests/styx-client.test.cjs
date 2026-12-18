'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {connect}=require('../bridge/styx-client.cjs');
test('real stdio MCP initialization, discovery and local allowlist',async()=>{
 const s=await connect({host:'127.0.0.1'});
 try{
  assert.equal(s.info.protocolVersion,'2025-06-18');
  assert.deepEqual(s.tools.map(t=>t.name),['relay_sources','relay_minute']);
  await assert.rejects(s.call('unknown'),/Unapproved/);
  await assert.rejects(s.call('relay_minute',{group:'invalid'}),/Invalid argument/);
  await assert.rejects(s.call('relay_sources',{query:'invalid'}),/Unknown argument/);
 }finally{s.close();}
});

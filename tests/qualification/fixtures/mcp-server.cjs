'use strict';
// Disposable JSON-RPC fixture. Never connects to a provider or network.
const readline = require('node:readline');
const mode = process.argv[2] || 'normal';
const tool = {name:'add',description:'Synthetic addition',annotations:{readOnlyHint:true},
  inputSchema:{type:'object',properties:{a:{type:'integer'},b:{type:'integer'}},required:['a','b'],additionalProperties:false}};
const send = (id,result) => process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n');
readline.createInterface({input:process.stdin}).on('line',line=>{
  const m=JSON.parse(line);
  if(m.method==='initialize') return send(m.id,{protocolVersion:'2025-06-18',capabilities:{tools:{}}});
  if(m.method==='tools/list') return send(m.id,{tools:mode==='duplicate'?[tool,tool]:[mode==='boolean'?
    {...tool,inputSchema:{type:'object',properties:{a:{type:'boolean'}},required:['a']}}:tool]});
  if(m.method!=='tools/call') return;
  if(mode==='hang') return;
  if(mode==='disconnect') return process.exit(2);
  if(mode==='malformed') return process.stdout.write('{broken\n');
  if(mode==='oversize') return send(m.id,{content:[{type:'text',text:'x'.repeat(1100000)}]});
  if(mode==='error') return send(m.id,{isError:true,content:[{type:'text',text:'synthetic error'}]});
  const {a,b}=m.params.arguments;
  send(m.id,{structuredContent:{result:a+b},content:[{type:'text',text:String(a+b)}]});
});

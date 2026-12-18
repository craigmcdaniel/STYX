'use strict';
const { spawn } = require('node:child_process');
const MAX_RESPONSE_BYTES=1024*1024;
const path = require('node:path');
async function connectStdio({command,args=[],env,approvedTools=[],timeout=30000}) {
  if(!path.isAbsolute(command)||!Array.isArray(args)||args.some(a=>typeof a!=='string'))throw Error('Approved absolute executable and argument array required');
  const child=spawn(command,args,{env,shell:false,stdio:['pipe','pipe','pipe'],windowsHide:true});
  const pending=new Map(); let id=0, closed=false;
  child.stderr.resume();
  function close(reason='Session closed') {
    if(closed)return; closed=true;
    for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error(reason));}
    pending.clear(); child.stdin.destroy(); child.kill();
  }
  child.on('error',()=>close('MCP process failed'));
  child.on('exit',()=>close('MCP process exited'));
  child.stdin.on('error',()=>close('MCP transport failed'));
  // Bound each newline-delimited frame before decoding or parsing it.
  let parts=[],size=0;
  const decoder=new TextDecoder('utf-8',{fatal:true});
  function receive(frame) {
    let msg; try{msg=JSON.parse(decoder.decode(frame))}catch{close('Invalid MCP response');return;}
    if(!msg||typeof msg!=='object'||msg.jsonrpc!=='2.0'||!pending.has(msg.id))return;
    const p=pending.get(msg.id);pending.delete(msg.id);clearTimeout(p.timer);
    if(msg.error)p.reject(Error(msg.error.message||'MCP error'));else p.resolve(msg.result);
  }
  child.stdout.on('data',chunk=>{
    let start=0;
    while(start<chunk.length&&!closed){
      const end=chunk.indexOf(10,start),stop=end<0?chunk.length:end;
      const part=chunk.subarray(start,stop);
      size+=part.length;
      if(size>MAX_RESPONSE_BYTES){parts=[];close('MCP response exceeds limit');return;}
      parts.push(part);
      if(end<0)return;
      const frame=Buffer.concat(parts,size);parts=[];size=0;
      receive(frame);start=end+1;
    }
  });
  child.stdout.on('error',()=>close('MCP transport failed'));
  function request(method,params={}) {
    if(closed)return Promise.reject(Error('MCP disconnected'));
    return new Promise((resolve,reject)=>{
      const n=++id;
      const timer=setTimeout(()=>close('MCP request timed out'),timeout);
      pending.set(n,{resolve,reject,timer});
      child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');
    });
  }
  try {
    const info=await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'styx',version:require('../package.json').version}});
    if(info?.protocolVersion!=='2025-06-18'||!info.capabilities?.tools)throw Error('Unsupported MCP negotiation');
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    const listed=await request('tools/list');
    if(!Array.isArray(listed?.tools)||listed.nextCursor)throw Error('Unsupported tool listing');
    const approved=new Set(approvedTools);
    const tools=listed.tools;
    if(tools.some(t=>!t||typeof t.name!=='string'||t.inputSchema?.type!=='object')||new Set(tools.map(t=>t.name)).size!==tools.length)throw Error('Invalid tool listing');
    return {info,tools,close,connected:()=>!closed,async refreshTools(){
      const result=await request('tools/list');
      if(!Array.isArray(result?.tools)||result.nextCursor||
        result.tools.some(t=>!t||typeof t.name!=='string'||t.inputSchema?.type!=='object')||
        new Set(result.tools.map(t=>t.name)).size!==result.tools.length)throw Error('Invalid tool listing');
      tools.splice(0,tools.length,...result.tools);
      return tools;
    },async call(name,args={}){
      const t=tools.find(x=>x.name===name);
      if(!t||!approved.has(name)||t.annotations?.readOnlyHint!==true||!args||typeof args!=='object'||Array.isArray(args))throw Error('Unapproved tool or arguments');
      const properties=t.inputSchema.properties||{};
      for(const k of t.inputSchema.required||[])if(!Object.hasOwn(args,k))throw Error('Missing argument: '+k);
      for(const [k,v] of Object.entries(args)){
        if(!Object.hasOwn(properties,k))throw Error('Unknown argument');
        const s=properties[k];
        if(!['integer','string'].includes(s.type))throw Error('Unsupported argument schema');
        if(s.type==='integer'&&!Number.isSafeInteger(v)||s.type==='string'&&typeof v!=='string'||s.enum&&!s.enum.includes(v))throw Error('Invalid argument: '+k);
      }
      return request('tools/call',{name,arguments:args});
    }};
  } catch(e){close();throw e;}
}
async function connect({host='127.0.0.1',timeout=30000}={}){
  if(!/^[A-Za-z0-9.-]+$/.test(host))throw Error('Invalid configured host');
  return connectStdio({command:process.execPath,args:[path.join(__dirname,'../relay.cjs'),'--host',host,'--stdio'],approvedTools:['relay_sources','relay_minute'],timeout});
}
module.exports={connect,connectStdio};
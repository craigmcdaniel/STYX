'use strict';
// Discovery only. OAuth credentials remain in this process, never in the registry.
const {randomBytes}=require('node:crypto');
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const endpoint='https://mcp.desktopcommander.app/mcp';
const origin=new URL(endpoint).origin;
const redirectUrl='http://127.0.0.1:8787/styx/oauth/callback';
function createRemote({fetcher=globalThis.fetch,callback=redirectUrl}={}){
 let transport,client,info,tokens,verifier,authorizationUrl,nonce,registration,started=0,connected=false,tools=[];
 const safeFetch=(input,init={})=>{
  const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(u.origin!==origin||u.username||u.password)throw Error('Remote origin not approved');
  return fetcher(input,{...init,redirect:'error'});
 };
 const auth={
  redirectUrl:callback,
  clientMetadata:{client_name:'STYX local discovery',redirect_uris:[callback],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none',scope:'mcp:tools'},
  state:()=>nonce,
  clientInformation:()=>registration,saveClientInformation:v=>{registration=v;},
  tokens:()=>tokens,saveTokens:v=>{tokens=v;},
  saveCodeVerifier:v=>{verifier=v;},codeVerifier:()=>verifier,
  redirectToAuthorization:u=>{if(u.origin!==origin)throw Error('Unexpected authorization origin');authorizationUrl=u.toString();},
  invalidateCredentials:scope=>{if(scope==='all'||scope==='tokens')tokens=undefined;if(scope==='all'||scope==='client')registration=undefined;if(scope==='all'||scope==='verifier')verifier=undefined;}
 };
 async function cleanup(){connected=false;tools=[];try{await client?.close();}catch{}client=undefined;transport=undefined;}
 function make(){transport=new StreamableHTTPClientTransport(new URL(endpoint),{authProvider:auth,fetch:safeFetch,redirectPolicy:'same-origin'});client=new Client({name:'styx',version:require('../package.json').version},{capabilities:{}});client.onclose=()=>{connected=false;};}
 async function discover(){
  await client.connect(transport,{timeout:15000});
  const seen=new Set();let cursor;const result=[];
  do{
   const page=await client.listTools(cursor?{cursor}:{},{timeout:15000});
   for(const tool of page.tools){if(seen.has(tool.name)||result.length>=500)throw Error('Invalid or excessive tool catalog');seen.add(tool.name);result.push({name:tool.name,description:tool.description||'',inputSchema:tool.inputSchema});}
   if(page.nextCursor===cursor&&cursor)throw Error('Repeated cursor');
   cursor=page.nextCursor;
  }while(cursor);
  info={server:client.getServerVersion(),protocol:'Streamable HTTP'};tools=result;connected=true;authorizationUrl=undefined;nonce=undefined;verifier=undefined;
 }
 return {
  get tools(){return tools;},get info(){return info;},connected:()=>connected,
  async begin(){await cleanup();tokens=undefined;verifier=undefined;nonce=randomBytes(32).toString('hex');started=Date.now();authorizationUrl=undefined;make();
   try{await discover();return {connected:true};}catch(e){if(authorizationUrl)return {authorizationUrl};await cleanup();throw Error('Remote connection failed');}
  },
  async finish(code,state){if(!nonce||state!==nonce||Date.now()-started>300000||!code||typeof code!=='string')throw Error('Invalid or expired OAuth callback');
   nonce=undefined;authorizationUrl=undefined;
   try{await transport.finishAuth(code);await cleanup();make();await discover();return {connected:true};}catch(e){await cleanup();tokens=undefined;throw Error('Remote authorization or discovery failed');}
  },
  async close(){nonce=undefined;authorizationUrl=undefined;verifier=undefined;try{if(connected)await transport.terminateSession();}catch{}await cleanup();tokens=undefined;}
 };
}
module.exports={createRemote,endpoint};

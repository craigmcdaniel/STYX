const fs=require('node:fs'),path=require('node:path'),esbuild=require('esbuild');
const schema=fs.readFileSync('research/styx-1.5/workflow.schema.json','utf8');
const Ajv=require('ajv/dist/2020').default,formats=require('ajv-formats'),standalone=require('ajv/dist/standalone').default;
const ajv=new Ajv({allErrors:true,strict:true,strictRequired:false,code:{source:true}});formats(ajv,['date-time','uuid']);
const validator=standalone(ajv,ajv.compile(JSON.parse(schema)));
const plugin={name:'browser-contracts',setup(b){
 b.onResolve({filter:/^styx-validator$/},()=>({path:'validator',namespace:'shim'}));
 b.onResolve({filter:/restricted-adapter\.cjs$/},()=>({path:'restricted',namespace:'shim'}));
 b.onResolve({filter:/^node:(crypto|util|perf_hooks)$/},a=>({path:a.path.slice(5),namespace:'shim'}));
 b.onLoad({filter:/.*/,namespace:'shim'},a=>{
  if(a.path==='validator')return {contents:validator,resolveDir:process.cwd()};
  if(a.path==='restricted')return {contents:'exports.isRestrictedCoordinatorAdapter=()=>false;'};
  if(a.path==='crypto')return {contents:"module.exports=require('./tools/browser-crypto.cjs')",resolveDir:process.cwd()};
  if(a.path==='util')return {contents:'exports.types={isProxy:()=>false,isMap:v=>v instanceof Map,isPromise:v=>v instanceof Promise};'};
  return {contents:'exports.performance=globalThis.performance;'};
 });
 b.onLoad({filter:/contracts\.cjs$/},a=>{
  let s=fs.readFileSync(a.path,'utf8');
  s=s.replace("const Ajv2020 = require('ajv/dist/2020').default;",'').replace("const addFormats = require('ajv-formats');",'');
  s=s.replace("const fs = require('node:fs');",'').replace("const path = require('node:path');",'');
  const start=s.indexOf('const SCHEMA_PATH ='),end=s.indexOf('const ajv =',start);
  if(start<0||end<0)throw Error('Contract loader changed');
  s=s.slice(0,start)+'const schema = '+schema+';\n'+s.slice(end);
  const a1=s.indexOf('const ajv ='),a2=s.indexOf('const SAFE_INTEGER',a1);
  s=s.slice(0,a1)+"const validateShape=require('styx-validator');\n"+s.slice(a2);
  return {contents:s,loader:'js',resolveDir:path.dirname(a.path)};
 });
}};
const css=fs.readFileSync('dist/relay.css','utf8'),marker='/* Workflow workspace */',pos=css.indexOf(marker);
if(pos<0)throw Error('Workflow style marker missing');
fs.writeFileSync('dist/relay.css',css.slice(0,pos)+fs.readFileSync('tools/workflow-style.css','utf8').trimStart());
esbuild.build({entryPoints:['tools/browser-workflow-entry.cjs'],bundle:true,platform:'browser',format:'iife',globalName:'StyxWorkflow',
 inject:['tools/browser-globals.mjs'],plugins:[plugin],outfile:'dist/workflow-engine.js',minify:true,legalComments:'inline'}).catch(e=>{console.error(e);process.exitCode=1;});

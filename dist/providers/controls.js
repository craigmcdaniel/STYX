'use strict';
(function(root){
 function fields(schema){
  if(!schema||schema.type!=='object'||schema.anyOf||schema.oneOf||schema.allOf||schema.$ref)return null;
  const props=schema.properties||{},required=schema.required||[];
  if(!Array.isArray(required)||required.some(k=>!Object.hasOwn(props,k)))return null;
  const out=[];
  for(const [name,p] of Object.entries(props)){
   if(!p||!['integer','string'].includes(p.type)||p.$ref||p.anyOf||p.oneOf||p.allOf)return null;
   if(p.enum&&(!Array.isArray(p.enum)||p.enum.some(v=>p.type==='integer'?!Number.isSafeInteger(v):typeof v!=='string')))return null;
   out.push({name,type:p.type,required:required.includes(name),description:p.description||'',choices:p.enum||null});
  }
  return out;
 }
 function argumentsFrom(fields,values){
  const result=Object.create(null);
  for(const f of fields){
   const raw=values[f.name];
   if(raw===undefined||raw===''){if(f.required)throw Error('Required: '+f.name);continue;}
   const v=f.type==='integer'?Number(raw):raw;
   if(f.type==='integer'&&(!/^-?\d+$/.test(String(raw))||!Number.isSafeInteger(v)))throw Error('Expected safe integer: '+f.name);
   if(f.type==='string'&&typeof v!=='string')throw Error('Expected string: '+f.name);
   if(f.choices&&!f.choices.includes(v))throw Error('Invalid choice: '+f.name);
   result[f.name]=v;
  }
  return result;
 }
 function executable(t){return t.providerId==='python-example'&&t.transport==='stdio'&&t.approved===true&&['add','system_status'].includes(t.name);}
 const api={fields,argumentsFrom,executable};
 if(typeof module==='object'&&module.exports)module.exports=api;else root.StyxControls=api;
})(globalThis);

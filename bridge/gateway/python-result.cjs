'use strict';
const { snapshotData, canonicalJSON } = require('../reservations/ledger.cjs');
const { createHash } = require('node:crypto');
function fail(code) { throw Error(code); }
function keys(obj, allowed, required = []) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) ||
      Object.keys(obj).some(k => !allowed.includes(k)) || required.some(k => !Object.hasOwn(obj,k)))
    fail('UNSUPPORTED_SCHEMA');
}
function scalarObject(schema, expected) {
  keys(schema,['type','title','properties','required','additionalProperties'],['type','properties']);
  if (schema.type !== 'object' || (schema.additionalProperties !== undefined && schema.additionalProperties !== false) ||
      (schema.title !== undefined && typeof schema.title !== 'string')) fail('UNSUPPORTED_SCHEMA');
  if (!schema.properties || typeof schema.properties!=='object' || Array.isArray(schema.properties) ||
      (schema.required!==undefined && (!Array.isArray(schema.required) || schema.required.some(k=>typeof k!=='string')))) fail('UNSUPPORTED_SCHEMA');
  const names=Object.keys(schema.properties).sort(), wanted=Object.keys(expected).sort();
  if (canonicalJSON(names)!==canonicalJSON(wanted) ||
      canonicalJSON([...(schema.required || [])].sort())!==canonicalJSON(wanted)) fail('UNSUPPORTED_SCHEMA');
  for (const k of names) {
    const p=schema.properties[k];
    keys(p,['type','title'],['type']);
    if(p.type!==expected[k] || (p.title!==undefined && typeof p.title!=='string')) fail('UNSUPPORTED_SCHEMA');
  }
}
function descriptor(tool) {
  const t=snapshotData(tool);
  if (!['add','system_status'].includes(t.name) || t.annotations?.readOnlyHint!==true) fail('UNAPPROVED_TOOL');
  scalarObject(t.inputSchema,t.name==='add'?{a:'integer',b:'integer'}:{});
  scalarObject(t.outputSchema,{result:t.name==='add'?'integer':'string'});
  return 's-'+createHash('sha256').update(canonicalJSON([t.inputSchema,t.outputSchema])).digest('hex');
}
function argumentsFor(name, input) {
  const a=snapshotData(input);
  keys(a,name==='add'?['a','b']:[],name==='add'?['a','b']:[]);
  if (name==='add' && (!Number.isSafeInteger(a.a)||!Number.isSafeInteger(a.b))) fail('INVALID_ARGUMENTS');
  if (!['add','system_status'].includes(name)) fail('UNAPPROVED_TOOL');
  return a;
}
function normalize(name, raw) {
  const r=snapshotData(raw);
  keys(r,['content','structuredContent','isError'],['content','isError']);
  if (typeof r.isError!=='boolean' || !Array.isArray(r.content) || r.content.length!==1)
    fail('INVALID_RESULT');
  const block=r.content[0]; keys(block,['type','text'],['type','text']);
  if (block.type!=='text' || typeof block.text!=='string') fail('INVALID_RESULT');
  if (r.isError) {
    if (r.structuredContent!==undefined) fail('INVALID_RESULT');
    return Object.freeze({outcome:'provider_error',raw:r});
  }
  const sc=r.structuredContent;
  keys(sc,['result'],['result']);
  const value=sc.result;
  if (name==='add') {
    if (!Number.isSafeInteger(value) || block.text!==String(value)) fail('INVALID_RESULT');
  } else if (name==='system_status') {
    if (typeof value!=='string' || block.text!==value) fail('INVALID_RESULT');
  } else fail('UNAPPROVED_TOOL');
  return Object.freeze({outcome:'success',value,raw:r});
}
module.exports={descriptor,argumentsFor,normalize};

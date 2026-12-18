'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fields,argumentsFrom,executable}=require('../dist/providers/controls.js');
test('schema controls generate required integer fields and reject invalid values',()=>{
 const f=fields({type:'object',properties:{a:{type:'integer'},b:{type:'integer'}},required:['a','b']});
 assert.equal(f.length,2);assert.ok(f.every(x=>x.required));
 assert.deepEqual({...argumentsFrom(f,{a:'19',b:'23'})},{a:19,b:23});
 assert.throws(()=>argumentsFrom(f,{a:'19'}),/Required/);
 assert.throws(()=>argumentsFrom(f,{a:'1.5',b:'2'}),/integer/);
 assert.throws(()=>argumentsFrom(f,{a:'9007199254740992',b:'2'}),/integer/);
 assert.equal(fields({type:'object',properties:{x:{type:'array'}}}),null);
 assert.deepEqual(fields({type:'object'}),[]);
});
test('enum controls and explicit execution boundary',()=>{
 const f=fields({type:'object',properties:{group:{type:'string',enum:['all','quiet']}}});
 assert.equal(argumentsFrom(f,{group:'quiet'}).group,'quiet');
 assert.throws(()=>argumentsFrom(f,{group:'invalid'}),/Invalid choice/);
 const t={providerId:'python-example',transport:'stdio',name:'add',approved:true};
 assert.equal(executable(t),true);
 assert.equal(executable({...t,approved:false}),false);
 assert.equal(executable({...t,providerId:'desktop-commander',transport:'http'}),false);
 assert.equal(executable({...t,providerId:'relay'}),false);
 assert.equal(executable({...t,name:'unknown'}),false);
});

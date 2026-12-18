'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {catalog}=require('../dist/providers/catalog.js');
const providers=[
 {id:'relay',name:'Relay Reader',transport:'stdio',status:'Connected',discoveredTools:[{name:'relay_sources',description:'Read telemetry source health',inputSchema:{type:'object'},approved:true}]},
 {id:'python-example',name:'Python Example',transport:'stdio',status:'Connected',discoveredTools:[{name:'add',description:'Add two integers',inputSchema:{properties:{a:{type:'integer'},b:{type:'integer'}}},approved:true}]},
 {id:'desktop-commander',name:'Desktop Commander',transport:'http',status:'Connected',discoveredTools:[{name:'list_devices',description:'List connected devices',inputSchema:{type:'object'},approved:false},{name:'read_file',description:'Read a file on a device',inputSchema:{properties:{path:{type:'string'}}},approved:false}]},
 {id:'offline',name:'Offline',status:'Disconnected',discoveredTools:[{name:'list_devices',approved:true}]}
];
test('catalog searches names, descriptions, providers and schemas without mutation',()=>{
 const before=JSON.stringify(providers);
 assert.equal(catalog(providers).length,4);
 assert.deepEqual(catalog(providers,{query:'LIST DEVICES'}).map(t=>t.name),['list_devices']);
 assert.deepEqual(catalog(providers,{query:'integer'}).map(t=>t.name),['add']);
 assert.deepEqual(catalog(providers,{query:'telemetry'}).map(t=>t.name),['relay_sources']);
 assert.equal(catalog(providers,{query:'desktop commander'}).length,2);
 assert.equal(catalog(providers,{query:'read_file'}).length,1);
 assert.equal(catalog(providers,{query:'not found'}).length,0);
 assert.equal(JSON.stringify(providers),before);
});
test('provider and approval filters compose and disconnected capabilities are excluded',()=>{
 assert.equal(catalog(providers,{provider:'desktop-commander',approval:'approved'}).length,0);
 assert.equal(catalog(providers,{provider:'desktop-commander',approval:'unapproved'}).length,2);
 assert.equal(catalog(providers,{approval:'approved'}).length,2);
 assert.equal(catalog(providers,{provider:'offline'}).length,0);
});

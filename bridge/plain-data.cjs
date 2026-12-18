'use strict';
const {types}=require('node:util');
const forbidden=new Set(['__proto__','prototype','constructor']);
function snapshotData(input) {
  let count=0;
  function copy(v,depth) {
    if(++count>1024||depth>8)throw Error('INVALID_DATA');
    if(v===null||typeof v==='boolean'||(typeof v==='string'&&v.length<=4096))return v;
    if(typeof v==='number'&&Number.isFinite(v)&&(!Number.isInteger(v)||Number.isSafeInteger(v)))return v;
    if(!v||typeof v!=='object'||types.isProxy(v))throw Error('INVALID_DATA');
    const array=Array.isArray(v),proto=Object.getPrototypeOf(v);
    if(array?proto!==Array.prototype:proto!==Object.prototype&&proto!==null)throw Error('INVALID_DATA');
    const keys=Reflect.ownKeys(v),out=array?[]:Object.create(null);
    if(array&&keys.length!==v.length+1)throw Error('INVALID_DATA');
    for(const k of keys) {
      if(array&&k==='length')continue;
      const d=Object.getOwnPropertyDescriptor(v,k);
      if(typeof k!=='string'||k.length>128||forbidden.has(k)||!d||!d.enumerable||
        !Object.hasOwn(d,'value')||(array&&(!/^(0|[1-9]\d*)$/.test(k)||Number(k)>=v.length)))
        throw Error('INVALID_DATA');
      Object.defineProperty(out,k,{value:copy(d.value,depth+1),enumerable:true});
    }
    return Object.freeze(out);
  }
  const result=copy(input,0);
  if(Buffer.byteLength(JSON.stringify(result))>65536)throw Error('INVALID_DATA');
  return result;
}
module.exports={snapshotData};

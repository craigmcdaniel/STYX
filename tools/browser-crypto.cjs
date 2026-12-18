const {sha256}=require('@noble/hashes/sha256');
const {sha1}=require('@noble/hashes/sha1');
class Buffer extends Uint8Array {
 static from(v,enc){if(typeof v==='string'){if(enc==='hex')return new Buffer(v.match(/../g).map(x=>parseInt(x,16)));return new Buffer(new TextEncoder().encode(v));}return new Buffer(v);}
 static concat(parts){const b=new Buffer(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){b.set(p,i);i+=p.length;}return b;}
 static byteLength(s){return new TextEncoder().encode(s).length;}
 toString(enc){if(enc==='hex')return Array.from(this,x=>x.toString(16).padStart(2,'0')).join('');return new TextDecoder().decode(this);}
}
function createHash(name){let parts=[];return {update(v){parts.push(Buffer.from(v));return this;},digest(enc){const b=Buffer.from((name==='sha1'?sha1:sha256)(Buffer.concat(parts)));return enc==='hex'?b.toString('hex'):b;}};}
function randomUUID(){const c=globalThis.crypto;if(c&&typeof c.randomUUID==='function')return c.randomUUID();if(!c||typeof c.getRandomValues!=='function')throw new Error('Cryptographically secure random IDs are unavailable in this browser.');const b=c.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const h=Buffer.from(b).toString('hex');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');}
module.exports={createHash,randomUUID,Buffer};

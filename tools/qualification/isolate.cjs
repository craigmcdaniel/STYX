'use strict';
// Qualification-only listener instrumentation. Never imported by the application.
if(process.env.STYX_QUAL_ISOLATED!=='1')throw Error('Qualification isolation required');
const http=require('node:http');
const original=http.Server.prototype.listen;
http.Server.prototype.listen=function(port,host,...rest){
 if(port!==8787||host!=='127.0.0.1')throw Error('Unexpected listen target');
 this.once('listening',()=>console.log('STYX_QUAL_PORT='+this.address().port));
 process.stdin.setEncoding('utf8');
 process.stdin.on('data',s=>{if(s.trim()==='QUAL_SHUTDOWN')this.close(()=>process.exit(0));});
 return original.call(this,0,'127.0.0.1',...rest);
};

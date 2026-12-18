'use strict';
const {connect}=require('../bridge/styx-client.cjs');
(async()=>{
 const session=await connect();
 try{
  console.log(JSON.stringify({server:session.info.serverInfo,protocol:session.info.protocolVersion,tools:session.tools},null,2));
  const name=process.argv[2];
  if(name){
   const args=name==='relay_minute'?{group:'quiet',end:Math.floor(Date.now()/60000)*60000-60000}:{};
   const result=await session.call(name,args);
   console.log(JSON.stringify({tool:name,isError:!!result.isError,content:result.content},null,2));
   if(result.isError)process.exitCode=1;
  }
 }finally{session.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1});

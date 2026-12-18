'use strict';
// Pure, deterministic catalog search. Never invokes a provider.
(function(root){
 function words(value){return String(value??'').toLowerCase().replace(/[_-]/g,' ').trim();}
 function catalog(providers,{query='',provider='all',approval='all'}={}){
  const terms=words(query).split(/\s+/).filter(Boolean);
  const rows=[];
  for(const p of providers){
   if(p.status!=='Connected'||(provider!=='all'&&p.id!==provider))continue;
   for(const t of p.discoveredTools||[]){
    if(approval==='approved'&&!t.approved||approval==='unapproved'&&t.approved)continue;
    const name=words(t.name),desc=words(t.description),source=words(p.name+' '+p.id),schema=words(JSON.stringify(t.inputSchema||{}));
    const hay=[name,desc,source,schema].join(' ');
    if(!terms.every(term=>hay.includes(term)))continue;
    const score=terms.reduce((n,term)=>n+(name.includes(term)?8:0)+(desc.includes(term)?4:0)+(source.includes(term)?2:0)+(schema.includes(term)?1:0),0);
    rows.push({providerId:p.id,providerName:p.name,transport:p.transport,name:t.name,description:t.description,inputSchema:t.inputSchema,approved:!!t.approved,score});
   }
  }
  return rows.sort((a,b)=>b.score-a.score||a.providerName.localeCompare(b.providerName)||a.name.localeCompare(b.name));
 }
 if(typeof module==='object'&&module.exports)module.exports={catalog};else root.StyxCatalog={catalog};
})(globalThis);

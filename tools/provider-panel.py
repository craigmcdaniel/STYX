"""Generate the static demo from the same local provider UI, without network transport."""
from pathlib import Path
import json,re
dist=Path(__file__).resolve().parent.parent/'dist'
pr=dist/'providers'
ui=(pr/'index.html').read_text(encoding='utf8').split('<main>')[1].split('</main>')[0]
style=(pr/'providers.css').read_text(encoding='utf8').replace(':root',':host').replace('body{',':host{')
code=(pr/'providers.js').read_text(encoding='utf8')
code=code[:code.index(' const demo=')]+' const demo=true;\n'+code[code.index(' const simulate='):]
code=code.replace(" if(window!==window.top)document.querySelector('header').hidden=true;",'')
code=code.replace("if(busy||(!demo&&location.origin!=='http://127.0.0.1:8787'))return;",'if(busy)return;')
code=code[:code.index('   let data;')]+"   let data;try{data=simulate(action,payload);}finally{if(action==='invoke')renderHistory(simulate().history);}\n"+code[code.index("   if(action==='invoke')return data.result;"):]
code=code[:code.index('   if(data.authorizationUrl)')]+code[code.index('   render();renderCatalog();'):]
code=code[:code.index('  if(authorizationLink)')]+code[code.index('  for(const p of records)'):]
code=code.replace("(!demo&&p.transport!=='stdio'&&!(p.id==='desktop-commander'&&p.endpoint==='https://mcp.desktopcommander.app/mcp'))||",'')
code=code[:code.index(" if(demo)api();else")]+" api();\n})();"
code=code.replace('window.addEventListener(\'pagehide\'', "window.addEventListener('pagehide'")
template='<style>'+style+'</style><main>'+ui.replace('https://example.org/mcp','Sample profile')+'</main>'
body="""function mountProviderDemo(host){
 if(host.shadowRoot)return;
 const shadow=host.attachShadow({mode:'open'});
 shadow.innerHTML="""+json.dumps(template)+""";
 const document={getElementById:id=>shadow.getElementById(id),createElement:tag=>host.ownerDocument.createElement(tag)};
"""+(pr/'demo.js').read_text(encoding='utf8')+'\n'+code+'\n}\n'
assert 'fetch(' not in body and 'https://' not in body
(dist/'provider-panel.js').write_bytes(body.encode())

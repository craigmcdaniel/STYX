const {SequentialCoordinator}=require('../bridge/orchestration/coordinator.cjs');
const {createPlan,assessExecutability}=require('../bridge/orchestration/planner.cjs');
const {canonicalJson}=require('../bridge/orchestration/contracts.cjs');
const {sha256}=require('@noble/hashes/sha256');
const {Buffer}=require('./browser-crypto.cjs');
const digest=v=>Buffer.from(sha256(new TextEncoder().encode(canonicalJson(v)))).toString('hex');
const schemas={system_status:{type:'object',properties:{},required:[],additionalProperties:false},add:{type:'object',properties:{a:{type:'integer'},b:{type:'integer'}},required:['a','b'],additionalProperties:false}};
const catalog=Object.entries(schemas).map(([toolName,inputSchema])=>({providerId:'python-example',toolName,inputSchema,enabled:true,connected:true,approved:true,readOnlyHint:true}));
function examples(){
 const cap=toolName=>({kind:'capability',schemaVersion:1,providerId:'python-example',toolName,schemaDigest:digest(schemas[toolName])});
 const literal=(target,value)=>({kind:'binding',schemaVersion:1,target,source:'literal',value});
 const base={kind:'workflow',schemaVersion:1,id:'status-sum',revision:1,name:'Status and sum',steps:[
 {kind:'step',schemaVersion:1,id:'status',capability:cap('system_status'),bindings:[],outputType:'string',assertEquals:'Online'},
 {kind:'step',schemaVersion:1,id:'sum',capability:cap('add'),bindings:[literal('a',19),literal('b',23)],condition:{kind:'condition',schemaVersion:1,stepId:'status',pointer:'',equals:'Online'},outputType:'integer',assertEquals:42}]};
 const mapped=structuredClone(base);mapped.id='mapped-sum';mapped.name='Result mapping';
 mapped.steps.push({...structuredClone(mapped.steps[1]),id:'mapped',condition:undefined,bindings:[{kind:'binding',schemaVersion:1,target:'a',source:'stepResult',stepId:'sum',pointer:''},literal('b',1)],assertEquals:43});
 delete mapped.steps[2].condition;
 return [base,mapped];
}
function createSimulation(){return {mode:'simulation',authorize:()=>({decision:'allowed',reason:'approved',policyVersion:'browser-simulation-v1'}),describe:c=>schemas[c.toolName]||null,invoke:r=>r.capability.toolName==='system_status'?'Online':r.args.a+r.args.b};}
module.exports={SequentialCoordinator,createPlan,assessExecutability,catalog,examples,createSimulation,randomUUID:require('./browser-crypto.cjs').randomUUID};

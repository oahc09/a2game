import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {HeadlessRuntime,runConformanceSuite,sha256Canonical,capabilityManifestDigest} from '../dist/index.js';
import {root,makeRegistry} from './registry.mjs';
import {createContentService} from './content-service.mjs';
import {solveButtons,playSolution} from './agent-solver.mjs';
import {publicDiagnostics} from '../generator/diagnostics.mjs';
import {checkIllegalUndo} from './check-illegal-undo.mjs';
const read=p=>JSON.parse(readFileSync(p,'utf8')),save=(p,v)=>writeFileSync(p,JSON.stringify(v,null,2)+'\n');
function error(code,message,attribution='AGENT_STRATEGY'){return Object.assign(Error(message),{code,attribution});}
/** Host-configured process, never a command from a GameSpec or provider response. No shell evaluation. */
export function callJsonProcess(command,payload,{timeoutMs=60000,maxBytes=768*1024,rawOutput=false}={}){
 if(!Array.isArray(command)||!command.length||command.some(a=>typeof a!=='string'||a.includes('\0')))throw error('A2G_E_PROVIDER_CONFIG','生成器命令必须为可执行文件及参数数组。','INFRA');
 return new Promise((accept,reject)=>{const child=spawn(command[0],command.slice(1),{cwd:root,stdio:['pipe','pipe','pipe'],shell:false,windowsHide:true,env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8'}});let size=0,stderrBytes=0,settled=false;const chunks=[],finish=(failure,value)=>{if(settled)return;settled=true;clearTimeout(timer);failure?reject(failure):accept(value);};const timer=setTimeout(()=>{child.kill();finish(error('A2G_E_PROVIDER_TIMEOUT','生成器超时。','INFRA'));},timeoutMs);child.on('error',()=>finish(error('A2G_E_PROVIDER_START','无法启动生成器进程。','INFRA')));child.stdout.on('data',chunk=>{size+=chunk.length;if(size>maxBytes){child.kill();finish(error('A2G_E_PROVIDER_SIZE','生成器输出超出字节预算。','INFRA'));}else chunks.push(chunk);});child.stderr.on('data',chunk=>stderrBytes+=chunk.length);child.stdin.on('error',()=>{});child.once('close',code=>{if(code!==0){finish(error('A2G_E_PROVIDER_EXIT',`生成器退出码 ${code}；stderr ${stderrBytes} 字节未公开。`,'INFRA'));return;}try{const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));finish(null,rawOutput?text:JSON.parse(text));}catch{finish(error('A2G_E_PROVIDER_JSON','生成器必须返回单个 UTF-8 JSON 对象。'));}});child.stdin.end(JSON.stringify(payload));});
}
export function buildAgentRequest(prompt,attempt,previous){
 if(typeof prompt!=='string'||prompt.trim().length<1||prompt.length>8000)throw error('A2G_E_AGENT_PROMPT','提示长度必须为 1–8000 字符。');
 const manifests=makeRegistry().list();return {format:'a2game-generation-request',version:1,prompt,attempt,specVersion:'0.1.0',capabilityDigest:capabilityManifestDigest(manifests),capabilities:manifests.map(m=>({id:m.id,version:m.version,kind:m.kind,description:m.description,dependencies:m.dependencies,contract:m.contract,limits:m.limits??{}})),gameSchema:read(resolve(root,'specs/v0.1/schemas/game.schema.json')),conformanceSchema:read(resolve(root,'specs/v0.1/schemas/test-suite.schema.json')),outputContract:{format:'a2game-generation-output',version:1,required:['game','conformance','provenance'],solution:'optional [{action?,value?,raw?,ticks:integer}] winning playthrough; otherwise bounded button BFS',provenance:'{kind: fixture|independent-model, model:string}; self-reported and never sufficient for G3 PASS'},constraints:{arbitraryScripts:false,maxGameBytes:256*1024,maxSolutionTicks:12000,maxSolutionSteps:256,minimumConformanceCases:2},...(previous?{previous}:{} )};
}
export async function runAgentWorkflow({prompt,command,maxAttempts=3,timeoutMs=60000,solverBudget={},directory,mechanicsDeclaration,mechanicsRequireBlockedPush=false}={}){
 if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>3||!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>60000)throw error('A2G_E_AGENT_BUDGET','无效的生成预算。','INFRA');
 try{await import('../integrations/mcp/validation.mjs');}
 catch{throw error('A2G_E_VALIDATOR_UNAVAILABLE','Node validator dependency is unavailable.','INFRA');}
 const validator=[process.execPath,resolve(root,'integrations/mcp/validation.mjs')];
 directory??=resolve(root,'reports',`agent-${new Date().toISOString().replace(/[:.]/g,'-')}-${process.pid}`);directory=resolve(directory);if(existsSync(directory))throw error('A2G_E_AGENT_OUTPUT','回执目录必须是新目录。','INFRA');mkdirSync(directory,{recursive:true});
 const toolchain=Object.fromEntries(['scripts/agent-workflow.mjs','scripts/agent-solver.mjs','integrations/mcp/validation.mjs'].map(path=>[path,createHash('sha256').update(readFileSync(resolve(root,path))).digest('hex')]));
 const service=createContentService(),attempts=[];let previous,success,provenance,terminal;
 for(let attempt=1;attempt<=maxAttempts;attempt++){
  const request=buildAgentRequest(prompt,attempt,previous),started=performance.now(),entry={attempt,status:'FAIL'};let produced;save(resolve(directory,`request-${attempt}.json`),request);
  try{const raw=await callJsonProcess(command,request,{timeoutMs,rawOutput:true});writeFileSync(resolve(directory,`output-${attempt}.raw.json`),raw);produced={raw};const parsed=await callJsonProcess([...validator,'parse'],{text:raw},{timeoutMs:8000,maxBytes:1024*1024});if(parsed.status!=='PASS')throw error('A2G_E_PROVIDER_JSON',parsed.message);const output=parsed.output;produced=output;save(resolve(directory,`output-${attempt}.json`),output);
   if(output?.format!=='a2game-generation-output'||output.version!==1||!output.game||!output.conformance||!['fixture','independent-model'].includes(output.provenance?.kind)||typeof output.provenance.model!=='string'||output.provenance.model.length>200)throw error('A2G_E_AGENT_ENVELOPE','生成器输出缺少合同字段。');
   provenance=output.provenance;entry.provenance=provenance;const receipt=await service.release(JSON.stringify(output.game));entry.release=receipt;
   const schema=await callJsonProcess([...validator,'suite'],output.conformance,{timeoutMs:8000,maxBytes:32*1024});if(schema.status!=='PASS')throw Object.assign(error('A2G_E_AGENT_CONFORMANCE_SCHEMA','Conformance Schema 校验失败。'),{diagnostics:schema.errors});
   // Coverage requirements precede execution, so locate missing declarations at /cases,
   // not a fabricated failing case/step. These IDs and hints are trusted public contract data.
   const coverage=[];
   if(output.conformance.cases.length<2)coverage.push({ruleId:'conformance.minimum-cases',expected:2,actual:output.conformance.cases.length});
   if(!output.conformance.cases.some(c=>c.steps.some(s=>s.op==='assert'&&s.path==='/flow/status'&&s.equals==='won')))coverage.push({ruleId:'conformance.win-assertion',expected:1,actual:0});
   if(!output.conformance.cases.some(c=>c.steps.some(s=>s.op==='assert'&&s.path==='/flow/status'&&['playing','lost'].includes(s.equals))))coverage.push({ruleId:'conformance.negative-assertion',expected:1,actual:0});
   if(coverage.length)throw Object.assign(error('A2G_E_AGENT_CONFORMANCE','必须包含成功及负例终局断言。'),{diagnostics:coverage.map(d=>({...d,jsonPointer:'/cases',stage:'conformance'}))});
   const conformance=await runConformanceSuite(output.conformance,output.game,makeRegistry);entry.conformance=conformance;if(conformance.status!=='PASS')throw Object.assign(error('A2G_E_AGENT_CONFORMANCE','生成的正反例未通过。'),{diagnostics:conformance.cases.filter(c=>c.status!=='PASS').flatMap(c=>(c.diagnostics??[{}]).map(d=>({...d,caseId:c.id,code:c.code,stage:'conformance'})))});
   // Optional controller policy is out-of-band, never inferred from fields or model-provided case names.
   entry.mechanics={status:'NOT_REQUESTED'};
   if(mechanicsDeclaration!==undefined){
    entry.mechanics=await checkIllegalUndo(output.game,mechanicsDeclaration,{requireBlockedPush:mechanicsRequireBlockedPush});
    save(resolve(directory,`mechanics-${attempt}.json`),entry.mechanics);
    if(entry.mechanics.status!=='PASS_REFERENCE')throw Object.assign(error('A2G_E_AGENT_MECHANICS','Explicit controller mechanics gate did not pass.'),{stage:'conformance',diagnostics:entry.mechanics.diagnostics??[]});
   }
   let solution=output.solution;if(!solution){entry.solver=solveButtons(output.game,solverBudget);if(entry.solver.status!=='SOLVED')throw error('A2G_E_AGENT_SOLVER_BUDGET','有界求解尚未找到解，不代表无解。');solution=entry.solver.solution;}
   const playability=playSolution(output.game,solution);entry.playability={status:'PASS',hash:playability.final.exactHash,ticks:playability.final.tickIndex,actionCount:playability.actionCount};
   // Replay a second Session, so authored expectations are checked without recycling the same state object.
   const repeated=playSolution(output.game,solution);if(repeated.final.exactHash!==playability.final.exactHash)throw error('A2G_E_AGENT_DETERMINISM','相同输入回放哈希不同。');
   success={game:output.game,solution,provenance,receipt,conformance,playability};save(resolve(directory,'game.json'),output.game);save(resolve(directory,'solution.json'),solution);save(resolve(directory,'debug-bundle.json'),{format:'a2game-debug-bundle',version:1,game:output.game,solution,provenance});save(resolve(directory,'playability.json'),playability);entry.status='PASS';
  }catch(e){entry.code=e.code??'A2G_E_AGENT_RUNTIME';entry.attribution=e.attribution??(e.stage==='infra'||e.code==='A2G_E_RELEASE_STALE'?'INFRA':'AGENT_STRATEGY');entry.message=String(e.message).slice(0,600);entry.stage=e.stage;entry.diagnostics=publicDiagnostics(e);previous={code:entry.code,message:entry.message,diagnostics:entry.diagnostics,...(produced?{output:produced}:{})};if(entry.attribution==='INFRA')terminal=true;}
  entry.elapsedMs=performance.now()-started;attempts.push(entry);save(resolve(directory,`attempt-${attempt}.json`),entry);if(success||terminal)break;
 }
 const summary={format:'a2game-agent-workflow',version:1,status:success?'PASS_REFERENCE':'FAIL',directory,toolchain,promptSha256:sha256Canonical(prompt),provider:{program:basename(command?.[0]??''),configurationDigest:sha256Canonical(command??[])},provenance:provenance??null,G3:'NOT_RUN',reason:'Self-reported provider identity, fixture automation and solver success do not establish independent gameplay quality/G3 acceptance.',repairCount:Math.max(0,attempts.length-1),oneShot:success&&attempts.length===1,attempts:attempts.map(({attempt,status,code,attribution,elapsedMs})=>({attempt,status,...(code?{code,attribution}:{}),elapsedMs})),quality:success?{status:'REFERENCE_ONLY',solutionLength:success.solution.length,completedTicks:success.playability.final.tickIndex,difficulty:'Uncalibrated action/Tick/search-cost proxies; no human difficulty claim'}:null};save(resolve(directory,'summary.json'),summary);return {summary,success};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const [configPath]=process.argv.slice(2);if(!configPath)throw Error('用法：node scripts/agent-workflow.mjs <本机生成器配置.json>');const config=read(resolve(configPath)),result=await runAgentWorkflow(config);console.log(JSON.stringify(result.summary,null,2));if(!result.success)process.exitCode=1;}catch(e){console.error(e.code??'A2G_E_AGENT_CONFIG',e.message);process.exitCode=1;}
}

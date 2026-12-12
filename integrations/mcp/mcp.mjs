import {versions} from '../../generator/doctor.mjs';
import {stateRoot} from '../../scripts/state-root.mjs';
/** Narrow session adapter: no caller paths, commands, credentials or implicit generation. */
import {mkdirSync,readFileSync,writeFileSync,readdirSync,statSync,renameSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {root,makeRegistry} from '../../scripts/registry.mjs';
import {hostSourceFingerprint} from '../../scripts/host-source-fingerprint.mjs';
import {buildGamePlan,generateGame,validateGameFile,testGeneratedDirectory,previewGeneratedDirectory,safePath} from '../../generator/index.mjs';
import {exportGamePackage} from '../../generator/package.mjs';
import {HeadlessRuntime} from '../../dist/index.js';
import {playSolution} from '../../scripts/agent-solver.mjs';
import {contracts,resultSchema} from './contract.mjs';
import {inspectTextReadability} from './text-readability-feedback.mjs';
import {publicDiagnostics} from '../../generator/diagnostics.mjs';
import {queryCapabilities,getPublicCapability} from '../../generator/catalog.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const fail=code=>Object.assign(Error(code),{code});
// Module scope so the hoisted ledger helpers can use it during createMcpService's
// first session write; a function-body const would be a temporal-dead-zone trap.
const TRANSIENT=new Set(['EPERM','EBUSY','EACCES']);
export function createMcpService({provider,configFile,maxCalls=0,timeoutMs=120000,previewTtlMs=120000,hostRunId=null}={}){
 if(!Number.isInteger(maxCalls)||maxCalls<0||maxCalls>30||!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>600000||!Number.isInteger(previewTtlMs)||previewTtlMs<100||previewTtlMs>300000)throw fail('A2G_MCP_CONFIG');
 if(hostRunId!==null&&(typeof hostRunId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(hostRunId)))throw fail('A2G_MCP_CONFIG');
 if(provider&&!['fixture','codex','claude','model-http','http'].includes(provider))throw fail('A2G_MCP_CONFIG');
 const state=stateRoot(),relativePath=p=>relative(state,p).replaceAll('\\','/');
 const sessionId=randomUUID(),directory=safePath(join(state,'output/mcp',sessionId));mkdirSync(directory,{recursive:true});
 const artifacts=new Map(),previews=new Map(),previewHistory=new Map(),controllers=new Set(),inFlight=new Set();let closing,active=false,closed=false,calls=0,unknownCalls=0,requests=0,sequence=0;
 const sessionRecord={format:'a2game-mcp-session',version:1,sessionId,hostRunId,implementationSha256:hostSourceFingerprint(root),createdAt:new Date().toISOString(),state:'OPEN',lastSequence:0};
 save(join(directory,'session.json'),sessionRecord);
 // Windows AV/indexer pressure makes rename/write fail transiently (EPERM/EBUSY/EACCES);
 // bounded synchronous retries keep the ledger lifecycle from collapsing an in-flight
 // call into a synchronous error, which would erase the observable STARTED phase.
 function retrySync(io){for(let attempt=0;;attempt++){try{return io();}catch(error){if(attempt>=3||!TRANSIENT.has(error.code))throw error;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10*(attempt+1));}}}
 function replace(path,value){const temporary=path+'.'+randomUUID()+'.tmp';save(temporary,value);retrySync(()=>renameSync(temporary,path));}
 function updateSession(){replace(join(directory,'session.json'),{...sessionRecord,lastSequence:sequence,state:closed?'CLOSED':'OPEN'});}
 function save(path,value){safePath(path);retrySync(()=>writeFileSync(path,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{flag:'wx'}));}
 function persistCall(result,metadata){
  quota();
  const receiptPath=join(directory,result.runId+'.receipt.json');
  save(receiptPath,result);
  replace(join(directory,result.runId+'.call.json'),{...metadata,state:'COMPLETED',completedAt:new Date().toISOString(),receiptSha256:hash(readFileSync(receiptPath)),budgetConsumed:calls,unknownCalls});
  return result;
 }
 function newArtifact(){if(artifacts.size>=32)throw fail('A2G_MCP_QUOTA');const artifactId=randomUUID(),path=safePath(join(directory,artifactId));mkdirSync(path);return {artifactId,path,status:'NOT_RUN',tested:false};}
 function seal(a){const files={};function walk(base){for(const n of readdirSync(safePath(base))){const file=safePath(join(base,n));if(statSync(file).isDirectory())walk(file);else files[relative(a.path,file).replaceAll('\\','/')]=hash(readFileSync(file));}}walk(a.path);a.files=files;artifacts.set(a.artifactId,a);return {artifactId:a.artifactId,path:relativePath(a.path),files:a.files};}
 function get(artifactId){const a=artifacts.get(artifactId);if(!a)throw fail('A2G_MCP_ARTIFACT');for(const [n,sha]of Object.entries(a.files))if(hash(readFileSync(safePath(join(a.path,n))))!==sha)throw fail('A2G_MCP_INTEGRITY');return a;}
 function quota(){let total=0;function walk(p){for(const n of readdirSync(safePath(p))){const file=safePath(join(p,n)),s=statSync(file);if(s.isDirectory())walk(file);else total+=s.size;}}walk(directory);if(total>32*1024*1024)throw fail('A2G_MCP_QUOTA');}
 async function closePreview(id,closeReason='explicit'){
  const past=previewHistory.get(id);if(past)return {...past,alreadyClosed:true};
  const p=previews.get(id);if(!p)throw fail('A2G_MCP_PREVIEW');
  if(p.closing)return {...await p.closing,alreadyClosed:true};
  clearTimeout(p.timer);p.signal.removeEventListener('abort',p.cancel);
  p.closing=(async()=>{
   const path=join(directory,id+'.lifecycle.'+randomUUID()+'.json');
   try{
    await p.session.close();
    const result={closed:true,previewId:id,closeReason,alreadyClosed:false,closedAt:new Date().toISOString(),lifecyclePath:relativePath(path)};
    save(path,{format:'a2game-preview-lifecycle',version:1,sessionId,artifactId:p.artifactId,backend:p.backend,openedAt:p.openedAt,...result});
    previewHistory.set(id,result);previews.delete(id);return result;
   }catch(error){
    save(path,{format:'a2game-preview-lifecycle',version:1,sessionId,previewId:id,artifactId:p.artifactId,backend:p.backend,openedAt:p.openedAt,closed:false,closeReason,closedAt:new Date().toISOString(),code:error.code??'A2G_MCP_PREVIEW_CLOSE'});
    throw error;
   }
  })();
  try{return await p.closing;}catch(error){p.closing=null;throw error;}
 }
 async function execute(name,args,signal){
  const registry=makeRegistry();
  if(name==='a2game.list_capabilities')return queryCapabilities(args);
  if(name==='a2game.get_capability')return {...versions,capability:getPublicCapability(args),modelCalls:0};
  if(name==='a2game.plan_game')return {plan:await buildGamePlan(args.prompt,{signal}),modelCalls:0,planner:'HOST_KEYWORD_DRAFT'};
  if(name==='a2game.generate_game'){
   if(!provider||args.provider!==provider||maxCalls-calls<args.maxAttempts)throw fail('A2G_MCP_BUDGET');
   const a=newArtifact();calls+=args.maxAttempts;let result;
   try{result=await generateGame({prompt:args.prompt,providerId:provider,configFile,mode:args.mode,outputDirectory:join(a.path,'generated'),maxAttempts:args.maxAttempts,timeoutMs,signal});calls-=args.maxAttempts-(result.generationCalls??args.maxAttempts);}catch(e){unknownCalls+=args.maxAttempts;throw e;}
   a.path=join(a.path,'generated');a.status=result.status;a.tested=result.status==='PASS_REFERENCE';
   return {status:result.status,code:result.code??null,...seal(a),generationCalls:result.generationCalls??null,fixtureCalls:result.fixtureCalls??0,provenance:result.provenance??'UNVERIFIED',budgetConsumed:calls,unknownCalls,G3:'NOT_RUN'};
  }
  if(name==='a2game.validate_game'){
   if(Boolean(args.conformanceJson)!==Boolean(args.solutionJson))throw fail('A2G_MCP_TEST_INPUTS');
   const a=newArtifact();save(join(a.path,'game.json'),args.gameJson);
   const result=await validateGameFile(join(a.path,'game.json'),{signal,timeoutMs});a.status=result.status;
   if(result.status!=='PASS_REFERENCE')return {status:'FAIL',code:result.code??'A2G_MCP_ADMISSION',diagnostics:result.diagnostics??[],modelCalls:0};
   if(args.conformanceJson){save(join(a.path,'conformance.json'),args.conformanceJson);save(join(a.path,'solution.json'),args.solutionJson);}
   return {...seal(a),modelCalls:0,G3:'NOT_RUN'};
  }
  if(name==='a2game.preview_game'&&args.action==='close'){if(!args.previewId||args.artifactId||args.backend)throw fail('A2G_MCP_ARGUMENTS');return {...await closePreview(args.previewId),modelCalls:0};}
  if(name==='a2game.preview_game'&&(!args.artifactId||!args.backend||args.previewId))throw fail('A2G_MCP_ARGUMENTS');
  const a=get(args.artifactId);
  if(name==='a2game.test_game'){
   if(!a.files['conformance.json']||!a.files['solution.json'])throw fail('A2G_MCP_TEST_INPUTS');
   const result=await testGeneratedDirectory(a.path,{signal,timeoutMs});a.tested=result.status==='PASS_REFERENCE';
   if(!a.tested)return {status:result.status,code:result.code??'A2G_MCP_TEST',diagnostics:result.diagnostics??[],modelCalls:0};
   const game=JSON.parse(readFileSync(join(a.path,'game.json'),'utf8')),solution=JSON.parse(readFileSync(join(a.path,'solution.json'),'utf8'));
   a.played=playSolution(game,solution);return {artifactId:a.artifactId,exactHash:a.played.final.exactHash,trace:a.played.trace,modelCalls:0,G3:'NOT_RUN'};
  }
  if(name==='a2game.preview_game'){
   if(previews.size>=2)throw fail('A2G_MCP_PREVIEW_QUOTA');
   const session=await previewGeneratedDirectory(a.path,{backend:args.backend,signal});
   if(session.status!=='READY')return {status:'BLOCKED',code:session.code??'A2G_MCP_SDK',modelCalls:0};
   const previewId=randomUUID(),openedAt=new Date().toISOString(),expiresAt=new Date(Date.now()+previewTtlMs).toISOString();
   const cancel=()=>{void closePreview(previewId,'cancelled').catch(()=>{});};
   const timer=setTimeout(()=>{void closePreview(previewId,'expired').catch(()=>{});},previewTtlMs);timer.unref();
   previews.set(previewId,{session,timer,signal,cancel,artifactId:a.artifactId,backend:args.backend,openedAt});
   signal.addEventListener('abort',cancel,{once:true});
   if(signal.aborted||closed){await closePreview(previewId,closed?'shutdown':'cancelled');throw fail('A2G_MCP_CANCELLED');}
   return {previewId,url:session.url,backend:args.backend,openedAt,expiresAt,expiresInMs:previewTtlMs,modelCalls:0,browserInteraction:'NOT_RUN'};
  }
  if(name==='a2game.inspect_game'){
   const game=JSON.parse(readFileSync(join(a.path,'game.json'),'utf8')),runtime=new HeadlessRuntime(game,registry);let state;
   try{runtime.start();state=runtime.observe();}finally{runtime.dispose();}
   const textReadability=args.textReadability?inspectTextReadability(args.textReadability,{artifactId:a.artifactId,gameSha256:a.files['game.json'],preview:previews.get(args.textReadability.previewId)}):undefined;
   return {...(textReadability?{textReadability}:{}),artifactId:a.artifactId,gameId:game.id,files:a.files,tested:a.tested,initialHash:state.exactHash,finalHash:a.played?.final.exactHash??null,previews:[...previews.entries()].filter(([,p])=>p.artifactId===a.artifactId).map(([previewId,p])=>({previewId,backend:p.backend})),modelCalls:0,G3:'NOT_RUN'};
  }
  if(name==='a2game.export_game'){
   if(!a.tested)throw fail('A2G_MCP_TEST_REQUIRED');
   const pack=await exportGamePackage(a.path,{signal,timeoutMs}),path=join(directory,randomUUID()+'.package.json');save(path,pack);
   return {artifactId:a.artifactId,path:relativePath(path),sha256:hash(readFileSync(path)),format:pack.format,modelCalls:0,requires:'Compatible trusted host, locked SDKs and approved resources'};
  }
  throw fail('A2G_MCP_TOOL');
 }
 return {sessionId,hostRunId,directory,stats:()=>({budgetConsumed:calls,unknownCalls,maxCalls,artifacts:artifacts.size,previews:previews.size,active,closed}),
  async call(name,input,{signal,requestErrorCode}={}){
   const runId=randomUUID();let controller,timer,abort,settled,completion;
   const metadata={format:'a2game-mcp-call',version:1,sessionId,hostRunId,sequence:++sequence,state:'STARTED',runId,tool:Object.hasOwn(contracts,name)?name:null,
    createdAt:new Date().toISOString(),argumentsSha256:null,parameters:{}};
   try{
    save(join(directory,runId+'.call.json'),metadata);updateSession();
    if(closed)throw fail('A2G_MCP_CLOSED');if(!contracts[name])throw fail('A2G_MCP_TOOL');
    if(requestErrorCode!==undefined)throw fail(['A2G_MCP_ARGUMENTS','A2G_MCP_SIZE'].includes(requestErrorCode)?requestErrorCode:'A2G_MCP_ARGUMENTS');
    if(Buffer.byteLength(JSON.stringify(input??{}))>768*1024)throw fail('A2G_MCP_SIZE');
    const args=contracts[name].schema.parse(input);
    metadata.argumentsSha256=hash(Buffer.from(JSON.stringify(args)));
    for(const key of ['artifactId','previewId','backend','action'])if(args[key]!==undefined)metadata.parameters[key]=args[key];
    replace(join(directory,runId+'.call.json'),metadata);
    if(active)throw fail('A2G_MCP_BUSY');if(++requests>256)throw fail('A2G_MCP_QUOTA');quota();
    if(signal?.aborted)throw fail('A2G_MCP_CANCELLED');controller=new AbortController();controllers.add(controller);completion=new Promise(resolve=>{settled=resolve;});inFlight.add(completion);abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>controller.abort(),timeoutMs);active=true;
    const data=await execute(name,args,controller.signal);if(data.diagnostics)data.diagnostics=publicDiagnostics(data);if(controller.signal.aborted)throw fail(signal?.aborted?'A2G_MCP_CANCELLED':'A2G_MCP_TIMEOUT');
    const result={mcpToolContractVersion:1,runId,status:data.status??'PASS_REFERENCE',diagnostics:data.code?publicDiagnostics(data):[],data};
    resultSchema.parse(result);if(Buffer.byteLength(JSON.stringify(result))>256*1024)throw fail('A2G_MCP_RESPONSE_SIZE');return persistCall(result,metadata);
   }catch(e){const code=e.name==='ZodError'?'A2G_MCP_ARGUMENTS':/^(?:A2G_|ENOENT)/.test(e.code??'')?e.code:'A2G_MCP_FAILURE';
    const result={mcpToolContractVersion:1,runId,status:['A2G_MCP_BUDGET','A2G_MCP_BUSY','A2G_MCP_CLOSED'].includes(code)?'BLOCKED':'FAIL',diagnostics:publicDiagnostics({...e,code})};
    try{return persistCall(result,metadata);}catch{result.diagnostics.push({code:'A2G_MCP_EVIDENCE',stage:'receipt',message:'本地回执未能保存；不得声明已取得原始证据。'});return result;}
   }finally{if(controller){clearTimeout(timer);controllers.delete(controller);signal?.removeEventListener('abort',abort);active=false;inFlight.delete(completion);settled();}}
  },
  close(){return closing??=(async()=>{
   closed=true;for(const c of controllers)c.abort();
   await Promise.all([...inFlight]);
   const results=await Promise.allSettled([...previews.keys()].map(id=>closePreview(id,'shutdown')));
   updateSession();
   const errors=results.filter(result=>result.status==='rejected').map(result=>result.reason);
   if(errors.length)throw new AggregateError(errors,'MCP preview shutdown failed.');
  })();}
 };
}

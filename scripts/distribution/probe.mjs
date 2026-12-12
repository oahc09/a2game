import {spawn,spawnSync} from 'node:child_process';
import {writeFileSync,readFileSync,existsSync,mkdirSync,readdirSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const mode=process.argv[2],app=process.cwd(),bin=join(app,'node_modules/.bin'),state='/state';
const record={trace:[],node:process.version},start=performance.now();
const first=()=>{record.totalToListMs=Number(process.hrtime.bigint()-BigInt(process.argv[3]))/1e6};
const saved=()=>writeFileSync('/state/first.json',JSON.stringify(record));
const read=p=>JSON.parse(readFileSync(p,'utf8'));
assert.equal(spawnSync('python3',['-V']).error.code,'ENOENT');
assert(!existsSync('.git')&&!existsSync('player')&&!existsSync('.venv'));
assert.throws(()=>writeFileSync('node_modules/no-write','x'),{code:'EROFS'});
assert(existsSync('node_modules/cannon-es')&&!existsSync('node_modules/@a2game/mcp/node_modules/cannon-es'));
assert.equal(Object.keys(process.env).filter(k=>/TOKEN|SECRET|API_KEY/.test(k)).length,0);
function cli(args,expected=0){
 const before=performance.now(),r=spawnSync(join(bin,'a2game'),[...args,'--json'],{encoding:'utf8',timeout:30000});
 assert.equal(r.status,expected,String(r.error??r.stderr)+r.stdout?.slice(0,900));
 const res=JSON.parse(r.stdout);
 record.trace.push({tool:args[0],elapsedMs:performance.now()-before,bytes:Buffer.byteLength(r.stdout),status:res.status});
 return res;
}
async function connection(command,args){
 const child=spawn(command,args,{stdio:['pipe','pipe','pipe']});
 const done=once(child,'exit');let stderr='',seq=0;
 child.stderr.on('data',d=>stderr+=d);
 const pending=new Map();
 createInterface({input:child.stdout}).on('line',line=>{
  const msg=JSON.parse(line);assert(msg.jsonrpc==='2.0'||mode==='codex');
  if(pending.has(msg.id))pending.get(msg.id)(msg);
 });
 const send=msg=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n');
 const rpc=async(method,params)=>{
  const id=++seq,begin=performance.now();
  const msg=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('timeout '+method+' '+stderr.slice(-400))),30000);
   pending.set(id,m=>{clearTimeout(timer);pending.delete(id);resolve(m)});
   send({id,method,params});
  });
  if(msg.error)throw Error(method+' '+JSON.stringify(msg.error));
  record.trace.push({tool:params.name??params.tool??method,elapsedMs:performance.now()-begin,bytes:Buffer.byteLength(JSON.stringify(msg)),status:msg.result.structuredContent?.status??'OK'});
  return msg.result;
 };
 async function close(){
  const timer=setTimeout(()=>child.kill('SIGKILL'),5000);
  child.stdin.end();const [code,signal]=await done;clearTimeout(timer);
  assert.equal(code,0,signal??stderr.slice(-600));
  record.stderrBytes=Buffer.byteLength(stderr);
 }
 return {rpc,send,close};
}
if(mode==='cli'){
 const listed=cli(['capabilities']);assert.equal(listed.status,'PASS_REFERENCE');first();record.cliListMs=performance.now()-start;record.total=listed.total;
 record.doctor=cli(['doctor']).checks;
 assert.equal(record.doctor.mcpEntry,'NOT_INSTALLED');assert.equal(record.doctor.validation,'PASS');
 const version=cli(['version','--envelope']);assert.equal(version.cliContractVersion,1);assert.equal(version.result.gameSpecVersion,'0.1.0');
 assert.equal(cli(['--version']).packageVersion,'1.0.0');assert.equal(cli(['invalid'],2).code,'A2G_GEN_ARGUMENT');saved();
}else if(mode==='stdio'){
 const {rpc,send,close}=await connection(join(bin,'a2game-mcp'),[]);
 try{
  const init=await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'local-wire-probe',version:'1'}});
  send({method:'notifications/initialized'});record.handshakeMs=performance.now()-start;
  record.protocol=init.protocolVersion;record.tools=(await rpc('tools/list',{})).tools.map(t=>t.name);
  assert.equal(record.tools.length,9);
  const call=async(name,args={},expected='PASS_REFERENCE')=>{
   const result=(await rpc('tools/call',{name:'a2game.'+name,arguments:args})).structuredContent;
   assert.equal(result.mcpToolContractVersion,1);assert.equal(result.status,expected,JSON.stringify(result).slice(0,900));
   return result;
  };
  const list=await call('list_capabilities');first();record.listMs=performance.now()-start;record.total=list.data.total;saved();
  assert.equal(list.data.modelCalls,0);
  const cap=list.data.capabilities[0];await call('get_capability',{id:cap.id,version:cap.version});
  const resources=(await rpc('resources/list',{})).resources;
  assert.equal(resources.length,6);
  for(const {uri} of resources)await rpc('resources/read',{uri});
  await call('plan_game',{prompt:'counter'});
  await call('generate_game',{prompt:'counter',provider:'fixture'},'BLOCKED');
  const {createFixture}=await import(join(app,'node_modules/@a2game/cli/generator/fixture.mjs'));
  const {game,conformance,solution}=createFixture();
  for(const [name,data] of Object.entries({game,conformance,solution}))writeFileSync('/state/'+name+'.json',JSON.stringify(data));
  const bad=JSON.stringify({...game,specVersion:'1.0.0'});
  writeFileSync('/state/bad.json',bad);
  const failure=await call('validate_game',{gameJson:bad},'FAIL');
  assert.equal(failure.diagnostics[0].jsonPointer,'/specVersion');assert(failure.diagnostics[0].repairHint);
  const submission=performance.now();
  const {artifactId,path}=(await call('validate_game',{gameJson:JSON.stringify(game),conformanceJson:JSON.stringify(conformance),solutionJson:JSON.stringify(solution)})).data;
  assert.match(path,/^output\/mcp\//);assert.deepEqual(read(join(state,path,'game.json')),game);
  await call('test_game',{artifactId});record.artifactMs=performance.now()-submission;
  assert.equal((await call('inspect_game',{artifactId})).data.tested,true);
  await call('preview_game',{artifactId,backend:'three',action:'open'},'BLOCKED');
  const exported=(await call('export_game',{artifactId})).data;
  assert.match(exported.path,/^output\/mcp\//);assert(existsSync(join(state,exported.path)));
  record.artifact=path;record.export=exported.path;
  assert.equal(cli(['capabilities']).total,record.total);
  assert.equal(cli(['validate','/state/bad.json'],1).diagnostics[0].jsonPointer,'/specVersion');
  cli(['validate','/state/game.json']);cli(['test','/state']);cli(['export-package','/state','--output','/state/pack.json']);
 }finally{await close()}
 const sessions=readdirSync('/state/output/mcp');
 record.session=read(join('/state/output/mcp',sessions[0],'session.json')).state;
 assert.equal(record.session,'CLOSED');saved();
}
if(mode==='codex'){
 const home=process.env.CODEX_HOME;mkdirSync(home,{recursive:true});
 writeFileSync(join(home,'config.toml'),'check_for_update_on_startup = false\n[analytics]\nenabled = false\n[mcp_servers.a2game]\ncommand = "/bin/node"\nargs = ["/consumer path/node_modules/@a2game/mcp/scripts/mcp-server.mjs","--max-calls","0"]\n[mcp_servers.a2game.env]\nA2GAME_STATE_DIR = "/state"\n');
 record.configMs=performance.now()-start;
 const {rpc,send,close}=await connection('/bin/codex',['app-server','--listen','stdio://']);
 try{
  const init=await rpc('initialize',{clientInfo:{name:'a2game-onboarding',version:'1.0.0'},capabilities:{experimentalApi:true}});
  send({method:'initialized'});record.userAgent=init.userAgent;
  const info=await rpc('thread/start',{cwd:app,ephemeral:true,approvalPolicy:'never',sandbox:'read-only'});
  const threadId=info.thread.id;
  const result=await rpc('mcpServerStatus/list',{threadId,serverName:'a2game'});
  const server=result.data.find(x=>x.name==='a2game');
  record.tools=Object.keys(server?.tools??{});assert.equal(record.tools.length,9,JSON.stringify(result).slice(0,250));
  record.handshakeMs=performance.now()-start-record.configMs;
  const listed=await rpc('mcpServer/tool/call',{threadId,server:'a2game',tool:'a2game.list_capabilities',arguments:{}});
  first();assert.equal(listed.structuredContent.status,'PASS_REFERENCE');record.total=listed.structuredContent.data.total;
  record.callRunId=listed.structuredContent.runId;
  writeFileSync('/state/host-response.json',JSON.stringify(listed.structuredContent));
  record.modelTurns=0;record.host='Codex app-server';saved();
 }finally{await close()}
}
if(mode==='codex'){
 const [session]=readdirSync('/state/output/mcp'),dir=join('/state/output/mcp',session);
 record.session=read(join(dir,'session.json')).state;
 assert.deepEqual(read(join(dir,record.callRunId+'.receipt.json')),read('/state/host-response.json'));
 record.hostReceiptMatch=true;
}
console.log(JSON.stringify(record));

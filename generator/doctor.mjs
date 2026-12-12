import {existsSync,readFileSync,mkdirSync,accessSync,constants} from 'node:fs';
import {resolve,join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {stateRoot} from '../scripts/state-root.mjs';
const root=resolve(import.meta.dirname,'..');
export const versions=Object.freeze({
 packageVersion:JSON.parse(readFileSync(join(root,'package.json'))).version,
 gameSpecVersion:'0.1.0',mcpToolContractVersion:1,cliContractVersion:1,
 nodeVersion:process.version,os:process.platform,arch:process.arch
});
async function handshake(entry){
 const child=spawn(process.execPath,[entry,'--max-calls','0'],{stdio:['pipe','pipe','ignore'],windowsHide:true});
 const timer=setTimeout(()=>child.kill('SIGKILL'),8000);
 let ok=false;
 child.stdin.on('error',()=>{});
 createInterface({input:child.stdout}).on('line',line=>{
  try{const msg=JSON.parse(line);ok=msg.id===1&&msg.jsonrpc==='2.0'&&msg.result?.serverInfo?.version===versions.packageVersion;}
  catch{ok=false;}
  child.stdin.end();
 });
 child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'a2game-doctor',version:versions.packageVersion}}})+'\n');
 try{return (await once(child,'close'))[0]===0&&ok;}finally{clearTimeout(timer);}
}
export async function doctor(){
 const checks={node:parseInt(process.versions.node)>=22?'PASS':'FAIL',entry:'PASS',state:'FAIL',validation:'FAIL',
  network:'NOT_RUN',packageFetch:'NOT_RUN',hostConfiguration:'UNKNOWN',mcpEntry:'NOT_INSTALLED',handshake:'NOT_RUN',
  render:existsSync(join(root,'player/vendor/sdk-provenance.json'))?'NOT_RUN':'UNAVAILABLE'};
 try{const path=stateRoot();mkdirSync(path,{recursive:true});accessSync(path,constants.W_OK);checks.state='PASS';}catch{}
 try{
  const {makeRegistry}=await import('../scripts/registry.mjs');
  const {validator}=await import('../integrations/mcp/validation.mjs');
  if(makeRegistry().list().length&&validator('game')({})===false)checks.validation='PASS';
 }catch{}
 const entry=[join(root,'scripts/mcp-server.mjs'),resolve(root,'../mcp/scripts/mcp-server.mjs')].find(existsSync);
 if(entry){
  const manifest=JSON.parse(readFileSync(resolve(entry,'../../package.json')));
  if(manifest.version!==versions.packageVersion||!['@a2game/mcp','@a2game/headless-reference'].includes(manifest.name)){
   return {status:'BLOCKED',...versions,checks:{...checks,mcpEntry:'INCOMPATIBLE'},code:'A2G_DOCTOR_VERSION',modelCalls:0};
  }
  checks.mcpEntry='PASS';checks.handshake='FAIL';
  try{if(await handshake(entry))checks.handshake='PASS';}catch{}
 }
 const blocked=Object.values(checks).includes('FAIL');
 return {status:blocked?'BLOCKED':'PASS_REFERENCE',...versions,checks,modelCalls:0,...(blocked?{code:'A2G_DOCTOR_FAILED'}:{})};
}

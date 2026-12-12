/** Linux acceptance runner. Fresh writable install, then read-only node_modules.
 * The source tree, login state, browser and Python binaries are never mounted. */
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,realpathSync,copyFileSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const pack=resolve(process.argv[2]),mode=process.argv[3]??'stdio';
assert(['stdio','codex','cli','exec'].includes(mode));
const run=mkdtempSync(join(pack,mode+'-')),work=join(run,'work');
const app='/consumer path',cache='/home/empty/cache';
const node=realpathSync(process.execPath),npm=resolve(dirname(node),'../lib/node_modules/npm');
const report={mode,os:process.platform,arch:process.arch,node:process.version,npm:JSON.parse(readFileSync(npm+'/package.json')).version,cache:'cold',started:new Date().toISOString(),usage:'UNKNOWN',usageReason:'no model turn',manualSteps:0,download:'local tarball; dependency fetch included in install',packages:{},status:'FAIL'};
mkdirSync(work);
for(const d of ['home','state','install'])mkdirSync(join(work,d));
const common=['--die-with-parent','--unshare-pid','--new-session','--proc','/proc','--dev','/dev','--tmpfs','/tmp',
 '--ro-bind','/usr/lib/x86_64-linux-gnu','/usr/lib/x86_64-linux-gnu','--ro-bind','/usr/lib64','/usr/lib64','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
 '--ro-bind',node,'/bin/node','--ro-bind','/usr/bin/env','/usr/bin/env','--ro-bind','/bin/sh','/bin/sh','--ro-bind',npm,'/npm',
 '--bind',work+'/home','/home/empty','--bind',work+'/state','/state','--clearenv','--setenv','HOME','/home/empty','--setenv','PATH','/bin:/usr/bin',
 '--setenv','A2GAME_STATE_DIR','/state','--setenv','npm_config_cache',cache,'--setenv','npm_config_update_notifier','false'];
function command(args){
 const result=spawnSync('bwrap',[...common,...args],{encoding:'utf8',timeout:300000,maxBuffer:2e6});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error([result.status,result.signal,result.stdout.slice(-1500),result.stderr.slice(-1600)].join(' '));
 return result.stdout;
}
const network=[];
for(const file of ['/etc/hosts','/etc/resolv.conf','/etc/ssl/certs/ca-certificates.crt'])network.push('--ro-bind',file,file);
if(process.env.NODE_EXTRA_CA_CERTS)network.push('--ro-bind',process.env.NODE_EXTRA_CA_CERTS,'/ca.crt','--setenv','NODE_EXTRA_CA_CERTS','/ca.crt');
if(process.env.HTTPS_PROXY){
 const u=new URL(process.env.HTTPS_PROXY);assert(!u.username&&!u.password);
 network.push('--setenv','HTTPS_PROXY',u.origin,'--setenv','npm_config_https_proxy',u.origin);
}
const tick=String(process.hrtime.bigint()),start=performance.now();
try{
 const files=[];
 for(const id of mode==='stdio'?['cli','mcp']:[mode==='codex'?'mcp':'cli']){
  const name='a2game-'+id+'-1.0.0.tgz';
  const hash=createHash('sha256').update(readFileSync(join(pack,name))).digest('hex');
  assert.equal(hash,JSON.parse(readFileSync(join(pack,'tarball-sha256.json')))[name]);
  report.packages[name]=hash;
  copyFileSync(join(pack,name),join(work,'install',name));files.push('./'+name);
 }
 writeFileSync(work+'/install/package.json','{"private":true}');
 const install=[...network,'--bind',work+'/install',app,'--chdir',app,'node','/npm/bin/npm-cli.js'];
 const flags=['--ignore-scripts','--no-audit','--no-fund','--fetch-retries=1','--fetch-timeout=20000'];
 if(mode==='exec'){
  const result=command([...install,'exec',...flags,'--yes','--package='+files[0],'--','a2game','capabilities','--json']);
  report.totalToListMs=performance.now()-start;assert.equal(JSON.parse(result).status,'PASS_REFERENCE');
 }else{
  command([...install,'install',...flags,...files]);
  report.installMs=performance.now()-start;
  const args=['--ro-bind',work+'/install',app,'--chdir',app,'--ro-bind',join(import.meta.dirname,'probe.mjs'),'/probe.mjs'];
  if(mode==='codex'){
   const bin=process.env.A2GAME_CODEX_BIN;assert(bin,'Set A2GAME_CODEX_BIN to installed executable');
   args.push('--ro-bind',bin,'/bin/codex','--setenv','CODEX_HOME','/home/empty/codex');
  }
  const result=command([...args,'node','/probe.mjs',mode,tick]);
  Object.assign(report,JSON.parse(readFileSync(work+'/state/first.json')),JSON.parse(result));
 }
 report.status='PASS';
}catch(e){report.error=e.message;process.exitCode=1;}
finally{
 report.wallMs=performance.now()-start;
 writeFileSync(run+'/receipt.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(run,JSON.stringify(report).slice(-1800));
}

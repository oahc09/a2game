/** Separate Linux developer profile. Mount real, pre-verified SDKs read-only.
 * Never mix this receipt with the no-SDK onboarding measurements. */
import assert from 'node:assert/strict';
import {cpSync,readFileSync,writeFileSync,mkdirSync,readdirSync,mkdtempSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
const read=p=>JSON.parse(readFileSync(p));
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
if(process.argv[2]==='inside'){
 const {createMcpService}=await import('/app/node_modules/@a2game/mcp/integrations/mcp/mcp.mjs');
 const {createFixture}=await import('/app/node_modules/@a2game/mcp/generator/fixture.mjs');
 const service=createMcpService();
 try{
  const call=async(name,input)=>{
   const response=await service.call('a2game.'+name,input);
   assert.equal(response.status,'PASS_REFERENCE',JSON.stringify(response));return response.data;
  };
  const {game}=createFixture();
  const {artifactId,path}=await call('validate_game',{gameJson:JSON.stringify(game)});
  assert(path.startsWith('output/mcp/'+service.sessionId+'/'));
  assert.deepEqual(read(join('/state',path,'game.json')),game);
  const previews=[];
  for(const backend of ['air','three']){
   const {previewId,url}=await call('preview_game',{action:'open',backend,artifactId});
   const r=await fetch(url);assert.equal(r.status,200);await r.arrayBuffer();
   const physics=await fetch(new URL('/player/physics/cannon-es.js',url));
   assert.equal(physics.status,200);
   assert.equal(createHash('sha256').update(new Uint8Array(await physics.arrayBuffer())).digest('hex'),read('/app/node_modules/@a2game/mcp/project/sdk-lock.json').sharedPhysics.sha256);
   const event=await call('preview_game',{action:'close',previewId});
   assert(event.lifecyclePath.startsWith('output/mcp/'+service.sessionId+'/'));
   const ledger=read(join('/state',event.lifecyclePath));assert.equal(ledger.artifactId,artifactId);assert.equal(ledger.closeReason,'explicit');
   assert.equal((await call('preview_game',{action:'close',previewId})).alreadyClosed,true);
   await assert.rejects(fetch(url));previews.push({backend,event});
  }
  console.log(JSON.stringify({path,previews}));
 }finally{await service.close()}
}else{
 const pack=resolve(process.argv[2]);
 const trial=readdirSync(pack).find(name=>name.startsWith('codex-')&&read(join(pack,name,'receipt.json')).status==='PASS');
 const out=mkdtempSync(join(pack,'lifecycle-')),work=join(out,'install');
 cpSync(join(pack,trial,'work/install'),work,{recursive:true,verbatimSymlinks:true});
 mkdirSync(join(work,'node_modules/@a2game/mcp/player/vendor'));
 const report={mode:'optional SDK mount, loopback only',render:'NOT_RUN',trial,tamper:{},packages:read(join(pack,trial,'receipt.json')).packages};
 const state=join(out,'state');mkdirSync(state);
 const args=['--die-with-parent','--unshare-pid','--proc','/proc','--dev','/dev','--ro-bind','/usr/lib/x86_64-linux-gnu','/usr/lib/x86_64-linux-gnu','--ro-bind','/usr/lib64','/usr/lib64','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
 '--ro-bind',process.execPath,'/bin/node','--ro-bind',work,'/app','--ro-bind',import.meta.filename,'/probe.mjs','--bind',state,'/state','--clearenv','--setenv','PATH','/bin','--setenv','A2GAME_STATE_DIR','/state','--chdir','/app'];
 const command=extra=>spawnSync('bwrap',[...args,...extra],{encoding:'utf8',timeout:30000});
 for(const entry of ['cannon-es.js','cannon-es.cjs.js']){
  const path='node_modules/cannon-es/dist/'+entry,file=join(out,entry);
  const original=join(work,path);writeFileSync(file,Buffer.concat([readFileSync(original),Buffer.from('\n')]));
  const r=command(['--ro-bind',file,'/app/'+path,'node','--input-type=module','-e',"import {makeRegistry} from '/app/node_modules/@a2game/mcp/scripts/registry.mjs';makeRegistry()"]);
  assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/A2G_E_INTEGRITY: Shared physics source changed/);
  report.tamper[entry]={original:hash(original),modified:hash(file),rejected:true};
 }
 const r=command(['--ro-bind',resolve('player/vendor'),'/app/node_modules/@a2game/mcp/player/vendor','node','/probe.mjs','inside']);
 assert.equal(r.status,0,r.stderr);
 Object.assign(report,JSON.parse(r.stdout),{status:'PASS',sdk:read('player/vendor/sdk-provenance.json')});
 writeFileSync(join(out,'lifecycle-receipt.json'),JSON.stringify(report,null,2)+'\n');
 console.log(out,report.status);
}

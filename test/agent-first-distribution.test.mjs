import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,mkdtempSync,mkdirSync,symlinkSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {contracts} from '../integrations/mcp/contract.mjs';
import {createMcpService} from '../integrations/mcp/mcp.mjs';
import {strictJSON} from '../integrations/mcp/validation.mjs';
import {createFixture} from '../generator/fixture.mjs';
import {readHostRunLedger} from '../scripts/host-run-ledger.mjs';
const root=resolve(import.meta.dirname,'..'),read=file=>JSON.parse(readFileSync(file));
const require=createRequire(new URL('../integrations/mcp/package.json',import.meta.url));
const Ajv=require('ajv/dist/2020.js').default;
const envelope=new Ajv().compile(read(join(root,'docs/distribution/cli-envelope.schema.json')));
const run=(args,state)=>spawnSync(process.execPath,['generator/cli.mjs',...args],{cwd:root,encoding:'utf8',env:{A2GAME_STATE_DIR:state},timeout:15000});
test('CLI contracts v1, flat compatibility, dependency diagnostics and zero-budget handshake',()=>{
 const state=mkdtempSync(join(tmpdir(),'a2game CLI '));
 assert.equal(run(['--version'],state).stdout.trim(),'1.0.0');
 for(const [args,exit] of [[['doctor'],0],[['version'],0],[['capabilities'],0],[['unknown'],2],[['--help'],0]]){
  const r=run([...args,'--envelope','--json'],state);
  assert.equal(r.status,exit,r.stderr+r.stdout);
  const body=JSON.parse(r.stdout);assert(envelope(body),JSON.stringify(envelope.errors));
  assert.equal(body.status,body.result.status);
  if(args[0]==='doctor')assert.equal(body.result.checks.handshake,'PASS');
 }
 const blocked=run(['doctor','--json'],'relative');
 assert.equal(blocked.status,3);assert.equal(JSON.parse(blocked.stdout).checks.state,'FAIL');
 const flat=JSON.parse(run(['capabilities','--json'],state).stdout);
 assert(Array.isArray(flat.capabilities));assert.equal(flat.modelCalls,0);assert(!Object.hasOwn(flat,'result'));
});
test('session artifacts and canonical ledger resolve from a separate state root',async t=>{
 const state=mkdtempSync(join(tmpdir(),'a2game ledger ')),hostRunId=randomUUID();
 const old=process.env.A2GAME_STATE_DIR;process.env.A2GAME_STATE_DIR=state;
 t.after(()=>{if(old===undefined)delete process.env.A2GAME_STATE_DIR;else process.env.A2GAME_STATE_DIR=old;});
 const service=createMcpService({hostRunId});
 try{
  const result=await service.call('a2game.validate_game',{gameJson:JSON.stringify(createFixture().game)});
  assert.equal(result.status,'PASS_REFERENCE');
  assert.equal(result.data.path,'output/mcp/'+service.sessionId+'/'+result.data.artifactId);
  assert(existsSync(join(state,result.data.path,'game.json')));
  assert(!existsSync(join(root,result.data.path)));
 }finally{await service.close()}
 assert.deepEqual(readHostRunLedger(root,hostRunId).problems,[]);
 assert.deepEqual(Object.keys(contracts),read(join(root,'docs/distribution/baseline.json')).tools);
 if(process.platform!=='win32'){
  const blocked=join(state,'unsafe');mkdirSync(blocked);symlinkSync(state,join(blocked,'output'));
  process.env.A2GAME_STATE_DIR=blocked;assert.throws(()=>createMcpService(),{code:'A2G_STATE_PATH'});
 }
});
test('strict parser compares decoded names per object without confusing escaped punctuation',()=>{
 assert.deepEqual(strictJSON('[{"k":"\\"}"},{"k":"x"}]'),[{k:'"}'},{k:'x'}]);
 for(const source of ['{"k":1,"\\u006b":2}','[{"x":1,"x":2}]','[1e400]','[NaN]'])assert.throws(()=>strictJSON(source));
});

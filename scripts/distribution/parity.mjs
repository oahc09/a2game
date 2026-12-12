/** Developer-only differential, never shipped in the tarballs. */
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {requirePython} from '../python-runtime.mjs';
import {validate,validator} from '../../integrations/mcp/validation.mjs';
import {createContentService} from '../content-service.mjs';
import {makeRegistry,spec} from '../registry.mjs';
import {createFixture} from '../../generator/fixture.mjs';
import {buildGamePlan} from '../../generator/game-plan.mjs';
const output=resolve(process.argv[2]),python=requirePython(undefined,{schema:true}),rows=[],manifests=makeRegistry().list();
mkdirSync(output,{recursive:true});
const save=(name,value)=>writeFileSync(join(output,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
function oracle(path,value){
 const result=spawnSync(python,[path],{encoding:'utf8',input:JSON.stringify(value),timeout:8000});
 assert([0,1].includes(result.status),result.stderr);
 return JSON.parse(result.stdout);
}
const catalog=oracle('scripts/preflight.py',{});assert.equal(catalog.status,'PASS');
const docs={};
for(const [kind,patterns] of Object.entries({game:['games/*.game.json'],capability:['capabilities/*.capability.json'],adapter:['adapters/*.adapter.json'],'test-suite':['tests/*.conformance.json'],'input-trace':['tests/*.input-trace.json','examples/input-traces/*.input-trace.json'],coverage:['coverage/games.json'],'coverage-result':['examples/coverage/*.receipt.json']})){
 const check=validator(kind);docs[kind]=0;
 for(const p of patterns){
  const dir=join(spec,p.slice(0,p.lastIndexOf('/'))),suffix=p.split('/').pop().replace('*','');
  for(const file of readdirSync(dir).filter(f=>f.endsWith(suffix))){
   const data=JSON.parse(readFileSync(join(dir,file)));
   assert(check(data),file+': '+JSON.stringify(check.errors?.[0]??null).slice(0,240));
   docs[kind]++;
  }
 }
}
assert.equal(Object.values(docs).reduce((a,b)=>a+b),catalog.documents);
const {game,conformance}=createFixture(),plan=(await buildGamePlan('counter')).plan;
for(const [name,kind,obj] of [
 ['strict','parse','{"key":1}'],['escaped-duplicate','parse','{"key":1,"\\u006bey":2}'],['overflow','parse','[1e400]'],['nan','parse','[NaN]'],
 ['plan','plan',plan],['contains','plan',{...plan,testIntent:['one-win','pause']}],['unique','plan',{...plan,testIntent:['one-win','one-negative','one-win']}],
 ['maxLength','plan',{...plan,gameFlow:{...plan.gameFlow,win:'a'.repeat(1001)}}],
 ['suite','suite',conformance],['cases','suite',{...conformance,cases:[]}]]){
 const input=kind==='suite'?obj:{text:typeof obj==='string'?obj:JSON.stringify(obj)};
 const prior=oracle({parse:'scripts/parse-agent-output.py',plan:'generator/validate-plan.py',suite:'scripts/validate-agent-suite.py'}[kind],input);
 rows.push({name,kind,node:validate(kind,input).status,python:prior.status});
}
async function admit(service,text){
 try{await service.release(text);return 'PASS';}catch(e){if(e.statusCode>=500)throw e;return e.code;}
}
const old=createContentService({python}),current=createContentService();
for(const [name,mutate] of [
 ['fixture',()=>{}],['revision-min',g=>g.revision=1],['revision-zero',g=>g.revision=0],['fraction',g=>g.revision=1.5],['boolean',g=>g.revision=true],
 ['version',g=>g.specVersion='1.0.0'],['required',g=>delete g.world],['additional',g=>g.extra=true],
 ['binding',g=>g.inputs.actions[0].bindings[0].config.code=42],
 ['component',g=>g.scenes[0].entities[0].components[0].config.width=2.5],
 ['state-path',g=>g.rules[0].do[0].path='/missing'],['unknown-cap',g=>g.requires.all.push({id:'org.example.unimplemented',version:'0.1.0'})],
 ['asset',g=>g.assets={bad:{type:'image',uri:'assets/bad.png'}}],['duplicate',()=>{}]]){
 const candidate=name==='component'?JSON.parse(readFileSync(join(spec,'games/grid-push.game.json'))):structuredClone(game);
 mutate(candidate);
 const text=JSON.stringify(candidate).replace(/^\{/,name==='duplicate'?'{"revision":1,':'{');
 rows.push({name,kind:'admission',node:await admit(current,text),python:await admit(old,text)});
}
const diffs=rows.filter(row=>row.node!==row.python);
save('negative-fixtures-manifest',rows.filter(row=>row.python!=='PASS'));
save('validator-parity-report',{docs,pythonPreflight:catalog,rows,diffs,scope:'matching decisions and admission codes, not messages or every possible input'});
console.log({docs,rows:rows.length,diffs});assert.equal(diffs.length,0);

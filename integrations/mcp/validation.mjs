/** Only trusted local schemas are compiled. All candidate values are data. */
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
const version=createRequire(import.meta.url)('ajv/package.json').version;
const ajv=addFormats(new Ajv2020({strictTypes:false,strictTuples:false,strictRequired:false,
 allErrors:true,ownProperties:true,verbose:true,validateSchema:true,inlineRefs:false}));
const cache=new Map();
const read=path=>JSON.parse(readFileSync(new URL('../../'+path,import.meta.url),'utf8'));
const escape=s=>s.replaceAll('~','~0').replaceAll('/','~1');
function compiled(schema){
 const key=JSON.stringify(schema);
 if(!cache.has(key))cache.set(key,ajv.compile(schema));
 return cache.get(key);
}
export function validator(name){
 return compiled(read(name==='plan'?'generator/game-plan.schema.json':'specs/v0.1/schemas/'+name+'.schema.json'));
}
// Parse first for JSON grammar. Walk only complete strings, object boundaries and
// numeric tokens to catch duplicate decoded keys and overflow before re-encoding.
export function strictJSON(text){
 if(typeof text!=='string')throw Error('JSON text required');
 const value=JSON.parse(text),objects=[];
 for(const match of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)){
  const [token,key]=match;
  if(token==='{')objects.push(new Set());
  else if(token==='}')objects.pop();
  else if(key){
   const name=JSON.parse(token.slice(0,-key.length)),seen=objects.at(-1);
   if(seen.has(name))throw Error('Duplicate JSON key');
   seen.add(name);
  }else if(token[0]!=='"'&&!Number.isFinite(Number(token)))throw Error('Non-finite JSON number');
 }
 return value;
}
function check(validate,value,errors,prefix=''){
 if(errors.length>=20||validate(value))return;
 for(const e of validate.errors){
  const missing=e.keyword==='required'?'/'+escape(e.params.missingProperty):'';
  const path=prefix+e.instancePath+missing;
  const row={pointer:path.length<=256?path:'',message:(e.message??e.keyword).slice(0,400),stage:'schema'};
  if(['type','minimum','maximum','minLength','maxLength','const'].includes(e.keyword)){
   row.expected=e.schema;
   if(e.data===null||['number','boolean'].includes(typeof e.data)||typeof e.data==='string'&&e.data.length<=80)row.actual=e.data;
  }
  errors.push(row);
  if(errors.length>=20)break;
 }
}
export function validate(kind,payload){
 let parsed;
 if(kind!=='suite'){
  try{
   if(kind==='plan'&&Buffer.byteLength(payload.text)>65536)throw Error('GamePlan size');
   parsed=strictJSON(payload.text);
  }catch(e){
   const message=e instanceof SyntaxError?'Invalid JSON':e.message.slice(0,400),errors=[{pointer:'',message}];
   return {status:'FAIL',stage:'parse',message,errors,diagnostics:errors};
  }
 }
 if(kind==='parse')return {status:'PASS',output:parsed};
 const errors=[];
 if(kind==='plan'){
  check(validator('plan'),parsed,errors);
  return {status:errors.length?'FAIL':'PASS',diagnostics:errors,plan:errors.length?null:parsed};
 }
 if(kind==='suite')check(validator('test-suite'),payload,errors);
 else if(kind==='content'){
  const {manifests,game}=payload;
  check(validator('game'),game,errors);
  const manifestValidator=validator('capability');
  manifests.forEach((m,i)=>check(manifestValidator,m,errors,'/trustedCapabilities/'+i));
  if(!errors.length){
   const index=new Map(manifests.map(m=>[m.id+'@'+m.version,m]));
   const config=(id,version,value,path)=>{
    const manifest=index.get(id+'@'+version);
    if(manifest)check(compiled(manifest.contract.configSchema),value,errors,path+'/config');
   };
   const entity=(item,path)=>item.components?.forEach((c,i)=>config(c.capability.id,c.capability.version,c.config,path+'/components/'+i));
   game.scenes.forEach((s,i)=>s.entities.forEach((e,j)=>entity(e,'/scenes/'+i+'/entities/'+j)));
   for(const [key,e] of Object.entries(game.prototypes??{}))entity(e,'/prototypes/'+escape(key));
   game.inputs.actions.forEach((a,i)=>a.bindings.forEach((b,j)=>config('a2game.input.'+b.source,'0.1.0',Object.hasOwn(b,'config')?b.config:{},'/inputs/actions/'+i+'/bindings/'+j)));
  }
 }else throw Error('Unknown validator');
 return {status:errors.length?'FAIL':'PASS',stage:'schema',errors,validator:'ajv/'+version+' Draft202012Validator (full dialect)'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let bytes=0;const chunks=[];
 for await(const chunk of process.stdin){
  if((bytes+=chunk.length)>4*1024*1024)throw Error('Validation input limit');
  chunks.push(chunk);
 }
 const result=validate(process.argv[2],JSON.parse(Buffer.concat(chunks).toString('utf8')));
 process.stdout.write(JSON.stringify(result));
}

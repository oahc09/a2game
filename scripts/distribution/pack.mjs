/** Run after npm ci in both workspaces and npm run build. No implicit downloads. */
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,readdirSync,copyFileSync,mkdirSync,lstatSync,mkdtempSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const root=resolve(import.meta.dirname,'../..');
process.chdir(root);
const read=p=>JSON.parse(readFileSync(p)),sha=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
mkdirSync('output',{recursive:true});
const out=resolve(process.argv[2]??mkdtempSync('output/pack-'));
mkdirSync(out,{recursive:true});
const save=(name,value)=>writeFileSync(join(out,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
function tree(dir,filter){
 return readdirSync(dir).sort().flatMap(n=>{
  if(['vendor','node_modules','__pycache__'].includes(n))return [];
  const f=dir+'/'+n,s=lstatSync(f);
  assert(!s.isSymbolicLink(),f);
  return s.isDirectory()?tree(f,filter):filter.test(f)?[f]:[];
 });
}
const policy=read('project/asset-policy.json');
for(const {uri,integrity,license,source} of policy.entries){
 assert(/^assets\/[\w./-]+$/.test(uri)&&!uri.includes('..')&&source&&license);
 assert.equal(sha(uri),Buffer.from(integrity.slice(7),'base64').toString('hex'));
}
const common=['LICENSE','project/asset-policy.json','project/sdk-lock.json','project/creation-library.json',
 'specs/v0.1/docs/06-Presentation-Slice-V0.1.md',...policy.entries.map(x=>x.uri),
 ...tree('dist',/\.js$/),...tree('src',/\.ts$/),...tree('generator',/\.(mjs|html|schema\.json)$/),
 ...tree('specs/v0.1/schemas',/\.schema\.json$/),...tree('specs/v0.1/capabilities',/\.capability\.json$/),
 ...tree('player',/\.(mjs|html|css)$|\/capability-index\.json$/),
 ...tree('integrations/skill/a2game',/\.(md|yaml)$|\/LICENSE$/),
 ...'registry shared-physics state-root host-source-fingerprint agent-workflow agent-solver asset-policy content-service check-illegal-undo serve turn-room-service g3-native-contract g3-browser g3-playthrough'.split(' ').map(n=>'scripts/'+n+'.mjs'),
 'integrations/mcp/validation.mjs'];
const inventory={},checks={},hashes={};
const {version,dependencies}=read('package.json'),{dependencies:transport}=read('integrations/mcp/package.json');
for(const id of ['cli','mcp']){
 const dir=join(out,id),mcp=id==='mcp',name='@a2game/'+id;
 const files=[...common,...(mcp?['scripts/mcp-server.mjs',...tree('integrations/mcp',/\.mjs$/).filter(p=>!p.endsWith('/validation.mjs')&&!p.endsWith('/client.mjs'))]:[])];
 mkdirSync(dir);
 for(const f of files){
  assert(lstatSync(f).isFile(),f);
  assert(!readFileSync(f).includes(Buffer.from(root)),f);
  mkdirSync(dirname(join(dir,f)),{recursive:true});copyFileSync(f,join(dir,f));
 }
 const pkg={name,version,type:'module',license:'MIT',exports:{},engines:{node:'>=22'},a2gameDistribution:true,
  description:'A2Game '+id+' for GameSpec 0.1.0, headless reference profile',
  ...(mcp?{mcpName:'io.github.oahc09/a2game'}:{}),
  bin:mcp?{'a2game-mcp':'scripts/mcp-server.mjs'}:{a2game:'generator/cli.mjs'},
  dependencies:{...dependencies,...(mcp?transport:{ajv:transport.ajv,'ajv-formats':transport['ajv-formats']})}};
 writeFileSync(join(dir,'package.json'),JSON.stringify(pkg,null,2)+'\n');
 const [packed]=JSON.parse(execFileSync('npm',['pack','--ignore-scripts','--json','--pack-destination',out],{cwd:dir,encoding:'utf8',maxBuffer:4e6}));
 const paths=packed.files.map(f=>f.path).sort();
 assert.deepEqual(paths,[...files,'package.json'].sort());
 assert(readFileSync(join(dir,Object.values(pkg.bin)[0]),'utf8').startsWith('#!/usr/bin/env node'));
 inventory[id]={pkg,files:paths.map(path=>({path,sha256:sha(join(dir,path))})),resources:policy.entries};
 checks[id]={status:'PASS',exactFiles:paths.length,size:packed.size,unpackedSize:packed.unpackedSize,integrity:packed.integrity};
 hashes[packed.filename]=sha(join(out,packed.filename));
}
save('package-inventory',inventory);save('pack-contents-check',checks);save('tarball-sha256',hashes);
console.log(JSON.stringify({out,checks,hashes}));

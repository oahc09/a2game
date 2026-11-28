import { readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, relative, sep } from 'node:path';
import { makeRegistry, readJson, root, spec } from './registry.mjs';
import { runConformanceSuite } from '../dist/index.js';
const suites = process.argv.slice(2);
const business=suites.length===1&&suites[0]==='--business';
const base=business?resolve(root,'games/business-complete'):spec;
const suiteFor=game=>game.replace(/game\.json$/,'conformance.json');
const businessFiles=()=>[...new Set(Object.values(readJson(resolve(root,'project/three-games-delivery.json'))).flatMap(({input})=>{
    const path=resolve(root,input);
    if(path.endsWith('.game.json'))return [suiteFor(path)];
    return readJson(path).levels.map(({game})=>suiteFor(resolve(dirname(path),game)));
}))];
const files=business?businessFiles():suites.length?suites.map(s=>resolve(process.cwd(),s)):
    readdirSync(resolve(spec,'tests')).filter(s=>s.endsWith('.conformance.json')).map(s=>resolve(spec,'tests',s));
let success=true;
const results=[];
for (const file of files) {
    const suite=readJson(file);
    const subject=resolve(dirname(file), suite.subject.file);
    const rel=relative(base,subject);
    if (rel==='..' || rel.startsWith('..'+sep) || rel.startsWith(sep) || resolve(base,rel)!==subject) throw new Error('Conformance subject escapes trusted workspace');
    const receipt=await runConformanceSuite(suite,readJson(subject),makeRegistry);
    results.push(receipt);
    console.log(`${receipt.status} ${receipt.suiteId} (${receipt.pass}/${receipt.cases.length})`);
    for (const c of receipt.cases) console.log(`  ${c.status} ${c.id} (${c.assertions} assertions, ${c.advancedTicks} ticks) ${c.error??''}`);
    if (receipt.status!=='PASS') success=false;
}
mkdirSync(resolve(root,'reports'),{recursive:true});
const receipt=business?resolve(root,'reports',`three-games-conformance-${Date.now()}.json`):resolve(root,'reports','conformance.json');
writeFileSync(receipt,JSON.stringify({generatedAt:new Date().toISOString(),runner:'a2game-headless',status:success?'PASS':'FAIL',suites:results},null,2)+'\n');
if(business)console.log(`${success?'PASS':'FAIL'} ${results.length} suites / ${results.reduce((sum,result)=>sum+result.cases.length,0)} cases · ${relative(root,receipt)}`);
if (!success) process.exitCode=1;

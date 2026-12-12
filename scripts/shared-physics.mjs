import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
// Resolve the exact import used by dist/modules/rigid3d.js, including npm hoisting.
export function sharedPhysics(){
 const lock=JSON.parse(readFileSync(new URL('../project/sdk-lock.json',import.meta.url))).sharedPhysics;
 const node=new URL(import.meta.resolve('cannon-es'));
 const runtime=createRequire(new URL('../dist/modules/rigid3d.js',import.meta.url));
 if(runtime.resolve('cannon-es')!==fileURLToPath(node))throw Error('A2G_E_INTEGRITY: Conflicting physics resolution');
 const browser=new URL('./cannon-es.js',node);
 if(lock.entry!=='node_modules/cannon-es/dist/cannon-es.js'||lock.nodeEntry!=='node_modules/cannon-es/dist/cannon-es.cjs.js')throw Error('A2G_E_INTEGRITY: Unexpected physics entries');
 for(const [url,sha] of [[node,lock.nodeSha256],[browser,lock.sha256]]){
  if(createHash('sha256').update(readFileSync(url)).digest('hex')!==sha)throw Error('A2G_E_INTEGRITY: Shared physics source changed');
 }
 return fileURLToPath(browser);
}

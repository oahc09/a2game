import {homedir} from 'node:os';
import {resolve,isAbsolute,dirname,parse,sep} from 'node:path';
import {lstatSync,readFileSync} from 'node:fs';
const root=resolve(import.meta.dirname,'..');
const installed=JSON.parse(readFileSync(resolve(root,'package.json'))).a2gameDistribution;
const invalid=()=>{throw Object.assign(Error('Choose an absolute writable A2GAME_STATE_DIR outside the installation.'),{code:'A2G_STATE_PATH'});};
export function stateRoot(workspace=root){
 const value=process.env.A2GAME_STATE_DIR??(installed?resolve(homedir(),'.a2game','state'):workspace);
 if(!isAbsolute(value)||value.split(/[\\/]/).includes('..'))invalid();
 const path=resolve(value);
 if(path===parse(path).root||installed&&(path===root||path.startsWith(root+sep)))invalid();
 for(let at=path;at!==dirname(at);at=dirname(at)){
  const info=lstatSync(at,{throwIfNoEntry:false});
  if(info&&!info.isDirectory())invalid();
 }
 for(const child of ['output','output/mcp','output/studio','output/generator','.a2game','.a2game/plan','.a2game/generator','.a2game/generator-package','.a2game/releases']){
  const info=lstatSync(resolve(path,child),{throwIfNoEntry:false});
  if(info&&!info.isDirectory())invalid();
 }
 return path;
}

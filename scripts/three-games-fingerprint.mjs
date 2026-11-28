import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';

async function files(directory){
 const entries=await readdir(directory,{withFileTypes:true});
 return (await Promise.all(entries.map(entry=>{
  const path=`${directory}/${entry.name}`;
  return entry.isDirectory()?files(path):[path];
 }))).flat();
}

export async function threeGamesFingerprint(){
 const paths=[
  ...(await Promise.all(['src','dist','player','packages/player-sdk','examples/embedded-player','specs/v0.1/capabilities'].map(files))).flat(),
  'project/sdk-lock.json','project/three-games-delivery.json',
  'package-lock.json'
 ];
 return Object.fromEntries(await Promise.all(paths.sort().map(async path=>{
  const bytes=await readFile(path);
  const source=!path.startsWith('player/vendor/')&&/\.(?:[cm]?js|ts|html|css|json|md|txt|svg)$/.test(path);
  return [path,createHash('sha256').update(source?bytes.toString('utf8').replaceAll('\r\n','\n'):bytes).digest('hex')];
 })));
}

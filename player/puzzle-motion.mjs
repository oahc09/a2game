import {projectPresentation,repeatPosition} from '../dist/presentation.js';
import {writeExisting} from '../dist/utils.js';

function puzzleConfig(definition){
  return definition.scenes.flatMap(scene=>scene.entities).flatMap(entity=>entity.components??[])
    .find(({config})=>config.settleTicksPerWave||config.traySettleTicks)?.config;
}
const interpolate=(from,to,t)=>to.map((v,i)=>from[i]+(v-from[i])*t);
function repeatMotion(definition,observation,target,path,source,destination,t,spawnOffset,hiddenSlots=[]){
  const state=structuredClone(observation.state);
  writeExisting(state,path,destination.faces);
  const repeats=definition.presentation.scene2d?.repeat??[];
  const prefix=repeats.filter(repeat=>repeat.source.state===path).map(repeat=>repeat.id+'[');
  if(!prefix.length)return target;
  const belongs=command=>prefix.some(id=>command.id.startsWith(id));
  const positions=new Map(source.ids.flatMap((id,cell)=>id<0?[]:[[id,cell]]));
  const commands=projectPresentation(definition,{...observation,state}).commands.filter(belongs).flatMap(command=>{
    const match=/^([^[]+)\[(\d+)\](.*)$/.exec(command.id);
    const [,name,index,suffix]=match,id=destination.ids[Number(index)];
    if(destination.faces[Number(index)]===-1||hiddenSlots.includes(Number(index)))return [];
    if(id<0||id===undefined)return [command];
    const repeat=repeats.find(entry=>entry.id===name),before=positions.get(id);
    const to=command.at,anchor=(snapshot,cell)=>repeatPosition(repeat,cell,repeat.indexMode==='cell'?snapshot.faces[cell]:cell);
    const from=before===undefined?spawnOffset?.(id,to)??to:
      to.map((v,axis)=>v+anchor(source,before)[axis]-anchor(destination,Number(index))[axis]);
    return [{...command,id:`${name}:piece:${id}${suffix}`,at:interpolate(from,to,t)}];
  });
  return {...target,commands:[...target.commands.filter(command=>!belongs(command)),...commands]};
}

export function createPuzzlePresentation(){
  let terminal;
  return {
    project(definition,observation,frame,{reduced=false,manual=false,now=performance.now()}={}){
      const config=puzzleConfig(definition);
      if(!config||frame.stage||reduced){terminal=undefined;return {frame,settling:false};}
      const plan=observation.events.findLast(event=>['puzzle.resolving','puzzle.tray-settling'].includes(event.type));
      if(!plan){terminal=undefined;return {frame,settling:false};}
      const finished=['won','lost'].includes(observation.flow.status);
      if(!finished)terminal=undefined;
      else if(terminal?.id!==plan.eventId)terminal={id:plan.eventId,start:now};
      const tick=observation.tickIndex+(finished&&!manual?(now-terminal.start)*definition.world.clock.tickHz/1000:0);
      const elapsed=tick-plan.tickIndex-1;
      if(elapsed<0||elapsed>=plan.payload.ticks)return {frame,settling:false};
      if(plan.type==='puzzle.tray-settling'){
        const {ids,faces,previousIds,slot,clearedSlots,cardId,reserveSlot,ticks}=plan.payload;
        const p=elapsed/ticks,fly=Math.min(1,p*1.65),clear=p<.72?[]:clearedSlots;
        const reserve=definition.presentation.scene2d?.repeat?.find(repeat=>repeat.source.state===config.statePath+'/trayTools/reserveFaces');
        const origin=reserveSlot>=0&&reserve?repeatPosition(reserve,reserveSlot):
          config.tilePointer.centers[cardId];
        // The event captures faces after insertion but before any cleared slots are masked.
        const previousFaces=faces.slice();
        previousFaces.splice(slot,1);
        return {settling:true,frame:repeatMotion(definition,observation,frame,config.statePath+'/tray',
          {ids:previousIds,faces:previousFaces},{ids,faces},fly,
          (_id,to)=>origin??to,clear)};
      }
      const wave=1+Math.floor(elapsed/config.settleTicksPerWave),part=(elapsed%config.settleTicksPerWave)/config.settleTicksPerWave;
      const current=observation.events.find(event=>event.type==='puzzle.wave-motion'&&event.tickIndex===plan.tickIndex&&event.payload.wave===wave)?.payload;
      const swap=observation.events.find(event=>event.type==='puzzle.swap-motion'&&event.tickIndex===plan.tickIndex)?.payload;
      const path=config.statePath+'/display';
      if(wave===1&&swap&&part<.25)return {settling:true,frame:repeatMotion(definition,observation,frame,path,swap.before,swap.after,part*4)};
      if(!current)return {frame,settling:true};
      if(part<.50)return {settling:true,frame:repeatMotion(definition,observation,frame,path,current.before,part<.36?current.before:current.cleared,1)};
      return {settling:true,frame:repeatMotion(definition,observation,frame,path,current.cleared,current.after,(part-.50)*2,
        (_id,[x,y])=>[x,y+.7])};
    },
    reset(){terminal=undefined;}
  };
}

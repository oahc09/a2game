import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {contracts} from '../../integrations/mcp/contract.mjs';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const read=file=>git('show','HEAD:'+file);
const save=(name,value)=>writeFileSync('docs/distribution/'+name+'.json',JSON.stringify(value,null,2)+'\n',{flag:'wx'});
save('baseline',{head:git('rev-parse','HEAD'),originMain:git('rev-parse','origin/main'),initialTrackedChanges:git('diff','HEAD','--name-only'),initialUntrackedBeforeP0:[],workspace:'fresh isolated shallow clone',node:process.version,npm:execFileSync('npm',['-v'],{encoding:'utf8'}).trim(),tools:Object.keys(contracts),mcpToolContractVersion:1,gameSpecVersion:'0.1.0',packageVersion:'1.0.0',providers:['fixture','codex','claude','model-http','http'],maxCallsDefault:0,trigger:read('integrations/skill/a2game/SKILL.md').split('\n')[2],commands:read('generator/cli.mjs').split('const help=`')[1].split('`;')[0]});
save('support-matrix',{namespace:'UNKNOWN',target:'linux-x64',packages:['linux','darwin','win32'].flatMap(os=>[22,24].map(node=>({os,node,status:'NOT_RUN'}))),hosts:['Codex','Claude Code','WorkBuddy','TRAE','Qoder'].map(host=>({host,os:'linux',node:24,version:host==='Codex'?'0.172.0-alpha.2':'UNKNOWN',status:'NOT_RUN'}))});

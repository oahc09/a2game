/** Inspect a disposable Codex project without installing into any user profile. */
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {resolve,join,dirname} from 'node:path';
import {readFileSync,writeFileSync,readdirSync,mkdtempSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
if(process.argv[2]==='inside'){
 const child=spawn('/bin/codex',['app-server','--listen','stdio://'],{stdio:['pipe','pipe','inherit']});
 const done=once(child,'exit'),lines=createInterface({input:child.stdout});
 const timer=setTimeout(()=>child.kill('SIGKILL'),15000);
 const send=payload=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...payload})+'\n');
 send({id:1,method:'initialize',params:{clientInfo:{name:'skill-probe',version:'1.0.0'}}});
 for await(const line of lines){
  const msg=JSON.parse(line);if(msg.error)throw Error('RPC '+msg.error.code);
  if(msg.id===1){send({method:'initialized'});send({id:2,method:'skills/list',params:{cwds:['/project'],forceReload:true}});}
  if(msg.id===2){
   const entry=msg.result.data[0],skill=entry.skills.find(s=>s.name==='a2game');
   console.log(JSON.stringify({method:'skills/list',host:'Codex app-server',found:Boolean(skill),enabled:skill?.enabled,scope:skill?.scope,errors:entry.errors.length,explicit:'NOT_RUN',automatic:'NOT_RUN',modelTurns:0}));
   child.stdin.end();
  }
 }
 const [code]=await done;clearTimeout(timer);assert.equal(code,0);
}else{
 const pack=resolve(process.argv[2]),out=mkdtempSync(join(pack,'skill-'));
 const source=resolve('integrations/skill/a2game'),cli=join(pack,'cli/integrations/skill/a2game'),mcp=join(pack,'mcp/integrations/skill/a2game');
 const files=readdirSync(source,{recursive:true}).filter(f=>lstatSync(join(source,f)).isFile()).sort();
 const bytes={},hashes={},links=[];
 for(const f of files){
  const data=readFileSync(join(source,f));bytes[f]=data.length;hashes[f]=createHash('sha256').update(data).digest('hex');
  for(const root of [cli,mcp,...['.agents','.trae','.codebuddy','.claude'].map(dir=>resolve(dir,'skills/a2game'))]){
   assert.deepEqual(readFileSync(join(root,f)),data);
   if(f.endsWith('.md'))for(const [,link] of data.toString().matchAll(/\]\(([^)]+)\)/g)){
    if(link.includes('://'))continue;
    const target=resolve(root,dirname(f),link.split('#')[0]);
    assert(target.startsWith(root+'/')&&lstatSync(target).isFile(),link);
    if(root===mcp)links.push({f,link});
   }
  }
 }
 const save=(name,v)=>writeFileSync(join(out,name+'.json'),JSON.stringify(v,null,2)+'\n');
 save('skill-source-map',{version:'1.0.0',source:'integrations/skill/a2game',destinations:{codex:'.agents',qoder:'.agents',claude:'.claude',trae:'.trae',workbuddy:'.codebuddy'},constraints:{triggers:'SKILL.md description + discovery.md',budgetAndRouting:'SKILL.md + workflow.md',author:'authoring.md',quality:'quality.md',diagnostics:'troubleshooting.md'},hashes});
 save('skill-size-baseline',{entry:bytes['SKILL.md'],total:Object.values(bytes).reduce((a,b)=>a+b),bytes,usage:'UNKNOWN'});
 save('skill-drift-check',{status:'PASS',copies:4,stagedPackages:2,links});
 const args=['--die-with-parent','--unshare-pid','--proc','/proc','--dev','/dev','--tmpfs','/tmp','--dir','/tmp/codex','--dir','/project','--dir','/project/.git',
 '--ro-bind','/usr/lib/x86_64-linux-gnu','/usr/lib/x86_64-linux-gnu','--ro-bind','/usr/lib64','/usr/lib64','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
 '--ro-bind',process.execPath,'/bin/node','--ro-bind',process.env.A2GAME_CODEX_BIN,'/bin/codex','--ro-bind',import.meta.filename,'/probe.mjs',
 '--ro-bind',mcp,'/project/.agents/skills/a2game','--clearenv','--setenv','HOME','/tmp','--setenv','CODEX_HOME','/tmp/codex','--setenv','PATH','/bin','--chdir','/project','node','/probe.mjs','inside'];
 const result=spawnSync('bwrap',args,{encoding:'utf8',timeout:25000});assert.equal(result.status,0,result.stderr);
 save('codex-skill-discovery',JSON.parse(result.stdout));console.log(out,result.stdout);
}

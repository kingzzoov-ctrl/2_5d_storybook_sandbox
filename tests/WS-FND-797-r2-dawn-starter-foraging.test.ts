import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { packTile } from '../shared/types/tile.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { reopenR2StarterForageLedger, reopenR2FirstToolLedger } from '../server/src/db/r2_first_tool_ledger.ts';
import { installDawnStarterForaging } from '../server/src/sim/r2_dawn_starter_foraging.ts';
import { buildDawnTownScene, DAWN_TOWN_NODES as n } from '../server/src/world/chapters/dawn_town_scene.ts';
import {
  buildDawnStarterForagingScene, DAWN_STARTER_FORAGE as sites, DAWN_STARTER_FORAGE_MAP, type DawnStarterSource,
} from '../server/src/world/chapters/dawn_starter_foraging_scene.ts';

const scope={contentKey:'storybook-r2-preview@1',mapVersion:DAWN_STARTER_FORAGE_MAP,worldSaveId:'starter-797',saveEpoch:'first'} as const;
const actors=['B','A'] as const;
const reader=(path:string)=>({mode:'read-first-tool-foraging@2' as const,exactDisposablePath:path,scope,authorizedActors:actors});
const opts=(path:string)=>({mode:'in-process-r2-dawn-starter-foraging@2' as const,
  ledger:{...reader(path),mode:'fresh-first-tool-foraging@2' as const}});
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
type Port=ReturnType<typeof installDawnStarterForaging>['seats'][number]['port'];
type Cell=readonly[number,number];
function open(path:string,readOnly=false):SqlConnection {
  type Native=Parameters<typeof nodeSqliteConnection>[0];
  const sqlite=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new(path:string,o:{readOnly:boolean})=>Native};
  return nodeSqliteConnection(new sqlite.DatabaseSync(path,{readOnly}));
}
function fixture(f:(db:SqlConnection,path:string,close:()=>void)=>void) {
  const dir=mkdtempSync(join(tmpdir(),'r2-forage-797-')), path=join(dir,'fresh-foraging.sqlite'), db=open(path);
  let closed=false;
  const close=()=>{if(!closed){closed=true;db.close();}};
  try{f(db,path,close);}finally{close();unlinkSync(path);rmdirSync(dir);}
}
function rejects(proc:()=>unknown,part:string) {
  let found=false;
  try{proc();}catch(e){found=e instanceof Error&&e.message.includes(part);}
  ok(found,'Expected '+part);
}
function view(p:Port){
  const r=p.view();
  if(r.status!=='view')throw Error('No real starter body');
  return r;
}
function walk(p:Port,...points:Cell[]){
  let {x,y}=view(p).position;
  for(const [cx,cy] of points){
    const xx=cx+.5,yy=cy+.5;
    for(let left=400;x!==xx||y!==yy;){
      if(left--<=0)throw Error('No true route to '+xx+','+yy);
      const dx=Math.sign(xx-x)*Math.min(.25,Math.abs(xx-x)),dy=dx?0:Math.sign(yy-y)*Math.min(.25,Math.abs(yy-y));
      const step=p.move(dx,dy);
      if(step.status!=='moved'||!step.position)throw Error('Actual dry road blocked at '+x+','+y);
      ({x,y}=step.position);
    }
  }
}
const gate=(p:Port)=>walk(p,n.gate,[7,12]);
const work=(p:Port)=>walk(p,[22,12],[22,5],n.workshop);
function collect(p:Port,site:DawnStarterSource){
  const r=p.gatherOwn(site);
  if(r.status!=='gathered')throw Error('No actual own forage '+site+': '+JSON.stringify(r));
  eq(r.receipt,{site,itemId:sites[site].itemId,quantity:1});
  return r.receipt;
}
function gatherAll(p:Port) {
  gate(p);
  const found=collect(p,'gate-windfall');
  eq(p.gatherOwn('gate-windfall'),{status:'replayed',receipt:found});
  eq(view(p).near.find(v=>v.site==='gate-windfall')?.available,false);
  walk(p,n.fountain,[11,12]);collect(p,'fountain-pebble');
  walk(p,n.fountain,[10,16],n.outer,[17,16]);collect(p,'outer-windfall');
  walk(p,n.outer,[10,16],n.fountain,[22,12]);collect(p,'express-pebble');
  eq(view(p).stock,{101:2,106:2,201:0});
}
const persistent=(db:SqlConnection)=>[
  db.get('SELECT count(*) AS n FROM r2_ft2_source',[])?.n,db.get('SELECT count(*) AS n FROM r2_ft2_craft',[])?.n,
];
test('FND797-1 immutable authored physical surface never modifies legacy scene; reject mismatched modes/files before writes',()=>fixture((db,path)=>{
  const old=buildDawnTownScene(), fresh=buildDawnStarterForagingScene();
  eq(fresh.tiles.filter((t,i)=>packTile(t)!==packTile(old.tiles[i]!)).length,2);
  for(const s of Object.values(sites)){
    const i=s.at[1]*old.engineSize+s.at[0];
    eq(old.tiles[i]?.obj,0);
    eq(fresh.tiles[i]?.obj,s.kind==='hand-pebble'?106:0);
  }
  rejects(()=>installDawnStarterForaging({...opts(path),mode:'old'} as never,db),'Explicit');
  rejects(()=>installDawnStarterForaging(opts(path+'-wrong'),db),'Unapproved');
  rejects(()=>installDawnStarterForaging({...opts(path),ledger:{...opts(path).ledger,authorizedActors:['A','A']}},db),'roster');
  eq(db.all('SELECT name FROM sqlite_schema',[]),[]);
  const game=installDawnStarterForaging(opts(path),db),[a]=game.seats.map(x=>x.port);
  eq(a.gatherOwn('gate-windfall'),deny('starter-source-out-of-reach'));
  eq(a.gatherOwn('tree' as DawnStarterSource),deny('unknown-own-source'));
  eq(a.craftOwn(),deny('workbench-out-of-reach'));
  eq(a.move(10,0),deny('invalid-step'));
  eq(view(a).stock,{101:0,106:0,201:0});
  eq(persistent(db),[0,0]);
  rejects(()=>installDawnStarterForaging(opts(path),db),'nonempty');
  rejects(()=>reopenR2FirstToolLedger(db,{mode:'read-first-tool-ledger@1',exactDisposablePath:path,
    scope:{...scope,mapVersion:'dawn-town-first-shift@1'},authorizedActors:actors}),'Unknown first-tool schema');
}));

test('FND797-2 two actual independent first axes from zero by branch pickups and own pebble slots; real #502 debut and reopen',()=>fixture((db,path,close)=>{
  const [a,b]=installDawnStarterForaging(opts(path),db).seats.map(x=>x.port);
  walk(a,n.gate,n.fountain,n.workshop);
  eq(a.craftOwn(),deny('missing-own-materials'));
  walk(a,n.fountain,[7,12]);gatherAll(a);
  eq(view(b).stock,{101:0,106:0,201:0});
  eq(a.craftOwn(),deny('workbench-out-of-reach'));
  work(a);
  const tool=a.craftOwn();
  eq(tool,{status:'crafted',receipt:{station:502,consumed:{101:2,106:2},itemId:201,quantity:1}});
  eq(view(a).stock,{101:0,106:0,201:1});
  if(tool.status!=='crafted')throw Error('Missing genuine #502 own receipt');
  eq(a.craftOwn(),{status:'replayed',receipt:tool.receipt});
  const forged=b.gatherOwn as (site:string,other:string)=>ReturnType<Port['gatherOwn']>;
  eq(forged('gate-windfall','A'),deny('unknown-own-source'));
  gatherAll(b);work(b);
  eq(b.craftOwn(),tool);
  eq(persistent(db),[8,2]);
  walk(a,[22,5],[22,12]);
  eq(a.gatherOwn('express-pebble').status,'replayed');
  eq(view(a).stock,{101:0,106:0,201:1});
  close();
  const ro=open(path,true);
  try{
    const [ra,rb]=reopenR2StarterForageLedger(ro,reader(path));
    eq(ra.actorId,'A');eq(rb.actorId,'B');
    const ownA=ra.readOwn(),ownB=rb.readOwn();
    eq(ownA,ownB);
    ok(ownA.status==='owned'&&ownA.gathered.length===4&&ownA.crafted?.itemId===201);
    rejects(()=>reopenR2StarterForageLedger(ro,{...reader(path),scope:{...scope,saveEpoch:'late'}}),'scope');
    rejects(()=>reopenR2StarterForageLedger(ro,{...reader(path),authorizedActors:['A']}),'scope');
  }finally{ro.close();}
}));

test('FND797-3 actual after-source rollback and real lost COMMIT response; only separate native reader recovers rightful actor',()=>fixture((db,path)=>{
  let fault:'after-source'|'lost-commit'|null=null;
  const wrapped:SqlConnection={...db,
    run(sql,p){
      const r=db.run(sql,p);
      if(fault==='after-source'&&sql.startsWith('INSERT INTO main.r2_ft2_source')){fault=null;throw Error('after real material receipt');}
      return r;
    },
    exec(sql){
      db.exec(sql);
      if(fault==='lost-commit'&&sql==='COMMIT'){fault=null;throw Error('loss after actual SQLite commit');}
    },
  };
  const [a,b]=installDawnStarterForaging(opts(path),wrapped).seats.map(x=>x.port);
  gate(a); fault='after-source';
  eq(a.gatherOwn('gate-windfall'),deny('ledger-unavailable'));
  eq(view(a).stock,{101:0,106:0,201:0});
  eq(persistent(db),[0,0]);
  fault='lost-commit';
  eq(a.gatherOwn('gate-windfall'),deny('ledger-unavailable'));
  eq(persistent(db),[1,0]);
  eq(a.view(),deny('ledger-unavailable'));
  eq(a.gatherOwn('gate-windfall'),deny('ledger-unavailable'));
  eq(b.view(),deny('ledger-unavailable'));
  rejects(()=>reopenR2StarterForageLedger(wrapped,reader(path)),'Quarantined');
  const fresh=open(path,true);
  try{
    const [ar,br]=reopenR2StarterForageLedger(fresh,reader(path));
    eq(ar.readOwn(),{status:'owned',stock:{101:1,106:0,201:0},
      gathered:[{site:'gate-windfall',itemId:101,quantity:1}],crafted:null});
    eq(br.readOwn(),{status:'owned',stock:{101:0,106:0,201:0},gathered:[],crafted:null});
  }finally{fresh.close();}
}));

test('FND797-4 unknown native commit/rollback never leaks partial actor credit; closing one seat does not consume the other’s source',()=>fixture((db,path,close)=>{
  let fault=false;
  const controller:SqlConnection={...db,exec(sql){if(fault&&(sql==='COMMIT'||sql==='ROLLBACK'))throw Error('native statement not sent');db.exec(sql);}};
  const [a,b]=installDawnStarterForaging(opts(path),controller).seats.map(x=>x.port);
  gate(a);gate(b);eq(a.close(),true);eq(a.close(),false);
  eq(a.gatherOwn('gate-windfall'),deny('seat-closed'));
  eq(a.craftOwn(),deny('seat-closed'));
  eq(a.move(.25,0),deny('seat-closed'));
  eq(a.view(),deny('seat-closed'));
  fault=true;
  eq(b.gatherOwn('gate-windfall'),deny('ledger-unavailable'));
  eq(persistent(db),[1,0]); // native session alone can see the uncommitted source
  eq(b.view(),deny('ledger-unavailable'));
  const fresh=open(path,true);
  try{
    const [ar,br]=reopenR2StarterForageLedger(fresh,reader(path));
    eq(ar.readOwn(),{status:'owned',stock:{101:0,106:0,201:0},gathered:[],crafted:null});
    eq(br.readOwn(),ar.readOwn());
    eq(persistent(fresh),[0,0]);
    close();
    eq(persistent(fresh),[0,0]);
  }finally{fresh.close();}
}));
report('WS-FND-797');

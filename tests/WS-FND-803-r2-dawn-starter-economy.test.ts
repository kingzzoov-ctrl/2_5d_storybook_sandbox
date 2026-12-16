import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { secondsToTicks } from '../shared/types/physics.ts';
import { packTile } from '../shared/types/tile.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { reopenR2StarterForageLedger } from '../server/src/db/r2_first_tool_ledger.ts';
import { installDawnStarterEconomy, installDawnStarterForaging } from '../server/src/sim/r2_dawn_starter_foraging.ts';
import { buildDawnTownScene, DAWN_TOWN_NODES as n } from '../server/src/world/chapters/dawn_town_scene.ts';
import { DAWN_STARTER_ECONOMY_MAP, DAWN_STARTER_FORAGE_MAP, buildDawnStarterEconomyScene } from '../server/src/world/chapters/dawn_starter_foraging_scene.ts';

const scope={contentKey:'storybook-r2-preview@1',mapVersion:DAWN_STARTER_ECONOMY_MAP,worldSaveId:'starter-economy-803',saveEpoch:'first'} as const;
const actors=['ren','lin'] as const;
const reader=(path:string)=>({mode:'read-first-tool-foraging@2' as const,exactDisposablePath:path,scope,authorizedActors:actors});
const opts=(path:string)=>({mode:'in-process-r2-dawn-starter-economy@1' as const,
  ledger:{...reader(path),mode:'fresh-first-tool-foraging@2' as const},
  potionProvisions:[{actorId:'ren',jam:1,bottles:0},{actorId:'lin',jam:2,bottles:2}]});
type Port=ReturnType<typeof installDawnStarterEconomy>['seats'][number]['port'];
type Cell=readonly[number,number];
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const gateBranch=[7,12] as const;
const berryVat=[12,5] as const;
const outerShoulder=[16,17] as const;
function open(path:string,readOnly=false):SqlConnection {
  type Native=Parameters<typeof nodeSqliteConnection>[0];
  const sqlite=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new(path:string,o:{readOnly:boolean})=>Native};
  return nodeSqliteConnection(new sqlite.DatabaseSync(path,{readOnly}));
}
function fixture(f:(db:SqlConnection,path:string,close:()=>void)=>void) {
  const dir=mkdtempSync(join(tmpdir(),'r2-dawn-economy-803-')), path=join(dir,'fresh-economy.sqlite'), db=open(path);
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
  if(r.status!=='view')throw Error('Missing combined scope/body: '+JSON.stringify(r));
  return r;
}
function walk(p:Port,...points:Cell[]){
  let {x,y}=view(p).position;
  for(const [cx,cy] of points){
    const xx=cx+.5,yy=cy+.5;
    for(let max=640;x!==xx||y!==yy;){
      if(max--<=0)throw Error('One living body did not reach '+xx+','+yy);
      const dx=Math.sign(xx-x)*Math.min(.25,Math.abs(xx-x)),dy=dx?0:Math.sign(yy-y)*Math.min(.25,Math.abs(yy-y));
      const step=p.move(dx,dy);
      if(step.status!=='moved'||!step.position)throw Error('Collision or missing same-world seat at '+x+','+y);
      ({x,y}=step.position);
    }
  }
}
function pick(p:Port,site:Parameters<Port['gatherOwn']>[0],itemId:101|106) {
  eq(p.gatherOwn(site),{status:'gathered',receipt:{site,itemId,quantity:1}});
}
const toVat=(p:Port)=>walk(p,n.gate,n.fountain,n.workshop,berryVat);
const toPractice=(p:Port)=>walk(p,n.workshop,n.fountain,[10,16],n.outer,outerShoulder);
const sourceCount=(db:SqlConnection)=>db.get('SELECT count(*) AS n FROM r2_ft2_source',[])?.n;

test('FND803-1 exact merged authored map and same trusted roster required; older modes do not alias this file',()=>fixture((db,path)=>{
  const before=buildDawnTownScene(), map=buildDawnStarterEconomyScene();
  eq(map.mapVersion,DAWN_STARTER_ECONOMY_MAP);
  eq(map.tiles.filter((t,i)=>packTile(t)!==packTile(before.tiles[i]!)).length,4);
  const obj=([x,y]:Cell)=>map.tiles[y*map.engineSize+x]!.obj;
  eq(([[7,11],[17,17],[11,13],[23,12],[9,4],[12,4],[15,17]] as const).map(obj),[0,0,106,106,502,505,532]);
  rejects(()=>installDawnStarterEconomy({...opts(path),potionProvisions:[{actorId:'guest',jam:2,bottles:3}]},db),'must match');
  rejects(()=>installDawnStarterEconomy({...opts(path),potionProvisions:[{actorId:'guest',jam:1,bottles:0},{actorId:'lin',jam:1,bottles:0}]},db),'must match');
  rejects(()=>installDawnStarterForaging({mode:'in-process-r2-dawn-starter-foraging@2',ledger:opts(path).ledger},db),'standalone');
  const other={...opts(path),ledger:{...opts(path).ledger,scope:{...scope,mapVersion:DAWN_STARTER_FORAGE_MAP}}} as const;
  rejects(()=>installDawnStarterEconomy(other,db),'combined');
  eq(db.all('SELECT name FROM sqlite_schema',[]),[]);
  const game=installDawnStarterEconomy(opts(path),db), [a,b]=game.seats.map(x=>x.port);
  eq(game.seats.map(x=>x.actorId),['lin','ren']); // different actual fixture provision order
  eq(view(a).potionStock,{164:2,165:2,732:0});
  eq(view(b).potionStock,{164:1,165:0,732:0});
  eq(view(a).stock,{101:0,106:0,201:0});
  eq(a.brewOwn(),deny('out-of-vat-reach'));
  eq(a.gatherOwn('gate-windfall'),deny('starter-source-out-of-reach'));
  eq(a.craftOwn(),deny('workbench-out-of-reach'));
  eq(a.choosePractice(true),deny('out-of-practice-reach'));
  eq(sourceCount(db),0);
  ok(!Object.hasOwn(game,'world')&&!Object.hasOwn(game,'room')&&!Object.hasOwn(game,'token'));
  rejects(()=>reopenR2StarterForageLedger(db,{...reader(path),scope:{...scope,mapVersion:DAWN_STARTER_FORAGE_MAP}}),'scope');
}));

test('FND803-2 walk one actor through both crafts and native HP in the same world, with en-route work and whole-seat close',()=>fixture((db,path,close)=>{
  const game=installDawnStarterEconomy(opts(path),db), [a,b]=game.seats.map(x=>x.port), initialB=view(b);
  walk(a,n.gate,gateBranch);pick(a,'gate-windfall',101);
  walk(a,n.fountain,n.workshop,berryVat);
  eq(a.brewOwn(),{status:'brewed-own',itemId:732,quantity:1,stock:{164:1,165:1,732:1}});
  eq(a.drinkOwn(),deny('hp-already-full'));
  eq(view(a).stock,{101:1,106:0,201:0});
  eq(a.gatherOwn('fountain-pebble'),deny('starter-source-out-of-reach'));
  walk(a,n.workshop,n.fountain,[11,12]);pick(a,'fountain-pebble',106);
  walk(a,n.fountain,[10,16],n.outer,outerShoulder);
  eq(a.choosePractice(true),{status:'practice-opted-in'});
  eq(a.tryPracticeOwn(),{status:'practice-hit-own',lostHp:35,hp:65,downed:false});
  pick(a,'outer-windfall',101);
  eq(view(a).position,{x:16.5,y:17.5,z:0});
  eq(view(a).health.hp,65);
  walk(a,n.outer,[10,16],n.fountain,[22,12]);pick(a,'express-pebble',106);
  eq(view(a).stock,{101:2,106:2,201:0});
  walk(a,[22,5],n.workshop);
  eq(a.craftOwn(),{status:'crafted',receipt:{station:502,consumed:{101:2,106:2},itemId:201,quantity:1}});
  const remaining=view(a);
  eq(remaining.health,{hp:65,maxHp:100,downed:false});
  eq(remaining.potionStock,{164:1,165:1,732:1});
  eq(a.drinkOwn(),{status:'drank-own',itemId:732,healed:35,hp:100,remaining:0,waitFrames:secondsToTicks(8)});
  eq(view(a).position,remaining.position);
  eq(view(a).stock,{101:0,106:0,201:1});
  eq(view(b),initialB);
  eq(a.close(),true);eq(a.close(),false);
  eq(a.view(),deny('seat-closed'));eq(a.move(.25,0),deny('seat-closed'));
  eq(a.gatherOwn('gate-windfall'),deny('seat-closed'));eq(a.craftOwn(),deny('seat-closed'));
  eq(a.brewOwn(),deny('seat-closed'));eq(a.choosePractice(true),deny('seat-closed'));
  eq(a.tryPracticeOwn(),deny('seat-closed'));eq(a.drinkOwn(),deny('seat-closed'));
  walk(b,n.gate,gateBranch);pick(b,'gate-windfall',101);toVat(b);
  eq(b.brewOwn(),deny('missing-own-ingredients'));
  eq(b.drinkOwn(),deny('no-own-potion'));
  close();
  const ro=open(path,true);
  try{
    const [first,second]=reopenR2StarterForageLedger(ro,reader(path));
    const one=first.readOwn(),two=second.readOwn();
    ok(one.status==='owned'&&two.status==='owned');
    if(one.status!=='owned'||two.status!=='owned')throw Error('Real isolated chart receipts did not reopen');
    eq(one.stock,{101:0,106:0,201:1});eq(two.stock,{101:1,106:0,201:0});
    eq(Object.keys(one),['status','stock','gathered','crafted']); // HP and potion stock are deliberately volatile
    eq(one.gathered.length,4);eq(two.gathered.length,1);
  }finally{ro.close();}
}));

test('FND803-3 downed actor at a real formerly selectable source cannot gather, craft or drink; other actor still can pick',()=>fixture((db,path)=>{
  const game=installDawnStarterEconomy(opts(path),db),[a,b]=game.seats.map(x=>x.port);
  toVat(a);eq(a.brewOwn().status,'brewed-own');toPractice(a);eq(a.choosePractice(true).status,'practice-opted-in');
  ok(view(a).near.some(x=>x.site==='outer-windfall'&&x.available));
  for(let i=0;i<3;i++){
    eq(a.tryPracticeOwn().status,'practice-hit-own');
    if(i<2)eq(game.advanceOwnFixture(secondsToTicks(.5)).status,'advanced-fixture');
  }
  eq(view(a).health,{hp:0,maxHp:100,downed:true});
  eq(a.gatherOwn('outer-windfall'),deny('actor-not-standing'));eq(a.craftOwn(),deny('actor-not-standing'));
  eq(a.drinkOwn(),deny('actor-not-standing'));eq(a.brewOwn(),deny('actor-not-standing'));
  eq(view(a).stock,{101:0,106:0,201:0});eq(view(a).potionStock,{164:1,165:1,732:1});
  eq(a.move(.25,0).status,'blocked');
  walk(b,n.gate,n.fountain,[10,16],n.outer,outerShoulder);
  pick(b,'outer-windfall',101);
  eq(view(b).health,{hp:100,maxHp:100,downed:false});
  eq(sourceCount(db),1);
}));

test('FND803-4 a real first-tool SQL failure rolls back its own stock and receipt, without changing the same body or volatile potion',()=>fixture((db,path)=>{
  let fail=false;
  const guarded:SqlConnection={...db,run(sql,args){
    const n=db.run(sql,args);
    if(fail&&sql.startsWith('INSERT INTO main.r2_ft2_source')){fail=false;throw Error('Fresh fixture fault after real receipt INSERT');}
    return n;
  }};
  const [a,b]=installDawnStarterEconomy(opts(path),guarded).seats.map(x=>x.port);
  toVat(a);eq(a.brewOwn().status,'brewed-own');
  walk(a,n.workshop,n.fountain,gateBranch);
  const prior=view(a), previousB=view(b);
  fail=true;
  eq(a.gatherOwn('gate-windfall'),deny('ledger-unavailable'));
  eq(view(a),prior);eq(view(b),previousB);eq(sourceCount(db),0);
  pick(a,'gate-windfall',101);
  eq(view(a).potionStock,prior.potionStock);eq(view(a).position,prior.position);
  eq(view(a).stock,{101:1,106:0,201:0});
}));
report('WS-FND-803');

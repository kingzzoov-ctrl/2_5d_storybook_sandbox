import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { secondsToTicks } from '../shared/types/physics.ts';
import { packTile } from "../shared/types/tile.ts";
import { CONSUMABLE_BY_ID } from '../server/src/combat/weapons.ts';
import { buildDawnTownScene, DAWN_TOWN_NODES } from '../server/src/world/chapters/dawn_town_scene.ts';
import { buildDawnBerryPotionScene, DAWN_BERRY_POTION_SITES as sites } from '../server/src/world/chapters/dawn_berry_potion_scene.ts';
import { installDawnBerryPotion, type DawnBerryPotionOptions } from '../server/src/sim/r2_dawn_berry_potion.ts';

const opts:DawnBerryPotionOptions = {
  mode:'in-process-dawn-berry-potion@1',backend:'memory',contentKey:'storybook-r2-preview@1',
  mapVersion:'dawn-town-berry-potion-study@1',worldSaveId:'dawn-potion-793',saveEpoch:'first',
  provisioned:[{actorId:'A',jam:4,bottles:4},{actorId:'B',jam:1,bottles:0}],
};
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
type Lab=ReturnType<typeof installDawnBerryPotion>;
type Port=Lab['seats'][number]['port'];
type Cell=readonly [number,number];
const n=DAWN_TOWN_NODES;
const vatStand=[12,5] as const;
const trainingStand=[15,16] as const;
const nativeCooldown=secondsToTicks(CONSUMABLE_BY_ID.get(732)!.cooldownSec);
function lab() {
  const game=installDawnBerryPotion(opts), [a,b]=game.seats.map(x=>x.port);
  return {game,a,b};
}
function view(p:Port) {
  const r=p.view();
  if (r.status!=='view') throw new Error('Missing real rehearsal body');
  return r;
}
function walk(p:Port,...points:Cell[]) {
  let {x,y}=view(p).position;
  for(const [cx,cy] of points) {
    const tx=cx+.5,ty=cy+.5;
    for(let remaining=256; x!==tx||y!==ty;){
      if(remaining--<=0)throw new Error('Actual Dawn route did not reach stand');
      const dx=Math.sign(tx-x)*Math.min(.25,Math.abs(tx-x));
      const dy=dx?0:Math.sign(ty-y)*Math.min(.25,Math.abs(ty-y));
      const moved=p.move(dx,dy);
      if(moved.status!=='moved'||!moved.position)throw new Error('Actual Dawn collision blocked walk '+x+','+y);
      ({x,y}=moved.position);
    }
  }
}
const prepFromGate=(p:Port)=>walk(p,n.gate,n.fountain,n.workshop,vatStand);
const trainFromVat=(p:Port)=>walk(p,n.workshop,n.fountain,[10,16],trainingStand);
function fails(f:()=>unknown, message:string) {
  let match=false;
  try { f(); } catch (e) { match=e instanceof Error && e.message.includes(message); }
  ok(match,message);
}

test('FND793-1 exact authored dry fixtures, no mutation of Dawn, invalid options denied before room creation',()=>{
  const old=buildDawnTownScene(),scene=buildDawnBerryPotionScene();
  for(const site of Object.values(sites)){
    const i=site.at[1]*scene.engineSize+site.at[0];
    eq(old.tiles[i]?.obj,0);
    eq(scene.tiles[i]?.obj,site.obj);
    ok(Object.isFrozen(site.at));
  }
  eq(scene.tiles.filter((t,i)=>packTile(t)!==packTile(old.tiles[i]!)).length,2);
  eq(ITEM_BY_ID.get(732)?.recipe,{164:1,165:1});
  eq(ITEM_BY_ID.get(732)?.station,505);
  for(const config of [
    {...opts,backend:'sqlite'}, {...opts,mapVersion:'dawn-town-first-shift@1'}, {...opts,worldSaveId:'remote/world'},
    {...opts,provider:'fake'}, {...opts,provisioned:[opts.provisioned[0],opts.provisioned[0]]},
    {...opts,provisioned:[{actorId:'A',jam:-1,bottles:0}]},
  ])fails(()=>installDawnBerryPotion(config as DawnBerryPotionOptions),Array.isArray(config.provisioned)&&config.provisioned!==opts.provisioned?'personal potion stock':'Explicit Dawn');
  let getter=0;
  fails(()=>installDawnBerryPotion({...opts,get provisioned(){getter++;return opts.provisioned;}}),'Explicit Dawn');
  eq(getter,0);
  const {a,game}=lab();
  eq(a.brewOwn(),deny('out-of-vat-reach'));
  eq(a.choosePractice(true),deny('out-of-practice-reach'));
  eq(a.tryPracticeOwn(),deny('opt-in-first'));
  eq(a.move(3,0),deny('invalid-step'));
  eq(game.advanceOwnFixture(NaN),deny('invalid-fixture-frames'));
  eq(game.advanceOwnFixture(nativeCooldown+1),deny('invalid-fixture-frames'));
  for(const deniedKey of ['world','load','save','inventory','grant','npc','network','launch','spawn'])ok(!Object.hasOwn(game,deniedKey));
});

test('FND793-2 physical #505 uses personal recipe exactly, full and unmatched bags do not consume',()=>{
  const {a,b}=lab();
  prepFromGate(a);prepFromGate(b);
  eq(a.drinkOwn(),deny('no-own-potion'));
  eq(a.brewOwn(),{status:'brewed-own',itemId:732,quantity:1,stock:{164:3,165:3,732:1}});
  eq(a.drinkOwn(),deny('hp-already-full'));
  const callTarget=a.drinkOwn as (id:string)=>ReturnType<Port['drinkOwn']>;
  eq(callTarget('B'),deny('unexpected-target'));
  eq(view(a).stock,{164:3,165:3,732:1});
  eq(b.brewOwn(),deny('missing-own-ingredients'));
  eq(b.drinkOwn(),deny('no-own-potion'));
  eq(view(b).stock,{164:1,165:0,732:0});
  eq(a.brewOwn().status,'brewed-own');
  eq(a.brewOwn().status,'brewed-own');
  eq(a.brewOwn(),deny('own-bag-full'));
  eq(view(a).stock,{164:1,165:1,732:3});
  eq(a.choosePractice(true),deny('out-of-practice-reach'));
  // The fixture tile really blocks its line; stand on its dry adjacent path.
  let blocked=false;
  for(let i=0;i<7;i++){const r=a.move(0,-.25);if(r.status==='blocked'){blocked=true;break;}}
  ok(blocked);
  ok(view(a).position.y>=5);
});

test('FND793-3 opted physical practice wounds only self; use real clamped healing and exact eight-second frame threshold',()=>{
  const {a,b,game}=lab();
  prepFromGate(a);eq(a.brewOwn().status,'brewed-own');eq(a.brewOwn().status,'brewed-own');
  trainFromVat(a);
  const beforeB=view(b);
  const healthy=view(a).health.hp;
  eq(a.tryPracticeOwn(),deny('opt-in-first'));
  eq(a.choosePractice(true),{status:'practice-opted-in'});
  const pretended=a.tryPracticeOwn as (id:string)=>ReturnType<Port['tryPracticeOwn']>;
  eq(pretended('B'),deny('unexpected-target'));
  eq(a.tryPracticeOwn(),{status:'practice-hit-own',lostHp:35,hp:healthy-35,downed:false});
  eq(a.tryPracticeOwn(),deny('practice-not-applied')); // native invulnerability frames
  eq(a.drinkOwn(),{status:'drank-own',itemId:732,healed:35,hp:healthy,remaining:1,waitFrames:nativeCooldown});
  eq(view(a).stock,{164:2,165:2,732:1});
  eq(game.advanceOwnFixture(nativeCooldown-1),{status:'advanced-fixture',frame:nativeCooldown-1});
  eq(a.tryPracticeOwn().status,'practice-hit-own');
  eq(view(a).waitFrames,1);
  eq(a.drinkOwn(),deny('own-cooldown'));
  eq(view(a).stock,{164:2,165:2,732:1});
  eq(game.advanceOwnFixture(1),{status:'advanced-fixture',frame:nativeCooldown});
  const hp=view(a).health.hp;
  eq(a.drinkOwn(),{status:'drank-own',itemId:732,healed:healthy-hp,hp:healthy,remaining:0,waitFrames:nativeCooldown});
  eq(a.drinkOwn(),deny('no-own-potion'));
  eq(view(b).stock,beforeB.stock);eq(view(b).health,beforeB.health);eq(view(b).position,beforeB.position);
});

test('FND793-4 no use from downed, after unconsent or off practice; no unowned/cross-room stock',()=>{
  const {a,b,game}=lab();
  prepFromGate(a);eq(a.brewOwn().status,'brewed-own');
  trainFromVat(a);
  eq(a.choosePractice(true).status,'practice-opted-in');
  walk(a,[10,16]);eq(a.tryPracticeOwn(),deny('out-of-practice-reach'));
  walk(a,trainingStand);
  eq(a.choosePractice(false).status,'practice-declined');
  eq(a.tryPracticeOwn(),deny('opt-in-first'));
  eq(a.choosePractice(true).status,'practice-opted-in');
  for(let i=0;i<3;i++){
    eq(a.tryPracticeOwn().status,'practice-hit-own');
    if(i<2)eq(game.advanceOwnFixture(secondsToTicks(.5)).status,'advanced-fixture');
  }
  eq(view(a).health,{hp:0,maxHp:100,downed:true});
  eq(a.drinkOwn(),deny('actor-not-standing'));
  eq(a.brewOwn(),deny('actor-not-standing'));
  eq(a.move(.25,0).status,'blocked');
  eq(view(a).stock,{164:3,165:3,732:1});
  eq(view(a).practice,false);
  eq(view(b).stock,{164:1,165:0,732:0});
  const independent=lab().a;
  eq(independent.drinkOwn(),deny('no-own-potion'));
  ok(view(independent).health.hp>0 && view(independent).frame===0);
});

report('WS-FND-793');

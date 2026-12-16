import { types } from 'node:util';
import type { DawnTrainingReadiness } from '../../../shared/types/dawn_starter_journey_seat.ts';
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { secondsToTicks } from '../../../shared/types/physics.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { CONSUMABLE_BY_ID, ConsumableKind } from '../combat/weapons.ts';
import { DAWN_TOWN_CONTENT, DAWN_TOWN_CHAPTER } from '../world/chapters/dawn_town_scene.ts';
import {
  buildDawnBerryPotionScene, DAWN_BERRY_POTION_MAP, DAWN_BERRY_POTION_SITES, DAWN_BERRY_POTION_TEXT,
} from '../world/chapters/dawn_berry_potion_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

const MODE = 'in-process-dawn-berry-potion@1';
const POTION = 732, JAM = 164, BOTTLE = 165;
const OWNER_CAPACITY = 3;
const PRACTICE_BUMP = 35;
const deny = <R extends string>(reason:R) => Object.freeze({status:'denied' as const,reason});
const identifier = (v:unknown): v is string => typeof v==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v);
const provisionCount = (n:unknown): n is number => typeof n==='number' && Number.isSafeInteger(n) && n>=0 && n<=9;
const plain = (v:unknown,keys:readonly string[]) => !!v && typeof v==='object' && !types.isProxy(v) &&
  (Object.getPrototypeOf(v)===Object.prototype || Object.getPrototypeOf(v)===null) &&
  Reflect.ownKeys(v).length===keys.length && keys.every(k => {
    const d=Object.getOwnPropertyDescriptor(v,k);
    return !!d && 'value' in d;
  });

export interface DawnBerryPotionOptions {
  readonly mode:typeof MODE;
  readonly backend:'memory';
  readonly contentKey:typeof DAWN_TOWN_CONTENT;
  readonly mapVersion:typeof DAWN_BERRY_POTION_MAP;
  readonly worldSaveId:string;
  readonly saveEpoch:string;
  /** Trusted exercise stock, neither natural gathering nor persistent inventory. */
  readonly provisioned:readonly DawnBerryPotionStock[];
}
const keys=['mode','backend','contentKey','mapVersion','worldSaveId','saveEpoch','provisioned'] as const;
export type DawnBerryPotionStock = Readonly<{actorId:string;jam:number;bottles:number}>;
export function copyDawnBerryPotionStock(source: readonly DawnBerryPotionStock[]) {
  if(types.isProxy(source)||!Array.isArray(source)||source.length<1||source.length>4)
    throw new Error('Expected unique personal potion stock');
  const rows:DawnBerryPotionStock[]=[];
  for(let i=0;i<source.length;i++){
    const slot=Object.getOwnPropertyDescriptor(source,i), r=slot&&'value' in slot?slot.value:null;
    if(!plain(r,['actorId','jam','bottles'])||!identifier(r.actorId)||!provisionCount(r.jam)||!provisionCount(r.bottles))
      throw new Error('Expected unique personal potion stock');
    rows.push(Object.freeze({actorId:r.actorId,jam:r.jam,bottles:r.bottles}));
  }
  if(new Set(rows.map(r=>r.actorId)).size!==rows.length)throw new Error('Expected unique personal potion stock');
  return Object.freeze(rows);
}

function authoredPotion() {
  const item=ITEM_BY_ID.get(POTION), effect=CONSUMABLE_BY_ID.get(POTION);
  if (!item || item.station!==DAWN_BERRY_POTION_SITES.dyeVat.obj || !plain(item.recipe,[String(JAM),String(BOTTLE)]) ||
      item.recipe?.[JAM]!==1 || item.recipe?.[BOTTLE]!==1 || item.recipeAnyTag?.length || (item.output??1)!==1 ||
      !effect || effect.kind!==ConsumableKind.HEAL_POTION || effect.healHp!==100 || effect.cooldownSec!==8) {
    throw new Error('Unreviewed change to authored Dawn berry potion');
  }
  return Object.freeze({jam:item.recipe[JAM],bottles:item.recipe[BOTTLE],heal:effect.healHp,
    cooldown:secondsToTicks(effect.cooldownSec)});
}

type BrewBlock = 'actor-not-standing' | 'out-of-vat-reach' | 'own-bag-full' | 'missing-own-ingredients';
type BrewReadiness = Readonly<
  { state: 'ready' } | { state: 'downed' | 'out-of-reach' | 'full' }
  | { state: 'missing-ingredients'; missingJam: boolean; missingBottle: boolean }
>;
const brewReadinessByPort = new WeakMap<object, () => BrewReadiness>();
const trainingReadinessByPort = new WeakMap<object, () => DawnTrainingReadiness | null>();

/** A passive, exact-seat query over the same gate as the native brew action.
 * Does not expose a map, identity, quantity in the bag, or any other action. */
export function dawnBerryBrewReadinessOf(port: unknown) {
  return typeof port === 'object' && port !== null ? brewReadinessByPort.get(port)?.() ?? null : null;
}

/** Same exact native potion/body pair as the original actions. This read
 * neither ticks the simulation nor reserves stock or records practice. */
export function dawnBerryTrainingReadinessOf(port: unknown) {
  return typeof port === 'object' && port !== null ? trainingReadinessByPort.get(port)?.() ?? null : null;
}

/** Trusted private assembly only. It never opens a room or spawns another
 * body. Actor ownership derives from the captive host's existing bound seat,
 * not any of the player command arguments. */
export function bindDawnBerryPotionOnBody(world:WorldSim, scene:Readonly<{width:number;height:number}>, row:DawnBerryPotionStock) {
  const {actorId,jam:initialJam,bottles:initialBottles}=row;
  if(!(world instanceof WorldSim)||!world.playerPosition(actorId)||!world.vitals.get(actorId))
    throw new Error('Berry potion requires an existing trusted body');
  let jam=initialJam,bottles=initialBottles;
  const recipe=authoredPotion();
  const inside=(x:number,y:number)=>x>=0&&y>=0&&x<scene.width&&y<scene.height;
  function ground(x:number,y:number) {
    if (!inside(x,y)) return false;
    const t=world.grid.fieldsAt(x,y);
    return t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&world.fluid.amountAt(x,y)===0;
  }
  const sites=DAWN_BERRY_POTION_SITES;
  type Site=(typeof sites)[keyof typeof sites];
  function reaches(actor:string,site:Site) {
    const p=world.playerPosition(actor),[x,y]=site.at;
    if (!p || p.z!==0 || !ground(Math.floor(p.x),Math.floor(p.y)) || !ground(x,y) ||
        world.blockAt(x,y)!==site.obj || Math.hypot(p.x-x-.5,p.y-y-.5)>1.65) return false;
    return !losBlocked(p.x,p.y,x+.5,y+.5,(qx,qy)=>(qx!==x||qy!==y)&&(!inside(qx,qy)||isSolidObj(world.blockAt(qx,qy))));
  }
  let doses=0, ready=0, practice=false;
  const stock=()=>Object.freeze({[JAM]:jam,[BOTTLE]:bottles,[POTION]:doses});
  const vitals=()=>world.vitals.get(actorId);
  function brewBlocked(): BrewBlock | null {
    const v = vitals();
    if (!v || v.downed) return 'actor-not-standing';
    if (!reaches(actorId, sites.dyeVat)) return 'out-of-vat-reach';
    if (doses >= OWNER_CAPACITY) return 'own-bag-full';
    if (jam < recipe.jam || bottles < recipe.bottles) return 'missing-own-ingredients';
    return null;
  }
  function drinkBlocked(v: NonNullable<ReturnType<typeof vitals>>) {
    if (v.downed || v.hp <= 0) return 'actor-not-standing';
    if (doses === 0) return 'no-own-potion';
    if (world.frame < ready) return 'own-cooldown';
    if (v.hp >= v.maxHp) return 'hp-already-full';
    return null;
  }
  const view=()=>{
    const v=vitals(), position=world.playerPosition(actorId);
    if (!v || !position) return deny('no-actor');
    return Object.freeze({status:'view' as const,position:Object.freeze(position),frame:world.frame,stock:stock(),
      health:Object.freeze({hp:v.hp,maxHp:v.maxHp,downed:v.downed}),practice,waitFrames:Math.max(0,ready-world.frame)});
  };
  const port = Object.freeze({
    view,
    move(dx:number,dy:number) {
      const p=world.playerPosition(actorId);
      if (!p || !Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx,dy)>.25) return deny('invalid-step');
      const moved=world.applyPlayerMove(actorId,p.x+dx,p.y+dy);
      return {status:moved?'moved' as const:'blocked' as const,position:world.playerPosition(actorId)};
    },
    brewOwn(...args:never[]) {
      if (args.length) return deny('unexpected-target');
      const reason = brewBlocked();
      if (reason !== null) return deny(reason);
      jam-=recipe.jam; bottles-=recipe.bottles; doses++;
      return Object.freeze({status:'brewed-own' as const,itemId:POTION,quantity:1,stock:stock()});
    },
    choosePractice(wanted:boolean,...extra:never[]) {
      if (typeof wanted!=='boolean' || extra.length) return deny('invalid-practice-choice');
      if (!reaches(actorId,sites.practicePost)) return deny('out-of-practice-reach');
      if (!vitals() || vitals()!.downed) return deny('actor-not-standing');
      practice=wanted;
      return Object.freeze({status:wanted?'practice-opted-in' as const:'practice-declined' as const});
    },
    tryPracticeOwn(...args:never[]) {
      if (args.length) return deny('unexpected-target');
      if (!practice) return deny('opt-in-first');
      if (!reaches(actorId,sites.practicePost)) return deny('out-of-practice-reach');
      const v=vitals();
      if (!v || v.downed) return deny('actor-not-standing');
      const before=v.hp;
      const hit=world.vitals.applyDamage(actorId,PRACTICE_BUMP);
      if (hit.applied<=0) return deny('practice-not-applied');
      if (hit.downed) practice=false;
      return Object.freeze({status:'practice-hit-own' as const,lostHp:before-v.hp,hp:v.hp,downed:v.downed});
    },
    drinkOwn(...args:never[]) {
      if (args.length) return deny('unexpected-target');
      const v=vitals();
      if (!v) return deny('actor-not-standing');
      const reason = drinkBlocked(v);
      if (reason !== null) return deny(reason);
      // One synchronous, captive operation: no caller callbacks or async
      // between the engine heal and the nonthrowing bag/cooldown writes.
      // No durable/cross-store atomicity, or healing another actor.
      const healed=world.healPlayer(actorId,recipe.heal);
      if (healed<=0) return deny('heal-not-applied');
      doses--; ready=world.frame+recipe.cooldown;
      return Object.freeze({status:'drank-own' as const,itemId:POTION,healed,hp:v.hp,
        remaining:doses,waitFrames:recipe.cooldown});
    },
  });
  brewReadinessByPort.set(port, () => {
    const reason = brewBlocked();
    if (reason === null) return Object.freeze({ state: 'ready' });
    if (reason === 'missing-own-ingredients') return Object.freeze({
      state: 'missing-ingredients', missingJam: jam < recipe.jam, missingBottle: bottles < recipe.bottles,
    });
    return Object.freeze({
      state: reason === 'actor-not-standing' ? 'downed' : reason === 'out-of-vat-reach' ? 'out-of-reach' : 'full',
    });
  });
  trainingReadinessByPort.set(port, () => {
    const v = vitals();
    if (!v || !world.playerPosition(actorId)) return null;
    const practiceState = v.downed ? 'downed' : !reaches(actorId, sites.practicePost) ? 'out-of-reach'
      : !practice ? 'invite' : v.iframeSec > 0 ? 'protected' : 'ready';
    const block = drinkBlocked(v);
    const drink: DawnTrainingReadiness['drink'] = block === 'own-cooldown'
      ? Object.freeze({ state: 'cooldown', frames: ready - world.frame })
      : Object.freeze({ state: block === 'actor-not-standing' ? 'downed'
        : block === 'no-own-potion' ? 'no-dose' : block === 'hp-already-full' ? 'full' : 'ready' });
    return Object.freeze({ practice: practiceState, drink, health: Object.freeze({ hp: v.hp, maxHp: v.maxHp }) });
  });
  return port;
}

/** Captive, single-process rehearsal; no generic item use, quest, production
 * HP/storage, provider, party splash, revive or outgoing network. Simulator
 * and tiny personal bag are owned here with no injected action callbacks. */
export function installDawnBerryPotion(o:DawnBerryPotionOptions) {
  if (!plain(o,keys) || o.mode!==MODE || o.backend!=='memory' || o.contentKey!==DAWN_TOWN_CONTENT ||
      o.mapVersion!==DAWN_BERRY_POTION_MAP || !identifier(o.worldSaveId) || !identifier(o.saveEpoch) ||
      types.isProxy(o.provisioned) || !Array.isArray(o.provisioned) || o.provisioned.length<1 || o.provisioned.length>4) {
    throw new Error('Explicit Dawn berry potion rehearsal required');
  }
  const roster=copyDawnBerryPotionStock(o.provisioned), scene=buildDawnBerryPotionScene();
  authoredPotion(); // Validate the pinned catalogue before installing a rehearsal body.
  const inside=(x:number,y:number)=>x>=0&&y>=0&&x<scene.width&&y<scene.height;
  const world=new WorldSim({
    roomId:JSON.stringify([MODE,o.worldSaveId,o.saveEpoch]),seed:793,sizeCells:scene.engineSize,
    collision:true,mobs:false,wiring:false,camps:[],altars:[],archiveSink:null,
    regionAt:(x,y)=>inside(x,y)?DAWN_TOWN_CHAPTER:null,
    biomeAt:(x,y)=>inside(x,y)?'MEADOW':null,
  });
  for (let y=0;y<scene.engineSize;y++) for(let x=0;x<scene.engineSize;x++) world.setCell(x,y,scene.tiles[y*scene.engineSize+x]!);
  const seats=Object.freeze(roster.map((r,i)=>{
    world.addPlayer(r.actorId,scene.entry[0]+.5+(i%2)*.25,scene.entry[1]+.5+Math.floor(i/2)*.25);
    return Object.freeze({actorId:r.actorId,port:bindDawnBerryPotionOnBody(world,scene,r)});
  }));
  return Object.freeze({scope:Object.freeze({mode:MODE,contentKey:o.contentKey,mapVersion:o.mapVersion,
    worldSaveId:o.worldSaveId,saveEpoch:o.saveEpoch}),text:DAWN_BERRY_POTION_TEXT,seats,
    advanceOwnFixture(frames:number) {
      if (!Number.isSafeInteger(frames) || frames<1 || frames>secondsToTicks(8)) return deny('invalid-fixture-frames');
      world.run(frames);
      return Object.freeze({status:'advanced-fixture' as const,frame:world.frame});
    },
  });
}

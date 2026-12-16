import { types } from 'node:util';
import { secondsToTicks } from '../../../shared/types/physics.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { createR2StarterForageLedger, type R2StarterForageWrite } from '../db/r2_first_tool_ledger.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { DAWN_TOWN_CHAPTER, DAWN_TOWN_SITES } from '../world/chapters/dawn_town_scene.ts';
import {
  buildDawnStarterEconomyScene, buildDawnStarterForagingScene, DAWN_STARTER_ECONOMY_MAP, DAWN_STARTER_FORAGE, DAWN_STARTER_SOURCE_KEYS, DAWN_STARTER_FORAGE_MAP,
  isDawnStarterSource, type DawnStarterSource,
} from '../world/chapters/dawn_starter_foraging_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { bindDawnBerryPotionOnBody, copyDawnBerryPotionStock, type DawnBerryPotionStock } from './r2_dawn_berry_potion.ts';
import { WorldSim } from './world_sim.ts';

const MODE='in-process-r2-dawn-starter-foraging@2';
const ECONOMY='in-process-r2-dawn-starter-economy@1';
const deny=<R extends string>(reason:R)=>Object.freeze({status:'denied' as const,reason});
type Install=Readonly<{mode:typeof MODE;ledger:R2StarterForageWrite}>;
const ownField=(x:object,k:string)=>{const d=Object.getOwnPropertyDescriptor(x,k);return !!d&&'value' in d;};

/** Trusted host, isolated fresh file and scene. This edition shows real
 * Windfall ground entities and pebble anchors, but only private ledger
 * slots are consumed. Never call shared GATHER/BREAK, global quest events,
 * drop consumption, portable inventory or a default-world entry. */
export function installDawnStarterForaging(o:Install, db:SqlConnection) {
  if(!o||typeof o!=='object'||types.isProxy(o)||Reflect.ownKeys(o).length!==2||!ownField(o,'mode')||!ownField(o,'ledger')||
      o.mode!==MODE||!o.ledger)throw new Error('Explicit starter foraging capsule required');
  if(o.ledger.scope?.mapVersion!==DAWN_STARTER_FORAGE_MAP)throw new Error('Expected standalone starter foraging version');
  const {seats}=assembleStarterForage(o.ledger,db,buildDawnStarterForagingScene(),MODE);
  const {worldSaveId,saveEpoch,contentKey}=o.ledger.scope;
  return Object.freeze({scope:Object.freeze({mode:MODE,contentKey,mapVersion:DAWN_STARTER_FORAGE_MAP,worldSaveId,saveEpoch}),seats});
}

function assembleStarterForage(ledger:R2StarterForageWrite, db:SqlConnection,
  scene:ReturnType<typeof buildDawnStarterForagingScene>|ReturnType<typeof buildDawnStarterEconomyScene>, mode:typeof MODE|typeof ECONOMY) {
  const lots=createR2StarterForageLedger(db,ledger);
  const {worldSaveId,saveEpoch}=ledger.scope;
  const inside=(x:number,y:number)=>x>=0&&x<scene.width&&y>=0&&y<scene.height;
  const world=new WorldSim({
    roomId:JSON.stringify([mode,worldSaveId,saveEpoch]),seed:797,sizeCells:scene.engineSize,collision:true,mobs:false,wiring:false,
    camps:[],altars:[],archiveSink:null,regionAt:(x,y)=>inside(x,y)?DAWN_TOWN_CHAPTER:null,biomeAt:(x,y)=>inside(x,y)?'MEADOW':null,
  });
  for(let y=0;y<scene.engineSize;y++)for(let x=0;x<scene.engineSize;x++)world.setCell(x,y,scene.tiles[y*scene.engineSize+x]!);
  for(const s of Object.values(DAWN_STARTER_FORAGE)) if(s.kind==='loose-windfall')world.dropItem(s.at[0]+.5,s.at[1]+.5,s.itemId,1);
  function dry(x:number,y:number) {
    if(!inside(x,y))return false;
    const c=world.grid.fieldsAt(x,y);
    return c.elev===Elevation.GROUND&&c.base===BaseFluid.GRASS&&c.floor===2&&world.fluid.amountAt(x,y)===0;
  }
  const position=(actor:string)=>world.playerPosition(actor);
  function reaches(actor:string,[x,y]:readonly [number,number],reach:number) {
    const p=position(actor);
    return !!p&&p.z===0&&dry(Math.floor(p.x),Math.floor(p.y))&&world.blockAt(Math.floor(p.x),Math.floor(p.y))===0&&dry(x,y)&&
      Math.hypot(p.x-x-.5,p.y-y-.5)<=reach&&
      !losBlocked(p.x,p.y,x+.5,y+.5,(cx,cy)=>(cx!==x||cy!==y)&&(!inside(cx,cy)||isSolidObj(world.blockAt(cx,cy))));
  }
  function sourceThere(site:DawnStarterSource) {
    const {at:[x,y],kind,itemId}=DAWN_STARTER_FORAGE[site];
    if(kind==='hand-pebble')return world.blockAt(x,y)===itemId;
    const ground=world.groundItemsNear(x+.5,y+.5,0);
    return world.blockAt(x,y)===0&&ground.length===1&&ground[0]?.itemId===itemId&&ground[0].count===1;
  }
  const seats=lots.map((lot,i)=>{
    const actor=lot.actorId;
    world.addPlayer(actor,scene.entry[0]+.5+(i%2)*.25,scene.entry[1]+.5+Math.floor(i/2)*.25);
    let closed=false;
    return Object.freeze({actorId:actor,port:Object.freeze({
      view() {
        if(closed)return deny('seat-closed');
        const account=lot.readOwn(),p=position(actor);
        if(account.status!=='owned')return account;
        if(!p)return deny('no-body');
        return Object.freeze({status:'view' as const,position:Object.freeze(p),stock:account.stock,
          gathered:account.gathered,crafted:account.crafted,near:Object.freeze(DAWN_STARTER_SOURCE_KEYS
            .filter(site=>sourceThere(site)&&reaches(actor,DAWN_STARTER_FORAGE[site].at,1.65))
            .map(site=>Object.freeze({site,kind:DAWN_STARTER_FORAGE[site].kind,line:DAWN_STARTER_FORAGE[site].line,
              available:!account.gathered.some(r=>r.site===site)})))});
      },
      move(dx:number,dy:number,...extra:never[]) {
        if(closed)return deny('seat-closed');
        const p=position(actor);
        if(!p||extra.length||!Number.isFinite(dx)||!Number.isFinite(dy)||Math.hypot(dx,dy)>.25)return deny('invalid-step');
        const moved=world.applyPlayerMove(actor,p.x+dx,p.y+dy);
        return {status:moved?'moved' as const:'blocked' as const,position:position(actor)};
      },
      gatherOwn(site:DawnStarterSource,...extra:never[]) {
        if(closed)return deny('seat-closed');
        if(extra.length||!isDawnStarterSource(site))return deny('unknown-own-source');
        if(world.vitals.get(actor)?.downed===true)return deny('actor-not-standing');
        if(!sourceThere(site)||!reaches(actor,DAWN_STARTER_FORAGE[site].at,1.65))return deny('starter-source-out-of-reach');
        return lot.gatherOwn(site);
      },
      craftOwn(...extra:never[]) {
        if(closed)return deny('seat-closed');
        if(extra.length)return deny('unexpected-craft-target');
        if(world.vitals.get(actor)?.downed===true)return deny('actor-not-standing');
        const bench=DAWN_TOWN_SITES.bench;
        if(world.blockAt(...bench.at)!==502||!reaches(actor,bench.at,2.35))return deny('workbench-out-of-reach');
        return lot.craftOwn();
      },
      close() {if(closed)return false;closed=true;return true;},
    })});
  });
  return {world,seats:Object.freeze(seats)};
}

export interface DawnStarterEconomyOptions {
  readonly mode:typeof ECONOMY;
  readonly ledger:R2StarterForageWrite;
  /** Same trusted roster only. These potion ingredients are still test provisions. */
  readonly potionProvisions:readonly DawnBerryPotionStock[];
}

/** Captive route on one actual world, never an alias for #740's story, a
 * live room, or a durable transaction spanning archive inventory and HP. */
export function installDawnStarterEconomy(o:DawnStarterEconomyOptions,db:SqlConnection) {
  if(!o||typeof o!=='object'||types.isProxy(o)||Reflect.ownKeys(o).length!==3||
      !['mode','ledger','potionProvisions'].every(k=>ownField(o,k))||o.mode!==ECONOMY||
      !o.ledger||o.ledger.scope?.mapVersion!==DAWN_STARTER_ECONOMY_MAP)
    throw new Error('Explicit combined Dawn economy version required');
  const portions=copyDawnBerryPotionStock(o.potionProvisions), roster=o.ledger.authorizedActors;
  if(types.isProxy(roster)||!Array.isArray(roster)||roster.length!==portions.length||
      !portions.every(r=>Array.prototype.includes.call(roster,r.actorId)))
    throw new Error('Dawn economy potion and ledger actors must match exactly');
  const scene=buildDawnStarterEconomyScene(),{world,seats}=assembleStarterForage(o.ledger,db,scene,ECONOMY);
  const {worldSaveId,saveEpoch,contentKey}=o.ledger.scope;
  const bound=seats.map(({actorId,port:forage})=>{
    const seed=portions.find(x=>x.actorId===actorId);
    if(!seed)throw new Error('Missing own potion fixture stock');
    const potion=bindDawnBerryPotionOnBody(world,scene,seed);
    let closed=false;
    return Object.freeze({actorId,port:Object.freeze({
      move:forage.move,gatherOwn:forage.gatherOwn,craftOwn:forage.craftOwn,
      view() {
        if(closed)return deny('seat-closed');
        const f=forage.view();
        if(f.status!=='view')return f;
        const p=potion.view();
        if(p.status!=='view')return p;
        return Object.freeze({...f,health:p.health,frame:p.frame,potionStock:p.stock,
          practice:p.practice,waitFrames:p.waitFrames});
      },
      brewOwn(...extra:never[]) {return closed?deny('seat-closed'):potion.brewOwn(...extra);},
      choosePractice(wanted:boolean,...extra:never[]) {return closed?deny('seat-closed'):potion.choosePractice(wanted,...extra);},
      tryPracticeOwn(...extra:never[]) {return closed?deny('seat-closed'):potion.tryPracticeOwn(...extra);},
      drinkOwn(...extra:never[]) {return closed?deny('seat-closed'):potion.drinkOwn(...extra);},
      close() {if(closed)return false;closed=true;return forage.close();},
    })});
  });
  return Object.freeze({
    scope:Object.freeze({mode:ECONOMY,contentKey,mapVersion:DAWN_STARTER_ECONOMY_MAP,worldSaveId,saveEpoch}),
    seats:Object.freeze(bound),
    advanceOwnFixture(frames:number) {
      if(!Number.isSafeInteger(frames)||frames<1||frames>secondsToTicks(8))return deny('invalid-fixture-frames');
      world.run(frames);
      return Object.freeze({status:'advanced-fixture' as const,frame:world.frame});
    },
  });
}

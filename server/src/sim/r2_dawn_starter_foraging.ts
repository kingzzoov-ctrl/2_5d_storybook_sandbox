import { types } from 'node:util';
import type {
  DawnStarterTrainingPort, DawnTrainingAction, DawnTrainingReadiness, DawnTrainingResult, DawnTrainingView,
} from '../../../shared/types/dawn_starter_journey_seat.ts';
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { secondsToTicks } from '../../../shared/types/physics.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { createR2StarterForageLedger, type R2StarterForageWrite } from '../db/r2_first_tool_ledger.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { DAWN_TOWN_CHAPTER, DAWN_TOWN_SITES } from '../world/chapters/dawn_town_scene.ts';
import { DAWN_BERRY_POTION_SITES } from '../world/chapters/dawn_berry_potion_scene.ts';
import {
  buildDawnStarterEconomyScene, buildDawnStarterForagingScene, DAWN_STARTER_ECONOMY_MAP, DAWN_STARTER_FORAGE, DAWN_STARTER_SOURCE_KEYS, DAWN_STARTER_FORAGE_MAP,
  isDawnStarterSource, type DawnStarterSource,
} from '../world/chapters/dawn_starter_foraging_scene.ts';
import { losBlocked } from '../world/vision.ts';
import {
  bindDawnBerryPotionOnBody, copyDawnBerryPotionStock, dawnBerryBrewReadinessOf, dawnBerryTrainingReadinessOf,
  type DawnBerryPotionStock,
} from './r2_dawn_berry_potion.ts';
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
  function atWorkbench(actor:string) {
    const bench=DAWN_TOWN_SITES.bench;
    return world.blockAt(...bench.at)===502&&reaches(actor,bench.at,2.35);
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
        if(!atWorkbench(actor))return deny('workbench-out-of-reach');
        return lot.craftOwn();
      },
      close() {if(closed)return false;closed=true;return true;},
    })});
  });
  return {world,seats:Object.freeze(seats),atWorkbench};
}

type ForagePort = ReturnType<typeof assembleStarterForage>['seats'][number]['port'];
type WorkbenchAmount = Readonly<{ wood: number; stone: number }>;
type WorkbenchState = 'out-of-reach' | 'downed' | 'closed' | 'unavailable' | 'made';
type WorkbenchView = Readonly<
  { state: WorkbenchState }
  | { state: 'missing-materials'; missing: WorkbenchAmount }
  | { state: 'ready'; cost: WorkbenchAmount; ticket: object }
>;
type WorkbenchResult = 'made' | 'already-made' | 'expired' | 'not-available' | 'unconfirmed';
const workbenchState = (state: WorkbenchState): WorkbenchView => Object.freeze({ state });

function bindWorkbench(
  contact: () => 'at-workbench' | 'out-of-reach' | 'downed' | 'closed',
  inspect: ForagePort['view'], settle: ForagePort['craftOwn'],
) {
  const authored = ITEM_BY_ID.get(201);
  // The existing isolated ledger independently enforces this exact recipe.
  // A changed content table cannot make this optional control promise a craft.
  const wood = authored?.recipe?.[101], stone = authored?.recipe?.[106];
  const cost = authored?.station === 502 && wood === 2 && stone === 2 ? Object.freeze({ wood, stone }) : null;
  let issued: object | null = null;
  return Object.freeze({
    read(...extra: never[]): WorkbenchView {
      issued = null;
      if (extra.length || !cost) return workbenchState('unavailable');
      try {
        const here = contact();
        if (here !== 'at-workbench') return workbenchState(here);
        const account = inspect();
        if (account.status !== 'view') return workbenchState('unavailable');
        if (account.crafted !== null) return workbenchState('made');
        const logs = account.stock[101], stones = account.stock[106];
        if (logs > cost.wood || stones > cost.stone) return workbenchState('unavailable');
        if (logs !== cost.wood || stones !== cost.stone)
          return Object.freeze({ state: 'missing-materials', missing: Object.freeze({ wood: cost.wood - logs, stone: cost.stone - stones }) });
        const ticket = Object.freeze({});
        issued = ticket;
        return Object.freeze({ state: 'ready', cost, ticket });
      } catch {
        issued = null;
        return workbenchState('unavailable');
      }
    },
    activate(ticket: unknown, ...extra: never[]): WorkbenchResult {
      if (extra.length || issued === null || ticket !== issued) return 'expired';
      issued = null;
      try {
        const result = settle(); // The original gate and native own transaction make the decision.
        if (result.status === 'crafted') return 'made';
        if (result.status === 'replayed') return 'already-made';
        return result.reason === 'ledger-unavailable' ? 'unconfirmed' : 'not-available';
      } catch { return 'unconfirmed'; }
    },
  });
}

const workbenchForPort = new WeakMap<object, () => ReturnType<typeof bindWorkbench>>();
/** Optional in-process first-axe control only for the exact original economy
 * port. Neither its visual projection nor a copied port owns a workbench. */
export function dawnStarterWorkbenchOf(port: unknown) {
  return typeof port === 'object' && port !== null ? workbenchForPort.get(port)?.() ?? null : null;
}

type BerryBrewReadiness = NonNullable<ReturnType<typeof dawnBerryBrewReadinessOf>>;
type StarterBrewView = Exclude<BerryBrewReadiness, { state: 'ready' }> |
  Readonly<{ state: 'closed' | 'unavailable' } | { state: 'ready'; ticket: object }>;
type StarterBrewResult = 'brewed' | 'expired' | 'not-available' | 'unconfirmed';
type NativeBrew = ReturnType<typeof bindDawnBerryPotionOnBody>['brewOwn'];
type OwnBrew = () => ReturnType<NativeBrew> | ReturnType<typeof deny<'seat-closed'>>;

function bindStarterBrew(readiness: () => BerryBrewReadiness | null, closed: () => boolean, brew: OwnBrew) {
  let offered: object | null = null;
  return Object.freeze({
    read(...extra: never[]): StarterBrewView {
      offered = null;
      if (extra.length) return Object.freeze({ state: 'unavailable' });
      if (closed()) return Object.freeze({ state: 'closed' });
      try {
        const current = readiness();
        if (!current) return Object.freeze({ state: 'unavailable' });
        if (current.state !== 'ready') return current;
        const ticket = Object.freeze({});
        offered = ticket;
        return Object.freeze({ state: 'ready', ticket });
      } catch { return Object.freeze({ state: 'unavailable' }); }
    },
    activate(ticket: unknown, ...extra: never[]): StarterBrewResult {
      if (extra.length || offered === null || ticket !== offered) return 'expired';
      offered = null;
      if (closed()) return 'not-available';
      try {
        return brew().status === 'brewed-own' ? 'brewed' : 'not-available';
      } catch { return 'unconfirmed'; }
    },
  });
}

const brewForPort = new WeakMap<object, () => ReturnType<typeof bindStarterBrew>>();
/** An optional #505 action from the exact own starter port, not a visual
 * prop, actor selector, or a grant to any other potion operation. */
export function dawnStarterBrewOf(port: unknown) {
  return typeof port === 'object' && port !== null ? brewForPort.get(port)?.() ?? null : null;
}

function offeredTrainingActions(view: DawnTrainingReadiness) {
  const actions: DawnTrainingAction[] = [];
  if (view.practice === 'invite') actions.push('join');
  if (view.practice === 'ready') actions.push('practice');
  if (view.practice === 'ready' || view.practice === 'protected') actions.push('leave');
  if (view.drink.state === 'ready') actions.push('drink');
  return actions;
}

type TrainingOutcome = Exclude<DawnTrainingResult, 'expired' | 'unconfirmed'>;
const trainingOff = (state: 'closed' | 'unavailable'): DawnTrainingView => Object.freeze({ state });

function bindStarterTraining(readiness: () => DawnTrainingReadiness | null, closed: () => boolean,
  settle: (action: DawnTrainingAction) => TrainingOutcome): DawnStarterTrainingPort {
  const offers = new Map<object, DawnTrainingAction>();
  return Object.freeze({
    read(...extra: never[]): DawnTrainingView {
      offers.clear();
      if (extra.length) return trainingOff('unavailable');
      if (closed()) return trainingOff('closed');
      try {
        const view = readiness();
        if (!view) return trainingOff('unavailable');
        const choices = offeredTrainingActions(view).map(action => {
          const ticket = Object.freeze({});
          offers.set(ticket, action);
          return Object.freeze({ action, ticket });
        });
        return Object.freeze({ state: 'present', ...view, choices: Object.freeze(choices) });
      } catch { return trainingOff('unavailable'); }
    },
    activate(ticket: object, ...extra: never[]): DawnTrainingResult {
      const action = offers.get(ticket);
      if (extra.length || action === undefined) return 'expired';
      offers.clear();
      if (closed()) return 'not-available';
      try {
        const current = readiness();
        // This is still an offer, not a promise. Native named actions
        // finally check the very same body/fixture, vitals and own stock.
        if (!current || !offeredTrainingActions(current).includes(action)) return 'not-available';
        return settle(action);
      } catch { return 'unconfirmed'; }
    },
  });
}

const trainingForPort = new WeakMap<object, () => DawnStarterTrainingPort>();
/** Private host assembly, never selected by a renderer, key, or actor ID. */
export function dawnStarterTrainingOf(port: unknown) {
  return typeof port === 'object' && port !== null ? trainingForPort.get(port)?.() ?? null : null;
}

const ECONOMY_VISUAL = 'r2-dawn-starter-economy-visual@1';
type TileMark = 'road' | 'wall';
type FixtureMark = 'fountain' | 'notice' | 'workbench' | 'lamp' | 'potion-vat' | 'practice-post' | 'branch' | 'pebble';
type Point = Readonly<{ x: number; y: number }>;
type VisualFixture = Point & Readonly<{ kind: FixtureMark }>;
type EconomyMap = Readonly<{ profile: typeof ECONOMY_VISUAL; mapVersion: typeof DAWN_STARTER_ECONOMY_MAP;
  width: number; height: number; ground: readonly TileMark[]; fixtures: readonly VisualFixture[] }>;
type EconomyVisualFrame = Readonly<{ status: 'present'; foot: Point & Readonly<{ z: number }>;
  health: Readonly<{ hp: number; maxHp: number; downed: boolean }>;
  carried: Readonly<{ firstAxe: boolean; berryPotion: boolean }>;
  sources: readonly (Point & Readonly<{ kind: 'branch' | 'pebble'; unrecorded: boolean }>)[] }>;
interface EconomyVisualSource {
  readonly map: EconomyMap;
  read(): EconomyVisualFrame | Readonly<{ status: 'unavailable' }>;
}
const hiddenVisual = Object.freeze({ status: 'unavailable' as const });
const visualForPort = new WeakMap<object, () => EconomyVisualSource>();

/** Only a genuine existing local #803 port can be used by its trusted
 * embedder to ask for the separate passive view. The view never owns input,
 * identity, closing, inventory receipts, recipe or world mutation. */
export function dawnStarterEconomyVisualOf(port: unknown): EconomyVisualSource | null {
  return typeof port === 'object' && port !== null ? visualForPort.get(port)?.() ?? null : null;
}

function economyVisualMap(scene: ReturnType<typeof buildDawnStarterEconomyScene>, world: WorldSim): EconomyMap {
  const ground: TileMark[] = [];
  const fixtures: VisualFixture[] = [];
  const known = new Set<number>();
  function mark(at: readonly [number, number], obj: number, kind: FixtureMark) {
    const [x, y] = at, i = y * scene.engineSize + x, tile = scene.tiles[i];
    if (!tile || known.has(i) || tile.obj !== obj || world.blockAt(x, y) !== obj ||
      tile.elev !== Elevation.GROUND || tile.base !== BaseFluid.GRASS || tile.floor !== 2) {
      throw new Error('Dawn visual fixture does not match its authored world');
    }
    known.add(i);
    fixtures.push(Object.freeze({ x, y, kind }));
  }
  const townMarks = { bucket: 'fountain', briefing: 'notice', bench: 'workbench',
    dispatch: 'notice', relay: 'notice', lamp: 'lamp', returnBoard: 'notice' } as const;
  for (const key of Object.keys(townMarks) as (keyof typeof townMarks)[]) {
    const { at, obj } = DAWN_TOWN_SITES[key];
    mark(at, obj, townMarks[key]);
  }
  mark(DAWN_BERRY_POTION_SITES.dyeVat.at, DAWN_BERRY_POTION_SITES.dyeVat.obj, 'potion-vat');
  mark(DAWN_BERRY_POTION_SITES.practicePost.at, DAWN_BERRY_POTION_SITES.practicePost.obj, 'practice-post');
  for (const { at, kind, itemId } of Object.values(DAWN_STARTER_FORAGE)) {
    if (kind === 'hand-pebble') mark(at, itemId, 'pebble');
    else {
      const drops = world.groundItemsNear(at[0] + 0.5, at[1] + 0.5, 0);
      if (drops.length !== 1 || drops[0]?.itemId !== itemId || drops[0]?.count !== 1) {
        throw new Error('Dawn loose branch missing from engine terrain');
      }
      mark(at, 0, 'branch');
    }
  }
  for (let y = 0; y < scene.height; y++) for (let x = 0; x < scene.width; x++) {
    const i = y * scene.engineSize + x, t = scene.tiles[i];
    if (!t || t.elev !== Elevation.GROUND) throw new Error('Unmapped Dawn visual terrain');
    if (t.base === BaseFluid.ROCK && t.floor === 0 && t.obj === 351) ground.push('wall');
    else if (t.base === BaseFluid.GRASS && t.floor === 2 && (t.obj === 0 || known.has(i))) ground.push('road');
    else throw new Error('Unmapped Dawn visual terrain');
  }
  return Object.freeze({ profile: ECONOMY_VISUAL, mapVersion: scene.mapVersion, width: scene.width, height: scene.height,
    ground: Object.freeze(ground), fixtures: Object.freeze(fixtures) });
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
  const scene=buildDawnStarterEconomyScene(),{world,seats,atWorkbench}=assembleStarterForage(o.ledger,db,scene,ECONOMY);
  const {worldSaveId,saveEpoch,contentKey}=o.ledger.scope;
  let visualMap: EconomyMap | undefined;
  const bound=seats.map(({actorId,port:forage})=>{
    const seed=portions.find(x=>x.actorId===actorId);
    if(!seed)throw new Error('Missing own potion fixture stock');
    const potion=bindDawnBerryPotionOnBody(world,scene,seed);
    let closed=false;
    const port=Object.freeze({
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
    });
    let training: DawnStarterTrainingPort | undefined;
    trainingForPort.set(port, () => training ??= bindStarterTraining(() => dawnBerryTrainingReadinessOf(potion), () => closed, action => {
      switch (action) {
        case 'join': return port.choosePractice(true).status === 'practice-opted-in' ? 'joined' : 'not-available';
        case 'leave': return port.choosePractice(false).status === 'practice-declined' ? 'left' : 'not-available';
        case 'practice': return port.tryPracticeOwn().status === 'practice-hit-own' ? 'hit' : 'not-available';
        case 'drink': return port.drinkOwn().status === 'drank-own' ? 'drank' : 'not-available';
      }
    }));
    let brew: ReturnType<typeof bindStarterBrew> | undefined;
    brewForPort.set(port, () => brew ??= bindStarterBrew(() => dawnBerryBrewReadinessOf(potion), () => closed, port.brewOwn));
    let workbench: ReturnType<typeof bindWorkbench> | undefined;
    workbenchForPort.set(port, () => workbench ??= bindWorkbench(() => {
      if (closed) return 'closed';
      if (world.vitals.get(actorId)?.downed === true) return 'downed';
      return atWorkbench(actorId) ? 'at-workbench' : 'out-of-reach';
    }, forage.view, port.craftOwn));
    let visual: EconomyVisualSource | undefined;
    visualForPort.set(port, () => visual ??= Object.freeze({
      map: visualMap ??= economyVisualMap(scene, world),
      read() {
        try {
          const f = port.view();
          if (f.status !== 'view') return hiddenVisual;
          return Object.freeze({
            status: 'present' as const,
            foot: Object.freeze({ x: f.position.x, y: f.position.y, z: f.position.z }),
            health: Object.freeze({ hp: f.health.hp, maxHp: f.health.maxHp, downed: f.health.downed }),
            carried: Object.freeze({ firstAxe: f.stock[201] > 0, berryPotion: f.potionStock[732] > 0 }),
            sources: Object.freeze((f.health.downed ? [] : f.near).map(n => {
              const [x, y] = DAWN_STARTER_FORAGE[n.site].at;
              return Object.freeze({ x, y, kind: n.kind === 'loose-windfall' ? 'branch' as const : 'pebble' as const,
                unrecorded: n.available });
            })),
          });
        } catch { return hiddenVisual; }
      },
    }));
    return Object.freeze({actorId,port});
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

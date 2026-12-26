/** Private scope for one planned, actual Orchard flour transfer. No default binding. */
import { pinOrchardFoot } from './r2_orchard_foot.ts';
import { ORCHARD_NODES } from '../world/chapters/orchard_valley_scene.ts';
import { createHash } from 'node:crypto';
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import type { SqliteDb } from '../db/driver.sqlite.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

type Unit=Readonly<{issue:number;ordinal:1|2;pickupRequest:string;plant:number;visit:number}>;
export type OriginalOrchardMillLoad=Readonly<{
  actorId:string;visit:number;side:'west'|'east';frame:number;request:string;
  work:object;wheatBefore:number;bagBefore:string;units:readonly [Unit,Unit];keptSeed:Unit;
}>;
export type OriginalOrchardMillBag=Readonly<{before:string;after:string;wheatAfter:number;flourAfter:number}>;
export interface OriginalOrchardInventoryOwner {
  /** Read this writer's actual original session, J holdings and active root,
   * not an object decoded from an actor or a previous receipt. */
  activeLoad(root:object):OriginalOrchardMillLoad|null;
  /** Delegates to the same mounted, truly loaded native shaft. */
  recheckPrepared(root:object,work:object):boolean;
  /** Same sealed J consumption, work and original scale+bag cold receipt. */
  committed(root:object,load:OriginalOrchardMillLoad,bag:OriginalOrchardMillBag):boolean;
}
export type OriginalOrchardInventoryScope=Readonly<{
  load:OriginalOrchardMillLoad;
  sameLive():boolean;
  beforeWrite():boolean;
  beforePublish(bag:OriginalOrchardMillBag):boolean;
}>;
type Binding=Readonly<{db:SqliteDb;world:WorldSim;owner:OriginalOrchardInventoryOwner;current:()=>boolean;
  used:WeakSet<object>;claiming:WeakSet<object>}>;
const byRoom=new WeakMap<RoomRuntime,Binding>();
const int=(n:unknown,min=0):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=min;
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(x);
const hash=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function nativeFlourRecipe(){
  const item=ITEM_BY_ID.get(163),recipe=item?.recipe;
  return item?.station===509&&item.recipeAnyTag===undefined&&(item.output??1)===1&&
    recipe!==undefined&&Object.keys(recipe).length===1&&recipe[123]===2;
}
const grains=(u:Unit,visit:number)=>Object.isFrozen(u)&&int(u.issue,3)&&int(u.plant,1)&&u.plant<u.issue&&
  key(u.pickupRequest)&&(u.ordinal===1||u.ordinal===2)&&u.visit===visit;
export const orchardMillLedgerHash=(raw:unknown)=>typeof raw==='string'?
  createHash('sha256').update(raw).digest('hex'):null;

/** Only trusted native Orchard assembly may bind an actual private writer.
 * Does not register any RoomAction, change a recipe or opt it in globally. */
export function bindOriginalOrchardMillInventory(room:RoomRuntime,db:SqliteDb,world:WorldSim,
    owner:OriginalOrchardInventoryOwner){
  if(byRoom.has(room)||room.db!==db||room.worldSaveHost!==world||room.id!==world.roomId||
     !/^r2:orchard:[A-Za-z0-9._-]+$/.test(room.id)||db.connection().isTransactionActive?.()!==false)
    throw Error('Requires this original native Orchard inventory root');
  const {grid,fluid}=world,sql=db.connection();
  const usersRoot=()=>{
    if(sql.get("SELECT 1 FROM main.sqlite_schema WHERE type='trigger' AND tbl_name COLLATE NOCASE='users' LIMIT 1",[])||
       sql.get("SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE='users' OR tbl_name COLLATE NOCASE='users' LIMIT 1",[]))
      return null;
    const r=sql.get("SELECT rootpage,sql FROM main.sqlite_schema WHERE type='table' AND name='users'",[]);
    return r&&int(r.rootpage,1)&&typeof r.sql==='string'?JSON.stringify([r.rootpage,r.sql]):null;
  };
  const originalUsers=usersRoot();
  if(originalUsers===null)throw Error('Requires the installed main users root');
  const current=()=>room.db===db&&room.worldSaveHost===world&&room.id===world.roomId&&
    world.grid===grid&&world.fluid===fluid&&db.connection()===sql&&usersRoot()===originalUsers;
  const pinnedOwner=Object.freeze({activeLoad:owner.activeLoad.bind(owner),
    recheckPrepared:owner.recheckPrepared.bind(owner),committed:owner.committed.bind(owner)});
  byRoom.set(room,{db,world,owner:pinnedOwner,current,used:new WeakSet<object>(),claiming:new WeakSet<object>()});
}
export type OriginalOrchardKLoad=Readonly<{
  actorId:string;visit:number;frame:number;request:string;bagBefore:string;flourBefore:number;
  wheatBefore:1;
}>;
export type OriginalOrchardKBag=Readonly<{before:string;after:string;flourAfter:number;wheatAfter:1}>;
export interface OriginalOrchardKInventoryOwner {
  activeLoad(root:object):OriginalOrchardKLoad|null;
  committed(root:object,load:OriginalOrchardKLoad,bag:OriginalOrchardKBag):boolean;
}
type KScope=Readonly<{
  load:OriginalOrchardKLoad;
  sameLive():boolean;
  beforeWrite():boolean;
  readColdRaw():string|null;
  readColdHash():string|null;
  beforePublish(bag:OriginalOrchardKBag):boolean;
}>;
type KBinding=Readonly<{mill:Binding;owned:OriginalOrchardKInventoryOwner;
  used:WeakSet<object>;claiming:WeakSet<object>}>;
const kByRoom=new WeakMap<RoomRuntime,KBinding>();

/** Requires this actual Orchard mill room, guarded DB and original main users.
 * This separate authority can neither run the original mill nor act in other rooms. */
export function bindOriginalOrchardKInventory(room:RoomRuntime,db:SqliteDb,world:WorldSim,
    owner:OriginalOrchardKInventoryOwner){
  const mill=byRoom.get(room);
  if(kByRoom.has(room)||!mill||mill.db!==db||mill.world!==world||!mill.current()||
     db.connection().isTransactionActive?.()!==false)throw Error('Requires the same original Orchard owner root');
  const owned=Object.freeze({activeLoad:owner.activeLoad.bind(owner),committed:owner.committed.bind(owner)});
  kByRoom.set(room,{mill,owned,used:new WeakSet<object>(),claiming:new WeakSet<object>()});
}
export function claimOriginalOrchardKInventory(room:RoomRuntime,db:SqliteDb,actor:string,root:object):KScope|null{
  const b=kByRoom.get(room);
  if(!b||b.mill.db!==db||!root||typeof root!=='object'||b.used.has(root)||b.claiming.has(root)||!key(actor))return null;
  const sql=db.connection(),tx=()=>sql.isTransactionActive?.(),{world}=b.mill;
  b.claiming.add(root);
  try{
    if(tx()!==true||!b.mill.current())return null;
    const {physics,frame}=world,body=physics.bodies.get(actor),load=b.owned.activeLoad(root);
    if(!body||body.id!==actor||!load||!Object.isFrozen(load)||load.actorId!==actor||!int(load.visit,2)||
       load.frame!==frame||!key(load.request)||!hash(load.bagBefore)||
       load.wheatBefore!==1||!int(load.flourBefore,2))return null;
    const {x,y,z,radius}=body;
    const grounded=pinOrchardFoot(world,actor,ORCHARD_NODES.ferry);
    if(!grounded)return null;
    const sameLive=()=>grounded()&&b.mill.current()&&room.db===db&&db.connection()===sql&&world.frame===frame&&
      world.physics===physics&&physics.bodies.get(actor)===body&&
      body.x===x&&body.y===y&&body.z===z&&body.radius===radius;
    const beforeWrite=()=>tx()===true&&sameLive()&&b.owned.activeLoad(root)===load&&sameLive()&&tx()===true;
    const readColdRaw=()=>{
      const raw=b.mill.current()?sql.get('SELECT inventory_json FROM main.users WHERE id=?',[actor])?.inventory_json:null;
      return typeof raw==='string'?raw:null;
    };
    const readColdHash=()=>orchardMillLedgerHash(readColdRaw());
    if(!beforeWrite()||b.used.has(root))return null;
    b.used.add(root);
    return Object.freeze({load,sameLive,beforeWrite,readColdRaw,readColdHash,beforePublish(bag:OriginalOrchardKBag){
      return tx()===false&&sameLive()&&bag.before===load.bagBefore&&hash(bag.after)&&bag.before!==bag.after&&
        bag.wheatAfter===1&&bag.flourAfter===load.flourBefore-2&&
        b.owned.committed(root,load,bag)&&sameLive()&&tx()===false;
    }});
  }catch{return null;}finally{b.claiming.delete(root);}
}

export function claimOriginalOrchardMillInventory(room:RoomRuntime,db:SqliteDb,actor:string,root:object):
    OriginalOrchardInventoryScope|null{
  const b=byRoom.get(room);
  if(!b||b.db!==db||!root||typeof root!=='object'||b.used.has(root)||b.claiming.has(root)||!key(actor))return null;
  const tx=()=>db.connection().isTransactionActive?.();
  b.claiming.add(root);
  try {
    if(tx()!==true||!b.current()||!nativeFlourRecipe())return null;
    const {world,owner}=b,physics=world.physics,frame=world.frame,body=physics.bodies.get(actor);
    const load=owner.activeLoad(root);
    if(!body||body.id!==actor||!load||!Object.isFrozen(load)||load.actorId!==actor||!int(load.visit,2)||
       (load.side!=='west'&&load.side!=='east')||load.frame!==frame||!key(load.request)||!int(load.wheatBefore,3)||
       !hash(load.bagBefore)||!load.work||typeof load.work!=='object'||!Object.isFrozen(load.units)||
       !Array.isArray(load.units)||load.units.length!==2||!load.keptSeed)return null;
    const [left,right]=load.units;
    const unitKey=(u:Unit)=>JSON.stringify([u.issue,u.ordinal]);
    const ids=[left,right,load.keptSeed];
    if(ids.some(unit=>!unit||!grains(unit,load.visit))||new Set(ids.map(unitKey)).size!==3)return null;
    const {x,y,z,radius}=body;
    const grounded=pinOrchardFoot(world,actor,ORCHARD_NODES[load.side]);
    if(!grounded)return null;
    const sameLive=()=>grounded()&&b.current()&&world.frame===frame&&world.physics===physics&&physics.bodies.get(actor)===body&&
      body.x===x&&body.y===y&&body.z===z&&body.radius===radius;
    const beforeWrite=()=>tx()===true&&sameLive()&&owner.activeLoad(root)===load&&
      owner.recheckPrepared(root,load.work)&&sameLive()&&tx()===true;
    if(!beforeWrite()||b.used.has(root))return null;
    b.used.add(root);
    return Object.freeze({load,sameLive,beforeWrite,beforePublish(bag:OriginalOrchardMillBag){
      return tx()===false&&bag.before===load.bagBefore&&hash(bag.after)&&bag.after!==bag.before&&
        bag.wheatAfter===load.wheatBefore-2&&int(bag.flourAfter,1)&&sameLive()&&
        owner.committed(root,load,bag)&&sameLive()&&tx()===false;
    }});
  }catch{return null;}finally{b.claiming.delete(root);}
}

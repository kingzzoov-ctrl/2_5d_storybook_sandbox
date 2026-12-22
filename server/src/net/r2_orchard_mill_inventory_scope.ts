/** Private scope for one planned, actual Orchard flour transfer. No default binding. */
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
    const sameLive=()=>b.current()&&world.frame===frame&&world.physics===physics&&physics.bodies.get(actor)===body&&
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
